import test from 'node:test';
import assert from 'node:assert/strict';

import { toSimplified, toTraditional } from '../../packages/core/src/script.ts';
import { chunkPassage, splitSentences, MAX_CHUNK_CHARS } from '../../packages/core/src/chunk.ts';
import type { PassageForChunk } from '../../packages/core/src/chunk.ts';

test('splitSentences：在 。！？；… 處斷句', () => {
  assert.deepEqual(splitSentences('今天天氣好。我們出門吧！你來嗎？好；那走吧'), [
    '今天天氣好。',
    '我們出門吧！',
    '你來嗎？',
    '好；',
    '那走吧',
  ]);
});

test('splitSentences：後置收尾引號併入本句', () => {
  assert.deepEqual(splitSentences('他說：「我來了。」然後走了。'), ['他說：「我來了。」', '然後走了。']);
  assert.deepEqual(splitSentences('「好。」「也行」'), ['「好。」', '「也行」']);
});

test('splitSentences：連寫的省略號與尾部殘句', () => {
  assert.deepEqual(splitSentences('他想……最後還是算了'), ['他想……', '最後還是算了']);
  assert.deepEqual(splitSentences('沒有標點的長句'), ['沒有標點的長句']);
  assert.deepEqual(splitSentences('   '), []);
});

function passageOf(text: string, extra: Partial<PassageForChunk> = {}): PassageForChunk {
  return {
    id: 'c001-p003',
    chapterNo: 1,
    seq: 3,
    text,
    chapterTitle: '宴桃園豪傑三結義　斬黃巾英雄首立功',
    ...extra,
  };
}

test('chunkPassage：短段（≤500 字）只產生一塊，且帶完整回目行', () => {
  const text = '玄德曰：「吾本漢室宗親。」張飛曰：「吾頗有資財，當招募鄉勇。」';
  const rows = chunkPassage(
    passageOf(text, {
      notes: [{ word: '玄德', pinyin: 'xuán dé', meaning: '劉備的字' }],
      persons: [{ name: '劉備', zi: '玄德' }],
    }),
  );
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  assert.equal(row.id, 'c001-p003#0');
  assert.equal(row.ord, 0);
  assert.equal(row.passageId, 'c001-p003');
  assert.equal(row.chapterNo, 1);
  assert.equal(row.kind, 'passage');
  assert.equal(row.refId, null);
  assert.equal(
    row.text,
    [
      '第1回 · 宴桃園豪傑三結義　斬黃巾英雄首立功 · 第3段',
      text,
      '注：玄德（xuán dé）劉備的字',
      '人物：劉備（玄德）',
    ].join('\n'),
  );
  assert.deepEqual(row.meta, { persons: ['劉備'], keywords: ['玄德'] });
});

test('chunkPassage：缺回目／缺拼音／缺字時按契約降級書寫', () => {
  const row = chunkPassage(
    passageOf('雲長提刀出陣，髯長二尺。', {
      chapterTitle: null,
      notes: [{ word: '髯', meaning: '鬍鬚' }],
      persons: [{ name: '關羽' }],
    }),
  )[0]!;
  const lines = row.text.split('\n');
  assert.equal(lines[0], '第1回 · 第3段');
  assert.equal(lines[1], '雲長提刀出陣，髯長二尺。');
  assert.equal(lines[2], '注：髯：鬍鬚');
  assert.equal(lines[3], '人物：關羽');
  assert.equal(lines.length, 4);

  // 該塊沒覆蓋到的夾注不掛行（短段時按塊文本過濾）
  const row2 = chunkPassage(
    passageOf('雲長提刀出陣。', {
      chapterTitle: null,
      notes: [{ word: '髯', meaning: '鬍鬚' }],
      persons: [{ name: '關羽' }],
    }),
  )[0]!;
  assert.equal(row2.text.split('\n').length, 3);
  assert.deepEqual(row2.meta.keywords, ['髯']);
});

test('chunkPassage：短段時只掛「該塊命中」的夾注', () => {
  const row = chunkPassage(
    passageOf('玄德見了雲長。', {
      notes: [
        { word: '玄德', pinyin: 'xuán dé', meaning: '劉備的字' },
        { word: '雲長', pinyin: 'yún cháng', meaning: '關羽的字' },
        { word: '髯', pinyin: 'rán', meaning: '鬍鬚' },
      ],
    }),
  )[0]!;
  assert.equal(row.text.split('\n').length, 4); // 回目 + 原文 + 兩條命中夾注
  assert.match(row.text, /注：玄德（xuán dé）劉備的字/);
  assert.match(row.text, /注：雲長（yún cháng）關羽的字/);
  assert.doesNotMatch(row.text, /髯/);
  // meta 仍記全段的詞
  assert.deepEqual(row.meta.keywords, ['玄德', '雲長', '髯']);
});

test('chunkPassage：超長段按句切塊、塊間有重疊、每塊都帶回目行與注/人物行', () => {
  const text = Array.from({ length: 40 }, (_, i) => `第${i}段情節，玄德與眾人商議良久，遂定起兵之計。`).join(
    '',
  );
  const rows = chunkPassage(
    passageOf(text, {
      notes: [{ word: '玄德', pinyin: 'xuán dé', meaning: '劉備的字' }],
      persons: [{ name: '劉備', zi: '玄德' }, { name: '張飛' }],
    }),
  );

  assert.ok(text.length > MAX_CHUNK_CHARS, `樣本太短：${text.length}`);
  assert.ok(rows.length > 1, `應切成多塊，實際 ${rows.length}`);

  const head = '第1回 · 宴桃園豪傑三結義　斬黃巾英雄首立功 · 第3段';
  for (const row of rows) {
    const lines = row.text.split('\n');
    assert.equal(lines[0], head, '每個塊都必須帶第 1 行回目行');
    assert.ok(row.text.includes('注：玄德（xuán dé）劉備的字'), '每個塊都要帶注行');
    assert.ok(row.text.includes('人物：劉備（玄德）'), '每個塊都要帶人物行');
    assert.ok(row.text.includes('人物：張飛'), '每個塊都要帶人物行');
    // 原文部分不得超過上限
    assert.ok(lines[1]!.length <= MAX_CHUNK_CHARS, `塊 ${row.ord} 原文超長：${lines[1]!.length}`);
    assert.deepEqual(row.meta, { persons: ['劉備', '張飛'], keywords: ['玄德'] });
  }

  // 塊間重疊：相鄰塊的原文共享前一句
  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1]!.text.split('\n')[1]!;
    const cur = rows[i]!.text.split('\n')[1]!;
    const prevSentences = splitSentences(prev);
    const shared = splitSentences(cur).filter((s) => prevSentences.includes(s));
    assert.ok(shared.length >= 1, `塊 ${i} 與上一塊沒有重疊`);
    const sharedChars = shared.reduce((sum, s) => sum + s.length, 0);
    assert.ok(sharedChars < MAX_CHUNK_CHARS * 0.15, `重疊字數 ${sharedChars} 超過 15%`);
  }
});

test('chunkPassage：單句超長時不產生超限塊，且第一塊就等於整句開頭', () => {
  const text = '玄'.repeat(1300) + '。';
  const rows = chunkPassage(passageOf(text));
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(row.text.split('\n')[1]!.length <= MAX_CHUNK_CHARS);
  }
  assert.equal(rows[0]!.text.split('\n')[1], '玄'.repeat(500));
});

test('chunkPassage：id 穩定（同一輸入兩次結果一致），且 textS 是 text 的簡體', () => {
  const text = '玄德曰：「吾本漢室宗親。」'.repeat(20);
  const mk = (): string[] => chunkPassage(passageOf(text, { persons: [{ name: '劉備' }] })).map((r) => r.id);
  assert.deepEqual(mk(), mk());
  assert.deepEqual(
    mk(),
    mk().map((_, i) => `c001-p003#${i}`),
  );

  const row = chunkPassage(
    passageOf('玄德與關羽、張飛結為兄弟。', { persons: [{ name: '關羽', zi: '雲長' }] }),
  )[0]!;
  assert.equal(row.textS, toSimplified(row.text));
  assert.ok(row.text.includes('關羽'));
  assert.ok(row.textS.includes('关羽'));
  assert.ok(!row.textS.includes('關羽'));
});

test('chunkPassage：空段落拋錯', () => {
  assert.throws(() => chunkPassage(passageOf('')), /text 為空/);
  assert.throws(() => chunkPassage(passageOf('\n\n  \n')), /text 為空/);
});

test('script：繁簡互轉、空串與非中文字元', () => {
  assert.equal(toSimplified('關羽的性格，乾著急，頭髮'), '关羽的性格，干着急，头发');
  assert.equal(toTraditional('关羽的性格，干着急，头发'), '關羽的性格，乾著急，頭髮');
  assert.equal(toSimplified(''), '');
  assert.equal(toTraditional(''), '');
  assert.equal(toSimplified('ABC 123 !?'), 'ABC 123 !?');
  assert.equal(toTraditional('ABC 123 !?'), 'ABC 123 !?');
  assert.equal(toSimplified('已經簡體了'), '已经简体了');
  assert.equal(toTraditional('已经是简体了'), '已經是簡體了');
});
