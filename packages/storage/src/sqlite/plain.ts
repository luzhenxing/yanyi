import type Database from 'better-sqlite3';
import type { PlainTargetRow, PlainWriteRow } from '../types.ts';
import { many } from './rows.ts';

interface PlainTargetSqlRow {
  id: string;
  chapter_no: number;
  seq: number;
  text: string;
}

export interface PlainTargetOptions {
  chapterFrom?: number;
  chapterTo?: number;
  /** 只取还没有白话的段落（M7 断点续跑） */
  onlyMissing?: boolean;
  ids?: string[];
  limit?: number;
}

/** 待译段落：繁体原文 + 回号 + 段序，按回号/段序排序。 */
export function listPlainTargets(db: Database.Database, opts: PlainTargetOptions = {}): PlainTargetRow[] {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (opts.chapterFrom !== undefined) {
    where.push('chapter_no >= @chapterFrom');
    params['chapterFrom'] = opts.chapterFrom;
  }
  if (opts.chapterTo !== undefined) {
    where.push('chapter_no <= @chapterTo');
    params['chapterTo'] = opts.chapterTo;
  }
  if (opts.onlyMissing === true) where.push("(plain IS NULL OR plain = '')");
  if (opts.ids !== undefined && opts.ids.length > 0) {
    where.push(`id IN (${opts.ids.map((_, i) => `@id${i}`).join(', ')})`);
    opts.ids.forEach((id, i) => {
      params[`id${i}`] = id;
    });
  }
  const limit = opts.limit !== undefined && opts.limit > 0 ? `LIMIT ${Math.floor(opts.limit)}` : '';
  return many<PlainTargetSqlRow>(
    db.prepare(
      `SELECT id, chapter_no, seq, text FROM passages
       ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY chapter_no, seq ${limit}`,
    ),
    params,
  ).map((r) => ({ id: r.id, chapterNo: r.chapter_no, seq: r.seq, text: r.text }));
}

/** 只写白话两栏，不动原文与其他字段；返回实际 UPDATE 的行数。 */
export function savePlainRows(db: Database.Database, rows: PlainWriteRow[]): number {
  if (rows.length === 0) return 0;
  const stmt = db.prepare(
    `UPDATE passages SET plain = @plain, plain_reviewed = @reviewed, updated_at = @updatedAt
     WHERE id = @id`,
  );
  const updatedAt = new Date().toISOString();
  let n = 0;
  for (const row of rows) {
    const info = stmt.run({
      id: row.id,
      plain: row.plain,
      reviewed: row.reviewed ?? 0,
      updatedAt,
    });
    n += info.changes;
  }
  return n;
}
