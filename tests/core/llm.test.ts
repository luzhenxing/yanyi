/**
 * core/llm.ts 的單測（設計 §7.3 流式、§10 重試與錯誤處理）。
 * 全部用注入的 fetchImpl，不聯網。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ChatError,
  ChatTimeoutError,
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_REASONING_EFFORT,
  chatOnce,
  chatStream,
  resolveChatCompletionsUrl,
} from '../../packages/core/src/llm.ts';
import type { ChatEvent } from '../../packages/core/src/llm.ts';

const BASE = { apiKey: 'sk-test-key', baseUrl: 'https://example.com/v1', model: 'test-model' };

function sse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    ...init,
  });
}

const delta = (text: string): string =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`;

async function collect(events: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

/** 取最後一個 done 事件（測試斷言用，型別上把 union 收窄掉）。 */
function doneOf(events: ChatEvent[]): Extract<ChatEvent, { type: 'done' }> {
  const last = events.at(-1);
  if (last === undefined || last.type !== 'done') throw new Error('串流沒有 done 事件');
  return last;
}

const textsOf = (events: ChatEvent[]): string[] =>
  events.flatMap((e) => (e.type === 'delta' ? [e.text] : []));

describe('llm: URL 解析', () => {
  it('/v1 補 /chat/completions，已是完整路徑就沿用', () => {
    assert.equal(resolveChatCompletionsUrl('https://a.com/v1'), 'https://a.com/v1/chat/completions');
    assert.equal(resolveChatCompletionsUrl('https://a.com/v1/'), 'https://a.com/v1/chat/completions');
    assert.equal(
      resolveChatCompletionsUrl('https://a.com/v1/chat/completions'),
      'https://a.com/v1/chat/completions',
    );
  });

  it('空 baseUrl 直接報錯（提示看 .env.example）', () => {
    assert.throws(() => resolveChatCompletionsUrl('  '), /CHAT_BASE_URL/);
  });
});

describe('llm: SSE 串流', () => {
  it('逐塊吐出 delta，done 帶完整文字與實際嘗試次數', async () => {
    const response = sse([delta('卻說'), delta('玄德'), 'data: [DONE]\n\n']);
    const events = await collect(
      chatStream([{ role: 'user', content: 'hi' }], {
        ...BASE,
        fetchImpl: async () => response,
      }),
    );

    assert.deepEqual(
      events.map((e) => (e.type === 'delta' ? e.text : 'DONE')),
      ['卻說', '玄德', 'DONE'],
    );
    const done = doneOf(events);
    assert.equal(done.text, '卻說玄德');
    assert.equal(done.attempts, 1);
  });

  it('跨 chunk 切斷的 SSE 行也能正確拼接', async () => {
    const full = `${delta('甲')}${delta('乙')}data: [DONE]\n\n`;
    const parts = [full.slice(0, 17), full.slice(17, 40), full.slice(40)];
    const events = await collect(
      chatStream([{ role: 'user', content: 'hi' }], { ...BASE, fetchImpl: async () => sse(parts) }),
    );

    assert.equal(doneOf(events).text, '甲乙');
  });

  it('中間塊的 usage: null 不會炸，最後 choices:[] 的塊仍能拿到用量（推理模型實測）', async () => {
    const events = await collect(
      chatStream([{ role: 'user', content: 'hi' }], {
        ...BASE,
        fetchImpl: async () =>
          sse([
            // 真機行為：第一塊就帶 usage: null
            `data: ${JSON.stringify({
              choices: [{ delta: { content: '', reasoning_content: '思考', role: 'assistant' }, index: 0 }],
              usage: null,
            })}\n\n`,
            // 真機行為：思考內容在 reasoning_content 裡，content 是空的
            `data: ${JSON.stringify({
              choices: [{ delta: { content: '', reasoning_content: '繼續想' }, index: 0 }],
              usage: null,
            })}\n\n`,
            delta('答案'),
            `data: ${JSON.stringify({
              choices: [{ delta: {}, finish_reason: 'stop' }],
              usage: {
                prompt_tokens: 92,
                completion_tokens: 55,
                completion_tokens_details: { reasoning_tokens: 45 },
              },
            })}\n\n`,
            `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 92, completion_tokens: 55 } })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      }),
    );

    const done = doneOf(events);
    // reasoning_content 不進回答（不把思考過程給使用者看）
    assert.equal(done.text, '答案');
    assert.equal(done.usage.promptTokens, 92);
    assert.equal(done.usage.completionTokens, 55);
  });

  it('沒指定 maxTokens 時用預設值；預設也關掉思考（reasoning_effort=none）', async () => {
    const seen = { body: {} as Record<string, unknown> };
    await collect(
      chatStream([{ role: 'user', content: '問題' }], {
        ...BASE,
        fetchImpl: async (_url, init) => {
          seen.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return sse([delta('好'), 'data: [DONE]\n\n']);
        },
      }),
    );

    assert.equal(seen.body['max_tokens'], DEFAULT_MAX_OUTPUT_TOKENS);
    assert.equal(DEFAULT_MAX_OUTPUT_TOKENS, 1000);
    // 思考開著時 reasoning_content 會把 max_tokens 吃光、content 變空（實測過），故此欄位必須送出去
    assert.equal(seen.body['reasoning_effort'], DEFAULT_REASONING_EFFORT);
    assert.equal(DEFAULT_REASONING_EFFORT, 'none');
  });

  it('reasoningEffort: null 時不送 reasoning_effort 欄位（交給供應商預設）', async () => {
    const seen = { body: {} as Record<string, unknown> };
    await collect(
      chatStream([{ role: 'user', content: '問題' }], {
        ...BASE,
        reasoningEffort: null,
        fetchImpl: async (_url, init) => {
          seen.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return sse([delta('好'), 'data: [DONE]\n\n']);
        },
      }),
    );

    assert.equal('reasoning_effort' in seen.body, false);
  });

  it('捕獲 usage 與 finish_reason', async () => {
    const events = await collect(
      chatStream([{ role: 'user', content: 'hi' }], {
        ...BASE,
        fetchImpl: async () =>
          sse([
            delta('好'),
            `data: ${JSON.stringify({
              choices: [{ delta: {}, finish_reason: 'stop' }],
              usage: { prompt_tokens: 120, completion_tokens: 8 },
            })}\n\n`,
            'data: [DONE]\n\n',
          ]),
      }),
    );

    const done = doneOf(events);
    assert.equal(done.finishReason, 'stop');
    assert.deepEqual(done.usage, { promptTokens: 120, completionTokens: 8 });
  });

  it('假串流（整包 JSON）也能拿到文字', async () => {
    const events = await collect(
      chatStream([{ role: 'user', content: 'hi' }], {
        ...BASE,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: '整包回答' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 10, completion_tokens: 4 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      }),
    );

    const done = doneOf(events);
    assert.equal(done.text, '整包回答');
    assert.equal(done.usage.completionTokens, 4);
  });

  it('請求體與標頭符合 OpenAI 兼容格式', async () => {
    const seen = { url: '', body: {} as Record<string, unknown>, auth: null as string | null };
    await collect(
      chatStream([{ role: 'user', content: '問題' }], {
        ...BASE,
        maxTokens: 123,
        temperature: 0.1,
        fetchImpl: async (url, init) => {
          const headers = new Headers(init?.headers);
          seen.url = String(url);
          seen.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          seen.auth = headers.get('authorization');
          return sse([delta('x'), 'data: [DONE]\n\n']);
        },
      }),
    );

    assert.equal(seen.url, 'https://example.com/v1/chat/completions');
    assert.equal(seen.auth, 'Bearer sk-test-key');
    assert.equal(seen.body['model'], 'test-model');
    assert.equal(seen.body['stream'], true);
    assert.equal(seen.body['max_tokens'], 123);
    assert.equal(seen.body['temperature'], 0.1);
    assert.deepEqual(seen.body['messages'], [{ role: 'user', content: '問題' }]);
  });
});

describe('llm: 錯誤與重試（設計 §10）', () => {
  it('429 會重試，成功後 attempts=2', async () => {
    let calls = 0;
    const events = await collect(
      chatStream([{ role: 'user', content: 'hi' }], {
        ...BASE,
        fetchImpl: async () => {
          calls += 1;
          if (calls === 1) return new Response('rate limited', { status: 429 });
          return sse([delta('好的'), 'data: [DONE]\n\n']);
        },
      }),
    );

    assert.equal(calls, 2);
    assert.deepEqual(textsOf(events), ['好的']);
    assert.equal(doneOf(events).attempts, 2);
  });

  it('4xx（非限流）不重試，直接拋 ChatError 且訊息不含 key', async () => {
    let calls = 0;
    await assert.rejects(
      collect(
        chatStream([{ role: 'user', content: 'hi' }], {
          ...BASE,
          fetchImpl: async () => {
            calls += 1;
            return new Response('{"error":"bad model"}', { status: 400 });
          },
        }),
      ),
      (error: unknown) => {
        assert.ok(error instanceof ChatError);
        assert.equal((error as ChatError).status, 400);
        assert.ok(!/sk-test-key/.test((error as Error).message));
        assert.match((error as Error).message, /HTTP 400/);
        return true;
      },
    );
    assert.equal(calls, 1);
  });

  it('重試到上限後拋錯（總請求數 = 1 + maxRetries）', async () => {
    let calls = 0;
    await assert.rejects(
      collect(
        chatStream([{ role: 'user', content: 'hi' }], {
          ...BASE,
          maxRetries: 2,
          fetchImpl: async () => {
            calls += 1;
            return new Response('boom', { status: 500 });
          },
        }),
      ),
    );
    assert.equal(calls, 3);
  });

  it('已經吐過 delta 之後失敗不重試（避免用戶看到重複內容）', async () => {
    let calls = 0;
    const encoder = new TextEncoder();
    // 用 pull 控制節奏：先交出一個 delta，下一次讀取才炸掉——模擬「吐了半句然後斷線」
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(encoder.encode(delta('前面已經吐出去了')));
          return;
        }
        controller.error(new Error('socket terminated'));
      },
    });

    await assert.rejects(
      collect(
        chatStream([{ role: 'user', content: 'hi' }], {
          ...BASE,
          fetchImpl: async () => {
            calls += 1;
            return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
          },
        }),
      ),
      /chat 調用失敗/,
    );
    assert.equal(calls, 1);
  });

  it('超時拋 ChatTimeoutError（server 會轉 504）', async () => {
    await assert.rejects(
      collect(
        chatStream([{ role: 'user', content: 'hi' }], {
          ...BASE,
          timeoutMs: 30,
          maxRetries: 0,
          fetchImpl: (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(new DOMException('This operation was aborted', 'AbortError'));
              });
            }),
        }),
      ),
      (error: unknown) => error instanceof ChatTimeoutError,
    );
  });

  it('網路層錯誤（TypeError）會重試', async () => {
    let calls = 0;
    await assert.rejects(
      collect(
        chatStream([{ role: 'user', content: 'hi' }], {
          ...BASE,
          maxRetries: 1,
          fetchImpl: async () => {
            calls += 1;
            throw new TypeError('fetch failed');
          },
        }),
      ),
    );
    assert.equal(calls, 2);
  });
});

describe('llm: chatOnce', () => {
  it('一次拿完文字與用量', async () => {
    const result = await chatOnce([{ role: 'user', content: 'hi' }], {
      ...BASE,
      fetchImpl: async () => sse([delta('完'), delta('成'), 'data: [DONE]\n\n']),
    });

    assert.equal(result.text, '完成');
    assert.equal(result.attempts, 1);
  });
});
