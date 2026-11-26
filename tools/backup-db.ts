/**
 * 資料庫備份（設計 §13 任務 32）。
 *
 *   pnpm backup                       # 備到 data/backups/，保留最近 7 份
 *   pnpm backup --keep 30             # 保留 30 份
 *   pnpm backup --out /mnt/backup     # 換目錄（可掛外接碟/NAS）
 *   pnpm backup --list                # 只看現有備份
 *
 * 用 better-sqlite3 的線上備份 API（`db.backup()`）：WAL 模式下不需要停止服務，
 * 也不會複製到一半的檔案。備份後跑 `PRAGMA integrity_check` 驗證可讀。
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { openStore } from '@yanyi/storage';

/** 本檔在 tools/ 下，所以上一層就是倉庫根（多寫一層會跑到倉庫外，這裡踩過一次）。 */
export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_DB = path.join(REPO_ROOT, 'data', 'yanyi.db');
export const DEFAULT_OUT = path.join(REPO_ROOT, 'data', 'backups');
export const DEFAULT_KEEP = 7;

export interface BackupOptions {
  dbPath: string;
  outDir: string;
  keep: number;
  listOnly: boolean;
}

/** 備份檔名：yanyi-YYYYMMDD-HHMMSS.db（同秒重跑會覆蓋，屬於預期行為）。 */
export function backupFileName(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `yanyi-${stamp}.db`;
}

/** 只挑本工具產生的備份檔，避免誤刪使用者放進同目錄的東西。 */
export function isBackupFile(name: string): boolean {
  return /^yanyi-\d{8}-\d{6}\.db$/.test(name);
}

/** 由新到舊排序後，回傳應該刪掉的檔名。 */
export function pruneList(names: string[], keep: number): string[] {
  const backups = names.filter(isBackupFile).sort().reverse();
  return backups.slice(Math.max(keep, 1));
}

export function parseArgs(argv: string[]): BackupOptions {
  const opts: BackupOptions = {
    dbPath: DEFAULT_DB,
    outDir: DEFAULT_OUT,
    keep: DEFAULT_KEEP,
    listOnly: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--db') {
      const value = argv[++i];
      if (value === undefined) throw new Error('--db 需要一個路徑');
      opts.dbPath = path.resolve(value);
    } else if (arg === '--out') {
      const value = argv[++i];
      if (value === undefined) throw new Error('--out 需要一個路徑');
      opts.outDir = path.resolve(value);
    } else if (arg === '--keep') {
      const value = Number.parseInt(argv[++i] ?? '', 10);
      if (!Number.isInteger(value) || value < 1) throw new Error('--keep 需要 ≥1 的整數');
      opts.keep = value;
    } else if (arg === '--list') {
      opts.listOnly = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：pnpm backup [--db 路徑] [--out 目錄] [--keep N] [--list]');
      process.exit(0);
    } else {
      throw new Error(`未知參數：${arg}`);
    }
  }
  return opts;
}

async function listBackups(outDir: string): Promise<{ name: string; bytes: number; mtime: Date }[]> {
  let names: string[];
  try {
    names = await readdir(outDir);
  } catch {
    return [];
  }
  const out: { name: string; bytes: number; mtime: Date }[] = [];
  for (const name of names) {
    if (!isBackupFile(name)) continue;
    const info = await stat(path.join(outDir, name));
    out.push({ name, bytes: info.size, mtime: info.mtime });
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

export async function runBackup(argv: string[] = process.argv.slice(2)): Promise<void> {
  const opts = parseArgs(argv);
  const existing = await listBackups(opts.outDir);

  if (opts.listOnly) {
    if (existing.length === 0) {
      console.log(`[backup] ${opts.outDir} 目前沒有備份`);
      return;
    }
    console.log(`[backup] ${opts.outDir} 共 ${existing.length} 份：`);
    for (const item of existing) {
      console.log(`  ${item.name}  ${(item.bytes / 1024 / 1024).toFixed(2)} MB  ${item.mtime.toISOString()}`);
    }
    return;
  }

  await mkdir(opts.outDir, { recursive: true });
  const target = path.join(opts.outDir, backupFileName(new Date()));

  // 沒有這個檔案就直接失敗：better-sqlite3 會「順手」建一個空庫，
  // 那會讓人以為備份成功，其實備到一份空資料。
  if (!existsSync(opts.dbPath)) {
    throw new Error(`找不到資料庫 ${opts.dbPath}（先跑 pnpm import:source && pnpm import:build）`);
  }

  const store = openStore({ path: opts.dbPath, migrate: false });
  try {
    await store.db.backup(target);
    const check = store.db.prepare('PRAGMA integrity_check').get() as
      { integrity_check?: string } | undefined;
    const ok = check?.integrity_check === 'ok';
    const info = await stat(target);
    console.log(
      `[backup] ${opts.dbPath} → ${target}（${(info.size / 1024 / 1024).toFixed(2)} MB，integrity_check=${ok ? 'ok' : 'FAILED'}）`,
    );
    if (!ok) throw new Error('備份檔完整性檢查失敗，請勿依賴這份備份');
  } finally {
    store.close();
  }

  const after = await listBackups(opts.outDir);
  const remove = pruneList(
    after.map((item) => item.name),
    opts.keep,
  );
  for (const name of remove) {
    await rm(path.join(opts.outDir, name));
    console.log(`[backup] 清掉舊備份 ${name}（保留最近 ${opts.keep} 份）`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runBackup();
}
