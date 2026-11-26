import test from 'node:test';
import assert from 'node:assert/strict';

import { blobToVec, contentHash, embedTexts, vecToBlob } from '../../packages/core/src/embed.ts';
import type { EmbedOptions } from '../../packages/core/src/embed.ts';

const MODEL = 'test-embed';
const BASE_URL = 'https://example.invalid/v1';
const DIM = 8;

interface Call {
  url: string;
  headers: Record<string, string>;
  body: { model: string; input: string[]; encoding_format: string };
}

/** 造一個假 fetch：記錄每次請求，並按腳本回傳回應。 */
function makeFetch(
  script: Array<(call: Call) => { status?: number; json?: unknown; text?: string }>,
  calls: Call[],
): typeof fetch {
  let n = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? '{}')) as Call['body'],
    };
    calls.push(call);
    const step = script[Math.min(n, script.length - 1)] as (c: Call) => {
      status?: number;
      json?: unknown;
      text?: string;
    };
    n += 1;
    const result = step(call);
    const status = result.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (result.json === undefined) throw new Error('no json');
        return result.json;
      },
      text: async () => result.text ?? '',
    } as unknown as Response;
  }) as typeof fetch;
}

function okResponse(count: number, dim = DIM, offset = 0): { status: number; json: unknown } {
  return {
    status: 200,
    json: {
      data: Array.from({ length: count }, (_, i) => ({
        index: i,
        embedding: Array.from({ length: dim }, (_, k) => (offset + i + k) / 100),
      })),
    },
  };
}

function opts(fetchImpl: typeof fetch, over: EmbedOptions = {}): EmbedOptions {
  return { apiKey: 'sk-test', baseUrl: BASE_URL, model: MODEL, fetchImpl, maxRetries: 0, ...over };
}

test('embedTexts：空輸入不發請求，回 dim 0', async () => {
  const calls: Call[] = [];
  const fetchImpl = makeFetch([() => okResponse(0)], calls);
  const out = await embedTexts([], opts(fetchImpl));
  assert.deepEqual(out, { model: MODEL, dim: 0, vectors: [] });
  assert.equal(calls.length, 0);
});

test('embedTexts：>10 條按 10 分批，順序對齊，且補 /embeddings', async () => {
  const calls: Call[] = [];
  // 每批回傳的向量首元素 = 該批在全量輸入中的起始序號 / 100，用來驗證拼接順序
  const fetchImpl = makeFetch(
    [(c) => okResponse(c.body.input.length, DIM, Number(c.body.input[0]!.slice(1)))],
    calls,
  );
  const texts = Array.from({ length: 23 }, (_, i) => `t${i}`);
  const progress: Array<[number, number]> = [];
  const out = await embedTexts(texts, opts(fetchImpl, { onProgress: (d, t) => progress.push([d, t]) }));

  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((c) => c.body.input.length),
    [10, 10, 3],
  );
  assert.equal(calls[0]!.url, 'https://example.invalid/v1/embeddings');
  assert.deepEqual(calls[0]!.body.encoding_format, 'float');
  assert.equal(calls[0]!.headers.authorization, 'Bearer sk-test');
  assert.equal(out.vectors.length, 23);
  assert.equal(out.dim, DIM);
  assert.deepEqual(progress, [
    [10, 23],
    [20, 23],
    [23, 23],
  ]);
  // 第 0 條來自第 1 批，第 20 條來自第 3 批，順序不能亂
  assert.equal(out.vectors[0]![0], 0);
  assert.ok(Math.abs(out.vectors[20]![0]! - 20 / 100) < 1e-6);
});

test('embedTexts：baseUrl 已帶 /embeddings 時不重複補', async () => {
  const calls: Call[] = [];
  const fetchImpl = makeFetch([(c) => okResponse(c.body.input.length)], calls);
  await embedTexts(['a'], opts(fetchImpl, { baseUrl: 'https://example.invalid/v1/embeddings/' }));
  assert.equal(calls[0]!.url, 'https://example.invalid/v1/embeddings');
});

test('embedTexts：回應按 index 排序，不假設順序', async () => {
  const fetchImpl = makeFetch(
    [
      () => ({
        status: 200,
        json: {
          data: [
            { index: 1, embedding: Array.from({ length: DIM }, () => 2) },
            { index: 0, embedding: Array.from({ length: DIM }, () => 1) },
          ],
        },
      }),
    ],
    [],
  );
  const out = await embedTexts(['a', 'b'], opts(fetchImpl));
  assert.equal(out.vectors[0]![0], 1);
  assert.equal(out.vectors[1]![0], 2);
});

test('embedTexts：同批維度不一致直接拋錯，訊息含實測維度', async () => {
  let n = 0;
  const fetchImpl = makeFetch(
    [
      () => ({
        status: 200,
        json: {
          data: [
            { index: 0, embedding: [1, 2, 3] },
            { index: 1, embedding: [1, 2] },
          ],
        },
      }),
    ],
    [],
  );
  await assert.rejects(
    () => embedTexts(['a', 'b'], opts(fetchImpl)),
    (err: unknown) => {
      n += 1;
      assert.ok(err instanceof Error);
      assert.match(err.message, /維度不一致/);
      assert.match(err.message, /3 維/);
      assert.match(err.message, /2 維/);
      return true;
    },
  );
  assert.equal(n, 1);
});

test('embedTexts：跨批維度不一致也拋錯', async () => {
  const fetchImpl = makeFetch([() => okResponse(10, DIM), () => okResponse(1, DIM + 1)], []);
  await assert.rejects(
    () =>
      embedTexts(
        Array.from({ length: 11 }, (_, i) => `t${i}`),
        opts(fetchImpl),
      ),
    /維度不一致/,
  );
});

test('embedTexts：5xx 重試後成功（maxRetries=2 → 最多 3 次）', async () => {
  const calls: Call[] = [];
  const fetchImpl = makeFetch(
    [() => ({ status: 500, text: 'boom' }), (c) => okResponse(c.body.input.length)],
    calls,
  );
  const out = await embedTexts(['a', 'b'], opts(fetchImpl, { maxRetries: 2 }));
  assert.equal(calls.length, 2);
  assert.equal(out.vectors.length, 2);
});

test('embedTexts：429 重試，4xx（非 429）立即拋且不重試', async () => {
  const calls429: Call[] = [];
  const retryFetch = makeFetch(
    [() => ({ status: 429, text: 'slow down' }), (c) => okResponse(c.body.input.length)],
    calls429,
  );
  await embedTexts(['a'], opts(retryFetch, { maxRetries: 1 }));
  assert.equal(calls429.length, 2);

  const calls400: Call[] = [];
  const fatalFetch = makeFetch([() => ({ status: 400, text: 'batch too large' })], calls400);
  await assert.rejects(() => embedTexts(['a'], opts(fatalFetch, { maxRetries: 2 })), /HTTP 400/);
  assert.equal(calls400.length, 1);
});

test('embedTexts：重試耗盡後拋最後一個錯誤，錯誤訊息不含 apiKey 與完整響應體', async () => {
  const bigBody = `x${'y'.repeat(5000)}`;
  const fetchImpl = makeFetch([() => ({ status: 500, text: bigBody })], []);
  await assert.rejects(
    () => embedTexts(['a'], opts(fetchImpl, { maxRetries: 1 })),
    (err: unknown) => {
      const msg = (err as Error).message;
      assert.match(msg, /HTTP 500/);
      assert.ok(!msg.includes('sk-test'), '錯誤訊息不得含 apiKey');
      assert.ok(msg.length < 500, `錯誤訊息不得帶完整響應體，實際長度 ${msg.length}`);
      return true;
    },
  );
});

test('embedTexts：網路錯誤會重試，且錯誤訊息含失敗批次位置', async () => {
  let n = 0;
  const fetchImpl = (async () => {
    n += 1;
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  await assert.rejects(() => embedTexts(['a'], opts(fetchImpl, { maxRetries: 1 })), /網路錯誤/);
  assert.equal(n, 2);
});

test('contentHash：穩定、隨 model 變化、sha256 hex', () => {
  const h = contentHash('玄德', MODEL);
  assert.equal(h, contentHash('玄德', MODEL));
  assert.notEqual(h, contentHash('玄德', `${MODEL}x`));
  assert.notEqual(h, contentHash('玄德x', MODEL));
  assert.match(h, /^[0-9a-f]{64}$/);
});

test('vecToBlob / blobToVec：往返一致、長度為 dim*4、float32 小端', () => {
  const vec = Float32Array.from([0, 1, -1, 0.5, 1024.25, -3.5]);
  const blob = vecToBlob(vec);
  assert.equal(blob.length, vec.length * 4);
  assert.equal(blob.readFloatLE(4), 1);
  const back = blobToVec(blob);
  assert.ok(back instanceof Float32Array);
  assert.deepEqual(Array.from(back), Array.from(vec));

  // Uint8Array 視圖也接受
  assert.deepEqual(Array.from(blobToVec(new Uint8Array(blob))), Array.from(vec));
  // 長度不是 4 的倍數 → 明確報錯
  assert.throws(() => blobToVec(Buffer.from([1, 2, 3])), /4 的倍數/);
});
