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
