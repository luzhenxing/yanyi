import type Database from 'better-sqlite3';
import type { ChunkKind, SearchHitRow } from '../types.ts';
import { many } from './rows.ts';

/**
 * 契約 §2.2 第 6 條（已實測的 FTS5 trigram 限制）：
 * `MATCH` 對少於 3 個字元的查詢一律返回空（`match '關羽'` → 0 行），
 * 所以 1–2 字的查詢必須退化成 LIKE 兜底。
 */

export interface SearchFtsOptions {
  limit?: number;
  kind?: ChunkKind;
  chapterFrom?: number;
  chapterTo?: number;
}

const LIKE_ESCAPE = '\\';

/** 正規化：全角 ASCII → 半角，去掉空白與標點；空字串代表查詢無效。 */
export function normalizeQuery(query: string): string {
  const halfWidth = query.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  // 只保留 CJK / 假名 / 諺文 / 字母 / 數字 / 底線，其餘（標點、空白、引號）一律丟掉
  return halfWidth.replace(
    /[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}A-Za-z0-9_]/gu,
    '',
  );
}

/** 在 LIKE 樣式裡轉義 `%` / `_` / `\`（配合 ESCAPE '\'）。 */
function escapeLike(value: string): string {
  return value
    .replace(/\\/g, `${LIKE_ESCAPE}${LIKE_ESCAPE}`)
    .replace(/%/g, `${LIKE_ESCAPE}%`)
    .replace(/_/g, `${LIKE_ESCAPE}_`);
}

/**
 * 用 MATCH 路徑（查詢長度 ≥ 3）：整串當片語、內部 `"` 轉義，
 * 同時查 text / text_s 兩欄（MATCH 對 FTS 表整體匹配任一欄位）。
 * 契約要求 MATCH 拋錯時吞掉並回 []。
 */
function searchByMatch(
  db: Database.Database,
  q: string,
  opts: Required<Pick<SearchFtsOptions, 'limit'>> & SearchFtsOptions,
): SearchHitRow[] {
  const params: unknown[] = [`"${q.replace(/"/g, '""')}"`];
  let filter = '';
  if (opts.kind !== undefined) {
    filter += ' AND c.kind = ?';
    params.push(opts.kind);
  }
  if (opts.chapterFrom !== undefined) {
    filter += ' AND c.chapter_no >= ?';
    params.push(opts.chapterFrom);
  }
  if (opts.chapterTo !== undefined) {
    filter += ' AND c.chapter_no <= ?';
    params.push(opts.chapterTo);
  }
  params.push(opts.limit);

  try {
    const rows = many<{ chunk_id: string; s: number }>(
      db.prepare(
        `SELECT f.chunk_id AS chunk_id, bm25(chunks_fts, 0.0, 1.0, 1.0) AS s
         FROM chunks_fts f JOIN chunks c ON c.id = f.chunk_id
         WHERE chunks_fts MATCH ?${filter}
         ORDER BY s ASC
         LIMIT ?`,
      ),
      ...params,
    );
    return rows.map((r, i) => ({ chunkId: r.chunk_id, score: r.s, rank: i }));
  } catch {
    // 例如查詢只剩標點、或 FTS 查詢語法異常
    return [];
  }
}

/** LIKE 兜底路徑（查詢長度 1–2）：仍要回 rank，分數為合成分。 */
function searchByLike(
  db: Database.Database,
  q: string,
  opts: Required<Pick<SearchFtsOptions, 'limit'>> & SearchFtsOptions,
): SearchHitRow[] {
  const pattern = `%${escapeLike(q)}%`;
  const params: unknown[] = [pattern, pattern];
  let filter = '';
  if (opts.kind !== undefined) {
    filter += ' AND c.kind = ?';
    params.push(opts.kind);
  }
  if (opts.chapterFrom !== undefined) {
    filter += ' AND c.chapter_no >= ?';
    params.push(opts.chapterFrom);
  }
  if (opts.chapterTo !== undefined) {
    filter += ' AND c.chapter_no <= ?';
    params.push(opts.chapterTo);
  }
  params.push(opts.limit);

  const rows = many<{ chunk_id: string; score: number }>(
    db.prepare(
      `SELECT c.id AS chunk_id,
              CAST(instr(c.text, ?) AS REAL) AS score
       FROM chunks c
       WHERE (c.text LIKE ? ESCAPE '${LIKE_ESCAPE}' OR c.text_s LIKE ? ESCAPE '${LIKE_ESCAPE}')${filter}
       ORDER BY score ASC, c.chapter_no ASC, c.ord ASC
       LIMIT ?`,
    ),
    q,
    ...params,
  );
  return rows.map((r, i) => ({ chunkId: r.chunk_id, score: r.score, rank: i }));
}

/** 契約 §2.2：短查詢 LIKE、長查詢 MATCH，空查詢回 []。 */
export function searchFts(db: Database.Database, query: string, opts: SearchFtsOptions = {}): SearchHitRow[] {
  const q = normalizeQuery(query);
  if (q.length === 0) return [];
  const resolved = { ...opts, limit: opts.limit ?? 30 };
  if (q.length < 3) return searchByLike(db, q, resolved);
  return searchByMatch(db, q, resolved);
}
