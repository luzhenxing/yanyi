/**
 * 混合檢索（設計 §7.1 查詢歸一、§7.2 混合檢索、§10 降級）。
 *
 * 三路組成：
 *   1. FTS5 BM25（storage 層；trigram，短查詢已由 storage 用 LIKE 兜底）
 *   2. sqlite-vec 向量 KNN（查詢只算繁體版本，入庫向量皆為繁體文本）
 *   3. RRF 融合 `score = Σ 1/(60 + rank_i)`，rank 為 0 起名次
 *
 * 這一層刻意**不 import @yanyi/storage**：只依賴結構型別 `SearchStore`
 * （storage 的 `Store` 天然滿足它），這樣替換存儲實現不會牽動檢索邏輯，
 * 單測也不必碰真實資料庫。
 *
 * ⚠️ 關於閾值（設計值的偏離與理由，實測數據見 docs/data-notes.md §7）：
 * 設計文件給的初始 `MIN_SCORE = 0.02` **高於單路 RRF 上限 `1/60 ≈ 0.0167`**，
 * 效果等於「FTS 與向量兩路都命中才算命中」。實測下來這讓「三顧茅廬」
 * 「草船借箭」「關羽刮骨療毒」「空城計」這類原文裡沒有該連續字串的典故題
 * 檢索結果全空（FTS 0 命中、向量 30 條全被閾值擋掉）→ 助手對最自然的提問一律拒答。
 * 因此初值改為 `DEFAULT_MIN_SCORE = 1/(60+8-1) ≈ 0.014925`（見下方常數註解）。
 *
 * 同時要記住一件事：**RRF 分數不是相關度**。向量路對任何查詢都會回 30 條，
 * 連「紅燒肉的做法」這種完全無關的問題，其向量 top-1 也會拿到 `1/60` 的分數，
 * 實測距離分佈（庫內 0.22–0.56 / 庫外 0.47–0.63）互相重疊、切不開。
 * 所以閾值只能充當「檢索是否太弱」的守門，**「該不該拒答」最終要由模型看著資料判斷**
 * （由 prompt.ts 的系統提示詞負責）。M5 任務 26 會用驗收集重新標定這個值。
 * `SearchResult.diagnostics` 會回報被閾值擋掉的候選數，方便一眼看出是「真的沒資料」
 * 還是「閾值太嚴」。
 */
import type { EmbedOptions } from './embed.ts';
import { embedTexts } from './embed.ts';
import { toSimplified, toTraditional } from './script.ts';

export type ChunkKind = 'passage' | 'person' | 'allusion' | 'quote';

export interface FtsHit {
  chunkId: string;
  score: number;
  rank: number; // 0 起
  /** storage 標記的稀有詞錨點（全庫只有極少數塊含這個詞） */
  anchor?: boolean;
}
export interface KnnHit {
  chunkId: string;
  distance: number;
  rank: number; // 0 起
}
export interface ChunkBrief {
  id: string;
  passageId: string;
  chapterNo: number;
  kind: ChunkKind;
  text: string;
}
export interface FtsSearchOptions {
  limit?: number;
  kind?: ChunkKind;
  chapterFrom?: number;
  chapterTo?: number;
}
export interface KnnSearchOptions {
  limit?: number;
  kind?: ChunkKind;
}

/** 檢索需要的存儲能力（結構型別，storage 的 Store 直接滿足）。 */
export interface SearchStore {
  searchFts(query: string, opts?: FtsSearchOptions): FtsHit[];
  knn(vec: Float32Array, opts?: KnnSearchOptions): KnnHit[];
  getChunks(ids: string[]): ChunkBrief[];
  getSetting(key: string): string | null;
  readonly vecEnabled?: boolean;
}

export const RRF_K = 60;
export const DEFAULT_TOP_N = 8;
/** 每一路先各取前 30（設計 §7.2 第 1、2 條） */
export const DEFAULT_PER_ROUTE_LIMIT = 30;
/**
 * 融合分閾值＝「至少有一路把它排進前 topN 名」。
 *
 * 設計 §7.2 第 5 條的初始值是 0.02，但那**高於單路 RRF 上限 `1/60 ≈ 0.01667`**，
 * 效果等於「必須兩路都命中」。實測（docs/data-notes.md §7）：原文裡沒有該連續字串的
 * 典故題（三顧茅廬、草船借箭…）FTS 命中 0、向量 30 條全被擋 → 助手一律拒答。
 * 因此把初值定成 `1/(RRF_K + DEFAULT_TOP_N - 1) ≈ 0.014925`：
 * 單路前 8 名可通過、第 9 名起被擋，機制與旋鈕（`settings.min_score`）不變。
 * M5 任務 26 仍要照設計用驗收集重新標定。
 */
export const DEFAULT_MIN_SCORE = 1 / (RRF_K + DEFAULT_TOP_N - 1);
export const MIN_SCORE_SETTING_KEY = 'min_score';

export interface SearchQueryForms {
  raw: string;
  /** canonical（入庫為繁體），用於 FTS 與 embedding */
  traditional: string;
  /** 使用者的簡體形式，僅供顯示／除錯 */
  simplified: string;
}

export interface SearchHit {
  chunkId: string;
  passageId: string;
  chapterNo: number;
  kind: ChunkKind;
  text: string;
  /** RRF 融合分 */
  score: number;
  bm25Rank: number | null;
  vecRank: number | null;
}

export interface SearchDiagnostics {
  ftsCount: number;
  vecCount: number;
  fusedCount: number;
  /** 融合後被 minScore 擋掉的候選數 */
  belowThreshold: number;
  minScore: number;
  topN: number;
  /** 向量路是否真的用上了（降級時 false） */
  vecUsed: boolean;
  /** 向量路失敗原因（已轉成可讀訊息，不含 key） */
  vecError: string | null;
}

export interface SearchResult {
  hits: SearchHit[];
  query: SearchQueryForms;
  diagnostics: SearchDiagnostics;
}

export interface SearchOptions {
  /** 最終回傳數量，預設 8 */
  limit?: number;
  /** 每一路各取多少，預設 30 */
  perRouteLimit?: number;
  kind?: ChunkKind;
  chapterFrom?: number;
  chapterTo?: number;
  /** 不給就讀 settings.min_score，再退回 0.02 */
  minScore?: number;
  /** 傳給 embedTexts 的設定（測試可注入 fetchImpl） */
  embed?: EmbedOptions;
  /** 強制只用 FTS（例如向量服務掛了想省一次調用） */
  skipVector?: boolean;
  /** 降級告警出口，預設 console.warn */
  onWarn?: (message: string) => void;
  /** 繁體形式的 embedding 由外部提供時用（省一次調用或避免測試聯網） */
  embedTraditional?: (text: string) => Promise<Float32Array>;
}

/** 查詢歸一（設計 §7.1）：同時產生繁體（canonical）與簡體兩種形式。 */
export function queryForms(raw: string): SearchQueryForms {
  const trimmed = raw.trim();
  return {
    raw,
    traditional: toTraditional(trimmed),
    simplified: toSimplified(trimmed),
  };
}

/** 單路的 RRF 貢獻；rank 為 null（該路沒命中）時貢獻 0。 */
export function rrfContribution(rank: number | null): number {
  if (rank === null || rank < 0) return 0;
  return 1 / (RRF_K + rank);
}

export interface FusedHit {
  chunkId: string;
  score: number;
  bm25Rank: number | null;
  vecRank: number | null;
  anchor?: boolean;
}

/**
 * 稀有詞錨點的額外加分：等於「憑空多一路把它排在第 0 名」。
 * 動機（2026-11-26 真機實測）：「諸葛亮的出師表寫了什麼？」含表文的 `c091-p011#0` 只被 FTS 一路命中，
 * 而其他塊同時被兩路命中（1/62+1/83 > 1/61），RRF 會把它壓到第 5–8 名；模型看到 8 塊、
 * 表文在最後時就回「資料裡沒找到出師表的內容」。把稀有詞錨點補成 rank-0 分數後它會排到最前。
 */
export const ANCHOR_BONUS = rrfContribution(0);

/** RRF 融合（設計 §7.2 第 3 條）：同一塊在多路命中就累加分數。 */
export function fuseRoutes(fts: FtsHit[], knn: KnnHit[]): FusedHit[] {
  const acc = new Map<string, FusedHit>();
  const touch = (chunkId: string): FusedHit => {
    const found = acc.get(chunkId);
    if (found !== undefined) return found;
    const fresh: FusedHit = { chunkId, score: 0, bm25Rank: null, vecRank: null };
    acc.set(chunkId, fresh);
    return fresh;
  };
  for (const hit of fts) {
    const row = touch(hit.chunkId);
    row.bm25Rank = hit.rank;
    row.score += rrfContribution(hit.rank);
    if (hit.anchor === true) {
      row.anchor = true;
      row.score += ANCHOR_BONUS;
    }
  }
  for (const hit of knn) {
    const row = touch(hit.chunkId);
    row.vecRank = hit.rank;
    row.score += rrfContribution(hit.rank);
  }
  return [...acc.values()].sort((a, b) => b.score - a.score || (a.chunkId < b.chunkId ? -1 : 1));
}

/** settings.min_score → 數字；缺失或無法解析就用預設值。 */
export function resolveMinScore(store: Pick<SearchStore, 'getSetting'>, explicit?: number): number {
  if (explicit !== undefined && Number.isFinite(explicit)) return Math.max(0, Math.min(1, explicit));
  const raw = store.getSetting(MIN_SCORE_SETTING_KEY);
  if (raw !== null) {
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed)) return Math.max(0, Math.min(1, parsed));
  }
  return DEFAULT_MIN_SCORE;
}

/** 依章節範圍過濾一路的命中，並**重排名次**（否則 RRF 名次會留下空洞）。 */
function filterByChapter<T extends { chunkId: string }>(
  hits: T[],
  briefs: Map<string, ChunkBrief>,
  opts: { chapterFrom?: number; chapterTo?: number },
): T[] {
  if (opts.chapterFrom === undefined && opts.chapterTo === undefined) return hits;
  const kept = hits.filter((hit) => {
    const brief = briefs.get(hit.chunkId);
    if (brief === undefined) return false;
    if (opts.chapterFrom !== undefined && brief.chapterNo < opts.chapterFrom) return false;
    if (opts.chapterTo !== undefined && brief.chapterNo > opts.chapterTo) return false;
    return true;
  });
  return kept.map((hit, index) => ({ ...hit, rank: index }));
}

/**
 * 跑一次混合檢索。
 *
 * 降級規則（設計 §10）：向量路失敗 → 只用 FTS 並告警，不讓整個請求失敗；
 * FTS/storage 拋錯則往上拋（server 會轉 503）。
 */
export async function search(
  store: SearchStore,
  rawQuery: string,
  opts: SearchOptions = {},
): Promise<SearchResult> {
  const warn = opts.onWarn ?? ((message: string) => console.warn(message));
  const forms = queryForms(rawQuery);
  const perRoute = opts.perRouteLimit ?? DEFAULT_PER_ROUTE_LIMIT;
  const topN = opts.limit ?? DEFAULT_TOP_N;
  const minScore = resolveMinScore(store, opts.minScore);

  const ftsRaw = store.searchFts(forms.traditional, {
    limit: perRoute,
    kind: opts.kind,
    chapterFrom: opts.chapterFrom,
    chapterTo: opts.chapterTo,
  });

  let vecError: string | null = null;
  let vecUsed = false;
  let knnRaw: KnnHit[] = [];
  const vecAllowed = opts.skipVector !== true && store.vecEnabled !== false;

  if (vecAllowed && forms.traditional.trim() !== '') {
    try {
      let vec: Float32Array;
      if (opts.embedTraditional !== undefined) {
        vec = await opts.embedTraditional(forms.traditional);
      } else {
        const outcome = await embedTexts([forms.traditional], opts.embed ?? {});
        const first = outcome.vectors[0];
        if (first === undefined) throw new Error('embedding 回應為空');
        vec = first;
      }
      knnRaw = store.knn(vec, { limit: perRoute, kind: opts.kind });
      vecUsed = true;
    } catch (error) {
      vecError = error instanceof Error ? error.message : String(error);
      warn(`[search] 向量檢索失敗，降級為僅 FTS5：${vecError}`);
      vecUsed = false;
      knnRaw = [];
    }
  }

  // 先把候選塊的元資料一次取回來：章節範圍過濾、輸出、knn 名次重排都要用
  const candidateIds = [...new Set([...ftsRaw.map((h) => h.chunkId), ...knnRaw.map((h) => h.chunkId)])];
  const briefs = new Map(store.getChunks(candidateIds).map((brief) => [brief.id, brief]));

  const ftsFiltered = filterByChapter(ftsRaw, briefs, opts);
  const knnFiltered = filterByChapter(knnRaw, briefs, opts);
  const fusedAll = fuseRoutes(ftsFiltered, knnFiltered);
  const passed = fusedAll.filter((hit) => hit.score >= minScore);

  const hits: SearchHit[] = [];
  for (const fused of passed) {
    const brief = briefs.get(fused.chunkId);
    if (brief === undefined) continue; // 候選塊在查詢間被刪掉：直接跳過
    hits.push({
      chunkId: fused.chunkId,
      passageId: brief.passageId,
      chapterNo: brief.chapterNo,
      kind: brief.kind,
      text: brief.text,
      score: fused.score,
      bm25Rank: fused.bm25Rank,
      vecRank: fused.vecRank,
    });
    if (hits.length >= topN) break;
  }

  return {
    hits,
    query: forms,
    diagnostics: {
      ftsCount: ftsRaw.length,
      vecCount: knnRaw.length,
      fusedCount: fusedAll.length,
      belowThreshold: fusedAll.length - passed.length,
      minScore,
      topN,
      vecUsed,
      vecError,
    },
  };
}
