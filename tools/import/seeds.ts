import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { toSimplified } from '@yanyi/core';
import { openStore } from '@yanyi/storage';
import type { IndexData, PersonRow, PersonPassagePair } from '@yanyi/storage';

/**
 * M4 任務 22：`data/seeds/*.yaml` → persons / relations / person_passages / allusions / quotes / timeline。
 *
 * 設計 §6.3「真源約定」：seeds 是這些結構化數據的唯一編輯入口，改完重跑本腳本。
 *
 * 這個腳本最重要的價值不是寫入，而是**校驗**：
 *   1. 典故與名句的原文引文必須真的能在指定回裡找到（找不到會列出最接近的候選句）；
 *   2. 人物別稱必須至少在原文出現一次（否則抽取規則有問題）；
 *   3. 回號必須落在 1..120。
 * 校驗不通過就不寫庫（除非加 --force），避免把錯資料寫進產品。
 *
 * 用法：
 *   pnpm import:seeds              # 校驗 + 寫入
 *   pnpm import:seeds --check      # 只校驗，不寫庫
 *   pnpm import:seeds --force      # 校驗有問題也照寫（不建議）
 */

const DEFAULT_SEEDS_DIR = 'data/seeds';

interface PersonSeed {
  id: string;
  name: string;
  zi?: string;
  alias?: string[];
  camp?: string;
  summary: string;
  deeds?: string[];
  relations?: { name: string; ref?: string; type: string }[];
}

interface AllusionSeed {
  id: string;
  name: string;
  chapter_from?: number;
  chapter_to?: number;
  passage_id?: string;
  text: string;
  match?: string;
  meaning: string;
}

interface QuoteSeed {
  chapter: number;
  text: string;
  meaning?: string;
}

interface TimelineSeed {
  year: string;
  event: string;
  chapter?: number;
}

interface SeedsFile<T> {
  version?: number;
  reviewed?: boolean;
  [key: string]: unknown;
  items?: T[];
}

export interface SeedsBundle {
  reviewed: boolean;
  persons: PersonSeed[];
  allusions: AllusionSeed[];
  quotes: QuoteSeed[];
  timeline: TimelineSeed[];
}

export interface SeedIssue {
  kind: 'allusion' | 'quote' | 'person' | 'timeline' | 'file';
  id: string;
  message: string;
  suggestions?: string[];
}

export function loadSeeds(dir: string): SeedsBundle {
  const read = <T>(file: string, key: string): { reviewed: boolean; items: T[] } => {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) throw new Error(`找不到 seeds 檔案：${full}`);
    const doc = parseYaml(fs.readFileSync(full, 'utf8')) as SeedsFile<T> | null;
    if (!doc || typeof doc !== 'object') throw new Error(`${file} 不是有效的 YAML 物件`);
    const items = doc[key];
    if (!Array.isArray(items)) throw new Error(`${file} 缺少 ${key} 陣列`);
    return { reviewed: doc.reviewed === true, items: items as T[] };
  };

  const persons = read<PersonSeed>('persons.yaml', 'persons');
  const allusions = read<AllusionSeed>('allusions.yaml', 'allusions');
  const quotes = read<QuoteSeed>('quotes.yaml', 'quotes');
  const timeline = read<TimelineSeed>('timeline.yaml', 'timeline');

  return {
    reviewed: persons.reviewed && allusions.reviewed && quotes.reviewed && timeline.reviewed,
    persons: persons.items,
    allusions: allusions.items,
    quotes: quotes.items,
    timeline: timeline.items,
  };
}

/** 比對用正規化：去掉所有空白（含全角空格）；標點保留。 */
export function normalizeText(s: string): string {
  return s.replace(/[\s\u3000]+/g, '');
}

function ngrams(s: string, n: number): Set<string> {
  const out = new Set<string>();
  const clean = normalizeText(s);
  for (let i = 0; i + n <= clean.length; i += 1) out.add(clean.slice(i, i + n));
  return out;
}

function overlapScore(a: string, b: string): number {
  const ga = ngrams(a, 4);
  if (ga.size === 0) return 0;
  const gb = ngrams(b, 4);
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit += 1;
  return hit / ga.size;
}

/** 把一段拆成句子（中文標點），供「最接近的候選句」提示用。 */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[。！？；])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

interface CorpusPassage {
  id: string;
  chapterNo: number;
  seq: number;
  text: string;
}

function loadCorpus(store: {
  listChapters(): { no: number }[];
  getChapter(
    no: number,
  ): { chapter: { no: number }; passages: { id: string; seq: number; text: string }[] } | null;
}): CorpusPassage[] {
  const out: CorpusPassage[] = [];
  for (const ch of store.listChapters()) {
    const detail = store.getChapter(ch.no);
    if (!detail) continue;
    for (const p of detail.passages) {
      out.push({ id: p.id, chapterNo: ch.no, seq: p.seq, text: p.text });
    }
  }
  return out;
}

/** 在候選段落裡找與 seed 文字最像的句子（給人看的提示）。 */
function suggest(candidates: CorpusPassage[], text: string, limit = 3): string[] {
  const scored: { score: number; label: string }[] = [];
  for (const p of candidates) {
    for (const s of sentences(p.text)) {
      const score = overlapScore(text, s);
      if (score > 0.15) {
        scored.push({ score, label: `第${p.chapterNo}回 第${p.seq}段：${s.slice(0, 60)}` });
      }
    }
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => `${s.label}（相似度 ${(s.score * 100).toFixed(0)}%）`);
}

export interface BuildIndexResult {
  data: IndexData;
  issues: SeedIssue[];
  warnings: string[];
  stats: {
    persons: number;
    relations: number;
    personPassages: number;
    allusions: number;
    quotes: number;
    timeline: number;
    personsWithoutPassages: string[];
    aliasesNeverSeen: string[];
  };
}

/**
 * 由 seeds + 原文組出六張表的內容（純函式，不碰資料庫 → 可單測）。
 */
export function buildIndexData(seeds: SeedsBundle, corpus: CorpusPassage[]): BuildIndexResult {
  const issues: SeedIssue[] = [];
  const warnings: string[] = [];
  const reviewedFlag: 0 | 1 = seeds.reviewed ? 1 : 0;

  // ---- 人物出場段落抽取（姓名 + 別稱在段落文字中出現） ----
  const personPassages: PersonPassagePair[] = [];
  const seenPair = new Set<string>();
  const firstLast = new Map<string, { first: number; last: number }>();
  const aliasSeen = new Map<string, boolean>();

  for (const seed of seeds.persons) {
    if (!seed.id?.startsWith('p-'))
      issues.push({ kind: 'person', id: seed.id ?? '?', message: 'id 必須是 p- 開頭' });
    if (!seed.name) issues.push({ kind: 'person', id: seed.id ?? '?', message: '缺少 name' });
    if (!seed.summary) issues.push({ kind: 'person', id: seed.id ?? '?', message: '缺少 summary' });
    const terms = [seed.name, ...(seed.alias ?? [])].filter((t) => typeof t === 'string' && t.length >= 2);
    for (const term of terms) aliasSeen.set(`${seed.id}|${term}`, false);
    for (const p of corpus) {
      if (!terms.some((t) => p.text.includes(t))) continue;
      const key = `${seed.id}|${p.id}`;
      if (seenPair.has(key)) continue;
      seenPair.add(key);
      personPassages.push({ personId: seed.id, passageId: p.id });
      const span = firstLast.get(seed.id);
      if (!span) firstLast.set(seed.id, { first: p.chapterNo, last: p.chapterNo });
      else {
        if (p.chapterNo < span.first) span.first = p.chapterNo;
        if (p.chapterNo > span.last) span.last = p.chapterNo;
      }
    }
  }
  // 別稱是否真的出現過（沒出現代表種子寫錯字或原文用字不同）
  const aliasesNeverSeen: string[] = [];
  for (const seed of seeds.persons) {
    for (const term of [seed.name, ...(seed.alias ?? [])]) {
      const key = `${seed.id}|${term}`;
      if (aliasSeen.get(key) === false && !corpus.some((p) => p.text.includes(term))) {
        aliasesNeverSeen.push(`${seed.name}（${term}）`);
      }
    }
  }
  for (const miss of aliasesNeverSeen) warnings.push(`別稱在原文中找不到：${miss}`);

  const persons: PersonRow[] = seeds.persons.map((seed) => {
    const span = firstLast.get(seed.id);
    return {
      id: seed.id,
      name: seed.name,
      nameS: toSimplified(seed.name),
      zi: seed.zi ?? null,
      alias: seed.alias && seed.alias.length > 0 ? seed.alias.join('、') : null,
      camp: seed.camp ?? null,
      firstChapter: span?.first ?? null,
      lastChapter: span?.last ?? null,
      summary: seed.summary,
      deeds: seed.deeds ?? [],
      reviewed: reviewedFlag,
    };
  });

  const relations = seeds.persons.flatMap((seed) =>
    (seed.relations ?? []).map((r) => ({
      personId: seed.id,
      name: r.name,
      personRef: r.ref ?? null,
      type: r.type,
    })),
  );

  const personsWithoutPassages = persons
    .filter((p) => p.firstChapter === null)
    .map((p) => `${p.name}（${p.id}）`);
  for (const miss of personsWithoutPassages) {
    issues.push({ kind: 'person', id: miss, message: '姓名與別稱在 120 回原文中都找不到出場段落' });
  }

  // ---- 典故 ----
  const allusions = seeds.allusions.map((seed) => {
    const from = seed.chapter_from ?? 1;
    const to = seed.chapter_to ?? from;
    if (from < 1 || to > 120 || from > to) {
      issues.push({ kind: 'allusion', id: seed.id, message: `回號範圍不合法：${from}–${to}` });
    }
    const inRange = corpus.filter((p) => p.chapterNo >= from && p.chapterNo <= to);
    const needle = normalizeText(seed.match ?? seed.text.slice(0, 12));
    let located = inRange.find((p) => normalizeText(p.text).includes(needle)) ?? null;
    if (!located) {
      // match 可能寫得太寬或抄錯，退回用整段引文定位（略去空白）
      const full = normalizeText(seed.text);
      located = corpus.find((p) => normalizeText(p.text).includes(full)) ?? null;
      if (located) {
        warnings.push(
          `${seed.id}：“match” 沒命中，改用整段引文定位到第${located.chapterNo}回第${located.seq}段`,
        );
      }
    }
    if (!located) {
      issues.push({
        kind: 'allusion',
        id: seed.id,
        message: `在第${from}–${to}回找不到引文：${seed.text.slice(0, 24)}…`,
        suggestions: suggest(inRange.length > 0 ? inRange : corpus, seed.text),
      });
      return {
        id: seed.id,
        name: seed.name,
        nameS: toSimplified(seed.name),
        chapterFrom: seed.chapter_from ?? null,
        chapterTo: seed.chapter_to ?? null,
        passageId: null,
        text: seed.text,
        meaning: seed.meaning,
        reviewed: reviewedFlag,
      };
    }
    const ok = normalizeText(located.text).includes(normalizeText(seed.text));
    if (!ok) {
      issues.push({
        kind: 'allusion',
        id: seed.id,
        message: `引文與第${located.chapterNo}回第${located.seq}段的原文不完全一致（段落已定位，但 text 對不上）`,
        suggestions: suggest([located], seed.text),
      });
    }
    return {
      id: seed.id,
      name: seed.name,
      nameS: toSimplified(seed.name),
      chapterFrom: seed.chapter_from ?? null,
      chapterTo: seed.chapter_to ?? null,
      passageId: located.id,
      text: seed.text,
      meaning: seed.meaning,
      reviewed: reviewedFlag,
    };
  });

  // ---- 名句（依回號 + 引文定位段落） ----
  const quotes = seeds.quotes.map((seed) => {
    const chapter = seed.chapter;
    const inChapter = corpus.filter((p) => p.chapterNo === chapter);
    const full = normalizeText(seed.text);
    const located = inChapter.find((p) => normalizeText(p.text).includes(full)) ?? null;
    if (chapter < 1 || chapter > 120) {
      issues.push({ kind: 'quote', id: `ch${chapter}`, message: `回號不合法：${chapter}` });
    }
    if (!located) {
      issues.push({
        kind: 'quote',
        id: `ch${chapter}`,
        message: `在第${chapter}回找不到引文：${seed.text.slice(0, 24)}…`,
        suggestions: suggest(inChapter.length > 0 ? inChapter : corpus, seed.text),
      });
    }
    return {
      text: seed.text,
      fromLabel: `第${chapter}回`,
      passageId: located?.id ?? null,
      meaning: seed.meaning ?? null,
      reviewed: reviewedFlag,
    };
  });

  // ---- 年表 ----
  const timeline = seeds.timeline.map((seed) => {
    if (!seed.year || !seed.event) {
      issues.push({ kind: 'timeline', id: seed.year ?? '?', message: '缺少 year 或 event' });
    }
    if (seed.chapter !== undefined && (seed.chapter < 1 || seed.chapter > 120)) {
      issues.push({ kind: 'timeline', id: seed.year, message: `回號不合法：${seed.chapter}` });
    }
    return { year: seed.year, event: seed.event, chapterNo: seed.chapter ?? null };
  });

  return {
    data: { persons, relations, personPassages, allusions, quotes, timeline },
    issues,
    warnings,
    stats: {
      persons: persons.length,
      relations: relations.length,
      personPassages: personPassages.length,
      allusions: allusions.length,
      quotes: quotes.length,
      timeline: timeline.length,
      personsWithoutPassages,
      aliasesNeverSeen,
    },
  };
}

// ---------------- CLI ----------------

export interface SeedArgs {
  db: string;
  seeds: string;
  check: boolean;
  force: boolean;
}

export function parseArgs(argv: string[]): SeedArgs {
  const out: SeedArgs = { db: 'data/yanyi.db', seeds: DEFAULT_SEEDS_DIR, check: false, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--db') {
      const value = argv[++i];
      if (!value) throw new Error('--db 需要一個路徑');
      out.db = value;
    } else if (arg === '--seeds') {
      const value = argv[++i];
      if (!value) throw new Error('--seeds 需要一個目錄');
      out.seeds = value;
    } else if (arg === '--check') {
      out.check = true;
    } else if (arg === '--force') {
      out.force = true;
    } else {
      throw new Error(`未知參數：${arg}`);
    }
  }
  return out;
}

export function runSeeds(argv: string[]): { issues: SeedIssue[]; warnings: string[]; written: boolean } {
  const args = parseArgs(argv);
  const seeds = loadSeeds(args.seeds);
  const store = openStore({ path: args.db });
  try {
    const corpus = loadCorpus(store);
    if (corpus.length === 0) {
      throw new Error('資料庫沒有原文段落，請先跑 pnpm import:source && pnpm import:build');
    }
    const result = buildIndexData(seeds, corpus);

    console.log(`原文段落：${corpus.length}`);
    console.log(
      `人物 ${result.stats.persons}／關係 ${result.stats.relations}／出場段落 ${result.stats.personPassages}／典故 ${result.stats.allusions}／名句 ${result.stats.quotes}／年表 ${result.stats.timeline}`,
    );
    for (const w of result.warnings) console.warn(`⚠️  ${w}`);
    for (const issue of result.issues) {
      console.error(`❌ [${issue.kind}] ${issue.id}：${issue.message}`);
      for (const s of issue.suggestions ?? []) console.error(`     候選：${s}`);
    }

    let written = false;
    if (result.issues.length > 0 && !args.force) {
      console.error(`\n校驗未通過（${result.issues.length} 項），未寫入資料庫。修好 seeds 或加 --force。`);
    } else if (args.check) {
      console.log('\n--check：只校驗，未寫入。');
    } else {
      store.replaceIndexData(result.data);
      const counts = store.metaCounts();
      console.log(
        `\n已寫入：persons=${counts.persons} allusions=${counts.allusions} quotes=${counts.quotes} timeline=${counts.timeline}`,
      );
      written = true;
    }
    return { issues: result.issues, warnings: result.warnings, written };
  } finally {
    store.close();
  }
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isMain()) {
  try {
    const { issues } = runSeeds(process.argv.slice(2));
    process.exit(issues.length > 0 ? 1 : 0);
  } catch (err) {
    console.error(`import:seeds 失敗：${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

export const SEEDS_DIR = DEFAULT_SEEDS_DIR;
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
