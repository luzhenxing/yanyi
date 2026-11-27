import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cleanWikitext,
  splitParagraphs,
  buildChapterFile,
  parseChapter,
  validateChapter,
  parseNovelTitleField,
  chineseNumeralToNumber,
  formatChapterLabel,
  parseChapterRange,
  countHanChars,
  isInterlanguageLinkLine,
  pageTitleFor,
  apiUrlFor,
  cachePathFor,
  outputPathFor,
  tokenizeWikitext,
  parseArgs,
} from '../../tools/import/source.ts';

/** 依第 001 回實測結構造的假頁面：頂部模板 + 兩行詩 + 縮排正文 + 分類 + 尾部模板。 */
const WIKITEXT = `{{Novel|三國演義|第七回\u3000'''袁紹磐河戰公孫\u3000孫堅跨江擊劉表'''|第006回|第008回|}}
\u3000\u3000卻說袁紹屯兵河內，'''糧草'''不足。
:: 詩曰：
:: 天下英雄誰敵手？
\u3000\u3000{{YL|初平三年}}，孫堅引兵來。
[[Category:三國演義]]
{{Novel-f|第006回|第008回|}}`;

test('chineseNumeralToNumber：中文數字 → 數值', () => {
  assert.equal(chineseNumeralToNumber('一'), 1);
  assert.equal(chineseNumeralToNumber('十'), 10);
  assert.equal(chineseNumeralToNumber('十一'), 11);
  assert.equal(chineseNumeralToNumber('二十'), 20);
  assert.equal(chineseNumeralToNumber('一百二十'), 120);
  assert.equal(chineseNumeralToNumber('兩'), 2);
  assert.equal(chineseNumeralToNumber('none'), null);
});

test('formatChapterLabel：1 → 第一回，120 → 第一百二十回', () => {
  assert.equal(formatChapterLabel(1), '第一回');
  assert.equal(formatChapterLabel(9), '第九回');
  assert.equal(formatChapterLabel(10), '第十回');
  assert.equal(formatChapterLabel(11), '第十一回');
  assert.equal(formatChapterLabel(20), '第二十回');
  assert.equal(formatChapterLabel(120), '第一百二十回');
  assert.throws(() => formatChapterLabel(0), /回數超出範圍/);
});

test('parseNovelTitleField：抽出回數與回目，並去掉粗體標記', () => {
  assert.deepEqual(parseNovelTitleField("第七回\u3000'''袁紹磐河戰公孫\u3000孫堅跨江擊劉表'''"), {
    no: 7,
    title: '第七回\u3000袁紹磐河戰公孫\u3000孫堅跨江擊劉表',
  });
  assert.deepEqual(parseNovelTitleField("第一百二十回 '''薦杜預老將獻新謀 降孫皓三分歸一統'''"), {
    no: 120,
    title: '第一百二十回\u3000薦杜預老將獻新謀\u3000降孫皓三分歸一統',
  });
  // 不是回目的欄位（例如導航值「凡例」）要老實回報解析不出回數
  assert.deepEqual(parseNovelTitleField('凡例'), { no: null, title: '凡例' });
});

test('cleanWikitext：剝掉模板／粗體／分類，保留正文與換行', () => {
  const out = cleanWikitext(WIKITEXT);
  assert.ok(!out.includes('{{'), '不應殘留模板標記');
  assert.ok(!out.includes("'''"), '不應殘留粗體標記');
  assert.ok(!out.includes('Novel'), '不應殘留模板名');
  assert.ok(!out.includes('[[Category'), '分類應被移除');
  assert.ok(out.includes('卻說袁紹屯兵河內，糧草不足。'));
  assert.ok(out.includes('初平三年，孫堅引兵來。'), '{{YL}} 應還原成文字');
});

test('cleanWikitext：跨行模板（第 029 回的 {{noteTA}}）不進正文', () => {
  const out = cleanWikitext(
    `{{noteTA\n|1=于\n}}\n{{Novel|三國演義|第二十九回 '''小霸王怒斬于吉 碧眼兒坐領江東'''|第028回|第030回|}}\n\n\u3000\u3000卻說孫策自霸江東。`,
  );
  assert.ok(!out.includes('{{'), '不應殘留模板標記');
  assert.ok(!out.includes('noteTA'), '不應殘留模板名');
  assert.ok(!out.includes('于吉 碧眼兒'), '回目模板不該混進正文');
  assert.equal(out.trim(), '卻說孫策自霸江東。');
});

test('splitParagraphs：詩行併入一段、段內不換行', () => {
  const paragraphs = splitParagraphs(cleanWikitext(WIKITEXT));
  assert.equal(paragraphs.length, 2);
  assert.equal(paragraphs[0], '卻說袁紹屯兵河內，糧草不足。 詩曰： 天下英雄誰敵手？');
  assert.equal(paragraphs[1], '初平三年，孫堅引兵來。');
  for (const p of paragraphs) {
    assert.ok(!p.includes('\n'), '段內不應有換行');
    assert.ok(!/^\u3000/.test(p), '段落不應保留來源縮排');
  }
});

test('parseChapter：回目、段落、無警告', () => {
  const chapter = parseChapter(7, WIKITEXT, '三國演義/第007回');
  assert.equal(chapter.no, 7);
  assert.equal(chapter.title, '第七回\u3000袁紹磐河戰公孫\u3000孫堅跨江擊劉表');
  assert.deepEqual(chapter.paragraphs, [
    '卻說袁紹屯兵河內，糧草不足。 詩曰： 天下英雄誰敵手？',
    '初平三年，孫堅引兵來。',
  ]);
  assert.deepEqual(chapter.warnings, []);
  assert.equal(chapter.wikitextChars, WIKITEXT.length);
});

test('parseChapter：回目在正文裡時改用正文推導，且該行不會留在段落中', () => {
  const wiki = `{{Novel-f|第006回|第008回|}}
\u3000\u3000第三回\u3000'''議溫明董卓叱丁原\u3000饋金珠李肅說呂布'''
\u3000\u3000正文開始。
\u3000\u3000第二段。`;
  const chapter = parseChapter(3, wiki, '三國演義/第003回');
  assert.equal(chapter.title, '第三回\u3000議溫明董卓叱丁原\u3000饋金珠李肅說呂布');
  assert.deepEqual(chapter.paragraphs, ['正文開始。', '第二段。']);
});

test('parseChapter：回目回數與檔名不一致要發 warning', () => {
  const wiki = WIKITEXT.replace('第七回', '第八回');
  const chapter = parseChapter(7, wiki, '三國演義/第007回');
  assert.equal(chapter.warnings[0]?.code, 'number-mismatch');
});

test('parseChapter：頁面標題用阿拉伯數字也算通過（不誤報 page-title-mismatch）', () => {
  const chapter = parseChapter(7, WIKITEXT, '三國演義/第007回');
  assert.deepEqual(
    chapter.warnings.filter((w) => w.code === 'page-title-mismatch'),
    [],
  );
});

test('validateChapter：字數與段落數不足要報出來', () => {
  const chapter = parseChapter(7, '\u3000\u3000太短。', '三國演義/第007回');
  const codes = validateChapter(chapter).map((w) => w.code);
  assert.ok(codes.includes('chars-too-few'));
  assert.ok(codes.includes('paragraphs-too-few'));
});

test('buildChapterFile：第一行是回目，其後一行一段', () => {
  const out = buildChapterFile('第七回\u3000袁紹磐河戰公孫\u3000孫堅跨江擊劉表', ['甲。', '乙。']);
  assert.equal(out, '第七回\u3000袁紹磐河戰公孫\u3000孫堅跨江擊劉表\n甲。\n乙。\n');
});

test('countHanChars：只算漢字', () => {
  assert.equal(countHanChars('卻說袁紹屯兵河內，糧草不足。ABC12'), 12);
});

test('parseChapterRange：解析區間與單值，並擋掉非法輸入', () => {
  assert.deepEqual(parseChapterRange('1-3,7'), [1, 2, 3, 7]);
  assert.deepEqual(parseChapterRange('5'), [5]);
  assert.deepEqual(parseChapterRange('3,1-2,3'), [1, 2, 3], '去重且排序');
  assert.throws(() => parseChapterRange('5-1'), /範圍顛倒/);
  assert.throws(() => parseChapterRange('abc'), /無法解析/);
  assert.throws(() => parseChapterRange('121'), /超出 1-120/);
});

test('路徑與 URL 工具：統一 3 位零填充', () => {
  assert.equal(pageTitleFor(1), '三國演義/第001回');
  assert.equal(cachePathFor(7), 'data/source/.cache/007.json');
  assert.equal(outputPathFor(120), 'data/source/chapter-120.txt');
  const url = apiUrlFor(pageTitleFor(1));
  assert.ok(url.startsWith('https://zh.wikisource.org/w/api.php?'));
  assert.ok(url.includes('action=parse'));
  assert.ok(url.includes(encodeURIComponent('三國演義/第001回')));
});

test('tokenizeWikitext：跨行模板名可解析，且不會把散文吞成模板', () => {
  const nodes = tokenizeWikitext('{{noteTA\n|1=于\n}}');
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0]?.t, 'tpl');
  assert.equal(nodes[0]?.name, 'noteTA');

  const prose = tokenizeWikitext('話說{{天下大勢\n\n分久必合');
  assert.ok(
    prose.every((n) => n.t === 'text'),
    '含空行的偽模板必須留在文字裡，不能被當成模板名吞掉',
  );
});

test('parseArgs：--force 與 --offline 互斥，未知參數會報錯', () => {
  assert.equal(parseArgs(['--chapters', '1-3']).chapters?.join(','), '1,2,3');
  assert.equal(parseArgs(['--chapters=5']).chapters?.join(','), '5');
  assert.equal(parseArgs(['--only-missing']).onlyMissing, true);
  assert.throws(() => parseArgs(['--force', '--offline']), /互斥/);
  assert.throws(() => parseArgs(['--bogus']), /未知參數/);
});

test('isInterlanguageLinkLine：認得跨語言連結行（收的是清潔後的字串）', () => {
  assert.equal(isInterlanguageLinkLine('en:Romance of the Three Kingdoms'), true);
  assert.equal(isInterlanguageLinkLine('ja:三国志演義'), true);
  assert.equal(isInterlanguageLinkLine('[[en:x]]'), false, '清潔後不該還有方括號');
  assert.equal(isInterlanguageLinkLine('卻說玄德'), false);
});

test('splitParagraphs：跨語言連結段落不進正文（第 002 回實測漏網）', () => {
  const wikitext = [
    "{{Novel|三國演義|第二回　'''張翼德怒鞭督郵　何國舅謀誅宦豎'''|第001回|第003回|}}",
    '　　卻說董卓字仲穎，隴西臨洮人也。',
    '',
    '[[en:Romance of the Three Kingdoms/Chapter 2]]',
    '[[vi:Tam quốc diễn nghĩa/Hồi 2]]',
    '[[Category:三國演義]]',
    '',
  ].join('\n');
  const paragraphs = splitParagraphs(cleanWikitext(wikitext));
  assert.deepEqual(paragraphs, ['卻說董卓字仲穎，隴西臨洮人也。']);
});
