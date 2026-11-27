import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DIVERGENT_THRESHOLD,
  LENGTH_SKIP_CHARS,
  PURE_VERSE_MAX_CHARS,
  checkPlain,
  chineseToArabic,
  isPureVerse,
  isRefusal,
  looksLikeVerse,
  numberTokens,
  parseRange,
  runPool,
  trigramJaccard,
} from '../../tools/import/plain.ts';
import type { EntityNames } from '../../tools/import/plain.ts';

const NO_ENTITIES: EntityNames = { groups: [] };
const kinds = (source: string, plain: string, jaccard?: number, scopeText?: string): string[] =>
  checkPlain(source, plain, NO_ENTITIES, jaccard, scopeText).map((i) => i.kind);

test('looksLikeVerse：只認書中固定的韻文引入套語', () => {
  assert.equal(looksLikeVerse('後人有詩單道赤兔馬曰：奔騰千里蕩塵埃，渡水登山紫霧開。'), true);
  assert.equal(looksLikeVerse('正是：良藥苦口利於病，忠言逆耳利於行。'), true);
  assert.equal(looksLikeVerse('詩曰：'), true);
  assert.equal(looksLikeVerse('先是東南有童謠云：一鳳並一龍，相將到蜀中。'), true);
  assert.equal(looksLikeVerse('其歌曰：吾皇提劍清寰海，創業垂基四百載。'), true);
  // 一般散文不算（回歸：結構啟發式曾把 54 段散文誤判成韻文）
  assert.equal(
    looksLikeVerse('卻說十常侍既握重權，互相商議：但有不從己者，誅之。趙忠、張讓差人問破黃巾將士索金帛。'),
    false,
  );
  assert.equal(looksLikeVerse('卻說曹仁忿怒，遂大起本部之兵，星夜渡河，意欲踏平新野。'), false);
  // 沒有套語的並列排比句（古文段落本來就是一路逗號到底）不當韻文——寧可漏判，不要誤判
  assert.equal(looksLikeVerse('奔騰千里蕩塵埃，渡水登山紫霧開，掣斷絲韁搖玉轡，火龍飛下九天來'), false);
});

test('isPureVerse：整段韻文才跳過交叉檢查，散文後面附一首詩的長段落照樣比對', () => {
  assert.equal(isPureVerse('詞曰：滾滾長江東逝水，浪花淘盡英雄。'), true);
  assert.equal(isPureVerse('後人有詩歎曰：悍勇張苞欲建功，可憐天不助英雄。'), true);
  // 超過 PURE_VERSE_MAX_CHARS 的敘事段落（後面才接一首詩）不算整段韻文
  const mixed = `${'卻說曹操引兵前來，兩軍對峙於官渡之下，袁紹遣將出戰。'.repeat(14)}後人有詩歎曰：奸雄曹操守中原。`;
  assert.ok(mixed.length > PURE_VERSE_MAX_CHARS);
  assert.equal(looksLikeVerse(mixed), true);
  assert.equal(isPureVerse(mixed), false);
  // 不帶套語的段落當然也不是
  assert.equal(isPureVerse('卻說曹操引兵前來。'), false);
});

test('trigramJaccard：相同為 1、無交集為 0，標點不影響', () => {
  const a = '曹操劫了袁紹的糧草，之後袁紹軍大敗。';
  assert.equal(trigramJaccard(a, a), 1);
  assert.equal(trigramJaccard(a, '這是一段完全不同的文字內容，沒有任何重疊的片段。'), 0);
  assert.equal(trigramJaccard(a, a.replace('，', '。')), 1);
  assert.equal(trigramJaccard('', a), 0);
  // 太短（不足 3 字）時回 0，不炸
  assert.equal(trigramJaccard('曹操', '曹操'), 0);
});

test('numberTokens／chineseToArabic：粗寫數字比對要容得下「餘／多」與阿拉伯數字', () => {
  assert.deepEqual(numberTokens('引兵五百餘人，中平元年正月也。'), ['五百']);
  // 「三十七」這種明確數目也算要保留的數字
  assert.deepEqual(numberTokens('三十七人'), ['三十七']);
  assert.deepEqual(numberTokens('四五十萬之眾'), ['四五十萬']);
  // 單字數字（「兩軍」的兩、沒有量級詞的數）不是可靠的數字證據，不追
  assert.deepEqual(numberTokens('兩軍對峙'), []);
  assert.equal(chineseToArabic('三十'), 30);
  assert.equal(chineseToArabic('兩萬'), 20000);
  assert.equal(chineseToArabic('三十六'), 36);
  assert.equal(chineseToArabic('四五十萬'), null);
  // 譯文寫阿拉伯數字也算命中
  assert.deepEqual(kinds('引兵五百餘人', '帶了 500 多人來'), []);
  // 原文數字整個丟掉就要報
  assert.deepEqual(kinds('引兵五百餘人，前來攻城。', '帶了許多人前來攻城。'), ['number-missing']);
});

test('checkPlain：空譯文與過短譯文', () => {
  assert.deepEqual(kinds('曹操引兵前來，兩軍對峙於官渡。', '   '), ['empty']);
  assert.deepEqual(kinds('曹操引兵前來，兩軍對峙於官渡之下，聲勢十分浩大。', '曹操來了。'), ['too-short']);
});

test('checkPlain：長度比只在原文夠長（40 個實字以上）時才檢查', () => {
  // 原文實字 60，譯文只有一成 → 報 length
  const source =
    '卻說曹操引兵前來，兩軍對峙於官渡之下，袁紹遣將出戰，曹軍堅守不出，相持月餘，糧草漸乏，軍心浮動。';
  assert.ok(source.length >= LENGTH_SKIP_CHARS);
  assert.deepEqual(kinds(source, source), []);
  assert.ok(kinds(source, '曹操領兵前來，兩軍對峙。').includes('length'));
  // 譯文過長也要報
  assert.ok(kinds(source, `曹操領兵前來。${'兩軍對峙，曹軍不戰。'.repeat(12)}`).includes('length'));
  // 短套語（實字不足 40）不做長度比
  const short = '不知曹操說出甚話來，且聽下文分解。';
  assert.ok(short.length < LENGTH_SKIP_CHARS);
  assert.ok(!kinds(short, '不知道曹操會說出什麼話來。').includes('length'));
});

test('checkPlain：引號只單向檢查——原文有對話而譯文丟了才報', () => {
  const source = '操曰：「寧教我負天下人，休教天下人負我。」陳宮默然。';
  // 譯文照譯 → 沒問題
  assert.deepEqual(kinds(source, '曹操說：「寧可我辜負天下人，也不要讓天下人辜負我。」陳宮沉默不語。'), []);
  // 譯文把對話吞掉（沒有引號）→ 報
  assert.deepEqual(kinds(source, '曹操說他寧可辜負天下人，也不讓天下人辜負他，陳宮沉默不語。'), [
    'quote-count',
  ]);
  // 原文沒有引號、譯文自己補上引號 → 正常，不報（回歸：c004-p007／c004-p010 假陽性）
  assert.deepEqual(kinds('布曰：吾今去矣。', '呂布說：「我現在就走了。」'), []);
  // 譯文引號自己不對稱 → 報
  assert.deepEqual(kinds(source, '曹操說：「寧可我辜負天下人。陳宮沉默不語。'), ['quote-count']);
});

test('checkPlain：人名/典故名只能用原文（本段或本回）有的', () => {
  const entities: EntityNames = { groups: [['呂布', '奉先'], ['董卓']] };
  const issues = checkPlain('布曰：吾今去矣。', '呂布說：「我現在就走了。」', entities);
  assert.deepEqual(
    issues.map((i) => i.kind),
    ['new-name'],
  );
  // 本回別處出現過「呂布」→ 不算憑空捏造（回歸：c004-p002／c003-p013／c003-p014）
  assert.deepEqual(
    checkPlain(
      '布曰：吾今去矣。',
      '呂布說：「我現在就走了。」',
      entities,
      undefined,
      '卻說董卓見呂布，大喜。',
    ).length,
    0,
  );
  // 原文用「關、張」並列時也不算
  assert.deepEqual(kinds('玄德引關、張來潁川。', '劉備帶著關羽、張飛來到潁川。'), []);
});

test('checkPlain：說明性開場白與 Markdown 標題要報 meta-talk', () => {
  assert.deepEqual(kinds('曹操引兵前來，兩軍對峙於官渡。', '這段白話文說的是曹操領兵到官渡。'), [
    'meta-talk',
  ]);
  assert.deepEqual(kinds('曹操引兵前來，兩軍對峙於官渡。', '# 官渡之戰\n曹操領兵到官渡對峙。'), [
    'meta-talk',
  ]);
});

test('checkPlain：交叉一致度偏低要報 divergent，但韻文與極短句除外', () => {
  const prose = '卻說曹操引兵前來，兩軍對峙於官渡之下，袁紹遣將出戰，曹軍堅守不出，相持月餘，糧草漸乏。';
  assert.ok(prose.length >= LENGTH_SKIP_CHARS);
  const prosePlain =
    '曹操帶兵來到官渡，兩軍對峙，袁紹派人出戰，曹操卻守著不出，就這樣僵持了一個多月，糧草漸漸不夠了，士氣也開始鬆動。';
  assert.deepEqual(kinds(prose, prosePlain, DIVERGENT_THRESHOLD - 0.01), ['divergent']);
  assert.deepEqual(kinds(prose, prosePlain, DIVERGENT_THRESHOLD + 0.01), []);
  // 整段韻文：意譯串講本來就各寫各的，不拿交叉一致度當分歧
  const verse = '後人有詩單道赤兔馬曰：奔騰千里蕩塵埃，渡水登山紫霧開。';
  assert.ok(isPureVerse(verse));
  assert.ok(!kinds(verse, '後人寫詩稱讚這匹赤兔馬：牠奔馳千里，揚起漫天塵土。', 0.01).includes('divergent'));
  // 但「散文段落後面附一首詩」不算整段韻文，交叉檢查照做
  const mixed = `${'卻說曹操引兵前來，兩軍對峙於官渡之下，袁紹遣將出戰，曹軍堅守不出。'.repeat(14)}後人有詩歎曰：奸雄曹操守中原。`;
  assert.equal(isPureVerse(mixed), false);
  assert.ok(kinds(mixed, mixed, 0.01).includes('divergent'));
  // 極短句：3-gram 樣本太少，一致度沒有鑑別力
  const shorter = '操不顧，策馬便行。';
  assert.ok(shorter.length < LENGTH_SKIP_CHARS);
  assert.deepEqual(kinds(shorter, '曹操不理會，騎馬就走了。', 0), []);
});

test('cleanChars 的效果：長度比只算漢字與數字，標點與空白不進分母', () => {
  // 透過 checkPlain 的長度比間接驗證：加了大量標點不該把比例拉高
  const source = '卻說曹操引兵前來，兩軍對峙於官渡之下，袁紹遣將出戰，曹軍堅守不出，相持月餘。';
  const noisy = `曹操領兵前來！！！，，，\u3000\u3000兩軍對峙於官渡。${'。'.repeat(10)}`;
  assert.deepEqual(kinds(source, noisy), []);
});

test('parseRange：支援單值與範圍，去重且排序', () => {
  assert.deepEqual(parseRange('3'), [3]);
  assert.deepEqual(parseRange('2-5'), [2, 3, 4, 5]);
  assert.deepEqual(parseRange('1,3,2'), [1, 2, 3]);
  assert.deepEqual(parseRange('1-3,2'), [1, 2, 3]);
  assert.throws(() => parseRange('abc'), /格式不对/);
});

test('runPool：保持輸入順序、限制併發、單個失敗不影響其他', async () => {
  let running = 0;
  let peak = 0;
  const progress: number[] = [];
  const results = await runPool(
    [1, 2, 3, 4, 5, 6],
    async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n % 2 === 0 ? 5 : 1));
      running -= 1;
      if (n === 4) throw new Error('boom');
      return n * 10;
    },
    2,
    (done) => progress.push(done),
  );
  assert.deepEqual(results, [10, 20, 30, null, 50, 60]);
  assert.equal(peak <= 2, true);
  assert.equal(progress.length, 6);
  assert.equal(progress.at(-1), 6);
});

test('isRefusal：認出模型的拒答句，但不誤傷正文與長文', () => {
  // 第 66 回 c066-p019 兩個模型都回這句（真實案例）
  assert.equal(isRefusal('你好，我无法给到相关内容。'), true);
  assert.equal(isRefusal('抱歉，我無法提供這段內容的改寫。'), true);
  assert.equal(isRefusal('作為人工智能，我不能提供此類內容'), true);
  // 同一段重跑會換說法（實遇三種），詞表追不上時靠「短得離譜」這條結構判據
  assert.equal(isRefusal('抱歉，没有找到相关的结果。'), true);
  const source = '是日帝在外殿，見郗慮引三百甲兵直入。'.repeat(6);
  assert.equal(isRefusal('你好，这个问题我无法回答，很遗憾不能帮助你。', source), true);
  assert.equal(isRefusal('抱歉，没有找到相关的结果。', source), true);
  assert.equal(isRefusal('', source), false);
  assert.equal(isRefusal('   '), false);
  // 原文本身就有的「無法提供」「對不起」不算拒答
  assert.equal(isRefusal('關公曰：「兄長從來沒有對不起你。」'), false);
  // 長文就算含關鍵詞也不算（拒答只有一兩句）
  assert.equal(
    isRefusal(`卻說曹仁忿怒，遂大起本部之兵。${'兵馬未動糧草先行。'.repeat(12)}我無法提供更多。`),
    false,
  );
  // 短原文（<60 實字）不套用結構判據，免得把短段的正常譯文當成拒答
  assert.equal(isRefusal('這天皇帝在外殿。', '是日帝在外殿。'), false);
});

test('checkPlain：拒答句只報 refusal，不再報長度等其他問題', () => {
  const source = '是日帝在外殿，見郗慮引三百甲兵直入。帝問曰：「有何事？」慮曰：「奉魏公命收皇后璽。」';
  assert.deepEqual(kinds(source, '你好，我无法给到相关内容。'), ['refusal']);
  // 正常譯文不報 refusal
  assert.equal(kinds(source, '這天皇帝在外殿，看見郗慮帶著三百名甲兵直接進來。').includes('refusal'), false);
});
