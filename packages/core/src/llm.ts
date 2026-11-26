/**
 * 流式調用 chat 模型（設計 §7.3 生成、§10 錯誤處理）。
 *
 * - OpenAI 兼容 `/chat/completions`，`stream: true`。
 * - 超時 60s（可用 `AbortSignal.timeout` 與呼叫方的 signal 合併）、失敗重試 2 次（指數退避）。
 * - **已經吐過 delta 就不再重試**：串流中途失敗重試會讓用戶看到重複內容，
 *   所以那種情況直接把錯誤拋出去，由 server 記 log 並結束這一輪。
 * - 錯誤訊息一律不含 apiKey，響應體只截 200 字。
 */
import { readChatConfig } from './env.ts';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export type ChatEvent =
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      text: string;
      usage: ChatUsage;
      finishReason: string | null;
      /** 實際發了幾次請求（>1 表示重試過） */
      attempts: number;
    };

export interface ChatOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /**
   * 思考（reasoning）強度：`'none'` 關閉思考，`null` 表示不傳這個欄位（用供應商預設）。
   * 預設 `'none'`，理由見 DEFAULT_REASONING_EFFORT 的註解。
   */
  reasoningEffort?: string | null;
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  /** 測試注入用 */
  fetchImpl?: typeof fetch;
}

export const DEFAULT_CHAT_TIMEOUT_MS = 60_000;
export const DEFAULT_CHAT_MAX_RETRIES = 2;

/**
 * 回應長度上限（max_tokens）。
 *
 * 設計 §7.3 寫的是「回答 ≤600 tokens」，但**推理模型的思考 token 也吃這份預算**：
 * 實測（本專案 .env 的 deepseek-v4-1-flash，探針 5 種參數對照組）在思考開啟時
 * max_tokens=300 的 completion_tokens 剛好用滿、content 全程是空的（全被
 * reasoning_content 吃掉），max_tokens=2000 也照樣發生過一次 18 秒的空回答。
 * 因此本專案預設關閉思考（見 DEFAULT_REASONING_EFFORT），把預算留給正文，
 * 這裡取 1000 當安全邊際（系統提示詞已把回答約束在 400 字內）；可用 CHAT_MAX_TOKENS 覆寫。
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 1000;

/**
 * 思考強度預設值：`'none'` = 關掉思考。
 *
 * 為什麼預設關掉：思考開著時（實測）模型的 reasoning_content 會把 max_tokens 吃光，
 * 前端拿到的是空白回答 + `mode:'answered'`，對「帶出處的問答」這種短答場景沒有收益。
 * 供應商實測接受 `reasoning_effort:'none'`（思考 token 歸零、約 1 秒回完）；
 * `enable_thinking:false` 與 `chat_template_kwargs` 都被忽略，`thinking:{type:'disabled'}`
 * 也有效但語義屬於另一套協議。想要對照品質（例如 M5 評估）時設 CHAT_REASONING_EFFORT=medium。
 */
export const DEFAULT_REASONING_EFFORT = 'none';

/** 超時（server 會映射成 504）。 */
export class ChatTimeoutError extends Error {
  constructor(message = '模型回應超時，請重試') {
    super(message);
    this.name = 'ChatTimeoutError';
  }
}

/** 其它調用失敗（4xx 等不可重試的錯誤）。 */
export class ChatError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'ChatError';
    this.status = status;
  }
}

function excerpt(text: string, limit = 200): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`;
}

/** baseUrl 寫成 `.../v1` 或 `.../v1/chat/completions` 都能用。 */
export function resolveChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed === '') throw new ChatError('CHAT_BASE_URL 未配置（見 .env.example）');
  if (/\/chat\/completions$/.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

function isRetryableError(error: unknown): boolean {
  if (error instanceof ChatTimeoutError || error instanceof ChatError) return false;
  if (error instanceof TypeError) return true; // fetch 網路層錯誤
  return error instanceof Error && /fetch failed|socket|ECONN|EAI_AGAIN|terminated/i.test(error.message);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 讀 CHAT_MAX_TOKENS（不合法就忽略），讓部署方不必改程式碼就能調回應長度。 */
function envMaxTokens(): number | undefined {
  const raw = process.env['CHAT_MAX_TOKENS'];
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return Math.min(value, 16_000);
}

/** 讀 CHAT_REASONING_EFFORT：'off'/'none' 關閉思考，'default' 表示不傳欄位。 */
function envReasoningEffort(): string | null | undefined {
  const raw = process.env['CHAT_REASONING_EFFORT'];
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = raw.trim();
  if (value === 'default' || value === 'null') return null;
  if (value === 'off' || value === 'false') return 'none';
  return value;
}

/** 把供應商回傳的 usage 收斂成「只有真的拿到數字才算」，null/缺欄位都不算。 */
function toUsage(raw: unknown): ChatUsage | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const source = raw as { prompt_tokens?: unknown; completion_tokens?: unknown };
  const usage: ChatUsage = {};
  if (typeof source.prompt_tokens === 'number') usage.promptTokens = source.prompt_tokens;
  if (typeof source.completion_tokens === 'number') usage.completionTokens = source.completion_tokens;
  return Object.keys(usage).length === 0 ? undefined : usage;
}

interface AttemptContext {
  url: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  /** null = 不傳 reasoning_effort，交給供應商預設 */
  reasoningEffort: string | null;
  timeoutMs: number;
  signal: AbortSignal | undefined;
  fetchImpl: typeof fetch;
}

interface SseRead {
  usage: ChatUsage;
  finishReason: string | null;
  /** 提供方「假串流」：整包 JSON 回來，沒有 data: 行 */
  nonStream: boolean;
}

/** 單次請求的串流；yield delta，最後把 usage 寫進 out。 */
async function* attemptStream(
  messages: ChatMessage[],
  ctx: AttemptContext,
  out: SseRead,
): AsyncGenerator<{ text: string }> {
  const timeoutSignal = AbortSignal.timeout(ctx.timeoutMs);
  const signal = ctx.signal === undefined ? timeoutSignal : AbortSignal.any([ctx.signal, timeoutSignal]);

  let response: Response;
  try {
    response = await ctx.fetchImpl(ctx.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ctx.apiKey}` },
      body: JSON.stringify({
        model: ctx.model,
        messages,
        stream: true,
        temperature: ctx.temperature,
        max_tokens: ctx.maxTokens,
        ...(ctx.reasoningEffort === null ? {} : { reasoning_effort: ctx.reasoningEffort }),
      }),
      signal,
    });
  } catch (error) {
    if (timeoutSignal.aborted) throw new ChatTimeoutError();
    throw error;
  }

  if (!response.ok) {
    let body = '';
    try {
      body = await response.text();
    } catch {
      // 讀不到就只留狀態碼
    }
    const message = `chat 調用失敗：HTTP ${response.status} ${excerpt(body)}`;
    if (isRetryableStatus(response.status)) throw new TypeError(message);
    throw new ChatError(message, response.status);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (response.body === null) {
    // 沒有串流體：退化成整包解析
    const raw = await response.text();
    yield* parseWholeJson(raw, out);
    return;
  }

  /** 有些閘道 contentType 不寫 text/event-stream，所以內容為準。 */
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawData = false;

  for (;;) {
    let chunk: Awaited<ReturnType<typeof reader.read>>;
    try {
      chunk = await reader.read();
    } catch (error) {
      if (timeoutSignal.aborted) throw new ChatTimeoutError();
      throw error;
    }
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });

    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      const parsed = parseSseLine(line);
      if (parsed !== null) {
        sawData = true;
        if (parsed.done) {
          out.finishReason = out.finishReason ?? 'stop';
          return;
        }
        if (parsed.usage !== undefined) out.usage = { ...out.usage, ...parsed.usage };
        if (parsed.finishReason !== undefined) out.finishReason = parsed.finishReason;
        if (parsed.text !== '') yield { text: parsed.text };
      }
      newline = buffer.indexOf('\n');
    }
  }

  if (!sawData) {
    // 完全沒有 SSE 行：把累積內容當成整包 JSON 處理
    if (buffer.trim() !== '' && /text\/event-stream/.test(contentType) === false) {
      yield* parseWholeJson(buffer, out);
      return;
    }
  }
  if (buffer.trim() !== '') {
    const parsed = parseSseLine(buffer.trim());
    if (parsed !== null && !parsed.done) {
      if (parsed.usage !== undefined) out.usage = { ...out.usage, ...parsed.usage };
      if (parsed.text !== '') yield { text: parsed.text };
    }
  }
  out.finishReason = out.finishReason ?? 'stop';
}

interface ParsedLine {
  text: string;
  done: boolean;
  usage?: ChatUsage;
  finishReason?: string | null;
}

function parseSseLine(line: string): ParsedLine | null {
  const trimmed = line.trim();
  if (trimmed === '' || trimmed.startsWith(':')) return null;
  if (!trimmed.startsWith('data:')) return null;
  const payload = trimmed.slice(5).trim();
  if (payload === '[DONE]') return { text: '', done: true };
  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    return null;
  }
  return parsedLineFromJson(json);
}

function parsedLineFromJson(json: unknown): ParsedLine {
  const obj = json as {
    choices?: {
      delta?: { content?: string | null };
      message?: { content?: string | null };
      finish_reason?: string | null;
    }[];
    usage?: unknown;
  };
  const choice = obj.choices?.[0];
  const text = choice?.delta?.content ?? choice?.message?.content ?? '';
  // 有些供應商在中間塊回 `usage: null`，或只在最後一個 choices:[] 的塊帶 usage
  const usage = toUsage(obj.usage);
  return {
    text: typeof text === 'string' ? text : '',
    done: false,
    ...(usage === undefined ? {} : { usage }),
    finishReason: choice?.finish_reason ?? undefined,
  };
}

async function* parseWholeJson(raw: string, out: SseRead): AsyncGenerator<{ text: string }> {
  out.nonStream = true;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ChatError(`chat 回應無法解析：${excerpt(raw)}`);
  }
  const parsed = parsedLineFromJson(json);
  if (parsed.usage !== undefined) out.usage = parsed.usage;
  out.finishReason = parsed.finishReason ?? 'stop';
  if (parsed.text !== '') yield { text: parsed.text };
}

/**
 * 串流生成。逐個 delta yield，最後一個事件是 `done`（帶完整文字與用量）。
 *
 * 呼叫方可以 `for await (const event of chatStream(...))`：把 `delta` 直接推給 SSE，
 * `done` 之後才做引用檢查與落庫。
 */
export async function* chatStream(
  messages: ChatMessage[],
  options: ChatOptions = {},
): AsyncGenerator<ChatEvent, void, void> {
  const cfg =
    options.apiKey === undefined || options.baseUrl === undefined || options.model === undefined
      ? readChatConfig()
      : null;
  const ctx: AttemptContext = {
    url: resolveChatCompletionsUrl(options.baseUrl ?? cfg?.baseUrl ?? ''),
    apiKey: options.apiKey ?? cfg?.apiKey ?? '',
    model: options.model ?? cfg?.model ?? '',
    temperature: options.temperature ?? 0.3,
    maxTokens: options.maxTokens ?? envMaxTokens() ?? DEFAULT_MAX_OUTPUT_TOKENS,
    reasoningEffort:
      options.reasoningEffort === undefined
        ? (envReasoningEffort() ?? DEFAULT_REASONING_EFFORT)
        : options.reasoningEffort,
    timeoutMs: options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS,
    signal: options.signal,
    fetchImpl: options.fetchImpl ?? fetch,
  };
  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_CHAT_MAX_RETRIES);

  let text = '';
  let attempts = 0;
  for (;;) {
    attempts += 1;
    const out: SseRead = { usage: {}, finishReason: null, nonStream: false };
    try {
      for await (const delta of attemptStream(messages, ctx, out)) {
        text += delta.text;
        yield { type: 'delta', text: delta.text };
      }
      yield { type: 'done', text, usage: out.usage, finishReason: out.finishReason, attempts };
      return;
    } catch (error) {
      const retryable = isRetryableError(error);
      // 已經吐過內容就不重試：用戶會看到重複的句子
      if (text !== '' || !retryable || attempts > maxRetries) {
        if (error instanceof ChatTimeoutError) throw error;
        if (error instanceof ChatError) throw error;
        throw new ChatError(
          error instanceof Error ? `chat 調用失敗：${excerpt(error.message)}` : 'chat 調用失敗',
          null,
        );
      }
      await sleep(500 * 3 ** (attempts - 1) + Math.floor(Math.random() * 100));
    }
  }
}

/** 非串流的方便包裝（評估腳本與測試用）。 */
export async function chatOnce(
  messages: ChatMessage[],
  options: ChatOptions = {},
): Promise<{ text: string; usage: ChatUsage; attempts: number }> {
  for await (const event of chatStream(messages, options)) {
    if (event.type === 'done') return { text: event.text, usage: event.usage, attempts: event.attempts };
  }
  throw new ChatError('chat 串流沒有結束事件');
}
