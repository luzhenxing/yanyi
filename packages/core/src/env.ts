/**
 * 環境配置讀取（契約 §1.1）。
 *
 * 只讀 `process.env`；`baseUrl` 允許寫成 `.../v1` 或 `.../v1/embeddings`
 * 兩種形式，補全邏輯由 embed 端負責（見 embed.ts 的 resolveEmbeddingsUrl）。
 */

export interface ModelConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** 讀取指定前綴的一組環境變數；apiKey 缺失時照 `example` 提示拋錯。 */
function readConfig(prefix: 'CHAT' | 'EMBED', example: string): ModelConfig {
  const apiKey = process.env[`${prefix}_API_KEY`] ?? '';
  if (apiKey.trim() === '') {
    throw new Error(`缺少 ${prefix}_API_KEY：請在 .env 中配置（見 ${example}）`);
  }
  return {
    apiKey,
    baseUrl: process.env[`${prefix}_BASE_URL`] ?? '',
    model: process.env[`${prefix}_MODEL`] ?? '',
  };
}

/** 讀 CHAT_API_KEY / CHAT_BASE_URL / CHAT_MODEL */
export function readChatConfig(): ModelConfig {
  return readConfig('CHAT', '.env.example');
}

/** 讀 EMBED_API_KEY / EMBED_BASE_URL / EMBED_MODEL */
export function readEmbedConfig(): ModelConfig {
  return readConfig('EMBED', '.env.example');
}
