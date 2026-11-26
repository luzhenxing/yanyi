import test from 'node:test';
import assert from 'node:assert/strict';

import { readChatConfig, readEmbedConfig } from '../../packages/core/src/env.ts';

const KEYS = [
  'CHAT_API_KEY',
  'CHAT_BASE_URL',
  'CHAT_MODEL',
  'EMBED_API_KEY',
  'EMBED_BASE_URL',
  'EMBED_MODEL',
] as const;

function withEnv(values: Partial<Record<(typeof KEYS)[number], string>>, fn: () => void): void {
  const backup = new Map<string, string | undefined>(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(values)) process.env[k] = v;
  try {
    fn();
  } finally {
    for (const k of KEYS) {
      const old = backup.get(k);
      if (old === undefined) delete process.env[k];
      else process.env[k] = old;
    }
  }
}

test('readEmbedConfig：讀到三個鍵', () => {
  withEnv(
    {
      EMBED_API_KEY: 'ek',
      EMBED_BASE_URL: 'https://example.invalid/v1/embeddings',
      EMBED_MODEL: 'text-embedding-v3',
    },
    () => {
      assert.deepEqual(readEmbedConfig(), {
        apiKey: 'ek',
        baseUrl: 'https://example.invalid/v1/embeddings',
        model: 'text-embedding-v3',
      });
    },
  );
});

test('readChatConfig：讀到三個鍵', () => {
  withEnv({ CHAT_API_KEY: 'ck', CHAT_BASE_URL: 'https://example.invalid/v1', CHAT_MODEL: 'm' }, () => {
    assert.deepEqual(readChatConfig(), { apiKey: 'ck', baseUrl: 'https://example.invalid/v1', model: 'm' });
  });
});

test('缺 key 或 key 只有空白時拋出契約指定訊息', () => {
  withEnv({}, () => {
    assert.throws(() => readEmbedConfig(), /缺少 EMBED_API_KEY：請在 \.env 中配置（見 \.env\.example）/);
    assert.throws(() => readChatConfig(), /缺少 CHAT_API_KEY：請在 \.env 中配置（見 \.env\.example）/);
  });
  withEnv({ EMBED_API_KEY: '   ' }, () => {
    assert.throws(() => readEmbedConfig(), /缺少 EMBED_API_KEY/);
  });
});
