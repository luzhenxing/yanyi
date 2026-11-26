/**
 * pnpm import:build —— 建库：data/source → data/yanyi.db
 *
 * 流程（设计文档 §6.4）：
 *   1. 读 data/source/chapter-*.txt（第 1 行回目，其后一行一段）
 *   2. 写 chapters / passages（繁體 canonical + 簡體快照）
 *   3. core.chunkPassage 切片 → chunks
 *   4. embeddings（按 contentHash 去重，只算缺的/变了的）
 *   5. 重建 FTS5（trigram）
 *
 * 事务策略（与设计 §6.4「全部寫在一個事務裡」的差异，故意为之）：
 *   内容层（chapters/passages/chunks/FTS）在**单个事务**里提交，失败整体回滚；
 *   embedding 是网络操作（数千块 = 数百次请求），**不放进同一个长事务**——否则一次
 *   网络抖动会回滚掉前面十几分钟的成果，而且长时间持写锁。改为「每 200 块一个事务」，
 *   配合 contentHash 去重，失败后重跑 `pnpm import:build` 即可续算。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { chunkPassage, type PassageForChunk } from '@yanyi/core/chunk';
import { contentHash, embedTexts, vecToBlob } from '@yanyi/core/embed';
import { readEmbedConfig, type ModelConfig } from '@yanyi/core/env';
import { toSimplified } from '@yanyi/core/script';
import { DEFAULT_DB_PATH, openStore } from '@yanyi/storage';
import type { ChapterRow, ChunkRow, EmbeddingRow, PassageRow, Store } from '@yanyi/storage/types';

const DEFAULT_SOURCE_DIR = 'data/source';
const OUTER_BATCH = 200; // 每个外层事务处理多少块（内部仍是 10 条一请求）

export interface BuildOptions {
  db: string;
  source: string;
  chapters: number[] | null;
  contentOnly: boolean;
  embedOnly: boolean;
  noEmbed: boolean;
}

export interface BuildResult {
  chapters: number;
  passages: number;
  chunksWritten: number;
  ftsRows: number;
  embeddingsPending: number;
  embeddingsWritten: number;
  dim: number;
}

function printHelp(): void {
  console.log(`用法：pnpm import:build [选项]

  --db <path>        数据库路径（默认 ${DEFAULT_DB_PATH}）
  --source <dir>     原文目录（默认 ${DEFAULT_SOURCE_DIR}）
  --chapters <range> 只建这些回，如 1-20,35（默认全部）
  --content-only     只重建内容层（chapters/passages/chunks/FTS），不算 embedding
  --embed-only       只补算缺少/过期的 embedding（等于 --only-missing）
  --only-missing     同 --embed-only
  --no-embed         跳过 embedding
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

export function parseArgs(argv: string[]): BuildOptions {
  const opts: BuildOptions = {
    db: DEFAULT_DB_PATH,
    source: DEFAULT_SOURCE_DIR,
    chapters: null,
    contentOnly: false,
    embedOnly: false,
    noEmbed: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--db':
        opts.db = argv[++i] ?? opts.db;
        break;
      case '--source':
        opts.source = argv[++i] ?? opts.source;
        break;
      case '--chapters':
        opts.chapters = parseRange(argv[++i] ?? '');
        break;
      case '--content-only':
        opts.contentOnly = true;
        break;
      case '--embed-only':
      case '--only-missing':
        opts.embedOnly = true;
        break;
      case '--no-embed':
        opts.noEmbed = true;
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
  if (opts.contentOnly && opts.embedOnly) throw new Error('--content-only 与 --embed-only 不能同时用');
  return opts;
}

export interface ChapterFile {
  no: number;
  title: string;
  paragraphs: string[];
}

/** 读一个 chapter-NNN.txt：第 1 行回目，其后一行一段（契约 docs/m1-contracts.md §3.1） */
export function parseChapterFile(fileName: string, raw: string): ChapterFile {
  const no = Number(/(\d{3})/.exec(path.basename(fileName))?.[1] ?? '0');
  if (!Number.isInteger(no) || no < 1 || no > 120)
    throw new Error(`${fileName}：文件名里读不到 1-120 的回号`);
  const lines = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const title = lines[0];
  if (title === undefined) throw new Error(`${fileName}：空文件`);
  return { no, title, paragraphs: lines.slice(1) };
}

export async function loadChapters(sourceDir: string, only: number[] | null): Promise<ChapterFile[]> {
  const entries = (await readdir(sourceDir)).filter((f) => /^chapter-\d{3}\.txt$/.test(f)).sort();
  if (entries.length === 0) {
    throw new Error(`${sourceDir} 里没有 chapter-NNN.txt —— 先跑 pnpm import:source`);
  }
  const wanted = only === null ? null : new Set(only);
  const out: ChapterFile[] = [];
  for (const f of entries) {
    const ch = parseChapterFile(f, await readFile(path.join(sourceDir, f), 'utf8'));
    if (wanted !== null && !wanted.has(ch.no)) continue;
    if (ch.paragraphs.length === 0) {
      console.warn(`  ! 跳过第 ${ch.no} 回：没有正文段落`);
      continue;
    }
    out.push(ch);
  }
  return out;
}

export function passageId(chapterNo: number, seq: number): string {
  return `c${String(chapterNo).padStart(3, '0')}-p${String(seq).padStart(3, '0')}`;
}

/** 由章节文件构造入库行（纯函数，便于单测） */
export function buildRows(chapters: ChapterFile[]): {
  chapters: ChapterRow[];
  passages: PassageRow[];
  chunks: ChunkRow[];
} {
  const chapterRows: ChapterRow[] = [];
  const passageRows: PassageRow[] = [];
  const chunkRows: ChunkRow[] = [];
  for (const ch of chapters) {
    chapterRows.push({ no: ch.no, title: ch.title, titleS: toSimplified(ch.title) });
    for (let i = 0; i < ch.paragraphs.length; i += 1) {
      const seq = i + 1;
      const text = ch.paragraphs[i] as string;
      const id = passageId(ch.no, seq);
      passageRows.push({
        id,
        chapterNo: ch.no,
        seq,
        text,
        textS: toSimplified(text),
        plain: null,
        plainReviewed: 0,
        source: 'public-domain',
      });
      const input: PassageForChunk = {
        id,
        chapterNo: ch.no,
        seq,
        text,
        chapterTitle: ch.title,
        notes: [],
        persons: [],
      };
      chunkRows.push(...chunkPassage(input));
    }
  }
  return { chapters: chapterRows, passages: passageRows, chunks: chunkRows };
}

/** 内容层：单事务写入 chapters / passages / chunks + 重建 FTS */
export function buildContent(
  store: Store,
  chapters: ChapterFile[],
): { rows: { chapters: number; passages: number; chunks: number }; chunksWritten: number; ftsRows: number } {
  const built = buildRows(chapters);
  const applied = store.transaction(() => {
    store.upsertChapters(built.chapters);
    store.upsertPassages(built.passages);
    store.clearChunks(chapters.map((c) => c.no));
    const n = store.upsertChunks(built.chunks);
    const fts = store.rebuildFts();
    return { n, fts };
  });
  return {
    rows: { chapters: built.chapters.length, passages: built.passages.length, chunks: built.chunks.length },
    chunksWritten: applied.n,
    ftsRows: applied.fts,
  };
}

export interface EmbedPendingResult {
  pending: number;
  written: number;
  skipped: number;
  dim: number;
}

/**
 * embedding：只算「库里没有」或「hash 与当前文本不符」的块。
 * 每 OUTER_BATCH 块一个事务 —— 中断后重跑即续算。
 */
export async function embedPending(
  store: Store,
  cfg: ModelConfig,
  onProgress?: (done: number, total: number, etaSeconds: string) => void,
): Promise<EmbedPendingResult> {
  const rows = store.db
    .prepare(
      `SELECT c.id AS id, c.text AS text, e.hash AS hash
         FROM chunks c
         LEFT JOIN embeddings e ON e.chunk_id = c.id AND e.model = ?
        ORDER BY c.id`,
    )
    .all(cfg.model) as { id: string; text: string; hash: string | null }[];
  const todo = rows.filter((r) => r.hash === null || r.hash !== contentHash(r.text, cfg.model));

  let done = 0;
  let dim = 0;
  const startedAt = Date.now();
  for (let i = 0; i < todo.length; i += OUTER_BATCH) {
    const slice = todo.slice(i, i + OUTER_BATCH);
    const outcome = await embedTexts(
      slice.map((r) => r.text),
      { model: cfg.model, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, batchSize: 10 },
    );
    if (outcome.vectors.length !== slice.length) {
      throw new Error(`embedding 返回条数不匹配：期望 ${slice.length}，实际 ${outcome.vectors.length}`);
    }
    dim = outcome.dim;
    const now = new Date().toISOString();
    const embRows: EmbeddingRow[] = slice.map((r, j) => ({
      chunkId: r.id,
      model: outcome.model,
      dim: outcome.dim,
      vec: vecToBlob(outcome.vectors[j] as Float32Array),
      hash: contentHash(r.text, outcome.model),
      createdAt: now,
    }));
    store.transaction(() => {
      store.upsertEmbeddings(embRows);
    });
    done += slice.length;
    if (onProgress !== undefined) {
      const secs = (Date.now() - startedAt) / 1000;
      const eta = done > 0 ? ((secs / done) * (todo.length - done)).toFixed(0) : '?';
      onProgress(done, todo.length, eta);
    }
  }
  return { pending: todo.length, written: done, skipped: rows.length - todo.length, dim };
}

/** 完整建库流程（CLI 与测试共用） */
export async function buildFromSource(opts: BuildOptions): Promise<BuildResult> {
  const chapters = await loadChapters(opts.source, opts.chapters);
  if (chapters.length === 0) throw new Error('没有可建的章节');
  const store = openStore({ path: opts.db });
  try {
    store.migrate();
    const result: BuildResult = {
      chapters: chapters.length,
      passages: chapters.reduce((s, c) => s + c.paragraphs.length, 0),
      chunksWritten: 0,
      ftsRows: 0,
      embeddingsPending: 0,
      embeddingsWritten: 0,
      dim: 0,
    };
    if (!opts.embedOnly) {
      const content = buildContent(store, chapters);
      result.chunksWritten = content.chunksWritten;
      result.ftsRows = content.ftsRows;
    }
    if (!opts.noEmbed && !opts.contentOnly) {
      const emb = await embedPending(store, readEmbedConfig());
      result.embeddingsPending = emb.pending;
      result.embeddingsWritten = emb.written;
      result.dim = emb.dim;
    }
    return result;
  } finally {
    store.close();
  }
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const opts = parseArgs(process.argv.slice(2));

  console.log(`[1/5] 读原文：${opts.source}`);
  const chapters = await loadChapters(opts.source, opts.chapters);
  console.log(`      ${chapters.length} 回，共 ${chapters.reduce((s, c) => s + c.paragraphs.length, 0)} 段`);
  if (chapters.length === 0) throw new Error('没有可建的章节');

  const store = openStore({ path: opts.db });
  try {
    console.log(`[2/5] 打开数据库：${store.dbPath}（vecEnabled=${store.vecEnabled}）`);
    const mig = store.migrate();
    console.log(
      `      schema v${mig.version}${mig.applied.length > 0 ? `，本次应用：${mig.applied.join(', ')}` : '（无变更）'}`,
    );

    if (!opts.embedOnly) {
      const content = buildContent(store, chapters);
      console.log(
        `[3/5] 内容层已提交（单事务）：${content.rows.chapters} 回 / ${content.rows.passages} 段 / ` +
          `chunks=${content.chunksWritten} / fts=${content.ftsRows}`,
      );
    } else {
      console.log('[3/5] --embed-only：跳过内容层重建');
    }

    if (!opts.noEmbed && !opts.contentOnly) {
      const cfg = readEmbedConfig();
      console.log(`[4/5] embedding：model=${cfg.model}`);
      const emb = await embedPending(store, cfg, (done, total, eta) => {
        console.log(`      ${done}/${total} 已写库（预计还需 ${eta}s）`);
      });
      console.log(
        `      需算 ${emb.pending}，已算 ${emb.written}，跳过（内容未变）${emb.skipped}` +
          `${emb.dim > 0 ? `，dim=${emb.dim}` : ''}`,
      );
    } else {
      console.log(`[4/5] 跳过 embedding（${opts.contentOnly ? '--content-only' : '--no-embed'}）`);
    }

    const stats = store.stats();
    console.log('[5/5] 完成，库状态：');
    console.log(
      `      chapters=${stats.chapters} passages=${stats.passages} chunks=${stats.chunks} ` +
        `embeddings=${stats.embeddings} fts=${stats.ftsRows} vec=${stats.vecEnabled}`,
    );
    if (stats.embeddings < stats.chunks) {
      console.log(
        `      ! ${stats.chunks - stats.embeddings} 块还没有 embedding —— 重跑 pnpm import:build 续算`,
      );
    }
    console.log(`      用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    store.close();
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err: unknown) => {
    console.error('import:build 失败：', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
