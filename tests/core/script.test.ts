import test from 'node:test';
import assert from 'node:assert/strict';

import { toSimplified, toTraditional } from '../../packages/core/src/script.ts';

test('toSimplified：繁體 → 簡體，詞組級轉換正確', () => {
  assert.equal(toSimplified('關羽字雲長，乾著急的頭髮。'), '关羽字云长，干着急的头发。');
  assert.equal(toSimplified('頭髮'), '头发');
  assert.equal(toSimplified('諸葛亮'), '诸葛亮');
  assert.equal(toSimplified('裏面'), '里面');
});

test('toTraditional：簡體 → 繁體', () => {
  assert.equal(toTraditional('关羽字云长'), '關羽字雲長');
  assert.equal(toTraditional('诸葛亮'), '諸葛亮');
});

test('空字串與非中文原樣返回，不做多餘處理', () => {
  assert.equal(toSimplified(''), '');
  assert.equal(toTraditional(''), '');
  assert.equal(toSimplified('ABC 123'), 'ABC 123');
  assert.equal(toSimplified('，。！？'), '，。！？');
});

test('來回轉換：繁 → 簡 → 繁 可還原常用句', () => {
  const original = '卻說曹操引軍前來，玄德與孔明商議。';
  assert.equal(toTraditional(toSimplified(original)), original);
});

test('轉換器有快取，重複呼叫結果穩定', () => {
  const first = toSimplified('關羽字雲長');
  for (let i = 0; i < 5; i += 1) assert.equal(toSimplified('關羽字雲長'), first);
  assert.equal(first, '关羽字云长');
});
