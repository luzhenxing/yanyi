import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openStore } from '../../packages/storage/src/index.ts';
import { SCHEMA_VERSION } from '../../packages/storage/src/sqlite/schema.ts';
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
      assert.deepEqual(store.migrate().applied, ['2']);
      assert.equal(store.getSetting('min_score'), '0.014925');
      assert.equal(store.stats().schemaVersion, SCHEMA_VERSION);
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
