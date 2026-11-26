/**
 * M3 閱讀相關 API 的契約測試（設計 §7.5 的 /api/chapters、/api/chapters/:no、
 * /api/passages/:id、/api/search）——同樣用 fastify.inject，不開埠、不聯網。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildServer } from '../../packages/server/src/app.ts';
import { openStore } from '../../packages/storage/src/index.ts';
import type { Store } from '../../packages/storage/src/types.ts';

/** 兩回、三段、一個夾注、三個檢索塊（passage ×2 + person ×1）。 */
function seededStore(): Store {
  const store = openStore({ path: ':memory:' });
  store.upsertChapters([
    { no: 1, title: '宴桃園豪傑三結義　斬黃巾英雄首立功', titleS: '宴桃园豪杰三结义　斩黄巾英雄首立功' },
    { no: 2, title: '張翼德怒鞭督郵　何國舅謀誅宦豎', titleS: '张翼德怒鞭督邮　何国舅谋诛宦竖' },
  ]);
  store.upsertPassages([
    {
      id: 'c001-p001',
      chapterNo: 1,
      seq: 1,
      text: '宴桃園豪傑三結義　斬黃巾英雄首立功。玄德遂與關羽、張飛到桃園中。',
      textS: '宴桃园豪杰三结义　斩黄巾英雄首立功。玄德遂与关羽、张飞到桃园中。',
      plain: '劉備與關羽、張飛在桃園結為兄弟。',
      plainReviewed: 0,
    },
    {
      id: 'c001-p002',
      chapterNo: 1,
      seq: 2,
      text: '次日，於桃園中，三人焚香再拜而說誓曰。',
      textS: '次日，于桃园中，三人焚香再拜而说誓曰。',
      plain: null,
    },
    {
      id: 'c002-p001',
      chapterNo: 2,
      seq: 1,
      text: '且說董卓字仲穎，隴西臨洮人也，官拜河東太守。',
      textS: '且说董卓字仲颖，陇西临洮人也，官拜河东太守。',
      plain: '董卓字仲穎，是隴西臨洮人。',
      plainReviewed: 1,
    },
  ]);
  store.replaceNotes('c001-p001', [{ word: '髯', pinyin: 'rán', meaning: '鬍鬚' }]);
  store.upsertChunks([
    {
      id: 'c001-p001#0',
      passageId: 'c001-p001',
      ord: 0,
      text: '第1回 · 宴桃園豪傑三結義 · 第1段\n宴桃園豪傑三結義　斬黃巾英雄首立功。',
      textS: '第1回 · 宴桃园豪杰三结义 · 第1段\n宴桃园豪杰三结义　斩黄巾英雄首立功。',
      chapterNo: 1,
      kind: 'passage',
      refId: null,
      meta: { persons: [], keywords: [] },
    },
    {
      id: 'c002-p001#0',
      passageId: 'c002-p001',
      ord: 0,
      text: '第2回 · 張翼德怒鞭督郵 · 第1段\n且說董卓字仲穎，隴西臨洮人也。',
      textS: '第2回 · 张翼德怒鞭督邮 · 第1段\n且说董卓字仲颖，陇西临洮人也。',
      chapterNo: 2,
      kind: 'passage',
      refId: null,
      meta: { persons: [], keywords: [] },
    },
    {
      id: 'p-guanyu#0',
      passageId: 'c001-p001',
      ord: 0,
      text: '人物：關羽（字雲長）\n義薄雲天，重義輕利。',
      textS: '人物：关羽（字云长）\n义薄云天，重义轻利。',
      chapterNo: 1,
      kind: 'person',
      refId: 'p-guanyu',
      meta: { persons: ['關羽'], keywords: [] },
    },
  ]);
  store.rebuildFts();
  return store;
}

async function withServer(runner: (app: ReturnType<typeof buildServer>) => Promise<void>): Promise<void> {
  const store = seededStore();
  const app = buildServer({ store, answer: { skipVector: true } });
  try {
    await runner(app);
  } finally {
    await app.close();
    store.close();
  }
}

describe('server：目錄與段落讀取', () => {
  it('/api/chapters 回回目清單與每回規模', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/chapters' });
      assert.equal(response.statusCode, 200);
      const body = response.json<{
        chapters: { no: number; title: string; titleS: string; passages: number; chunks: number }[];
      }>();

      assert.equal(body.chapters.length, 2);
      assert.deepEqual(
        body.chapters.map((chapter) => chapter.no),
        [1, 2],
      );
      assert.equal(body.chapters[0]?.passages, 2);
      assert.equal(body.chapters[0]?.chunks, 2);
      assert.equal(body.chapters[1]?.chunks, 1);
      assert.match(body.chapters[1]?.title ?? '', /張翼德/);
      assert.match(body.chapters[1]?.titleS ?? '', /张翼德/);
    });
  });

  it('/api/chapters/:no 回段落（依段序）與夾注', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/chapters/1' });
      assert.equal(response.statusCode, 200);
      const body = response.json<{
        chapter: { no: number; title: string };
        passages: {
          id: string;
          seq: number;
          text: string;
          plain: string | null;
          plainReviewed: number;
          notes: { word: string; pinyin: string | null; meaning: string }[];
        }[];
      }>();

      assert.equal(body.chapter.no, 1);
      assert.deepEqual(
        body.passages.map((passage) => passage.id),
        ['c001-p001', 'c001-p002'],
      );
      const first = body.passages[0];
      assert.equal(first?.plainReviewed, 0);
      assert.match(first?.plain ?? '', /桃園結為兄弟/);
      assert.deepEqual(first?.notes, [{ word: '髯', pinyin: 'rán', meaning: '鬍鬚', reviewed: 0 }]);
      assert.equal(body.passages[1]?.plain, null);
      assert.deepEqual(body.passages[1]?.notes, []);
    });
  });

  it('/api/chapters/:no 不合法或不存在時給出明確錯誤', async () => {
    await withServer(async (app) => {
      const bad = await app.inject({ method: 'GET', url: '/api/chapters/abc' });
      assert.equal(bad.statusCode, 400);
      assert.equal(bad.json<{ error: { code: string } }>().error.code, 'bad_request');

      const missing = await app.inject({ method: 'GET', url: '/api/chapters/99' });
      assert.equal(missing.statusCode, 404);
      assert.equal(missing.json<{ error: { code: string } }>().error.code, 'not_found');
    });
  });

  it('/api/passages/:id 回段落、所屬回、前後段與夾注', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/passages/c001-p002' });
      assert.equal(response.statusCode, 200);
      const body = response.json<{
        passage: { id: string; chapterNo: number; seq: number };
        chapter: { no: number; title: string } | null;
        notes: unknown[];
        previous: { id: string; seq: number } | null;
        next: { id: string; seq: number } | null;
      }>();

      assert.equal(body.passage.chapterNo, 1);
      assert.equal(body.passage.seq, 2);
      assert.equal(body.chapter?.no, 1);
      assert.deepEqual(body.previous, { id: 'c001-p001', seq: 1 });
      assert.equal(body.next, null);
      assert.deepEqual(body.notes, []);
    });
  });

  it('/api/passages/:id 不存在時 404', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/passages/nope' });
      assert.equal(response.statusCode, 404);
      assert.match(response.json<{ error: { message: string } }>().error.message, /nope/);
    });
  });
});

describe('server：/api/search（原文內搜尋）', () => {
  it('關鍵字命中時回出處標籤、段號與片段', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/search?q=桃園豪傑' });
      assert.equal(response.statusCode, 200);
      const body = response.json<{
        query: string;
        count: number;
        results: {
          passageId: string;
          seq: number;
          chapterNo: number;
          kind: string;
          label: string;
          excerpt: string;
        }[];
      }>();

      assert.equal(body.query, '桃園豪傑');
      assert.ok(body.count >= 1);
      const first = body.results[0];
      assert.equal(first?.passageId, 'c001-p001');
      assert.equal(first?.seq, 1);
      assert.equal(first?.chapterNo, 1);
      assert.equal(first?.label, '第1回 · 第1段');
      assert.ok((first?.excerpt ?? '').length > 0);
      // 片段不該帶檢索塊自己的標題行
      assert.ok(!(first?.excerpt ?? '').startsWith('第1回 ·'));
    });
  });

  it('scope=person 只回人物檔的塊', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/search?q=義薄雲天&scope=person' });
      const body = response.json<{ scope?: string; results: { kind: string; label: string }[] }>();

      assert.equal(body.scope, 'person');
      assert.ok(body.results.length >= 1);
      assert.ok(body.results.every((result) => result.kind === 'person'));
      assert.match(body.results[0]?.label ?? '', /人物/);
    });
  });

  it('chapter 參數把搜尋限制在該回', async () => {
    await withServer(async (app) => {
      const scoped = await app.inject({ method: 'GET', url: '/api/search?q=董卓字仲穎&chapter=2' });
      const body = scoped.json<{ results: { chapterNo: number }[] }>();
      assert.ok(body.results.length >= 1);
      assert.ok(body.results.every((result) => result.chapterNo === 2));

      const empty = await app.inject({ method: 'GET', url: '/api/search?q=董卓字仲穎&chapter=1' });
      assert.equal(empty.json<{ count: number }>().count, 0);
    });
  });

  it('limit 生效；空查詢與過長查詢回 400', async () => {
    await withServer(async (app) => {
      const limited = await app.inject({ method: 'GET', url: '/api/search?q=桃園豪傑&limit=1' });
      assert.equal(limited.json<{ count: number }>().count, 1);

      const empty = await app.inject({ method: 'GET', url: '/api/search?q=%20%20' });
      assert.equal(empty.statusCode, 400);

      const tooLong = await app.inject({ method: 'GET', url: `/api/search?q=${'桃'.repeat(121)}` });
      assert.equal(tooLong.statusCode, 400);
    });
  });

  it('2 字查詢走 LIKE 兜底照樣有結果', async () => {
    await withServer(async (app) => {
      const response = await app.inject({ method: 'GET', url: '/api/search?q=董卓' });
      const body = response.json<{ count: number; results: { chapterNo: number }[] }>();
      assert.ok(body.count >= 1);
      assert.equal(body.results[0]?.chapterNo, 2);
    });
  });
});
