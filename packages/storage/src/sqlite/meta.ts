/**
 * 產品元信息統計（/api/meta 與 /about 用）。
 *
 * 這裡只讀計數，不碰內容；表格在 M4 之前會是空的（persons/allusions/quotes/timeline），
 * 所以每個計數都獨立查，缺表不會讓整個調用失敗（count() 已在 rows.ts 集中處理）。
 */
import type Database from 'better-sqlite3';

import { count } from './rows.ts';

export interface MetaCounts {
  chapters: number;
  passages: number;
  chunks: number;
  persons: number;
  allusions: number;
  quotes: number;
  timeline: number;
  notes: number;
  /** 有白話的段落數 */
  plainFilled: number;
  /** 白話已人工校對的段落數（plain_reviewed = 1） */
  plainReviewed: number;
  /** 已人工校對的註釋數 */
  notesReviewed: number;
  /** ask_log 條數（用來確認問答確實在記帳） */
  asks: number;
}

export function readMetaCounts(db: Database.Database): MetaCounts {
  return {
    chapters: count(db.prepare('SELECT COUNT(*) AS c FROM chapters')),
    passages: count(db.prepare('SELECT COUNT(*) AS c FROM passages')),
    chunks: count(db.prepare('SELECT COUNT(*) AS c FROM chunks')),
    persons: count(db.prepare('SELECT COUNT(*) AS c FROM persons')),
    allusions: count(db.prepare('SELECT COUNT(*) AS c FROM allusions')),
    quotes: count(db.prepare('SELECT COUNT(*) AS c FROM quotes')),
    timeline: count(db.prepare('SELECT COUNT(*) AS c FROM timeline')),
    notes: count(db.prepare('SELECT COUNT(*) AS c FROM notes')),
    plainFilled: count(
      db.prepare("SELECT COUNT(*) AS c FROM passages WHERE plain IS NOT NULL AND plain <> ''"),
    ),
    plainReviewed: count(
      db.prepare("SELECT COUNT(*) AS c FROM passages WHERE plain_reviewed = 1 AND plain <> ''"),
    ),
    notesReviewed: count(db.prepare('SELECT COUNT(*) AS c FROM notes WHERE reviewed = 1')),
    asks: count(db.prepare('SELECT COUNT(*) AS c FROM ask_log')),
  };
}
