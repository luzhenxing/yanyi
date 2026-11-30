/**
 * 夾注管線（設計 §6.3）：為每段原文挑出需要註解的詞（生僻字、官名、地名、部族、兵器、刑罰、禮儀、典故詞），
 * 寫進 `notes` 表；前端原文頁的「夾註」開關即可看到。
 *
 * 用法：
 *   node --env-file-if-exists=.env tools/import/notes.ts --chapters 1 --dry-run   # 試跑，不寫庫
 *   node --env-file-if-exists=.env tools/import/notes.ts --chapters 1
 *   node --env-file-if-exists=.env tools/import/notes.ts --concurrency 6        # 全量
 *   node --env-file-if-exists=.env tools/import/notes.ts --no-llm               # 只用 glossary.yaml（零成本）
 *
 * 設計取捨（寫進 docs/notes-verification.md）：
 * 1. 一致性：`data/seeds/glossary.yaml` 是人工維護的專名表，命中它的詞一律採用它的拼音與釋義、
 *    標 `reviewed = 1`（人工維護 = 已審）。模型另外提出的詞由「第一次出現的釋義」定稿、
 *    標 `reviewed = 0`，全書沿用同一個釋義（避免同一詞在不同回有不同解釋）。
 * 2. 量少為原則：每段最多 MAX_NOTES_PER_PASSAGE 條，免得夾註打斷閱讀節奏；已有足夠夾註的段落不再調模型。
 * 3. 逐字校驗：模型提的詞必須在該段原文裡逐字出現，否則丟掉（同 seeds 引文校驗的思路）。
 * 4. 不收人物姓名與字號（那是人物頁的範圍）：用人物表反查擋掉。
 * 5. 釋義必須自己寫，不可抄現代出版社的注釋（版權）；提示詞已寫明。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { openStore } from '@yanyi/storage';
import type { NoteRow, Store } from '@yanyi/storage';
import { chatOnce } from '@yanyi/core';
import { runPool } from './plain.ts';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DEFAULT_DB_PATH = path.join(REPO_ROOT, 'data', 'yanyi.db');
export const DEFAULT_EXPORT_DIR = path.join(REPO_ROOT, 'data', 'exports');
export const DEFAULT_GLOSSARY_PATH = path.join(REPO_ROOT, 'data', 'seeds', 'glossary.yaml');
export const DEFAULT_MODEL = 'deepseek-v4.1-flash';
/** 每段最多幾條夾注（設計系統 §7.4：夾注不可打斷閱讀節奏） */
export const MAX_NOTES_PER_PASSAGE = 3;
/** 短於此長度的段落不調模型（過場套語沒什麼好註的） */
export const MIN_TEXT_CHARS = 40;
/** 一次送幾段給模型（省 token；實測 6 段一包輸出還很穩） */
export const BATCH_SIZE = 6;
export const MAX_WORD_CHARS = 8;
export const MAX_MEANING_CHARS = 80;
/** 一包 6 段 × 每段 3 條 ≈ 18 條，1500 tokens 足夠 */
export const NOTES_MAX_TOKENS = 1500;

export interface GlossaryEntry {
  word: string;
  pinyin: string | null;
  meaning: string;
  kind: string;
  /**
   * 這條釋義是否由「人」看過。預設 false：本專案的 glossary 初稿也是 AI 整理的，
   * 不冒充人工審定（與 data/seeds/*.yaml 的 reviewed: false 同一原則）。
   * 人工確認後把它改成 true，前端就不再標「AI 整理 · 未人工校對」。
   */
  reviewed: boolean;
  /**
   * 邊界守衛：子字串匹配不知道詞邊界，有些位置只是「剛好連在一起」。
   * 例：江東 前面若是「長」（滾滾長江東逝水），那是「長江」+「東逝水」，不該註。
   * - notAfter：緊接在詞前面的字命中就跳過這一處
   * - notBefore：緊接在詞後面的字命中就跳過這一處
   * 都是 **occurrence 級**：只跳過該處，不封殺整個詞（其他位置的江東照註）。
   */
  notAfter?: string[];
  notBefore?: string[];
}

/** 只看邊界守衛的部分（模型提的詞也可能命中 glossary 的守衛）。 */
export interface BoundaryGuard {
  notAfter?: string[];
  notBefore?: string[];
}

export interface GlossaryMatch extends GlossaryEntry {
  start: number;
}

/** 模型提出、尚未指派一致性釋義的候選 */
export interface RawNote {
  word: string;
  pinyin: string | null;
  meaning: string;
  kind: string;
}

export interface PassagePlan {
  passageId: string;
  chapterNo: number;
  seq: number;
  text: string;
  glossary: GlossaryMatch[];
  proposed: RawNote[];
  /** 這一包模型呼叫失敗（只影響 proposed 的覆蓋率，不影響 glossary 部分） */
  modelFailed: boolean;
  /** 沒有調模型的原因（統計用） */
  skipReason: 'none' | 'no-llm' | 'short' | 'enough-glossary';
}

export interface NotesResult {
  passageId: string;
  chapterNo: number;
  seq: number;
  notes: NoteRow[];
  /** 釋義來自 glossary.yaml 的條數（跟「有沒有被人工審定」是兩件事） */
  glossaryCount: number;
  /** 釋義由模型生成的條數 */
  modelCount: number;
  /** 其中 reviewed = 1（人工審定）的條數 */
  reviewedCount: number;
}

// ---------------------------------------------------------------- glossary

export function loadGlossary(file: string = DEFAULT_GLOSSARY_PATH): GlossaryEntry[] {
  const raw = fs.readFileSync(file, 'utf8');
  const parsed = parseYaml(raw) as { entries?: unknown } | null;
  const list = Array.isArray(parsed?.entries) ? (parsed?.entries as unknown[]) : [];
  const out: GlossaryEntry[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const word = typeof rec['word'] === 'string' ? rec['word'].trim() : '';
    const meaning = typeof rec['meaning'] === 'string' ? rec['meaning'].trim() : '';
    if (word === '' || meaning === '') {
      throw new Error(`glossary.yaml 有缺少 word/meaning 的條目：${JSON.stringify(item)}`);
    }
    if ([...word].length > MAX_WORD_CHARS) {
      throw new Error(`glossary.yaml 的詞太長（>${MAX_WORD_CHARS} 字）：${word}`);
    }
    if ([...meaning].length > MAX_MEANING_CHARS) {
      throw new Error(`glossary.yaml 的釋義太長（>${MAX_MEANING_CHARS} 字）：${word}`);
    }
    const pinyin = typeof rec['pinyin'] === 'string' ? rec['pinyin'].trim() : null;
    const kind = typeof rec['kind'] === 'string' ? rec['kind'].trim() : '字詞';
    out.push({
      word,
      pinyin: pinyin === '' ? null : pinyin,
      meaning,
      kind,
      reviewed: rec['reviewed'] === true,
      ...readGuard(rec),
    });
  }
  if (out.length === 0) throw new Error(`glossary.yaml 沒有任何條目：${file}`);
  return out;
}

/** 讀 yaml 裡的 notAfter / notBefore（一律是單字清單）。 */
function readGuard(rec: Record<string, unknown>): BoundaryGuard {
  const out: BoundaryGuard = {};
  for (const key of ['notAfter', 'notBefore'] as const) {
    const value = rec[key];
    if (!Array.isArray(value)) continue;
    const chars = value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item !== '');
    if (chars.length > 0) out[key] = chars;
  }
  return out;
}

/** 這一處是否符合邊界守衛（回傳 true = 這一處不要註）。 */
function blockedAt(text: string, idx: number, word: string, guard?: BoundaryGuard): boolean {
  if (guard === undefined) return false;
  const prev = idx > 0 ? text[idx - 1] : '';
  const next = idx + word.length < text.length ? text[idx + word.length] : '';
  if (prev !== undefined && prev !== '' && guard.notAfter?.includes(prev) === true) return true;
  if (next !== undefined && next !== '' && guard.notBefore?.includes(next) === true) return true;
  return false;
}

/** 詞在文中是否至少有一處沒有被守衛擋掉。 */
export function hasUnblockedOccurrence(text: string, word: string, guard?: BoundaryGuard): boolean {
  let from = 0;
  for (;;) {
    const idx = text.indexOf(word, from);
    if (idx === -1) return false;
    if (!blockedAt(text, idx, word, guard)) return true;
    from = idx + 1;
  }
}

/** 長詞優先、互不重疊（「麾下」命中後就不再註「麾」），回傳按出現位置排序。 */
export function matchGlossary(text: string, entries: GlossaryEntry[]): GlossaryMatch[] {
  const sorted = [...entries].sort(
    (a, b) => [...b.word].length - [...a.word].length || a.word.localeCompare(b.word),
  );
  const taken: { start: number; end: number }[] = [];
  const out: GlossaryMatch[] = [];
  for (const entry of sorted) {
    // 掃過所有出現位置：每一處都要登記佔用（否則「麾下」之外的「麾」會漏進來），
    // 但只回傳第一處（同一段同一個詞只註一次）。
    let from = 0;
    let first: number | null = null;
    for (;;) {
      const idx = text.indexOf(entry.word, from);
      if (idx === -1) break;
      const end = idx + entry.word.length;
      // 守衛命中的位置直接跳過（也不登記佔用，讓別的詞有機會）。
      if (blockedAt(text, idx, entry.word, entry)) {
        from = idx + 1;
        continue;
      }
      const overlap = taken.some((t) => idx < t.end && end > t.start);
      if (!overlap) {
        taken.push({ start: idx, end });
        if (first === null) first = idx;
      }
      from = idx + 1;
    }
    if (first !== null) out.push({ ...entry, start: first });
  }
  return out.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------- 模型抽取

export const NOTES_PROMPT = `你是《三國演義》的註釋編輯。使用者會給你若干段原文，請為每一段挑出一般讀者需要註解的詞，並寫出繁體中文釋義。

規則：
1. 只挑該段原文裡「逐字出現」的詞；不要挑原文沒有的詞，也不要改字（原文是繁體）。
2. 值得註解的類型：生僻字、古今異義的詞、官名、地名、部族、兵器、刑罰、禮儀、名物、典故詞。
3. 不要為人物姓名、字、號、諡號建註（作品另有「人物」頁）。
4. 每段最多幾條由使用者指定；挑最需要解釋的，沒有值得註的就給空陣列。
5. 釋義 20 到 40 字，只解釋這個詞本身的意思，不要複述原文情節、不要評論、不要引用任何現代出版物的注釋文字。
6. pinyin 用漢語拼音並標上聲調符號（例：chéngxiàng、jiāng zhǔ），kind 用「官名/地名/部族/兵器/刑罰/禮儀/名物/典故/字詞」其中一個。
7. 只輸出 JSON，不要說明文字。`;

export function buildNotesMessages(
  items: { id: string; text: string }[],
  maxNotes: number = MAX_NOTES_PER_PASSAGE,
): { role: 'system' | 'user'; content: string }[] {
  const body = items.map((it) => `【${it.id}】\n${it.text}`).join('\n\n');
  return [
    { role: 'system', content: NOTES_PROMPT },
    {
      role: 'user',
      content: `每段最多 ${maxNotes} 條。輸出格式：\n{"items":[{"id":"段落id","notes":[{"word":"詞","pinyin":"拼音","kind":"官名","meaning":"釋義"}]}]}\n\n以下是原文：\n\n${body}`,
    },
  ];
}

/** 寬容解析：容忍 ```json 圍欄、前後說明文字、頂層是陣列。 */
export function parseNotesJson(raw: string): Map<string, RawNote[]> {
  const out = new Map<string, RawNote[]>();
  const text = raw
    .trim()
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/```\s*$/, '');
  const start = text.indexOf('{');
  const startArr = text.indexOf('[');
  const from = start === -1 ? startArr : startArr === -1 ? start : Math.min(start, startArr);
  if (from === -1) return out;
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end <= from) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(from, end + 1));
  } catch {
    return out;
  }
  const items = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { items?: unknown }).items)
      ? ((parsed as { items: unknown[] }).items as unknown[])
      : [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec['id'] === 'string' ? rec['id'].trim() : '';
    if (id === '') continue;
    const rawNotes = Array.isArray(rec['notes']) ? (rec['notes'] as unknown[]) : [];
    const notes: RawNote[] = [];
    for (const note of rawNotes) {
      if (typeof note !== 'object' || note === null) continue;
      const n = note as Record<string, unknown>;
      const word = typeof n['word'] === 'string' ? n['word'].trim() : '';
      const meaning = typeof n['meaning'] === 'string' ? n['meaning'].trim() : '';
      if (word === '' || meaning === '') continue;
      const pinyin = typeof n['pinyin'] === 'string' ? n['pinyin'].trim() : '';
      const kind = typeof n['kind'] === 'string' ? n['kind'].trim() : '';
      notes.push({
        word,
        pinyin: pinyin === '' ? null : pinyin,
        meaning,
        kind: kind === '' ? '字詞' : kind,
      });
    }
    out.set(id, notes);
  }
  return out;
}

/** 詞只能是漢字（不含標點、空白、拉丁字母），1–8 字。 */
const WORD_PATTERN = /^[\u3400-\u9fff]+$/;

export interface ValidateOptions {
  text: string;
  taken: Set<string>;
  personNames: Set<string>;
  max: number;
  /** 詞 → 邊界守衛（來自 glossary.yaml）；模型提的詞若跟詞表同詞，也要吃同一組守衛。 */
  guards?: Map<string, BoundaryGuard>;
}

/** 逐字校驗 + 去重 + 檔人名 + 限量；回傳通過的候選。 */
export function validateProposed(proposed: RawNote[], opts: ValidateOptions): RawNote[] {
  const out: RawNote[] = [];
  const seen = new Set<string>();
  for (const note of proposed) {
    const word = note.word.trim();
    if (word === '' || seen.has(word) || opts.taken.has(word)) continue;
    if (!WORD_PATTERN.test(word)) continue;
    const len = [...word].length;
    if (len < 1 || len > MAX_WORD_CHARS) continue;
    if (!opts.text.includes(word)) continue;
    // 這一處只是「剛好連在一起」的話就不要（例：滾滾長江東逝水 的 江東）。
    if (!hasUnblockedOccurrence(opts.text, word, opts.guards?.get(word))) continue;
    if (opts.personNames.has(word)) continue;
    const meaning = note.meaning.trim();
    if (meaning === '' || [...meaning].length > MAX_MEANING_CHARS) continue;
    seen.add(word);
    out.push({ word, pinyin: note.pinyin, meaning, kind: note.kind });
    if (out.length >= opts.max) break;
  }
  return out;
}

// ---------------------------------------------------------------- 一致性表

/** 全書一致的定義表：先登記的為準（glossary 先、其次按段落順序）。 */
export class DefinitionTable {
  private readonly map = new Map<string, GlossaryEntry>();

  constructor(entries: GlossaryEntry[] = []) {
    for (const entry of entries) {
      if (!this.map.has(entry.word)) this.map.set(entry.word, entry);
    }
  }

  has(word: string): boolean {
    return this.map.has(word);
  }

  get(word: string): GlossaryEntry | undefined {
    return this.map.get(word);
  }

  /** 第一次出現的釋義為準；回傳真正採用的條目與它是否為新登記。 */
  register(note: RawNote): { entry: GlossaryEntry; created: boolean } {
    const existing = this.map.get(note.word);
    if (existing !== undefined) return { entry: existing, created: false };
    const entry: GlossaryEntry = {
      word: note.word,
      pinyin: note.pinyin,
      meaning: note.meaning,
      kind: note.kind,
      reviewed: false, // 模型生成的釋義一律未經人工審定
    };
    this.map.set(note.word, entry);
    return { entry, created: true };
  }

  get size(): number {
    return this.map.size;
  }
}

// ---------------------------------------------------------------- 組裝

export interface AssembleOptions {
  plan: PassagePlan;
  table: DefinitionTable;
  glossary: GlossaryEntry[];
  maxPerPassage: number;
}

/**
 * 把一段的 glossary 命中與模型候選組成最終夾注：
 * glossary 命中的用 glossary 的釋義（reviewed = 1），模型候選走一致性表（reviewed = 0）。
 */
export function assembleNotes(opts: AssembleOptions): NotesResult {
  const { plan, table, glossary, maxPerPassage } = opts;
  const glossaryWords = new Set(glossary.map((g) => g.word));
  const picked: { start: number; note: NoteRow }[] = [];
  const used = new Set<string>();

  for (const hit of plan.glossary) {
    if (used.has(hit.word)) continue;
    used.add(hit.word);
    picked.push({
      start: hit.start,
      note: {
        word: hit.word,
        pinyin: hit.pinyin,
        meaning: hit.meaning,
        // glossary 只保證全書一致；有沒有「人工看過」是 glossary 條目自己說的
        reviewed: hit.reviewed ? 1 : 0,
      },
    });
  }

  for (const candidate of plan.proposed) {
    if (used.has(candidate.word)) continue;
    if (glossaryWords.has(candidate.word)) continue; // glossary 已有，走上面那條
    const { entry } = table.register(candidate);
    used.add(candidate.word);
    const start = plan.text.indexOf(entry.word);
    picked.push({
      start: start === -1 ? Number.MAX_SAFE_INTEGER : start,
      note: {
        word: entry.word,
        pinyin: entry.pinyin,
        meaning: entry.meaning,
        reviewed: 0,
      },
    });
  }

  picked.sort((a, b) => a.start - b.start || [...b.note.word].length - [...a.note.word].length);
  const notes = picked.slice(0, maxPerPassage).map((p) => p.note);
  return {
    passageId: plan.passageId,
    chapterNo: plan.chapterNo,
    seq: plan.seq,
    notes,
    glossaryCount: notes.filter((n) => glossaryWords.has(n.word)).length,
    modelCount: notes.filter((n) => !glossaryWords.has(n.word)).length,
    reviewedCount: notes.filter((n) => n.reviewed === 1).length,
  };
}

/** 人物姓名 + 別稱（不收人物名作夾注，見檔頭第 4 點）。 */
export function personNameSet(store: Store): Set<string> {
  const set = new Set<string>();
  for (const person of store.listPersons()) {
    set.add(person.name);
    if (person.alias !== null && person.alias !== undefined) {
      for (const alias of String(person.alias).split(/[，,、]/)) {
        const name = alias.trim();
        if (name !== '') set.add(name);
      }
    }
  }
  return set;
}

// ---------------------------------------------------------------- CLI

export interface NotesOptions {
  db: string;
  glossary: string;
  chapters: number[] | null;
  ids: string[];
  limit: number | null;
  concurrency: number;
  model: string;
  maxPerPassage: number;
  noLlm: boolean;
  force: boolean;
  onlyMissing: boolean;
  /** 只依 glossary.yaml 同步既有夾注的 reviewed 旗標，不調模型、不改釋義 */
  refreshReviewed: boolean;
  /** 只讀庫重建報告與待審詞池，不調模型、不改資料 */
  reportOnly: boolean;
  dryRun: boolean;
  report: string;
  reviewList: string;
  suggest: string;
}

export function usage(): string {
  return `夾注管線（設計 §6.3）

用法：node --env-file-if-exists=.env tools/import/notes.ts [選項]

  --db <path>           資料庫路徑（預設 ${DEFAULT_DB_PATH}）
  --glossary <path>     專名表（預設 ${DEFAULT_GLOSSARY_PATH}）
  --chapters <range>    只做這幾回，如 1-20,35（預設全部）
  --ids <list>          只做指定段落，如 c001-p001,c001-p002
  --limit <n>           最多做 n 段（試跑用）
  --concurrency <n>     併發的模型批次數（預設 4）
  --model <name>        抽取模型（預設 ${DEFAULT_MODEL}）
  --max-per-passage <n> 每段最多幾條夾注（預設 ${MAX_NOTES_PER_PASSAGE}）
  --no-llm              只用 glossary.yaml，不調模型（零成本、可重跑）
  --force               連已經有夾注的段落也重做（預設只做沒夾注的）
  --all                 做全部段落，不管有沒有夾注
  --dry-run             不寫庫，只印統計（試跑用）
  --refresh-reviewed    只依 glossary.yaml 同步既有夾注的「已人工審定」旗標（不調模型、不改釋義）
  --report-only         只讀庫重建報告與待審詞池（不調模型、不改資料）
  --report <path>       報告路徑（預設 data/exports/notes-report.json）
  --review-list <path>  待審清單（預設 data/exports/review-notes.txt）
  --suggest <path>      待審詞的 YAML 草稿（可直接貼進 glossary.yaml）
`;
}

function intOrNull(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

export function parseArgs(argv: string[]): NotesOptions {
  const opts: NotesOptions = {
    db: DEFAULT_DB_PATH,
    glossary: DEFAULT_GLOSSARY_PATH,
    chapters: null,
    ids: [],
    limit: null,
    concurrency: 4,
    model: DEFAULT_MODEL,
    maxPerPassage: MAX_NOTES_PER_PASSAGE,
    noLlm: false,
    force: false,
    onlyMissing: true,
    refreshReviewed: false,
    reportOnly: false,
    dryRun: false,
    report: path.join(DEFAULT_EXPORT_DIR, 'notes-report.json'),
    reviewList: path.join(DEFAULT_EXPORT_DIR, 'review-notes.txt'),
    suggest: path.join(DEFAULT_EXPORT_DIR, 'glossary-suggested.yaml'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`缺少參數值：${arg}`);
      i += 1;
      return value;
    };
    switch (arg) {
      case '--db':
        opts.db = next();
        break;
      case '--glossary':
        opts.glossary = next();
        break;
      case '--chapters':
        opts.chapters = parseRange(next());
        break;
      case '--ids':
        opts.ids = next()
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s !== '');
        break;
      case '--limit': {
        const value = intOrNull(next());
        if (value === null) throw new Error('--limit 需要整數');
        opts.limit = value;
        break;
      }
      case '--concurrency': {
        const value = intOrNull(next());
        if (value === null) throw new Error('--concurrency 需要整數');
        opts.concurrency = value;
        break;
      }
      case '--model':
        opts.model = next();
        break;
      case '--max-per-passage': {
        const value = intOrNull(next());
        if (value === null) throw new Error('--max-per-passage 需要整數');
        opts.maxPerPassage = value;
        break;
      }
      case '--report':
        opts.report = next();
        break;
      case '--review-list':
        opts.reviewList = next();
        break;
      case '--suggest':
        opts.suggest = next();
        break;
      case '--no-llm':
        opts.noLlm = true;
        break;
      case '--force':
        opts.force = true;
        opts.onlyMissing = false;
        break;
      case '--all':
        opts.onlyMissing = false;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--refresh-reviewed':
        opts.refreshReviewed = true;
        break;
      case '--report-only':
        opts.reportOnly = true;
        break;
      case '--help':
      case '-h':
        process.stdout.write(usage());
        process.exit(0);
        break;
      default:
        throw new Error(`未知參數：${arg}\n\n${usage()}`);
    }
  }
  return opts;
}

/** 支援 `1`、`1-20`、`1-20,35`、`3-`（到最後一回）、`-5`（第 1 到 5 回）。 */
export function parseRange(spec: string): number[] {
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const text = part.trim();
    if (text === '') continue;
    const single = /^(\d+)$/.exec(text);
    if (single !== null) {
      out.add(Number.parseInt(single[1]!, 10));
      continue;
    }
    const range = /^(\d*)-(\d*)$/.exec(text);
    if (range === null) throw new Error(`看不懂的範圍：${text}`);
    const from = range[1] === '' ? 1 : Number.parseInt(range[1]!, 10);
    const to = range[2] === '' ? 120 : Number.parseInt(range[2]!, 10);
    if (to < from) throw new Error(`範圍前後顛倒：${text}`);
    for (let n = from; n <= to; n += 1) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

export function collectTargets(
  store: Store,
  opts: NotesOptions,
): { id: string; chapterNo: number; seq: number; text: string }[] {
  const base = {
    onlyMissing: false,
    ids: opts.ids,
    limit: opts.limit ?? undefined,
  };
  const raw: { id: string; chapterNo: number; seq: number; text: string }[] = [];
  if (opts.chapters === null) {
    raw.push(...store.listPlainTargets(base));
  } else {
    for (const no of opts.chapters) {
      raw.push(...store.listPlainTargets({ ...base, chapterFrom: no, chapterTo: no }));
      if (opts.limit !== null && raw.length >= opts.limit) break;
    }
  }
  const limited = opts.limit !== null ? raw.slice(0, opts.limit) : raw;
  // 預設（--only-missing）只做還沒有夾注的段落：重跑不會白花模型錢，天然支援斷點續跑。
  const targets = opts.onlyMissing ? limited.filter((t) => store.listNotes(t.id).length === 0) : limited;
  return targets;
}

// ---------------------------------------------------------------- 報告

export interface ReviewItem {
  word: string;
  pinyin: string | null;
  kind: string;
  meaning: string;
  passageId: string;
  chapterNo: number;
  /** 全書出現次數：次數多的詞先審，效益最高（清單依這個排序） */
  count: number;
}

export interface NotesReport {
  generatedAt: string;
  db: string;
  glossary: string;
  glossaryEntries: number;
  model: string;
  maxPerPassage: number;
  dryRun: boolean;
  totals: {
    passages: number;
    withNotes: number;
    notes: number;
    glossaryNotes: number;
    modelNotes: number;
    /** reviewed = 1（人工審定）的條數；glossary 初稿預設未審定 */
    reviewedNotes: number;
    modelCalls: number;
    modelFailures: number;
    skippedShort: number;
    skippedEnoughGlossary: number;
    newWords: number;
    reusedWords: number;
  };
  kinds: Record<string, number>;
  review: ReviewItem[];
  notes: string[];
}

function countKinds(report: NotesReport, note: NoteRow, glossary: GlossaryEntry[]): void {
  const kind = glossary.find((g) => g.word === note.word)?.kind ?? '字詞';
  report.kinds[kind] = (report.kinds[kind] ?? 0) + 1;
}

/**
 * 只讀庫重建報告（`--report-only`）：把現有 notes 重新統計一遍，並依「全書出現次數」
 * 重排待審詞池。不調模型、不改資料；批量跑完之後想單純重出報告時用。
 */
export function reportFromDb(store: Store, opts: NotesOptions, glossary: GlossaryEntry[]): NotesReport {
  const rows = store.db
    .prepare(
      `SELECT n.word AS word, n.pinyin AS pinyin, n.meaning AS meaning, n.reviewed AS reviewed,
              n.passage_id AS passageId, p.chapter_no AS chapterNo, p.seq AS seq
         FROM notes n JOIN passages p ON p.id = n.passage_id
        ORDER BY p.chapter_no, p.seq, n.word`,
    )
    .all() as {
    word: string;
    pinyin: string | null;
    meaning: string;
    reviewed: number;
    passageId: string;
    chapterNo: number;
    seq: number;
  }[];

  const report: NotesReport = {
    generatedAt: new Date().toISOString(),
    db: opts.db,
    glossary: opts.glossary,
    glossaryEntries: glossary.length,
    model: opts.model,
    maxPerPassage: opts.maxPerPassage,
    dryRun: true,
    totals: {
      passages: store.stats().passages,
      withNotes: 0,
      notes: 0,
      glossaryNotes: 0,
      modelNotes: 0,
      reviewedNotes: 0,
      modelCalls: 0,
      modelFailures: 0,
      skippedShort: 0,
      skippedEnoughGlossary: 0,
      newWords: 0,
      reusedWords: 0,
    },
    kinds: {},
    review: [],
    notes: ['--report-only：只讀庫重建，模型呼叫與跳過段數不適用（一律 0）。'],
  };

  const glossaryByWord = new Map(glossary.map((entry) => [entry.word, entry]));
  const passages = new Set<string>();
  const freq = new Map<string, number>();
  const firstSeen = new Map<string, ReviewItem>();
  for (const row of rows) {
    passages.add(row.passageId);
    report.totals.notes += 1;
    if (glossaryByWord.has(row.word)) report.totals.glossaryNotes += 1;
    else report.totals.modelNotes += 1;
    if (row.reviewed === 1) report.totals.reviewedNotes += 1;
    countKinds(
      report,
      { word: row.word, pinyin: row.pinyin, meaning: row.meaning, reviewed: row.reviewed === 1 ? 1 : 0 },
      glossary,
    );
    freq.set(row.word, (freq.get(row.word) ?? 0) + 1);
    if (!glossaryByWord.has(row.word) && !firstSeen.has(row.word)) {
      const entry = glossaryByWord.get(row.word);
      firstSeen.set(row.word, {
        word: row.word,
        pinyin: row.pinyin,
        kind: entry?.kind ?? '字詞',
        meaning: entry?.meaning ?? row.meaning,
        passageId: row.passageId,
        chapterNo: row.chapterNo,
        count: 0,
      });
    }
  }
  report.totals.withNotes = passages.size;
  report.review = [...firstSeen.values()];
  for (const item of report.review) item.count = freq.get(item.word) ?? 1;
  report.review.sort(
    (a, b) => b.count - a.count || a.chapterNo - b.chapterNo || a.word.localeCompare(b.word),
  );
  return report;
}

function printReport(report: NotesReport, opts: NotesOptions, tail: string): void {
  const t = report.totals;
  process.stdout.write(
    [
      '',
      `段落 ${t.passages}（有夾注 ${t.withNotes}）`,
      `夾注 ${t.notes} 條：詞表 ${t.glossaryNotes} 條、模型 ${t.modelNotes} 條；其中人工審定 ${t.reviewedNotes} 條`,
      `模型呼叫 ${t.modelCalls} 次（失敗 ${t.modelFailures}）、新詞 ${t.newWords} 個、重用既有釋義 ${t.reusedWords} 次`,
      `跳過：已有足夠夾注 ${t.skippedEnoughGlossary} 段、太短 ${t.skippedShort} 段`,
      `詞類分布：${Object.entries(report.kinds)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k} ${v}`)
        .join('、')}`,
      `待審詞池 ${report.review.length} 個詞（依全書出現次數排序）`,
      tail,
      `報告 ${opts.report}`,
      `待審清單 ${opts.reviewList}`,
      `待審詞草稿 ${opts.suggest}`,
      '',
    ].join('\n'),
  );
}

function writeReviewFiles(report: NotesReport, reviewPath: string, suggestPath: string): void {
  const header = [
    '# 夾注待審詞池（模型生成、尚未進 data/seeds/glossary.yaml）',
    `# 產生時間：${report.generatedAt}`,
    `# 共 ${report.review.length} 個詞，已按「全書出現次數」由多到少排序（次數多的先審，效益最高）。`,
    `# 全部逐條看並不現實；建議先挑高頻詞（清單開頭那些）確認釋義，通過就把它們貼進 glossary.yaml 並設 reviewed: true，`,
    `# 然後跑 pnpm import:notes --refresh-reviewed 同步旗標（不調模型、不改釋義）。`,
    '',
  ];
  const lines = report.review.map((item) => {
    const pinyin = item.pinyin === null ? '' : `（${item.pinyin}）`;
    return `- ${item.word}${pinyin}${item.kind} — ${item.meaning}（全書 ${item.count} 次，首次出現：${item.passageId} 第 ${item.chapterNo} 回）`;
  });
  fs.mkdirSync(path.dirname(reviewPath), { recursive: true });
  fs.writeFileSync(reviewPath, `${[...header, ...lines].join('\n')}\n`, 'utf8');

  const yamlLines = [
    '# 由 tools/import/notes.ts 產生（--suggest）；確認後貼進 data/seeds/glossary.yaml',
    `# 產生時間：${report.generatedAt}`,
    '# 注意：貼進來只代表「定稿一致」，代表「人工審定」要把該條目加上 reviewed: true',
    'entries:',
  ];
  for (const item of report.review) {
    yamlLines.push(`  - word: ${item.word}`);
    if (item.pinyin !== null) yamlLines.push(`    pinyin: ${item.pinyin}`);
    yamlLines.push(`    kind: ${item.kind}`);
    yamlLines.push(`    meaning: ${item.meaning}`);
    yamlLines.push(`    reviewed: false`);
  }
  fs.mkdirSync(path.dirname(suggestPath), { recursive: true });
  fs.writeFileSync(suggestPath, `${yamlLines.join('\n')}\n`, 'utf8');
}

// ---------------------------------------------------------------- 主流程

export interface RunSummary {
  report: NotesReport;
  results: NotesResult[];
}

export async function runNotes(
  store: Store,
  opts: NotesOptions,
  glossary: GlossaryEntry[] = loadGlossary(opts.glossary),
): Promise<RunSummary> {
  const targets = collectTargets(store, opts);
  const personNames = personNameSet(store);
  const table = new DefinitionTable(glossary);
  const glossaryWords = new Set(glossary.map((g) => g.word));
  /** 詞 → 邊界守衛：glossary 宣告了守衛的詞，模型提案也要吃同一組。 */
  const guards = new Map<string, BoundaryGuard>();
  for (const entry of glossary) {
    if (entry.notAfter !== undefined || entry.notBefore !== undefined) {
      guards.set(entry.word, { notAfter: entry.notAfter, notBefore: entry.notBefore });
    }
  }

  const report: NotesReport = {
    generatedAt: new Date().toISOString(),
    db: opts.db,
    glossary: opts.glossary,
    glossaryEntries: glossary.length,
    model: opts.model,
    maxPerPassage: opts.maxPerPassage,
    dryRun: opts.dryRun,
    totals: {
      passages: targets.length,
      withNotes: 0,
      notes: 0,
      glossaryNotes: 0,
      modelNotes: 0,
      reviewedNotes: 0,
      modelCalls: 0,
      modelFailures: 0,
      skippedShort: 0,
      skippedEnoughGlossary: 0,
      newWords: 0,
      reusedWords: 0,
    },
    kinds: {},
    review: [],
    notes: [],
  };

  // 1) 每段的 glossary 命中 + 決定誰要調模型
  const plans: PassagePlan[] = [];
  const needModel: { id: string; text: string }[] = [];
  for (const target of targets) {
    const hits = matchGlossary(target.text, glossary);
    let skipReason: PassagePlan['skipReason'] = 'none';
    if (opts.noLlm) skipReason = 'no-llm';
    else if (hits.length >= opts.maxPerPassage) {
      skipReason = 'enough-glossary';
      report.totals.skippedEnoughGlossary += 1;
    } else if ([...target.text].length < MIN_TEXT_CHARS) {
      skipReason = 'short';
      report.totals.skippedShort += 1;
    }
    const plan: PassagePlan = {
      passageId: target.id,
      chapterNo: target.chapterNo,
      seq: target.seq,
      text: target.text,
      glossary: hits,
      proposed: [],
      modelFailed: false,
      skipReason,
    };
    plans.push(plan);
    if (skipReason === 'none') needModel.push({ id: target.id, text: target.text });
  }

  // 2) 分批調模型
  if (needModel.length > 0) {
    const batches: { id: string; text: string }[][] = [];
    for (let i = 0; i < needModel.length; i += BATCH_SIZE) {
      batches.push(needModel.slice(i, i + BATCH_SIZE));
    }
    const planById = new Map(plans.map((p) => [p.passageId, p]));
    await runPool(
      batches,
      async (batch) => {
        report.totals.modelCalls += 1;
        const result = await chatOnce(buildNotesMessages(batch, opts.maxPerPassage), {
          model: opts.model,
          temperature: 0.2,
          maxTokens: NOTES_MAX_TOKENS,
        });
        return { batch, parsed: parseNotesJson(result.text) };
      },
      opts.concurrency,
      (finished, total, result, error) => {
        if (error !== null) {
          report.totals.modelFailures += 1;
        } else if (result !== null) {
          for (const { id } of result.batch) {
            const plan = planById.get(id);
            if (plan === undefined) continue;
            const raw = result.parsed.get(id) ?? [];
            plan.proposed = validateProposed(raw, {
              text: plan.text,
              taken: new Set(plan.glossary.map((g) => g.word)),
              personNames,
              max: opts.maxPerPassage,
              guards,
            });
          }
        }
        if (finished % 20 === 0 || finished === total) {
          process.stdout.write(`  [1/2] 模型批次 ${finished}/${total}\n`);
        }
      },
    );
  }

  // 3) 依段落順序指派一致釋義並寫庫（順序決定「第一次出現的釋義為準」）
  const ordered = [...plans].sort((a, b) => a.chapterNo - b.chapterNo || a.seq - b.seq);
  const results: NotesResult[] = [];
  /** 同一回內同一個詞只註一次：讀者順著讀，第一次看到就懂了，重複標註只會打斷節奏。 */
  const notedInChapter = new Map<number, Set<string>>();
  let written = 0;
  for (const plan of ordered) {
    const before = table.size;
    const assembled = assembleNotes({ plan, table, glossary, maxPerPassage: opts.maxPerPassage });
    const noted = notedInChapter.get(plan.chapterNo) ?? new Set<string>();
    const notes = assembled.notes.filter((note) => !noted.has(note.word));
    for (const note of notes) noted.add(note.word);
    notedInChapter.set(plan.chapterNo, noted);
    const result: NotesResult = {
      ...assembled,
      notes,
      glossaryCount: notes.filter((n) => glossaryWords.has(n.word)).length,
      modelCount: notes.filter((n) => !glossaryWords.has(n.word)).length,
      reviewedCount: notes.filter((n) => n.reviewed === 1).length,
    };
    results.push(result);
    report.totals.withNotes += result.notes.length > 0 ? 1 : 0;
    report.totals.notes += result.notes.length;
    report.totals.glossaryNotes += result.glossaryCount;
    report.totals.modelNotes += result.modelCount;
    report.totals.reviewedNotes = (report.totals.reviewedNotes ?? 0) + result.reviewedCount;
    for (const note of result.notes) countKinds(report, note, glossary);

    // 新登記的詞（模型生成）進待審清單；已存在的算重用
    const newWords = table.size - before;
    report.totals.newWords += newWords;
    report.totals.reusedWords += Math.max(0, result.modelCount - newWords);
    for (const note of result.notes) {
      if (note.reviewed === 1 || glossaryWords.has(note.word)) continue;
      if (report.review.some((item) => item.word === note.word)) continue;
      const entry = table.get(note.word);
      if (entry === undefined) continue;
      report.review.push({
        word: entry.word,
        pinyin: entry.pinyin,
        kind: entry.kind,
        meaning: entry.meaning,
        passageId: plan.passageId,
        chapterNo: plan.chapterNo,
        count: 0, // 稍後用全書次數補上
      });
    }

    if (!opts.dryRun) {
      store.replaceNotes(plan.passageId, result.notes);
      written += 1;
      if (written % 200 === 0) {
        process.stdout.write(`  [2/2] 寫庫 ${written}/${ordered.length}\n`);
      }
    }
  }

  // 待審清單按「全書出現次數」排序：先審高頻詞，一篇審完能改善最多段落。
  const freq = new Map<string, number>();
  for (const result of results) {
    for (const note of result.notes) freq.set(note.word, (freq.get(note.word) ?? 0) + 1);
  }
  for (const item of report.review) item.count = freq.get(item.word) ?? 1;
  report.review.sort(
    (a, b) => b.count - a.count || a.chapterNo - b.chapterNo || a.word.localeCompare(b.word),
  );
  if (report.review.length > 0 && report.review.length < 50) {
    report.notes.push('待審詞少於 50 條，多數段落沒有模型生成的新詞。');
  }
  return { report, results };
}

export async function main(argv: string[]): Promise<number> {
  const opts = parseArgs(argv);
  const glossary = loadGlossary(opts.glossary);
  const store = openStore({ path: opts.db });
  try {
    // 只讀庫重建報告：不調模型、不改資料，用來重新產生「待審詞池」（依全書次數排序）。
    if (opts.reportOnly) {
      const report = reportFromDb(store, opts, glossary);
      fs.mkdirSync(path.dirname(opts.report), { recursive: true });
      fs.writeFileSync(opts.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      writeReviewFiles(report, opts.reviewList, opts.suggest);
      printReport(report, opts, '（--report-only：只讀庫重建報告，沒有調模型、沒有改資料）');
      return 0;
    }
    // 只同步審定旗標：人工把 glossary.yaml 的某條目改成 reviewed: true 之後，不必重跑模型。
    if (opts.refreshReviewed) {
      const human = glossary.filter((e) => e.reviewed).map((e) => e.word);
      const draft = glossary.filter((e) => !e.reviewed).map((e) => e.word);
      const toReviewed = store.syncNotesReviewed(human, true);
      const toDraft = store.syncNotesReviewed(draft, false);
      process.stdout.write(
        [
          '',
          `詞表 ${glossary.length} 條：人工審定 ${human.length} 條、AI 初稿 ${draft.length} 條`,
          `更新夾注旗標：改為已審定 ${toReviewed} 筆、改回未審定 ${toDraft} 筆`,
          '',
        ].join('\n'),
      );
      return 0;
    }
    const { report } = await runNotes(store, opts, glossary);
    fs.mkdirSync(path.dirname(opts.report), { recursive: true });
    fs.writeFileSync(opts.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    if (!opts.dryRun) writeReviewFiles(report, opts.reviewList, opts.suggest);
    printReport(report, opts, opts.dryRun ? '（--dry-run：沒有寫庫）' : '');
    return 0;
  } finally {
    store.close();
  }
}

const isCli =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err: unknown) => {
      process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
      process.exit(1);
    });
}
