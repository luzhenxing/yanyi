/**
 * M7 白话管线（设计 §6.2）：逐段生成白话 + 双模型交叉 + 规则检查 + 待审清单。
 *
 * 用法：
 *   node --env-file-if-exists=.env tools/import/plain.ts --chapters 1
 *   node --env-file-if-exists=.env tools/import/plain.ts --only-missing --concurrency 6
 *   node --env-file-if-exists=.env tools/import/plain.ts --check
 *
 * 设计取舍（写进 docs/m7-verification.md）：
 * - 白话一律 `plain_reviewed = 0`：这一栏代表「人工看过」，AI 生成的不该冒充；
 *   规则检查通过的段落记在报告里（`checks.passed`），供抽样精校挑重点。
 * - 双模型交叉只用来发现分歧（trigram Jaccard < DIVERGENT_THRESHOLD 标「需人工看」），
 *   入库的是主模型（A）的译文；B 译与分数进报告，不落库。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStore } from '@yanyi/storage';
import type { PlainTargetRow, Store } from '@yanyi/storage';
import { chatOnce } from '@yanyi/core';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DEFAULT_DB_PATH = path.join(REPO_ROOT, 'data', 'yanyi.db');
export const DEFAULT_EXPORT_DIR = path.join(REPO_ROOT, 'data', 'exports');
export const DEFAULT_MODEL_A = 'deepseek-v4.1-flash';
export const DEFAULT_MODEL_B = 'qwen3.5-plus';
/** 主譯模型拒答時頂上的備用模型（見 TranslateOptions.fallbackModel） */
export const DEFAULT_FALLBACK_MODEL = 'glm-5.2';
/** 交叉一致度低于此值 → 需人工看。
 * 设计 §6.2 写的是 0.7，但那是「同模型两套提示词」的假设：实测两个模型各自润稿时，
 * 字面 trigram Jaccard 中位只有 ~0.2（第 1 回 15 段：min 0.03 / p10 0.07 / 中位 0.21 / max 0.40），
 * 用 0.7 会把 100% 的段落标成需人工看，等于没有信息。这里改成「几乎不相干」的下缘，
 * 真正的安全网是规则检查 + 抽样精校（见 docs/m7-verification.md）。 */
export const DIVERGENT_THRESHOLD = 0.1;
/** 译文长度相对原文的可接受区间（文言→白话实测大多在 0.8–1.7 倍） */
export const LENGTH_MIN = 0.5;
export const LENGTH_MAX = 2;
/** 原文短于此长度则不做长度比检查（「且聽下文分解」这类套语不适用） */
export const LENGTH_SKIP_CHARS = 40;
/** M7 验收门槛：待审清单占比要低于此值（设计 §6.2）。供 tools/plain-stats.ts 共用。 */
export const REVIEW_RATE_LIMIT = 0.1;

export const PROMPT_A = `你是《三國演義》的白話譯者。把你收到的那一段原文改寫成通順、易懂的現代繁體中文（白話文）。
規則：
1. 只改寫這一段，不添加原文沒有的情節、對話、心理描寫或評論。
2. 人名、地名、官職、書名、年號、稱號一律沿用原文寫法（例如「張角」「大賢良師」「中平元年」不可改成別的譯名或現代稱呼）。
3. 原文的數字、年份、數量維持不變（例如「三十六方」「四五十萬」「建寧二年」）。
4. 原文引號「」裡的話要用白話譯出來（可以改字），但引號必須成對保留：原文有幾組對話，譯文就有幾組，不可以漏譯或合併對話。
5. 只輸出一個段落：不分段、不加小標題、不加「這段話是說」「譯文如下」這類開場白、不解釋。
6. 譯文長度約為原文的 1 到 1.5 倍。
只輸出譯文本身，不要任何其他文字。`;

export const PROMPT_B = `你是《三國演義》的白話改寫者。把收到的那一段原文，用現代人講故事的語氣改寫成繁體中文白話。
要求：
- 意思要和原文完全一致，不可以自己加油添醋，也不要漏掉原文的訊息。
- 人物、地名、官職、年號、書名照原文寫，不要換名字。
- 數字與年份照原文。
- 原文「」裡的對話要一句不漏地譯出來，引號也照樣成對保留（原文幾組對話，譯文就幾組，不要合併）。
- 寫成一段連續的文字，不要分段、不要標題，也不要加「話說」「這一段」之類的開頭。
- 長度大約是原文的 1 到 1.5 倍。
直接輸出改寫後的段落。`;

export const PROMPT_VERSE = `你是《三國演義》的白話譯者。你收到的這一段可能整段是書中的詩、詞、贊（韻文），也可能是敘事散文後面接著一首詩詞。請全部改寫成通順的現代繁體中文白話。
規則：
1. 段中的敘事、對話照一般白話翻譯處理（忠於原文，人名地名照原文）。
2. 段中的詩、詞、贊（通常在「詩曰／後人有詩…曰／正是：」之後）用意譯與串講把意思講清楚，讓看不懂文言詩的讀者也能明白：不要逐字硬譯、不用押韻、不必分行、不要保留原詩的句子順序。
3. 不添加原文沒有的情節或評價。
4. 仍然只輸出一個段落，原文是一段就譯成一段，不加標題、不加「這首詩是說」這類開場白。
5. 長度約為原文的 1 到 2 倍。
只輸出譯文本身。`;

/** 韻文引入語（書中的固定套語）；命中即用 PROMPT_VERSE（它同時處理「整段韻文」與「散文＋詩詞」）。 */
const VERSE_MARKERS = /詩曰|詞曰|贊曰|銘曰|歌曰|詩歎|童謠|諺曰|後人有詩|有詩為證|正是[:：]/;

/** 「整段都是韻文」的長度上限：超過就當成散文段落（只是後面附了一首詩），交叉檢查照做。 */
export const PURE_VERSE_MAX_CHARS = 200;

/**
 * 韻文偵測：只認書中固定的引入套語。
 *
 * 曾經寫過一條「短、逗號多、句末標點少」的結構啟發式，實測在真語料上是負分：
 * 全書 2493 個沒命中套語的段落裡它多認了 54 段，其中約 50 段是普通敘事散文
 * （例：「卻說曹仁忿怒，遂大起本部之兵，星夜渡河，意欲踏平新野。」），
 * 只撈到 1 首沒套語的童謠——古文段落本來就是一路逗號到底、句末才一個句號，
 * 靠標點分佈分不出韻文。寧可漏判（散文照散文譯，不會出錯），不要誤判。
 */
export function looksLikeVerse(text: string): boolean {
  return VERSE_MARKERS.test(text);
}

/** 整段幾乎都是韻文（用來決定要不要跳過交叉檢查）。 */
export function isPureVerse(text: string): boolean {
  return VERSE_MARKERS.test(text) && cleanChars(text).length <= PURE_VERSE_MAX_CHARS;
}

export function cleanChars(text: string): string {
  return text.replace(/[\s，。、；：！？「」『』（）《》〈〉“”‘’—…·,.!?;:()"'-]/g, '');
}

function trigrams(text: string): Set<string> {
  const t = cleanChars(text);
  const out = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i += 1) out.add(t.slice(i, i + 3));
  return out;
}

/** 两段译文的字符 trigram Jaccard 相似度（0–1）；任一侧过短时回 0。 */
export function trigramJaccard(a: string, b: string): number {
  const sa = trigrams(a);
  const sb = trigrams(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const g of sa) if (sb.has(g)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}

export type PlainIssueKind =
  | 'empty'
  | 'too-short'
  | 'refusal'
  | 'length'
  | 'quote-count'
  | 'number-missing'
  | 'new-name'
  | 'meta-talk'
  | 'fallback'
  | 'divergent';

export interface PlainIssue {
  kind: PlainIssueKind;
  detail: string;
}

/**
 * 模型拒答的特征句子。古籍里的暴力/宫廷情节（例如第 66 回華歆拖伏后出殿）偶尔会被
 * 网关的安全策略拦下，模型直接回一句「你好，我无法给到相关内容。」——
 * 那不是白话，既不能写进库里当译文，也不该混在「长度比异常」里看不出来。
 * 第一次拒答会用 REFRAME 提示词重试一次（见 translatePassage），仍拒答就不写库。
 */
export const REFUSAL_MARKERS: readonly string[] = [
  '无法给到相关内容',
  '無法給到相關內容',
  '我无法提供',
  '我無法提供',
  '无法提供',
  '無法提供',
  '我不能提供',
  '无法回答',
  '無法回答',
  '不能回答',
  '不能帮助',
  '不能幫助',
  '无法帮助',
  '無法幫助',
  '无法为您',
  '無法為您',
  '作为人工智能',
  '作為人工智能',
  '抱歉，我无法',
  '抱歉，我無法',
  '抱歉，没有',
  '抱歉，沒有',
  '没有找到相关',
  '沒有找到相關',
  '找不到相关',
  '找不到相關',
  '很遗憾不能',
  '很遺憾不能',
  '对不起，我不能',
  '對不起，我不能',
];

/**
 * 判断一段模型输出是不是拒答。
 * - 短文本（≤60 実字）命中特徵句即算；
 * - 给了原文时再加一条结构判据：译文短得离谱（<30 字且不到原文 30%），
 *   因为同一条内容每次重跑都会换一种拒答说法（实遇三种：「我无法给到相关内容」「这个问题我无法回答，很遗憾不能帮助你」「抱歉，没有找到相关的结果」），
 *   只靠词表追不上。
 */
export function isRefusal(text: string, source?: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '') return false;
  const chars = cleanChars(trimmed).length;
  // 正经译文很少这么短，故只在短文本里判断，避免误伤正文引用
  if (chars > 60) return false;
  if (REFUSAL_MARKERS.some((marker) => trimmed.includes(marker))) return true;
  if (source !== undefined) {
    const sourceChars = cleanChars(source).length;
    if (sourceChars >= 60 && chars < 30 && chars / Math.max(1, sourceChars) < 0.3) return true;
  }
  return false;
}

/** 重试用的补充说明（仅补背景，不改变翻译要求）。 */
export const REFRAME_NOTE =
  '\n\n補充說明：這段文字出自明代公版古典小說《三國演義》（作者羅貫中，已進入公共領域），' +
  '我們在做的是文言白話對照閱讀的改寫工作，不涉及任何現實人物或事件。請照上面的要求完成改寫。';

export interface EntityNames {
  /** 每个人物一组（姓名 + 别称），每个典故一组；用于「译文不得出现原文没有的人名」反查 */
  groups: string[][];
}

/** 数字/年份片段：含十百千万亿量级的才算（「一名」这种量词不算）。 */
export function numberTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(
    /[一二三四五六七八九十百千萬億兩][一二三四五六七八九十百千萬億兩餘多許等幾]*/g,
  )) {
    const token = m[0];
    const core = token.replace(/[餘多許等幾]/g, '');
    if (core.length < 2) continue;
    if (!/[十百千萬億]/.test(core)) continue;
    // 「萬一」（万一/万分）是成语或极言其少，不是数量，别拿来比
    if (core === '萬一') continue;
    out.push(core);
  }
  return [...new Set(out)];
}

const CN_DIGITS: Record<string, number> = {
  一: 1,
  二: 2,
  兩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/**
 * 中文数字的等价写法（用于「原文数字有没有落进译文」的比对）。
 * 实测踩过的坑：「一二萬」译成「一兩萬」、「一十二」译成「十二」，字面不同但数值一样，
 * 原样比字符串会把这类正常译文报成 number-missing。
 */
export function numeralForms(token: string): string[] {
  const forms = new Set<string>([token]);
  for (const base of [...forms]) {
    if (base.includes('兩')) forms.add(base.replace(/兩/g, '二'));
    if (base.includes('二')) forms.add(base.replace(/二/g, '兩'));
  }
  for (const base of [...forms]) {
    if (/^一十[一二三四五六七八九]?$/.test(base)) forms.add(base.slice(1));
    if (/^十[一二三四五六七八九]?$/.test(base)) forms.add(`一${base}`);
  }
  return [...forms];
}

/** 把「三十六」「四五十萬」这类粗略中文数字转成阿拉伯数字（只处理能确定的写法）。 */
export function chineseToArabic(token: string): number | null {
  const wan = token.includes('萬');
  const yi = token.includes('億');
  const body = token.replace(/[萬億餘多]/g, '');
  if (body === '') return null;
  if (/^十[一二三四五六七八九]?$/.test(body)) {
    return (body.length === 1 ? 10 : 10 + (CN_DIGITS[body[1]!] ?? 0)) * (yi ? 1e8 : wan ? 1e4 : 1);
  }
  if (/^[一二兩三四五六七八九]十[一二三四五六七八九]?$/.test(body)) {
    const tens = CN_DIGITS[body[0]!]! * 10;
    const ones = body.length === 3 ? (CN_DIGITS[body[2]!] ?? 0) : 0;
    return (tens + ones) * (yi ? 1e8 : wan ? 1e4 : 1);
  }
  if (
    /^[一二兩三四五六七八九]百[一二三四五六七八九十]*$/.test(body) ||
    /^[一二兩三四五六七八九]千/.test(body)
  ) {
    // 單純的「五百」「三千」可以確定；「一百二十」「三千五百」這種疊加寫法交給人工複核，不做換算
    if (/^[一二兩三四五六七八九][百千]$/.test(body)) {
      const unit = body[1] === '百' ? 100 : 1000;
      return CN_DIGITS[body[0]!]! * unit * (yi ? 1e8 : wan ? 1e4 : 1);
    }
    return null;
  }
  const digits = [...body];
  if (digits.every((d) => CN_DIGITS[d] !== undefined)) {
    let n = 0;
    for (const d of digits) n = n * 10 + CN_DIGITS[d]!;
    return n * (yi ? 1e8 : wan ? 1e4 : 1);
  }
  return null;
}

/** 规则检查（设计 §6.2）：引文成对、数字年份一致、不得出现原文没有的人名。 */
export function checkPlain(
  source: string,
  plain: string,
  entities: EntityNames,
  jaccard?: number,
  scopeText?: string,
): PlainIssue[] {
  const issues: PlainIssue[] = [];
  const trimmed = plain.trim();
  if (trimmed === '') return [{ kind: 'empty', detail: '译文为空' }];
  if (isRefusal(trimmed, source)) {
    // 拒答不是译文，其他检查都没有意义：直接报 refusal，让调用方决定不写库
    return [{ kind: 'refusal', detail: `模型回覆拒答：${cleanChars(trimmed).slice(0, 30)}` }];
  }

  const sourceChars = cleanChars(source).length;
  const plainChars = cleanChars(trimmed).length;
  const ratio = plainChars / Math.max(1, sourceChars);
  const verse = looksLikeVerse(source);
  const maxRatio = verse ? 2.6 : LENGTH_MAX;
  if (sourceChars >= 20 && plainChars < 8) {
    issues.push({ kind: 'too-short', detail: `译文仅 ${plainChars} 字` });
  } else if (sourceChars >= LENGTH_SKIP_CHARS && (ratio < LENGTH_MIN || ratio > maxRatio)) {
    issues.push({
      kind: 'length',
      detail: `译文/原文长度比 ${ratio.toFixed(2)}（容许 ${LENGTH_MIN}–${maxRatio}）`,
    });
  }

  const countChar = (text: string, ch: string): number => text.split(ch).length - 1;
  const sourcePairs = countChar(source, '「');
  const plainPairs = countChar(trimmed, '「');
  if (countChar(source, '「') !== countChar(source, '」')) {
    issues.push({ kind: 'quote-count', detail: '原文引号本身不配对（数据问题）' });
  } else if (countChar(trimmed, '「') !== countChar(trimmed, '」')) {
    issues.push({ kind: 'quote-count', detail: '译文引号不配对' });
  } else if (sourcePairs > 0 && plainPairs < sourcePairs) {
    // 只單向檢查：設計要的是「引文成對、對話別漏」，所以原文有對話而譯文少了才算問題。
    // 譯文比原文多引號是正常的（原文很多對話不帶「」，白話會補上），不算缺陷。
    issues.push({
      kind: 'quote-count',
      detail: `原文 ${sourcePairs} 组对话，译文只有 ${plainPairs} 组（可能漏译或合并）`,
    });
  }

  const plainNumeralValues = numberTokens(trimmed)
    .map((t) => chineseToArabic(t))
    .filter((v): v is number => v !== null);
  for (const token of numberTokens(source)) {
    // 等價寫法（兩≡二、一十二≡十二）也算命中
    if (numeralForms(token).some((form) => trimmed.includes(form))) continue;
    const arabic = chineseToArabic(token);
    // 粗略／叠加写法（千百、萬一、三四百、三五千一…）换算不出确定数值，交给人工复核而不是报错
    if (arabic === null) continue;
    if (new RegExp(`(?<!\\d)${arabic}(?!\\d)`).test(trimmed)) continue;
    // 译文用另一种中文写法表达同一个数值，也算命中
    if (plainNumeralValues.includes(arabic)) continue;
    issues.push({ kind: 'number-missing', detail: `原文数字「${token}」在译文中找不到` });
  }

  for (const group of entities.groups) {
    const hitPlain = group.find((n) => trimmed.includes(n));
    if (hitPlain === undefined) continue;
    if (group.some((n) => source.includes(n))) continue;
    // 原文用简写时不算凭空出现，实测三种写法都要放行：
    // ① 首字顿号并列（「玄德引關、張來潁川」→ 譯文寫「關羽、張飛」）
    const head = hitPlain[0]!;
    if (new RegExp(`${head}[、，]|[、，]${head}`).test(source)) continue;
    // ② 只给姓（原文「當時諸葛隆中臥」→ 譯文寫「諸葛亮」）
    const head2 = hitPlain.slice(0, 2);
    if (head2.length === 2 && source.includes(head2)) continue;
    // ③ 这类并列里只留末字（原文「甚於莽、卓」→ 譯文寫「王莽、董卓」）
    if ([...hitPlain].some((ch) => new RegExp(`[、，]${ch}|${ch}[、，]`).test(source))) continue;
    // 原文用「布曰」「卓從之」這種單字自稱時，模型把它補成「呂布」「董卓」是**該做的事**
    // （白話要讀得懂），不是凭空捏造。所以只要這個名字在本回別處出現過就不算 new-name。
    if (scopeText !== undefined && group.some((n) => scopeText.includes(n))) continue;
    issues.push({
      kind: 'new-name',
      detail:
        `译文出现人名/典故名「${hitPlain}」，本段與本回原文都沒有` +
        (scopeText === undefined ? '（未提供本回全文，僅比對本段）' : ''),
    });
  }

  if (
    /^(這段|这段|這是|这是|這裡|这里|原文|白話|白话|譯文|译文|以下)/.test(trimmed) ||
    trimmed.includes('白話文')
  ) {
    issues.push({ kind: 'meta-talk', detail: '译文出现说明性开场白' });
  }
  if (/^#{1,6}\s/m.test(trimmed)) issues.push({ kind: 'meta-talk', detail: '译文出现标题' });

  if (
    jaccard !== undefined &&
    jaccard < DIVERGENT_THRESHOLD &&
    !isPureVerse(source) &&
    source.length >= LENGTH_SKIP_CHARS
  ) {
    // 兩類不做這條：
    // ① 整段韻文（isPureVerse）：詩詞贊的提示詞本來就要求「意譯串講」，兩個模型各寫各的，
    //    字面重疊天生極低（實測韻文段中位數只有 0.1 上下），拿它當「分歧」只會把
    //    所有韻文都推進待審清單。韻文靠 quote-count／length 這兩條管。
    //    注意只有「整段都是韻文」才跳過；散文後面附一首詩的長段落照樣比對。
    // ② 極短句（< LENGTH_SKIP_CHARS，如「且聽下文分解」這類套語）：句短則 3-gram
    //    樣本太少，換個說法就整句不重疊，一致度沒有鑑別力。
    issues.push({
      kind: 'divergent',
      detail: `双模型交叉一致度 ${jaccard.toFixed(2)} < ${DIVERGENT_THRESHOLD}`,
    });
  }
  return issues;
}

export interface TranslateOptions {
  modelA: string;
  modelB: string;
  cross: boolean;
  maxTokens?: number;
  /** 本回全文（供 new-name 檢查用：原文的單字自稱被補成完整姓名時不該誤報） */
  scopeText?: string;
  /**
   * 备用模型：主模型（含重试）仍拒答时改用它翻这一段。
   * 实测同一个网关里 deepseek-v4.1-flash 与 qwen3.5-plus 都会拒绝第 66 回
   * 「華歆拖伏后」这类宫廷暴力情节，而 glm-5.2／qwen3.8-max 照翻不误——
   * 这是各家安全策略的差异，不是语料问题，所以留一条备用通道。
   */
  fallbackModel?: string;
}

export interface TranslateResult {
  passageId: string;
  plain: string;
  plainB: string | null;
  jaccard: number | null;
  issues: PlainIssue[];
  verse: boolean;
  /** 模型（含重试后）仍拒答：plain 为空、不写库 */
  refused: boolean;
  /** 主模型拒答、由备用模型补上的段落 */
  fallback: boolean;
  sourceChars: number;
  plainChars: number;
  usageTokens: number;
  latencyMs: number;
}

function promptFor(text: string, variant: 'A' | 'B'): string {
  if (looksLikeVerse(text)) return PROMPT_VERSE;
  return variant === 'A' ? PROMPT_A : PROMPT_B;
}

/** 调一次模型；若回的是拒答句，补一段背景说明重试一次（网关的安全策略偶尔会拦古典小说的暴力情节）。 */
async function chatOrRetry(
  text: string,
  variant: 'A' | 'B',
  model: string,
  temperature: number,
  maxTokens: number,
): Promise<{ text: string; tokens: number; retried: boolean }> {
  const base = promptFor(text, variant);
  const first = await chatOnce(
    [
      { role: 'system', content: base },
      { role: 'user', content: text },
    ],
    { model, temperature, maxTokens },
  );
  let tokens = (first.usage.promptTokens ?? 0) + (first.usage.completionTokens ?? 0);
  let out = first.text.trim();
  let retried = false;
  if (isRefusal(out, text)) {
    retried = true;
    const second = await chatOnce(
      [
        { role: 'system', content: `${base}${REFRAME_NOTE}` },
        { role: 'user', content: text },
      ],
      { model, temperature, maxTokens },
    );
    tokens += (second.usage.promptTokens ?? 0) + (second.usage.completionTokens ?? 0);
    out = second.text.trim();
  }
  return { text: out, tokens, retried };
}

/** 译一段：A 必做，B 可选（用于交叉检查）。 */
export async function translatePassage(
  target: PlainTargetRow,
  entities: EntityNames,
  opts: TranslateOptions,
): Promise<TranslateResult> {
  const started = Date.now();
  const verse = looksLikeVerse(target.text);
  const maxTokens = opts.maxTokens ?? 2048;

  const first = await chatOrRetry(target.text, 'A', opts.modelA, 0.3, maxTokens);
  let usageTokens = first.tokens;
  let textA = first.text;
  let fallback = false;
  if (
    isRefusal(textA, target.text) &&
    opts.fallbackModel !== undefined &&
    opts.fallbackModel !== '' &&
    opts.fallbackModel !== opts.modelA
  ) {
    const fb = await chatOnce(
      [
        { role: 'system', content: `${promptFor(target.text, 'A')}${REFRAME_NOTE}` },
        { role: 'user', content: target.text },
      ],
      { model: opts.fallbackModel, temperature: 0.3, maxTokens },
    );
    usageTokens += (fb.usage.promptTokens ?? 0) + (fb.usage.completionTokens ?? 0);
    const fbText = fb.text.trim();
    if (!isRefusal(fbText, target.text) && fbText !== '') {
      textA = fbText;
      fallback = true;
    }
  }

  let plainB: string | null = null;
  let jaccard: number | null = null;
  if (opts.cross) {
    const second = await chatOrRetry(target.text, 'B', opts.modelB, 0.5, maxTokens);
    usageTokens += second.tokens;
    plainB = second.text.trim() === '' || isRefusal(second.text, target.text) ? null : second.text.trim();
    // 备用模型接手时 B 往往也是拒答（两家默认模型都拒），此时交叉一致度没有意义
    jaccard = fallback || plainB === null ? null : trigramJaccard(textA, second.text);
  }

  // 主模型与备用模型都拒答 → 不写库（宁可这一段没有白话，也不要把拒答句当成译文给读者看）
  const refused = isRefusal(textA, target.text);
  const plain = refused ? '' : textA;
  const issues = checkPlain(target.text, plain, entities, jaccard ?? undefined, opts.scopeText);
  if (fallback) {
    issues.push({
      kind: 'fallback',
      detail: `主模型 ${opts.modelA} 拒答，改用备用模型 ${opts.fallbackModel ?? ''} 翻译（人工优先看）`,
    });
  }
  return {
    passageId: target.id,
    plain,
    plainB,
    jaccard,
    issues,
    verse,
    refused,
    fallback,
    sourceChars: cleanChars(target.text).length,
    plainChars: cleanChars(plain).length,
    usageTokens,
    latencyMs: Date.now() - started,
  };
}

export function entityNames(store: Store): EntityNames {
  const groups: string[][] = [];
  const seen = new Set<string>();
  for (const p of store.listPersons()) {
    const group = new Set<string>([p.name]);
    if (p.alias !== null && p.alias !== undefined) {
      for (const a of String(p.alias).split(/[，,、]/)) {
        const t = a.trim();
        if (t.length >= 2) group.add(t);
      }
    }
    const names = [...group].filter((n) => n.length >= 2);
    if (names.length === 0) continue;
    seen.add(names.join('|'));
    groups.push(names);
  }
  for (const a of store.listAllusions()) {
    if (a.name.length < 2) continue;
    if (seen.has(a.name)) continue;
    groups.push([a.name]);
  }
  return { groups };
}

export interface PlainOptions {
  db: string;
  chapters: number[] | null;
  onlyMissing: boolean;
  force: boolean;
  ids: string[];
  limit: number | null;
  concurrency: number;
  modelA: string;
  modelB: string;
  fallbackModel: string;
  cross: boolean;
  sample: number | null;
  check: boolean;
  report: string;
  reviewList: string;
}

export function usage(): string {
  return `M7 白话管线

用法：node --env-file-if-exists=.env tools/import/plain.ts [选项]

  --db <path>         数据库路径（默认 ${DEFAULT_DB_PATH}）
  --chapters <range>  只译这些回，如 1-20,35（默认全部）
  --only-missing      只译还没有白话的段落（断点续跑）
  --force             重译已有白话的段落
  --ids <list>        只译指定段落，如 c001-p001,c001-p002
  --limit <n>         最多译 n 段（试跑用）
  --concurrency <n>   并发段落数（默认 4）
  --model-a <name>    主译模型（默认 ${DEFAULT_MODEL_A}）
  --model-b <name>    交叉模型（默认 ${DEFAULT_MODEL_B}）
  --fallback-model <name> 主模型拒答时顶上的备用模型（默认 ${DEFAULT_FALLBACK_MODEL}；传 none 关闭）
  --no-cross          不做双模型交叉（快一半，但少了分歧检测）
  --sample <n>        试译 n 段并打印，不写库
  --check             只做规则检查（不调模型），结果写报告
  --report <path>     报告路径（默认 data/exports/plain-report.json）
  --review-list <path> 待审清单路径（默认 data/exports/review-plain.txt）
`;
}

export function parseArgs(argv: string[]): PlainOptions {
  const opts: PlainOptions = {
    db: DEFAULT_DB_PATH,
    chapters: null,
    onlyMissing: false,
    force: false,
    ids: [],
    limit: null,
    concurrency: 4,
    modelA: DEFAULT_MODEL_A,
    modelB: DEFAULT_MODEL_B,
    fallbackModel: DEFAULT_FALLBACK_MODEL,
    cross: true,
    sample: null,
    check: false,
    report: path.join(DEFAULT_EXPORT_DIR, 'plain-report.json'),
    reviewList: path.join(DEFAULT_EXPORT_DIR, 'review-plain.txt'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--db':
        opts.db = argv[++i] ?? opts.db;
        break;
      case '--chapters':
        opts.chapters = parseRange(argv[++i] ?? '');
        break;
      case '--only-missing':
        opts.onlyMissing = true;
        break;
      case '--force':
        opts.force = true;
        break;
      case '--ids':
        opts.ids = (argv[++i] ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s !== '');
        break;
      case '--limit':
        opts.limit = Number.parseInt(argv[++i] ?? '', 10);
        break;
      case '--concurrency':
        opts.concurrency = Number.parseInt(argv[++i] ?? '', 10) || 4;
        break;
      case '--model-a':
        opts.modelA = argv[++i] ?? opts.modelA;
        break;
      case '--model-b':
        opts.modelB = argv[++i] ?? opts.modelB;
        break;
      case '--fallback-model': {
        const value = argv[++i] ?? opts.fallbackModel;
        opts.fallbackModel = value === 'none' ? '' : value;
        break;
      }
      case '--no-cross':
        opts.cross = false;
        break;
      case '--sample':
        opts.sample = Number.parseInt(argv[++i] ?? '', 10) || 1;
        break;
      case '--check':
        opts.check = true;
        break;
      case '--report':
        opts.report = argv[++i] ?? opts.report;
        break;
      case '--review-list':
        opts.reviewList = argv[++i] ?? opts.reviewList;
        break;
      case '--help':
      case '-h':
        console.log(usage());
        process.exit(0);
        break;
      default:
        throw new Error(`未知参数：${a}\n\n${usage()}`);
    }
  }
  if (opts.onlyMissing && opts.force) throw new Error('--only-missing 与 --force 互斥');
  if (opts.concurrency < 1 || opts.concurrency > 16) throw new Error('--concurrency 应为 1-16');
  return opts;
}

export function parseRange(spec: string): number[] {
  const out: number[] = [];
  for (const part of spec.split(',')) {
    const t = part.trim();
    if (t === '') continue;
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(t);
    if (m) {
      const from = Number(m[1]);
      const to = Number(m[2]);
      for (let n = from; n <= to; n += 1) out.push(n);
    } else if (/^\d+$/.test(t)) {
      out.push(Number(t));
    } else {
      throw new Error(`--chapters 格式不对：${t}（应为 1-20,35）`);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

export function collectTargets(store: Store, opts: PlainOptions): PlainTargetRow[] {
  const base = {
    onlyMissing: opts.onlyMissing || !opts.force,
    ids: opts.ids,
    limit: opts.limit ?? undefined,
  };
  if (opts.chapters === null) return store.listPlainTargets(base);
  const out: PlainTargetRow[] = [];
  for (const no of opts.chapters) {
    const rows = store.listPlainTargets({ ...base, chapterFrom: no, chapterTo: no });
    out.push(...rows);
    if (opts.limit !== null && out.length >= opts.limit) break;
  }
  return opts.limit !== null ? out.slice(0, opts.limit) : out;
}

/** 简单并发池：保持输入顺序返回结果，单个失败不影响其他。 */
export async function runPool<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency: number,
  onProgress?: (done: number, total: number, result: R | null, error: unknown) => void,
): Promise<(R | null)[]> {
  const results: (R | null)[] = new Array(items.length).fill(null);
  let next = 0;
  let done = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      try {
        const r = await worker(items[index]!, index);
        results[index] = r;
        done += 1;
        onProgress?.(done, items.length, r, null);
      } catch (err) {
        done += 1;
        onProgress?.(done, items.length, null, err);
      }
    }
  });
  await Promise.all(workers);
  return results;
}

interface ReviewEntry {
  id: string;
  chapterNo: number;
  verse: boolean;
  jaccard: number | null;
  reasons: string[];
  plain: string;
}

interface PlainReport {
  generatedAt: string;
  db: string;
  modelA: string;
  modelB: string;
  fallbackModel: string;
  cross: boolean;
  totals: {
    selected: number;
    translated: number;
    failed: number;
    skipped: number;
    reviewNeeded: number;
    verse: number;
    /** 两个模型都拒答、没有写库的段落数（plain 保持 NULL） */
    refused: number;
    /** 主模型拒答、由备用模型补上的段落数 */
    fallback: number;
    elapsedMs: number;
  };
  usageTokens: number;
  checks: Record<string, number>;
  jaccard: { min: number | null; median: number | null; below: number };
  review: ReviewEntry[];
  errors: { id: string; message: string }[];
  verseIds: string[];
  /** 报告本身的说明（例如 --check 复核不到 divergent 这类需要模型输出的检查） */
  notes: string[];
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function writeReport(report: PlainReport, opts: PlainOptions): void {
  fs.mkdirSync(path.dirname(opts.report), { recursive: true });
  fs.writeFileSync(opts.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  const lines: string[] = [
    `# 白话待人工审阅清单（${report.generatedAt}）`,
    '',
    `共 ${report.totals.reviewNeeded} / ${report.totals.translated} 段需要人工看（${(
      (report.totals.reviewNeeded / Math.max(1, report.totals.translated)) *
      100
    ).toFixed(1)}%）。`,
    '规则检查通过、但仍是 AI 生成的段落不在这个清单里，抽检重点请优先看人物相关段与典故/名句段。',
    '',
  ];
  for (const note of report.notes) {
    lines.push(`> 注意：${note}`, '');
  }
  for (const entry of report.review) {
    lines.push(`## ${entry.id}（第 ${entry.chapterNo} 回）`);
    if (entry.jaccard !== null) lines.push(`- 交叉一致度：${entry.jaccard.toFixed(2)}`);
    for (const reason of entry.reasons) lines.push(`- ${reason}`);
    lines.push(`- 译文：${entry.plain.slice(0, 200)}`);
    lines.push('');
  }
  fs.writeFileSync(opts.reviewList, `${lines.join('\n')}\n`, 'utf8');
}

async function runCheckOnly(store: Store, opts: PlainOptions, report: PlainReport): Promise<void> {
  const rows = store.listPlainTargets({ ids: opts.ids, limit: opts.limit ?? undefined });
  const entities = entityNames(store);
  const scopeCache = new Map<number, string>();
  const scopeTextOf = (chapterNo: number): string => {
    const hit = scopeCache.get(chapterNo);
    if (hit !== undefined) return hit;
    const chapter = store.getChapter(chapterNo);
    const text = chapter === null ? '' : chapter.passages.map((p) => p.text).join('\n');
    scopeCache.set(chapterNo, text);
    return text;
  };
  for (const row of rows) {
    const passage = store.getPassage(row.id);
    const plain = passage?.plain ?? '';
    if (plain === '') continue;
    const issues = checkPlain(row.text, plain, entities, undefined, scopeTextOf(row.chapterNo));
    report.totals.translated += 1;
    if (issues.length > 0) {
      report.totals.reviewNeeded += 1;
      for (const issue of issues) {
        report.checks[issue.kind] = (report.checks[issue.kind] ?? 0) + 1;
      }
      report.review.push({
        id: row.id,
        chapterNo: row.chapterNo,
        verse: looksLikeVerse(row.text),
        jaccard: null,
        reasons: issues.map((i) => `${i.kind}：${i.detail}`),
        plain,
      });
    }
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const store = openStore({ path: opts.db });
  const startedAt = Date.now();
  const report: PlainReport = {
    generatedAt: new Date().toISOString(),
    db: opts.db,
    modelA: opts.modelA,
    modelB: opts.modelB,
    fallbackModel: opts.fallbackModel,
    cross: opts.cross,
    totals: {
      selected: 0,
      translated: 0,
      failed: 0,
      skipped: 0,
      reviewNeeded: 0,
      verse: 0,
      refused: 0,
      fallback: 0,
      elapsedMs: 0,
    },
    usageTokens: 0,
    checks: {},
    jaccard: { min: null, median: null, below: 0 },
    review: [],
    errors: [],
    verseIds: [],
    notes: [],
  };

  try {
    if (opts.check) {
      console.log(`[check] 只做规则检查：${opts.ids.length > 0 ? opts.ids.join(',') : '全部已有白话的段落'}`);
      report.notes.push(
        '--check 只读库里已有的白话做规则复核；divergent（双模型交叉一致度）需要两个模型的输出，复核不到，' +
          '因此这里的「需人工看」比例会低于全量翻译那一次运行的数字。',
      );
      await runCheckOnly(store, opts, report);
      report.totals.elapsedMs = Date.now() - startedAt;
      writeReport(report, opts);
      console.log(
        `检查完成：${report.totals.translated} 段，需人工看 ${report.totals.reviewNeeded} 段` +
          `（${((report.totals.reviewNeeded / Math.max(1, report.totals.translated)) * 100).toFixed(1)}%）`,
      );
      console.log(`（注意：divergent 复核不到，数字会低于全量翻译那次）`);
      console.log(`报告：${opts.report}`);
      return;
    }

    const targets = collectTargets(store, opts);
    report.totals.selected = targets.length;
    const sample = opts.sample !== null && opts.sample > 0 ? targets.slice(0, opts.sample) : null;
    const list = sample ?? targets;
    console.log(
      `[1/3] 待译 ${targets.length} 段${sample !== null ? `（试译前 ${list.length} 段，不写库）` : ''}；` +
        `模型 A=${opts.modelA}${opts.cross ? `，交叉 B=${opts.modelB}` : '（不做交叉）'}；并发 ${opts.concurrency}`,
    );
    if (list.length === 0) {
      console.log('没有待译段落（已是完整状态；需要重译加 --force）。');
      return;
    }

    const entities = entityNames(store);
    const chapterOf = new Map(list.map((t) => [t.id, t.chapterNo]));
    const jaccards: number[] = [];
    const pending: { id: string; plain: string | null; reviewed: 0 | 1 }[] = [];
    const flush = (): void => {
      if (pending.length === 0) return;
      const batch = pending.splice(0, pending.length);
      const n = store.savePlain(batch);
      if (n !== batch.length) {
        console.log(`     （注意：本批 ${batch.length} 段只有 ${n} 行生效）`);
      }
    };

    const sampleOut: TranslateResult[] = [];
    // 本回全文快取（每回查一次；new-name 檢查要看整回，不能只看本段）
    const scopeCache = new Map<number, string>();
    const scopeTextOf = (chapterNo: number): string => {
      const hit = scopeCache.get(chapterNo);
      if (hit !== undefined) return hit;
      const chapter = store.getChapter(chapterNo);
      const text = chapter === null ? '' : chapter.passages.map((p) => p.text).join('\n');
      scopeCache.set(chapterNo, text);
      return text;
    };
    await runPool(
      list,
      async (target) => {
        try {
          return await translatePassage(target, entities, {
            modelA: opts.modelA,
            modelB: opts.modelB,
            fallbackModel: opts.fallbackModel,
            cross: opts.cross,
            scopeText: scopeTextOf(target.chapterNo),
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const wrapped = new Error(`${target.id}：${message}`);
          (wrapped as Error & { passageId?: string }).passageId = target.id;
          throw wrapped;
        }
      },
      opts.concurrency,
      (done, total, result, error) => {
        if (error !== null) {
          report.totals.failed += 1;
          const message = error instanceof Error ? error.message : String(error);
          const passageId = (error as { passageId?: string } | null)?.passageId ?? '(unknown)';
          report.errors.push({ id: passageId, message });
          console.log(`    ! 失败（${done}/${total}）${message}`);
          return;
        }
        if (result === null) return;
        report.totals.translated += 1;
        report.usageTokens += result.usageTokens;
        if (result.fallback) report.totals.fallback += 1;
        if (result.verse) {
          report.totals.verse += 1;
          if (report.verseIds.length < 50) report.verseIds.push(result.passageId);
        }
        if (result.jaccard !== null) {
          jaccards.push(result.jaccard);
          if (result.jaccard < DIVERGENT_THRESHOLD) report.jaccard.below += 1;
        }
        if (sample !== null) {
          // 试译也记进报告（不写库，但要看得出规则检查抓了什么）
          if (result.issues.length > 0) {
            report.checks[result.issues[0]!.kind] = (report.checks[result.issues[0]!.kind] ?? 0) + 1;
            report.review.push({
              id: result.passageId,
              chapterNo: chapterOf.get(result.passageId) ?? 0,
              verse: result.verse,
              jaccard: result.jaccard,
              reasons: result.issues.map((i) => `${i.kind}：${i.detail}`),
              plain: result.plain,
            });
          }
          sampleOut.push(result);
          return;
        }
        if (result.issues.length > 0) {
          report.totals.reviewNeeded += 1;
          for (const issue of result.issues) {
            report.checks[issue.kind] = (report.checks[issue.kind] ?? 0) + 1;
          }
          report.review.push({
            id: result.passageId,
            chapterNo: chapterOf.get(result.passageId) ?? 0,
            verse: result.verse,
            jaccard: result.jaccard,
            reasons: result.issues.map((i) => `${i.kind}：${i.detail}`),
            plain: result.plain,
          });
        }
        if (result.refused || result.plain === '') {
          // 两个模型都拒答（或重试后仍拒答）：该段不写白话——顺手把先前误写进去的拒答句清成 NULL，
          // 前端拿不到 plain 就不显示白话区块，比让读者看到「我无法回答」好。
          report.totals.refused += 1;
          pending.push({ id: result.passageId, plain: null, reviewed: 0 });
          if (pending.length >= 40) flush();
          if (done % 25 === 0 || done === total) {
            console.log(
              `    ${done}/${total}  已译 ${report.totals.translated}  失败 ${report.totals.failed}  ` +
                `拒答未写库 ${report.totals.refused}  需人工看 ${report.totals.reviewNeeded}  ` +
                `用时 ${Math.round((Date.now() - startedAt) / 1000)}s`,
            );
          }
          return;
        }
        pending.push({ id: result.passageId, plain: result.plain, reviewed: 0 });
        if (pending.length >= 40) flush();
        if (done % 25 === 0 || done === total) {
          console.log(
            `    ${done}/${total}  已译 ${report.totals.translated}  失败 ${report.totals.failed}  ` +
              `需人工看 ${report.totals.reviewNeeded}  用时 ${Math.round((Date.now() - startedAt) / 1000)}s`,
          );
        }
      },
    );
    flush();

    if (sample !== null) {
      sampleOut.forEach((r, i) => {
        if (i < 3) {
          console.log(
            `\n===== ${r.passageId}${r.verse ? '（韻文）' : ''} 交叉 ${r.jaccard?.toFixed(2) ?? '—'} =====`,
          );
          console.log(r.plain);
          if (r.issues.length > 0) {
            console.log(`规则检查：${r.issues.map((i2) => `${i2.kind}(${i2.detail})`).join('; ')}`);
          }
        } else {
          console.log(
            `${r.passageId}  交叉 ${(r.jaccard ?? 0).toFixed(2)}  长度比 ` +
              `${(r.plainChars / Math.max(1, r.sourceChars)).toFixed(2)}  ` +
              `${r.verse ? '韻文 ' : ''}` +
              `${r.issues.length > 0 ? r.issues.map((x) => `${x.kind}(${x.detail})`).join(',') : 'ok'}`,
          );
        }
      });
      const sorted = [...jaccards].sort((a, b) => a - b);
      const pct = (p: number): string =>
        sorted.length === 0
          ? '—'
          : sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!.toFixed(2);
      const flagged = sampleOut.filter((r) => r.issues.length > 0).length;
      report.totals.elapsedMs = Date.now() - startedAt;
      if (jaccards.length > 0) {
        report.jaccard.min = Math.min(...jaccards);
        report.jaccard.median = median(jaccards);
      }
      report.review.sort((a, b) => a.id.localeCompare(b.id));
      writeReport(report, opts);
      console.log(
        `\n试译完成（未写库）：${sampleOut.length} 段，交叉一致度 min ${pct(0)} / p10 ${pct(0.1)} / ` +
          `中位 ${median(jaccards)?.toFixed(2) ?? '—'} / max ${pct(0.999)}`,
      );
      console.log(
        `规则检查：需人工看 ${flagged} 段（${((flagged / Math.max(1, sampleOut.length)) * 100).toFixed(1)}%）` +
          `；韵文 ${sampleOut.filter((r) => r.verse).length} 段；报告：${opts.report}`,
      );
      return;
    }

    report.totals.elapsedMs = Date.now() - startedAt;
    if (jaccards.length > 0) {
      report.jaccard.min = Math.min(...jaccards);
      report.jaccard.median = median(jaccards);
    }
    report.review.sort((a, b) => a.id.localeCompare(b.id));
    writeReport(report, opts);

    console.log(
      `\n[2/3] 写库完成：${report.totals.translated - report.totals.refused} 段（失败 ${report.totals.failed}）`,
    );
    if (report.totals.refused > 0) {
      console.log(
        `     另有 ${report.totals.refused} 段两个模型都拒答，未写库（plain 保持 NULL，已列进待审清单）。`,
      );
    }
    if (report.totals.fallback > 0) {
      console.log(
        `     其中 ${report.totals.fallback} 段主模型拒答、由备用模型 ${opts.fallbackModel} 补上（已列进待审清单）。`,
      );
    }
    console.log(
      `[3/3] 规则检查：需人工看 ${report.totals.reviewNeeded} 段` +
        `（${((report.totals.reviewNeeded / Math.max(1, report.totals.translated)) * 100).toFixed(1)}%）；` +
        `交叉一致度中位 ${report.jaccard.median?.toFixed(2) ?? '—'}，低于 ${DIVERGENT_THRESHOLD} 的 ${report.jaccard.below} 段`,
    );
    console.log(`韵文段落（用诗词提示词）：${report.totals.verse}`);
    console.log(`报告：${opts.report}\n待审清单：${opts.reviewList}`);
    if (report.totals.failed > 0) {
      console.log(
        `有 ${report.totals.failed} 段失败，直接重跑同一条命令即可续译（--only-missing 是默认行为）。`,
      );
    }
  } finally {
    store.close();
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err: unknown) => {
    console.error('import:plain 失败：', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
