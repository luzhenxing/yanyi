/**
 * 集中式窄化 helper。
 *
 * 陷阱（契約 §4）：@types/better-sqlite3@9 把 Statement.get() 標成 unknown，
 * 所以全包只在這裡做斷言，其他地方不要出現 `as any`。
 *
 * 型別參數 T 由呼叫方按 SQL 的實際投影自行指定（欄位名仍需人工對齊 SQL）；
 * v1.0 先以 DB 真實輸出（node --test）驗證欄位對齊。
 */

interface StmtLike {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

/** 單列查詢；無結果時 DB 回 undefined，原樣傳出。 */
export function one<T>(stmt: StmtLike, ...params: unknown[]): T | undefined {
  return stmt.get(...params) as T | undefined;
}

/** 多列查詢。 */
export function many<T>(stmt: StmtLike, ...params: unknown[]): T[] {
  return stmt.all(...params) as T[];
}

/** 計數查詢；找不到時回 0。 */
export function count(stmt: StmtLike, ...params: unknown[]): number {
  const row = stmt.get(...params) as { c?: unknown } | undefined;
  const c = row?.c;
  return typeof c === 'number' ? c : 0;
}
