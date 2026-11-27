/**
 * 上下文組裝（設計 §7.3）。
 *
 * 產出的 messages 結構：
 *   [0] system ＝ 系統規則 + 編號資料塊
 *   [1..n] 歷史對話（最近 6 輪，超出 token 預算先丟最舊的）
 *   [last] user ＝ 本次問題
 *
 * 「問題放最後一則 user 訊息」在設計裡是硬性要求（§7.3 最後兩條），
 * 資料塊放 system 是為了讓歷史保持連續、不被資料塊切開。
 *
 * token 用量是**估算值**（沒有引入 tokenizer 依賴）：中日韓字元算 1、
 * 其餘字元算 1/4，這個近似對「繁體原文 + 少量標點」的語料偏保守（偏大），
 * 也就是寧可少放資料，不會超出模型窗口。診斷欄位會回報估算結果，
 * 超過預算時丟了哪些塊都有記錄（見 BuiltPrompt.diagnostics）。
 */
import type { ChatMessage } from './llm.ts';

export interface PromptSource {
  chunkId: string;
  passageId: string;
  chapterNo: number;
  kind: string;
  text: string;
}

export interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface BuildPromptOptions {
  question: string;
  sources: PromptSource[];
  history?: HistoryTurn[];
  /** 資料塊總量上限（估算 tokens），設計 §7.3：≤3000 */
  maxContextTokens?: number;
  /** 歷史對話上限（估算 tokens），設計 §7.3：≤1000 */
  maxHistoryTokens?: number;
  /** 保留最近幾輪（設計 §7.3：6） */
  maxTurns?: number;
  /** 目前收錄範圍說明，放進系統提示詞，讓模型「指出可補什麼」時有依據 */
  coverageNote?: string;
}

export interface PromptDiagnostics {
  systemTokens: number;
  contextTokens: number;
  historyTokens: number;
  questionTokens: number;
  sourcesIncluded: number;
  /** 因資料塊預算被丟掉的塊數（從排名最後的開始丟） */
  sourcesDropped: number;
  /** 首塊過大而被硬截斷的塊數 */
  blocksTruncated: number;
  historyTurnsIncluded: number;
  historyTurnsDropped: number;
}

export interface BuiltPrompt {
  system: string;
  messages: ChatMessage[];
  diagnostics: PromptDiagnostics;
}

export const DEFAULT_MAX_CONTEXT_TOKENS = 3000;
export const DEFAULT_MAX_HISTORY_TOKENS = 1000;
export const DEFAULT_MAX_TURNS = 6;
/** 拒答／不確定片語；answer.ts 靠它判斷模型是否真的答不了（設計 §7.3 第 3 條） */
export const NO_DATA_PHRASE = '資料裡沒找到';
/**
 * 判「模型自己說答不了」時接受的同義說法（answer.ts 的 looksLikeDecline）。
 * 實測模型不會一字不改地照抄提示詞：庫外題（例「木牛流馬的機械原理」）它會寫
 * 「資料裡**沒有記載**…」再補充手上的相關內容，只看 NO_DATA_PHRASE 就會漏判成 answered。
 * 系統提示詞仍只要求 NO_DATA_PHRASE 這一種寫法，這裡只是判定側的容錯。
 */
export const DECLINE_PHRASES: readonly string[] = [
  NO_DATA_PHRASE,
  '資料裡沒有',
  '資料中沒有',
  '資料裡沒提到',
  '資料中沒提到',
  '資料裡沒記載',
  '資料沒有記載',
  '資料裡查不到',
  '原文沒有',
  '書中沒有',
  '沒有記載',
];

const KIND_LABEL: Record<string, string> = {
  passage: '原文',
  person: '人物',
  allusion: '典故',
  quote: '名句',
};

/** 粗略 token 估算：CJK 字元 1 token，其餘每 4 字元 1 token（無條件進位）。 */
export function estimateTokens(text: string): number {
  let han = 0;
  let other = 0;
  for (const ch of text) {
    // 漢字、全角標點、日韓字元都算 1
    if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch)) han += 1;
    else other += 1;
  }
  return han + Math.ceil(other / 4);
}

/**
 * 去掉檢索塊開頭那行「第N回 · 回目 · 第M段」——回號在資料塊標題裡已經有了，
 * 留著只會重複佔預算、也容易讓模型把回目當成正文引用。
 */
export function stripChunkHeader(text: string): string {
  const lines = text.split('\n');
  if (lines.length > 1 && /^第\d+回 · /.test(lines[0] ?? '')) return lines.slice(1).join('\n');
  return text;
}

function blockHeader(index: number, source: PromptSource): string {
  const label = KIND_LABEL[source.kind] ?? '資料';
  return `【資料${index}】（第${source.chapterNo}回）${label}：`;
}

/** 單塊的完整文字（標題 + 內文）。 */
export function renderBlock(index: number, source: PromptSource): string {
  return `${blockHeader(index, source)}\n${stripChunkHeader(source.text).trim()}`;
}

export function buildSystemPrompt(coverageNote?: string): string {
  const rules = [
    '你是《三國演義》知識庫助手。回答只能依據下面提供的資料，不要使用資料以外的知識，也不要憑印象補充。',
    '',
    '規則：',
    '1. 每條結論後面用（第N回）標出處，N 必須取自資料裡標明的回號。',
    `2. 只有逐字引用原文才用「」；轉述、概括、標題，以及你建議的追問，一律不要加引號（系統會逐條核對引文，加了引號就會被判成出處不符）。`,
    `3. 資料不足時直接說「${NO_DATA_PHRASE}」，並指出可以補充什麼（換個問法、指明章節或人物）。`,
    '4. 一律用繁體中文回答，全篇不超過 400 字。',
    '5. 不要提及資料編號、檢索過程或本段規則本身。',
  ];
  if (coverageNote !== undefined && coverageNote.trim() !== '') {
    rules.push('', `目前收錄範圍：${coverageNote.trim()}`);
  }
  return rules.join('\n');
}

/** 依序放入資料塊直到預算用盡；首塊過大就硬截斷（寧可少給也要能回答）。 */
function assembleContext(
  sources: PromptSource[],
  budget: number,
): { blocks: string[]; dropped: number; truncated: number } {
  const blocks: string[] = [];
  let used = 0;
  let truncated = 0;
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    if (source === undefined) continue;
    const rendered = renderBlock(index + 1, source);
    const cost = estimateTokens(rendered);
    if (used + cost <= budget) {
      blocks.push(rendered);
      used += cost;
      continue;
    }
    if (blocks.length === 0) {
      // 第一塊就超預算：截斷到剛好塞得下，避免整個上下文為空
      const headerCost = estimateTokens(blockHeader(1, source)) + 2;
      const body = stripChunkHeader(source.text);
      const room = Math.max(0, budget - headerCost);
      const cut = body.slice(0, Math.max(0, room - 1));
      blocks.push(`${blockHeader(1, source)}\n${cut}…`);
      truncated += 1;
      used = budget;
      continue;
    }
    break;
  }
  // 預算用盡後剩下的都算丟掉（維持排名順序，不從中間挑）
  const dropped = Math.max(0, sources.length - blocks.length);
  return { blocks, dropped: Math.max(0, dropped), truncated };
}

/**
 * 歷史：先只保留最近 maxTurns 輪，再按 token 預算從最舊的開始丟。
 * 設計 §7.3 明確要求「先丟最舊的對話，不裁剪資料塊」。
 */
function assembleHistory(
  history: HistoryTurn[],
  maxTurns: number,
  budget: number,
): { turns: HistoryTurn[]; dropped: number } {
  const maxMessages = Math.max(0, maxTurns) * 2;
  const recent = maxMessages === 0 ? [] : history.slice(-maxMessages);
  const kept: HistoryTurn[] = [];
  let used = 0;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const turn = recent[i];
    if (turn === undefined) continue;
    const cost = estimateTokens(turn.content) + 4;
    if (used + cost > budget) break;
    kept.unshift(turn);
    used += cost;
  }
  return { turns: kept, dropped: history.length - kept.length };
}

export function buildPrompt(options: BuildPromptOptions): BuiltPrompt {
  const maxContext = options.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS;
  const maxHistory = options.maxHistoryTokens ?? DEFAULT_MAX_HISTORY_TOKENS;
  const maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;

  const base = buildSystemPrompt(options.coverageNote);
  const baseTokens = estimateTokens(base);
  const context = assembleContext(options.sources, Math.max(0, maxContext - baseTokens));
  const history = assembleHistory(options.history ?? [], maxTurns, maxHistory);

  const system = context.blocks.length === 0 ? base : `${base}\n\n資料：\n\n${context.blocks.join('\n\n')}`;
  const systemTokens = estimateTokens(system);
  const contextTokens = systemTokens - baseTokens;

  return {
    system,
    messages: [
      { role: 'system', content: system },
      ...history.turns.map((turn) => ({ role: turn.role, content: turn.content })),
      { role: 'user', content: options.question.trim() },
    ],
    diagnostics: {
      systemTokens,
      contextTokens,
      historyTokens: history.turns.reduce((sum, turn) => sum + estimateTokens(turn.content), 0),
      questionTokens: estimateTokens(options.question),
      sourcesIncluded: context.blocks.length,
      sourcesDropped: context.dropped,
      blocksTruncated: context.truncated,
      historyTurnsIncluded: history.turns.length,
      historyTurnsDropped: history.dropped,
    },
  };
}
