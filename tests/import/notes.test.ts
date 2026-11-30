import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DefinitionTable,
  MAX_NOTES_PER_PASSAGE,
  MAX_WORD_CHARS,
  assembleNotes,
  loadGlossary,
  matchGlossary,
  parseArgs,
  parseNotesJson,
  parseRange,
  reportFromDb,
  validateProposed,
} from '../../tools/import/notes.ts';
import type { GlossaryEntry, RawNote } from '../../tools/import/notes.ts';
import { openStore } from '../../packages/storage/src/index.ts';

const entry = (word: string, meaning = `${word} 的解釋`, kind = '字詞'): GlossaryEntry => ({
  word,
  meaning,
  pinyin: null,
  kind,
  reviewed: false,
});

const note = (word: string, meaning = `${word} 的解釋`): RawNote => ({
  word,
  meaning,
  pinyin: null,
  kind: '字詞',
});

test('loadGlossary：讀 YAML 並擋掉缺少 word/meaning 的條目', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yanyi-glossary-'));
  const good = path.join(dir, 'good.yaml');
  fs.writeFileSync(
    good,
    [
      'version: 1',
      'entries:',
      '  - word: 麾下',
      '    meaning: 部下、屬下。',
      '    kind: 字詞',
      '  - word: 太守',
      '    meaning: 一郡的長官。',
      '',
    ].join('\n'),
  );
  const entries = loadGlossary(good);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]!.word, '麾下');

  const bad = path.join(dir, 'bad.yaml');
  fs.writeFileSync(bad, ['entries:', '  - word: 麾下', ''].join('\n'));
  assert.throws(() => loadGlossary(bad), /缺少 word\/meaning/);

  const tooLong = path.join(dir, 'long.yaml');
  fs.writeFileSync(
    tooLong,
    ['entries:', `  - word: ${'甲'.repeat(MAX_WORD_CHARS + 1)}`, '    meaning: 太長的詞。', ''].join('\n'),
  );
  assert.throws(() => loadGlossary(tooLong), /過長|太長/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('matchGlossary：長詞優先、互不重疊，同一段同詞只算一次並按出現位置排序', () => {
  const entries = [entry('麾'), entry('麾下'), entry('太守'), entry('守')];
  const text = '玄德麾下有關羽、張飛。太守劉焉點兵，麾下又添五百人。';
  const hits = matchGlossary(text, entries);
  const words = hits.map((h) => h.word);
  // 「麾下」命中後就不再單獨註「麾」；「太守」命中後不再註「守」
  assert.deepEqual(words, ['麾下', '太守']);
  assert.ok(hits[0]!.start < hits[1]!.start);
  // 同一個詞在同一段重複出現只回一次
  assert.equal(words.filter((w) => w === '麾下').length, 1);
});

test('matchGlossary：glossary 沒有的詞不會命中，空表回空', () => {
  assert.deepEqual(matchGlossary('玄德麾下有關羽。', []), []);
  assert.deepEqual(matchGlossary('玄德麾下有關羽。', [entry('水淹七軍')]), []);
});

test('matchGlossary：notAfter 守衛只跳過該處，不封殺整個詞（使用者回報的「江東」）', () => {
  const guarded: GlossaryEntry = { ...entry('江東'), notAfter: ['長'] };
  const verse = '詞曰：滾滾長江東逝水，浪花淘盡英雄。';
  // 「長江」+「東逝水」不該被當成江東
  assert.deepEqual(matchGlossary(verse, [guarded]), []);

  // 換一段真的江東（前面不是「長」）照樣要註
  const prose = '孫權據有江東，已歷三世。';
  const hits = matchGlossary(prose, [guarded]);
  assert.deepEqual(
    hits.map((h) => h.word),
    ['江東'],
  );

  // 同一段裡「長江東」被擋、後面的江東仍要註（occurrence 級而非詞級）
  const mixed = '滾滾長江東逝水。孫權據有江東。';
  const mixedHits = matchGlossary(mixed, [guarded]);
  assert.equal(mixedHits.length, 1);
  assert.equal(mixedHits[0]!.start, mixed.lastIndexOf('江東'));
});

test('validateProposed：模型提的詞也要吃 glossary 的邊界守衛', () => {
  const verse = '詞曰：滾滾長江東逝水，浪花淘盡英雄。';
  const guards = new Map([['江東', { notAfter: ['長'] }]]);
  const rejected = validateProposed([note('江東')], {
    text: verse,
    taken: new Set<string>(),
    personNames: new Set<string>(),
    max: 3,
    guards,
  });
  assert.deepEqual(rejected, []);

  // 沒有守衛時同樣的段落照收（證明是守衛在擋，不是別的規則）
  const accepted = validateProposed([note('江東')], {
    text: verse,
    taken: new Set<string>(),
    personNames: new Set<string>(),
    max: 3,
  });
  assert.deepEqual(
    accepted.map((n) => n.word),
    ['江東'],
  );
});

test('parseNotesJson：容忍 ```json 圍欄、前後說明文字與頂層陣列', () => {
  const fenced = parseNotesJson(
    [
      '```json',
      '{"items":[{"id":"c001-p001","notes":[{"word":"江渚","meaning":"江中小洲。","pinyin":"jiāng zhǔ","kind":"字詞"}]}]}',
      '```',
    ].join('\n'),
  );
  assert.equal(fenced.get('c001-p001')?.[0]?.word, '江渚');
  assert.equal(fenced.get('c001-p001')?.[0]?.pinyin, 'jiāng zhǔ');

  const prose = parseNotesJson(
    '好的，以下是結果：\n{"items":[{"id":"c001-p002","notes":[{"word":"議郎","meaning":"掌顧問應對的郎官。"}]}]}\n希望有幫助。',
  );
  const item = prose.get('c001-p002')?.[0];
  assert.equal(item?.word, '議郎');
  assert.equal(item?.kind, '字詞'); // 沒給 kind 時補預設
  assert.equal(item?.pinyin, null);

  const array = parseNotesJson('[{"id":"c001-p003","notes":[{"word":"詔","meaning":"皇帝的命令文書。"}]}]');
  assert.equal(array.get('c001-p003')?.[0]?.word, '詔');

  // 壞資料不會炸，只是拿不到東西
  assert.equal(parseNotesJson('完全不是 JSON').size, 0);
  assert.equal(parseNotesJson('{"items":[{"notes":[]}]}').size, 0);
  assert.equal(
    parseNotesJson('{"items":[{"id":"x","notes":[{"word":"","meaning":"空詞"}]}]}').get('x')?.length,
    0,
  );
});

test('validateProposed：詞必須逐字出現在原文、只能是漢字、不含人名、限量去重', () => {
  const text = '玄德麾下有關羽、張飛二人，太守劉焉點兵。';
  const opts = {
    text,
    taken: new Set<string>(),
    personNames: new Set(['關羽', '張飛']),
    max: MAX_NOTES_PER_PASSAGE,
  };
  const out = validateProposed(
    [
      note('麾下'),
      note('關羽'), // 人名不收
      note('曹操'), // 原文沒有
      note('太守'),
      note('二人', '這裡是兩個人。'),
      note('ABC', '拉丁字母不算。'),
      note('   '),
      note('太守', '重複的詞。'),
    ],
    opts,
  );
  assert.deepEqual(
    out.map((n) => n.word),
    ['麾下', '太守', '二人'],
  );

  // taken（glossary 已經註過）直接跳過，max 生效
  const limited = validateProposed([note('麾下'), note('太守'), note('二人'), note('玄德')], {
    ...opts,
    taken: new Set(['麾下']),
    max: 2,
  });
  assert.deepEqual(
    limited.map((n) => n.word),
    ['太守', '二人'],
  );

  // 釋義過長不收
  assert.deepEqual(validateProposed([note('麾下', '甲'.repeat(100))], { ...opts, max: 3 }), []);
});

test('assembleNotes：glossary 決定釋義與 reviewed 標記，模型候選走一致性表（先出現的釋義為準）', () => {
  const reviewedEntry: GlossaryEntry = {
    word: '太守',
    meaning: '一郡的長官。',
    pinyin: null,
    kind: '官名',
    reviewed: true,
  };
  const draftEntry = entry('麾下', '部下、屬下。');
  const glossary = [reviewedEntry, draftEntry];
  const planOf = (passageId: string, seq: number, text: string, proposed: RawNote[]) => ({
    passageId,
    chapterNo: 1,
    seq,
    text,
    glossary: matchGlossary(text, glossary),
    proposed,
    modelFailed: false,
    skipReason: 'none' as const,
  });
  const tableReal = new DefinitionTable();

  const first = assembleNotes({
    plan: planOf('c001-p005', 5, '太守劉焉點兵，麾下有關羽。', []),
    table: tableReal,
    glossary,
    maxPerPassage: MAX_NOTES_PER_PASSAGE,
  });
  // glossary 條目自己說 reviewed 才算人工審定：太守 true → 1，麾下（AI 初稿）→ 0
  assert.deepEqual(
    first.notes.map((n) => [n.word, n.reviewed]),
    [
      ['太守', 1],
      ['麾下', 0],
    ],
  );
  assert.equal(first.glossaryCount, 2);
  assert.equal(first.modelCount, 0);

  // 模型對同一段又提「麾下」但釋義不同 → 仍用 glossary 的釋義（全書一致）
  const second = assembleNotes({
    plan: planOf('c001-p009', 9, '再撥麾下五百人。', [note('麾下', '完全不同的解釋。')]),
    table: tableReal,
    glossary,
    maxPerPassage: MAX_NOTES_PER_PASSAGE,
  });
  assert.equal(second.notes[0]?.word, '麾下');
  assert.equal(second.notes[0]?.meaning, '部下、屬下。');
  assert.equal(second.notes[0]?.reviewed, 0);

  // glossary 已有的詞，模型又提一次時不會變成重複條目
  const third = assembleNotes({
    plan: planOf('c001-p011', 11, '太守大怒。', [note('太守', '模型亂寫的釋義。')]),
    table: tableReal,
    glossary,
    maxPerPassage: MAX_NOTES_PER_PASSAGE,
  });
  assert.equal(third.notes.length, 1);
  assert.equal(third.notes[0]?.reviewed, 1);
  assert.equal(third.notes[0]?.meaning, '一郡的長官。');

  // 非 glossary 的模型候選：第一次登記的釋義為準，標 reviewed = 0
  const fourth = assembleNotes({
    plan: planOf('c001-p013', 13, '潁川人氏。', [note('潁川', '豫州的一郡。')]),
    table: tableReal,
    glossary,
    maxPerPassage: MAX_NOTES_PER_PASSAGE,
  });
  assert.equal(fourth.notes[0]?.reviewed, 0);
  const fifth = assembleNotes({
    plan: planOf('c001-p014', 14, '自潁川而來。', [note('潁川', '不同的解釋。')]),
    table: tableReal,
    glossary,
    maxPerPassage: MAX_NOTES_PER_PASSAGE,
  });
  assert.equal(fifth.notes[0]?.meaning, '豫州的一郡。');
});

test('assembleNotes：maxPerPassage 生效，並按詞在段內出現的位置排序', () => {
  const text = '先是江東有童謠，後有濁酒一杯，江渚之上。';
  const result = assembleNotes({
    plan: {
      passageId: 'c001-p001',
      chapterNo: 1,
      seq: 1,
      text,
      glossary: [],
      proposed: [note('江渚'), note('江東'), note('濁酒')],
      modelFailed: false,
      skipReason: 'none',
    },
    table: new DefinitionTable(),
    glossary: [],
    maxPerPassage: 2,
  });
  assert.deepEqual(
    result.notes.map((n) => n.word),
    ['江東', '濁酒'],
  );
});

test('parseRange：支援 1-3,7 與單回，並擋掉反向區間', () => {
  assert.deepEqual(parseRange('1-3,7'), [1, 2, 3, 7]);
  assert.deepEqual(parseRange('5'), [5]);
  assert.throws(() => parseRange('9-2'), /區間|範圍/);
});

test('parseArgs：預設值、--force / --all / --no-llm / --chapters / --ids', () => {
  const base = parseArgs([]);
  assert.equal(base.onlyMissing, true);
  assert.equal(base.noLlm, false);
  assert.equal(base.maxPerPassage, MAX_NOTES_PER_PASSAGE);
  assert.equal(base.chapters, null);
  assert.equal(base.concurrency, 4);

  const opts = parseArgs([
    '--chapters',
    '1-2',
    '--ids',
    'c001-p001,c001-p002',
    '--max-per-passage',
    '2',
    '--concurrency',
    '6',
    '--no-llm',
    '--force',
    '--dry-run',
  ]);
  assert.deepEqual(opts.chapters, [1, 2]);
  assert.deepEqual(opts.ids, ['c001-p001', 'c001-p002']);
  assert.equal(opts.maxPerPassage, 2);
  assert.equal(opts.concurrency, 6);
  assert.equal(opts.noLlm, true);
  assert.equal(opts.onlyMissing, false);
  assert.equal(opts.dryRun, true);

  // --all 與預設同義（都做全部段落）
  assert.equal(parseArgs(['--all']).onlyMissing, false);
  assert.throws(() => parseArgs(['--concurrency']), /缺少參數值/);

  assert.equal(parseArgs(['--report-only']).reportOnly, true);
  assert.equal(parseArgs(['--refresh-reviewed']).refreshReviewed, true);
  assert.equal(parseArgs([]).reportOnly, false);
});

test('reportFromDb：只讀庫重建報告，並把待審詞池按全書出現次數排序', () => {
  const store = openStore({ path: ':memory:' });
  try {
    store.upsertChapters([{ no: 1, title: '第1回回目', titleS: '第1回回目' }]);
    store.upsertPassages([
      { id: 'c001-p001', chapterNo: 1, seq: 1, text: '玄德麾下有細作來報。', textS: '玄德麾下有细作来报。' },
      {
        id: 'c001-p002',
        chapterNo: 1,
        seq: 2,
        text: '細作又來，麾下諸將皆驚。',
        textS: '细作又来，麾下诸将皆惊。',
      },
    ]);
    // 詞表命中（細作）與模型生成（麾下 ×2、斥候 ×1）
    store.replaceNotes('c001-p001', [
      { word: '細作', pinyin: 'xì zuò', meaning: '暗中偵察的人。', reviewed: 0 },
      { word: '麾下', pinyin: 'huī xià', meaning: '部下。', reviewed: 0 },
    ]);
    store.replaceNotes('c001-p002', [
      { word: '細作', pinyin: 'xì zuò', meaning: '暗中偵察的人。', reviewed: 0 },
      { word: '斥候', pinyin: null, meaning: '偵察兵。', reviewed: 0 },
    ]);

    const glossary = [entry('細作', '暗中偵察的人。', '字詞'), entry('麾下', '部下。', '字詞')];
    const report = reportFromDb(store, parseArgs(['--report-only']), glossary);

    assert.equal(report.totals.notes, 4);
    assert.equal(report.totals.withNotes, 2);
    assert.equal(report.totals.glossaryNotes, 3); // 細作 ×2 + 麾下 ×1
    assert.equal(report.totals.modelNotes, 1); // 斥候
    assert.equal(report.totals.reviewedNotes, 0); // 一律未人工審定

    // 待審詞池只收「不在詞表裡」的詞，並依出現次數排序
    assert.deepEqual(
      report.review.map((item) => [item.word, item.count]),
      [['斥候', 1]],
    );
    assert.equal(report.review[0]!.chapterNo, 1);
    assert.equal(report.review[0]!.passageId, 'c001-p002');
    assert.match(report.notes.join('\n'), /report-only/);
  } finally {
    store.close();
  }
});
