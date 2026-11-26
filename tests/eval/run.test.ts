import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { openStore } from '@yanyi/storage';

import {
  computeMetrics,
  DEFAULT_SET_PATH,
  loadSet,
  normalize,
  parseArgs,
  THRESHOLDS,
  validateSet,
  type CaseResult,
} from '../../tools/eval/run.ts';

/** 造一個只有必要欄位的評測結果，其餘欄位給不影響計算的預設值。 */
function caseResult(over: Partial<CaseResult> & Pick<CaseResult, 'id' | 'category' | 'mode'>): CaseResult {
  return {
    question: `問題 ${over.id}`,
    latencyMs: 1000,
    hits: [],
    keywordHits: [],
    keywordInTopN: false,
    chapterOk: false,
    answerHasKeyword: false,
    badChapterRefs: [],
    citationOk: true,
    answer: '',
    ...over,
  };
}

describe('eval：驗收集', () => {
  it('內建驗收集維持 20 題庫內 + 10 題庫外，題號不重複', () => {
    const set = loadSet(DEFAULT_SET_PATH);
    const inCorpus = set.questions.filter((q) => q.category !== 'out');
    const outCorpus = set.questions.filter((q) => q.category === 'out');
    assert.equal(set.questions.length, 30);
    assert.equal(inCorpus.length, 20);
    assert.equal(outCorpus.length, 10);
    assert.equal(new Set(set.questions.map((q) => q.id)).size, 30);
    // 庫內題一定要有期待的關鍵詞與回號，否則指標會算不出來
    for (const q of inCorpus) {
      assert.ok((q.expectKeywords ?? []).length > 0, `${q.id} 缺 expectKeywords`);
      assert.ok((q.expectChapter ?? []).length > 0, `${q.id} 缺 expectChapter`);
    }
    // 庫外題不該帶關鍵詞
    for (const q of outCorpus) {
      assert.equal(q.expectKeywords, undefined, `${q.id} 是庫外題，不該有 expectKeywords`);
    }
  });

  it('--validate：關鍵詞必須逐字出現在指定的回裡', () => {
    const store = openStore({ path: ':memory:' });
    try {
      store.upsertChapters([{ no: 1, title: '第一回　測試', titleS: '第一回 测试' }]);
      store.upsertPassages([
        {
          id: 'c001-p001',
          chapterNo: 1,
          seq: 1,
          text: '卻說天下大勢，分久必合。',
          textS: '却说天下大势，分久必合。',
          plain: null,
          plainReviewed: 0,
          source: 'public-domain',
        },
      ]);
      const problems = validateSet(store, {
        version: 1,
        questions: [
          { id: 'x1', category: 'fact', question: '？', expectKeywords: ['分久必合'], expectChapter: [1] },
          { id: 'x2', category: 'fact', question: '？', expectKeywords: ['查無此詞'], expectChapter: [1] },
          { id: 'x3', category: 'fact', question: '？', expectKeywords: ['分久必合'], expectChapter: [9] },
          { id: 'x4', category: 'out', question: '？', expectRefusal: true },
        ],
      });
      assert.equal(problems.length, 2);
      assert.equal(problems[0]?.id, 'x2');
      assert.match(problems[1]?.problem ?? '', /不在 expectChapter \[9\]/);
    } finally {
      store.close();
    }
  });

  it('normalize：去掉空白與全形空格後再比對', () => {
    assert.equal(normalize('其酒　當　溫\n'), '其酒當溫');
  });
});

describe('eval：指標計算', () => {
  it('五項指標的分母各自正確（庫內題／庫外題／有生成的題）', () => {
    const cases: CaseResult[] = [
      // 庫內全過
      caseResult({
        id: 'f01',
        category: 'fact',
        mode: 'answered',
        keywordInTopN: true,
        chapterOk: true,
        answerHasKeyword: true,
      }),
      // 庫內：檢索沒命中、回答沒提到關鍵詞
      caseResult({ id: 'f02', category: 'fact', mode: 'answered' }),
      // 庫內：有引文錯誤 → 回答質量不算過
      caseResult({
        id: 'p01',
        category: 'person',
        mode: 'answered',
        keywordInTopN: true,
        chapterOk: true,
        answerHasKeyword: true,
        badChapterRefs: [3],
      }),
      // 庫內：引用沒通過 → unsure
      caseResult({ id: 'p02', category: 'person', mode: 'unsure', keywordInTopN: true, chapterOk: true }),
      // 庫外：拒答
      caseResult({ id: 'o01', category: 'out', mode: 'not_found' }),
      // 庫外：竟然回答了
      caseResult({ id: 'o02', category: 'out', mode: 'answered' }),
    ];
    const metrics = computeMetrics(cases, 8);
    assert.equal(metrics.inCorpus, 4);
    assert.equal(metrics.outCorpus, 2);
    assert.equal(metrics.retrievalHitRate, 0.75); // 3/4
    assert.equal(metrics.chapterRate, 0.75); // 3/4
    assert.equal(metrics.refusalRate, 0.5); // 1/2
    assert.equal(metrics.answerQualityRate, 0.25); // 只有 f01
    assert.equal(metrics.citationPassRate, 0.8); // answered 4 / generated 5
    assert.equal(metrics.avgLatencyMs, 1000);
    // 門檻常數與設計 §9.2 一致
    assert.deepEqual(THRESHOLDS, {
      retrieval: 0.85,
      chapter: 0.85,
      refusal: 1,
      answerQuality: 0.8,
      citation: 0.9,
    });
  });

  it('沒有題目時不除以零', () => {
    const metrics = computeMetrics([], 8);
    assert.equal(metrics.retrievalHitRate, 0);
    assert.equal(metrics.refusalRate, 0);
    assert.equal(metrics.avgLatencyMs, 0);
  });
});

describe('eval：命令列參數', () => {
  it('預設值與設計一致', () => {
    const opts = parseArgs([]);
    assert.equal(opts.topN, 8);
    assert.equal(opts.only, 'all');
    assert.equal(opts.minScore, null);
    assert.equal(opts.validate, false);
    assert.equal(opts.ids, null);
  });

  it('--ids / --min-score / --only / --show-answers', () => {
    const opts = parseArgs(['--ids', 'f01, p03', '--min-score', '0.02', '--only', 'in', '--show-answers']);
    assert.deepEqual(opts.ids, ['f01', 'p03']);
    assert.equal(opts.minScore, 0.02);
    assert.equal(opts.only, 'in');
    assert.equal(opts.showAnswers, true);
  });

  it('未知參數與非法 --only 直接拋錯', () => {
    assert.throws(() => parseArgs(['--nope']), /未知參數/);
    assert.throws(() => parseArgs(['--only', 'half']), /--only/);
    assert.throws(() => parseArgs(['--ids']), /需要一個值/);
  });
});
