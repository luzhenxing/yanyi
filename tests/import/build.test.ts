/**
 * T4 单测：tools/import/build.ts（解析/组装/内容层/幂等）与 tools/db-stats.ts 的自测取样逻辑。
 * 不打网络：所有用例都走 --no-embed / contentOnly 路径。
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { toSimplified } from '@yanyi/core/script';
import { openStore } from '@yanyi/storage';

import {
  buildFromSource,
  buildRows,
  parseArgs,
  parseChapterFile,
  passageId,
} from '../../tools/import/build.ts';
import { pickSelfQuery } from '../../tools/db-stats.ts';

const CHAPTER_1_TITLE = '第一回\u3000宴桃園豪傑三結義\u3000斬黃巾英雄首立功';
const CHAPTER_1_PARAGRAPHS = [
  '話說天下大勢，分久必合，合久必分。',
  '周末七國分爭，并入於秦。及秦滅之後，楚、漢分爭，又并入於漢。',
  '漢朝自高祖斬白蛇而起義，一統天下。後來光武中興，傳至獻帝，遂分為三國。',
  '推其致亂之由，殆始於桓、靈二帝。',
  '桓帝禁錮善類，崇信宦官。',
];
const CHAPTER_2_TITLE = '第二回\u3000張翼德怒鞭督郵\u3000何國舅謀誅宦豎';
const CHAPTER_2_PARAGRAPHS = ['且說董卓字仲穎，隴西臨洮人也，官拜河東太守。', '自來驕傲，當日怠慢了玄德。'];

function textFile(title: string, paragraphs: string[]): string {
  return `${[title, ...paragraphs].join('\n')}\n`;
}

async function makeSourceDir(
  chapters: { no: number; title: string; paragraphs: string[] }[],
): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'yanyi-src-'));
  for (const c of chapters) {
    const name = `chapter-${String(c.no).padStart(3, '0')}.txt`;
    await writeFile(path.join(dir, name), textFile(c.title, c.paragraphs), 'utf8');
  }
  // 目录里另外放一个不该被当成章节的文件，验证过滤
  await writeFile(path.join(dir, 'import-report.json'), '{}', 'utf8');
  return dir;
}

test('parseChapterFile：去 BOM、CRLF 归一、丢空行，第 1 行是回目', () => {
  const raw = `\uFEFF${CHAPTER_1_TITLE}\r\n\r\n話說天下大勢。\r\n\u3000\r\n周末七國分爭。\r\n`;
  const ch = parseChapterFile('chapter-001.txt', raw);
  assert.equal(ch.no, 1);
  assert.equal(ch.title, CHAPTER_1_TITLE);
  assert.deepEqual(ch.paragraphs, ['話說天下大勢。', '周末七國分爭。']);
});

test('parseChapterFile：文件名读不到回号要报错', () => {
  assert.throws(() => parseChapterFile('chapter-999.txt', 'x\ny\n'), /回号/);
  assert.throws(() => parseChapterFile('weird.txt', 'x\ny\n'), /回号/);
});

test('parseArgs：区间解析与互斥校验', () => {
  assert.deepEqual(parseArgs(['--chapters', '1-3,7,7', '--no-embed']).chapters, [1, 2, 3, 7]);
  assert.throws(() => parseArgs(['--chapters', 'a-b']), /格式不对/);
  assert.throws(() => parseArgs(['--content-only', '--embed-only']), /不能同时用/);
  assert.throws(() => parseArgs(['--nope']), /未知参数/);
});

test('passageId：回 3 位、段 3 位零填充', () => {
  assert.equal(passageId(1, 1), 'c001-p001');
  assert.equal(passageId(120, 42), 'c120-p042');
});

test('buildRows：段 id / 简体快照 / 检索文本首行都符合契约', () => {
  const rows = buildRows([{ no: 1, title: CHAPTER_1_TITLE, paragraphs: CHAPTER_1_PARAGRAPHS }]);

  assert.equal(rows.chapters.length, 1);
  assert.equal(rows.chapters[0]?.title, CHAPTER_1_TITLE);
  assert.equal(rows.chapters[0]?.titleS, toSimplified(CHAPTER_1_TITLE));

  assert.equal(rows.passages.length, CHAPTER_1_PARAGRAPHS.length);
  const p1 = rows.passages[0];
  assert.equal(p1?.id, 'c001-p001');
  assert.equal(p1?.chapterNo, 1);
  assert.equal(p1?.seq, 1);
  assert.equal(p1?.text, CHAPTER_1_PARAGRAPHS[0]);
  assert.equal(p1?.textS, toSimplified(CHAPTER_1_PARAGRAPHS[0] as string));
  assert.equal(p1?.plain, null);
  assert.equal(p1?.plainReviewed, 0);
  assert.equal(p1?.source, 'public-domain');

  // 每个块的第一行 = 第{回}回 · {回目} · 第{段}段
  const first = rows.chunks[0];
  assert.ok(first);
  assert.equal(first.id, 'c001-p001#0');
  assert.equal(first.passageId, 'c001-p001');
  assert.equal(first.kind, 'passage');
  assert.equal(first.refId, null);
  assert.equal(first.text.split('\n')[0], `第1回 · ${CHAPTER_1_TITLE} · 第1段`);
  assert.ok(first.text.includes(CHAPTER_1_PARAGRAPHS[0] as string));
  assert.deepEqual(first.meta, { persons: [], keywords: [] });
});

test('buildRows：超长段切多块，块 id 稳定且不重复', () => {
  const long = '玄德曰：「此間有奇人。」'.repeat(60); // ~720 字，必切
  const rows = buildRows([
    { no: 3, title: '第三回\u3000議溫明董卓叱丁原\u3000饋金珠李肅說呂布', paragraphs: [long] },
  ]);
  assert.ok(rows.chunks.length >= 2, `期望切出多块，实际 ${rows.chunks.length}`);
  const ids = rows.chunks.map((c) => c.id);
  assert.deepEqual(
    ids,
    ids.map((_, i) => `c003-p001#${i}`),
  );
  assert.equal(new Set(ids).size, ids.length);
  for (const c of rows.chunks) {
    assert.equal(c.text.split('\n')[0], '第3回 · 第三回\u3000議溫明董卓叱丁原\u3000饋金珠李肅說呂布 · 第1段');
  }
});

test('buildFromSource：建库、幂等重跑、只重建指定回', async () => {
  const source = await makeSourceDir([
    { no: 1, title: CHAPTER_1_TITLE, paragraphs: CHAPTER_1_PARAGRAPHS },
    { no: 2, title: CHAPTER_2_TITLE, paragraphs: CHAPTER_2_PARAGRAPHS },
  ]);
  const dbDir = await mkdtemp(path.join(tmpdir(), 'yanyi-db-'));
  const db = path.join(dbDir, 'test.db');
  const base = { db, source, chapters: null, contentOnly: true, embedOnly: false, noEmbed: true };

  try {
    const first = await buildFromSource(base);
    assert.equal(first.chapters, 2);
    assert.equal(first.passages, 7);
    assert.ok(first.chunksWritten >= 7, `chunks 应 ≥ 段落数，实际 ${first.chunksWritten}`);
    assert.equal(first.ftsRows, first.chunksWritten, 'FTS 行数必须等于 chunks 行数');

    const store = openStore({ path: db });
    const stats1 = store.stats();
    assert.equal(stats1.chapters, 2);
    assert.equal(stats1.passages, 7);
    assert.equal(stats1.chunks, first.chunksWritten);
    assert.equal(stats1.ftsRows, first.chunksWritten);

    // 检索自测：用第 1 回某段的连续汉字查 FTS，应命中该段所在的块
    const hits = store.searchFts('漢朝自高祖斬白蛇', { limit: 8 });
    assert.ok(hits.length > 0, 'FTS 应有命中');
    assert.ok(
      hits.some((h) => h.chunkId.startsWith('c001-p003')),
      `期望命中 c001-p003，实际 ${hits.map((h) => h.chunkId).join(',')}`,
    );

    // 2 字查询走 LIKE 兜底（trigram 对 <3 字 MATCH 返回空）
    const shortHits = store.searchFts('董卓', { limit: 8 });
    assert.ok(shortHits.length > 0, '2 字查询应走 LIKE 兜底并命中第 2 回');
    assert.ok(shortHits.every((h) => h.chunkId.startsWith('c002-')));
    store.close();

    // 幂等：再跑一次，规模不变
    const second = await buildFromSource(base);
    const store2 = openStore({ path: db });
    const stats2 = store2.stats();
    assert.equal(stats2.chapters, 2);
    assert.equal(stats2.passages, 7);
    assert.equal(stats2.chunks, stats1.chunks);
    assert.equal(stats2.ftsRows, stats1.ftsRows);
    assert.equal(second.chunksWritten, first.chunksWritten);
    store2.close();

    // 只重建第 1 回：第 2 回的段落不能被清掉
    const only1 = await buildFromSource({ ...base, chapters: [1] });
    assert.equal(only1.chapters, 1);
    const store3 = openStore({ path: db });
    const stats3 = store3.stats();
    assert.equal(stats3.chapters, 2, '第 2 回应仍在库里');
    assert.equal(stats3.passages, 7, '只重建第 1 回不应影响第 2 回');
    const ch2 = store3.getChapter(2);
    assert.equal(ch2?.passages.length, CHAPTER_2_PARAGRAPHS.length);
    store3.close();
  } finally {
    await rm(source, { recursive: true, force: true });
    await rm(dbDir, { recursive: true, force: true });
  }
});

test('buildFromSource：原文目录为空要明确报错', async () => {
  const empty = await mkdtemp(path.join(tmpdir(), 'yanyi-empty-'));
  const dbDir = await mkdtemp(path.join(tmpdir(), 'yanyi-db-'));
  try {
    await assert.rejects(
      buildFromSource({
        db: path.join(dbDir, 'x.db'),
        source: empty,
        chapters: null,
        contentOnly: true,
        embedOnly: false,
        noEmbed: true,
      }),
      /import:source/,
    );
  } finally {
    await rm(empty, { recursive: true, force: true });
    await rm(dbDir, { recursive: true, force: true });
  }
});

test('pickSelfQuery：取到的必须是原文里连续的汉字（trigram 才能命中）', () => {
  const chunkText = [
    `第1回 · ${CHAPTER_1_TITLE} · 第2段`,
    '周末七國分爭，并入於秦。及秦滅之後，楚、漢分爭，又并入於漢。',
  ].join('\n');
  const q = pickSelfQuery(chunkText);
  assert.ok(q !== null);
  assert.match(q, /^\p{Script=Han}{3,6}$/u);
  assert.ok(chunkText.includes(q), `「${q}」必须原样出现在块文本里（连续）`);

  // 只有回目行（没有正文）时取不到
  assert.equal(pickSelfQuery('第1回 · 第一回\u3000宴桃園豪傑三結義\u3000斬黃巾英雄首立功 · 第1段'), null);
  // 「注：/人物：」行不算正文；只剩 3 个连续汉字时给 3 字查询（trigram 的下限）
  assert.equal(pickSelfQuery('第1回 · 某 · 第1段\n玄德曰。\n注：玄德（xuán dé）指劉備'), '玄德曰');
});

test('buildFromSource：库目录不存在时会自动创建', async () => {
  const source = await makeSourceDir([{ no: 1, title: CHAPTER_1_TITLE, paragraphs: CHAPTER_1_PARAGRAPHS }]);
  const root = await mkdtemp(path.join(tmpdir(), 'yanyi-mkdir-'));
  try {
    const db = path.join(root, 'a', 'b', 'yanyi.db');
    const res = await buildFromSource({
      db,
      source,
      chapters: null,
      contentOnly: true,
      embedOnly: false,
      noEmbed: true,
    });
    assert.equal(res.chapters, 1);
    const store = openStore({ path: db });
    assert.ok(store.stats().chunks > 0);
    store.close();
  } finally {
    await rm(source, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});
