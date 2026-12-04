/**
 * server 的 API 契約測試（設計 §9.3：用 fastify.inject，不開埠）。
 *
 * 檢索用真的記憶體庫（順便驗證 FTS 真的通），生成一律注入假生成器 —— 不聯網。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ChatRunner } from '../../packages/core/src/answer.ts';
import { ChatError, ChatTimeoutError } from '../../packages/core/src/llm.ts';
import { openStore } from '../../packages/storage/src/index.ts';
import { buildNotice, buildServer } from '../../packages/server/src/app.ts';
import type { Store } from '../../packages/storage/src/types.ts';

const CHUNK_TEXT =
  '第1回 · 宴桃園豪傑三結義 · 第1段\n' +
  '宴桃園豪傑三結義　斬黃巾英雄首立功。玄德遂與關羽、張飛到桃園中，三人焚香再拜而說誓曰：' +
  '「念劉備、關羽、張飛，雖然異姓，既結為兄弟，則同心協力，救困扶危。」';

/**
 * 注意：FTS 走 trigram，查詢必須是原文真的出現的連續字串才會有命中
 * （原文寫「宴桃園豪傑三結義」，沒有「桃園結義」這種連號，那要靠向量路）。
 */
const HIT_QUESTION = '桃園豪傑';

/** 記憶體庫：一回一段一塊，FTS 已建好。 */
function seededStore(): Store {
  const store = openStore({ path: ':memory:' });
  store.upsertChapters([
    { no: 1, title: '宴桃園豪傑三結義　斬黃巾英雄首立功', titleS: '宴桃园豪杰三结义　斩黄巾英雄首立功' },
  ]);
  store.upsertPassages([
    {
      id: 'c001-p001',
      chapterNo: 1,
      seq: 1,
      text: '宴桃園豪傑三結義　斬黃巾英雄首立功。玄德遂與關羽、張飛到桃園中。',
      textS: '宴桃园豪杰三结义　斩黄巾英雄首立功。玄德遂与关羽、张飞到桃园中。',
      plain: '劉備與關羽、張飛在桃園結為兄弟。',
    },
  ]);
  store.upsertChunks([
    {
      id: 'c001-p001#0',
      passageId: 'c001-p001',
      ord: 0,
      text: CHUNK_TEXT,
      textS: '第1回 · 宴桃园豪杰三结义 · 第1段',
      chapterNo: 1,
      kind: 'passage',
      refId: null,
      meta: { persons: [], keywords: [] },
    },
  ]);
  store.rebuildFts();
  return store;
}

function fakeRunner(chunks: string[]): ChatRunner {
  return async function* runner() {
    for (const chunk of chunks) yield { type: 'delta' as const, text: chunk };
    yield {
      type: 'done' as const,
      text: chunks.join(''),
      usage: { promptTokens: 800, completionTokens: 30 },
      finishReason: 'stop',
      attempts: 1,
    };
  };
}

function failingRunner(error: Error): ChatRunner {
  // 這個假生成器的工作就是「一開口就失敗」，不會吐任何 delta
  // eslint-disable-next-line require-yield
  return async function* runner() {
    throw error;
  };
}

function parseSse(body: string): Record<string, unknown>[] {
  return body
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data:'))
    .map((block) => JSON.parse(block.slice('data:'.length).trim()) as Record<string, unknown>);
}

async function withServer(
  runner: (app: ReturnType<typeof buildServer>, store: Store) => Promise<void>,
  options: { chatRunner?: ChatRunner } = {},
): Promise<void> {
  const store = seededStore();
  const app = buildServer({
    store,
    // 測試不聯網：向量路直接關掉（檢索仍走真實 FTS）
    answer: { skipVector: true },
    ...(options.chatRunner === undefined ? {} : { chatRunner: options.chatRunner }),
  });
  try {
    await runner(app, store);
  } finally {
    await app.close();
    store.close();
  }
}

describe('server：/api/ask 契約', () => {
  it('空問題回 400 且錯誤格式統一', async () => {
    await withServer(async (app, store) => {
      const response = await app.inject({ method: 'POST', url: '/api/ask', payload: { question: '  ' } });
      assert.equal(response.statusCode, 400);
      assert.deepEqual(response.json(), { error: { code: 'bad_request', message: 'question 不能為空' } });
      assert.equal(store.metaCounts().asks, 0);
    });
  });

  it('沒有命中：不調模型，SSE 回 sources([]) → delta(拒答) → done(not_found)', async () => {
    await withServer(
      async (app, store) => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/ask',
          payload: { question: '曹操有幾個兒子？' },
        });

        assert.equal(response.statusCode, 200);
        assert.match(response.headers['content-type'] ?? '', /text\/event-stream/);
        const events = parseSse(response.body);
        assert.deepEqual(
          events.map((e) => e['type']),
          ['sources', 'delta', 'done'],
        );
        assert.deepEqual(events[0]?.['sources'], []);
        assert.match(String(events[1]?.['text']), /資料裡沒找到/);
        assert.equal(events[2]?.['mode'], 'not_found');
        assert.equal(store.metaCounts().asks, 1);
      },
      {
        // 這個假生成器一旦被呼叫就炸 —— 用來證明「沒有命中時不調模型」
        // eslint-disable-next-line require-yield
        chatRunner: async function* runner() {
          throw new Error('不該被調用');
        },
      },
    );
  });

  it('有命中：sources → delta* → done，且前端能拿到出處與耗時', async () => {
    await withServer(
      async (app) => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/ask',
          payload: {
            question: HIT_QUESTION,
            history: [
              { role: 'user', content: '上一題' },
              { role: 'bad', content: 'x' },
            ],
          },
        });

        assert.equal(response.statusCode, 200);
        const events = parseSse(response.body);
        assert.deepEqual(
          events.map((e) => e['type']),
          ['sources', 'delta', 'delta', 'done'],
        );
        const sources = events[0]?.['sources'] as { chapterNo: number; label: string }[];
        assert.equal(sources.length, 1);
        assert.equal(sources[0]?.chapterNo, 1);
        assert.equal(sources[0]?.label, '第1回 · 第1段');
        assert.equal(events[1]?.['text'], '三人在');
        assert.equal(events[2]?.['text'], '桃園結義（第1回）。');
        const done = events[3];
        assert.equal(done?.['mode'], 'answered');
        assert.equal(done?.['notice'], null);
        assert.equal(typeof done?.['latencyMs'], 'number');
        assert.deepEqual(done?.['citation'], { ok: true, badChapterRefs: [], badQuotes: [] });
      },
      { chatRunner: fakeRunner(['三人在', '桃園結義（第1回）。']) },
    );
  });

  it('引用檢查不通過：done.mode=unsure 並帶 notice（HTTP 仍是 200）', async () => {
    await withServer(
      async (app) => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/ask',
          payload: { question: HIT_QUESTION },
        });

        const events = parseSse(response.body);
        const done = events.at(-1);
        assert.equal(done?.['mode'], 'unsure');
        assert.match(String(done?.['notice']), /出處核對/);
        assert.deepEqual((done?.['citation'] as { badChapterRefs: number[] }).badChapterRefs, [99]);
      },
      { chatRunner: fakeRunner(['諸葛亮借箭（第99回）。']) },
    );
  });

  it('模型超時且還沒吐字：回 504（設計 §7.5 約定）', async () => {
    await withServer(
      async (app, store) => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/ask',
          payload: { question: HIT_QUESTION },
        });

        assert.equal(response.statusCode, 504);
        assert.deepEqual(response.json(), {
          error: { code: 'chat_timeout', message: '模型回應超時，請重試' },
        });
        assert.equal(store.metaCounts().asks, 1); // 逾時也記一筆，M5 要算
      },
      { chatRunner: failingRunner(new ChatTimeoutError()) },
    );
  });

  it('模型回空字串：不假裝 answered，回 502 且 code=empty_answer', async () => {
    await withServer(
      async (app, store) => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/ask',
          payload: { question: HIT_QUESTION },
        });

        assert.equal(response.statusCode, 502);
        const body = response.json<{ error: { code: string; message: string } }>();
        assert.equal(body.error.code, 'empty_answer');
        assert.match(body.error.message, /沒有產出內容/);
        assert.equal(store.metaCounts().asks, 1);
      },
      {
        chatRunner: async function* runner() {
          yield {
            type: 'done' as const,
            text: '',
            usage: { completionTokens: 2000 },
            finishReason: 'length',
            attempts: 1,
          };
        },
      },
    );
  });

  it('模型其他錯誤：回 502', async () => {
    await withServer(
      async (app) => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/ask',
          payload: { question: HIT_QUESTION },
        });
        assert.equal(response.statusCode, 502);
        assert.equal(response.json<{ error: { code: string } }>().error.code, 'chat_failed');
      },
      { chatRunner: failingRunner(new ChatError('chat 調用失敗：HTTP 500')) },
    );
  });

  it('上游原始報錯不外洩：只回我們自己的說法', async () => {
    // 2026-12-01：上游 401 的原文（含 request id）曾整串原樣送到使用者眼前，
    // 而且同一段文字還被前端渲染兩遍（見 AssistantMessage.vue 的修正）。
    const upstream =
      'chat 調用失敗：HTTP 401 {"error":{"code":"","message":"Invalid token (request id: 202612011108444502716148268d9d6b4ASvcft)","type":"new_api_error"}}';
    await withServer(
      async (app) => {
        const response = await app.inject({
          method: 'POST',
          url: '/api/ask',
          payload: { question: HIT_QUESTION },
        });

        assert.equal(response.statusCode, 502);
        const message = response.json<{ error: { code: string; message: string } }>().error.message;
        assert.doesNotMatch(message, /Invalid token|request id|20261201110844|new_api_error/);
        assert.match(message, /模型服務/);
      },
      { chatRunner: failingRunner(new ChatError(upstream, 401)) },
    );
  });

  it('問題過長回 400', async () => {
    await withServer(async (app) => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: { question: '桃'.repeat(501) },
      });
      assert.equal(response.statusCode, 400);
    });
  });

  it('未知路徑回 404，格式一致', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/nope' });
      assert.equal(response.statusCode, 404);
      assert.equal(response.json<{ error: { code: string } }>().error.code, 'not_found');
    });
  });
});

describe('server：/api/feedback（使用者主動回報）', () => {
  it('寫進 feedback 表並回 id', async () => {
    await withServer(async (app, store) => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        headers: { 'user-agent': 'node-test' },
        payload: {
          kind: 'error',
          code: 'chat_failed',
          message: '模型服務暫時無法使用，請稍後再試',
          question: '空城計是怎麼回事？',
          page: '/ask',
        },
      });

      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), { ok: true, id: 1 });

      const rows = store.listFeedback();
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.kind, 'error');
      assert.equal(rows[0]?.code, 'chat_failed');
      assert.equal(rows[0]?.question, '空城計是怎麼回事？');
      assert.equal(rows[0]?.page, '/ask');
      assert.equal(rows[0]?.userAgent, 'node-test');
    });
  });

  it('錯誤回報沒有內容時回 400', async () => {
    await withServer(async (app, store) => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: { kind: 'error' },
      });

      assert.equal(response.statusCode, 400);
      assert.equal(response.json<{ error: { code: string } }>().error.code, 'bad_request');
      assert.equal(store.listFeedback().length, 0);
    });
  });

  it('過長內容截斷後仍寫入（避免有人塞整本書）', async () => {
    await withServer(async (app, store) => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: { kind: 'other', message: 'x'.repeat(900) },
      });

      assert.equal(response.statusCode, 200);
      assert.equal(store.listFeedback()[0]?.message?.length, 500);
    });
  });
});

describe('server：/api/meta', () => {
  it('回報收錄範圍與校對比例，未上線的部分寫進 notice', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/meta' });
      assert.equal(response.statusCode, 200);
      const meta = response.json<Record<string, unknown>>();

      assert.equal(meta['chapters'], 1);
      assert.equal(meta['passages'], 1);
      assert.equal(meta['chunks'], 1);
      assert.equal(meta['persons'], 0);
      assert.equal(meta['allusions'], 0);
      assert.equal(meta['plainFilled'], 1);
      assert.equal(meta['plainReviewed'], 0);
      assert.equal(meta['reviewedRatio'], 0);
      assert.match(String(meta['notice']), /維基文庫/);
      assert.match(String(meta['notice']), /人物檔案/);
    });
  });

  it('notice 在索引齊全時不提「尚未上線」', () => {
    const notice = buildNotice({
      chapters: 120,
      passages: 2814,
      chunks: 2869,
      persons: 30,
      allusions: 30,
      quotes: 20,
      timeline: 40,
      notes: 100,
      plainFilled: 2814,
      plainReviewed: 0,
      notesReviewed: 0,
      asks: 0,
    });
    assert.ok(!notice.includes('尚未上線'));
    assert.match(notice, /由 AI 整理生成/);
  });
});

describe('server：/api/health', () => {
  it('DB 正常時回 200/503 取決於模型配置，欄位齊全', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      const body = response.json<{ ok: boolean; db: string; embed: string; chat: string; chunks: number }>();

      assert.equal(body.db, 'ok');
      assert.equal(body.chunks, 1);
      assert.ok(['vec', 'fts-only'].includes(body.embed));
      assert.ok(['configured', 'missing'].includes(body.chat));
      assert.equal(body.ok, body.chat !== 'missing');
      assert.equal(response.statusCode, body.ok ? 200 : 503);
    });
  });

  it('DB 壞掉時 ok=false 且回 503', async () => {
    const store = seededStore();
    const broken = new Proxy(store, {
      get(target, prop, receiver) {
        if (prop === 'stats') throw new Error('database disk image is malformed');
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as Store;
    const app = buildServer({ store: broken, answer: { skipVector: true } });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' });
      assert.equal(response.statusCode, 503);
      const body = response.json<{ ok: boolean; db: string; dbError?: string }>();
      assert.equal(body.ok, false);
      assert.equal(body.db, 'error');
      assert.match(String(body.dbError), /malformed/);
    } finally {
      await app.close();
      store.close();
    }
  });
});
