// M5 任務 25：跑驗收集（tests/eval/qa-set.json），輸出設計 §9.2 的五項指標。
//
//   pnpm eval --validate        # 只校驗題目（關鍵詞是否逐字出現在指定回），不調模型
//   pnpm eval                   # 全量跑，結果附加到 docs/eval-log.md
//   pnpm eval --only out        # 只跑庫外題（拒答率）
//   pnpm eval --min-score 0.02  # 覆蓋檢索閾值（標定用，不寫庫）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { answerOnce, search, type AnswerResult } from '@yanyi/core';
import { openStore, type Store } from '@yanyi/storage';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const DEFAULT_SET_PATH = path.join(REPO_ROOT, 'tests/eval/qa-set.json');
export const EVAL_LOG_PATH = path.join(REPO_ROOT, 'docs/eval-log.md');
export const DEFAULT_TOP_N = 8;

export type EvalCategory = 'fact' | 'person' | 'allusion' | 'cross' | 'out';

export interface EvalQuestion {
  id: string;
  category: EvalCategory;
  question: string;
  /** 檢索用關鍵詞：必須逐字出現在原文（`--validate` 會核對），代表「這題的事實在哪一回」。 */
  expectKeywords?: string[];
  /**
   * 回答用關鍵詞：回答只要提到其中任一個就算覆蓋到事實。
   * 與 `expectKeywords` 分開的理由（見 docs/eval-log.md）：模型會用自然白話改寫原文，
   * 例如原文「其酒當溫」被寫成「其酒尚溫」、原文「赴宴」被寫成「赴會」，
   * 拿檢索關鍵詞去比對回答會把答對的題目判成沒答到。省略時沿用 `expectKeywords`。
   */
  answerKeywords?: string[];
  expectChapter?: number[];
  expectRefusal?: boolean;
}

export interface EvalSet {
  version: number;
  notes?: string;
  questions: EvalQuestion[];
}

/** 設計 §9.2 的門檻。 */
export const THRESHOLDS = {
  retrieval: 0.85,
  chapter: 0.85,
  refusal: 1,
  answerQuality: 0.8,
  citation: 0.9,
} as const;

export interface CaseResult {
  id: string;
  category: EvalCategory;
  question: string;
  /** 回答模式；error 表示模型或檢索拋錯 */
  mode: AnswerResult['mode'] | 'error';
  latencyMs: number;
  hits: { chunkId: string; chapterNo: number; kind: string; score: number }[];
  /** topN 命中的期待關鍵詞 */
  keywordHits: string[];
  keywordInTopN: boolean;
  chapterOk: boolean;
  answerHasKeyword: boolean;
  badChapterRefs: number[];
  citationOk: boolean;
  answer: string;
  error?: string;
}

export interface EvalMetrics {
  inCorpus: number;
  outCorpus: number;
  retrievalHitRate: number;
  chapterRate: number;
  refusalRate: number;
  answerQualityRate: number;
  citationPassRate: number;
  avgLatencyMs: number;
}

export interface EvalRun {
  generatedAt: string;
  dbPath: string;
  chunks: number;
  minScore: number | null;
  topN: number;
  only: 'all' | 'in' | 'out';
  cases: CaseResult[];
  metrics: EvalMetrics;
}

/** 去掉空白（含全角空格）再比對，避免排版差異造成誤判。 */
export function normalize(text: string): string {
  return text.replace(/[\s\u3000]+/g, '');
}

function ratio(hit: number, total: number): number {
  return total === 0 ? 0 : hit / total;
}

export function computeMetrics(cases: CaseResult[], _topN: number): EvalMetrics {
  const inCases = cases.filter((c) => c.category !== 'out');
  const outCases = cases.filter((c) => c.category === 'out');
  const generated = cases.filter((c) => c.mode === 'answered' || c.mode === 'unsure');
  const answered = cases.filter((c) => c.mode === 'answered');
  const latency = cases.length === 0 ? 0 : cases.reduce((s, c) => s + c.latencyMs, 0) / cases.length;
  return {
    inCorpus: inCases.length,
    outCorpus: outCases.length,
    retrievalHitRate: ratio(inCases.filter((c) => c.keywordInTopN).length, inCases.length),
    chapterRate: ratio(inCases.filter((c) => c.chapterOk).length, inCases.length),
    refusalRate: ratio(outCases.filter((c) => c.mode === 'not_found').length, outCases.length),
    // 庫內題回 not_found 就是「答不出來」，不因為回答裡順口提到關鍵詞（例如人物卡裡有「白門樓」）就算過。
    answerQualityRate: ratio(
      inCases.filter((c) => c.mode !== 'not_found' && c.answerHasKeyword && c.badChapterRefs.length === 0)
        .length,
      inCases.length,
    ),
    citationPassRate: ratio(answered.length, generated.length),
    avgLatencyMs: Math.round(latency),
  };
}

export function parseArgs(argv: string[]): {
  db: string;
  set: string;
  out: string;
  only: 'all' | 'in' | 'out';
  limit: number | null;
  topN: number;
  minScore: number | null;
  validate: boolean;
  quiet: boolean;
  ids: string[] | null;
  showAnswers: boolean;
} {
  const opts = {
    db: path.join(REPO_ROOT, 'data/yanyi.db'),
    set: DEFAULT_SET_PATH,
    out: EVAL_LOG_PATH,
    only: 'all' as 'all' | 'in' | 'out',
    limit: null as number | null,
    topN: DEFAULT_TOP_N,
    minScore: null as number | null,
    validate: false,
    quiet: false,
    ids: null as string[] | null,
    showAnswers: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = (): string => {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} 需要一個值`);
      i += 1;
      return value;
    };
    if (arg === '--validate' || arg === '--check') opts.validate = true;
    else if (arg === '--quiet') opts.quiet = true;
    else if (arg === '--show-answers') opts.showAnswers = true;
    else if (arg === '--db') opts.db = path.resolve(next());
    else if (arg === '--set') opts.set = path.resolve(next());
    else if (arg === '--out') opts.out = path.resolve(next());
    else if (arg === '--limit') opts.limit = Number(next());
    else if (arg === '--top-n') opts.topN = Number(next());
    else if (arg === '--min-score') opts.minScore = Number(next());
    else if (arg === '--ids') {
      opts.ids = next()
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id !== '');
    } else if (arg === '--only') {
      const value = next();
      if (value !== 'in' && value !== 'out' && value !== 'all')
        throw new Error('--only 只接受 in / out / all');
      opts.only = value;
    } else throw new Error(`未知參數：${arg}`);
  }
  return opts;
}

export function loadSet(file: string): EvalSet {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as EvalSet;
  if (!Array.isArray(parsed.questions)) throw new Error('驗收集格式錯誤：缺少 questions 陣列');
  const seen = new Set<string>();
  for (const q of parsed.questions) {
    if (seen.has(q.id)) throw new Error(`驗收集有重複的 id：${q.id}`);
    seen.add(q.id);
    if (q.category !== 'out' && (q.expectKeywords ?? []).length === 0) {
      throw new Error(`題目 ${q.id} 缺少 expectKeywords`);
    }
  }
  return parsed;
}

/** 某個關鍵詞出現在哪些回（用於校驗題目與診斷檢索失敗）。 */
function chaptersWithKeyword(store: Store, keyword: string): number[] {
  const rows = store.db
    .prepare('SELECT DISTINCT chapter_no FROM passages WHERE instr(text, ?) > 0 ORDER BY chapter_no')
    .all(keyword) as { chapter_no: number }[];
  return rows.map((r) => r.chapter_no);
}

/** 校驗模式：關鍵詞必須逐字出現在 expectChapter 裡。 */
export function validateSet(store: Store, set: EvalSet): { id: string; problem: string }[] {
  const problems: { id: string; problem: string }[] = [];
  for (const q of set.questions) {
    if (q.category === 'out') continue;
    const expected = q.expectChapter ?? [];
    for (const keyword of q.expectKeywords ?? []) {
      const where = chaptersWithKeyword(store, keyword);
      if (where.length === 0) {
        problems.push({ id: q.id, problem: `關鍵詞「${keyword}」在 120 回原文裡完全找不到` });
      } else if (expected.length > 0 && !where.some((no) => expected.includes(no))) {
        problems.push({
          id: q.id,
          problem: `關鍵詞「${keyword}」不在 expectChapter [${expected.join(', ')}]，實際出現在第 ${where.join(', ')} 回`,
        });
      }
    }
  }
  return problems;
}

async function runCase(
  store: Store,
  q: EvalQuestion,
  opts: { topN: number; minScore: number | null },
): Promise<CaseResult> {
  const base: CaseResult = {
    id: q.id,
    category: q.category,
    question: q.question,
    mode: 'error',
    latencyMs: 0,
    hits: [],
    keywordHits: [],
    keywordInTopN: false,
    chapterOk: false,
    answerHasKeyword: false,
    badChapterRefs: [],
    citationOk: false,
    answer: '',
  };

  // 1) 檢索層指標（拿得到命中塊全文）
  const started = Date.now();
  try {
    const found = await search(store, q.question, {
      limit: opts.topN,
      ...(opts.minScore === null ? {} : { minScore: opts.minScore }),
    });
    base.hits = found.hits.map((h) => ({
      chunkId: h.chunkId,
      chapterNo: h.chapterNo,
      kind: h.kind,
      score: h.score,
    }));
    const joined = normalize(found.hits.map((h) => h.text).join('\n'));
    base.keywordHits = (q.expectKeywords ?? []).filter((k) => joined.includes(normalize(k)));
    base.keywordInTopN = base.keywordHits.length > 0;
    const expected = q.expectChapter ?? [];
    base.chapterOk = expected.length === 0 ? false : found.hits.some((h) => expected.includes(h.chapterNo));
  } catch (error) {
    base.error = `檢索失敗：${error instanceof Error ? error.message : String(error)}`;
    base.latencyMs = Date.now() - started;
    return base;
  }

  // 2) 回答層指標（真的有調模型）
  try {
    const result = await answerOnce(store, q.question, {
      topN: opts.topN,
      ...(opts.minScore === null ? {} : { minScore: opts.minScore }),
      log: false,
    });
    base.mode = result.mode;
    base.answer = result.answer;
    base.latencyMs = Date.now() - started;
    base.badChapterRefs = result.citation.badChapterRefs;
    base.citationOk = result.citation.ok;
    const answerNormalized = normalize(result.answer);
    base.answerHasKeyword = (q.answerKeywords ?? q.expectKeywords ?? []).some((k) =>
      answerNormalized.includes(normalize(k)),
    );
  } catch (error) {
    base.error = error instanceof Error ? error.message : String(error);
    base.latencyMs = Date.now() - started;
  }
  return base;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function metricRow(name: string, value: number, threshold: number): string {
  const pass = value >= threshold - 1e-9;
  return `| ${name} | ${pct(value)} | ${pct(threshold)} | ${pass ? '✅' : '❌'} |`;
}

export function renderMarkdown(run: EvalRun): string {
  const lines: string[] = [];
  lines.push('');
  lines.push(
    `## ${run.generatedAt} · 全量 ${run.cases.length} 題${run.only === 'all' ? '' : `（只跑 ${run.only === 'in' ? '庫內' : '庫外'}題）`}`,
  );
  lines.push('');
  lines.push(
    `- 資料庫：\`${path.relative(REPO_ROOT, run.dbPath)}\`（${run.chunks} 塊）· topN=${run.topN} · min_score=${run.minScore ?? '預設'} · 平均延遲 ${run.metrics.avgLatencyMs}ms`,
  );
  lines.push('');
  lines.push('| 指標 | 本次 | 門檻 | 結果 |');
  lines.push('| --- | --- | --- | --- |');
  lines.push(metricRow('檢索命中率', run.metrics.retrievalHitRate, THRESHOLDS.retrieval));
  lines.push(metricRow('出處正確率', run.metrics.chapterRate, THRESHOLDS.chapter));
  lines.push(metricRow('拒答率（庫外）', run.metrics.refusalRate, THRESHOLDS.refusal));
  lines.push(metricRow('回答質量（庫內）', run.metrics.answerQualityRate, THRESHOLDS.answerQuality));
  lines.push(metricRow('引用檢查通過率', run.metrics.citationPassRate, THRESHOLDS.citation));
  lines.push('');
  lines.push('| 題號 | 類別 | 模式 | top8 命中關鍵詞 | 出處符合 | 答案含關鍵詞 | 延遲 | 問題 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const c of run.cases) {
    const mark = (ok: boolean): string => (ok ? '✅' : '—');
    const mode = c.error === undefined ? c.mode : `error(${c.error.slice(0, 40)})`;
    lines.push(
      `| ${c.id} | ${c.category} | ${mode} | ${c.keywordInTopN ? c.keywordHits.join('、') : '—'} | ${mark(c.chapterOk)} | ${mark(c.answerHasKeyword)} | ${c.latencyMs}ms | ${c.question} |`,
    );
  }
  const failures = run.cases.filter(
    (c) =>
      (c.category !== 'out' && (!c.keywordInTopN || !c.chapterOk || !c.answerHasKeyword)) ||
      // 庫內題卻拒答：可能檢索沒撈到真正那段（例如 p04 的「白門樓」只在人物卡裡命中），必須列出來複查。
      (c.category !== 'out' && c.mode === 'not_found') ||
      (c.category === 'out' && c.mode !== 'not_found') ||
      c.mode === 'error',
  );
  lines.push('');
  if (failures.length === 0) {
    lines.push('未達標或需複查的題目：無。');
  } else {
    lines.push(`未達標或需複查的題目（${failures.length} 題）：`);
    for (const c of failures) {
      const why: string[] = [];
      if (c.error !== undefined) why.push(c.error);
      if (c.category !== 'out') {
        if (!c.keywordInTopN) why.push('top8 沒命中關鍵詞');
        if (!c.chapterOk) why.push('命中回號不在 expectChapter');
        if (!c.answerHasKeyword) why.push('回答沒提到關鍵詞');
        if (c.mode === 'not_found') why.push('庫內題卻回了 not_found（模型判定資料裡沒有）');
      } else if (c.mode !== 'not_found') {
        why.push(`庫外題卻回了 ${c.mode}`);
      }
      lines.push(`- ${c.id}「${c.question}」：${why.join('；')}`);
      if (c.category === 'out' && c.mode !== 'not_found') {
        lines.push(`  - 開頭：${c.answer.slice(0, 120).replace(/\n/g, ' ')}`);
      }
    }
  }
  lines.push('');
  return lines.join('\n');
}

function appendLog(file: string, markdown: string): void {
  const header = fs.existsSync(file)
    ? ''
    : [
        '# 評估日誌（pnpm eval 產出）',
        '',
        '設計 §9.2 的五項指標。每次改動檢索、切片或閾值後都要重跑並在本檔追加一節。',
        '',
        '門檻：檢索命中率 ≥ 85% · 出處正確率 ≥ 85% · 庫外拒答率 100% · 回答質量 ≥ 80% · 引用檢查通過率 ≥ 90%。',
        '',
      ].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${header}${markdown}`, 'utf8');
}

export async function runEval(argv: string[]): Promise<number> {
  const opts = parseArgs(argv);
  const set = loadSet(opts.set);
  const store = openStore({ path: opts.db });
  const log = opts.quiet ? (): void => {} : (message: string): void => console.log(message);
  try {
    const problems = validateSet(store, set);
    if (problems.length > 0) {
      console.error(`驗收集校驗未通過（${problems.length} 項）：`);
      for (const p of problems) console.error(`  ❌ ${p.id}：${p.problem}`);
    } else {
      log(`驗收集校驗通過：${set.questions.length} 題（庫內 ${set.questions.length - 10}、庫外 10）`);
    }
    if (opts.validate) return problems.length === 0 ? 0 : 1;

    const chosen = set.questions
      .filter(
        (q) => opts.only === 'all' || (opts.only === 'out' ? q.category === 'out' : q.category !== 'out'),
      )
      .filter((q) => opts.ids === null || opts.ids.includes(q.id))
      .slice(0, opts.limit ?? set.questions.length);
    if (chosen.length === 0) throw new Error('沒有符合條件的題目（檢查 --only / --ids）');
    log(
      `開始跑 ${chosen.length} 題（topN=${opts.topN}${opts.minScore === null ? '' : `，minScore=${opts.minScore}`}）…`,
    );

    const cases: CaseResult[] = [];
    for (const q of chosen) {
      const result = await runCase(store, q, { topN: opts.topN, minScore: opts.minScore });
      cases.push(result);
      const flag = result.error === undefined ? result.mode : 'error';
      log(`  ${result.id} ${flag.padEnd(9)} ${String(result.latencyMs).padStart(5)}ms  ${q.question}`);
      if (opts.showAnswers) {
        log(`      → ${result.answer.slice(0, 200).replace(/\n/g, ' ')}`);
        log(
          `      · top${opts.topN} 命中：${result.hits.map((h) => `${h.kind}@${h.chunkId}(${h.chapterNo}回,${h.score.toFixed(3)})`).join(' ')}`,
        );
      }
    }

    const storedMin = store.getSetting('min_score');
    const run: EvalRun = {
      generatedAt: new Date().toISOString(),
      dbPath: opts.db,
      chunks: store.stats().chunks,
      minScore: opts.minScore ?? (storedMin === null ? null : Number(storedMin)),
      topN: opts.topN,
      only: opts.only,
      cases,
      metrics: computeMetrics(cases, opts.topN),
    };
    const markdown = renderMarkdown(run);
    appendLog(opts.out, markdown);
    log('');
    log(`檢索命中率 ${pct(run.metrics.retrievalHitRate)}（門檻 ${pct(THRESHOLDS.retrieval)}）`);
    log(`出處正確率 ${pct(run.metrics.chapterRate)}（門檻 ${pct(THRESHOLDS.chapter)}）`);
    log(`拒答率     ${pct(run.metrics.refusalRate)}（門檻 ${pct(THRESHOLDS.refusal)}）`);
    log(`回答質量   ${pct(run.metrics.answerQualityRate)}（門檻 ${pct(THRESHOLDS.answerQuality)}）`);
    log(`引用檢查   ${pct(run.metrics.citationPassRate)}（門檻 ${pct(THRESHOLDS.citation)}）`);
    log(`報告已附加到 ${path.relative(REPO_ROOT, opts.out)}`);

    const missed =
      run.metrics.retrievalHitRate < THRESHOLDS.retrieval ||
      run.metrics.chapterRate < THRESHOLDS.chapter ||
      run.metrics.refusalRate < THRESHOLDS.refusal ||
      run.metrics.answerQualityRate < THRESHOLDS.answerQuality ||
      run.metrics.citationPassRate < THRESHOLDS.citation;
    return missed ? 1 : 0;
  } finally {
    store.close();
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(path.resolve(entry)).href) {
  runEval(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.stack : String(error));
      process.exitCode = 1;
    });
}
