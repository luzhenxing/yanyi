/**
 * packages/core/src/search.ts 的單測（設計 §7.1、§7.2、§10）。
 *
 * 全部用假 store，不碰真資料庫、不聯網：向量路用 `embedTraditional` 注入。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_MIN_SCORE,
  MIN_SCORE_SETTING_KEY,
  RRF_K,
  fuseRoutes,
  queryForms,
  resolveMinScore,
  rrfContribution,
  search,
} from '../../packages/core/src/search.ts';
import type {
  ChunkBrief,
  FtsHit,
  FtsSearchOptions,
  KnnHit,
  KnnSearchOptions,
  SearchStore,
} from '../../packages/core/src/search.ts';

function brief(id: string, chapterNo: number, kind: ChunkBrief['kind'] = 'passage'): ChunkBrief {
  return { id, passageId: `${id}-p001`, chapterNo, kind, text: `正文 ${id}` };
}

interface FakeOptions {
  fts?: FtsHit[];
  knn?: KnnHit[];
  briefs?: ChunkBrief[];
  settings?: Record<string, string>;
  vecEnabled?: boolean;
}

class FakeStore implements SearchStore {
  readonly ftsCalls: { query: string; opts: FtsSearchOptions | undefined }[] = [];
  readonly knnCalls: { opts: KnnSearchOptions | undefined }[] = [];
  readonly chunkCalls: string[][] = [];
  readonly briefMap: Map<string, ChunkBrief>;
  readonly vecEnabled: boolean;
  private readonly ftsHits: FtsHit[];
  private readonly knnHits: KnnHit[];
  private readonly settings: Map<string, string>;

  constructor(opts: FakeOptions = {}) {
    this.ftsHits = opts.fts ?? [];
    this.knnHits = opts.knn ?? [];
    this.settings = new Map(Object.entries(opts.settings ?? {}));
    this.briefMap = new Map((opts.briefs ?? []).map((b) => [b.id, b]));
    this.vecEnabled = opts.vecEnabled ?? true;
  }

  searchFts(query: string, opts?: FtsSearchOptions): FtsHit[] {
    this.ftsCalls.push({ query, opts });
    return this.ftsHits;
  }

  knn(_vec: Float32Array, opts?: KnnSearchOptions): KnnHit[] {
    this.knnCalls.push({ opts });
    return this.knnHits;
  }

  getChunks(ids: string[]): ChunkBrief[] {
    this.chunkCalls.push(ids);
    return ids.map((id) => this.briefMap.get(id)).filter((b): b is ChunkBrief => b !== undefined);
  }

  getSetting(key: string): string | null {
    return this.settings.get(key) ?? null;
  }
}

/** 假向量：只驗證「有被拿去查 knn」，內容無所謂。 */
const fakeVec = async (): Promise<Float32Array> => new Float32Array([1, 0, 0]);

describe('search: 查詢歸一 queryForms', () => {
  it('繁體查詢原樣保留，並產生簡體形式', () => {
    const forms = queryForms('關羽');
    assert.equal(forms.raw, '關羽');
    assert.equal(forms.traditional, '關羽');
    assert.equal(forms.simplified, '关羽');
  });

  it('簡體查詢會被轉成繁體（供 FTS 與 embedding 用）', () => {
    const forms = queryForms('  诸葛亮 ');
    assert.equal(forms.traditional, '諸葛亮');
    assert.equal(forms.simplified, '诸葛亮');
  });
});

describe('search: RRF 數學', () => {
  it('rrfContribution 用 1/(60+rank)', () => {
    assert.equal(rrfContribution(0), 1 / (RRF_K + 0));
    assert.equal(rrfContribution(29), 1 / (RRF_K + 29));
    assert.equal(rrfContribution(null), 0);
    assert.equal(rrfContribution(-1), 0);
  });

  it('兩路都命中的塊分數累加，且比單路高', () => {
    const fused = fuseRoutes(
      [
        { chunkId: 'a', score: 5, rank: 0 },
        { chunkId: 'b', score: 4, rank: 1 },
      ],
      [
        { chunkId: 'a', distance: 0.1, rank: 0 },
        { chunkId: 'c', distance: 0.2, rank: 1 },
      ],
    );
    const byId = new Map(fused.map((f) => [f.chunkId, f]));
    assert.equal(byId.get('a')?.score, 2 / (RRF_K + 0));
    assert.equal(byId.get('b')?.score, 1 / (RRF_K + 1));
    assert.equal(byId.get('c')?.score, 1 / (RRF_K + 1));
    assert.equal(byId.get('a')?.bm25Rank, 0);
    assert.equal(byId.get('a')?.vecRank, 0);
    assert.equal(byId.get('b')?.vecRank, null);
    // a 兩路命中排最前；b、c 同分時用 chunkId 升序定序
    assert.deepEqual(
      fused.map((f) => f.chunkId),
      ['a', 'b', 'c'],
    );
  });

  it('預設閾值＝「至少有一路排進前 topN 名」，低於設計原值 0.02', () => {
    assert.ok(Math.abs(DEFAULT_MIN_SCORE - 1 / (RRF_K + 8 - 1)) < 1e-12);
    // 設計原值 0.02 高於單路 RRF 上限，會讓單路命中全部作廢（見 docs/data-notes.md §7）
    assert.ok(DEFAULT_MIN_SCORE < 0.02);
    assert.ok(DEFAULT_MIN_SCORE < rrfContribution(0));
  });
});

describe('search: 閾值解析', () => {
  it('沒設定就用預設值', () => {
    assert.equal(resolveMinScore(new FakeStore()), DEFAULT_MIN_SCORE);
  });

  it('讀 settings 的 min_score', () => {
    const store = new FakeStore({ settings: { [MIN_SCORE_SETTING_KEY]: '0.001' } });
    assert.equal(resolveMinScore(store), 0.001);
  });

  it('settings 值壞掉就退回預設，且 clamp 到 [0,1]', () => {
    assert.equal(resolveMinScore(new FakeStore({ settings: { min_score: 'abc' } })), DEFAULT_MIN_SCORE);
    assert.equal(resolveMinScore(new FakeStore({ settings: { min_score: '9' } })), 1);
    assert.equal(resolveMinScore(new FakeStore({ settings: { min_score: '-1' } })), 0);
    assert.equal(resolveMinScore(new FakeStore(), 5), 1);
  });
});

describe('search: 端到端（假 store）', () => {
  it('兩路都命中的塊勝出，並帶回 metadata 與名次', async () => {
    const store = new FakeStore({
      fts: [{ chunkId: 'c001-p001#0', score: 3, rank: 0 }],
      knn: [
        { chunkId: 'c001-p001#0', distance: 0.2, rank: 0 },
        { chunkId: 'c002-p001#0', distance: 0.3, rank: 1 },
      ],
      briefs: [brief('c001-p001#0', 1), brief('c002-p001#0', 2)],
    });

    const result = await search(store, '桃園結義', { embedTraditional: fakeVec });

    assert.equal(result.hits.length, 2);
    const top = result.hits[0];
    assert.equal(top?.chunkId, 'c001-p001#0');
    assert.equal(top?.passageId, 'c001-p001#0-p001');
    assert.equal(top?.chapterNo, 1);
    assert.equal(top?.kind, 'passage');
    assert.equal(top?.bm25Rank, 0);
    assert.equal(top?.vecRank, 0);
    assert.ok(Math.abs((top?.score ?? 0) - 2 / RRF_K) < 1e-12);
    // 兩路都命中的塊分數最高，排在單路命中前面
    assert.equal(result.hits[1]?.chunkId, 'c002-p001#0');
    assert.equal(result.diagnostics.vecUsed, true);
    assert.equal(result.diagnostics.vecError, null);
    assert.equal(result.diagnostics.belowThreshold, 0); // 兩條都在單路前 8 名內
    assert.equal(result.diagnostics.ftsCount, 1);
    assert.equal(result.diagnostics.vecCount, 2);
  });

  it('FTS 收到的是繁體查詢（簡體輸入會被轉換）', async () => {
    const store = new FakeStore({ briefs: [brief('x', 1)] });
    await search(store, '诸葛亮', { embedTraditional: fakeVec });
    assert.equal(store.ftsCalls[0]?.query, '諸葛亮');
  });

  it('單路命中要排進前 8 名才算命中，第 9 名起被擋（無命中 → 走拒答）', async () => {
    const build = (rank: number) =>
      new FakeStore({
        fts: [{ chunkId: 'c003-p001#0', score: 9, rank }],
        briefs: [brief('c003-p001#0', 3)],
      });

    const inside = await search(build(7), '曹操', { embedTraditional: fakeVec });
    assert.equal(inside.hits.length, 1);
    assert.equal(inside.diagnostics.belowThreshold, 0);

    const outside = await search(build(8), '曹操', { embedTraditional: fakeVec });
    assert.deepEqual(outside.hits, []);
    assert.equal(outside.diagnostics.belowThreshold, 1);
    assert.equal(outside.diagnostics.fusedCount, 1);
  });

  it('把 min_score 收緊到設計原值 0.02，單路命中就全部作廢（實測過的退化）', async () => {
    const store = new FakeStore({
      fts: [{ chunkId: 'c003-p001#0', score: 9, rank: 0 }],
      briefs: [brief('c003-p001#0', 3)],
      settings: { [MIN_SCORE_SETTING_KEY]: '0.02' },
    });

    const result = await search(store, '曹操', { embedTraditional: fakeVec });

    assert.deepEqual(result.hits, []);
    assert.equal(result.diagnostics.belowThreshold, 1);
  });

  it('settings 把 min_score 放寬到 0.01 後，更靠後的單路命中也能通過', async () => {
    const store = new FakeStore({
      fts: [{ chunkId: 'c003-p001#0', score: 9, rank: 20 }],
      briefs: [brief('c003-p001#0', 3)],
      settings: { [MIN_SCORE_SETTING_KEY]: '0.01' },
    });

    const result = await search(store, '曹操', { embedTraditional: fakeVec });

    assert.equal(result.hits.length, 1);
    assert.equal(result.diagnostics.minScore, 0.01);
  });

  it('limit 控制回傳數量，且不超過通過閾值的候選數', async () => {
    const store = new FakeStore({
      fts: [
        { chunkId: 'a', score: 9, rank: 0 },
        { chunkId: 'b', score: 8, rank: 1 },
        { chunkId: 'c', score: 7, rank: 2 },
      ],
      knn: [
        { chunkId: 'a', distance: 0.1, rank: 0 },
        { chunkId: 'b', distance: 0.2, rank: 1 },
        { chunkId: 'c', distance: 0.3, rank: 2 },
      ],
      briefs: [brief('a', 1), brief('b', 2), brief('c', 3)],
    });

    const two = await search(store, '劉備', { limit: 2, embedTraditional: fakeVec });
    assert.deepEqual(
      two.hits.map((h) => h.chunkId),
      ['a', 'b'],
    );
    assert.equal(two.diagnostics.topN, 2);

    const ten = await search(store, '劉備', { limit: 10, embedTraditional: fakeVec });
    assert.equal(ten.hits.length, 3);
  });

  it('perRouteLimit 原樣傳給兩路', async () => {
    const store = new FakeStore();
    await search(store, '趙雲', { perRouteLimit: 5, embedTraditional: fakeVec });
    assert.equal(store.ftsCalls[0]?.opts?.limit, 5);
    assert.equal(store.knnCalls[0]?.opts?.limit, 5);
  });

  it('kind 過濾會傳給兩路', async () => {
    const store = new FakeStore();
    await search(store, '關羽', { kind: 'person', embedTraditional: fakeVec });
    assert.equal(store.ftsCalls[0]?.opts?.kind, 'person');
    assert.equal(store.knnCalls[0]?.opts?.kind, 'person');
  });
});

describe('search: 章節範圍（knn 沒有原生過濾）', () => {
  it('knn 命中被章節範圍濾掉後會重排名次，不留名次空洞', async () => {
    const store = new FakeStore({
      knn: [
        { chunkId: 'far', distance: 0.1, rank: 0 }, // 第 90 回，超範圍
        { chunkId: 'near', distance: 0.2, rank: 1 }, // 第 5 回，範圍內
      ],
      briefs: [brief('far', 90), brief('near', 5)],
      settings: { [MIN_SCORE_SETTING_KEY]: '0.01' },
    });

    const result = await search(store, '荊州', {
      chapterFrom: 1,
      chapterTo: 10,
      embedTraditional: fakeVec,
    });

    assert.deepEqual(
      result.hits.map((h) => h.chunkId),
      ['near'],
    );
    // 重排後 near 的名次是 0，分數應為 1/60 而不是 1/61
    assert.equal(result.hits[0]?.vecRank, 0);
    assert.ok(Math.abs((result.hits[0]?.score ?? 0) - 1 / RRF_K) < 1e-12);
  });

  it('章節範圍原樣傳給 FTS', async () => {
    const store = new FakeStore();
    await search(store, '赤壁', { chapterFrom: 40, chapterTo: 50, embedTraditional: fakeVec });
    assert.equal(store.ftsCalls[0]?.opts?.chapterFrom, 40);
    assert.equal(store.ftsCalls[0]?.opts?.chapterTo, 50);
  });
});

describe('search: 向量路降級（設計 §10）', () => {
  it('embedding 失敗時只用 FTS，告警但不拋錯', async () => {
    const warns: string[] = [];
    const store = new FakeStore({
      fts: [{ chunkId: 'a', score: 9, rank: 0 }],
      briefs: [brief('a', 1)],
      settings: { [MIN_SCORE_SETTING_KEY]: '0.01' },
    });

    const result = await search(store, '董卓', {
      embedTraditional: async () => {
        throw new Error('connect timeout');
      },
      onWarn: (m) => warns.push(m),
    });

    assert.equal(result.hits.length, 1);
    assert.equal(result.diagnostics.vecUsed, false);
    assert.match(result.diagnostics.vecError ?? '', /connect timeout/);
    assert.equal(warns.length, 1);
    assert.match(warns[0] ?? '', /降級為僅 FTS5/);
    assert.equal(store.knnCalls.length, 0);
  });

  it('knn 拋錯也一樣降級', async () => {
    const store = new FakeStore({ briefs: [brief('a', 1)] });
    store.knn = () => {
      throw new Error('vec table missing');
    };

    const result = await search(store, '董卓', { embedTraditional: fakeVec, onWarn: () => {} });

    assert.equal(result.diagnostics.vecUsed, false);
    assert.match(result.diagnostics.vecError ?? '', /vec table missing/);
  });

  it('skipVector 與 vecEnabled=false 都不去調 embedding', async () => {
    let called = 0;
    const counting = async (): Promise<Float32Array> => {
      called += 1;
      return new Float32Array([1]);
    };

    await search(new FakeStore(), '呂布', { skipVector: true, embedTraditional: counting });
    await search(new FakeStore({ vecEnabled: false }), '呂布', { embedTraditional: counting });

    assert.equal(called, 0);
  });

  it('空查詢不調向量（避免無意義的 API 費用）', async () => {
    let called = 0;
    const counting = async (): Promise<Float32Array> => {
      called += 1;
      return new Float32Array([1]);
    };

    const result = await search(new FakeStore(), '   ', { embedTraditional: counting });

    assert.equal(called, 0);
    assert.deepEqual(result.hits, []);
    assert.equal(result.diagnostics.vecUsed, false);
  });
});

describe('search: 候選取用與防禦', () => {
  it('getChunks 只調一次、id 去重（兩路命中同一塊）', async () => {
    const store = new FakeStore({
      fts: [
        { chunkId: 'a', score: 9, rank: 0 },
        { chunkId: 'b', score: 8, rank: 1 },
      ],
      knn: [{ chunkId: 'a', distance: 0.1, rank: 0 }],
      briefs: [brief('a', 1), brief('b', 2)],
    });

    await search(store, '張飛', { embedTraditional: fakeVec });

    assert.equal(store.chunkCalls.length, 1);
    assert.deepEqual([...(store.chunkCalls[0] ?? [])].sort(), ['a', 'b']);
  });

  it('查不到 chunk 記錄的候選直接跳過，不產生半殘命中', async () => {
    const store = new FakeStore({
      fts: [{ chunkId: 'ghost', score: 9, rank: 0 }],
      knn: [
        { chunkId: 'ghost', distance: 0.1, rank: 0 },
        { chunkId: 'real', distance: 0.2, rank: 1 },
      ],
      briefs: [brief('real', 7)],
      settings: { [MIN_SCORE_SETTING_KEY]: '0.01' },
    });

    const result = await search(store, '周瑜', { embedTraditional: fakeVec });

    assert.deepEqual(
      result.hits.map((h) => h.chunkId),
      ['real'],
    );
  });
});
