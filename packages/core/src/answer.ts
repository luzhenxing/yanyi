/**
 * core/answer.ts —— 問答編排（設計 §7.4 回答與拒答、§7.3 提示詞預算、§10 降級）。
 *
 * 流程：檢索 → 沒命中就短路拒答（**不調模型**）→ 有命中才組提示詞流式生成
 * → 事後做引用檢查（規則，不調模型）→ 不通過就降級成「不確定」模板並記入 ask_log。
 *
 * 為什麼檢查放在生成之後：設計 §7.4 明確這樣定；而引用檢查是**規則**不是模型，
 * 所以「降級」不會再多花一次調用，也不影響已經吐給用戶的內容（§7.4 註明不影響用戶體驗）。
 * `done` 事件會帶 `mode` 與 `notice`，前端據此顯示一條提示，而不是把已吐出的字重寫。
 *
 * 與設計的兩處偏離（都在下方對應位置寫了理由）：
 *   1. 拒答文案的收錄範圍由 `CoverageCounts` 動態組出來（M2 時人物/典故表還是空的，
 *      照設計原文寫「30 位人物、30 則典故」會對用戶說假話）。傳入完整計數時文案與設計一致。
 *   2. 引文核對只針對「漢字數 ≥ 6」的引號內容（`MIN_QUOTE_HAN`），較短的引號視為術語
 *      （「關羽」「三顧茅廬」這類），否則模型每提一個術語都會被誤判成編造引文。
 */
import type { ChatMessage, ChatUsage } from './llm.ts';
import { ChatError, ChatTimeoutError, chatStream } from './llm.ts';
import type { PromptDiagnostics, PromptSource } from './prompt.ts';
import { DECLINE_PHRASES, buildPrompt } from './prompt.ts';
import type { ChunkKind, SearchHit, SearchResult, SearchStore } from './search.ts';
import { DEFAULT_TOP_N, search } from './search.ts';
import type { EmbedOptions } from './embed.ts';

/** 對外語義的問答模式；與 ask_log.mode 同一組值（storage 的 AskLogRow）。 */
export type AnswerMode = 'answered' | 'not_found' | 'unsure';

/** ask_log 記錄的結果：比答案模式多一個 'error'（調用失敗也要留痕，M5 要算）。 */
export type AnswerLogMode = AnswerMode | 'error';

export type AnswerErrorCode = 'chat_timeout' | 'chat_failed' | 'bad_request' | 'empty_answer';

/**
 * 上游失敗時給使用者看的說法。上游原始回應（可能帶 request id、帳號或內部資訊）
 * 只寫進 ask_log 供排查，絕不外洩到前端（2026-12-01 修正：先前把
 * `chat 調用失敗：HTTP 401 {"error":…}` 整串送到使用者眼前）。
 */
export function chatFailureMessage(status: number | null): string {
  if (status === 401 || status === 403) return '問答服務暫時無法使用（模型服務認證未通過），請稍後再試';
  if (status === 429) return '問答服務目前較繁忙，請稍後再試';
  if (status !== null && status >= 500) return '模型服務暫時故障，請稍後再試';
  return '模型服務暫時無法使用，請稍後再試';
}

/** 收錄範圍計數，用來拼出拒答文案（設計 §7.4 的文案在計數齊全時逐字一致）。 */
export interface CoverageCounts {
  chapters: number;
  persons: number;
  allusions: number;
}

/** M2 的實際狀態：只有原文（人物／典故由 M4 補上，屆時由 /api/meta 傳真值）。 */
export const DEFAULT_COVERAGE: CoverageCounts = { chapters: 120, persons: 0, allusions: 0 };

/** 設計 §7.4 的拒答文案主體。 */
export function buildNotFoundAnswer(coverage: CoverageCounts = DEFAULT_COVERAGE): string {
  const parts = [`《三國演義》全 ${coverage.chapters} 回原文與白話`];
  if (coverage.persons > 0) parts.push(`${coverage.persons} 位人物`);
  if (coverage.allusions > 0) parts.push(`${coverage.allusions} 則典故`);
  return `資料裡沒找到。目前收錄：${parts.join('、')}。`;
}

/** 引用檢查不通過時附在答案前面的提示（不重寫模型已吐出的內容）。 */
export const UNSURE_NOTICE = '這段回答沒能完全通過出處核對，請以標出的回號與原文為準。';

/** 一條出處（前端 SourceChip 用）。 */
export interface AnswerSource {
  chunkId: string;
  passageId: string;
  chapterNo: number;
  kind: ChunkKind;
  /** 回號 + 段號 + 片段標題（設計 §7.4） */
  label: string;
  /** 給前端顯示的短片段 */
  excerpt: string;
  score: number;
}

export interface CitationCheck {
  ok: boolean;
  /** 回答裡提到的回號（去重、升序） */
  chapterRefs: number[];
  /** 提到但不在 sources 裡的回號 */
  badChapterRefs: number[];
  /** 回答裡用「」包住、且長到需要核對的引文 */
  quotes: string[];
  /** 在命中塊裡找不到（trigram 覆蓋率 ≤ 0.9）的引文 */
  badQuotes: string[];
}

export interface AnswerDiagnostics {
  hitCount: number;
  prompt: PromptDiagnostics;
  /** 檢索層的自診斷（被閾值擋掉多少、向量路是否降級） */
  search: SearchResult['diagnostics'];
  usage: ChatUsage;
  attempts: number;
}

export type AnswerEvent =
  | { type: 'sources'; sources: AnswerSource[] }
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      mode: AnswerMode;
      answer: string;
      sources: AnswerSource[];
      latencyMs: number;
      citation: CitationCheck;
      notice: string | null;
      diagnostics: AnswerDiagnostics;
    }
  | { type: 'error'; code: AnswerErrorCode; message: string };

export interface AnswerResult {
  mode: AnswerMode;
  answer: string;
  sources: AnswerSource[];
  latencyMs: number;
  citation: CitationCheck;
  notice: string | null;
  diagnostics: AnswerDiagnostics;
}

export class AnswerError extends Error {
  readonly code: AnswerErrorCode;
  constructor(code: AnswerErrorCode, message: string) {
    super(message);
    this.name = 'AnswerError';
    this.code = code;
  }
}

/** answer.ts 需要的存儲能力：檢索 + 可選的 ask_log 落庫。 */
export interface AnswerStore extends SearchStore {
  logAsk?(row: {
    createdAt: string;
    question: string;
    hits: string;
    mode: AnswerLogMode;
    latencyMs?: number | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
  }): void;
}

/** 串流生成器的可注入形態（測試用假生成器，不必聯網）。 */
export type ChatRunner = (
  messages: ChatMessage[],
  options?: Parameters<typeof chatStream>[1],
) => AsyncGenerator<
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string; usage: ChatUsage; finishReason: string | null; attempts: number }
>;

export interface AnswerOptions {
  history?: { role: 'user' | 'assistant'; content: string }[];
  /** 檢索範圍（設計 §7.5 的 scope） */
  scope?: ChunkKind | 'all';
  topN?: number;
  minScore?: number;
  coverage?: CoverageCounts;
  /** 附加在系統提示詞後的收錄範圍說明 */
  coverageNote?: string;
  /** 聊天配置（不給就由 llm.ts 讀 .env） */
  chat?: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    maxRetries?: number;
    signal?: AbortSignal;
  };
  embed?: EmbedOptions;
  /** 強制只用 FTS（不調 embedding 服務）；降級演練與評估用 */
  skipVector?: boolean;
  embedTraditional?: (text: string) => Promise<Float32Array>;
  onWarn?: (message: string) => void;
  /** 注入假的生成器（單測用） */
  chatRunner?: ChatRunner;
  /** 時間來源（單測假造 latency） */
  now?: () => number;
  /** 是否寫 ask_log，預設寫（store 有 logAsk 時） */
  log?: boolean;
}

/** 引文核對的最低漢字數：更短的引號當成術語，不判定為編造。 */
export const MIN_QUOTE_HAN = 6;
/** 引文覆蓋率門檻（設計 §7.4：trigram 相似度 > 0.9）。 */
export const QUOTE_SIMILARITY_THRESHOLD = 0.9;

/** 從 `c001-p003` 取段號；取不到回 0。 */
export function passageSeq(passageId: string): number {
  const matched = /-p(\d{1,4})$/.exec(passageId);
  if (matched === null) return 0;
  return Number.parseInt(matched[1] ?? '0', 10);
}

/** 去掉檢索塊自帶的 `第N回 · …` 標題行（與 prompt.ts 的處理一致）。 */
export function chunkBody(text: string): string {
  return text.replace(/^第\d{1,3}回[^\n]*\n?/, '').trim();
}

/** 產出一條出處（回號 + 段號 + 標題）。 */
export function toAnswerSource(hit: SearchHit): AnswerSource {
  const body = chunkBody(hit.text);
  const firstLine = hit.text.split('\n')[0]?.trim() ?? '';
  const label =
    hit.kind === 'passage'
      ? `第${hit.chapterNo}回 · 第${passageSeq(hit.passageId)}段`
      : firstLine.slice(0, 40);
  return {
    chunkId: hit.chunkId,
    passageId: hit.passageId,
    chapterNo: hit.chapterNo,
    kind: hit.kind,
    label,
    excerpt: body.slice(0, 120),
    score: hit.score,
  };
}

/** 出處清單：按 (kind, passageId) 去重且保留最高分那條，分數降序。 */
export function toAnswerSources(hits: SearchHit[]): AnswerSource[] {
  const best = new Map<string, AnswerSource>();
  for (const hit of hits) {
    const key = `${hit.kind}:${hit.passageId}`;
    const source = toAnswerSource(hit);
    const current = best.get(key);
    if (current === undefined || source.score > current.score) best.set(key, source);
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/** 去掉空白與標點，只留可比較的字元（引文核對用）。 */
export function normalizeForCompare(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]/gu, '');
}

/** 字元三元組集合。 */
export function trigrams(text: string): Set<string> {
  const normalized = normalizeForCompare(text);
  const out = new Set<string>();
  for (let i = 0; i + 3 <= normalized.length; i += 1) out.add(normalized.slice(i, i + 3));
  return out;
}

/**
 * 引文在命中塊裡的覆蓋率 = |T(引文) ∩ T(文本)| / |T(引文)|。
 *
 * 注意這裡**不能用 Jaccard**：設計 §7.4 要的是「引文能在塊裡找到」，
 * 而塊長 200+ 字、引文 10 字時 Jaccard 上限就是 10/200 = 0.05，永遠過不了 0.9。
 * 覆蓋率對「逐字引用」為 1，對「改寫／編造」迅速掉下來，才符合設計意圖。
 */
export function quoteCoverage(quote: string, text: string): number {
  const quoteGrams = trigrams(quote);
  if (quoteGrams.size === 0) return 1;
  const textGrams = trigrams(text);
  if (textGrams.size === 0) return 0;
  let hit = 0;
  for (const gram of quoteGrams) if (textGrams.has(gram)) hit += 1;
  return hit / quoteGrams.size;
}

function hanLength(text: string): number {
  return (text.match(/\p{Script=Han}/gu) ?? []).length;
}

/** 抓出回答裡的「第N回」（容忍全角數字與空白）。 */
export function extractChapterRefs(answer: string): number[] {
  const out = new Set<number>();
  const pattern = /第\s*([0-9０-９]{1,3})\s*回/gu;
  for (const matched of answer.matchAll(pattern)) {
    const raw = matched[1] ?? '';
    const halfWidth = raw.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    const value = Number.parseInt(halfWidth, 10);
    if (Number.isFinite(value) && value > 0) out.add(value);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * 抓出需要核對的引文（「…」與『…』，漢字數 ≥ MIN_QUOTE_HAN）。
 *
 * 會排除「問句」：系統提示詞要求模型在資料不足時提出可補充的追問，
 * 實測它會把追問也寫成「曹操在左慈面前如何反應」「第70回黃忠如何斬將」，
 * 這些不是引文；若不排除，好的回答會被判成 unsure（前端跳警示）。
 * 偏離設計第 5 處，理由與 M5 要看的資料都在此。
 */
export function extractQuotes(answer: string): string[] {
  const out: string[] = [];
  const pattern = /[「『]([^「」『』]+)[」』]/gu;
  for (const matched of answer.matchAll(pattern)) {
    const quote = (matched[1] ?? '').trim();
    if (quote === '') continue;
    if (hanLength(quote) < MIN_QUOTE_HAN) continue;
    if (/[？?]$/.test(quote) || /(如何|怎麼|為何|為什麼|是何|是誰)/.test(quote)) continue;
    out.push(quote);
  }
  return out;
}

/** 拒答語句必須出現在開頭這麼多字之內，否則只是回答中段的順口一提。 */
const DECLINE_PREFIX_CHARS = 60;

/**
 * 這段回答看起來「就是拒答」嗎？
 *
 * 判準（M5 驗收集實測後收斂，見 docs/eval-log.md）：
 * ① 文字含 `NO_DATA_PHRASE`；② 那句話出現在**開頭**（超過就是回答中段的順口一提）；
 * ③ 沒有逐字引文（有引文代表真的給了原文依據）。
 *
 * 三個條件都是「形狀」而非關鍵字：實測模型會在完整回答的中段順口寫一句「資料裡沒找到…」，
 * 只比對關鍵字會把好答案誤標成拒答；反過來，庫外題模型常先說「資料裡沒找到 X」
 * 再用「資料只提到 Y（第N回）」補上下文——那仍是要判拒答，所以不再要求「沒有回號」。
 */
export function looksLikeDecline(text: string, citation: CitationCheck): boolean {
  const trimmed = text.trim();
  const hit = DECLINE_PHRASES.map((phrase) => trimmed.indexOf(phrase)).filter((index) => index >= 0);
  if (hit.length === 0) return false;
  if (Math.min(...hit) > DECLINE_PREFIX_CHARS) return false;
  if (citation.quotes.length > 0) return false;
  return true;
}

/** 引用檢查（設計 §7.4 的規則檢查）。 */
export function checkCitations(
  answer: string,
  sources: { chapterNo: number; text: string }[],
): CitationCheck {
  const available = new Set(sources.map((s) => s.chapterNo));
  const chapterRefs = extractChapterRefs(answer);
  const badChapterRefs = chapterRefs.filter((no) => !available.has(no));

  const quotes = extractQuotes(answer);
  const badQuotes = quotes.filter((quote) => {
    let best = 0;
    for (const source of sources) {
      const coverage = quoteCoverage(quote, source.text);
      if (coverage > best) best = coverage;
      if (best > QUOTE_SIMILARITY_THRESHOLD) return false;
    }
    return true;
  });

  return {
    ok: badChapterRefs.length === 0 && badQuotes.length === 0,
    chapterRefs,
    badChapterRefs,
    quotes,
    badQuotes,
  };
}

/** hits 為空時的結果（不調模型）。 */
export function notFoundResult(coverage: CoverageCounts = DEFAULT_COVERAGE): AnswerResult {
  return {
    mode: 'not_found',
    answer: buildNotFoundAnswer(coverage),
    sources: [],
    latencyMs: 0,
    citation: { ok: true, chapterRefs: [], badChapterRefs: [], quotes: [], badQuotes: [] },
    notice: null,
    diagnostics: {
      hitCount: 0,
      prompt: {
        systemTokens: 0,
        contextTokens: 0,
        historyTokens: 0,
        questionTokens: 0,
        sourcesIncluded: 0,
        sourcesDropped: 0,
        blocksTruncated: 0,
        historyTurnsIncluded: 0,
        historyTurnsDropped: 0,
      },
      search: {
        ftsCount: 0,
        vecCount: 0,
        fusedCount: 0,
        belowThreshold: 0,
        minScore: 0,
        topN: 0,
        vecUsed: false,
        vecError: null,
      },
      usage: {},
      attempts: 0,
    },
  };
}

/**
 * 問答主流程（串流）。事件順序與設計 §7.5 一致：`sources` → `delta`* → `done`。
 * 出錯時以 `error` 事件結束（server 負責把它映射成 HTTP 狀態或 SSE 事件）。
 */
export async function* answerStream(
  store: AnswerStore,
  question: string,
  options: AnswerOptions = {},
): AsyncGenerator<AnswerEvent, void, void> {
  const trimmed = question.trim();
  if (trimmed === '') {
    yield { type: 'error', code: 'bad_request', message: '問題不能為空' };
    return;
  }

  const now = options.now ?? Date.now;
  const startedAt = now();
  const coverage = options.coverage ?? DEFAULT_COVERAGE;

  const result = await search(store, trimmed, {
    limit: options.topN ?? DEFAULT_TOP_N,
    ...(options.scope === undefined || options.scope === 'all' ? {} : { kind: options.scope }),
    ...(options.minScore === undefined ? {} : { minScore: options.minScore }),
    ...(options.embed === undefined ? {} : { embed: options.embed }),
    ...(options.skipVector === undefined ? {} : { skipVector: options.skipVector }),
    ...(options.embedTraditional === undefined ? {} : { embedTraditional: options.embedTraditional }),
    ...(options.onWarn === undefined ? {} : { onWarn: options.onWarn }),
  });

  const sources = toAnswerSources(result.hits);

  // §7.4：hits 為空 → 不調模型，直接拒答
  if (result.hits.length === 0) {
    const empty = notFoundResult(coverage);
    const latencyMs = now() - startedAt;
    writeLog(store, options, { question: trimmed, mode: 'not_found', hits: [], latencyMs });
    yield { type: 'sources', sources: [] };
    yield {
      type: 'done',
      mode: 'not_found',
      answer: empty.answer,
      sources: [],
      latencyMs,
      citation: empty.citation,
      notice: null,
      diagnostics: { ...empty.diagnostics, search: result.diagnostics },
    };
    return;
  }

  const promptSources: PromptSource[] = result.hits.map((hit) => ({
    chunkId: hit.chunkId,
    passageId: hit.passageId,
    chapterNo: hit.chapterNo,
    kind: hit.kind,
    text: hit.text,
  }));
  const built = buildPrompt({
    question: trimmed,
    sources: promptSources,
    ...(options.history === undefined ? {} : { history: options.history }),
    ...(options.coverageNote === undefined ? {} : { coverageNote: options.coverageNote }),
  });

  yield { type: 'sources', sources };

  const runner: ChatRunner = options.chatRunner ?? chatStream;
  let text = '';
  let usage: ChatUsage = {};
  let attempts = 0;
  try {
    for await (const event of runner(built.messages, options.chat ?? {})) {
      if (event.type === 'delta') {
        text += event.text;
        yield { type: 'delta', text: event.text };
        continue;
      }
      text = event.text;
      usage = event.usage;
      attempts = event.attempts;
    }
  } catch (error) {
    const code: AnswerErrorCode = error instanceof ChatTimeoutError ? 'chat_timeout' : 'chat_failed';
    // 給使用者看的話用我們自己的說法；上游原文只進 log（見 chatFailureMessage 的註解）。
    const detail = error instanceof Error ? error.message : String(error);
    const message =
      error instanceof ChatTimeoutError
        ? '模型回應超時，請重試'
        : error instanceof ChatError
          ? chatFailureMessage(error.status)
          : '模型調用失敗，請重試';
    writeLog(store, options, {
      question: trimmed,
      // 上游失敗要記成 error，不能記成 not_found —— 否則統計（與 M5 評估的拒答率）
      // 會把「模型掛了」算成「模型判定資料裡沒有」，故障期間看起來反而更漂亮。
      mode: 'error',
      hits: sources.map((s) => s.chunkId),
      latencyMs: now() - startedAt,
      errorCode: code,
      errorMessage: detail,
    });
    yield { type: 'error', code, message };
    return;
  }

  // 有命中、模型也回完了，卻一個字都沒有 —— 推理模型把 max_tokens 全用在思考時就是這樣。
  // 這種「空回答」不能當成 answered 送給前端（使用者會看到空白氣泡），要老實報錯。
  if (text.trim() === '') {
    const message = '模型沒有產出內容（思考長度可能用盡），請重試或把問題問得更具體';
    writeLog(store, options, {
      question: trimmed,
      mode: 'error',
      hits: sources.map((s) => s.chunkId),
      latencyMs: now() - startedAt,
      promptTokens: usage.promptTokens ?? null,
      completionTokens: usage.completionTokens ?? null,
      errorCode: 'empty_answer',
      errorMessage: message,
    });
    yield { type: 'error', code: 'empty_answer', message };
    return;
  }

  const citation = checkCitations(
    text,
    result.hits.map((hit) => ({ chapterNo: hit.chapterNo, text: hit.text })),
  );
  /*
   * 三種結果：
   *  - 模型自己說「資料裡沒找到」且**沒有引用到任何原文** → not_found。
   *    檢索層擋不住庫外問題（向量路對任何問題都回 30 條，見 search.ts 檔頭實測），
   *    所以「有沒有資料」是由模型看著資料判斷的，這裡照它的話歸類，M5 的「庫外拒答率」才有辦法量。
   *    ⚠️ 兩次實測都證明「只憑那句話歸類」會誤判：
   *    ① 問「空城計是怎麼回事？」時模型開頭說「『空城計』這個詞資料裡沒找到」，
   *       但緊接著引了第95回兩段原文 —— 那是**答對了**。
   *    ② 正式頁面上問「關羽的性格是怎樣的？」，模型在**完整回答的中段**順口寫了
   *       「資料裡沒找到…」相關敘述，同樣沒有引號，結果整篇好答案被貼上拒答標題
   *       （前端會顯示「資料裡沒找到」+ 一段真回答，自相矛盾）。
   *    所以判準收緊成「像拒答」的四個條件同時成立才算（見 looksLikeDecline）。
   *  - 引用核對通過 → answered；不通過 → unsure + 提示語。
   */
  const mode: AnswerMode = looksLikeDecline(text, citation)
    ? 'not_found'
    : citation.ok
      ? 'answered'
      : 'unsure';
  const notice = mode === 'unsure' ? UNSURE_NOTICE : null;
  const answer = mode === 'unsure' ? `${UNSURE_NOTICE}\n\n${text}` : text;
  const latencyMs = now() - startedAt;

  writeLog(store, options, {
    question: trimmed,
    mode,
    hits: sources.map((s) => `${s.chunkId}@${s.score.toFixed(4)}`),
    latencyMs,
    promptTokens: usage.promptTokens ?? null,
    completionTokens: usage.completionTokens ?? null,
    citation,
  });

  yield {
    type: 'done',
    mode,
    answer,
    sources,
    latencyMs,
    citation,
    notice,
    diagnostics: {
      hitCount: result.hits.length,
      prompt: built.diagnostics,
      search: result.diagnostics,
      usage,
      attempts,
    },
  };
}

/** 非串流包裝（評估腳本與 API 測試用）。 */
export async function answerOnce(
  store: AnswerStore,
  question: string,
  options: AnswerOptions = {},
): Promise<AnswerResult> {
  for await (const event of answerStream(store, question, options)) {
    if (event.type === 'done') {
      return {
        mode: event.mode,
        answer: event.answer,
        sources: event.sources,
        latencyMs: event.latencyMs,
        citation: event.citation,
        notice: event.notice,
        diagnostics: event.diagnostics,
      };
    }
    if (event.type === 'error') throw new AnswerError(event.code, event.message);
  }
  throw new AnswerError('chat_failed', '問答流程沒有產生結果');
}

interface LogInput {
  question: string;
  mode: AnswerLogMode;
  hits: string[];
  latencyMs: number;
  promptTokens?: number | null;
  completionTokens?: number | null;
  citation?: CitationCheck;
  errorCode?: AnswerErrorCode;
  errorMessage?: string;
}

function writeLog(store: AnswerStore, options: AnswerOptions, input: LogInput): void {
  if (options.log === false || typeof store.logAsk !== 'function') return;
  const logAsk = store.logAsk.bind(store);
  try {
    logAsk({
      createdAt: new Date().toISOString(),
      question: input.question,
      // hits 存 JSON 字串（ask_log.hits 是 TEXT）；連同引用檢查一起存，M5 評估要用
      hits: JSON.stringify({
        hits: input.hits,
        ...(input.citation === undefined ? {} : { citation: input.citation, citationOk: input.citation.ok }),
        ...(input.errorCode === undefined
          ? {}
          : { error: { code: input.errorCode, message: input.errorMessage } }),
      }),
      mode: input.mode,
      latencyMs: input.latencyMs,
      promptTokens: input.promptTokens ?? null,
      completionTokens: input.completionTokens ?? null,
    });
  } catch (error) {
    (options.onWarn ?? ((message: string) => console.warn(message)))(
      `ask_log 寫入失敗：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
