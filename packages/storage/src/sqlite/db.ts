import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import type { StoreStats } from '../types.ts';
import { count, one } from './rows.ts';
import { MIGRATIONS, SCHEMA_VERSION, createFtsTableIfMissing } from './schema.ts';

/** 契約 §2.2：讀取設定；不存在回 null。 */
export function getSetting(db: Database.Database, key: string): string | null {
  const row = one<{ value: string }>(db.prepare(`SELECT value FROM settings WHERE key = ?`), key);
  return row ? row.value : null;
}

export function setSetting(db: Database.Database, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

/** 全新資料庫還沒有 settings 表，不能直接 SELECT（會拋 no such table）。 */
function tableExists(db: Database.Database, name: string): boolean {
  const row = one<{ n: number }>(
    db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?`),
    name,
  );
  return (row?.n ?? 0) > 0;
}

function readSchemaVersion(db: Database.Database): number {
  if (!tableExists(db, 'settings')) return 0;
  const raw = getSetting(db, 'schema_version');
  if (raw === null) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 事務外層用 BEGIN IMMEDIATE 而非 better-sqlite3 的 transaction()：
 * 契約 §2.4 要 migrate 冪等且 DDL 落在同一事務裡，
 * 直接用 exec 可避開 better-sqlite3 對「DDL 事務」的內部檢查。
 */
function runStatements(db: Database.Database, statements: string[]): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const sql of statements) db.exec(sql);
    createFtsTableIfMissing(db);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* 事務已因 DDL 隱式提交結束，忽略 */
    }
    throw err;
  }
}

/** 契約 §2.2：冪等 migrate，回 { version, applied }。 */
export function migrate(db: Database.Database): { version: number; applied: string[] } {
  const applied: string[] = [];
  let current = readSchemaVersion(db);

  while (current < SCHEMA_VERSION) {
    const statements = MIGRATIONS[current];
    if (!statements) {
      throw new Error(`缺少 schema 版本 ${current + 1} 的遷移語句，無法升級到 ${SCHEMA_VERSION}`);
    }
    runStatements(db, statements);
    db.prepare(
      `INSERT INTO settings(key, value) VALUES ('schema_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(String(current + 1));
    current += 1;
    applied.push(String(current));
  }

  return { version: current, applied };
}

/** 契約 §2.2 第 2 條：載入失敗降級成 vecEnabled=false，只 warn 一行，不崩。 */
export function loadVecExtension(db: Database.Database): boolean {
  try {
    sqliteVec.load(db);
    return true;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`[yanyi/storage] sqlite-vec 載入失敗，向量檢索降級停用（vecEnabled=false）：${reason}`);
    return false;
  }
}

export function readStats(
  db: Database.Database,
  opts: { dbPath: string; vecEnabled: boolean; schemaVersion?: number },
): StoreStats {
  const c = (table: string): number => count(db.prepare(`SELECT count(*) AS c FROM ${table}`));
  return {
    dbPath: opts.dbPath,
    schemaVersion: opts.schemaVersion ?? readSchemaVersion(db),
    vecEnabled: opts.vecEnabled,
    chapters: c('chapters'),
    passages: c('passages'),
    chunks: c('chunks'),
    embeddings: c('embeddings'),
    ftsRows: c('chunks_fts'),
  };
}
