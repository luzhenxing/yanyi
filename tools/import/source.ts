/**
 * T3 · 公版原文獲取與清洗
 *
 * 來源：維基文庫（zh.wikisource.org）《三國演義》毛綸/毛宗崗 120 回本 wikitext。
 * 產出：data/source/chapter-001.txt … chapter-120.txt + data/source/import-report.json
 *       （格式契約見 docs/m1-contracts.md §3，逐字遵守）
 *
 * 命令列：
 *   node tools/import/source.ts [--chapters 1-20] [--only-missing] [--force] [--offline]
 *
 * 清洗邏輯全部是可單測的純函式（不觸網）：cleanWikitext / splitParagraphs /
 * buildChapterFile / parseNovelTitleField / chineseNumeralToNumber / validateChapter。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import dns from 'node:dns';

// 本機 DNS 對 zh.wikisource.org 會先拿到不可達的 IPv6 位址，Node 的 fetch 會
// 卡在 connect timeout（curl 走 IPv4 正常）。強制 IPv4 優先，不必改 package.json。
dns.setDefaultResultOrder('ipv4first');

// ---------------------------------------------------------------------------
// 契約常數
// ---------------------------------------------------------------------------

export const REPORT_PATH = 'data/source/import-report.json';
export const CACHE_DIR = 'data/source/.cache';
export const OUTPUT_DIR = 'data/source';
export const SOURCE_BASE_URL = 'https://zh.wikisource.org';
export const SOURCE_NAME = '維基文庫《三國演義》（毛綸/毛宗崗 120 回本）';
export const PAGE_PATTERN = '三國演義/第{NNN}回';
export const SOURCE_LICENSE = 'public-domain';
export const USER_AGENT = 'yanyi-import/0.1 (public-domain text importer; https://github.com/local/yanyi)';

export const FIRST_CHAPTER = 1;
export const LAST_CHAPTER = 120;

/** 契約 §3.3 自我校驗門檻 */
export const MIN_CHARS = 1500;
export const MAX_CHARS = 12000;
export const MIN_PARAGRAPHS = 5;

/** 禮貌抓取 */
export const REQUEST_INTERVAL_MS = 350;
export const MAX_ATTEMPTS = 3; // 首次 + 重試 2 次
export const RETRY_BASE_DELAY_MS = 1200;

/** MediaWiki 標記 */
export const FULLWIDTH_SPACE = '\u3000';

/** 頁面首尾的導航／版權模板：整行只含模板時直接丟棄 */
const NAV_TEMPLATES = new Set([
  'novel',
  'novel-f',
  'header',
  'footer',
  'pd-old',
  'pd-old-70',
  '規頭',
  '規尾',
]);
/** 模板名 → 取第 1 個位置參數當顯示文字（未知模板亦用此預設） */
const TEMPLATE_KEEP_FIRST_PARAM = new Set([
  'yl',
  'le',
  'lang',
  'langue',
  'tooltip',
  'nowrap',
  'small',
  'larger',
  'big',
  'center',
  'gap',
  'ruby',
  'note',
  '註',
  '按',
  '另',
  '參',
]);
/** 模板名 → 整個丟棄（不取顯示文字） */
const TEMPLATE_DROP = new Set([
  'reflist',
  'references',
  'ref',
  'noteTA',
  'notetag',
  'noinclude',
  'includeonly',
  'onlyinclude',
  'div',
  'span',
  'p',
  'br',
  'clear',
  'clearfix',
  'multicol',
  'col-begin',
  'col-end',
  'col-break',
]);

const INTERLANG_PREFIXES = new Set([
  'en',
  'vi',
  'ja',
  'ko',
  'fr',
  'de',
  'ru',
  'es',
  'it',
  'pt',
  'nl',
  'pl',
  'th',
  'ar',
  'he',
  'zh',
  'zh-hans',
  'zh-hant',
  'zh-cn',
  'zh-tw',
  'zh-hk',
]);

// ---------------------------------------------------------------------------
// 型別
// ---------------------------------------------------------------------------

export interface ChapterWarnings {
  code: string;
  message: string;
}

export interface ChapterImport {
  no: number;
  title: string;
  paragraphs: string[];
  wikitextChars: number;
  warnings: ChapterWarnings[];
}

export interface ChapterReportEntry {
  no: number;
  title: string;
  chars: number;
  paragraphs: number;
  wikitextChars: number;
  warnings: string[];
}

export interface ImportReport {
  generatedAt: string;
  source: {
    name: string;
    pagePattern: string;
    baseUrl: string;
    license: string;
    fetchedAt: string;
  };
  chapters: ChapterReportEntry[];
  totals: {
    chapters: number;
    chars: number;
    paragraphs: number;
    warnings: number;
  };
}

// ---------------------------------------------------------------------------
// 純函式：字串工具
// ---------------------------------------------------------------------------

function take(value: string | undefined, fallback = ''): string {
  return value === undefined ? fallback : value;
}

/** 中文字元（含擴充 A／相容表意文字）計數；不計標點、空白、拉丁字母 */
export function countHanChars(text: string): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xf900 && cp <= 0xfaff)) {
      n += 1;
    }
  }
  return n;
}

const CHINESE_DIGITS: Record<string, number> = {
  〇: 0,
  零: 0,
  一: 1,
  壹: 1,
  二: 2,
  貳: 2,
  貮: 2,
  兩: 2,
  三: 3,
  參: 3,
  叁: 3,
  四: 4,
  肆: 4,
  五: 5,
  伍: 5,
  六: 6,
  陸: 6,
  七: 7,
  柒: 7,
  八: 8,
  捌: 8,
  九: 9,
  玖: 9,
};

const CHINESE_UNITS: Record<string, number> = {
  十: 10,
  拾: 10,
  百: 100,
  佰: 100,
  千: 1000,
  仟: 1000,
};

/** 「一百二十」→ 120；無法解析回 null。支援純數字。 */
export function chineseNumeralToNumber(input: string): number | null {
  const text = input.trim();
  if (text === '') return null;
  if (/^\d+$/.test(text)) return Number.parseInt(text, 10);

  let total = 0;
  let section = 0;
  let digit: number | null = null;
  let sawAny = false;

  for (const ch of text) {
    const d = CHINESE_DIGITS[ch];
    if (d !== undefined) {
      digit = d;
      sawAny = true;
      continue;
    }
    const unit = CHINESE_UNITS[ch];
    if (unit !== undefined) {
      sawAny = true;
      const add = (digit === null ? 1 : digit) * unit;
      section += add;
      digit = null;
      continue;
    }
    if (ch === '萬' || ch === '万') {
      section += digit === null ? 0 : digit;
      if (section === 0) section = 1;
      total += section * 10000;
      section = 0;
      digit = null;
      sawAny = true;
      continue;
    }
    return null; // 出現非數字字元 → 無法解析
  }

  if (!sawAny) return null;
  return total + section + (digit === null ? 0 : digit);
}

/**
 * 解析 {{Novel}} 的第 3 個位置參數（回目欄位），抽出「第…回 + 標題」。
 * 輸入範例（皆為實測原文）：
 *   "第一回\u3000'''宴桃園豪傑三結義\u3000斬黃巾英雄首立功'''"
 *   "第七回 '''袁紹磐河戰公孫 孫堅跨江擊劉表'''"
 *   "第一百二十回 '''薦杜預老將獻新謀 降孫皓三分歸一統'''"
 */
export function parseNovelTitleField(field: string): { no: number | null; title: string } {
  const stripped = take(field).replace(/'''/g, '').replace(/''/g, '');
  const compact = stripped.replace(/[\s\u3000]+/g, ' ').trim();
  const m = /^第([〇零一壹二貳貮兩三參叁四肆五伍六陸七八捌九玖十拾百佰千仟萬万\d]+)回\s*(.*)$/.exec(compact);
  if (m === null) return { no: null, title: compact };
  const no = chineseNumeralToNumber(m[1] ?? '');
  const rest = (m[2] ?? '').trim();
  const parts = rest.split(/[\s\u3000]+/).filter((p) => p !== '');
  const joinWord = no === null ? '第' + (m[1] ?? '') + '回' : formatChapterLabel(no);
  return { no, title: [joinWord, ...parts].join(FULLWIDTH_SPACE) };
}

/** 回目標籤：1 → 「第一回」、120 → 「第一百二十回」 */
const CN_DIGIT = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
export function formatChapterLabel(no: number): string {
  if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Error(`回數超出範圍：${no}`);
  const units = ['', '十', '百', '千'];
  const digits = String(no)
    .split('')
    .map((d) => Number.parseInt(d, 10));
  const len = digits.length;
  let out = '';
  for (let i = 0; i < len; i += 1) {
    const d = digits[i] ?? 0;
    const pos = len - 1 - i;
    if (d === 0) continue;
    // 「一十」→「十」（僅最高位）
    if (!(d === 1 && pos === 1 && i === 0)) out += CN_DIGIT[d] ?? '';
    out += units[pos] ?? '';
  }
  return `第${out}回`;
}

// ---------------------------------------------------------------------------
// 純函式：wikitext → 純文字
// ---------------------------------------------------------------------------

/** 以 {{ }} 為單位切出 token 樹；未知語法原樣落回 text。 */
export function tokenizeWikitext(input: string): WikiNode[] {
  const root: WikiNode[] = [];
  const stack: Array<{ name: string; rest: string[] }> = [];
  let text = '';

  const pushText = (): void => {
    if (text !== '') {
      root.push({ t: 'text', v: text });
      text = '';
    }
  };

  let i = 0;
  while (i < input.length) {
    if (input.startsWith('{{', i)) {
      let j = i + 2;
      while (j < input.length && input[j] === '{') j += 1;
      let k = j;
      while (k < input.length && input[k] !== '|' && input[k] !== '}') k += 1;
      // 模板名可以換行（實測第 029 回的 `{{noteTA\n|1=于\n}}` 就是跨 3 行），
      // 但要限制長度且不准含空行，否則會把散文誤吞成模板名。
      const name = input.slice(j, k).trim();
      const nameOk = name !== '' && name.length <= 200 && !/[{}|]/.test(name) && !/\n[^\S\n]*\n/.test(name);
      if (nameOk && k < input.length && (input[k] === '|' || input.startsWith('}}', k))) {
        pushText();
        stack.push({ name, rest: [] });
        if (input[k] === '|') {
          i = k + 1;
        } else {
          const top = stack.pop();
          if (top !== undefined) {
            root.push({ t: 'tpl', name: top.name, args: top.rest });
          }
          i = k + 2;
        }
        continue;
      }
      text += input.slice(i, j);
      i = j;
      continue;
    }
    if (input.startsWith('}}', i)) {
      const top = stack.pop();
      if (top === undefined) {
        text += '}}';
        i += 2;
        continue;
      }
      // 收尾：最後一個位置參數要先歸進模板，否則會變成模板之前的多餘文字節點
      top.rest.push(text);
      text = '';
      pushText();
      const node: WikiNode = { t: 'tpl', name: top.name, args: top.rest };
      const parent = stack[stack.length - 1];
      if (parent === undefined) root.push(node);
      else parent.rest.push(JSON.stringify(node));
      i += 2;
      continue;
    }
    if (input[i] === '|' && stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top !== undefined) {
        top.rest.push(text);
        text = '';
      }
      i += 1;
      continue;
    }
    text += input[i];
    i += 1;
  }

  // 未閉合的模板：把 stack 內容依序接回
  while (stack.length > 0) {
    const top = stack.pop();
    if (top === undefined) continue;
    text += `{{${top.name}${top.rest.map((r) => `|${r}`).join('')}`;
  }
  pushText();
  return root;
}

/** 未知／已知模板 → 顯示文字（預設取第 1 個位置參數） */
export function templateToText(name: string, arg: string): string {
  const lower = name.toLowerCase();
  if (TEMPLATE_DROP.has(name) || TEMPLATE_DROP.has(lower) || NAV_TEMPLATES.has(lower)) return '';
  void TEMPLATE_KEEP_FIRST_PARAM;
  return arg;
}

function flatten(nodes: WikiNode[], out: WikiNode[], inTable: boolean): void {
  for (const node of nodes) {
    if (node.t === 'text') {
      out.push(node);
      continue;
    }
    const name = node.name ?? '';
    const args = node.args ?? [];
    const lower = name.toLowerCase();
    const first = take(args[0]);
    if (lower === '!') {
      const cell = tokenizeWikitext(first);
      // 表格內「|」分隔的是欄位，用全角空格避免欄位黏在一起
      if (inTable) out.push({ t: 'text', v: FULLWIDTH_SPACE });
      flatten(cell, out, inTable);
      continue;
    }
    if (lower === '!!') {
      const cell = tokenizeWikitext(first);
      out.push({ t: 'text', v: FULLWIDTH_SPACE });
      flatten(cell, out, inTable);
      continue;
    }
    if (lower === '!' || lower === '|-') {
      out.push({ t: 'text', v: '\n' });
      continue;
    }
    if (lower.startsWith('!')) {
      // 表格標題／儲存格
      const rest = [first, ...args.slice(1)].join('|');
      const sep = rest.indexOf('|');
      const content = sep >= 0 ? rest.slice(sep + 1) : rest;
      if (inTable) out.push({ t: 'text', v: FULLWIDTH_SPACE });
      flatten(tokenizeWikitext(content), out, true);
      continue;
    }
    if (lower === '|' || lower === '|-') {
      out.push({ t: 'text', v: '\n' });
      continue;
    }
    if (lower.startsWith('|')) {
      continue; // 儲存格屬性行
    }
    const display = templateToText(name, first);
    if (display !== '') {
      flatten(tokenizeWikitext(display), out, inTable);
    }
  }
}

export interface CleanOptions {
  /** 段落開頭（來源以全角空格縮排）。預設丟棄。 */
  keepLeadingIndent?: boolean;
}

/** 剝掉所有 wiki 標記，回傳純文字（保留換行）。 */
export function cleanWikitext(input: string, opts: CleanOptions = {}): string {
  let s = input;

  // 註解
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  // 被模板包住的不可見內容
  s = s.replace(
    /<(?:noinclude|includeonly|onlyinclude)\b[^>]*>[\s\S]*?<\/(?:noinclude|includeonly|onlyinclude)>/gi,
    '',
  );
  // HTML 標籤
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(
    /<\/?(?:div|span|p|b|i|em|strong|small|big|center|font|sup|sub|u|s|table|tr|td|th|tbody|ref|references|ul|li|ol|dl|dt|dd|h[1-6]|poem|blockquote|nowiki|math|syntaxhighlight|gallery|timeline|imagemap|indicator|templatestyles)\b[^>]*>/gi,
    '',
  );
  // 表格標記
  s = s.replace(/^\{\|[\s\S]*?^\|\}/gm, '');
  // 分類
  s = s.replace(/\[\[Category:[^\]]*\]\]/gi, '');
  s = s.replace(/\[\[分類:[^\]]*\]\]/gi, '');
  // 檔案
  s = s.replace(/\[\[(?:File|Image|檔案|文件)[:：][^\]]*\]\]/gi, '');
  // 內部連結 [[target|display]] / [[target]]
  s = s.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1');
  s = s.replace(/\[\[([^\]]*)\]\]/g, '$1');
  // 外部連結 [url display]
  s = s.replace(/\[(https?:\/\/\S+)\s+([^\]]*)\]/g, '$2');
  s = s.replace(/\[(https?:\/\/[^\s\]]+)\]/g, '');
  // 粗斜體
  s = s.replace(/'''''/g, '');
  s = s.replace(/'''/g, '');
  s = s.replace(/''/g, '');
  // 模板
  const nodes: WikiNode[] = [];
  flatten(tokenizeWikitext(s), nodes, false);
  let out = '';
  for (const node of nodes) out += node.v ?? '';

  // 保險：已知模板此時都已經還原成文字，還留著的 {{…}} 就是解析不了的模板標記，
  // 直接丟掉，不讓 {{ }} 進庫（驗收要求 cleanWikitext 輸出無殘留標記）。
  out = out.replace(/\{\{[\s\S]*?\}\}/g, '');
  out = out.replace(/\{\{|\}\}/g, '');

  // 行內殘留空白
  out = out.replace(/[ \t\u3000]+$/gm, '');
  out = out.replace(/^[ \t]+/gm, '');
  if (opts.keepLeadingIndent !== true) {
    out = out.replace(/^\u3000+/gm, '');
  }
  return out;
}

/**
 * 把清潔後文字切成段落：
 * - 空行只是分隔，不產出段落
 * - 句首 `::`（詩詞縮排）與 `:` 去掉，縮排不當成段落界線
 * - 連續 `::` 詩行合併為一個段落（詩詞是一體）
 * - 段內換行以全角空格連接（契約 §3.1 要求一行一段、段內無換行）
 */
export function splitParagraphs(cleaned: string): string[] {
  const paragraphs: string[] = [];
  let current: string[] = [];

  const flush = (): void => {
    if (current.length === 0) return;
    const joined = current.join(FULLWIDTH_SPACE).replace(/\s+/g, ' ').trim();
    if (joined !== '') paragraphs.push(joined);
    current = [];
  };

  for (const rawLine of cleaned.split('\n')) {
    const isIndented = /^\s*:{1,}/.test(rawLine);
    const line = rawLine.replace(/^\s*:{1,}\s*/, '').replace(/\s+$/, '');
    if (line === '') {
      flush();
      continue;
    }
    if (/^\s*$/.test(line)) {
      flush();
      continue;
    }
    // 跨語言連結（[[en:…]] / [[vi:…]]）清潔後會變成 `en:…` 這種純外文行，
    // 不是正文；先前只在舊的結構化路徑擋掉，這裡才是實際切段的路徑（M7 試譯時發現 28 段漏網）。
    if (isInterlanguageLinkLine(line)) {
      flush();
      continue;
    }
    if (isIndented) {
      current.push(line);
      continue;
    }
    flush();
    current.push(line);
  }
  flush();
  return paragraphs;
}

/** 契約 §3.1 的檔案內容：第 1 行回目行，其後一行一段 */
export function buildChapterFile(title: string, paragraphs: string[]): string {
  return `${[title, ...paragraphs].join('\n')}\n`;
}

/** 從資料行（已清潔）判斷是否為跨語言連結行，如 `[[en:...]]`——清潔後會變成 `en:...` */
export function isInterlanguageLinkLine(line: string): boolean {
  const m = /^([a-z][a-z-]{0,7}):/.exec(line.trim());
  return m !== null && INTERLANG_PREFIXES.has((m[1] ?? '').toLowerCase());
}

// ---------------------------------------------------------------------------
// 純函式：wikitext → 回
// ---------------------------------------------------------------------------

export interface WikiNode {
  t: 'text' | 'tpl';
  /** text */
  v?: string;
  /** tpl */
  name?: string;
  args?: string[];
}

/**
 * 把整頁 wikitext 解析成「回目 + 段落」。
 * 純函式，不觸網，供單測使用。
 */
export function parseChapter(chapterNo: number, wikitext: string, pageTitle = ''): ChapterImport {
  const warnings: ChapterWarnings[] = [];
  const lines = wikitext.replace(/\r\n?/g, '\n').split('\n');

  // 1) 回目
  let title = '';
  let titleNo: number | null = null;
  const contentLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const raw = take(lines[i]);
    const trimmed = raw.trim();
    if (trimmed === '') continue;

    const tplOnly = /^\{\{\s*([^|}]+?)\s*(?:\|[\s\S]*)?\}\}$/.exec(trimmed);
    if (tplOnly !== null) {
      const name = (tplOnly[1] ?? '').toLowerCase();
      if (name === 'novel' || name === 'header' || name === '規頭') {
        const parsed = docTitleFromTemplate(trimmed, chapterNo);
        if (parsed.title !== '') {
          title = parsed.title;
          titleNo = parsed.no;
        }
        continue;
      }
      // 其餘整行模板（Novel-f / PD-old / …）一律丟棄
      continue;
    }

    if (isInterlanguageLinkLine(trimmed)) continue;
    if (/^\{\|/.test(trimmed) || /^\|\}/.test(trimmed)) continue;
    if (/^\[\[(?:Category|分類|File|Image|檔案|文件):/i.test(trimmed)) continue;

    // 純詩詞行 `::…`、正文段落 `\u3000\u3000…`、其他文字行
    contentLines.push(raw);
  }
  if (title === '') {
    const parsed = deriveTitleFallback(contentLines, chapterNo);
    title = parsed.title;
    titleNo = parsed.no;
    // 回目是從正文行推導出來的話，別讓那一行同時留在段落裡（否則會多出一段純回目）
    if (parsed.usedIndex >= 0) contentLines.splice(parsed.usedIndex, 1);
  }

  // 2) 清洗 + 分段
  const cleaned = cleanWikitext(contentLines.join('\n'));
  const paragraphs = splitParagraphs(cleaned);

  // 3) 殘留標記檢查（只在段落內檢查，避免誤報）
  const joins = paragraphs.join('\n');
  if (/\{\{|\}\}/.test(joins)) warnings.push({ code: 'template-left', message: '段落內仍殘留 {{ }} 標記' });
  if (/\[\[|\]\]/.test(joins)) warnings.push({ code: 'link-left', message: '段落內仍殘留 [[ ]] 標記' });
  if (/'''/.test(joins)) warnings.push({ code: 'bold-left', message: "段落內仍殘留 ''' 粗體標記" });
  if (/<[a-z/][^>]*>/i.test(joins)) warnings.push({ code: 'html-left', message: '段落內仍殘留 HTML 標籤' });
  if (/[\u3000]{2,}/.test(joins)) warnings.push({ code: 'indent-left', message: '段落內仍殘留來源縮排空白' });

  // 4) 回數一致性
  if (titleNo === null) {
    warnings.push({ code: 'title-no-unparsed', message: `回目行無法解析回數：${title}` });
  } else if (titleNo !== chapterNo) {
    warnings.push({
      code: 'number-mismatch',
      message: `回目回數（${titleNo}）與檔名回數（${chapterNo}）不一致`,
    });
  }
  // 頁面標題是「三國演義/第001回」（阿拉伯數字），所以兩種寫法都算通過。
  const arabicLabel = `第${String(chapterNo).padStart(3, '0')}回`;
  if (
    pageTitle !== '' &&
    !pageTitle.includes(formatChapterLabel(chapterNo)) &&
    !pageTitle.includes(arabicLabel)
  ) {
    warnings.push({
      code: 'page-title-mismatch',
      message: `頁面標題（${pageTitle}）不含「${formatChapterLabel(chapterNo)}」`,
    });
  }

  return { no: chapterNo, title, paragraphs, wikitextChars: wikitext.length, warnings };
}

function docTitleFromTemplate(trimmedLine: string, chapterNo: number): { no: number | null; title: string } {
  const nodes = tokenizeWikitext(trimmedLine);
  for (const node of nodes) {
    if (node.t !== 'tpl') continue;
    const args = node.args ?? [];
    // {{Novel|書名|回目|上一回|下一回}}：args 不含模板名，所以回目是 args[1]。
    // args[2]/args[3] 是「上一回／下一回」導航欄位（實測 ch1 是「凡例」、ch2 是「第001回」），
    // 只有真的解析出「與本回一致的回數」時才當回目用，否則會把導航值誤當回目。
    const fields = [args[1], args[2], args[3]];
    for (let i = 0; i < fields.length; i += 1) {
      const field = fields[i];
      if (field === undefined || field === '') continue;
      const parsed = parseNovelTitleField(field);
      if (parsed.title === '') continue;
      if (i > 0 && parsed.no !== chapterNo) continue;
      return parsed;
    }
  }
  return { no: null, title: formatChapterLabel(chapterNo) };
}

function deriveTitleFallback(
  lines: string[],
  chapterNo: number,
): { no: number | null; title: string; usedIndex: number } {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const m = /第([〇零一壹二貳貮兩三參叁四肆五伍六陸七八捌九玖十拾百佰千仟萬万\d]+)回/.exec(line);
    if (m === null) continue;
    const parsed = parseNovelTitleField(`第${m[1] ?? ''}回 ${line.slice((m.index ?? 0) + m[0].length)}`);
    if (parsed.title !== '') return { ...parsed, usedIndex: i };
  }
  return { no: null, title: formatChapterLabel(chapterNo), usedIndex: -1 };
}

/** 契約 §3.3 自我校驗：回傳 warning 清單（不中斷） */
export function validateChapter(chapter: ChapterImport): ChapterWarnings[] {
  const warnings: ChapterWarnings[] = [...chapter.warnings];
  const chars = countHanChars(chapter.paragraphs.join(''));
  if (chars < MIN_CHARS) {
    warnings.push({ code: 'chars-too-few', message: `漢字數 ${chars} < ${MIN_CHARS}` });
  } else if (chars > MAX_CHARS) {
    warnings.push({ code: 'chars-too-many', message: `漢字數 ${chars} > ${MAX_CHARS}` });
  }
  if (chapter.paragraphs.length < MIN_PARAGRAPHS) {
    warnings.push({
      code: 'paragraphs-too-few',
      message: `段落數 ${chapter.paragraphs.length} < ${MIN_PARAGRAPHS}`,
    });
  }
  if (!/第[〇零一壹二貳貮兩三參叁四肆五伍六陸七八捌九玖十拾百佰千仟萬万\d]+回/.test(chapter.title)) {
    warnings.push({ code: 'title-malformed', message: `回目行不含「第…回」：${chapter.title}` });
  }
  for (let i = 0; i < chapter.paragraphs.length; i += 1) {
    const text = take(chapter.paragraphs[i]);
    if (/\n/.test(text)) {
      warnings.push({ code: 'paragraph-multiline', message: `第 ${i + 1} 段含換行` });
      break;
    }
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// 抓取與快取
// ---------------------------------------------------------------------------

export function cachePathFor(chapterNo: number): string {
  return `${CACHE_DIR}/${String(chapterNo).padStart(3, '0')}.json`;
}

export function outputPathFor(chapterNo: number): string {
  return `${OUTPUT_DIR}/chapter-${String(chapterNo).padStart(3, '0')}.txt`;
}

export function pageTitleFor(chapterNo: number): string {
  return PAGE_PATTERN.replace('{NNN}', String(chapterNo).padStart(3, '0'));
}

export function apiUrlFor(pageTitle: string): string {
  return `${SOURCE_BASE_URL}/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}&prop=wikitext&format=json&formatversion=2`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface FetchWikitextResult {
  wikitext: string;
  fetchedAt: string;
  attempts: number;
  fromCache: boolean;
}

interface CachePayload {
  page: string;
  fetchedAt: string;
  wikitext: string;
}

async function readCache(chapterNo: number): Promise<CachePayload | null> {
  try {
    const text = await fs.readFile(cachePathFor(chapterNo), 'utf8');
    const json: unknown = JSON.parse(text);
    if (
      typeof json === 'object' &&
      json !== null &&
      'wikitext' in json &&
      typeof (json as { wikitext: unknown }).wikitext === 'string'
    ) {
      const obj = json as { page?: unknown; fetchedAt?: unknown; wikitext: string };
      return {
        page: typeof obj.page === 'string' ? obj.page : pageTitleFor(chapterNo),
        fetchedAt: typeof obj.fetchedAt === 'string' ? obj.fetchedAt : new Date(0).toISOString(),
        wikitext: obj.wikitext,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function writeCache(chapterNo: number, payload: CachePayload): Promise<void> {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(cachePathFor(chapterNo), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

interface FetchOptions {
  force?: boolean;
  offline?: boolean;
}

async function fetchWikitext(
  chapterNo: number,
  opts: FetchOptions,
  state: { lastRequestAt: number },
): Promise<FetchWikitextResult> {
  if (opts.force !== true) {
    const cached = await readCache(chapterNo);
    if (cached !== null) {
      return { wikitext: cached.wikitext, fetchedAt: cached.fetchedAt, attempts: 0, fromCache: true };
    }
  }
  if (opts.offline === true) {
    throw new Error(`--offline 模式缺少快取：${cachePathFor(chapterNo)}`);
  }

  const page = pageTitleFor(chapterNo);
  const url = apiUrlFor(page);
  let lastError = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const since = Date.now() - state.lastRequestAt;
    if (since < REQUEST_INTERVAL_MS) await sleep(REQUEST_INTERVAL_MS - since);
    state.lastRequestAt = Date.now();

    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });
      const body = await res.text();
      if (res.status === 429 || res.status >= 500) {
        lastError = `HTTP ${res.status}: ${body.slice(0, 120).replace(/\s+/g, ' ')}`;
      } else if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${body.slice(0, 120).replace(/\s+/g, ' ')}`);
      } else {
        const json: unknown = JSON.parse(body);
        const parse = (json as { parse?: { wikitext?: unknown } }).parse;
        const wt = parse?.wikitext;
        if (typeof wt !== 'string' || wt === '') {
          throw new Error(`回應缺少 parse.wikitext（${body.slice(0, 120)}）`);
        }
        const fetchedAt = new Date().toISOString();
        await writeCache(chapterNo, { page, fetchedAt, wikitext: wt });
        return { wikitext: wt, fetchedAt, attempts: attempt, fromCache: false };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/HTTP 4\d\d/.test(message) && !/HTTP 429/.test(message)) throw err;
      lastError = message;
    }
    if (attempt < MAX_ATTEMPTS) await sleep(RETRY_BASE_DELAY_MS * attempt);
  }
  throw new Error(`抓取 ${page} 失敗（${MAX_ATTEMPTS} 次）：${lastError}`);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export interface CliOptions {
  chapters: number[];
  onlyMissing: boolean;
  force: boolean;
  offline: boolean;
}

export function parseChapterRange(spec: string): number[] {
  const out: number[] = [];
  for (const part of spec.split(',')) {
    const token = part.trim();
    if (token === '') continue;
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (range !== null) {
      const from = Number.parseInt(range[1] ?? '', 10);
      const to = Number.parseInt(range[2] ?? '', 10);
      if (from > to) throw new Error(`--chapters 範圍顛倒：${token}`);
      for (let n = from; n <= to; n += 1) out.push(n);
      continue;
    }
    if (/^\d+$/.test(token)) {
      out.push(Number.parseInt(token, 10));
      continue;
    }
    throw new Error(`--chapters 格式無法解析：${token}（範例：--chapters 1-20）`);
  }
  const unique = [...new Set(out)].sort((a, b) => a - b);
  for (const n of unique) {
    if (n < FIRST_CHAPTER || n > LAST_CHAPTER) {
      throw new Error(`--chapters 超出 1-${LAST_CHAPTER}：${n}`);
    }
  }
  return unique;
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    chapters: Array.from({ length: LAST_CHAPTER }, (_, i) => i + FIRST_CHAPTER),
    onlyMissing: false,
    force: false,
    offline: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = take(argv[i]);
    if (arg === '--chapters') {
      const value = argv[i + 1];
      if (value === undefined) throw new Error('--chapters 需要參數，例如 --chapters 1-20');
      opts.chapters = parseChapterRange(value);
      i += 1;
    } else if (arg.startsWith('--chapters=')) {
      opts.chapters = parseChapterRange(arg.slice('--chapters='.length));
    } else if (arg === '--only-missing') {
      opts.onlyMissing = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--offline') {
      opts.offline = true;
    } else if (arg === '--help' || arg === '-h') {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`未知參數：${arg}`);
    }
  }
  if (opts.force === true && opts.offline === true) {
    throw new Error('--force 與 --offline 互斥：--force 會略過快取，--offline 只讀快取');
  }
  return opts;
}

function printUsage(): void {
  console.log(
    [
      '用法：pnpm import:source [--chapters 1-20] [--only-missing] [--force] [--offline]',
      '  --chapters <spec>  只處理指定回（1-20 / 3 / 1-5,9），預設 1-120',
      '  --only-missing     已存在且非空的 chapter-*.txt 跳過',
      '  --force            忽略快取，重新抓取',
      '  --offline          只用快取，缺快取即報錯',
    ].join('\n'),
  );
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function fileHasContent(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

async function run(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  if (opts.offline !== true) await fs.mkdir(CACHE_DIR, { recursive: true });

  const startedAt = new Date();
  const entries: ChapterReportEntry[] = [];
  const fetchState = { lastRequestAt: 0 };
  const fetchedAtList: string[] = [];
  let failed = 0;
  let skipped = 0;
  let fromCache = 0;
  let downloaded = 0;

  // 只跑指定回時，報告合併既有 import-report.json 的其餘記錄
  const previous = await readPreviousReport();
  const previousByNo = new Map<number, ChapterReportEntry>();
  for (const entry of previous?.chapters ?? []) previousByNo.set(entry.no, entry);
  const previousSource = previous?.source;

  console.log(`[import:source] 開始：${opts.chapters.length} 回（${startedAt.toISOString()}）`);
  if (previousSource !== undefined && previousSource.fetchedAt !== '') {
    fetchedAtList.push(previousSource.fetchedAt);
  }

  for (const no of opts.chapters) {
    const outPath = outputPathFor(no);
    if (opts.onlyMissing && (await fileHasContent(outPath))) {
      const kept = previousByNo.get(no);
      if (kept !== undefined) {
        entries.push(kept);
      } else {
        entries.push({
          no,
          title: '',
          chars: 0,
          paragraphs: 0,
          wikitextChars: 0,
          warnings: ['skipped-existing-file'],
        });
      }
      skipped += 1;
      continue;
    }

    try {
      const result = await fetchWikitext(no, opts, fetchState);
      if (result.fromCache) fromCache += 1;
      else downloaded += 1;
      if (result.fetchedAt !== '') fetchedAtList.push(result.fetchedAt);

      const chapter = parseChapter(no, result.wikitext, pageTitleFor(no));
      const warnings = validateChapter(chapter);
      const chars = countHanChars(chapter.paragraphs.join(''));
      const fileText = buildChapterFile(chapter.title, chapter.paragraphs);
      await fs.writeFile(outPath, fileText, 'utf8');

      entries.push({
        no,
        title: chapter.title,
        chars,
        paragraphs: chapter.paragraphs.length,
        wikitextChars: chapter.wikitextChars,
        warnings: warnings.map((w) => `${w.code}: ${w.message}`),
      });
      const flag = result.fromCache ? 'cache' : `net x${result.attempts}`;
      const warn = warnings.length > 0 ? ` ⚠ ${warnings.length}` : '';
      console.log(
        `[import:source] 第 ${String(no).padStart(3, '0')} 回 · ${chars} 字 / ${chapter.paragraphs.length} 段 · ${flag}${warn}`,
      );
    } catch (err) {
      failed += 1;
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[import:source] 第 ${String(no).padStart(3, '0')} 回 失敗：${message}`);
      entries.push({
        no,
        title: '',
        chars: 0,
        paragraphs: 0,
        wikitextChars: 0,
        warnings: [`fetch-failed: ${message}`],
      });
      const kept = previousByNo.get(no);
      if (kept !== undefined && kept.chars > 0 && (await fileHasContent(outPath))) {
        entries[entries.length - 1] = kept;
      }
    }
  }

  // 合併既有記錄（只跑部分回時，報告仍覆蓋 120 回）
  const merged = new Map<number, ChapterReportEntry>();
  for (const entry of previousByNo.values()) merged.set(entry.no, entry);
  for (const entry of entries) merged.set(entry.no, entry);

  const ordered = [...merged.values()]
    .filter((entry) => entry.chars > 0 || entry.warnings.length > 0)
    .sort((a, b) => a.no - b.no);

  const totals = {
    chapters: ordered.length,
    chars: ordered.reduce((sum, e) => sum + e.chars, 0),
    paragraphs: ordered.reduce((sum, e) => sum + e.paragraphs, 0),
    warnings: ordered.reduce((sum, e) => sum + e.warnings.length, 0),
  };

  const report: ImportReport = {
    generatedAt: new Date().toISOString(),
    source: {
      name: SOURCE_NAME,
      pagePattern: PAGE_PATTERN,
      baseUrl: SOURCE_BASE_URL,
      license: SOURCE_LICENSE,
      fetchedAt: fetchedAtList.length > 0 ? fetchedAtList.reduce((a, b) => (a < b ? a : b)) : '',
    },
    chapters: ordered,
    totals,
  };
  await fs.writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const withWarnings = ordered.filter((e) => e.warnings.length > 0);
  console.log('');
  console.log('[import:source] 完成');
  console.log(
    `  回數：${totals.chapters}（本次處理 ${opts.chapters.length}，跳過 ${skipped}，失敗 ${failed}）`,
  );
  console.log(`  來源：快取 ${fromCache} 回 / 新抓 ${downloaded} 回`);
  console.log(
    `  總漢字：${totals.chars}\u3000總段落：${totals.paragraphs}\u3000warnings：${totals.warnings}`,
  );
  console.log(`  報告：${REPORT_PATH}`);
  if (withWarnings.length > 0) {
    console.log(`  ${withWarnings.length} 回有 warnings：`);
    for (const entry of withWarnings) {
      for (const w of entry.warnings) console.log(`    第 ${String(entry.no).padStart(3, '0')} 回 · ${w}`);
    }
  } else {
    console.log('  沒有任何 warnings');
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

async function readPreviousReport(): Promise<ImportReport | null> {
  try {
    const text = await fs.readFile(REPORT_PATH, 'utf8');
    const json: unknown = JSON.parse(text);
    if (typeof json === 'object' && json !== null && 'chapters' in json) {
      return json as ImportReport;
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 入口（只有直接執行時才跑；被 import 時只暴露純函式給測試）
// ---------------------------------------------------------------------------

const invokedPath = path
  .resolve(process.argv[1] ?? '')
  .replace(/\\/g, '/')
  .toLowerCase();
const modulePath = decodeURIComponent(new URL(import.meta.url).pathname)
  .replace(/^\//, '')
  .replace(/\\/g, '/')
  .toLowerCase();

if (invokedPath !== '' && invokedPath === modulePath) {
  await run();
}
