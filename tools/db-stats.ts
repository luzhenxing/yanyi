/**
 * pnpm db:stats —— 只读体检：库的规模、一致性，以及检索自测。
 *
 * 默认：打印表规模与一致性提示（不改变任何数据）。
 * --check / --selfcheck：在默认基础上跑 M1 验收（§6.4）：
 *   1. chunks 条数 ≈ 段落数 × 1.x（> 0）
 *   2. embeddings 条数 = chunks 条数，且 dim 全为 1024
 *   3. FTS 行数 = chunks 条数
 *   4. 随机抽 N 块（默认 5），用该块原文里的连续汉字段落查 FTS、用该块自己的向量查 KNN，
 *      两者都应在前 8 名命中它自己
 *   任一不过 → 退出码 1（可直接当验收命令用）。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { blobToVec } from '@yanyi/core/embed';
import { DEFAULT_DB_PATH, openStore } from '@yanyi/storage';
import type { Store } from '@yanyi/storage';

interface Options {
  db: string;
  check: boolean;
  samples: number;
  topN: number;
}

function printHelp(): void {
  console.log(`用法：pnpm db:stats [选项]

  --db <path>      数据库路径（默认 ${DEFAULT_DB_PATH}）
  --check          跑 M1 验收（规模 + 一致性 + 检索自测），不过则退出码 1
  --selfcheck      同 --check
  --samples <n>    自测抽样块数（默认 5）
  --topN <n>       自测取前几名算命中（默认 8）
`);
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { db: DEFAULT_DB_PATH, check: false, samples: 5, topN: 8 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--db':
        opts.db = argv[++i] ?? opts.db;
        break;
      case '--check':
      case '--selfcheck':
        opts.check = true;
        break;
      case '--samples':
        opts.samples = Number(argv[++i] ?? '5');
        break;
      case '--topN':
      case '--topn':
        opts.topN = Number(argv[++i] ?? '8');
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

/**
 * 从块的检索文本里取一段**连续汉字**当自测查询词。
 * 必须连续：FTS5 trigram 的 MATCH 是字面匹配，去掉标点后拼起来的词在原文里并不连续，会查不到。
 * 长度取 3–6 字：3 是 trigram 的下限，6 字以上区分度更好。
 */
export function pickSelfQuery(text: string): string | null {
  const lines = text.split('\n');
  const body = lines
    .slice(1)
    .filter((l) => !l.startsWith('注：') && !l.startsWith('人物：'))
    .join('\n');
  if (body.trim() === '') return null;
  const runs = body.match(/\p{Script=Han}{3,}/gu) ?? [];
  if (runs.length === 0) return null;
  const longest = runs.reduce((a, b) => (b.length > a.length ? b : a));
  const width = Math.min(6, longest.length);
  const start = Math.max(0, Math.floor((longest.length - width) / 2));
  return longest.slice(start, start + width);
}

interface Sample {
  chunkId: string;
  passageId: string;
  query: string | null;
  ftsRank: number | null;
  knnRank: number | null;
  knnNote: string;
}

function runSelfCheck(store: Store, samples: number, topN: number): { rows: Sample[]; failed: string[] } {
  const failed: string[] = [];
  const picked = store.db
    .prepare('SELECT id, passage_id AS passageId, text FROM chunks ORDER BY RANDOM() LIMIT ?')
    .all(samples) as { id: string; passageId: string; text: string }[];
  const rows: Sample[] = [];

  for (const c of picked) {
    const query = pickSelfQuery(c.text);
    let ftsRank: number | null = null;
    if (query === null) {
      failed.push(`${c.id}：原文里找不到 ≥4 个连续汉字，无法自测 FTS`);
    } else {
      const hits = store.searchFts(query, { limit: topN });
      const idx = hits.findIndex((h) => h.chunkId === c.id);
      ftsRank = idx === -1 ? null : idx + 1;
      if (ftsRank === null) failed.push(`${c.id}：FTS 查「${query}」前 ${topN} 名没有命中自己`);
    }

    let knnRank: number | null = null;
    let knnNote = '';
    const emb = store.db.prepare('SELECT vec, dim FROM embeddings WHERE chunk_id = ? LIMIT 1').get(c.id) as
      { vec: Buffer; dim: number } | undefined;
    if (emb === undefined) {
      knnNote = '没有 embedding';
      failed.push(`${c.id}：没有 embedding，KNN 无法自测`);
    } else if (!store.vecEnabled) {
      knnNote = 'sqlite-vec 未启用，跳过';
    } else {
      const hits = store.knn(blobToVec(emb.vec), { limit: topN });
      const idx = hits.findIndex((h) => h.chunkId === c.id);
      knnRank = idx === -1 ? null : idx + 1;
      if (knnRank !== 1) {
        failed.push(`${c.id}：KNN 用自己的向量没排第 1（实际 ${knnRank ?? '未命中'}）`);
      }
    }
    rows.push({ chunkId: c.id, passageId: c.passageId, query, ftsRank, knnRank, knnNote });
  }
  return { rows, failed };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const store = openStore({ path: opts.db });
  const s = store.stats();

  const one = <T>(sql: string): T => store.db.prepare(sql).get() as T;
  const many = <T>(sql: string): T[] => store.db.prepare(sql).all() as T[];

  console.log(`数据库：${s.dbPath}`);
  console.log(
    `schema v${s.schemaVersion}，sqlite-vec ${s.vecEnabled ? '已启用' : '未启用（降级：KNN 不可用）'}`,
  );
  console.log('');
  console.log('规模：');
  console.log(`  chapters   ${s.chapters}`);
  console.log(`  passages   ${s.passages}`);
  console.log(`  chunks     ${s.chunks}`);
  console.log(`  embeddings ${s.embeddings}`);
  console.log(`  fts rows   ${s.ftsRows}`);

  if (s.passages > 0) {
    const extra = one<{ n: number }>('SELECT COUNT(*) AS n FROM chunks WHERE ord > 0');
    console.log(`  切块倍数   ${(s.chunks / s.passages).toFixed(2)}（其中 ord>0 的续块 ${extra.n} 个）`);
  }

  if (s.chunks > 0) {
    const byKind = many<{ kind: string; n: number }>(
      'SELECT kind, COUNT(*) AS n FROM chunks GROUP BY kind ORDER BY n DESC',
    );
    console.log(`  块类型     ${byKind.map((r) => `${r.kind}=${r.n}`).join('  ')}`);
  }
  if (s.embeddings > 0) {
    const byModel = many<{ model: string; dim: number; n: number }>(
      'SELECT model, dim, COUNT(*) AS n FROM embeddings GROUP BY model, dim ORDER BY n DESC',
    );
    for (const r of byModel) console.log(`  向量       ${r.model} dim=${r.dim} × ${r.n}`);
  }

  {
    // 內容覆蓋率（M7 白話、M7 夾注）：讓「有沒有東西給讀者看」一眼可見
    const p = one<{ plain: number; plainReviewed: number }>(
      `SELECT COUNT(*) AS plain, COALESCE(SUM(plain_reviewed), 0) AS plainReviewed
         FROM passages WHERE plain IS NOT NULL AND plain <> ''`,
    );
    const n = one<{ notes: number; reviewedNotes: number; passagesWithNotes: number; words: number }>(
      `SELECT COUNT(*) AS notes,
              COALESCE(SUM(reviewed), 0) AS reviewedNotes,
              COUNT(DISTINCT passage_id) AS passagesWithNotes,
              COUNT(DISTINCT word) AS words
         FROM notes`,
    );
    console.log('');
    console.log('内容覆盖：');
    console.log(
      `  白话       ${p.plain} 段（${s.passages > 0 ? ((p.plain / s.passages) * 100).toFixed(1) : '0'}%）人工校对 ${p.plainReviewed} 段`,
    );
    console.log(
      `  夹注       ${n.notes} 条／${n.passagesWithNotes} 段／${n.words} 个词，其中人工审定 ${n.reviewedNotes} 条`,
    );
  }

  const problems: string[] = [];
  if (s.chunks !== s.passages && s.passages > 0 && s.chunks < s.passages) {
    problems.push(`chunks(${s.chunks}) 少于 passages(${s.passages})：有段落没切出块`);
  }
  if (s.embeddings !== s.chunks) {
    problems.push(`embeddings(${s.embeddings}) ≠ chunks(${s.chunks})：重跑 pnpm import:build 续算`);
  }
  if (s.ftsRows !== s.chunks) {
    problems.push(`fts rows(${s.ftsRows}) ≠ chunks(${s.chunks})：需要重建 FTS`);
  }
  const badDim = one<{ n: number }>('SELECT COUNT(*) AS n FROM embeddings WHERE dim <> 1024').n;
  if (badDim > 0) problems.push(`有 ${badDim} 条 embedding 维度不是 1024`);

  if (problems.length > 0) {
    console.log('');
    console.log('一致性问题：');
    for (const p of problems) console.log(`  ! ${p}`);
  } else if (s.chunks > 0) {
    console.log('');
    console.log('一致性：OK');
  }

  let failures: string[] = [];
  if (opts.check) {
    console.log('');
    console.log(`检索自测（随机 ${opts.samples} 块，前 ${opts.topN} 名算命中）：`);
    if (s.chunks === 0) {
      failures.push('库里没有 chunks');
    } else {
      const { rows, failed } = runSelfCheck(store, opts.samples, opts.topN);
      for (const r of rows) {
        const fts = r.ftsRank === null ? '未命中' : `#${r.ftsRank}`;
        const knn = r.knnNote !== '' ? r.knnNote : r.knnRank === null ? '未命中' : `#${r.knnRank}`;
        console.log(`  ${r.chunkId}  查询「${r.query ?? '—'}」  FTS ${fts}  KNN ${knn}`);
      }
      failures = failed;
    }
    failures = [...problems, ...failures];
  }

  if (opts.check) {
    if (failures.length > 0) {
      console.log('');
      console.log(`验收不通过，${failures.length} 项：`);
      for (const f of failures) console.log(`  ✗ ${f}`);
      store.close();
      process.exit(1);
    }
    console.log('');
    console.log('验收通过 ✓');
  }

  store.close();
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err: unknown) => {
    console.error('db:stats 失败：', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
