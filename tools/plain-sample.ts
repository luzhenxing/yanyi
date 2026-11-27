/**
 * pnpm plain:sample —— 抽出「人工复核」用的 20 段样本（原文 / 白话 对照）。
 *
 * 设计 §6.2 的验收项之一是「抽 20 段人工确认意思没被改反」——这个脚本只负责
 * 把样本挑出来、写成一份对照表（默认可直接贴进 docs/m7-verification.md 的核对记录），
 * 判定由人来填（每段带一个「判定」复选框）。抽样是确定性的（按 id 排序后等距取），
 * 所以同一次跑出来的样本可复现。
 *
 * 分层：人物相关 / 韵文 / 其他，三组各取若干，避免只抽到叙事散文。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { DEFAULT_DB_PATH, openStore } from '@yanyi/storage';
import type { Store } from '@yanyi/storage';

import { LENGTH_SKIP_CHARS, cleanChars, looksLikeVerse } from './import/plain.ts';

interface Options {
  db: string;
  out: string;
  persons: number;
  verse: number;
  others: number;
  minChars: number;
}

const DEFAULT_OUT = 'data/exports/plain-sample-20.md';

interface Sample {
  id: string;
  chapterNo: number;
  group: string;
  source: string;
  plain: string;
}

function printHelp(): void {
  console.log(`用法：pnpm plain:sample [选项]

  --db <path>        数据库路径（默认 ${DEFAULT_DB_PATH}）
  --out <path>       输出 markdown（默认 ${DEFAULT_OUT}）
  --persons <n>      人物相关组抽几段（默认 8）
  --verse <n>        韵文组抽几段（默认 4）
  --others <n>       其他组抽几段（默认 8）
  --minChars <n>     原文实字少于此数不抽（默认 ${LENGTH_SKIP_CHARS}，短套语没有复核价值）
`);
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    db: DEFAULT_DB_PATH,
    out: DEFAULT_OUT,
    persons: 8,
    verse: 4,
    others: 8,
    minChars: LENGTH_SKIP_CHARS,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--db':
        opts.db = argv[++i] ?? opts.db;
        break;
      case '--out':
        opts.out = argv[++i] ?? opts.out;
        break;
      case '--persons':
        opts.persons = Number(argv[++i] ?? '8');
        break;
      case '--verse':
        opts.verse = Number(argv[++i] ?? '4');
        break;
      case '--others':
        opts.others = Number(argv[++i] ?? '8');
        break;
      case '--minChars':
        opts.minChars = Number(argv[++i] ?? String(LENGTH_SKIP_CHARS));
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
        break;
      default:
        if (a !== undefined && a.startsWith('--')) {
          console.error(`未知选项：${a}`);
          printHelp();
          process.exit(2);
        }
    }
  }
  return opts;
}

/** 按 id 排序后等距取 n 个（确定性，可复现）。 */
function pickEvenly<T>(items: T[], n: number, key: (item: T) => string): T[] {
  const sorted = [...items].sort((a, b) => key(a).localeCompare(key(b)));
  if (n <= 0 || sorted.length === 0) return [];
  if (sorted.length <= n) return sorted;
  const step = sorted.length / n;
  const out: T[] = [];
  for (let i = 0; i < n; i += 1) {
    const item = sorted[Math.floor(i * step)];
    if (item !== undefined) out.push(item);
  }
  return out;
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (!existsSync(opts.db)) {
    console.error(`数据库不存在：${opts.db}`);
    process.exit(2);
  }

  const store: Store = openStore({ path: opts.db });
  try {
    const personPassageIds = new Set<string>();
    for (const person of store.listPersons()) {
      const detail = store.getPersonDetail(person.id);
      if (detail === null) continue;
      for (const ref of detail.passages) personPassageIds.add(ref.passageId);
    }

    const groups: Record<string, Sample[]> = { 人物相关: [], 韵文: [], 其他: [] };
    let missing = 0;
    for (const summary of store.listChapterSummaries()) {
      const chapter = store.getChapter(summary.no);
      if (chapter === null) continue;
      for (const passage of chapter.passages) {
        if (passage.plain === null || passage.plain === undefined || passage.plain.trim() === '') {
          missing += 1;
          continue;
        }
        if (cleanChars(passage.text).length < opts.minChars) continue;
        const base = { id: passage.id, chapterNo: summary.no, source: passage.text, plain: passage.plain };
        const group = personPassageIds.has(passage.id)
          ? '人物相关'
          : looksLikeVerse(passage.text)
            ? '韵文'
            : '其他';
        groups[group]?.push({ ...base, group });
      }
    }

    const chosen: Sample[] = [
      ...pickEvenly(groups['人物相关'] ?? [], opts.persons, (s) => s.id),
      ...pickEvenly(groups['韵文'] ?? [], opts.verse, (s) => s.id),
      ...pickEvenly(groups['其他'] ?? [], opts.others, (s) => s.id),
    ];

    const lines: string[] = [];
    lines.push('# 白话抽样复核（M7 验收：抽 20 段确认意思没被改反）');
    lines.push('');
    lines.push(`生成时间：${new Date().toISOString()}`);
    lines.push(`数据库：${opts.db}`);
    lines.push(
      `候选池：人物相关 ${groups['人物相关']?.length ?? 0} 段 / 韵文 ${groups['韵文']?.length ?? 0} 段 / 其他 ${
        groups['其他']?.length ?? 0
      } 段（原文实字 ≥ ${opts.minChars}；尚未生成白话的 ${missing} 段不计）`,
    );
    lines.push('');
    lines.push(
      '判定方式：逐段读「原文 → 白话」，确认 ① 主要情节与人物关系没被改反 ② 数字、回目、专名没被换掉 ③ 没有添油加醋的新情节。',
    );
    lines.push('');
    chosen.forEach((sample, index) => {
      lines.push(`## 样本 ${index + 1} · 第${sample.chapterNo}回 · \`${sample.id}\`（${sample.group}）`);
      lines.push('');
      lines.push(
        `- 原文（${cleanChars(sample.source).length} 实字）：${sample.source.replaceAll('\n', ' ')}`,
      );
      lines.push(`- 白话（${cleanChars(sample.plain).length} 实字）：${sample.plain.replaceAll('\n', ' ')}`);
      lines.push('- 判定：☐ 通顺且未改反　☐ 需修（说明：）');
      lines.push('');
    });

    const outPath = path.resolve(opts.out);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
    console.log(
      `抽样 ${chosen.length} 段（人物相关 ${Math.min(opts.persons, groups['人物相关']?.length ?? 0)}／韵文 ${Math.min(opts.verse, groups['韵文']?.length ?? 0)}／其他 ${Math.min(opts.others, groups['其他']?.length ?? 0)}）`,
    );
    console.log(`已写入 ${outPath}`);
  } finally {
    store.close();
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
