import type Database from 'better-sqlite3';
import type { ChunkBrief, ChunkKind, ChunkRow } from '../types.ts';
import { many } from './rows.ts';

const UPSERT_SQL = `INSERT INTO chunks(id, passage_id, ord, text, text_s, chapter_no, kind, ref_id, meta)
  VALUES (@id, @passageId, @ord, @text, @textS, @chapterNo, @kind, @refId, @meta)
  ON CONFLICT(id) DO UPDATE SET
    passage_id = excluded.passage_id,
    ord        = excluded.ord,
    text       = excluded.text,
    text_s     = excluded.text_s,
    chapter_no = excluded.chapter_no,
    kind       = excluded.kind,
    ref_id     = excluded.ref_id,
    meta       = excluded.meta`;

interface ChunkSqlRow {
  id: string;
  passage_id: string;
  ord: number;
  text: string;
  text_s: string | null;
  chapter_no: number;
  kind: string;
  ref_id: string | null;
  meta: string;
}

export function isChunkKind(value: string): value is ChunkKind {
  return value === 'passage' || value === 'person' || value === 'allusion' || value === 'quote';
}

function metaToJson(meta: ChunkRow['meta']): string {
  return JSON.stringify({ persons: meta.persons, keywords: meta.keywords });
}

function parseMeta(raw: string): ChunkRow['meta'] {
  try {
    const parsed = JSON.parse(raw) as { persons?: unknown; keywords?: unknown };
    return {
      persons: Array.isArray(parsed.persons) ? parsed.persons.map(String) : [],
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map(String) : [],
    };
  } catch {
    return { persons: [], keywords: [] };
  }
}

export function mapChunk(r: ChunkSqlRow): ChunkRow {
  return {
    id: r.id,
    passageId: r.passage_id,
    ord: r.ord,
    text: r.text,
    textS: r.text_s ?? '',
    chapterNo: r.chapter_no,
    kind: isChunkKind(r.kind) ? r.kind : 'passage',
    refId: r.ref_id,
    meta: parseMeta(r.meta),
  };
}

/** 契約 §2.2：真 upsert（ON CONFLICT DO UPDATE），可重複執行不產生重複列；回寫入行數。 */
export function upsertChunks(db: Database.Database, rows: ChunkRow[]): number {
  if (rows.length === 0) return 0;
  const stmt = db.prepare(UPSERT_SQL);
  let n = 0;
  for (const row of rows) {
    stmt.run({
      id: row.id,
      passageId: row.passageId,
      ord: row.ord,
      text: row.text,
      textS: row.textS,
      chapterNo: row.chapterNo,
      kind: row.kind,
      refId: row.refId,
      meta: metaToJson(row.meta),
    });
    n += 1;
  }
  return n;
}

export function getChunks(db: Database.Database, ids: string[]): ChunkBrief[] {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const rows = many<ChunkSqlRow>(
    db.prepare(
      `SELECT id, passage_id, ord, text, text_s, chapter_no, kind, ref_id, meta
       FROM chunks WHERE id IN (${placeholders})`,
    ),
    ...ids,
  );
  const byId = new Map<string, ChunkBrief>();
  for (const r of rows) {
    byId.set(r.id, {
      id: r.id,
      passageId: r.passage_id,
      chapterNo: r.chapter_no,
      kind: isChunkKind(r.kind) ? r.kind : 'passage',
      text: r.text,
    });
  }
  // 依呼叫方給的 id 順序回傳，查不到的忽略
  return ids.map((id) => byId.get(id)).filter((v): v is ChunkBrief => v !== undefined);
}

/** 契約 §2.2：清空 chunks（級聯 embeddings + 清 FTS 影子列）；傳 chapterNos 只清這些回。 */
export function clearChunks(db: Database.Database, chapterNos?: number[]): void {
  if (chapterNos !== undefined && chapterNos.length === 0) return;
  const scoped = chapterNos !== undefined;
  const nos = chapterNos ?? [];

  const run = (): void => {
    if (scoped) {
      const placeholders = nos.map(() => '?').join(', ');
      db.prepare(
        `DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE chapter_no IN (${placeholders}))`,
      ).run(...nos);
      db.prepare(`DELETE FROM chunks WHERE chapter_no IN (${placeholders})`).run(...nos);
    } else {
      db.exec(`DELETE FROM chunks_fts`);
      db.exec(`DELETE FROM chunks`);
    }
  };

  // 呼叫方可能已經開了事務（store.transaction 或 build 的批次事務）：沿用外層事務，避免嵌套 BEGIN。
  if (db.inTransaction) {
    run();
    return;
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
}
