/**
 * pnpm import:export —— 从库里导出 Markdown 备份到 data/exports/
 *
 * 用途：数据库是唯一的真源，但原文需要一份人能直接读/能进 git 的文本备份。
 * 属性：**只读数据库**（不动任何表），可重复执行，输出幂等。
 *
 * 产出：
 *   data/exports/chapter-001.md … chapter-120.md   每回一个文件
 *   data/exports/manifest.json                     清单（.gitignore 已忽略 *.json）
 *   加 --single 时额外产出 data/exports/all-chapters.md
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { DEFAULT_DB_PATH, openStore } from '@yanyi/storage';
import type { ChapterRow, PassageRow } from '@yanyi/storage/types';

const DEFAULT_OUT_DIR = 'data/exports';

interface Options {
  db: string;
  out: string;
  single: boolean;
  chapters: number[] | null;
}

function printHelp(): void {
  console.log(`用法：pnpm import:export [选项]

  --db <path>        数据库路径（默认 ${DEFAULT_DB_PATH}）
  --out <dir>        输出目录（默认 ${DEFAULT_OUT_DIR}）
  --chapters <range> 只导出这些回，如 1-20,35（默认全部）
  --single           额外产出一个合并文件 all-chapters.md
`);
}

function parseRange(spec: string): number[] {
  const out: number[] = [];
  for (const part of spec.split(',')) {
    const t = part.trim();
    if (t === '') continue;
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(t);
    if (m) {
      for (let n = Number(m[1]); n <= Number(m[2]); n += 1) out.push(n);
    } else if (/^\d+$/.test(t)) {
      out.push(Number(t));
    } else {
      throw new Error(`--chapters 格式不对：${t}（应为 1-20,35）`);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { db: DEFAULT_DB_PATH, out: DEFAULT_OUT_DIR, single: false, chapters: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--db':
        opts.db = argv[++i] ?? opts.db;
        break;
      case '--out':
        opts.out = argv[++i] ?? opts.out;
        break;
      case '--chapters':
        opts.chapters = parseRange(argv[++i] ?? '');
        break;
      case '--single':
        opts.single = true;
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
        break;
      default:
        throw new Error(`未知参数：${a}（--help 看用法）`);
    }
  }
  return opts;
}

export function chapterFileName(no: number): string {
  return `chapter-${String(no).padStart(3, '0')}.md`;
}

/** 单回 Markdown：段 id 用 HTML 注释保留，方便人工校对后回填 */
export function renderChapter(chapter: ChapterRow, passages: PassageRow[], generatedAt: string): string {
  const lines: string[] = [];
  lines.push('---');
  lines.push(`chapter: ${chapter.no}`);
  lines.push(`title: ${chapter.title}`);
  lines.push(`passages: ${passages.length}`);
  lines.push(`source: public-domain`);
  lines.push(`generatedAt: ${generatedAt}`);
  lines.push(`note: 自动导出，请勿手工编辑本文件；改动请进数据库。`);
  lines.push('---');
  lines.push('');
  lines.push(`# ${chapter.title}`);
  lines.push('');
  for (const p of passages) {
    lines.push(`<!-- ${p.id} -->`);
    lines.push('');
    lines.push(p.text);
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const opts = parseArgs(process.argv.slice(2));
  const store = openStore({ path: opts.db });
  const generatedAt = new Date().toISOString();

  const wanted = opts.chapters === null ? null : new Set(opts.chapters);
  const chapters = store.listChapters().filter((c) => wanted === null || wanted.has(c.no));
  if (chapters.length === 0) throw new Error('库里没有章节 —— 先跑 pnpm import:build');

  await mkdir(opts.out, { recursive: true });
  const files: { file: string; chapter: number; passages: number; bytes: number }[] = [];
  const singles: string[] = [];
  let totalPassages = 0;

  for (const c of chapters) {
    const got = store.getChapter(c.no);
    if (got === null) continue;
    const md = renderChapter(got.chapter, got.passages, generatedAt);
    const file = chapterFileName(c.no);
    await writeFile(path.join(opts.out, file), md, 'utf8');
    files.push({
      file,
      chapter: c.no,
      passages: got.passages.length,
      bytes: Buffer.byteLength(md, 'utf8'),
    });
    totalPassages += got.passages.length;
    if (opts.single) singles.push(md);
  }

  if (opts.single && singles.length > 0) {
    const all = `${singles.join('\n---\n\n')}`;
    await writeFile(path.join(opts.out, 'all-chapters.md'), all, 'utf8');
    files.push({
      file: 'all-chapters.md',
      chapter: 0,
      passages: totalPassages,
      bytes: Buffer.byteLength(all, 'utf8'),
    });
  }

  const manifest = {
    generatedAt,
    db: store.dbPath,
    chapters: chapters.length,
    passages: totalPassages,
    files,
  };
  await writeFile(path.join(opts.out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(`导出完成：${chapters.length} 回 / ${totalPassages} 段 → ${opts.out}`);
  console.log(
    `  ${files.length} 个文件，共 ${(files.reduce((s, f) => s + f.bytes, 0) / 1024).toFixed(0)} KB`,
  );
  console.log(`  清单：${path.join(opts.out, 'manifest.json')}`);
  console.log(`  用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  store.close();
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err: unknown) => {
    console.error('import:export 失败：', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
