/**
 * Schema（設計 §5「數據模型（SQLite DDL）」）。
 *
 * 契約 §2.2 第 4 條：
 * - DDL 必須包含 passages/chapters/notes/persons/relations/person_passages/
 *   allusions/quotes/timeline/chunks/embeddings/chunks_fts/ask_log/settings 全部表。
 * - embeddings 在設計 DDL 基礎上**增加 hash TEXT NOT NULL**（§6.4 內容哈希去重）。
 * - migrate() 必須冪等：一律 CREATE TABLE IF NOT EXISTS，只用 settings 表記版本。
 */

import type Database from 'better-sqlite3';

export const SCHEMA_VERSION = 3;

export type Migration = string[];

/** 每個版本一組語句；索引 = 版本號 - 1。 */
export const MIGRATIONS: Migration[] = [
  [
    `CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );`,

    `CREATE TABLE IF NOT EXISTS chapters (
      no      INTEGER PRIMARY KEY,
      title   TEXT NOT NULL,
      title_s TEXT
    );`,

    `CREATE TABLE IF NOT EXISTS passages (
      id             TEXT PRIMARY KEY,
      chapter_no     INTEGER NOT NULL,
      seq            INTEGER NOT NULL,
      text           TEXT NOT NULL,
      text_s         TEXT,
      plain          TEXT,
      plain_reviewed INTEGER NOT NULL DEFAULT 0,
      source         TEXT NOT NULL DEFAULT 'public-domain',
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_passages_chapter ON passages(chapter_no, seq);`,

    `CREATE TABLE IF NOT EXISTS notes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      passage_id TEXT NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
      word       TEXT NOT NULL,
      pinyin     TEXT,
      meaning    TEXT NOT NULL,
      reviewed   INTEGER NOT NULL DEFAULT 0,
      UNIQUE(passage_id, word)
    );`,

    `CREATE TABLE IF NOT EXISTS persons (
      id            TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      name_s        TEXT,
      zi            TEXT,
      alias         TEXT,
      camp          TEXT,
      first_chapter INTEGER,
      last_chapter  INTEGER,
      summary       TEXT NOT NULL,
      deeds         TEXT NOT NULL,
      reviewed      INTEGER NOT NULL DEFAULT 0
    );`,

    `CREATE TABLE IF NOT EXISTS relations (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      person_id  TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      person_ref TEXT,
      type       TEXT NOT NULL,
      UNIQUE(person_id, name, type)
    );`,

    `CREATE TABLE IF NOT EXISTS person_passages (
      person_id  TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      passage_id TEXT NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
      PRIMARY KEY (person_id, passage_id)
    );`,

    `CREATE TABLE IF NOT EXISTS allusions (
      id           TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      name_s       TEXT,
      chapter_from INTEGER,
      chapter_to   INTEGER,
      passage_id   TEXT,
      text         TEXT NOT NULL,
      meaning      TEXT NOT NULL,
      reviewed     INTEGER NOT NULL DEFAULT 0
    );`,

    `CREATE TABLE IF NOT EXISTS quotes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      text       TEXT NOT NULL,
      from_label TEXT NOT NULL,
      passage_id TEXT,
      meaning    TEXT,
      reviewed   INTEGER NOT NULL DEFAULT 0
    );`,

    `CREATE TABLE IF NOT EXISTS timeline (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      year       TEXT NOT NULL,
      event      TEXT NOT NULL,
      chapter_no INTEGER
    );`,

    `CREATE TABLE IF NOT EXISTS chunks (
      id         TEXT PRIMARY KEY,
      passage_id TEXT NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
      ord        INTEGER NOT NULL,
      text       TEXT NOT NULL,
      text_s     TEXT,
      chapter_no INTEGER NOT NULL,
      kind       TEXT NOT NULL DEFAULT 'passage'
                 CHECK(kind IN ('passage','person','allusion','quote')),
      ref_id     TEXT,
      meta       TEXT NOT NULL DEFAULT '{}'
    );`,
    `CREATE INDEX IF NOT EXISTS idx_chunks_kind ON chunks(kind, ref_id);`,

    // 設計 DDL + 契約要求新增 hash（內容哈希去重，設計 §6.4）
    `CREATE TABLE IF NOT EXISTS embeddings (
      chunk_id   TEXT PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE,
      model      TEXT NOT NULL,
      dim        INTEGER NOT NULL,
      vec        BLOB NOT NULL,
      hash       TEXT NOT NULL,
      created_at TEXT NOT NULL
    );`,

    `CREATE TABLE IF NOT EXISTS ask_log (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at        TEXT NOT NULL,
      question          TEXT NOT NULL,
      hits              TEXT,
      mode              TEXT NOT NULL,
      latency_ms        INTEGER,
      prompt_tokens     INTEGER,
      completion_tokens INTEGER
    );`,

    // 使用者在頁面上按「回報問題」時寫進來的一筆紀錄（2026-12-01）。
    // 只存使用者主動送出的內容；沒有任何自動上報。
    `CREATE TABLE IF NOT EXISTS feedback (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      kind       TEXT NOT NULL,
      code       TEXT,
      message    TEXT,
      question   TEXT,
      page       TEXT,
      user_agent TEXT
    );`,

    `INSERT OR IGNORE INTO settings(key, value) VALUES ('min_score', '0.014925');`,
  ],

  // v2：閾值初值修正（Lead 實測，證據見 docs/data-notes.md §7）。
  // 設計 §7.2 第 5 條給的 0.02 **高於單路 RRF 上限 1/60 ≈ 0.01667**，
  // 等於要求「FTS 與向量兩路都命中」才算命中；實測讓「三顧茅廬」「草船借箭」
  // 這類原文裡沒有該連續字串的典故題檢索結果全空（FTS 0 命中、向量 30 命中全被擋）
  // → 助手對最自然的提問一律拒答。改為 1/(60+8-1) ≈ 0.014925，
  // 語義＝「至少有一路把它排進前 topN（預設 8）名」，機制與旋鈕不變。
  // M5 任務 26 仍要照設計用驗收集重新標定。
  [`UPDATE settings SET value = '0.014925' WHERE key = 'min_score' AND value = '0.02';`],

  // v3：feedback 表（使用者主動回報問題；m06004 要求「以後增加個錯誤上報」）。
  // 建表語句與 v1 的相同，靠 IF NOT EXISTS 冪等；老庫升級時補上。
  [
    `CREATE TABLE IF NOT EXISTS feedback (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      kind       TEXT NOT NULL,
      code       TEXT,
      message    TEXT,
      question   TEXT,
      page       TEXT,
      user_agent TEXT
    );`,
  ],
];

/**
 * chunks_fts 是 FTS5 虛擬表：不能寫 IF NOT EXISTS（會報錯），
 * 所以先查 sqlite_master 再建。
 */
export function createFtsTableIfMissing(db: Database.Database): void {
  const exists = db.prepare(`SELECT 1 AS c FROM sqlite_master WHERE name = 'chunks_fts'`).get();
  if (exists) return;
  db.exec(
    `CREATE VIRTUAL TABLE chunks_fts USING fts5(chunk_id UNINDEXED, text, text_s, tokenize='trigram');`,
  );
}
