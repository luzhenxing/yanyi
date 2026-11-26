import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openStore } from '@yanyi/storage';
import type { IndexData, Store } from '@yanyi/storage';
import { buildServer } from '../../packages/server/src/app.ts';

/**
 * M4 索引接口（设计 §7.5：/api/persons、/api/persons/:id、/api/allusions、/api/allusions/:id、
 * /api/quotes、/api/timeline）。
 *
 * 这里只测「接口形状与错误码」，字段本身由 storage 的索引层测试覆盖。
 * 一律用 skipVector 且不打模型：这些接口是纯读库。
 */

function seededStore(): Store {
  const store = openStore({ path: ':memory:' });
  store.migrate();
  store.upsertChapters([{ no: 1, title: '第一回　宴桃園豪傑三結義　斬黃巾英雄首立功', titleS: '' }]);
  store.upsertPassages([
    {
      id: 'c001-p001',
      chapterNo: 1,
      seq: 1,
      text: '宴桃園豪傑三結義，斬黃巾英雄首立功。',
      textS: '',
      plain: null,
      plainReviewed: 0,
      source: 'public-domain',
    },
  ]);
  const data: IndexData = {
    persons: [
      {
        id: 'p-guanyu',
        name: '關羽',
        nameS: '关羽',
        zi: '雲長',
        alias: '雲長、關公',
        camp: '蜀漢',
        firstChapter: 1,
        lastChapter: 77,
        summary: '關羽，字雲長，河東解良人。',
        deeds: ['桃園結義', '過五關斬六將'],
        reviewed: 0,
      },
      {
        id: 'p-zhangfei',
        name: '張飛',
        nameS: '张飞',
        zi: '翼德',
        alias: null,
        camp: '蜀漢',
        firstChapter: 1,
        lastChapter: 81,
        summary: '張飛，字翼德，涿郡人。',
        deeds: ['桃園結義'],
        reviewed: 0,
      },
    ],
    relations: [{ personId: 'p-guanyu', name: '劉備', personRef: 'p-liubei', type: '義兄' }],
    personPassages: [{ personId: 'p-guanyu', passageId: 'c001-p001' }],
    allusions: [
      {
        id: 'a-taoyuan',
        name: '桃園結義',
        nameS: '桃园结义',
        chapterFrom: 1,
        chapterTo: 1,
        passageId: 'c001-p001',
        text: '宴桃園豪傑三結義',
        meaning: '劉關張結為兄弟。',
        reviewed: 0,
      },
    ],
    quotes: [
      {
        text: '話說天下大勢，分久必合，合久必分。',
        fromLabel: '第1回',
        passageId: 'c001-p001',
        meaning: null,
        reviewed: 0,
      },
    ],
    timeline: [{ year: '184', event: '黃巾起義', chapterNo: 1 }],
  };
  store.replaceIndexData(data);
  return store;
}

test('GET /api/persons 回傳人物清單與數量', async () => {
  const store = seededStore();
  const app = buildServer({ store, logger: false });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/persons' });
    assert.equal(res.statusCode, 200);
    const body = res.json() as { count: number; persons: { id: string; name: string; zi: string | null }[] };
    assert.equal(body.count, 2);
    assert.deepEqual(
      body.persons.map((p) => p.id),
      ['p-guanyu', 'p-zhangfei'],
    );
    assert.equal(body.persons[0]?.zi, '雲長');
  } finally {
    await app.close();
    store.close();
  }
});

test('GET /api/persons/:id 回傳人物、關係與出場段落；不存在回 404', async () => {
  const store = seededStore();
  const app = buildServer({ store, logger: false });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/persons/p-guanyu' });
    assert.equal(res.statusCode, 200);
    const body = res.json() as {
      person: { name: string; deeds: string[] };
      relations: { name: string; type: string }[];
      passages: { passageId: string; chapterNo: number; seq: number; excerpt: string }[];
    };
    assert.equal(body.person.name, '關羽');
    assert.deepEqual(body.person.deeds, ['桃園結義', '過五關斬六將']);
    assert.equal(body.relations[0]?.name, '劉備');
    assert.equal(body.passages[0]?.passageId, 'c001-p001');
    assert.equal(body.passages[0]?.seq, 1);

    const missing = await app.inject({ method: 'GET', url: '/api/persons/p-nobody' });
    assert.equal(missing.statusCode, 404);
    assert.equal((missing.json() as { error: { code: string } }).error.code, 'not_found');
  } finally {
    await app.close();
    store.close();
  }
});

test('GET /api/allusions 與 /api/allusions/:id', async () => {
  const store = seededStore();
  const app = buildServer({ store, logger: false });
  try {
    const list = await app.inject({ method: 'GET', url: '/api/allusions' });
    assert.equal(list.statusCode, 200);
    const listed = list.json() as { count: number; allusions: { id: string; nameS: string }[] };
    assert.equal(listed.count, 1);
    assert.equal(listed.allusions[0]?.nameS, '桃园结义');

    const one = await app.inject({ method: 'GET', url: '/api/allusions/a-taoyuan' });
    assert.equal(one.statusCode, 200);
    assert.equal((one.json() as { allusion: { name: string } }).allusion.name, '桃園結義');

    const missing = await app.inject({ method: 'GET', url: '/api/allusions/a-nope' });
    assert.equal(missing.statusCode, 404);
  } finally {
    await app.close();
    store.close();
  }
});

test('GET /api/quotes 與 /api/timeline', async () => {
  const store = seededStore();
  const app = buildServer({ store, logger: false });
  try {
    const quotes = await app.inject({ method: 'GET', url: '/api/quotes' });
    assert.equal(quotes.statusCode, 200);
    const q = quotes.json() as { count: number; quotes: { fromLabel: string; passageId: string | null }[] };
    assert.equal(q.count, 1);
    assert.equal(q.quotes[0]?.fromLabel, '第1回');

    const timeline = await app.inject({ method: 'GET', url: '/api/timeline' });
    assert.equal(timeline.statusCode, 200);
    const t = timeline.json() as { count: number; timeline: { year: string; chapterNo: number | null }[] };
    assert.equal(t.count, 1);
    assert.equal(t.timeline[0]?.year, '184');
  } finally {
    await app.close();
    store.close();
  }
});
