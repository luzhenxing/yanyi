/**
 * @yanyi/storage 對外型別（契約 docs/m1-contracts.md §2.1，凍結）
 */

import type Database from 'better-sqlite3';

export type ChunkKind = 'passage' | 'person' | 'allusion' | 'quote';

export interface ChapterRow {
  no: number; // 1..120
  title: string; // 繁體回目
  titleS: string; // 簡體回目
}
/** 目錄頁用：回目 + 規模（M3 新增，contract §2.1 追加） */
export interface ChapterSummaryRow {
  no: number;
  title: string;
  titleS: string;
  passages: number;
  chunks: number;
}
export interface PassageRow {
  id: string; // 'c001-p003'
  chapterNo: number;
  seq: number; // 從 1 起
  text: string; // 繁體原文
  textS: string; // 簡體快照
  plain?: string | null; // 白話（M1 為 null）
  plainReviewed?: 0 | 1;
  source?: string; // 默認 'public-domain'
}
/** M7：待译段落（白话管线的输入） */
export interface PlainTargetRow {
  id: string;
  chapterNo: number;
  seq: number;
  /** 繁體原文 */
  text: string;
}
/** M7：白话写回（只动 plain / plain_reviewed 两栏） */
export interface PlainWriteRow {
  id: string;
  /** null = 清空（模型拒答、不該把拒答句當譯文留著） */
  plain: string | null;
  reviewed?: 0 | 1;
}
export interface NoteRow {
  /** 可省略：replaceNotes(passageId, notes) 以它的第一個參數為準。 */
  passageId?: string;
  word: string;
  pinyin?: string | null;
  meaning: string;
  reviewed?: 0 | 1;
}
export interface ChunkRow {
  // 與 core 的 ChunkRow 結構一致（結構化型別，可直接傳）
  id: string;
  passageId: string;
  ord: number;
  text: string;
  textS: string;
  chapterNo: number;
  kind: ChunkKind;
  refId: string | null;
  meta: { persons: string[]; keywords: string[] };
}
export interface EmbeddingRow {
  chunkId: string;
  model: string;
  dim: number;
  vec: Buffer; // float32 小端，長度 = dim*4
  hash: string; // sha256(text + model)，內容去重用
  createdAt: string; // ISO
}
export interface SearchHitRow {
  chunkId: string;
  score: number; // bm25 分數（越小越相關）或 like 命中時的合成分
  rank: number; // 0 起的名次，供 RRF 用
  /** 稀有詞錨點：全庫只有 ≤5 塊含這個檢索詞（例：「出師表」），融合時加一次 rank-0 分 */
  anchor?: boolean;
}
export interface KnnHitRow {
  chunkId: string;
  distance: number; // 余弦距離（0=相同）
  rank: number;
}
export interface ChunkBrief {
  id: string;
  passageId: string;
  chapterNo: number;
  kind: ChunkKind;
  text: string;
}
export interface AskLogRow {
  createdAt: string;
  question: string;
  hits: string; // JSON 字串
  /**
   * answered = 正常回答；not_found = 檢索無命中直接拒答；unsure = 生成後引用檢查
   * 不通過而降級（設計 §7.4）；error = 模型調用失敗。
   */
  mode: 'answered' | 'not_found' | 'unsure' | 'error';
  latencyMs?: number | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
}
export interface FeedbackRow {
  createdAt: string;
  /** 'error' = 回答失敗時的回報；'other' = 一般意見。 */
  kind: 'error' | 'other';
  code?: string | null;
  message?: string | null;
  question?: string | null;
  page?: string | null;
  userAgent?: string | null;
}

export interface FeedbackListRow extends FeedbackRow {
  id: number;
}
export interface StoreStats {
  dbPath: string;
  schemaVersion: number;
  vecEnabled: boolean;
  chapters: number;
  passages: number;
  chunks: number;
  embeddings: number;
  ftsRows: number;
}

/** 產品元信息（/api/meta、/about 用）。M4 之前 persons/allusions/quotes/timeline 為 0。 */
export interface MetaCounts {
  chapters: number;
  passages: number;
  chunks: number;
  persons: number;
  allusions: number;
  quotes: number;
  timeline: number;
  notes: number;
  plainFilled: number;
  plainReviewed: number;
  notesReviewed: number;
  asks: number;
}

// ===== M4 索引（人物／關係／出場段落／典故／名句／年表） =====
// 設計 §5 DDL；這些表由 data/seeds/*.yaml 透過 replaceIndexData() 整批重建。

export interface PersonRow {
  id: string; // 'p-guanyu'
  name: string; // 繁體
  nameS: string; // 簡體（入庫時由 opencc 產生）
  zi: string | null;
  alias: string | null; // 別稱，逗號分隔（給檢索塊與抽取用）
  camp: string | null; // '蜀' | '魏' | '吳' | '其他'
  firstChapter: number | null; // 由 person_passages 命中的最小回號推算
  lastChapter: number | null;
  summary: string;
  deeds: string[];
  reviewed: 0 | 1;
}

export interface RelationRow {
  personId: string;
  name: string;
  personRef: string | null; // 對方也在 persons 表時存其 id
  type: string;
}

export interface PersonPassageRef {
  passageId: string; // 段落 id（c001-p003）；欄位名刻意不叫 id，避免與人物 id 混淆
  chapterNo: number;
  seq: number;
  excerpt: string;
}

export interface PersonDetail {
  person: PersonRow;
  relations: RelationRow[];
  passages: PersonPassageRef[];
}

export interface AllusionRow {
  id: string; // 'a-taoyuan'
  name: string;
  nameS: string;
  chapterFrom: number | null;
  chapterTo: number | null;
  passageId: string | null; // 出處段落（入庫時由 match 定位）
  text: string; // 原文引文
  meaning: string;
  reviewed: 0 | 1;
}

export interface QuoteRow {
  id: number;
  text: string;
  fromLabel: string; // '第一回'
  passageId: string | null;
  meaning: string | null;
  reviewed: 0 | 1;
}

export interface TimelineRow {
  id: number;
  year: string; // 公元年字串，可用 '約XXX'
  event: string;
  chapterNo: number | null;
}

export interface PersonPassagePair {
  personId: string;
  passageId: string;
}

/** seeds 重建整份索引時一次寫入的內容（replaceIndexData 的入參）。 */
export interface IndexData {
  persons: PersonRow[];
  relations: RelationRow[];
  personPassages: PersonPassagePair[];
  allusions: AllusionRow[];
  quotes: Omit<QuoteRow, 'id'>[];
  timeline: Omit<TimelineRow, 'id'>[];
}

export interface PassageLocator {
  id: string;
  chapterNo: number;
  seq: number;
  text: string;
}

/**
 * 契約 §2.2 的 Store 介面。
 * 放在 types.ts 是為了讓 `@yanyi/storage/types` 也能匯出（tools/import/build.ts 這樣 import），
 * index.ts 會再原樣 re-export，兩個入口拿到的是同一個型別。
 */
export interface Store {
  readonly db: Database.Database;
  readonly dbPath: string;
  readonly vecEnabled: boolean;

  close(): void;
  transaction<T>(fn: () => T): T;
  migrate(): { version: number; applied: string[] };

  // 寫入
  upsertChapters(rows: ChapterRow[]): void;
  upsertPassages(rows: PassageRow[]): void;
  /** 重建某幾回後，刪掉新內容已不存在的段落（含 chunks/embeddings/notes/person_passages）；回被刪的 id */
  prunePassages(chapterNos: number[], keepIds: string[]): string[];
  replaceNotes(passageId: string, notes: NoteRow[]): void;
  upsertChunks(rows: ChunkRow[]): number;
  upsertEmbeddings(rows: EmbeddingRow[]): number;
  /** chunkId -> hash，供建庫時跳過已算過的塊 */
  existingEmbeddingHashes(model: string): Map<string, string>;
  /** 重建 FTS：先 DELETE FROM chunks_fts，再批量 insert，最後 optimize；返回寫入行數 */
  rebuildFts(): number;
  /** 清空 chunks（含級聯 embeddings）；傳 chapterNos 只清這些回 */
  clearChunks(chapterNos?: number[]): void;

  // 讀取（M3 會用）
  listChapters(): ChapterRow[];
  /** 目錄頁：每回的段數與塊數（M3 追加） */
  listChapterSummaries(): ChapterSummaryRow[];
  getChapter(no: number): { chapter: ChapterRow; passages: PassageRow[] } | null;
  getPassage(id: string): PassageRow | null;
  /** 某段的夾注（依 word 排序；M3 追加） */
  listNotes(passageId: string): NoteRow[];
  /**
   * 依「詞 → 是否已人工審定」更新既有夾注的 reviewed 旗標（不改釋義；設計 §6.3 追加）。
   * 回傳被更新的列數。
   */
  syncNotesReviewed(words: string[], reviewed: boolean): number;

  // M7 白话（设计 §6.2；只写 plain 两栏）
  listPlainTargets(opts?: {
    chapterFrom?: number;
    chapterTo?: number;
    onlyMissing?: boolean;
    ids?: string[];
    limit?: number;
  }): PlainTargetRow[];
  /** 返回实际 UPDATE 的行数 */
  savePlain(rows: PlainWriteRow[]): number;

  // 檢索（M2 用；M1 驗收要能自測）
  searchFts(
    query: string,
    opts?: { limit?: number; kind?: ChunkKind; chapterFrom?: number; chapterTo?: number },
  ): SearchHitRow[];
  knn(vec: Float32Array, opts?: { limit?: number; kind?: ChunkKind }): KnnHitRow[];
  getChunks(ids: string[]): ChunkBrief[];

  // 設定與統計
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
  stats(): StoreStats;
  /** 產品元信息計數（/api/meta） */
  metaCounts(): MetaCounts;
  logAsk(row: AskLogRow): void;

  /** 使用者主動回報（頁面上的「回報問題」）；回傳新資料列 id。 */
  addFeedback(row: FeedbackRow): number;
  /** 給站長看的清單（新到舊）。 */
  listFeedback(limit?: number): FeedbackListRow[];

  // M4 索引（seeds → 六張表；讀取供人物/典故/名句/年表頁）
  replaceIndexData(data: IndexData): void;
  listPersons(): PersonRow[];
  getPersonDetail(id: string): PersonDetail | null;
  listAllusions(): AllusionRow[];
  getAllusion(id: string): AllusionRow | null;
  listQuotes(): QuoteRow[];
  listTimeline(): TimelineRow[];
  /** 依回號範圍 + 段落文字片段定位段落（seeds 校驗用） */
  findPassageByText(chapterFrom: number, chapterTo: number, needle: string): PassageLocator | null;
}
