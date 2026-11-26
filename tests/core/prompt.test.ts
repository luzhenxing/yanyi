/**
 * core/prompt.ts 的單測（設計 §7.3；設計 §9.3 要求「prompt 組裝」有測試）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_MAX_TURNS,
  NO_DATA_PHRASE,
  buildPrompt,
  estimateTokens,
  renderBlock,
  stripChunkHeader,
} from '../../packages/core/src/prompt.ts';
import type { HistoryTurn, PromptSource } from '../../packages/core/src/prompt.ts';

function source(index: number, chapterNo: number, body: string, kind = 'passage'): PromptSource {
  return {
    chunkId: `c${String(chapterNo).padStart(3, '0')}-p${String(index).padStart(3, '0')}#0`,
    passageId: `c${String(chapterNo).padStart(3, '0')}-p${String(index).padStart(3, '0')}`,
    chapterNo,
    kind,
    text: `第${chapterNo}回 · 測試回目 · 第${index}段\n${body}`,
  };
}

describe('prompt: token 估算與前處理', () => {
  it('CJK 字元算 1、ASCII 每 4 字元算 1', () => {
    assert.equal(estimateTokens('桃園結義'), 4);
    assert.equal(estimateTokens('abcd'), 1);
    assert.equal(estimateTokens('abcde'), 2);
    assert.equal(estimateTokens(''), 0);
    // 全角標點也算 1（不要低估繁體原文的用量）
    assert.equal(estimateTokens('卻說，關羽。'), 6);
  });

  it('stripChunkHeader 只去掉檢索塊的開頭回目行', () => {
    assert.equal(stripChunkHeader('第37回 · 司馬徽再薦名士 · 第2段\n卻說玄德'), '卻說玄德');
    assert.equal(stripChunkHeader('卻說玄德\n第二行'), '卻說玄德\n第二行');
  });

  it('renderBlock 用【資料N】（第M回）開頭，不含重複的回目行', () => {
    const block = renderBlock(1, source(1, 37, '卻說玄德訪孔明。'));
    assert.equal(block, '【資料1】（第37回）原文：\n卻說玄德訪孔明。');
  });

  it('不同 kind 用不同標籤', () => {
    assert.match(renderBlock(1, source(1, 1, '關羽', 'person')), /）人物：/);
    assert.match(renderBlock(1, source(1, 1, '三顧茅廬', 'allusion')), /）典故：/);
    assert.match(renderBlock(1, source(1, 1, '話說天下大勢', 'quote')), /）名句：/);
  });
});

describe('prompt: 系統提示詞與資料塊', () => {
  it('系統提示詞含設計要求的五條規則', () => {
    const built = buildPrompt({ question: '關羽是誰？', sources: [source(1, 1, '關羽字雲長。')] });
    const system = built.system;
    assert.match(system, /只能依據/);
    assert.match(system, /（第N回）/);
    assert.match(system, /「」/);
    assert.match(system, new RegExp(NO_DATA_PHRASE));
    assert.match(system, /繁體中文/);
    assert.match(system, /400 字/);
  });

  it('資料塊按命中順序編號進入 system，問題是最後一則 user 訊息', () => {
    const built = buildPrompt({
      question: '三顧茅廬是怎麼回事？',
      sources: [source(1, 37, '第一段正文'), source(2, 38, '第二段正文')],
    });

    assert.match(built.system, /【資料1】（第37回）原文：\n第一段正文/);
    assert.match(built.system, /【資料2】（第38回）原文：\n第二段正文/);
    const last = built.messages[built.messages.length - 1];
    assert.deepEqual(last, { role: 'user', content: '三顧茅廬是怎麼回事？' });
    assert.equal(built.messages[0]?.role, 'system');
    assert.equal(built.diagnostics.sourcesIncluded, 2);
    assert.equal(built.diagnostics.sourcesDropped, 0);
  });

  it('問題會 trim，空資料塊時不產生「資料：」段', () => {
    const built = buildPrompt({ question: '  關羽是誰？  ', sources: [] });
    assert.equal(built.messages.at(-1)?.content, '關羽是誰？');
    assert.ok(!built.system.includes('資料：'));
    assert.equal(built.diagnostics.sourcesIncluded, 0);
  });

  it('coverageNote 會進系統提示詞（讓模型知道「可補什麼」）', () => {
    const built = buildPrompt({
      question: 'q',
      sources: [],
      coverageNote: '《三國演義》全 120 回原文與白話',
    });
    assert.match(built.system, /目前收錄範圍：《三國演義》全 120 回原文與白話/);
  });
});

describe('prompt: 歷史對話（設計 §7.3：最近 6 輪、先丟最舊的）', () => {
  const turns = (n: number): HistoryTurn[] =>
    Array.from({ length: n }, (_, i) =>
      i % 2 === 0
        ? { role: 'user' as const, content: `問題${i}` }
        : { role: 'assistant' as const, content: `回答${i}` },
    );

  it('預設只保留最近 6 輪（12 則），更舊的直接丟掉', () => {
    const built = buildPrompt({ question: '新問題', sources: [], history: turns(20) });

    const history = built.messages.slice(1, -1);
    assert.equal(history.length, DEFAULT_MAX_TURNS * 2);
    assert.equal(history[0]?.content, '問題8');
    assert.equal(built.diagnostics.historyTurnsDropped, 8);
    assert.equal(built.diagnostics.historyTurnsIncluded, 12);
  });

  it('歷史超出 token 預算時從最舊的開始丟，最新的留著', () => {
    const long: HistoryTurn[] = [
      { role: 'user', content: '舊'.repeat(2000) },
      { role: 'assistant', content: '舊答'.repeat(100) },
      { role: 'user', content: '最近的問題' },
      { role: 'assistant', content: '最近的回答' },
    ];
    const built = buildPrompt({ question: '接著問', sources: [], history: long, maxHistoryTokens: 50 });

    const history = built.messages.slice(1, -1);
    assert.deepEqual(
      history.map((m) => m.content),
      ['最近的問題', '最近的回答'],
    );
    assert.equal(built.diagnostics.historyTurnsDropped, 2);
  });

  it('maxTurns=0 時不帶任何歷史', () => {
    const built = buildPrompt({ question: 'q', sources: [], history: turns(4), maxTurns: 0 });
    assert.equal(built.messages.length, 2);
  });
});

describe('prompt: 資料塊預算（設計 §7.3：≤3000 tokens）', () => {
  it('超過預算時從最後一塊開始丟，前面的保留、順序不變', () => {
    const sources = [
      source(1, 1, '甲'.repeat(100)),
      source(2, 2, '乙'.repeat(100)),
      source(3, 3, '丙'.repeat(100)),
    ];
    const built = buildPrompt({ question: 'q', sources, maxContextTokens: 320 });

    assert.equal(built.diagnostics.sourcesIncluded, 1);
    assert.equal(built.diagnostics.sourcesDropped, 2);
    assert.match(built.system, /【資料1】（第1回）/);
    assert.ok(!built.system.includes('【資料2】'));
  });

  it('預設預算不會把 8 塊常規長度的資料撐爆', () => {
    const sources = Array.from({ length: 8 }, (_, i) => source(i + 1, i + 1, '文'.repeat(250)));
    const built = buildPrompt({ question: 'q', sources });

    assert.equal(built.diagnostics.sourcesIncluded, 8);
    assert.equal(built.diagnostics.sourcesDropped, 0);
    assert.ok(built.diagnostics.contextTokens <= DEFAULT_MAX_CONTEXT_TOKENS);
  });

  it('首塊就超預算時硬截斷而不是整段丟掉', () => {
    const built = buildPrompt({
      question: 'q',
      sources: [source(1, 1, '長'.repeat(5000))],
      maxContextTokens: 400,
    });

    assert.equal(built.diagnostics.sourcesIncluded, 1);
    assert.equal(built.diagnostics.blocksTruncated, 1);
    assert.equal(built.diagnostics.sourcesDropped, 0);
    assert.ok(built.diagnostics.contextTokens <= 400);
    assert.match(built.system, /【資料1】（第1回）原文：\n長+…$/);
  });

  it('預算比系統提示詞還小時仍保留資料塊佔位（不讓上下文全空）', () => {
    const built = buildPrompt({
      question: 'q',
      sources: [source(1, 1, '長'.repeat(5000))],
      maxContextTokens: 200,
    });

    assert.equal(built.diagnostics.sourcesIncluded, 1);
    assert.equal(built.diagnostics.blocksTruncated, 1);
    assert.match(built.system, /【資料1】（第1回）原文：\n…$/);
  });
});
