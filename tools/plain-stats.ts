/**
 * pnpm plain:stats —— 白话（M7）只读体检：覆盖率、长度分布、待审清单比例。
 *
 * 默认：打印覆盖率（哪些回还没补齐）、plain_reviewed 统计、长度比分布，
 *       以及 data/exports/plain-report.json 里的待审段数与原因直方图（不改变任何数据）。
 * --check：按设计 §6.2 的验收门槛判定，不过则退出码 1：
 *   1. 120 回全部有 plain（每回所有段落都非空）——覆盖 100%
 *   2. 待审清单 < 10%
 *   （「抽 20 段人工确认意思没被改反」是人工项，脚本不判，只在结尾提醒。）
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { DEFAULT_DB_PATH, openStore } from '@yanyi/storage';
import type { Store } from '@yanyi/storage';

import { LENGTH_MAX, LENGTH_MIN, LENGTH_SKIP_CHARS, REVIEW_RATE_LIMIT, cleanChars } from './import/plain.ts';

interface Options {
  db: string;
  report: string;
  check: boolean;
  samples: number;
}

const DEFAULT_REPORT = 'data/exports/plain-report.json';

function printHelp(): void {
  console.log(`用法：pnpm plain:stats [选项]

  --db <path>      数据库路径（默认 ${DEFAULT_DB_PATH}）
  --report <path>  白话报告 json（默认 ${DEFAULT_REPORT}）
  --check          跑 M7 验收门槛（覆盖率 100% + 待审 < ${(REVIEW_RATE_LIMIT * 100).toFixed(0)}%），不过则退出码 1
  --samples <n>    打印几条「最短/最长」段落样本（默认 3，0 表示不打印）
`);
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { db: DEFAULT_DB_PATH, report: DEFAULT_REPORT, check: false, samples: 3 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--db':
        opts.db = argv[++i] ?? opts.db;
        break;
      case '--report':
        opts.report = argv[++i] ?? opts.report;
        break;
      case '--check':
        opts.check = true;
        break;
      case '--samples':
        opts.samples = Number(argv[++i] ?? '3');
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

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[idx] ?? null;
}

const ratio = (n: number, total: number): string =>
  total === 0 ? '—' : `${((n / total) * 100).toFixed(1)}%`;

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (!existsSync(opts.db)) {
    console.error(`数据库不存在：${opts.db}`);
    process.exit(2);
  }

  const store: Store = openStore({ path: opts.db });
  try {
    const chapters = store.listChapterSummaries();
    const perChapter: { no: number; total: number; filled: number; reviewed: number }[] = [];
    const ratios: number[] = [];
    const outOfRange: { id: string; ratio: number }[] = [];
    let total = 0;
    let filled = 0;
    let reviewed = 0;
    const samples: { id: string; ratio: number }[] = [];

    for (const summary of chapters) {
      const detail = store.getChapter(summary.no);
      if (detail === null) continue;
      let chapterFilled = 0;
      let chapterReviewed = 0;
      for (const passage of detail.passages) {
        total += 1;
        const plain = passage.plain;
        if (plain === null || plain === undefined || plain.trim() === '') continue;
        filled += 1;
        chapterFilled += 1;
        if (passage.plainReviewed === 1) {
          reviewed += 1;
          chapterReviewed += 1;
        }
        const sourceChars = cleanChars(passage.text).length;
        const plainChars = cleanChars(plain).length;
        if (sourceChars >= LENGTH_SKIP_CHARS) {
          const r = plainChars / sourceChars;
          ratios.push(r);
          samples.push({ id: passage.id, ratio: r });
          if (r < LENGTH_MIN || r > LENGTH_MAX) outOfRange.push({ id: passage.id, ratio: r });
        }
      }
      perChapter.push({
        no: summary.no,
        total: detail.passages.length,
        filled: chapterFilled,
        reviewed: chapterReviewed,
      });
    }

    const full = perChapter.filter((c) => c.filled === c.total && c.total > 0);
    const partial = perChapter.filter((c) => c.filled !== c.total);

    console.log('【白话覆盖率】');
    console.log(`  段落总数        ${total}`);
    console.log(`  已有白话        ${filled}（${ratio(filled, total)}）`);
    console.log(`  完整覆盖的回    ${full.length} / ${perChapter.length}`);
    console.log(`  已人工校对      ${reviewed}（plain_reviewed=1；AI 生成的段落保持 0）`);
    if (partial.length > 0) {
      const head = partial
        .slice(0, 10)
        .map((c) => `第${c.no}回 ${c.filled}/${c.total}`)
        .join('、');
      console.log(`  未补齐          ${partial.length} 回：${head}${partial.length > 10 ? ' …' : ''}`);
    }

    const sorted = [...ratios].sort((a, b) => a - b);
    console.log('\n【长度比（白话实字数 / 原文实字数，原文 ≥40 实字的段落）】');
    console.log(
      `  min ${percentile(sorted, 0)?.toFixed(2) ?? '—'} / p10 ${percentile(sorted, 0.1)?.toFixed(2) ?? '—'} / 中位 ${
        percentile(sorted, 0.5)?.toFixed(2) ?? '—'
      } / p90 ${percentile(sorted, 0.9)?.toFixed(2) ?? '—'} / max ${percentile(sorted, 1)?.toFixed(2) ?? '—'}（${sorted.length} 段）`,
    );
    console.log(`  超出 0.5–2.0 区间 ${outOfRange.length}（${ratio(outOfRange.length, sorted.length)}）`);
    if (opts.samples > 0 && samples.length > 0) {
      const byRatio = [...samples].sort((a, b) => a.ratio - b.ratio);
      const shortest = byRatio.slice(0, opts.samples).map((s) => `${s.id}=${s.ratio.toFixed(2)}`);
      const longest = byRatio
        .slice(-opts.samples)
        .reverse()
        .map((s) => `${s.id}=${s.ratio.toFixed(2)}`);
      console.log(`  最短：${shortest.join('、')}`);
      console.log(`  最长：${longest.join('、')}`);
    }

    let reviewRate: number | null = null;
    if (existsSync(opts.report)) {
      const report = JSON.parse(readFileSync(opts.report, 'utf8')) as {
        generatedAt?: string;
        modelA?: string;
        modelB?: string;
        totals?: {
          selected?: number;
          translated?: number;
          failed?: number;
          reviewNeeded?: number;
          verse?: number;
        };
        usageTokens?: number;
        checks?: Record<string, number>;
        jaccard?: { min?: number | null; median?: number | null };
        review?: { id: string; chapterNo: number; verse: boolean; reasons: string[] }[];
      };
      const translated = report.totals?.translated ?? 0;
      const reviewNeeded = report.totals?.reviewNeeded ?? report.review?.length ?? 0;
      reviewRate = translated > 0 ? reviewNeeded / translated : null;
      console.log('\n【待审清单（来自报告）】');
      console.log(`  报告          ${opts.report}（${report.generatedAt ?? '—'}）`);
      console.log(`  模型          A=${report.modelA ?? '—'} / B=${report.modelB ?? '—'}`);
      console.log(
        `  选中 ${report.totals?.selected ?? 0} / 已译 ${translated} / 失败 ${report.totals?.failed ?? 0} / 韵文 ${
          report.totals?.verse ?? 0
        }`,
      );
      console.log(
        `  需人工看      ${reviewNeeded}（${reviewRate === null ? '—' : `${(reviewRate * 100).toFixed(1)}%`}）`,
      );
      console.log(
        `  jaccard       min ${report.jaccard?.min?.toFixed(2) ?? '—'} / 中位 ${report.jaccard?.median?.toFixed(2) ?? '—'}`,
      );
      console.log(`  用量          ${(report.usageTokens ?? 0).toLocaleString('en-US')} tokens`);
      const kinds = new Map<string, number>();
      for (const entry of report.review ?? []) {
        for (const reason of entry.reasons) {
          const kind = reason.split('(')[0] ?? reason;
          kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
        }
      }
      const kindLine = [...kinds.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${k} ${n}`)
        .join('、');
      console.log(`  原因分布      ${kindLine === '' ? '（无）' : kindLine}`);
    } else {
      console.log(`\n【待审清单】未找到报告 ${opts.report}（还没跑过 import:plain？）`);
    }

    if (opts.check) {
      const coverageOk = full.length === perChapter.length && perChapter.length > 0;
      const reviewOk = reviewRate !== null && reviewRate < REVIEW_RATE_LIMIT;
      console.log('\n【M7 验收】');
      console.log(
        `  ${coverageOk ? '✅' : '❌'} 120 回全部有白话（完整覆盖 ${full.length}/${perChapter.length}）`,
      );
      console.log(
        `  ${reviewOk ? '✅' : '❌'} 待审清单 < ${(REVIEW_RATE_LIMIT * 100).toFixed(0)}%（实际 ${
          reviewRate === null ? '—' : `${(reviewRate * 100).toFixed(1)}%`
        }）`,
      );
      console.log('  ⚠️ 人工项：抽 20 段确认意思没被改反（脚本不判）');
      if (!coverageOk || !reviewOk) {
        process.exitCode = 1;
      }
    }
  } finally {
    store.close();
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
