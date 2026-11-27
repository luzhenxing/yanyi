import type Database from 'better-sqlite3';
import type { ChapterRow, ChapterSummaryRow, PassageRow } from '../types.ts';
import { many } from './rows.ts';

/** 數據庫列 → 契約型別（snake_case → camelCase）。 */

interface ChapterSqlRow {
  no: number;
  title: string;
  title_s: string | null;
}

interface PassageSqlRow {
  id: string;
  chapter_no: number;
  seq: number;
  text: string;
  text_s: string | null;
  plain: string | null;
  plain_reviewed: number;
  source: string;
}

export function mapChapter(r: ChapterSqlRow): ChapterRow {
  return { no: r.no, title: r.title, titleS: r.title_s ?? '' };
}

export function mapPassage(r: PassageSqlRow): PassageRow {
  return {
    id: r.id,
    chapterNo: r.chapter_no,
    seq: r.seq,
    text: r.text,
    textS: r.text_s ?? '',
    plain: r.plain,
    plainReviewed: r.plain_reviewed === 1 ? 1 : 0,
    source: r.source,
  };
}

const CHAPTER_COLS = `no, title, title_s`;
const PASSAGE_COLS = `id, chapter_no, seq, text, text_s, plain, plain_reviewed, source`;

export function listChapters(db: Database.Database): ChapterRow[] {
  return many<ChapterSqlRow>(db.prepare(`SELECT ${CHAPTER_COLS} FROM chapters ORDER BY no`)).map(mapChapter);
}

export function getChapter(
  db: Database.Database,
  no: number,
): { chapter: ChapterRow; passages: PassageRow[] } | null {
  const chapterSql = db.prepare(`SELECT ${CHAPTER_COLS} FROM chapters WHERE no = ?`).get(no) as
    ChapterSqlRow | undefined;
  if (!chapterSql) return null;
  const passages = many<PassageSqlRow>(
    db.prepare(`SELECT ${PASSAGE_COLS} FROM passages WHERE chapter_no = ? ORDER BY seq`),
    no,
  ).map(mapPassage);
  return { chapter: mapChapter(chapterSql), passages };
}

export function getPassage(db: Database.Database, id: string): PassageRow | null {
  const row = db.prepare(`SELECT ${PASSAGE_COLS} FROM passages WHERE id = ?`).get(id) as
    PassageSqlRow | undefined;
  return row ? mapPassage(row) : null;
}

function placeholdersFor(n: number): string {
  return Array.from({ length: n }, () => '?').join(', ');
}

/**
 * 重建某幾回的內容時，刪掉「新內容裡已經不存在」的段落。
 *
 * 為什麼需要：`upsertPassages` 只新增/覆蓋，不會刪除。過濾規則一改（例如 M7 試譯才發現的
 * 跨語言連結段落），原文檔案少了段落，庫裡卻還留著舊列——它們沒有 chunks、沒有 FTS 列，
 * 但會計進 passages 統計、也會被目錄頁與 segment 序號算到。
 *
 * 依賴列（chunks→embeddings、notes、person_passages）在本庫沒有開 PRAGMA foreign_keys，
 * 級聯不會自動發生，必須逐表明確刪除。呼叫方負責開事務（build 的內容層事務）。
 */
export function prunePassages(db: Database.Database, chapterNos: number[], keepIds: string[]): string[] {
  if (chapterNos.length === 0) return [];
  const existing = many<{ id: string }>(
    db.prepare(`SELECT id FROM passages WHERE chapter_no IN (${placeholdersFor(chapterNos.length)})`),
    ...chapterNos,
  ).map((r) => r.id);
  const keep = new Set(keepIds);
  const stale = existing.filter((id) => !keep.has(id));
  if (stale.length === 0) return [];

  const run = (): void => {
    const ph = placeholdersFor(stale.length);
    db.prepare(
      `DELETE FROM embeddings WHERE chunk_id IN (SELECT id FROM chunks WHERE passage_id IN (${ph}))`,
    ).run(...stale);
    db.prepare(`DELETE FROM chunks WHERE passage_id IN (${ph})`).run(...stale);
    db.prepare(`DELETE FROM notes WHERE passage_id IN (${ph})`).run(...stale);
    db.prepare(`DELETE FROM person_passages WHERE passage_id IN (${ph})`).run(...stale);
    db.prepare(`DELETE FROM passages WHERE id IN (${ph})`).run(...stale);
  };

  if (db.inTransaction) {
    run();
    return stale;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    run();
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* 已在事務外，忽略 */
    }
    throw err;
  }
  return stale;
}

interface ChapterSummarySqlRow {
  no: number;
  title: string;
  title_s: string | null;
  passages: number;
  chunks: number;
}

/** 目錄頁用：每回的段數與塊數（一次查詢，不逐回打資料庫）。 */
export function listChapterSummaries(db: Database.Database): ChapterSummaryRow[] {
  return many<ChapterSummarySqlRow>(
    db.prepare(
      `SELECT c.no, c.title, c.title_s,
              (SELECT COUNT(*) FROM passages p WHERE p.chapter_no = c.no) AS passages,
              (SELECT COUNT(*) FROM chunks ch WHERE ch.chapter_no = c.no) AS chunks
         FROM chapters c
        ORDER BY c.no`,
    ),
  ).map((r) => ({
    no: r.no,
    title: r.title,
    titleS: r.title_s ?? '',
    passages: r.passages,
    chunks: r.chunks,
  }));
}
