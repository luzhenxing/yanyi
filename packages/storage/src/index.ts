import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AskLogRow,
  ChapterRow,
  ChapterSummaryRow,
  ChunkBrief,
  ChunkKind,
  ChunkRow,
  EmbeddingRow,
  FeedbackListRow,
  FeedbackRow,
  KnnHitRow,
  MetaCounts,
  NoteRow,
  PassageRow,
  Store,
  StoreStats,
} from './types.ts';
import {
  getSetting as readSetting,
  loadVecExtension,
  migrate as runMigrate,
  readStats,
  setSetting as writeSetting,
} from './sqlite/db.ts';
import { SCHEMA_VERSION } from './sqlite/schema.ts';
import {
  getChapter as readChapter,
  getPassage as readPassage,
  listChapterSummaries as readChapterSummaries,
  listChapters as readChapters,
  prunePassages as runPrunePassages,
} from './sqlite/passages.ts';
import {
  listNotes as readNotes,
  replaceNotes as writeNotes,
  syncNotesReviewed as syncReviewed,
} from './sqlite/notes.ts';
import { listPlainTargets as readPlainTargets, savePlainRows as writePlainRows } from './sqlite/plain.ts';
import {
  clearChunks as runClearChunks,
  getChunks as readChunkBriefs,
  upsertChunks as writeChunks,
} from './sqlite/chunks.ts';
import {
  existingEmbeddingHashes as readHashes,
  knn as runKnn,
  upsertEmbeddings as writeEmbeddings,
} from './sqlite/embeddings.ts';
import { searchFts as runSearchFts } from './sqlite/search.ts';
import { readMetaCounts } from './sqlite/meta.ts';
import {
  findPassageByText as locatePassage,
  getAllusion as readAllusion,
  getPersonDetail as readPersonDetail,
  listAllusions as readAllusions,
  listPersons as readPersons,
  listQuotes as readQuotes,
  listTimeline as readTimeline,
  replaceIndexData as writeIndexData,
} from './sqlite/index-data.ts';

export type * from './types.ts';
export type { Store } from './types.ts';
export { SCHEMA_VERSION };

export const DEFAULT_DB_PATH = 'data/yanyi.db';

export interface OpenStoreOptions {
  path: string; // 相對 process.cwd()（腳本從倉庫根跑）
  migrate?: boolean; // 默認 true
}

const CHAPTER_UPSERT = `INSERT INTO chapters(no, title, title_s)
  VALUES (@no, @title, @titleS)
  ON CONFLICT(no) DO UPDATE SET title = excluded.title, title_s = excluded.title_s`;

const PASSAGE_UPSERT = `INSERT INTO passages(id, chapter_no, seq, text, text_s, plain, plain_reviewed, source, created_at, updated_at)
  VALUES (@id, @chapterNo, @seq, @text, @textS, @plain, @plainReviewed, @source, @now, @now)
  ON CONFLICT(id) DO UPDATE SET
    chapter_no     = excluded.chapter_no,
    seq            = excluded.seq,
    text           = excluded.text,
    text_s         = excluded.text_s,
    plain          = excluded.plain,
    plain_reviewed = excluded.plain_reviewed,
    source         = excluded.source,
    updated_at     = excluded.updated_at`;

const ASK_LOG_INSERT = `INSERT INTO ask_log(created_at, question, hits, mode, latency_ms, prompt_tokens, completion_tokens)
  VALUES (@createdAt, @question, @hits, @mode, @latencyMs, @promptTokens, @completionTokens)`;

const FEEDBACK_INSERT = `INSERT INTO feedback(created_at, kind, code, message, question, page, user_agent)
  VALUES (@createdAt, @kind, @code, @message, @question, @page, @userAgent)`;

const FEEDBACK_SELECT = `SELECT id, created_at AS createdAt, kind, code, message, question, page, user_agent AS userAgent
  FROM feedback ORDER BY id DESC LIMIT ?`;

function upsertChapters(db: Database.Database, rows: ChapterRow[]): void {
  if (rows.length === 0) return;
  const stmt = db.prepare(CHAPTER_UPSERT);
  for (const row of rows) stmt.run({ no: row.no, title: row.title, titleS: row.titleS });
}

function upsertPassages(db: Database.Database, rows: PassageRow[]): void {
  if (rows.length === 0) return;
  const stmt = db.prepare(PASSAGE_UPSERT);
  const now = new Date().toISOString();
  for (const row of rows) {
    stmt.run({
      id: row.id,
      chapterNo: row.chapterNo,
      seq: row.seq,
      text: row.text,
      textS: row.textS,
      plain: row.plain ?? null,
      plainReviewed: row.plainReviewed ?? 0,
      source: row.source ?? 'public-domain',
      now,
    });
  }
}

/**
 * 契約 §2.2 第 8 條：rebuildFts 與其他寫入包在事務裡（BEGIN IMMEDIATE），失敗回滾不留半成品。
 *
 * 若呼叫方已經開了事務（例如 store.transaction() 或 build 的批次事務），直接沿用外層事務，
 * 否則 BEGIN IMMEDIATE 會拋 "cannot start a transaction within a transaction"。
 */
function inTransaction<T>(db: Database.Database, fn: () => T): T {
  if (db.inTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* 已在事務外，忽略 */
    }
    throw err;
  }
}

/** 契約 §2.2：先 DELETE 再批量 insert，最後 optimize；回寫入行數。 */
export function rebuildFts(db: Database.Database): number {
  return inTransaction(db, () => {
    db.exec(`DELETE FROM chunks_fts`);
    const written = db
      .prepare(
        `INSERT INTO chunks_fts(chunk_id, text, text_s)
         SELECT id, text, COALESCE(text_s, '') FROM chunks`,
      )
      .run().changes;
    db.exec(`INSERT INTO chunks_fts(chunks_fts) VALUES('optimize')`);
    return written;
  });
}

export function openStore(opts: OpenStoreOptions): Store {
  if (opts.path !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(opts.path)), { recursive: true });
  }

  const dbPath = opts.path === ':memory:' ? ':memory:' : path.resolve(opts.path);
  const db = new Database(dbPath);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('synchronous = NORMAL');

    const vecEnabled = loadVecExtension(db);
    if (opts.migrate !== false) runMigrate(db);
    const schemaVersion = (): number => {
      const raw = readSetting(db, 'schema_version');
      const n = raw === null ? 0 : Number.parseInt(raw, 10);
      return Number.isFinite(n) ? n : 0;
    };

    const store: Store = {
      db,
      dbPath,
      vecEnabled,

      close(): void {
        db.close();
      },

      transaction<T>(fn: () => T): T {
        return db.transaction(fn)();
      },

      migrate(): { version: number; applied: string[] } {
        return runMigrate(db);
      },

      upsertChapters(rows: ChapterRow[]): void {
        if (rows.length === 0) return;
        inTransaction(db, () => upsertChapters(db, rows));
      },

      upsertPassages(rows: PassageRow[]): void {
        if (rows.length === 0) return;
        inTransaction(db, () => upsertPassages(db, rows));
      },

      prunePassages(chapterNos: number[], keepIds: string[]): string[] {
        return inTransaction(db, () => runPrunePassages(db, chapterNos, keepIds));
      },

      replaceNotes(passageId: string, notes: NoteRow[]): void {
        inTransaction(db, () => writeNotes(db, passageId, notes));
      },

      upsertChunks(rows: ChunkRow[]): number {
        return inTransaction(db, () => writeChunks(db, rows));
      },

      upsertEmbeddings(rows: EmbeddingRow[]): number {
        return inTransaction(db, () => writeEmbeddings(db, rows));
      },

      existingEmbeddingHashes(model: string): Map<string, string> {
        return readHashes(db, model);
      },

      rebuildFts(): number {
        return rebuildFts(db);
      },

      clearChunks(chapterNos?: number[]): void {
        runClearChunks(db, chapterNos);
      },

      listChapters(): ChapterRow[] {
        return readChapters(db);
      },

      listChapterSummaries(): ChapterSummaryRow[] {
        return readChapterSummaries(db);
      },

      getChapter(no: number): { chapter: ChapterRow; passages: PassageRow[] } | null {
        return readChapter(db, no);
      },

      getPassage(id: string): PassageRow | null {
        return readPassage(db, id);
      },

      listNotes(passageId: string): NoteRow[] {
        return readNotes(db, passageId);
      },

      syncNotesReviewed(words: string[], reviewed: boolean): number {
        return inTransaction(db, () => syncReviewed(db, words, reviewed));
      },

      listPlainTargets(opts = {}) {
        return readPlainTargets(db, opts);
      },

      savePlain(rows) {
        if (rows.length === 0) return 0;
        return inTransaction(db, () => writePlainRows(db, rows));
      },

      searchFts(query, searchOpts) {
        return runSearchFts(db, query, searchOpts ?? {});
      },

      knn(vec: Float32Array, knnOpts?: { limit?: number; kind?: ChunkKind }): KnnHitRow[] {
        // 契約 §2.2 第 2 條：擴展未載入時直接回 []，不拋錯
        if (!vecEnabled) return [];
        try {
          return runKnn(db, vec, knnOpts ?? {});
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          console.warn(`[yanyi/storage] knn 查詢失敗，回傳空結果：${reason}`);
          return [];
        }
      },

      getChunks(ids: string[]): ChunkBrief[] {
        return readChunkBriefs(db, ids);
      },

      getSetting(key: string): string | null {
        return readSetting(db, key);
      },

      setSetting(key: string, value: string): void {
        writeSetting(db, key, value);
      },

      stats(): StoreStats {
        return readStats(db, { dbPath, vecEnabled, schemaVersion: schemaVersion() });
      },

      metaCounts(): MetaCounts {
        return readMetaCounts(db);
      },

      logAsk(row: AskLogRow): void {
        db.prepare(ASK_LOG_INSERT).run({
          createdAt: row.createdAt,
          question: row.question,
          hits: row.hits,
          mode: row.mode,
          latencyMs: row.latencyMs ?? null,
          promptTokens: row.promptTokens ?? null,
          completionTokens: row.completionTokens ?? null,
        });
      },

      addFeedback(row: FeedbackRow): number {
        const info = db.prepare(FEEDBACK_INSERT).run({
          createdAt: row.createdAt,
          kind: row.kind,
          code: row.code ?? null,
          message: row.message ?? null,
          question: row.question ?? null,
          page: row.page ?? null,
          userAgent: row.userAgent ?? null,
        });
        return Number(info.lastInsertRowid);
      },

      listFeedback(limit = 50): FeedbackListRow[] {
        return db.prepare(FEEDBACK_SELECT).all(limit) as FeedbackListRow[];
      },

      replaceIndexData(data) {
        inTransaction(db, () => writeIndexData(db, data));
      },

      listPersons() {
        return readPersons(db);
      },

      getPersonDetail(id: string) {
        return readPersonDetail(db, id);
      },

      listAllusions() {
        return readAllusions(db);
      },

      getAllusion(id: string) {
        return readAllusion(db, id);
      },

      listQuotes() {
        return readQuotes(db);
      },

      listTimeline() {
        return readTimeline(db);
      },

      findPassageByText(chapterFrom: number, chapterTo: number, needle: string) {
        return locatePassage(db, chapterFrom, chapterTo, needle);
      },
    };

    return store;
  } catch (err) {
    db.close();
    throw err;
  }
}
