# M1 接口契約（凍結）

> 本文件是 M1 並行開發的**唯一接口依據**。任何一方要改簽名，必須先在本文件改，再改代碼，並知會 Lead。
> 配套：[產品與技術設計](superpowers/specs/2026-11-25-yanyi-design.md) §5/§6/§7、[設計系統](superpowers/specs/2026-11-25-yanyi-design-system.md)

## 0. 運行方式（已定，不要改）

- Node 24 + `"type": "module"`；**後端與腳本直接跑 TypeScript**（Node 原生型別剝離），**不做編譯步驟**。
- 本倉庫內部 import 一律寫**帶 `.ts` 後綴的相對路徑**（Node 要求；tsconfig 已開 `allowImportingTsExtensions`）。
- 型別檢查用 `pnpm typecheck`（`tsc --noEmit`）；型別剝離要求 **`erasableSyntaxOnly`**：不得用 `enum`、`namespace`、建構子參數屬性、`declare` 參數；型別匯入必須 `import type`。
- 工作區套件（`@yanyi/core`、`@yanyi/storage`）透過 pnpm symlink 解析到 `packages/*/src/*.ts`，**不在 node_modules 內**，所以 Node 型別剝離對它們生效。可以放心 `import { x } from '@yanyi/core/embed'`。
- `.env` 由 `node --env-file-if-exists=.env` 載入（根目錄 `package.json` 的腳本已帶此參數），**不要引入 dotenv**。
- 測試：`pnpm test` = `node --test tests/`。測試檔案命名 `tests/**/*.test.ts`，用 `node:test` + `node:assert/strict`。

## 1. `@yanyi/core`

### 1.1 `@yanyi/core/env`

```ts
export interface ModelConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}
/** 讀 CHAT_API_KEY / CHAT_BASE_URL / CHAT_MODEL */
export function readChatConfig(): ModelConfig;
/** 讀 EMBED_API_KEY / EMBED_BASE_URL / EMBED_MODEL */
export function readEmbedConfig(): ModelConfig;
/**
 * 缺 key 時拋：new Error('缺少 EMBED_API_KEY：請在 .env 中配置（見 .env.example）')
 * baseUrl 允許兩種寫法，embed 端要兼容：'.../v1' 或 '.../v1/embeddings'。
 */
```

### 1.2 `@yanyi/core/script`

```ts
export function toSimplified(text: string): string;
export function toTraditional(text: string): string;
```

- 用 `opencc-js`（v1.4.x）。**已實測**：`Converter({from:'tw',to:'cn'})` 做繁→簡，`Converter({from:'cn',to:'tw'})` 做簡→繁；詞組級正確（`乾著急→干着急`、`頭髮→头发`）。
- Converter 要**模組級快取**（建立一次，重複使用）。
- 空字串、非中文字元必須原樣返回。

### 1.3 `@yanyi/core/chunk`

```ts
export const MAX_CHUNK_CHARS = 500;
export const CHUNK_OVERLAP_RATIO = 0.15;

export interface NoteForChunk {
  word: string;
  pinyin?: string | null;
  meaning: string;
}
export interface PersonForChunk {
  name: string;
  zi?: string | null;
}
export interface PassageForChunk {
  id: string; // 'c001-p003'
  chapterNo: number;
  seq: number;
  text: string; // 繁體原文（canonical）
  chapterTitle?: string | null; // 繁體回目
  notes?: NoteForChunk[];
  persons?: PersonForChunk[];
}

export interface ChunkRow {
  id: string; // `${passageId}#${ord}`
  passageId: string;
  ord: number; // 從 0 起
  text: string; // 檢索文本（繁體，多行，見 §6.4 組裝規則）
  textS: string; // text 的簡體版（由 toSimplified 生成）
  chapterNo: number;
  kind: 'passage' | 'person' | 'allusion' | 'quote'; // M1 只會產生 'passage'
  refId: string | null; // M1 恒為 null
  meta: { persons: string[]; keywords: string[] };
}

/** 段落 ≤500 字 → 1 塊；>500 字 → 按句切、塊間 15% 重疊 */
export function chunkPassage(p: PassageForChunk): ChunkRow[];
/** 中文句切：在 。！？；… 及其後緊跟的收尾引號後斷句 */
export function splitSentences(text: string): string[];
```

**檢索文本組裝（設計 §6.4，逐行，用 `\n` 連接）**：

```
第{chapterNo}回 · {chapterTitle} · 第{seq}段
{該塊的原文}
注：{word}（{pinyin}）{meaning}          ← 每條夾注一行，僅當該塊覆蓋到該詞時
人物：{name}（{zi}）                      ← 每個人一行
```

- `chapterTitle` 缺省時該行寫 `第{chapterNo}回 · 第{seq}段`。
- `pinyin` 為空時寫 `注：{word}：{meaning}`（不寫空括號）。
- `zi` 為空時寫 `人物：{name}`。
- 超過 500 字而分塊時：第 1 行（回目行）與末段的「注/人物」行**每個塊都要帶**，方便任一塊都能被「桃園結義」這類主題詞命中。
- `meta.persons` = 該段人物姓名陣列；`meta.keywords` = 該段夾注詞陣列（無則 `[]`）。
- `id` 必須穩定且唯一：段落不切塊時為 `{passageId}#0`，切塊後 `#0`、`#1`…

### 1.4 `@yanyi/core/embed`

```ts
export interface EmbedOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  batchSize?: number; // 默認 10（服務端硬上限，實測 11 條即 400）
  maxRetries?: number; // 默認 2（即最多 3 次嘗試）
  timeoutMs?: number; // 默認 60000
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}
export interface EmbedOutcome {
  model: string;
  dim: number;
  vectors: Float32Array[]; // 與輸入 texts 一一對應、順序一致
}
export function contentHash(text: string, model: string): string; // sha256 hex
export function vecToBlob(vec: Float32Array): Buffer; // float32 小端
export function blobToVec(blob: Buffer | Uint8Array): Float32Array;
export async function embedTexts(texts: string[], opts?: EmbedOptions): Promise<EmbedOutcome>;
```

- 端點：`baseUrl` 以 `/embeddings` 結尾就直接用，否則補 `/embeddings`。
- 請求體 `{ model, input: string[], encoding_format: 'float' }`；回應 `data[i].embedding`（依 `index` 排序，不要假設順序）。
- **維度校驗**：同一批所有向量長度必須一致、且 > 0；不一致直接拋錯（訊息含實測維度）。
- 重試：網路錯誤 / 429 / 5xx 才重試，指數退避（500ms、1500ms 量級 + 抖動）；4xx（非 429）立即拋。
- 錯誤訊息**不得**包含 apiKey 或完整響應體。
- 空輸入 `[]` → 直接返回 `{ vectors: [], dim: 0, model }`，不發請求。

## 2. `@yanyi/storage`

### 2.1 `@yanyi/storage/types`

```ts
export type ChunkKind = 'passage' | 'person' | 'allusion' | 'quote';

export interface ChapterRow {
  no: number; // 1..120
  title: string; // 繁體回目
  titleS: string; // 簡體回目
}
export interface PassageRow {
  id: string; // 'c001-p003'
  chapterNo: number;
  seq: number; // 從 1 起
  text: string; // 繁體原文
  textS: string; // 簡體快照
  plain?: string | null; // 白話（M1 為 null）
  plainReviewed?: 0 | 1;
  source?: string; // 默認 'public-domain'
}
export interface NoteRow {
  passageId?: string; // 可省略：replaceNotes(passageId, notes) 以第一個參數為準
  word: string;
  pinyin?: string | null;
  meaning: string;
  reviewed?: 0 | 1;
}
export interface ChunkRow {
  // 與 core 的 ChunkRow 結構一致（結構化型別，可直接傳）
  id: string;
  passageId: string;
  ord: number;
  text: string;
  textS: string;
  chapterNo: number;
  kind: ChunkKind;
  refId: string | null;
  meta: { persons: string[]; keywords: string[] };
}
export interface EmbeddingRow {
  chunkId: string;
  model: string;
  dim: number;
  vec: Buffer; // float32 小端，長度 = dim*4
  hash: string; // sha256(text + model)，內容去重用
  createdAt: string; // ISO
}
export interface SearchHitRow {
  chunkId: string;
  score: number; // bm25 分數（越小越相關）或 like 命中時的合成分
  rank: number; // 0 起的名次，供 RRF 用
}
export interface KnnHitRow {
  chunkId: string;
  distance: number; // 余弦距離（0=相同）
  rank: number;
}
export interface ChunkBrief {
  id: string;
  passageId: string;
  chapterNo: number;
  kind: ChunkKind;
  text: string;
}
export interface AskLogRow {
  createdAt: string;
  question: string;
  hits: string; // JSON 字串
  mode: 'answered' | 'not_found' | 'error';
  latencyMs?: number | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
}
export interface StoreStats {
  dbPath: string;
  schemaVersion: number;
  vecEnabled: boolean;
  chapters: number;
  passages: number;
  chunks: number;
  embeddings: number;
  ftsRows: number;
}
```

### 2.2 `@yanyi/storage`（`src/index.ts`）

```ts
export interface OpenStoreOptions {
  path: string; // 相對 process.cwd()（腳本從倉庫根跑）
  migrate?: boolean; // 默認 true
}
export interface Store {
  readonly db: import('better-sqlite3').Database;
  readonly dbPath: string;
  readonly vecEnabled: boolean;

  close(): void;
  transaction<T>(fn: () => T): T;
  migrate(): { version: number; applied: string[] };

  // 寫入
  upsertChapters(rows: ChapterRow[]): void;
  upsertPassages(rows: PassageRow[]): void;
  replaceNotes(passageId: string, notes: NoteRow[]): void;
  upsertChunks(rows: ChunkRow[]): number;
  upsertEmbeddings(rows: EmbeddingRow[]): number;
  /** chunkId -> hash，供建庫時跳過已算過的塊 */
  existingEmbeddingHashes(model: string): Map<string, string>;
  /** 重建 FTS：先 DELETE FROM chunks_fts，再批量 insert，最後 optimize；返回寫入行數 */
  rebuildFts(): number;
  /** 清空 chunks（含級聯 embeddings）；傳 chapterNos 只清這些回 */
  clearChunks(chapterNos?: number[]): void;

  // 讀取（M3 會用）
  listChapters(): ChapterRow[];
  getChapter(no: number): { chapter: ChapterRow; passages: PassageRow[] } | null;
  getPassage(id: string): PassageRow | null;

  // 檢索（M2 用；M1 驗收要能自測）
  searchFts(
    query: string,
    opts?: { limit?: number; kind?: ChunkKind; chapterFrom?: number; chapterTo?: number },
  ): SearchHitRow[];
  knn(vec: Float32Array, opts?: { limit?: number; kind?: ChunkKind }): KnnHitRow[];
  getChunks(ids: string[]): ChunkBrief[];

  // 設定與統計
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
  stats(): StoreStats;
  logAsk(row: AskLogRow): void;
}
export function openStore(opts: OpenStoreOptions): Store;
export const DEFAULT_DB_PATH: string; // 'data/yanyi.db'
export const SCHEMA_VERSION: number;
```

**必須遵守的行為**：

1. `openStore` 要 `mkdir -p` 資料庫所在目錄。
2. 載入 `sqlite-vec`：`import * as sqliteVec from 'sqlite-vec'; sqliteVec.load(db)`。**載入失敗不得崩潰**：`vecEnabled=false`，`console.warn` 一行明確原因；此時 `knn()` 返回 `[]`。`stats().vecEnabled` 要反映真實狀態。
3. pragma：`journal_mode=WAL`、`foreign_keys=ON`、`synchronous=NORMAL`。
4. `migrate()` 必須**冪等**：用 `settings` 表存 `schema_version`，重複呼叫不報錯；DDL 用設計 §5 的全部表（passages / chapters / notes / persons / relations / person_passages / allusions / quotes / timeline / chunks / embeddings / chunks_fts / ask_log / settings）。
   - **`embeddings` 表在設計 DDL 基礎上增加 `hash TEXT NOT NULL`**（設計 §6.4 明確要求按內容哈希去重）。
5. `upsertXxx` 用 `INSERT ... ON CONFLICT(...) DO UPDATE`（真正的 upsert，可重複執行）。
6. **FTS5 trigram 的限制（已實測，必須處理）**：`MATCH` 對 **少於 3 個字元** 的查詢一律返回空（`match '關羽'` → 0 行）。所以 `searchFts` 要：
   - 正規化查詢：去掉標點與空白；長度 ≥ 3 → 用 `MATCH`（查詢字串整串用雙引號包起來當片語，並轉義內部 `"`），同時查 `text` 與 `text_s` 兩欄（`chunks_fts MATCH ?` 對 FTS 表整體匹配任一欄位即可）。
   - 長度 1–2 → 退化成 `LIKE '%q%'`（對 `chunks.text` / `chunks.text_s`），仍要回 `rank`。
   - 查詢為空 → 返回 `[]`。
   - `MATCH` 拋錯時（例如只剩標點）要吞掉錯誤並返回 `[]`，不得讓呼叫方崩潰。
7. `knn` 用 `vec_distance_cosine(e.vec, ?)` 排序取前 N（表掃描即可，2000–6000 條規模足夠）；`kind` 過濾在 SQL 內做。
8. `rebuildFts` 與其他寫入都包在事務裡；失敗要回滾，不留半成品。
9. `better-sqlite3` 的 `@types` v9 把 `Statement.get()` 標成 `unknown`，需要自己斷言或寫窄化 helper——不要用 `as any` 散落各處，集中一個 `one<T>()`/`all<T>()` helper。

### 2.3 設計 §5 的 DDL 補充說明

- `chunks.kind` 檢查約束：`CHECK(kind IN ('passage','person','allusion','quote'))`。
- `chunks.text` 可多行；`chunks_fts` 是 `contentless` 之外的一般 FTS5 表（設計已定：`chunk_id UNINDEXED, text, text_s, tokenize='trigram'`）。
- `timeline.year` 是 TEXT（允許 `'約208'`）。

## 3. 數據檔案格式（`tools/import/source.ts` 產出）

### 3.1 `data/source/chapter-001.txt` … `chapter-120.txt`

- UTF-8 **無 BOM**、換行 **LF**。
- **第 1 行 = 回目行**：原文形式，如 `第一回　宴桃園豪傑三結義　斬黃巾英雄首立功`（全角空格 U+3000 分隔）。
- **第 2 行起，一行一段**：繁體原文，段首無縮進（去掉來源的 `　　`），段內不含換行；空行不得出現。
- 不保留任何 wiki 標記（`{{...}}`、`'''`、`::`、`[[...]]`、HTML 標籤）。
- 引號統一用 `「」『』`；標點統一全角。
- 段落數：每回 ≥ 5 段（少於 5 段視為清洗異常，寫進 warnings）。

### 3.2 `data/source/import-report.json`

```json
{
  "generatedAt": "<ISO>",
  "source": {
    "name": "維基文庫《三國演義》（毛綸/毛宗崗 120 回本）",
    "pagePattern": "三國演義/第{NNN}回",
    "baseUrl": "https://zh.wikisource.org",
    "license": "public-domain",
    "fetchedAt": "<ISO>"
  },
  "chapters": [{ "no": 1, "title": "第一回　…", "chars": 4870, "paragraphs": 24, "warnings": [] }],
  "totals": { "chapters": 120, "chars": 0, "paragraphs": 0, "warnings": 0 }
}
```

### 3.3 `tools/import/source.ts` 的命令行

```
pnpm import:source [--chapters 1-20] [--only-missing] [--force] [--offline]
```

- 預設：抓 120 回，原始回應快取在 `data/source/.cache/`（快取存在就不重抓）；`--force` 重抓。
- `--only-missing`：已存在且非空的 `chapter-*.txt` 跳過。
- `--offline`：只用快取，缺快取就報錯。
- 用 MediaWiki API（`action=parse&prop=text|wikitext` 或 `action=query&prop=revisions`）較穩；實測 `https://zh.wikisource.org/w/api.php` 可達。禮貌抓取：請求之間 ≥300ms，帶 `User-Agent`，失敗重試 2 次。
- 清洗後**自我校驗**：字數落在 1500–12000 之間、段落數 ≥5、回目行含「第…回」；不符 → 寫 warnings，**不中斷整批**，最後在報告與 stdout 匯總。
- 已知要處理的來源標記：`{{Novel|...}}`（首）、`{{Novel-f|...}}`（尾）、`{{YL|建寧二年}}`（年份模板，取顯示文字）、`'''''粗體'''''`、行首 `　　`、`::` 詩詞縮排行。

## 4. 已知陷阱清單（踩到就直接照這裡做）

| 陷阱                | 事實                                                                | 對策                                                        |
| ------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| FTS5 trigram 短查詢 | `MATCH '關羽'`（2 字元）返回 0 行                                   | `searchFts` 內 1–2 字走 LIKE 兜底                           |
| better-sqlite3 型別 | `@types/better-sqlite3@9` 的 `.get()` 回 `unknown`                  | 集中 helper 斷言，禁止散落 `as any`                         |
| sqlite-vec 載入     | `sqliteVec.load(db)` 後才有 `vec_version()` / `vec_distance_cosine` | 失敗降級為 `vecEnabled=false`                               |
| embedding 批次上限  | 服務端硬上限 10（11 條即 400）                                      | `embedTexts` 內部按 10 分批                                 |
| 對話模型 reasoning  | `deepseek-v4.1-flash` 有 reasoning，`max_tokens` 太小會回空字串     | M2 才用；M1 不呼叫 chat                                     |
| TypeScript 7        | `typescript@7` + `typescript-eslint` 直接崩                         | 已釘 `typescript@^5.9`（5.9.3）                             |
| Node 型別剝離       | 只支援可抹除語法；`node_modules` 內不剝離                           | 禁 enum/namespace；相對 import 寫 `.ts`；不 emit            |
| pnpm 隔離           | 相依只在各 package 的 node_modules                                  | 用 `pnpm --filter <pkg> add`，不要在根目錄 require 子包依賴 |

## 5. M1 驗收命令

```powershell
pnpm typecheck          # 全綠
pnpm test               # node --test tests/ 全綠
pnpm lint               # 無 error
pnpm import:source      # → data/source/chapter-001..120.txt + import-report.json
pnpm import:build       # → data/yanyi.db
pnpm db:stats           # 打印 stats()
pnpm import:export      # → data/exports/*.md
```
