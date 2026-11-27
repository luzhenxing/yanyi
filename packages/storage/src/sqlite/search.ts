import type Database from 'better-sqlite3';
import type { ChunkKind, SearchHitRow } from '../types.ts';
import { many, one } from './rows.ts';

/**
 * 契約 §2.2 第 6 條（已實測的 FTS5 trigram 限制）：
 * `MATCH` 對少於 3 個字元的查詢一律返回空（`match '關羽'` → 0 行），
 * 所以 1–2 字的查詢必須退化成 LIKE 兜底。
 */

export interface SearchFtsOptions {
  limit?: number;
  kind?: ChunkKind;
  chapterFrom?: number;
  chapterTo?: number;
}

const LIKE_ESCAPE = '\\';

/** 正規化：全角 ASCII → 半角，去掉空白與標點；空字串代表查詢無效。 */
export function normalizeQuery(query: string): string {
  const halfWidth = query.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  // 只保留 CJK / 假名 / 諺文 / 字母 / 數字 / 底線，其餘（標點、空白、引號）一律丟掉
  return halfWidth.replace(
    /[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}A-Za-z0-9_]/gu,
    '',
  );
}

/** 在 LIKE 樣式裡轉義 `%` / `_` / `\`（配合 ESCAPE '\'）。 */
function escapeLike(value: string): string {
  return value
    .replace(/\\/g, `${LIKE_ESCAPE}${LIKE_ESCAPE}`)
    .replace(/%/g, `${LIKE_ESCAPE}%`)
    .replace(/_/g, `${LIKE_ESCAPE}_`);
}

/**
 * 問句裡的疑問詞與虛詞：抽詞時先剔除。
 * 理由（2026-11-26 實測）：使用者問「出師表寫了什麼」，整句當片語丟 MATCH 命中 0 筆
 * （原文是「上《出師表》一道」），於是 FTS 這一路完全失效、只剩向量路；
 * 剔掉虛詞後抽出「出師表」才查得到。
 */
const QUERY_STOPWORDS = [
  '什麼',
  '什么',
  '甚麼',
  '時候',
  '时候',
  '为什么',
  '為什麼',
  '为何',
  '為何',
  '怎麼',
  '怎么',
  '怎樣',
  '怎样',
  '如何',
  '是誰',
  '是谁',
  '哪個',
  '哪个',
  '哪裡',
  '哪里',
  '多少',
  '幾個',
  '几个',
  '是否',
  '告訴',
  '告诉',
  '介紹',
  '介绍',
  '內容',
  '内容',
  '意思',
  '關於',
  '关于',
  '一下',
  '別稱',
  '别称',
  '字號',
  '字号',
  '姓名',
  '事蹟',
  '事迹',
  '關係',
  '关系',
  '陣營',
  '阵营',
  '出場',
  '出场',
  '生卒',
  '釋義',
  '释义',
  '名句',
  '原文',
  '嗎',
  '吗',
  '呢',
  '吧',
  '的',
  '了',
  '是',
  '在',
  '有',
  '我',
  '你',
  '他',
  '她',
  '它',
  '這',
  '这',
  '那',
  '誰',
  '谁',
  '寫',
  '写',
  '說',
  '说',
  '講',
  '讲',
  '請',
  '请',
  '問',
  '问',
];

/**
 * 把自然語言問句切成連續漢字片段（已剔除虛詞），過長者再切**不重疊** 3-gram。
 * `knownNames` 是問題裡點名的人物／典故，會在片段內被扣掉並把剩下的殘餘詞也留下
 *（例「諸葛亮出師表」→ 殘餘「出師表」是真的篇名，是本檔案最關鍵的一次修復）。
 */
function splitRuns(query: string, knownNames: string[]): { runs: string[]; remainder: string[] } {
  let marked = normalizeQuery(query);
  for (const word of QUERY_STOPWORDS) marked = marked.split(word).join('\u0000');
  const runs = marked.split('\u0000').filter((part) => part.length >= 2);
  const remainder = new Set<string>();
  for (const run of runs) {
    for (const name of knownNames) {
      if (name.length < 2) continue;
      const rest = run.split(name).join('\u0000');
      for (const part of rest.split('\u0000')) if (part.length >= 2) remainder.add(part);
    }
  }
  return { runs, remainder: [...remainder] };
}

/**
 * 「像詞的」候選（可以當稀有詞錨點）：整段片段本身、或扣掉專名後的殘餘詞。
 * **不含 3-gram 碎片**——碎片在語料裡同樣罕見（實測「戰曹操」「糧草之」的 df 都是 1），
 * 拿它當錨點會把無關的塊頂到最前，2026-11-27 的評估集回歸就是這樣來的。
 */
export function queryWords(query: string, knownNames: string[] = []): string[] {
  const { runs, remainder } = splitRuns(query, knownNames);
  const words = new Set<string>();
  for (const run of runs) if (run.length >= 3 && run.length <= 6) words.add(run);
  for (const part of remainder) if (part.length >= 3 && part.length <= 6) words.add(part);
  return [...words].sort((a, b) => b.length - a.length).slice(0, 12);
}

/**
 * 把自然語言問句抽成檢索詞：剔除虛詞 → 取連續漢字片段（≥2 字）→ 過長片段再切 3-gram。
 * 回傳順序即優先序（長詞在前），最多 12 個。
 */
export function queryTerms(query: string, knownNames: string[] = []): string[] {
  const normalized = normalizeQuery(query);
  if (normalized.length === 0) return [];
  const { runs } = splitRuns(query, knownNames);
  const terms = new Set<string>();
  for (const run of runs) {
    if (run.length <= 3) {
      terms.add(run);
      continue;
    }
    // 整串 ≤6 字時也留著（可能是真片語，例如「赤壁之戰」）
    if (run.length <= 6) terms.add(run);
    // 再補**不重疊** 3-gram：讓黏在一起的問句也能拆出真詞
    //（例「諸葛亮出師表」→ 諸葛亮 / 出師表；少了這步，「出師表」永遠不會成為檢索詞）
    for (let i = 0; i + 3 <= run.length; i += 3) terms.add(run.slice(i, i + 3));
  }
  for (const word of queryWords(query, knownNames)) terms.add(word);
  if (terms.size === 0) return normalized.length >= 2 ? [normalized] : [];
  return [...terms].sort((a, b) => b.length - a.length).slice(0, 12);
}

/**
 * 專名詞：問題裡出現的人物姓名／別稱、典故名 → 直接當檢索詞。
 * 這是設計 §6.3「專名表」在檢索側的落地：問「孔明北伐」時，「孔明」不會被切成雜訊 3-gram。
 */
function entityTerms(db: Database.Database, query: string): string[] {
  const rows = many<{ name: string; alias: string | null }>(
    db.prepare(
      `SELECT name, alias FROM persons
       UNION ALL
       SELECT name, NULL AS alias FROM allusions`,
    ),
  );
  const found = new Set<string>();
  for (const row of rows) {
    if (row.name.length >= 2 && query.includes(row.name)) found.add(row.name);
    if (row.alias !== null) {
      try {
        const aliases: unknown = JSON.parse(row.alias);
        if (Array.isArray(aliases)) {
          for (const alias of aliases) {
            if (typeof alias === 'string' && alias.length >= 2 && query.includes(alias)) found.add(alias);
          }
        }
      } catch {
        // alias 不是合法 JSON：忽略這一列，不影響其他詞
      }
    }
  }
  return [...found].sort((a, b) => b.length - a.length).slice(0, 6);
}

/**
 * 問題裡點名的人物／典故 → 直接把它自己的索引塊排到最前。
 * 理由（2026-11-26 實測）：問「諸葛亮的字和別稱是什麼」時，檢索詞「諸葛亮／別稱」會同時命中
 * 三十張人物卡（每張都有「別稱：」欄位），BM25 把本人那張擠出前 30，純靠向量也撈不回來。
 * 既然問題已經點名，本人那塊就該在場——這是設計 §6.3 專名表的另一半。
 */
function entityChunkIds(db: Database.Database, query: string): string[] {
  const rows = many<{ id: string; name: string; alias: string | null; prefix: string }>(
    db.prepare(
      `SELECT id, name, alias, 'person:' AS prefix FROM persons
       UNION ALL
       SELECT id, name, NULL AS alias, 'allusion:' AS prefix FROM allusions`,
    ),
  );
  const hits: Array<{ id: string; length: number }> = [];
  for (const row of rows) {
    const names = [row.name];
    if (row.alias !== null) {
      try {
        const parsed: unknown = JSON.parse(row.alias);
        if (Array.isArray(parsed)) {
          for (const alias of parsed) if (typeof alias === 'string') names.push(alias);
        }
      } catch {
        // alias 不是合法 JSON：只用姓名比對
      }
    }
    const matched = names.filter((name) => name.length >= 2 && query.includes(name));
    if (matched.length === 0) continue;
    const longest = matched.reduce((a, b) => (b.length > a.length ? b : a));
    hits.push({ id: `${row.prefix}${row.id}#0`, length: longest.length });
  }
  return hits.sort((a, b) => b.length - a.length).map((hit) => hit.id);
}

/** 稀有詞門檻：全庫只有 ≤ 這麼多塊含有它，就當「錨點詞」。 */
const RARE_TERM_MAX_CHUNKS = 5;
/** 只有 ≥3 字的詞才當錨點：2 字詞（烏巢／茅廬／曹操）太容易是「順帶提到」而不是主題。 */
const RARE_TERM_MIN_LENGTH = 3;
/** 錨點最多帶回幾個塊。 */
const RARE_TERM_ANCHOR_LIMIT = 20;

/**
 * 稀有詞錨定：像「出師表」「空城計」這種全庫只出現幾次的詞，一旦命中就幾乎確定是使用者要的那一段，
 * 不該被「共用同一個人物名的幾十段」用 BM25 的長度懲罰擠到後面。
 * 動機（2026-11-26 真機實測）：問「諸葛亮的出師表寫了什麼？」時，含表文的 `c091-p011#0` 被排到第 8，
 * 模型因此回「資料裡沒找到出師表的內容」；把該塊提到第 1 之後，模型就能逐句引用表文並標回號。
 * 排序用「錨點詞在塊內的相對位置」（越靠前越可能是這一段的主題），而不是 BM25 長度分數。
 * 錨點**必須**和主路徑吃同一組過濾條件（kind / 回號範圍），否則 `/api/search?chapter=` 這種限定查詢
 * 會被錨點帶進別回的塊（2026-11-27 由 tests/server/reader.test.ts 的真失敗抓到）。
 */
function rareTermAnchors(
  db: Database.Database,
  terms: string[],
  opts: Required<Pick<SearchFtsOptions, 'limit'>> & SearchFtsOptions,
): string[] {
  const rare: string[] = [];
  for (const term of terms) {
    if (term.length < RARE_TERM_MIN_LENGTH) continue;
    const row = one<{ n: number }>(
      db.prepare('SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?'),
      [`"${term.replace(/"/g, '""')}"`],
    );
    const n = row?.n ?? 0;
    if (n > 0 && n <= RARE_TERM_MAX_CHUNKS) rare.push(term);
  }
  if (rare.length === 0) return [];
  const expr = rare.map((term) => `"${term.replace(/"/g, '""')}"`).join(' OR ');
  const clauses = ['chunks_fts MATCH ?'];
  const params: unknown[] = [expr];
  if (opts.kind !== undefined) {
    clauses.push('chunks.kind = ?');
    params.push(opts.kind);
  }
  if (opts.chapterFrom !== undefined) {
    clauses.push('chunks.chapter_no >= ?');
    params.push(opts.chapterFrom);
  }
  if (opts.chapterTo !== undefined) {
    clauses.push('chunks.chapter_no <= ?');
    params.push(opts.chapterTo);
  }
  params.push(Math.min(opts.limit, RARE_TERM_ANCHOR_LIMIT));
  const rows = many<{ chunkId: string; text: string }>(
    db.prepare(
      `SELECT chunks_fts.chunk_id AS chunkId, chunks.text AS text
       FROM chunks_fts JOIN chunks ON chunks.id = chunks_fts.chunk_id
       WHERE ${clauses.join(' AND ')} LIMIT ?`,
    ),
    params,
  );
  return rows
    .map((row) => {
      let fraction = 1;
      for (const term of rare) {
        const at = row.text.indexOf(term);
        if (at >= 0) fraction = Math.min(fraction, at / Math.max(row.text.length, 1));
      }
      return { chunkId: row.chunkId, fraction };
    })
    .sort((a, b) => a.fraction - b.fraction)
    .map((row) => row.chunkId);
}

/** 合併兩路檢索結果（先 MATCH、後 LIKE 補漏），重排 rank。 */
function mergeHits(primary: SearchHitRow[], secondary: SearchHitRow[]): SearchHitRow[] {
  const seen = new Set(primary.map((hit) => hit.chunkId));
  const merged = [...primary];
  for (const hit of secondary) {
    if (!seen.has(hit.chunkId)) {
      seen.add(hit.chunkId);
      merged.push(hit);
    }
  }
  return merged.map((hit, i) => ({ ...hit, rank: i }));
}

/**
 * 用 MATCH 路徑：每個檢索詞當片語、彼此 OR（`"出師表" OR "北伐"`），
 * 內部 `"` 轉義；MATCH 對 FTS 表整體匹配任一欄位（text / text_s 都覆蓋）。
 * 契約要求 MATCH 拋錯時吞掉並回 []。
 */
function searchByMatch(
  db: Database.Database,
  terms: string[],
  opts: Required<Pick<SearchFtsOptions, 'limit'>> & SearchFtsOptions,
): SearchHitRow[] {
  if (terms.length === 0) return [];
  const expression = terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' OR ');
  const params: unknown[] = [expression];
  let filter = '';
  if (opts.kind !== undefined) {
    filter += ' AND c.kind = ?';
    params.push(opts.kind);
  }
  if (opts.chapterFrom !== undefined) {
    filter += ' AND c.chapter_no >= ?';
    params.push(opts.chapterFrom);
  }
  if (opts.chapterTo !== undefined) {
    filter += ' AND c.chapter_no <= ?';
    params.push(opts.chapterTo);
  }
  params.push(opts.limit);

  try {
    const rows = many<{ chunk_id: string; s: number }>(
      db.prepare(
        `SELECT f.chunk_id AS chunk_id, bm25(chunks_fts, 0.0, 1.0, 1.0) AS s
         FROM chunks_fts f JOIN chunks c ON c.id = f.chunk_id
         WHERE chunks_fts MATCH ?${filter}
         ORDER BY s ASC
         LIMIT ?`,
      ),
      ...params,
    );
    return rows.map((r, i) => ({ chunkId: r.chunk_id, score: r.s, rank: i }));
  } catch {
    // 例如查詢只剩標點、或 FTS 查詢語法異常
    return [];
  }
}

/**
 * LIKE 兜底路徑：詞太短（< 3 字，trigram 的 MATCH 一定 0 命中）或 MATCH 沒結果時用。
 * 多個詞時取「最早出現位置」當分數——`text` 裡找不到（只命中簡體 `text_s`）排最後。
 */
function searchByLike(
  db: Database.Database,
  terms: string[],
  opts: Required<Pick<SearchFtsOptions, 'limit'>> & SearchFtsOptions,
): SearchHitRow[] {
  if (terms.length === 0) return [];
  const scoreParts = terms.map(() => 'instr(c.text, ?)');
  const scoreExpr =
    scoreParts.length === 1
      ? `CAST(${scoreParts[0]} AS REAL)`
      : `CAST(MIN(${scoreParts.join(', ')}) AS REAL)`;
  const params: unknown[] = [...terms];
  const whereParts: string[] = [];
  for (const term of terms) {
    whereParts.push(`(c.text LIKE ? ESCAPE '${LIKE_ESCAPE}' OR c.text_s LIKE ? ESCAPE '${LIKE_ESCAPE}')`);
    const pattern = `%${escapeLike(term)}%`;
    params.push(pattern, pattern);
  }
  let filter = '';
  if (opts.kind !== undefined) {
    filter += ' AND c.kind = ?';
    params.push(opts.kind);
  }
  if (opts.chapterFrom !== undefined) {
    filter += ' AND c.chapter_no >= ?';
    params.push(opts.chapterFrom);
  }
  if (opts.chapterTo !== undefined) {
    filter += ' AND c.chapter_no <= ?';
    params.push(opts.chapterTo);
  }
  params.push(opts.limit);

  const rows = many<{ chunk_id: string; score: number }>(
    db.prepare(
      `SELECT c.id AS chunk_id, ${scoreExpr} AS score
       FROM chunks c
       WHERE (${whereParts.join(' OR ')})${filter}
       ORDER BY (CASE WHEN score = 0 THEN 999999 ELSE score END) ASC, c.chapter_no ASC, c.ord ASC
       LIMIT ?`,
    ),
    ...params,
  );
  return rows.map((r, i) => ({ chunkId: r.chunk_id, score: r.score, rank: i }));
}

/**
 * 契約 §2.2：空查詢回 []；抽詞後全部 < 3 字 → LIKE；否則先 MATCH、沒結果再 LIKE 兜底。
 * 抽詞讓「出師表寫了什麼」這類自然問句也能打到 FTS（原本整句當片語必 0 命中）；
 * 專名詞（人物/典故）優先，2 字的專名走 LIKE 與 MATCH 結果合併。
 */
export function searchFts(db: Database.Database, query: string, opts: SearchFtsOptions = {}): SearchHitRow[] {
  const q = normalizeQuery(query);
  if (q.length === 0) return [];
  const resolved = { ...opts, limit: opts.limit ?? 30 };
  // 問題點名的人物／典故：先把本人那塊放最前（點名問某人是常態，不該靠 BM25 碰運氣）
  const pointed =
    opts.kind === undefined || opts.kind === 'person' || opts.kind === 'allusion'
      ? entityChunkIds(db, q).map((chunkId) => ({ chunkId, score: 0, rank: 0 }))
      : [];
  const entities = entityTerms(db, q);
  const extracted = queryTerms(q, entities);
  const terms = [...new Set([...entities, ...extracted])].slice(0, 12);
  // 錨點只認「像詞的」候選（整段片段／扣掉專名後的殘餘詞），不認 3-gram 碎片；
  // 而且**排除已經被點名的專名**——那些名字走 entityChunkIds 的點名直達，
  // 再當一次錨點會把人物／典故卡又抬一次，把真正含答案的原文塊擠出 top8
  //（2026-11-27 實測：f05「官渡之戰…糧草之後戰果如何」因此撈不到含「烏巢」的第30回原文）。
  const entitySet = new Set(entities);
  const anchorWords = queryWords(q, entities).filter((word) => !entitySet.has(word));
  const anchors = rareTermAnchors(db, anchorWords, resolved);
  const longTerms = terms.filter((term) => term.length >= 3);
  const base =
    longTerms.length === 0
      ? searchByLike(db, terms.length > 0 ? terms : [q], resolved)
      : (() => {
          const matched = searchByMatch(db, longTerms, resolved);
          const shortEntities = entities.filter((term) => term.length === 2);
          if (shortEntities.length === 0) {
            return matched.length > 0 ? matched : searchByLike(db, longTerms, resolved);
          }
          const likeHits = searchByLike(db, shortEntities, resolved);
          return matched.length === 0 ? likeHits : mergeHits(matched, likeHits);
        })();
  const anchorSet = new Set(anchors);
  const tag = (hits: SearchHitRow[]): SearchHitRow[] =>
    anchorSet.size === 0
      ? hits
      : hits.map((hit) => (anchorSet.has(hit.chunkId) ? { ...hit, anchor: true } : hit));
  if (pointed.length === 0 && anchors.length === 0) return base;
  const head = [...pointed, ...anchors.map((chunkId) => ({ chunkId, score: 0, rank: 0 }))];
  return tag(mergeHits(head, base)).slice(0, resolved.limit);
}
