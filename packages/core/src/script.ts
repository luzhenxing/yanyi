/**
 * 繁簡歸一（契約 §1.2 / 設計 §7.1）。
 *
 * 入庫 canonical 是繁體；查詢側同時需要簡體形式。
 * opencc-js 的 Converter 建立成本不低，故模組級快取，只建一次。
 */
import { Converter } from 'opencc-js';
import type { ConverterFunction } from 'opencc-js';

let t2sConverter: ConverterFunction | null = null;
let s2tConverter: ConverterFunction | null = null;

/** 繁 → 簡（tw → cn）。 */
function getT2S(): ConverterFunction {
  t2sConverter ??= Converter({ from: 'tw', to: 'cn' });
  return t2sConverter;
}

/** 簡 → 繁（cn → tw）。 */
function getS2T(): ConverterFunction {
  s2tConverter ??= Converter({ from: 'cn', to: 'tw' });
  return s2tConverter;
}

/** 繁體 → 簡體；空字串與非中文字元原樣返回。 */
export function toSimplified(text: string): string {
  return text === '' ? '' : getT2S()(text);
}

/** 簡體 → 繁體；空字串與非中文字元原樣返回。 */
export function toTraditional(text: string): string {
  return text === '' ? '' : getS2T()(text);
}
