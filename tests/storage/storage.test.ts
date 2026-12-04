import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openStore } from '../../packages/storage/src/index.ts';
import { SCHEMA_VERSION } from '../../packages/storage/src/sqlite/schema.ts';
import { queryTerms, queryWords } from '../../packages/storage/src/sqlite/search.ts';
import type {
  ChapterRow,
  ChunkRow,
  EmbeddingRow,
  PassageRow,
  Store,
} from '../../packages/storage/src/types.ts';

/** 每個測試一個乾淨的記憶體庫。 */
function freshStore(): Store {
  return openStore({ path: ':memory:' });
}

function chapter(no: number, title = `第${no}回回目`, titleS = `第${no}回回目`): ChapterRow {
  return { no, title, titleS };
}

function passage(id: string, chapterNo: number, seq: number, text: string): PassageRow {
  return {
    id,
    chapterNo,
    seq,
    text,
    textS: `[简]${text}`,
  };
}

function chunk(
  id: string,
  passageId: string,
  chapterNo: number,
  ord: number,
  text: string,
  kind: ChunkRow['kind'] = 'passage',
): ChunkRow {
  return {
    id,
    passageId,
    ord,
    text,
    textS: `[简]${text}`,
    chapterNo,
    kind,
    refId: null,
    meta: { persons: [], keywords: [] },
  };
}

function embedding(
  chunkId: string,
  values: number[],
  model = 'test-model',
  dim = values.length,
): EmbeddingRow {
  return {
    chunkId,
    model,
    dim,
    vec: Buffer.from(new Float32Array(values).buffer),
    hash: `hash-${chunkId}-${values.join(',')}`,
    createdAt: '2026-11-25T00:00:00.000Z',
  };
}

test('全新庫：migrate 到當前版本，settings 帶標定過的 min_score，stats 全零', () => {
  const store = freshStore();
  try {
    assert.equal(store.stats().schemaVersion, SCHEMA_VERSION);
    // 設計原值 0.02 高於單路 RRF 上限 → 見 schema.ts v2 遷移註解
    assert.equal(store.getSetting('min_score'), '0.014925');
    const s = store.stats();
    assert.deepEqual(
      { c: s.chapters, p: s.passages, k: s.chunks, e: s.embeddings, f: s.ftsRows },
      { c: 0, p: 0, k: 0, e: 0, f: 0 },
    );
  } finally {
    store.close();
  }
});

test('v2 遷移：把舊庫的 min_score 從設計原值 0.02 修成標定值', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yanyi-mig-'));
  const path = join(dir, 'legacy.db');
  try {
    // 造一個「只到 v1」的庫：版本 1 + 設計原值
    const old = openStore({ path });
    old.setSetting('schema_version', '1');
    old.setSetting('min_score', '0.02');
    old.close();

    // migrate:false 開庫，才能觀察到 v2 遷移真的被套用
    const store = openStore({ path, migrate: false });
    try {
      assert.equal(store.stats().schemaVersion, 1);
      assert.equal(store.getSetting('min_score'), '0.02');
      // v2＝閾值修正，v3＝feedback 表（2026-12-01 錯誤上報）
      assert.deepEqual(store.migrate().applied, ['2', '3']);
      assert.equal(store.getSetting('min_score'), '0.014925');
      assert.equal(store.stats().schemaVersion, SCHEMA_VERSION);
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v3 遷移：老庫升上來之後就能寫 feedback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yanyi-mig3-'));
  const path = join(dir, 'legacy.db');
  try {
    const old = openStore({ path });
    old.setSetting('schema_version', '2');
    old.close();

    const store = openStore({ path, migrate: false });
    try {
      assert.deepEqual(store.migrate().applied, ['3']);
      const id = store.addFeedback({
        createdAt: '2026-12-01T00:00:00.000Z',
        kind: 'error',
        code: 'chat_failed',
        message: '模型服務暫時無法使用，請稍後再試',
        question: '空城計是怎麼回事？',
        page: '/ask',
        userAgent: 'node-test',
      });
      assert.equal(id, 1);
      assert.equal(store.listFeedback()[0]?.question, '空城計是怎麼回事？');
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('migrate 可重複呼叫：第二次不再套用任何遷移', () => {
  const store = freshStore();
  try {
    const again = store.migrate();
    assert.equal(again.version, SCHEMA_VERSION);
    assert.deepEqual(again.applied, []);
  } finally {
    store.close();
  }
});

test('chapters / passages 往返：排序、分回、繁簡快照', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(2, '第二回　張翼德怒鞭督郵', '第二回　张翼德怒鞭督邮'), chapter(1)]);
    store.upsertPassages([
      passage('c001-p001', 1, 1, '宴桃園豪傑三結義'),
      passage('c001-p002', 1, 2, '斬黃巾英雄首立功'),
      passage('c002-p001', 2, 1, '張翼德怒鞭督郵'),
    ]);

    assert.deepEqual(
      store.listChapters().map((c) => c.no),
      [1, 2],
    );
    const c1 = store.getChapter(1);
    assert.equal(c1?.chapter.title, '第1回回目');
    assert.deepEqual(
      c1?.passages.map((p) => p.id),
      ['c001-p001', 'c001-p002'],
    );

    const p = store.getPassage('c002-p001');
    assert.equal(p?.text, '張翼德怒鞭督郵');
    assert.equal(p?.textS, '[简]張翼德怒鞭督郵');
    assert.equal(p?.source, 'public-domain');
    assert.equal(p?.plain, null);
    assert.equal(p?.plainReviewed, 0);
    assert.equal(store.getPassage('nope'), null);
    assert.equal(store.getChapter(99), null);
  } finally {
    store.close();
  }
});

test('upsertChapters 是 upsert：同回再寫會覆蓋而非重複', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1, '舊回目')]);
    store.upsertChapters([chapter(1, '新回目')]);
    const all = store.listChapters();
    assert.equal(all.length, 1);
    assert.equal(all[0]?.title, '新回目');
  } finally {
    store.close();
  }
});

test('replaceNotes：後寫的取代前一批註釋', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1)]);
    store.upsertPassages([passage('c001-p001', 1, 1, '玄德')]);
    store.replaceNotes('c001-p001', [{ word: '玄德', pinyin: 'xuán dé', meaning: '劉備的字' }]);
    store.replaceNotes('c001-p001', [{ word: '玄德', meaning: '劉備，字玄德' }]);
    const rows = store.db
      .prepare(`SELECT word, pinyin, meaning, reviewed FROM notes WHERE passage_id = ?`)
      .all('c001-p001') as Array<{ word: string; pinyin: string | null; meaning: string; reviewed: number }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.meaning, '劉備，字玄德');
    assert.equal(rows[0]?.pinyin, null);
    assert.equal(rows[0]?.reviewed, 0);
  } finally {
    store.close();
  }
});

test('chunks + rebuildFts：stats 一致，getChunks 依傳入 id 順序回傳', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1)]);
    store.upsertPassages([passage('c001-p001', 1, 1, '玄德與關羽張飛結義')]);
    const n = store.upsertChunks([
      chunk('c001-p001#0', 'c001-p001', 1, 0, '第一回 · 第1段 玄德與關羽張飛結義'),
      chunk('c001-p001#1', 'c001-p001', 1, 1, '第一回 · 第1段 續'),
    ]);
    assert.equal(n, 2);
    assert.equal(store.rebuildFts(), 2);

    const s = store.stats();
    assert.equal(s.chunks, 2);
    assert.equal(s.ftsRows, 2);

    const briefs = store.getChunks(['c001-p001#1', 'c001-p001#0', 'missing']);
    assert.deepEqual(
      briefs.map((b) => b.id),
      ['c001-p001#1', 'c001-p001#0'],
    );
    assert.equal(briefs[0]?.chapterNo, 1);
    assert.equal(briefs[0]?.kind, 'passage');
  } finally {
    store.close();
  }
});

test('searchFts：長查詢走 MATCH，短查詢走 LIKE 兜底，空查詢回 []', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1)]);
    store.upsertPassages([passage('c001-p001', 1, 1, '宴桃園豪傑三結義')]);
    store.upsertChunks([
      chunk('c001-p001#0', 'c001-p001', 1, 0, '宴桃園豪傑三結義，斬黃巾英雄首立功'),
      chunk('c001-p001#1', 'c001-p001', 1, 1, '董卓字仲穎，隴西臨洮人也'),
    ]);
    store.rebuildFts();

    const long = store.searchFts('宴桃園豪傑');
    assert.equal(long.length, 1);
    assert.equal(long[0]?.chunkId, 'c001-p001#0');
    assert.equal(long[0]?.rank, 0);

    // 2 字：FTS5 trigram 的 MATCH 一定查不到，必須由 LIKE 兜底接住（設計文件實測結論）
    const short = store.searchFts('董卓');
    assert.ok(short.length >= 1, '2 字查詢應由 LIKE 兜底命中');
    assert.equal(short[0]?.chunkId, 'c001-p001#1');

    // 標點與空白會被正規化掉 → 空查詢
    assert.deepEqual(store.searchFts('《》　，'), []);
    assert.deepEqual(store.searchFts(''), []);
  } finally {
    store.close();
  }
});

test('searchFts：自然問句會抽詞，不再整句當片語（出師表回歸）', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(91)]);
    store.upsertPassages([
      passage(
        'c091-p011',
        91,
        11,
        '大會官僚，孔明出班，上《出師表》一道。表曰：臣亮言：先帝創業未半，而中道崩殂。',
      ),
      passage('c091-p012', 91, 12, '孔明受詔，班師回成都。'),
    ]);
    store.upsertChunks([
      chunk(
        'c091-p011#0',
        'c091-p011',
        91,
        0,
        '第91回 · 第九十一回　祭瀘水漢相班師　伐中原武侯上表 · 第11段\n大會官僚，孔明出班，上《出師表》一道。表曰：臣亮言：先帝創業未半，而中道崩殂。',
      ),
      chunk(
        'c091-p012#0',
        'c091-p012',
        91,
        0,
        '第91回 · 第九十一回　祭瀘水漢相班師　伐中原武侯上表 · 第12段\n孔明受詔，班師回成都。',
      ),
    ]);
    store.rebuildFts();

    // 這是以前的真實缺陷：整句「出師表寫了什麼」不在原文裡，MATCH 必 0 命中 → FTS 這一路全廢
    const natural = store.searchFts('出師表寫了什麼');
    assert.ok(natural.length >= 1, '自然問句應抽詞後命中');
    assert.equal(natural[0]?.chunkId, 'c091-p011#0');

    // 抽出來的詞不該包含「什麼」「寫」這類虛詞
    const terms = queryTerms('出師表寫了什麼');
    assert.deepEqual(terms, ['出師表']);
    assert.deepEqual(queryTerms('《》　'), []);
  } finally {
    store.close();
  }
});

test('searchFts：問題點名的人物／典故，本人那塊排最前（即使 BM25 會把他擠掉）', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(36)]);
    store.upsertPassages([passage('c036-p020', 36, 20, '此人乃瑯琊陽都人，複姓諸葛，名亮，字孔明。')]);
    store.replaceIndexData({
      persons: [
        {
          id: 'p-zhugeliang',
          name: '諸葛亮',
          nameS: '诸葛亮',
          zi: '孔明',
          alias: '臥龍',
          camp: '蜀',
          firstChapter: 36,
          lastChapter: 120,
          summary: '蜀漢丞相。',
          deeds: [],
          reviewed: 0,
        },
        {
          id: 'p-lusu',
          name: '魯肅',
          nameS: '鲁肃',
          zi: '子敬',
          alias: null,
          camp: '吳',
          firstChapter: 29,
          lastChapter: 67,
          summary: '東吳都督。',
          deeds: [],
          reviewed: 0,
        },
      ],
      relations: [],
      personPassages: [],
      allusions: [],
      quotes: [],
      timeline: [],
    });
    store.upsertChunks([
      // 兩張人物卡都含「別稱：」欄位，BM25 會互相稀釋——這正是實測時本人被擠出前 30 的原因
      {
        ...chunk(
          'person:p-zhugeliang#0',
          'c036-p020',
          36,
          0,
          '人物 · 諸葛亮（字孔明）\n蜀 · 第36–120回\n別稱：臥龍\n蜀漢丞相。',
          'person',
        ),
        refId: 'p-zhugeliang',
      },
      {
        ...chunk(
          'person:p-lusu#0',
          'c036-p020',
          36,
          0,
          '人物 · 魯肅（字子敬）\n吳 · 第29–67回\n別稱：\n東吳都督。',
          'person',
        ),
        refId: 'p-lusu',
      },
      chunk('c036-p020#0', 'c036-p020', 36, 0, '第36回 · 第20段\n此人乃瑯琊陽都人，複姓諸葛，名亮，字孔明。'),
    ]);
    store.rebuildFts();

    const hits = store.searchFts('諸葛亮的字和別稱是什麼');
    assert.equal(hits[0]?.chunkId, 'person:p-zhugeliang#0', '點名的本人應排第一');
    // 別稱／字號是每張卡都有的欄位詞，不該當檢索詞
    assert.ok(!queryTerms('諸葛亮的字和別稱是什麼').includes('別稱'));
    // 沒點名時不該硬塞任何人物卡
    const other = store.searchFts('宴桃園豪傑');
    assert.deepEqual(other, []);
  } finally {
    store.close();
  }
});

test('searchFts：kind / chapterFrom / chapterTo / limit 過濾生效', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1), chapter(3)]);
    store.upsertPassages([passage('c001-p001', 1, 1, '關羽'), passage('c003-p001', 3, 1, '關羽')]);
    store.upsertChunks([
      chunk('c001-p001#0', 'c001-p001', 1, 0, '關羽字雲長 passage 塊'),
      chunk('c003-p001#0', 'c003-p001', 3, 0, '關羽字雲長 person 塊', 'person'),
    ]);
    store.rebuildFts();

    assert.equal(store.searchFts('關羽字雲長', { kind: 'person' }).length, 1);
    assert.equal(store.searchFts('關羽字雲長', { kind: 'person' })[0]?.chunkId, 'c003-p001#0');
    assert.equal(store.searchFts('關羽字雲長', { chapterFrom: 3 }).length, 1);
    assert.equal(store.searchFts('關羽字雲長', { chapterTo: 1 }).length, 1);
    assert.equal(store.searchFts('關羽字雲長', { limit: 1 }).length, 1);
  } finally {
    store.close();
  }
});

test('clearChunks：整庫清空會級聯刪 embeddings，指定回只清該回', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1), chapter(2)]);
    store.upsertPassages([passage('c001-p001', 1, 1, '甲'), passage('c002-p001', 2, 1, '乙')]);
    store.upsertChunks([
      chunk('c001-p001#0', 'c001-p001', 1, 0, '第一回的塊'),
      chunk('c002-p001#0', 'c002-p001', 2, 0, '第二回的塊'),
    ]);
    store.rebuildFts();
    store.upsertEmbeddings([embedding('c001-p001#0', [1, 0]), embedding('c002-p001#0', [0, 1])]);
    assert.equal(store.stats().embeddings, 2);

    store.clearChunks([1]);
    const afterScoped = store.stats();
    assert.equal(afterScoped.chunks, 1);
    assert.equal(afterScoped.ftsRows, 1);
    assert.equal(afterScoped.embeddings, 1, 'chunks 刪除要級聯刪掉它的向量');
    assert.deepEqual(
      store.getChunks(['c002-p001#0']).map((b) => b.id),
      ['c002-p001#0'],
    );

    store.clearChunks();
    const afterAll = store.stats();
    assert.deepEqual(
      { k: afterAll.chunks, f: afterAll.ftsRows, e: afterAll.embeddings },
      { k: 0, f: 0, e: 0 },
    );
    // 段落與回目不受 clearChunks 影響（重跑只重建塊）
    assert.equal(afterAll.passages, 2);
    assert.equal(afterAll.chapters, 2);
  } finally {
    store.close();
  }
});

test('embeddings：回寫入行數、hash 查詢、向量長度不符要拋錯', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1)]);
    store.upsertPassages([passage('c001-p001', 1, 1, '甲')]);
    store.upsertChunks([chunk('c001-p001#0', 'c001-p001', 1, 0, '甲')]);

    assert.equal(store.upsertEmbeddings([embedding('c001-p001#0', [0.1, 0.2, 0.3])]), 1);
    const hashes = store.existingEmbeddingHashes('test-model');
    assert.equal(hashes.size, 1);
    assert.match(hashes.get('c001-p001#0') ?? '', /^hash-c001-p001#0-/);
    assert.equal(store.existingEmbeddingHashes('other-model').size, 0);

    // 重複寫同一個 chunk 應該是 upsert 而非報主鍵衝突
    assert.equal(store.upsertEmbeddings([embedding('c001-p001#0', [0.4, 0.5, 0.6])]), 1);
    assert.equal(store.stats().embeddings, 1);

    assert.throws(
      () => store.upsertEmbeddings([embedding('c001-p001#0', [0.1, 0.2], 'test-model', 3)]),
      /向量長度不符/,
    );
  } finally {
    store.close();
  }
});

test(
  'knn：自己的向量距離最小排第一；kind 過濾生效',
  { skip: !openStore({ path: ':memory:' }).vecEnabled },
  () => {
    const store = freshStore();
    try {
      store.upsertChapters([chapter(1)]);
      store.upsertPassages([passage('c001-p001', 1, 1, '甲')]);
      store.upsertChunks([
        chunk('c001-p001#0', 'c001-p001', 1, 0, '甲'),
        chunk('c001-p001#1', 'c001-p001', 1, 1, '乙', 'person'),
      ]);
      store.upsertEmbeddings([embedding('c001-p001#0', [1, 0, 0]), embedding('c001-p001#1', [0, 1, 0])]);

      const hits = store.knn(new Float32Array([1, 0, 0]), { limit: 5 });
      assert.equal(hits[0]?.chunkId, 'c001-p001#0');
      assert.ok((hits[0]?.distance ?? 1) < 1e-5, '同一向量距離應接近 0');
      assert.equal(hits[0]?.rank, 0);
      assert.ok((hits[1]?.distance ?? 0) > 0.9, '正交向量距離應接近 1');

      const persons = store.knn(new Float32Array([0, 1, 0]), { kind: 'person' });
      assert.deepEqual(
        persons.map((h) => h.chunkId),
        ['c001-p001#1'],
      );
    } finally {
      store.close();
    }
  },
);

test('store.transaction：可包住已自帶事務的寫入方法，失敗時整批回滾', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1)]);
    store.upsertPassages([passage('c001-p001', 1, 1, '甲')]);

    // 回歸測試：以前 upsertChunks/clearChunks 在事務內又 BEGIN，會拋
    // "cannot start a transaction within a transaction"
    store.transaction(() => {
      store.upsertChunks([chunk('c001-p001#0', 'c001-p001', 1, 0, '甲')]);
      store.rebuildFts();
    });
    assert.equal(store.stats().chunks, 1);

    assert.throws(() => {
      store.transaction(() => {
        store.upsertChunks([chunk('c001-p001#9', 'c001-p001', 1, 9, '丙')]);
        throw new Error('boom');
      });
    }, /boom/);
    assert.equal(store.stats().chunks, 1, '事務失敗必須回滾，不能留下半成品');
  } finally {
    store.close();
  }
});

test('getSetting / setSetting 與 logAsk', () => {
  const store = freshStore();
  try {
    assert.equal(store.getSetting('missing-key'), null);
    store.setSetting('min_score', '0.05');
    assert.equal(store.getSetting('min_score'), '0.05');

    store.logAsk({
      createdAt: '2026-11-25T00:00:00.000Z',
      question: '關羽是誰？',
      hits: '[{"chunkId":"c001-p001#0"}]',
      mode: 'answered',
      latencyMs: 1234,
    });
    const row = store.db.prepare(`SELECT question, mode, latency_ms FROM ask_log`).get() as {
      question: string;
      mode: string;
      latency_ms: number;
    };
    assert.equal(row.question, '關羽是誰？');
    assert.equal(row.mode, 'answered');
    assert.equal(row.latency_ms, 1234);
  } finally {
    store.close();
  }
});

test('metaCounts：M2 只有原文時人物/典故為 0，校對比例按段落算', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1), chapter(2)]);
    store.upsertPassages([
      passage('c001-p001', 1, 1, '甲'),
      passage('c001-p002', 1, 2, '乙'),
      passage('c002-p001', 2, 1, '丙'),
    ]);
    store.upsertChunks([
      chunk('c001-p001#0', 'c001-p001', 1, 0, '甲'),
      chunk('c002-p001#0', 'c002-p001', 2, 0, '丙'),
    ]);
    store.rebuildFts();
    store.replaceNotes('c001-p001', [{ word: '甲', meaning: '甲注', reviewed: 1 }]);
    // 只有第二段有白話，且其中一段已校對
    store.db
      .prepare('UPDATE passages SET plain = ?, plain_reviewed = ? WHERE id = ?')
      .run('甲的白話', 1, 'c001-p001');
    store.db
      .prepare('UPDATE passages SET plain = ?, plain_reviewed = ? WHERE id = ?')
      .run('乙的白話', 0, 'c001-p002');
    store.logAsk({ createdAt: '2026-11-25T00:00:00.000Z', question: 'q', hits: '[]', mode: 'not_found' });

    const counts = store.metaCounts();
    assert.equal(counts.chapters, 2);
    assert.equal(counts.passages, 3);
    assert.equal(counts.chunks, 2);
    assert.equal(counts.persons, 0);
    assert.equal(counts.allusions, 0);
    assert.equal(counts.quotes, 0);
    assert.equal(counts.timeline, 0);
    assert.equal(counts.notes, 1);
    assert.equal(counts.notesReviewed, 1);
    assert.equal(counts.plainFilled, 2);
    assert.equal(counts.plainReviewed, 1);
    assert.equal(counts.asks, 1);
  } finally {
    store.close();
  }
});

test('openStore：父目錄不存在時自動建立，關庫後檔案仍在', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yanyi-store-'));
  const dbPath = join(dir, 'nested', 'deep', 'yanyi.db');
  try {
    const store = openStore({ path: dbPath });
    store.upsertChapters([chapter(1)]);
    store.close();

    const again = openStore({ path: dbPath });
    assert.equal(again.listChapters().length, 1);
    assert.equal(again.dbPath, dbPath);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('queryTerms／queryWords：簡繁停用詞都剔除，且錨點候選不吃 3-gram 碎片', () => {
  // 使用者實機用的是簡體問法。停用詞表若只寫繁體「什麼」，「什么」會留下當檢索詞，
  // 整串「诸葛亮出师表」又會被當成一個 6 字詞 → 真實命中率下降（2026-11-27 實測）。
  const simplified = queryTerms('诸葛亮出师表写了什么');
  assert.ok(simplified.includes('出师表'), '簡體問句也要抽得出「出师表」');
  assert.ok(!simplified.includes('什么'), '簡體虛詞「什么」不該當檢索詞');
  assert.deepEqual(queryTerms('諸葛亮出師表寫了什麼', ['諸葛亮']).includes('出師表'), true);

  // 錨點候選只認「像詞的」：3-gram 碎片在語料裡同樣罕見（官渡之 4 塊、戰曹操 1 塊），
  // 拿它當錨點會把無關的塊頂到最前，是評估集一度掉到檢索 95%／質量 80% 的原因。
  const words = queryWords('官渡之戰曹操劫了袁紹的糧草之後，戰果如何？');
  for (const fragment of ['官渡之', '戰曹操', '糧草之', '後戰果']) {
    assert.ok(!words.includes(fragment), `碎片不該當錨點候選：${fragment}`);
  }
  // 扣掉專名後的殘餘詞仍要是候選（「諸葛亮出師表」→ 出師表）
  assert.ok(queryWords('諸葛亮出師表寫了什麼', ['諸葛亮']).includes('出師表'));
});

test('searchFts：稀有詞錨點仍受 kind／chapterFrom／chapterTo／limit 限制', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(1), chapter(2)]);
    store.upsertPassages([
      passage('c001-p001', 1, 1, '第一回　宴桃園豪傑三結義　斬黃巾英雄首立功。空城計之事。'),
      passage('c002-p001', 2, 1, '第二回　張翼德怒鞭督郵　何國舅謀誅宦豎。司馬徽談及空城計。'),
    ]);
    store.upsertChunks([
      // 同一個錨點詞在兩塊裡的位置不同：排在**越前面**的塊越優先（相對位置升序）
      chunk('c001-p001#0', 'c001-p001', 1, 0, '第1回 · 第1段\n空城計之事，見於此回開頭。宴桃園豪傑三結義。'),
      chunk(
        'c002-p001#0',
        'c002-p001',
        2,
        0,
        '第2回 · 第1段\n張翼德怒鞭督郵。何國舅謀誅宦豎。司馬徽談及空城計。',
      ),
    ]);
    store.rebuildFts();

    // 錨點詞（全庫僅 2 塊含「空城計」）會排最前
    const all = store.searchFts('空城計是怎麼回事', { limit: 10 });
    assert.equal(all[0]?.chunkId, 'c001-p001#0');

    // 但章節範圍、kind 與 limit 都不能被錨點繞過（回歸：錨點曾完全忽略這些條件）
    const scoped = store.searchFts('空城計是怎麼回事', { chapterFrom: 2, limit: 10 });
    assert.deepEqual(
      scoped.map((hit) => hit.chunkId),
      ['c002-p001#0'],
    );
    assert.equal(store.searchFts('空城計是怎麼回事', { chapterTo: 1, limit: 10 }).length, 1);
    assert.equal(store.searchFts('空城計是怎麼回事', { kind: 'allusion', limit: 10 }).length, 0);
    assert.equal(store.searchFts('空城計是怎麼回事', { limit: 1 }).length, 1);
  } finally {
    store.close();
  }
});

test('prunePassages：刪掉新內容已不存在的段落與其依賴列', () => {
  const store = freshStore();
  try {
    store.upsertChapters([chapter(2)]);
    store.upsertPassages([
      passage('c002-p001', 2, 1, '卻說董卓字仲穎，隴西臨洮人也。'),
      passage('c002-p022', 2, 22, 'en:Romance of the Three Kingdoms/Chapter 2'),
    ]);
    store.replaceNotes('c002-p022', [{ word: 'en', meaning: '跨語言連結' }]);
    store.upsertChunks([chunk('c002-p022#0', 'c002-p022', 2, 0, 'en:Romance of the Three Kingdoms')]);
    store.upsertEmbeddings([embedding('c002-p022#0', [0.1, 0.2, 0.3])]);
    store.replaceIndexData({
      persons: [
        {
          id: 'p-dongzhuo',
          name: '董卓',
          nameS: '董卓',
          zi: '仲穎',
          alias: null,
          camp: '其他',
          firstChapter: 2,
          lastChapter: 2,
          summary: '東漢末軍閥。',
          deeds: ['入京'],
          reviewed: 0,
        },
      ],
      relations: [],
      personPassages: [{ personId: 'p-dongzhuo', passageId: 'c002-p022' }],
      allusions: [],
      quotes: [],
      timeline: [],
    });

    // 只保留 p001，p022（跨語言連結）應當被清掉
    const pruned = store.prunePassages([2], ['c002-p001']);
    assert.deepEqual(pruned, ['c002-p022']);

    const count = (sql: string): number => (store.db.prepare(sql).get() as { c: number }).c;
    assert.equal(count(`SELECT count(*) AS c FROM passages`), 1);
    assert.equal(count(`SELECT count(*) AS c FROM chunks`), 0, 'chunks 應一起刪');
    assert.equal(count(`SELECT count(*) AS c FROM embeddings`), 0, 'embeddings 應一起刪');
    assert.equal(count(`SELECT count(*) AS c FROM notes`), 0, 'notes 應一起刪');
    assert.equal(count(`SELECT count(*) AS c FROM person_passages`), 0, 'person_passages 應一起刪');

    // 沒有失效段落時是 no-op（可重複執行）
    assert.deepEqual(store.prunePassages([2], ['c002-p001']), []);
    // 不在指定回範圍內的段落不受影響
    assert.deepEqual(store.prunePassages([3], []), []);
    assert.equal(count(`SELECT count(*) AS c FROM passages`), 1);
  } finally {
    store.close();
  }
});
