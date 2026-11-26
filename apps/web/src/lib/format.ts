/** 顯示用的小工具（純函式，與業務無關）。 */

const DIGITS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const UNITS = ['', '十', '百', '千'];

/** 段序 / 回號的中文數字：3 → 三、11 → 十一、20 → 二十、120 → 一百二十。 */
export function chineseNumber(value: number): string {
  if (!Number.isInteger(value) || value < 0) return String(value);
  if (value === 0) return DIGITS[0] as string;
  const digits = String(value)
    .split('')
    .map((char) => Number.parseInt(char, 10));
  let out = '';
  for (let index = 0; index < digits.length; index += 1) {
    const digit = digits[index] ?? 0;
    const position = digits.length - 1 - index;
    if (digit === 0) continue;
    // 「一十」寫成「十」（僅最高位）
    if (!(digit === 1 && position === 1 && index === 0)) out += DIGITS[digit] ?? '';
    out += UNITS[position] ?? '';
  }
  return out;
}

/** 把 `c001-p003` 的段號取出來。 */
export function passageSeq(passageId: string): number {
  const matched = /-p(\d{1,4})$/.exec(passageId);
  return matched === null ? 0 : Number.parseInt(matched[1] ?? '0', 10);
}

/** 把 `c001-p003` 的回號取出來（段 id 的編碼規則見 docs/data-notes.md）。 */
export function chapterFromPassageId(passageId: string): number {
  const matched = /^c(\d{1,4})-p\d{1,4}$/.exec(passageId);
  return matched === null ? 0 : Number.parseInt(matched[1] ?? '0', 10);
}

/**
 * 回目去掉開頭的「第N回」：入庫的 title 是「第一回\u3000宴桃園豪傑三結義\u3000斬黃巾英雄首立功」，
 * 而目錄與天頭另外會顯示「第 N 回」，不去掉就會出現「第一回\u3000第一回…」。
 */
export function chapterTitleBody(title: string): string {
  return title.replace(/^第[〇零一二三四五六七八九十百千0-9]+回[\s\u3000]*/, '').trim();
}
