/**
 * Embedding 調用（契約 §1.4 / 設計 §6.4）。
 *
 * 關鍵約束：
 * - 服務端批次硬上限 10（實測 11 條即 400），內部自行分批；
 * - 回應按 `index` 排序，不假設順序；
 * - 同批向量維度必須一致且 > 0；
 * - 網路錯誤 / 429 / 5xx 才重試，4xx（非 429）立即拋；
 * - 錯誤訊息不得含 apiKey 或完整響應體。
 */
import { createHash } from 'node:crypto';
import { readEmbedConfig } from './env.ts';

export interface EmbedOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  batchSize?: number; // 默認 10（服務端硬上限，實測 11 條即 400）
  maxRetries?: number; // 默認 2（即最多 3 次嘗試）
  timeoutMs?: number; // 默認 60000
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** 測試用：注入 fetch 實作，預設用全域 fetch。 */
  fetchImpl?: typeof fetch;
}
export interface EmbedOutcome {
  model: string;
  dim: number;
  vectors: Float32Array[]; // 與輸入 texts 一一對應、順序一致
}

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_TIMEOUT_MS = 60_000;

/** sha256 hex，鍵為 text + model（內容去重）。 */
export function contentHash(text: string, model: string): string {
  return createHash('sha256').update(`${text}${model}`, 'utf8').digest('hex');
}

/** float32 小端序列化。 */
export function vecToBlob(vec: Float32Array): Buffer {
  const buf = Buffer.allocUnsafe(vec.length * 4);
  for (let i = 0; i < vec.length; i += 1) buf.writeFloatLE(vec[i] as number, i * 4);
  return buf;
}

export function blobToVec(blob: Buffer | Uint8Array): Float32Array {
  if (blob.byteLength % 4 !== 0) {
    throw new Error(`向量 blob 長度 ${blob.byteLength} 不是 4 的倍數，無法還原 float32`);
  }
  const view = Buffer.isBuffer(blob) ? blob : Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  const len = blob.byteLength / 4;
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) out[i] = view.readFloatLE(i * 4);
  return out;
}

/** baseUrl 以 /embeddings 結尾就直接用，否則補 /embeddings。 */
function resolveEmbeddingsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/embeddings')) return trimmed;
  return `${trimmed}/embeddings`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error('embedding 請求已中止'));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 依剩餘嘗試次數做指數退避，並帶抖動。 */
function backoffMs(attempt: number): number {
  const base = 500 * 3 ** attempt; // 500ms、1500ms、4500ms…
  return base + Math.floor(Math.random() * 200);
}

/** 可重試的失敗：網路錯誤 / 超時 / 429 / 5xx / 回應格式異常。 */
class RetryableEmbedError extends Error {}
/** 不可重試的失敗：4xx（非 429）與呼叫方主動中止。 */
class FatalEmbedError extends Error {}

/** 取回應主體前若干字元做為錯誤上下文，避免把完整響應體或 key 洩漏出去。 */
function excerpt(text: string, max = 200): string {
  const squeezed = text.replace(/\s+/g, ' ').trim();
  return squeezed.length <= max ? squeezed : `${squeezed.slice(0, max)}…`;
}

interface EmbeddingItem {
  index?: number;
  embedding?: number[];
}

async function requestBatch(
  batch: string[],
  url: string,
  apiKey: string,
  model: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<Float32Array[]> {
  const timer = new AbortController();
  let timedOut = false;
  const timerId = setTimeout(() => {
    timedOut = true;
    timer.abort();
  }, timeoutMs);
  const onOuterAbort = (): void => timer.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, input: batch, encoding_format: 'float' }),
      signal: timer.signal,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (timedOut) throw new RetryableEmbedError(`embedding 請求超時（${timeoutMs}ms）`);
    if (signal?.aborted) throw new FatalEmbedError('embedding 請求已中止');
    throw new RetryableEmbedError(`embedding 網路錯誤：${detail}`);
  } finally {
    clearTimeout(timerId);
    signal?.removeEventListener('abort', onOuterAbort);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    const suffix = text === '' ? '' : `（回應開頭：${excerpt(text)}）`;
    const message = `embedding 請求失敗 HTTP ${response.status}${suffix}`;
    if (response.status === 429 || response.status >= 500) throw new RetryableEmbedError(message);
    throw new FatalEmbedError(message);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new RetryableEmbedError('embedding 回應不是合法 JSON');
  }
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length !== batch.length) {
    const got = Array.isArray(data) ? data.length : -1;
    throw new RetryableEmbedError(`embedding 回應條數不符：預期 ${batch.length}，實際 ${got}`);
  }

  const items = data as EmbeddingItem[];
  const ordered = [...items].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const vectors: Float32Array[] = [];
  let dim = 0;
  for (const [i, item] of ordered.entries()) {
    const embedding = item.embedding;
    if (!Array.isArray(embedding) || embedding.length === 0) {
      throw new Error(`embedding 第 ${i} 條向量缺失或為空`);
    }
    if (dim === 0) dim = embedding.length;
    else if (embedding.length !== dim) {
      throw new Error(`embedding 向量維度不一致：第 0 條 ${dim} 維，第 ${i} 條 ${embedding.length} 維`);
    }
    vectors.push(Float32Array.from(embedding));
  }
  return vectors;
}

/**
 * 對 texts 逐批取向量；順序與輸入一致。
 * 空輸入直接返回 `{ vectors: [], dim: 0, model }`，不發請求。
 */
export async function embedTexts(texts: string[], opts: EmbedOptions = {}): Promise<EmbedOutcome> {
  const baseUrl = opts.baseUrl ?? readEmbedConfig().baseUrl;
  const apiKey = opts.apiKey ?? readEmbedConfig().apiKey;
  const model = opts.model ?? readEmbedConfig().model;
  if (texts.length === 0) return { vectors: [], dim: 0, model };

  const batchSize = Math.max(1, Math.floor(opts.batchSize ?? DEFAULT_BATCH_SIZE));
  const maxRetries = Math.max(0, Math.floor(opts.maxRetries ?? DEFAULT_MAX_RETRIES));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = opts.signal;
  const fetchImpl = opts.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const url = resolveEmbeddingsUrl(baseUrl);

  const vectors: Float32Array[] = [];
  let dim = 0;
  let done = 0;

  for (let start = 0; start < texts.length; start += batchSize) {
    const batch = texts.slice(start, start + batchSize);
    // 單批重試：可重試錯誤按指數退避重來，其餘（含維度校驗）立即上拋
    const batchVectors = await (async (): Promise<Float32Array[]> => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await requestBatch(batch, url, apiKey, model, timeoutMs, signal, fetchImpl);
        } catch (err) {
          if (!(err instanceof RetryableEmbedError) || attempt >= maxRetries) {
            if (err instanceof Error) throw err;
            throw new Error(`embedding 失敗（第 ${start + 1} 條起）：${String(err)}`, { cause: err });
          }
          await sleep(backoffMs(attempt), signal);
        }
      }
    })();
    for (const vec of batchVectors) {
      if (dim === 0) dim = vec.length;
      else if (vec.length !== dim) {
        throw new Error(`embedding 向量維度不一致：預期 ${dim} 維，實際 ${vec.length} 維`);
      }
    }
    vectors.push(...batchVectors);
    done += batch.length;
    opts.onProgress?.(done, texts.length);
  }

  return { model, dim, vectors };
}
