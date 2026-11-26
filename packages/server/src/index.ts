/**
 * yanyi API 服務入口。
 *
 *   pnpm dev:server            # 開發（讀 .env，預設 127.0.0.1:8787）
 *   YANYI_DB=… PORT=… node packages/server/src/index.ts
 *
 * 啟動時打印 DB 路徑、模型名與 chunk 數（設計 §7 的啟動日誌要求）。
 */
import path from 'node:path';
import process from 'node:process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { readChatConfig, readEmbedConfig } from '@yanyi/core';
import { openStore } from '@yanyi/storage';

import { buildServer } from './app.ts';

/**
 * 預設庫路徑以**本檔案**為基準（→ 倉庫根的 data/yanyi.db），
 * 不用 process.cwd()：否則 `pnpm --filter @yanyi/server start` 會意外建出
 * packages/server/data/yanyi.db 這個空庫，介面看起來「全都沒有資料」。
 */
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const dbPath = process.env['YANYI_DB'] ?? path.join(repoRoot, 'data', 'yanyi.db');
const port = Number.parseInt(process.env['PORT'] ?? '8787', 10);
const host = process.env['HOST'] ?? '127.0.0.1';
const corsOrigin = process.env['YANYI_CORS_ORIGIN'] ?? null;

const store = openStore({ path: dbPath });

const chat = (() => {
  try {
    return readChatConfig();
  } catch (error) {
    console.warn(`[yanyi] 聊天配置讀取失敗：${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
})();
const embed = (() => {
  try {
    return readEmbedConfig();
  } catch {
    return null;
  }
})();

const stats = store.stats();

/** 前端建置產物：存在就由本服務一起提供（pnpm build && pnpm start 即完成部署）。 */
const staticRoot = process.env['YANYI_STATIC'] ?? path.join(repoRoot, 'apps', 'web', 'dist');

const server = buildServer({
  store,
  logger: { level: process.env['LOG_LEVEL'] ?? 'info' },
  corsOrigin,
  staticRoot,
  trustProxy: true,
});

console.log(
  [
    '[yanyi] 服務啟動',
    `  DB       ${dbPath}（schema v${stats.schemaVersion}，${stats.chunks} 塊，向量擴展 ${stats.vecEnabled ? '已載入' : '未載入（只用 FTS）'}）`,
    `  模型     chat=${chat?.model ?? '(未配置)'} embed=${embed?.model ?? '(未配置)'}`,
    `  前端     ${existsSync(staticRoot) ? staticRoot : `${staticRoot}（不存在，只提供 API）`}`,
    `  監聽     http://${host}:${port}`,
  ].join('\n'),
);

const shutdown = async (signal: string): Promise<void> => {
  console.log(`[yanyi] 收到 ${signal}，正在關閉…`);
  try {
    await server.close();
  } finally {
    store.close();
  }
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await server.listen({ port, host });
} catch (error) {
  console.error(`[yanyi] 監聽失敗：${error instanceof Error ? error.message : String(error)}`);
  store.close();
  process.exit(1);
}
