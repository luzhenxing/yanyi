import type Database from 'better-sqlite3';
import type { EmbeddingRow, KnnHitRow } from '../types.ts';
import { many } from './rows.ts';

const UPSERT_SQL = `INSERT INTO embeddings(chunk_id, model, dim, vec, hash, created_at)
  VALUES (@chunkId, @model, @dim, @vec, @hash, @createdAt)
  ON CONFLICT(chunk_id) DO UPDATE SET
    model      = excluded.model,
    dim        = excluded.dim,
    vec        = excluded.vec,
    hash       = excluded.hash,
    created_at = excluded.created_at`;

interface HashSqlRow {
  chunk_id: string;
  hash: string;
}

/**
 * 契約 §2.2：回寫入行數；vec 長度必須 = dim*4（float32 小端），
 * 不符直接拋錯，不讓髒向量進庫。
 */
export function upsertEmbeddings(db: Database.Database, rows: EmbeddingRow[]): number {
  if (rows.length === 0) return 0;
  const stmt = db.prepare(UPSERT_SQL);
  let n = 0;
  for (const row of rows) {
    if (row.vec.byteLength !== row.dim * 4) {
      throw new Error(
        `embedding 向量長度不符：chunk ${row.chunkId} 收到 ${row.vec.byteLength} bytes，dim=${row.dim} 需 ${row.dim * 4} bytes`,
      );
    }
    stmt.run({
      chunkId: row.chunkId,
      model: row.model,
      dim: row.dim,
      vec: row.vec,
      hash: row.hash,
      createdAt: row.createdAt,
    });
    n += 1;
  }
  return n;
}

/** 契約 §2.2：chunkId -> hash，供建庫時跳過已算過的塊。 */
export function existingEmbeddingHashes(db: Database.Database, model: string): Map<string, string> {
  const rows = many<HashSqlRow>(db.prepare(`SELECT chunk_id, hash FROM embeddings WHERE model = ?`), model);
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.chunk_id, r.hash);
  return map;
}

/** 契約 §2.2 第 7 條：表掃描 + vec_distance_cosine；kind 過濾在 SQL 內做。 */
export function knn(
  db: Database.Database,
  vec: Float32Array,
  opts: { limit?: number; kind?: string },
): KnnHitRow[] {
  const limit = opts.limit ?? 30;
  const queryVec = Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
  const params: unknown[] = [queryVec];
  let where = '';
  if (opts.kind !== undefined) {
    where = ' AND c.kind = ?';
    params.push(opts.kind);
  }
  params.push(limit);
  const rows = many<{ chunk_id: string; distance: number }>(
    db.prepare(
      `SELECT e.chunk_id AS chunk_id, vec_distance_cosine(e.vec, ?) AS distance
       FROM embeddings e JOIN chunks c ON c.id = e.chunk_id
       WHERE 1 = 1${where}
       ORDER BY distance ASC
       LIMIT ?`,
    ),
    ...params,
  );
  return rows.map((r, i) => ({ chunkId: r.chunk_id, distance: r.distance, rank: i }));
}
