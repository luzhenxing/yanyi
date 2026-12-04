/**
 * core/answer.ts 的單測（設計 §7.4 拒答與引用檢查）。
 * 檢索用假 store、生成用注入的假生成器，完全不聯網。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  AnswerError,
  DEFAULT_COVERAGE,
  MIN_QUOTE_HAN,
  UNSURE_NOTICE,
  answerOnce,
  answerStream,
  buildNotFoundAnswer,
  checkCitations,
  chunkBody,
  extractChapterRefs,
  extractQuotes,
  looksLikeDecline,
  passageSeq,
  quoteCoverage,
  toAnswerSource,
  toAnswerSources,
  trigrams,
} from '../../packages/core/src/answer.ts';
import type { AnswerEvent, AnswerStore, ChatRunner, CitationCheck } from '../../packages/core/src/answer.ts';
import { ChatError, ChatTimeoutError } from '../../packages/core/src/llm.ts';
import { NO_DATA_PHRASE } from '../../packages/core/src/prompt.ts';
import type { ChunkBrief, FtsHit, KnnHit, SearchHit } from '../../packages/core/src/search.ts';

const CHUNK_1 =
  '第1回 · 宴桃園豪傑三結義 · 第1段\n' +
  '宴桃園豪傑三結義　斬黃巾英雄首立功。話說天下大勢，分久必合，合久必分。' +
  '玄德遂與關羽、張飛到桃園中，備下烏牛白馬祭禮等項，三人焚香再拜而說誓曰：' +
  '「念劉備、關羽、張飛，雖然異姓，既結為兄弟，則同心協力，救困扶危。」';

/** 假 store：只實作 answer.ts 需要的檢索能力。 */
class FakeStore implements AnswerStore {
  readonly vecEnabled = false;
  readonly logged: Record<string, unknown>[] = [];
  hits: SearchHit[] = [];
  logThrows = false;
  minScore: string | null = null;

  setHits(hits: SearchHit[]): void {
    this.hits = hits;
  }
  searchFts(_query: string): FtsHit[] {
    return this.hits.map((hit, index) => ({ chunkId: hit.chunkId, score: 1, rank: index }));
  }
  knn(_vec: Float32Array): KnnHit[] {
    return [];
  }
  getChunks(ids: string[]): ChunkBrief[] {
    return this.hits
      .filter((hit) => ids.includes(hit.chunkId))
      .map((hit) => ({
        id: hit.chunkId,
        passageId: hit.passageId,
        chapterNo: hit.chapterNo,
        kind: hit.kind,
        text: hit.text,
      }));
  }
  getSetting(key: string): string | null {
    return key === 'min_score' ? this.minScore : null;
  }
  logAsk(row: Record<string, unknown>): void {
    if (this.logThrows) throw new Error('disk full');
    this.logged.push(row);
  }
}

function hit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    chunkId: 'c001-p001#0',
    passageId: 'c001-p001',
    chapterNo: 1,
    kind: 'passage',
    text: CHUNK_1,
    score: 1 / 60,
    bm25Rank: 0,
    vecRank: null,
    ...overrides,
  };
}

/** 假生成器：逐塊吐 delta，最後 done。 */
function fakeRunner(chunks: string[]): ChatRunner {
  return async function* runner() {
    const text = chunks.join('');
    for (const chunk of chunks) yield { type: 'delta' as const, text: chunk };
    yield {
      type: 'done' as const,
      text,
      usage: { promptTokens: 900, completionTokens: 40 },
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

async function collect(events: AsyncGenerator<AnswerEvent>): Promise<AnswerEvent[]> {
  const out: AnswerEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

function doneOf(events: AnswerEvent[]): Extract<AnswerEvent, { type: 'done' }> {
  const last = events.at(-1);
  if (last === undefined || last.type !== 'done') throw new Error('沒有 done 事件');
  return last;
}

const GOOD_ANSWER =
  '劉備、關羽、張飛在桃園結義（第1回）。誓詞說「念劉備、關羽、張飛，雖然異姓，既結為兄弟」。';

describe('answer：拒答文案與出處', () => {
  it('收錄範圍計數為 0 時不吹牛（M2 沒有人物與典故）', () => {
    const text = buildNotFoundAnswer(DEFAULT_COVERAGE);
    assert.equal(text, '資料裡沒找到。目前收錄：《三國演義》全 120 回原文與白話。');
    assert.ok(!text.includes('人物'));
  });

  it('計數齊全時與設計 §7.4 的文案一致', () => {
    assert.equal(
      buildNotFoundAnswer({ chapters: 120, persons: 30, allusions: 30 }),
      '資料裡沒找到。目前收錄：《三國演義》全 120 回原文與白話、30 位人物、30 則典故。',
    );
  });

  it('passageSeq 解析段號，chunkBody 去掉回目標題行', () => {
    assert.equal(passageSeq('c001-p003'), 3);
    assert.equal(passageSeq('c120-p118'), 118);
    assert.equal(passageSeq('weird'), 0);
    assert.ok(!chunkBody(CHUNK_1).startsWith('第1回'));
    assert.ok(chunkBody(CHUNK_1).startsWith('宴桃園豪傑三結義'));
  });

  it('toAnswerSource 給出「回號 + 段號 + 標題」', () => {
    const passage = toAnswerSource(hit());
    assert.equal(passage.label, '第1回 · 第1段');
    assert.equal(passage.kind, 'passage');
    assert.ok(passage.excerpt.length <= 120);
    assert.ok(!passage.excerpt.includes('第1回 ·'));

    const person = toAnswerSource(
      hit({
        chunkId: 'p-guanyu#0',
        passageId: 'p-guanyu',
        kind: 'person',
        text: '人物：關羽（字雲長）\n義薄雲天',
      }),
    );
    assert.equal(person.label, '人物：關羽（字雲長）');
  });

  it('toAnswerSources 去重並保留最高分，按分數降序', () => {
    const sources = toAnswerSources([
      hit({ chunkId: 'c001-p001#0', score: 0.02 }),
      hit({ chunkId: 'c001-p001#1', score: 0.03 }),
      hit({ chunkId: 'c002-p001#0', passageId: 'c002-p001', chapterNo: 2, score: 0.025 }),
    ]);

    assert.equal(sources.length, 2);
    assert.equal(sources[0]?.chunkId, 'c001-p001#1');
    assert.equal(sources[1]?.chapterNo, 2);
  });
});

describe('answer：引文核對', () => {
  it('trigrams 去掉空白與標點', () => {
    assert.equal(trigrams('張飛，字翼德。').size, trigrams('張飛字翼德').size);
  });

  it('quoteCoverage：逐字引用為 1，改寫會掉下來', () => {
    const quote = '念劉備、關羽、張飛，雖然異姓';
    assert.equal(quoteCoverage(quote, CHUNK_1), 1);
    assert.ok(quoteCoverage('據說曹操曾經在赤壁大敗而歸', CHUNK_1) < 0.9);
  });

  it('quoteCoverage：引文含標點差異也算命中（比對前先歸一）', () => {
    assert.equal(quoteCoverage('三人焚香再拜而說誓曰', CHUNK_1), 1);
  });

  it('extractChapterRefs 支援全角數字、去重排序', () => {
    assert.deepEqual(extractChapterRefs('見第１回與第37回，另見第37回。'), [1, 37]);
    assert.deepEqual(extractChapterRefs('沒有提到回號'), []);
  });

  it(`extractQuotes 只收漢字數 ≥ ${MIN_QUOTE_HAN} 的引文`, () => {
    const quotes = extractQuotes('他說「關羽」二字，又說「念劉備、關羽、張飛，雖然異姓」。');
    assert.equal(quotes.length, 1);
    assert.ok(quotes[0]?.startsWith('念劉備'));
  });

  it('extractQuotes 忽略模型寫成引號的追問（真機實測會這樣寫）', () => {
    const quotes = extractQuotes(
      '資料裡沒找到。可以改問「曹操在左慈面前如何反應」「第70回黃忠如何斬將」；另外「念劉備、關羽、張飛」是原文。',
    );
    assert.deepEqual(quotes, ['念劉備、關羽、張飛']);
  });

  it('checkCitations：回號與引文都在命中塊裡就通過', () => {
    const check = checkCitations(GOOD_ANSWER, [{ chapterNo: 1, text: CHUNK_1 }]);
    assert.equal(check.ok, true);
    assert.deepEqual(check.chapterRefs, [1]);
    assert.deepEqual(check.badChapterRefs, []);
    assert.deepEqual(check.badQuotes, []);
    assert.equal(check.quotes.length, 1);
  });

  it('checkCitations：回號不在 sources 裡就不通過', () => {
    const check = checkCitations('諸葛亮借箭（第99回）。', [{ chapterNo: 1, text: CHUNK_1 }]);
    assert.equal(check.ok, false);
    assert.deepEqual(check.badChapterRefs, [99]);
  });

  it('checkCitations：編造的引文不通過', () => {
    const check = checkCitations('原文說「曹操在赤壁之戰率八十萬大軍南下」。', [
      { chapterNo: 1, text: CHUNK_1 },
    ]);
    assert.equal(check.ok, false);
    assert.equal(check.badQuotes.length, 1);
  });
});

describe('answer：answerStream', () => {
  it('沒有命中時不調模型，直接拒答並記 ask_log', async () => {
    const store = new FakeStore();
    let called = 0;
    const runner: ChatRunner = async function* runner() {
      called += 1;
      yield { type: 'done' as const, text: '', usage: {}, finishReason: 'stop', attempts: 1 };
    };

    const events = await collect(answerStream(store, '曹操有幾個兒子', { chatRunner: runner }));
    const done = doneOf(events);

    assert.equal(called, 0);
    assert.equal(done.mode, 'not_found');
    assert.equal(done.answer, buildNotFoundAnswer(DEFAULT_COVERAGE));
    assert.deepEqual(done.sources, []);
    assert.equal(events[0]?.type, 'sources');
    assert.equal(store.logged.length, 1);
    assert.equal(store.logged[0]?.['mode'], 'not_found');
  });

  it('有命中時先吐 sources，再吐 delta，最後 done', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);

    const events = await collect(
      answerStream(store, '桃園結義', { chatRunner: fakeRunner(['劉備', '與關羽張飛', '結義。']) }),
    );

    assert.deepEqual(
      events.map((e) => e.type),
      ['sources', 'delta', 'delta', 'delta', 'done'],
    );
    const sources = events[0];
    assert.equal(sources?.type === 'sources' ? sources.sources.length : 0, 1);
    const done = doneOf(events);
    assert.equal(done.mode, 'answered');
    assert.equal(done.answer, '劉備與關羽張飛結義。');
    assert.equal(done.notice, null);
    assert.equal(done.diagnostics.usage.completionTokens, 40);
    assert.equal(done.diagnostics.hitCount, 1);
    assert.equal(done.diagnostics.prompt.sourcesIncluded, 1);
    assert.equal(store.logged[0]?.['mode'], 'answered');
  });

  it('說了「資料裡沒找到」但有引用原文 → 仍算 answered（實測空城計就是這種）', async () => {
    const store = new FakeStore();
    store.setHits([
      hit({
        chunkId: 'c095-p012#0',
        passageId: 'c095-p012',
        chapterNo: 95,
        text: '第95回 · 武侯彈琴退仲達 · 第12段\n孔明乃披鶴氅，戴綸巾，引二小童攜琴一張，於城上敵樓前，憑欄而坐，焚香操琴。',
      }),
    ]);

    const answer =
      '「空城計」這個詞資料裡沒找到，但第95回寫的是：孔明「乃披鶴氅，戴綸巾，引二小童攜琴一張，於城上敵樓前，憑欄而坐，焚香操琴」（第95回）。';
    const done = doneOf(
      await collect(answerStream(store, '空城計是怎麼回事？', { chatRunner: fakeRunner([answer]) })),
    );

    assert.equal(done.mode, 'answered');
    assert.equal(done.notice, null);
    assert.equal(store.logged[0]?.['mode'], 'answered');
  });

  it('模型自己說「資料裡沒找到」時記成 not_found（庫外問題的量測依據）', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);

    const events = await collect(
      answerStream(store, '紅燒肉怎麼做？', {
        chatRunner: fakeRunner(['紅燒肉的做法，資料裡沒找到。可以改問桃園結義。']),
      }),
    );

    const done = doneOf(events);
    assert.equal(done.mode, 'not_found');
    assert.equal(done.notice, null);
    assert.equal(done.answer, '紅燒肉的做法，資料裡沒找到。可以改問桃園結義。');
    assert.equal(store.logged[0]?.['mode'], 'not_found');
  });

  it('完整回答的中段順口寫到「資料裡沒找到」→ 仍算 answered（實測關羽那題就是這樣）', async () => {
    const store = new FakeStore();
    store.setHits([
      hit({
        chunkId: 'c026-p012#0',
        passageId: 'c026-p012',
        chapterNo: 26,
        text: '第26回 · 袁本初敗兵折將 · 第12段\n關公曰：「吾極知曹公待我厚。」',
      }),
      hit({
        chunkId: 'c050-p004#0',
        passageId: 'c050-p004',
        chapterNo: 50,
        text: '第50回 · 諸葛亮智算華容 · 第4段\n關公想起當日曹操許多恩義，不覺動了不忍之心。',
      }),
    ]);

    // 這段是實測（瀏覽器上問「關羽的性格是怎樣的？」）拿到的回答形狀：
    // 有回號、有內容，只是在後半段順口提到「資料裡沒找到…」
    const answer =
      '關羽重義輕利，掛念劉備，表明寧死不肯久留曹操處（第26回）。他義重如山，念曹操舊恩，在華容道放走曹操（第50回）。他晚年剛愎自負的一面，資料裡沒找到更多具體段落（可補問他失荊州那一段）。';
    const done = doneOf(
      await collect(answerStream(store, '關羽的性格是怎樣的？', { chatRunner: fakeRunner([answer]) })),
    );

    assert.equal(done.mode, 'answered');
    assert.equal(done.answer, answer);
    assert.equal(store.logged[0]?.['mode'], 'answered');
  });

  it('looksLikeDecline：開頭說沒找到、又沒有逐字引文 → 判拒答', () => {
    const empty: CitationCheck = { ok: true, chapterRefs: [], badChapterRefs: [], quotes: [], badQuotes: [] };
    // ① 標準拒答（開頭就是那句話、沒有引用）
    assert.equal(looksLikeDecline(`${NO_DATA_PHRASE}。目前收錄：《三國演義》全 120 回原文。`, empty), true);
    // ② M5 驗收集實測：先說沒找到，再用「資料只提到…（第N回）」補上下文 → 仍算拒答
    assert.equal(
      looksLikeDecline(`${NO_DATA_PHRASE}木牛流馬的機械原理。資料只記載造木牛之法（第102回）。`, {
        ...empty,
        chapterRefs: [102],
      }),
      true,
    );
    // ③ 有逐字引文 → 真的給了原文依據（「空城計」那題的形狀）→ 不算拒答
    assert.equal(
      looksLikeDecline(`${NO_DATA_PHRASE}「空城計」這個詞，但第95回寫著「笑容可掬」。`, {
        ...empty,
        chapterRefs: [95],
        quotes: ['笑容可掬'],
        ok: false,
      }),
      false,
    );
    // ④ 那句話出現在太後面 → 只是回答中段的順口一提
    assert.equal(looksLikeDecline(`${'他義重如山。'.repeat(14)}${NO_DATA_PHRASE}更多細節。`, empty), false);
    // ⑤ 根本沒那句話
    assert.equal(looksLikeDecline('關羽重義輕利（第26回）。', empty), false);

    // 模型不會一字不改地照抄提示詞：庫外題常寫「資料裡沒有記載…」再補手上的相關內容。
    // 2026-11-27 評估集實測：o02「諸葛亮的木牛流馬用的是什麼機械原理？」就是這樣漏判成 answered。
    assert.equal(
      looksLikeDecline(
        '資料裡沒有記載木牛流馬的機械原理，只寫到造法尺寸與外形描述，如方腹曲脛、一腹四足、舌著於腹（第102回）。',
        empty,
      ),
      true,
    );
    assert.equal(looksLikeDecline('資料中沒有提到關羽的生日（可改問他的字號）。', empty), true);
    // 但同義說法若出現在中段、或有逐字引文，仍不算拒答（維持既有的三個條件）
    assert.equal(looksLikeDecline(`${'他義重如山。'.repeat(14)}書中沒有更多記載。`, empty), false);
    assert.equal(
      looksLikeDecline('資料裡沒有記載機械原理，但第102回寫著「舌著於腹」。', {
        ok: true,
        chapterRefs: [102],
        badChapterRefs: [],
        quotes: ['舌著於腹'],
        badQuotes: [],
      }),
      false,
    );
  });

  it('模型一個字都沒回（推理吃光 max_tokens）：報 empty_answer，不假裝 answered', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);
    const runner: ChatRunner = async function* runner() {
      yield {
        type: 'done' as const,
        text: '   ',
        usage: { promptTokens: 1200, completionTokens: 2000 },
        finishReason: 'length',
        attempts: 1,
      };
    };

    const events = await collect(answerStream(store, '桃園結義', { chatRunner: runner }));

    assert.deepEqual(
      events.map((e) => e.type),
      ['sources', 'error'],
    );
    const error = events[1];
    assert.equal(error?.type === 'error' ? error.code : null, 'empty_answer');
    assert.match(error?.type === 'error' ? error.message : '', /沒有產出內容/);
    assert.equal(store.logged[0]?.['mode'], 'error');
    assert.equal(store.logged[0]?.['completionTokens'], 2000);

    await assert.rejects(
      () => answerOnce(store, '桃園結義', { chatRunner: runner }),
      (error: unknown) => error instanceof AnswerError && error.code === 'empty_answer',
    );
  });

  it('done 的答案是「模型輸出」而不是拼接的 delta（假串流整包回傳也一致）', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);
    const runner: ChatRunner = async function* runner() {
      yield {
        type: 'done' as const,
        text: '整包回答（第1回）。',
        usage: {},
        finishReason: 'stop',
        attempts: 1,
      };
    };

    const done = doneOf(await collect(answerStream(store, 'q', { chatRunner: runner })));
    assert.equal(done.answer, '整包回答（第1回）。');
    assert.equal(done.citation.ok, true);
  });

  it('引用檢查不通過時降級為 unsure 並附提示', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);

    const done = doneOf(
      await collect(answerStream(store, 'q', { chatRunner: fakeRunner(['諸葛亮借箭（第99回）。']) })),
    );

    assert.equal(done.mode, 'unsure');
    assert.equal(done.notice, UNSURE_NOTICE);
    assert.ok(done.answer.startsWith(UNSURE_NOTICE));
    assert.deepEqual(done.citation.badChapterRefs, [99]);
    assert.equal(store.logged[0]?.['mode'], 'unsure');
    const logged = JSON.parse(String(store.logged[0]?.['hits'])) as { citationOk?: boolean };
    assert.equal(logged.citationOk, false);
  });

  it('模型超時吐 error(chat_timeout)，並記一筆 ask_log', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);

    const events = await collect(
      answerStream(store, 'q', { chatRunner: failingRunner(new ChatTimeoutError()) }),
    );

    const last = events.at(-1);
    assert.equal(last?.type === 'error' ? last.code : '', 'chat_timeout');
    assert.equal(store.logged.length, 1);
    // 上游失敗記成 error 而不是 not_found：否則故障期間的拒答率統計會反而變好看
    assert.equal(store.logged[0]?.['mode'], 'error');
  });

  it('模型報錯吐 error(chat_failed)，但只給使用者看我們自己的說法', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);

    const upstream =
      'chat 調用失敗：HTTP 401 {"error":{"message":"Invalid token (request id: 202612011108444502716148268d9d6b4ASvcft)"}}';
    const events = await collect(
      answerStream(store, 'q', { chatRunner: failingRunner(new ChatError(upstream, 401)) }),
    );

    const last = events.at(-1);
    assert.equal(last?.type === 'error' ? last.code : '', 'chat_failed');
    const message = last?.type === 'error' ? last.message : '';
    // 前端看得到的話不含上游原文（auth 類失敗給專屬說法）
    assert.match(message, /認證未通過/);
    assert.doesNotMatch(message, /Invalid token|request id|new_api_error/);
    // 原始細節留在 ask_log（hits 欄的 JSON 裡）供排查
    const logged = JSON.parse(String(store.logged[0]?.['hits'])) as {
      error?: { code?: string; message?: string };
    };
    assert.equal(logged.error?.message, upstream);
    assert.equal(logged.error?.code, 'chat_failed');
  });

  it('空問題直接 bad_request，不檢索也不寫庫', async () => {
    const store = new FakeStore();
    const events = await collect(answerStream(store, '   '));

    const last = events.at(-1);
    assert.equal(last?.type === 'error' ? last.code : '', 'bad_request');
    assert.equal(store.logged.length, 0);
  });

  it('ask_log 寫入失敗只告警，不影響回答', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);
    store.logThrows = true;
    const warnings: string[] = [];

    const done = doneOf(
      await collect(
        answerStream(store, 'q', {
          chatRunner: fakeRunner(['桃園結義（第1回）。']),
          onWarn: (message) => warnings.push(message),
        }),
      ),
    );

    assert.equal(done.mode, 'answered');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /ask_log/);
  });

  it('log:false 時不寫 ask_log', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);
    await collect(answerStream(store, 'q', { chatRunner: fakeRunner(['好（第1回）。']), log: false }));
    assert.equal(store.logged.length, 0);
  });

  it('scope 與 topN 會傳進檢索', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);
    const done = doneOf(
      await collect(
        answerStream(store, 'q', { scope: 'person', topN: 3, chatRunner: fakeRunner(['好（第1回）。']) }),
      ),
    );
    assert.equal(done.diagnostics.search.topN, 3);
  });
});

describe('answer：answerOnce', () => {
  it('回傳彙總結果', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);
    const result = await answerOnce(store, '桃園結義', {
      chatRunner: fakeRunner(['三人在桃園結義（第1回）。']),
    });

    assert.equal(result.mode, 'answered');
    assert.equal(result.sources.length, 1);
    assert.ok(result.diagnostics.prompt.systemTokens > 0);
  });

  it('錯誤轉成 AnswerError（server 據此映射狀態碼）', async () => {
    const store = new FakeStore();
    store.setHits([hit()]);
    await assert.rejects(
      answerOnce(store, 'q', { chatRunner: failingRunner(new ChatTimeoutError()) }),
      (error: unknown) => {
        assert.ok(error instanceof AnswerError);
        assert.equal((error as AnswerError).code, 'chat_timeout');
        return true;
      },
    );
  });
});
