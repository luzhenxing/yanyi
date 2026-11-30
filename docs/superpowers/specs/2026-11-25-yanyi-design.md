# 演義（yanyi）· 三國演義知識庫 —— 產品與技術設計（v1）

- 日期：2026-11-25
- 產品名：**演義（yanyi）**（副標「三國演義 · 知識庫」；倉庫與目錄名 `yanyi`）
- 專案目錄：`D:\code\job\yanyi`
- 狀態：設計已與用戶逐項確認，待執行
- 前置產物：可點擊原型 `demo/`（純靜態、模擬數據、模擬檢索），已依批注調整（移除豎排）
- 目標讀者：執行本設計的開發會話

---

## 1. 一頁總結

**做什麼**：把《三國演義》做成一個可上線的知識庫產品——能**讀原文**、能**逛索引**（人物/典故/名句/年表）、能**用自然語言問**且答案帶出處。最終形態是三根支柱；v1 先做「助手 + 原文閱讀」，索引先上 30 人 / 30 則。

**和原型 demo 的關係**：demo 是版面與交互的樣板，**不是**要拿來改的代碼庫。v1 用正式技術棧重寫，樣式規範見 [設計系統文檔](2026-11-25-yanyi-design-system.md)，其中 demo 已確認的視覺基調（古籍線裝紙感、繁體默認、繁簡切換、不做豎排）必須保留。

**v1 邊界**：單機部署、SQLite 單文件、無帳號、無後台界面。語料用公版原文；白話與夾注由本項目生成並標註校對狀態。

**里程碑**：M1 數據底座 → M2 助手（問答）→ M3 原文閱讀 → M4 索引（30 人/30 則）→ M5 評估 → M6 打磨。

---

## 2. 已定案決策（含出處）

| # | 決策 | 備註 |
| --- | --- | --- |
| D1 | 產品定位是**要上線的正式產品**，不是練習項目；用戶本人只是用戶之一 | 2026-11-25 用戶明確 |
| D2 | 三根支柱都要做；v1 順序＝**助手 + 原文閱讀**先，索引接著 | 用戶 2026-11-25 定 |
| D3 | 索引 v1 範圍＝**人物 30 人精修 + 典故 30 則**，之後擴充 | 用戶 2026-11-25 定 |
| D4 | 白話**全 120 回都做**，但人工不逐句精校 | 用雙模型交叉 + 規則檢查 + 抽樣精校 + 標註校對狀態 |
| D5 | 技術底座＝**單機 + SQLite（含向量與全文索引）+ 無帳號** | 用戶 2026-11-25 定 |
| D6 | 視覺基調＝古籍線裝紙感 + 現代排版；**繁體默認**、頂部繁簡切換；**不做豎排** | 用戶批注「不需要竖版」 |
| D7 | 樣式必須先定基調：全局配色 + 組件規範 + 可複用抽象，不許邊做邊寫 | 用戶 2026-11-25 明確要求 |
| D8 | 允許使用成熟開源庫，不自己造輪子 | 用戶 2026-11-25 明確 |
| D9 | 上線相關的三件事（備案、收費、用戶規模）**延後決定**，但架構要留接縫 | 用戶：做完看效果再決定 |

**三個接縫（現在就要做對）**：

1. **存儲接縫**：所有語料與向量訪問集中在一個 storage 層，換 Postgres + pgvector 只改這層。
2. **模型接縫**：embedding 與對話都走 OpenAI 兼容 HTTP 接口，`base_url`/`model`/`api_key` 全在環境變量裡。
3. **部署接縫**：服務端無狀態、配置走環境變量、數據落在單一目錄（`data/`），先不做帳號，但請求層預留認證中間件的位置。

---

## 3. 技術選型

| 層 | 選擇 | 理由 | 被否掉的替代 |
| --- | --- | --- | --- |
| 運行時 | Node ≥ 22（開發機 24.x） | 已有環境；原生 fetch、`node --test` | — |
| 套件管理 | pnpm | 開發機已有 | npm |
| 後端 | **Fastify 5** | 插件生態成熟（static/rate-limit/cors）、schema 校驗內建、性能好 | Express（生態老但類型支持弱）、Hono（更輕但要自己拼中間件） |
| 資料庫 | **SQLite + better-sqlite3 + sqlite-vec + FTS5** | 單文件、零運維、同步 API 簡單、向量與全文索引同庫；2000–5000 條規模綽綽有餘 | Postgres + pgvector（v1 過重，留作上線替換）、純 JSON（不能並發、不能增量、無索引） |
| 中文全文檢索 | **FTS5 `tokenize='trigram'`** | SQLite 內建分詞對中文不友好，trigram 對 CJK 子串匹配可用 | 外部搜索引擎（v1 不需要） |
| 向量 | 1024 維（`text-embedding-v3` 或 `BAAI/bge-m3`），存 float32 BLOB | 兩者皆為 1024 維，可互換；批次上限 10（實測） | 1536/3072 維（更大更貴，未見收益） |
| 檢索策略 | **混合檢索**（FTS5 BM25 + 向量 KNN）+ **RRF 融合** | 上線產品的標配；純向量問句與專名檢索都不穩 | 純向量（專名/短查詢召回差）、純 BM25（同義、改寫問句召回差） |
| 繁簡轉換 | **opencc-js**（OpenCC 官方移植） | 不自己造 220 字對照表；支持詞組級轉換（干/乾/著 等歧義） | 自寫字表（demo 做法，詞組級必錯） |
| 前端 | **Vue 3.5 + Vite + TypeScript + `<script setup>`** | 開發者熟悉；技能要求 Composition API | React（不必要切換） |
| 樣式 | **Tailwind CSS v4（CSS-first `@theme`）** | token 即 CSS 變量，設計系統與工具類同源；組件層用 `@layer components` 收斂 | UnoCSS（更快，但 token 體系與 Tailwind 慣例不一致，設計審查更難對齊） |
| 無樣式組件 | **Reka UI**（headless，Vue 3） | Dialog/Popover/Tooltip/Tabs 的 a11y 與鍵盤行為不用自己寫 | 自己寫（無障礙會出錯）、帶樣式的 UI 庫（風格衝突） |
| 圖標 | **Lucide**（SVG，`stroke-width` 統一） | 禁用 emoji 當圖標 | — |
| 日誌 | **pino** | 結構化日誌，便於日後接監控 | console.log |

> 版本在執行時以 `pnpm add` 解析到的最新穩定版為準，並在 `package.json` 中固定（不寫死具體小版本到本文件）。

---

## 4. 專案結構

```
yanyi/
├─ package.json                 # 工作區根：腳本總入口（dev / build / test / eval / import）
├─ pnpm-workspace.yaml
├─ tsconfig.base.json
├─ .env.example                 # 全部配置項（值留空）
├─ data/                        # 唯一的運行時數據目錄（.gitignore 掉大檔）
│   ├─ yanyi.db                # SQLite（語料 + 向量 + FTS）
│   ├─ source/                  # 公版原文原始檔（txt，可入 git）
│   ├─ seeds/                   # 人物/典故/名句/年表的人工審定稿（YAML/JSON，入 git）
│   └─ exports/                 # 從庫導出的 md 備份（可入 git）
├─ docs/superpowers/specs/      # 本設計與設計系統文檔
├─ packages/
│   ├─ core/                    # 純邏輯：切片、繁簡、檢索融合、prompt、模型調用
│   │   ├─ src/chunk.ts
│   │   ├─ src/script.ts        # opencc-js 包裝（繁簡歸一）
│   │   ├─ src/embed.ts
│   │   ├─ src/search.ts        # 混合檢索 + RRF
│   │   ├─ src/prompt.ts
│   │   ├─ src/llm.ts
│   │   └─ src/answer.ts
│   ├─ storage/                 # 存儲接縫：SQLite 實現 + 介面
│   │   ├─ src/index.ts         # Storage 介面（換 PG 只改這裡的實現）
│   │   └─ src/sqlite/*.ts      # schema、passages、persons、chunks、embeddings 訪問
│   └─ server/                  # Fastify：路由 + SSE + 靜態託管
├─ apps/web/                    # Vue 3 前端
│   ├─ src/design/              # 設計系統落地：tokens.css、組件樣式、圖標封裝
│   ├─ src/components/          # 通用組件（見設計系統文檔第 5 節清單）
│   ├─ src/features/            # 按頁面/領域切分：reader / chat / persons / allusions / shelf
│   ├─ src/pages/
│   └─ src/router.ts
├─ tools/
│   ├─ import/                  # 數據流水線：抓原文、清洗、分段、生成白話/夾注、入庫
│   └─ eval/                    # 評估腳本：跑驗收集、輸出指標
└─ tests/                       # 單元測試（node --test）+ 驗收集 fixtures
```

執行方式（根目錄腳本）：

```
pnpm dev            # 同時起 server + web（vite dev，/api 代理到 server）
pnpm build          # 前端打包到 apps/web/dist，server 託管
pnpm start          # 生產模式：node 起 server，單端口對外
pnpm test           # node --test 全部單元/集成測試
pnpm import:source  # 抓取並清洗公版原文 → data/source
pnpm import:build   # 分段 + 切片 + embedding → 寫入 yanyi.db（可重複執行）
pnpm import:export  # 從庫導出 md 備份到 data/exports
pnpm eval           # 跑驗收集，輸出命中率/拒答率/引用正確率
```

---

## 5. 數據模型（SQLite DDL）

```sql
-- 原文段落（真源）
CREATE TABLE passages (
  id            TEXT PRIMARY KEY,        -- 'c001-p003'（回 3 位 + 段 3 位）
  chapter_no    INTEGER NOT NULL,        -- 1..120
  seq           INTEGER NOT NULL,        -- 回內段序，從 1 起
  text          TEXT NOT NULL,           -- 繁體原文（canonical，全庫以此為準）
  text_s        TEXT,                    -- 簡體快照（供簡體檢索；由 opencc 生成）
  plain         TEXT,                    -- 白話譯文（LLM 生成）
  plain_reviewed INTEGER NOT NULL DEFAULT 0,   -- 0 未校對 / 1 已校對
  source        TEXT NOT NULL DEFAULT 'public-domain', -- 文本來源標識
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_passages_chapter ON passages(chapter_no, seq);

-- 回目
CREATE TABLE chapters (
  no     INTEGER PRIMARY KEY,            -- 1..120
  title  TEXT NOT NULL,                  -- 繁體回目（'宴桃園豪傑三結義　斬黃巾英雄首立功'）
  title_s TEXT
);

-- 夾注（生僻字、官名、地名、典故）
CREATE TABLE notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  passage_id TEXT NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
  word       TEXT NOT NULL,              -- 被注詞（'髯'）
  pinyin     TEXT,                       -- 'rán'
  meaning    TEXT NOT NULL,              -- '鬍鬚'
  reviewed   INTEGER NOT NULL DEFAULT 0,
  UNIQUE(passage_id, word)
);

-- 人物（v1：30 人精修）
CREATE TABLE persons (
  id        TEXT PRIMARY KEY,            -- 'p-guanyu'
  name      TEXT NOT NULL,               -- 繁體（'關羽'）
  name_s    TEXT,
  zi        TEXT,                        -- 字（'雲長'）
  alias     TEXT,                        -- 別稱（'關公、美髯公'）
  camp      TEXT,                        -- '蜀' / '魏' / '吳' / '其他'
  first_chapter INTEGER,
  last_chapter  INTEGER,
  summary   TEXT NOT NULL,               -- 一段話生平（人工審定）
  deeds     TEXT NOT NULL,               -- JSON 陣列：['桃園結義','溫酒斬華雄',...]
  reviewed  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE relations (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,               -- 對方姓名
  person_ref TEXT,                       -- 若對方也在 persons 表中則存 id
  type      TEXT NOT NULL,               -- '義兄' / '君臣' / '敵手' ...
  UNIQUE(person_id, name, type)
);

CREATE TABLE person_passages (           -- 人物出場段落（機器抽取，人工可不校）
  person_id  TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  passage_id TEXT NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, passage_id)
);

-- 典故 / 名句 / 年表
CREATE TABLE allusions (
  id       TEXT PRIMARY KEY,             -- 'a-taoyuan'
  name     TEXT NOT NULL,                -- '桃園結義'
  name_s   TEXT,
  chapter_from INTEGER, chapter_to INTEGER,
  passage_id TEXT,                       -- 出處段落（可空）
  text     TEXT NOT NULL,                -- 原文引文
  meaning  TEXT NOT NULL,                -- 一句釋義（人工審定）
  reviewed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE quotes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  text       TEXT NOT NULL,              -- 引文
  from_label TEXT NOT NULL,              -- '第一回'
  passage_id TEXT,
  meaning    TEXT,                       -- 釋義
  reviewed   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE timeline (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  year    TEXT NOT NULL,                 -- '208'（公元年，可用 '約'）
  event   TEXT NOT NULL,
  chapter_no INTEGER
);

-- 檢索切片（索引層，可重建）
CREATE TABLE chunks (
  id         TEXT PRIMARY KEY,           -- 'c001-p003#0'（段落 id + 塊序）
  passage_id TEXT NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
  ord        INTEGER NOT NULL,           -- 塊序，從 0 起
  text       TEXT NOT NULL,              -- 檢索用文本（繁體；見 §7.3 組裝規則）
  text_s     TEXT,                       -- 簡體版本，供簡體查詢
  chapter_no INTEGER NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'passage', -- passage | person | allusion | quote
  ref_id     TEXT,                       -- kind != passage 時指向對應實體 id
  meta       TEXT NOT NULL DEFAULT '{}'  -- JSON：{persons:[], keywords:[]}
);
CREATE INDEX idx_chunks_kind ON chunks(kind, ref_id);

-- 向量（索引層，可重建）
CREATE TABLE embeddings (
  chunk_id   TEXT PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE,
  model      TEXT NOT NULL,              -- 'text-embedding-v3'
  dim        INTEGER NOT NULL,           -- 1024
  vec        BLOB NOT NULL,              -- float32 小端，長度 = dim * 4
  created_at TEXT NOT NULL
);

-- 全文索引（trigram，對中文子串友好）
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  chunk_id UNINDEXED, text, text_s, tokenize='trigram'
);

-- 問答紀錄（v1 只寫日誌表，便於評估與成本核算；不做用戶體系）
CREATE TABLE ask_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  question   TEXT NOT NULL,
  hits       TEXT,                       -- JSON：命中的 chunk id 與分數
  mode       TEXT NOT NULL,              -- 'answered' | 'not_found' | 'error'
  latency_ms INTEGER,
  prompt_tokens INTEGER,
  completion_tokens INTEGER
);

-- 設定（如檢索閾值，便於標定後熱改）
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

**校對狀態是產品功能**：`plain_reviewed` / `reviewed` 為 0 的內容，前端必須顯示「AI 整理 · 未人工校對」標記（見設計系統文檔 §5 `ReviewBadge`）。

---

## 6. 數據流水線

分四步，每步都可重複執行、可從上一步重跑：

### 6.1 原文獲取與清洗（`pnpm import:source`）
- 來源：**公版**《三國演義》全文（毛綸/毛宗崗 120 回本），取自維基文庫等公版數字化來源；**不得使用現代出版社的標點、注釋、白話譯本**。
- 清洗：統一繁體字形（異體字歸一）、統一句讀標點（，。！？「」）、去掉來源頁的校勘標記與頁碼、去空行、去殘留 HTML/模板字樣。
- 分段：以「回」為單位切開 → 回內按段落切（原文自然段，平均 3–8 句）→ 生成 `passages.id = c{回:03d}-p{段:03d}`。
- 產出：`data/source/chapter-001.txt … chapter-120.txt`（繁體、UTF-8），以及一份 `data/source/import-report.json`（每回字數、段數、異常提示）。

**驗收**：120 回、回目齊全、每回段數 > 0；抽查 5 回與通行本對讀無缺段。

### 6.2 白話生成（`tools/import/plain.ts`）
- 逐段調用對話模型生成白話，提示詞要求：忠於原文、不添加原文沒有的情節、人名地名保持通行譯法、保持段落一一對應、不寫小標題、長度約為原文 1–1.5 倍。
- **雙模型交叉**：同一段用兩套提示詞（或兩個模型）各生成一次，用相似度比對（trigram Jaccard < 0.7 的段落標記為「需人工看」）。
- **規則檢查**（腳本，自動）：專名一致性（同一人名不得有多種寫法）、數字/年份一致（「九十萬」不得變成「九萬」）、引文一致（原文中的引語必須成對出現）、不得出現原文沒有的人名（用人物詞表反查）。
- 未通過規則檢查或交叉比對不一致的段落 → `plain_reviewed = 0` 且寫入待審清單 `data/exports/review-plain.txt` 供人工抽樣。
- 抽樣精校：優先序為 人物相關段 > 典故/名句段 > 其他（人工把 `plain_reviewed` 置 1）。

**驗收**：120 回全部有 `plain`（非空）；`data/exports/review-plain.txt` 條目 < 10%；抽 20 段人工確認意思無反轉。

### 6.3 夾注與人物/典故（`tools/import/notes.ts` / `seeds/*.yaml`）
- 夾注：LLM 對每段提候選詞（生僻字、官名、地名、典故詞），人工只需審**專名表**；另外用一份人工維護的專名詞表（`data/seeds/glossary.yaml`）保證同一詞全書釋義一致。
- 人物 30 人：以 `data/seeds/persons.yaml` 為人工審定稿（姓名、字、陣營、生平、事跡、關係），入庫後 `reviewed = 1`；`person_passages` 由機器抽取（按姓名/別稱在段落中出現）。
- 典故 30 則、名句、年表：同樣以 `data/seeds/*.yaml` 人工審定後入庫。
- **真源約定**：`data/seeds/*.yaml` 是這些結構化數據的編輯入口；改動後跑 `pnpm import:build` 重新入庫。

### 6.4 切片與索引（`pnpm import:build`）
- 切片粒度：**以段落為基本單位**；段落長度 > 500 字再按句切，塊間 15% 重疊（沿用原型階段驗證過的策略）。
- 檢索文本組裝規則（每塊一行一段，便於 FTS 與向量共用）：
  1. 第一行：`第{回}回 · {回目} · 第{段}段`（回目提供主題詞，讓「桃園結義」這類問句能命中）
  2. 第二行：原文
  3. 若該段有夾注：`注：{詞}（{拼音}）{釋義}`
  4. 若該段關聯人物：`人物：{姓名}（{字}）`
- `kind='person' | 'allusion' | 'quote'` 的塊：文本為 `名稱 + 一句釋義 + 關鍵詞`，`ref_id` 指向實體，用於讓問答命中「索引類」內容。
- embedding：批次 10（服務端硬上限，實測 11 條即 400），帶重試與指數退避；按 `sha256(text + model)` 做內容去重，已算過的塊不重算。
- FTS5：每次重建索引前 `DELETE FROM chunks_fts`，再批量 insert；建完 `INSERT INTO chunks_fts(chunks_fts) VALUES('optimize')`。
- 全部寫在一個事務裡；失敗回滾，不留半成品。

**驗收**：`chunks` 條數 ≈ 段落數 × 1.x；`embeddings.dim = 1024` 且條數 = chunks 條數；`SELECT count(*) FROM chunks_fts` 與 chunks 一致；隨機抽 5 個塊跑一次檢索能命中自身。

---

## 7. 檢索與生成

### 7.1 查詢歸一（`script.ts`）
- 入庫 canonical 是**繁體**；用戶輸入可能是簡體。
- 查詢同時生成兩種形式：原文（若已是繁體則同）與簡體版本（opencc-js `t→s`），FTS 同時查 `text` 與 `text_s` 欄位，向量只對**繁體版本**算（入庫向量皆為繁體文本）。
- 這樣「关羽的性格」「關羽的性格」都能命中。

### 7.2 混合檢索（`search.ts`）
1. **FTS5**：`SELECT chunk_id, bm25(chunks_fts) AS s FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY s LIMIT 30`（trigram 匹配；查詢字串需轉義引號）。取前 30。
2. **向量**：對查詢算一次 embedding，`sqlite-vec` KNN 取前 30（`vec_distance_cosine`）。
3. **RRF 融合**：`score = Σ 1/(60 + rank_i)`，兩路各貢獻一項；按融合分排序取 topN（預設 8）。
4. **元數據過濾**：可選 `kind`（只搜原文 / 只搜人物檔）、`chapter_from/to`。
5. **閾值**：融合分低於 `MIN_SCORE`（存 `settings` 表，初始 0.02，用驗收集標定）→ 視為「無命中」。
6. 返回：`hits: [{chunkId, passageId, chapterNo, kind, text, score, bm25Rank, vecRank}]`。

### 7.3 上下文組裝（`prompt.ts`）
- 系統提示詞要點：你是《三國演義》知識庫助手；**只能依據給出的資料回答**；每條結論後用 `（第N回）` 標出處；資料不足就明說「資料裡沒找到」並指出可補什麼；不編造原文引文；引用原文用「」；回答用繁體（若用戶繁簡設置為簡體則用簡體）；不超過 400 字。
- 資料塊以編號包裹：`【資料1】（第37回）原文：…`，便於模型引用與前端定位。
- 歷史對話保留最近 6 輪，超出按 token 預算裁剪（先丟最舊的對話，**不裁剪資料塊**）。
- 用戶問題放在最後一則 user 訊息。
- token 預算：資料塊 ≤ 3000 tokens、歷史 ≤ 1000、回答 ≤ 600。

### 7.4 回答與拒答（`answer.ts`）
- `hits` 為空 → **不調用模型**，直接返回 `{mode:'not_found', answer:'資料裡沒找到。目前收錄：《三國演義》全 120 回原文與白話、30 位人物、30 則典故。', sources: []}`。
- 有命中 → 流式生成，`sources` 為去重後的段落/實體清單（回號 + 段號 + 片段標題）。
- 生成後做**引用檢查**（規則）：回答中出現的「第N回」必須在 `sources` 中；出現的原文引文必須能在命中塊中找到（trigram 相似度 > 0.9）；不通過則降級為「不確定」模板並記入 `ask_log`（用於評估，不影響用戶體驗）。

### 7.5 API 契約（`packages/server`）

| Method | Path | 說明 | 主要輸入 | 主要輸出 |
| --- | --- | --- | --- | --- |
| POST | `/api/ask` | 問答（SSE 流式） | `{question, history?: [{role,content}], script?: 't'|'s', scope?: 'all'|'passage'|'person'}` | SSE：`{type:'sources',sources}` → `{type:'delta',text}`* → `{type:'done',mode,latencyMs}` |
| GET | `/api/chapters` | 回目清單 | — | `[{no,title,titleS,passageCount}]` |
| GET | `/api/chapters/:no` | 某回段落（含白話、夾注、人物） | — | `{no,title,passages:[{id,seq,text,plain,plainReviewed,notes:[],persons:[]}]}` |
| GET | `/api/passages/:id` | 單段（出處跳轉用） | — | `{id,chapterNo,seq,text,plain,notes,persons,prevId,nextId}` |
| GET | `/api/persons` | 人物清單 | — | `[{id,name,zi,camp,summary,deedCount}]` |
| GET | `/api/persons/:id` | 人物檔案 | — | `{...person, deeds:[], relations:[], passages:[{id,chapterNo,excerpt}]}` |
| GET | `/api/allusions` | 典故清單 | — | `[{id,name,chapterFrom,chapterTo,meaning}]` |
| GET | `/api/allusions/:id` | 典故詳情（含引文與出處段落） | — | `{...allusion, passage:{id,chapterNo,text}}` |
| GET | `/api/quotes` | 名句 | — | `[{id,text,fromLabel,meaning,passageId}]` |
| GET | `/api/timeline` | 年表 | — | `[{year,event,chapterNo}]` |
| GET | `/api/search` | 純檢索（原文頁搜尋框用，不生成） | `?q=&scope=&limit=` | `{hits:[{passageId,chapterNo,excerpt,score}]}` |
| GET | `/api/meta` | 產品元信息（收錄範圍、校對統計） | — | `{chapters:120,persons:30,allusions:30,reviewedRatio:0.62,notice:'...'}` |
| GET | `/api/health` | 健康檢查（含 DB 可讀、模型可達） | — | `{ok,db,embed,chat}` |

約定：錯誤一律 `{error:{code,message}}` + 合適 HTTP 狀態；未知路徑 404；`/api/ask` 空問題 400；模型超時（60s）返回 504 並提示重試。

---

## 8. 前端架構

- **路由**：`/`（**問答，首頁**）、`/ask/:question?`（同一個問答頁，預填問題供出處跳轉與劃詞問）、`/explore`（探索：原書架頁降為二級）、`/text/:chapter?/:passageId?`、`/persons/:id?`、`/allusions`、`/about`（收錄範圍與校對說明）。

  > **2026-11-30 產品調整（首頁改為問答）**：本站唯一不可替代的能力是「帶出處的大模型問答」，核心閉環只有一條——提問 → 附出處的回答 → 回原文查證。因此首頁即承載這條閉環（`/` 與 `/ask/:question?` 同一個組件：未提問時是 Hero 落地頁，提問後就地展開對話流與右欄出處聯動）；原本的「書架」聚合頁降為二級探索頁（`/explore`），並移除與首頁重複的「問一問」輸入框與問答示例，只保留繼續閱讀、今日一句、人物榜、典故卡、大事年表。導覽第一項由「書架」改為「問答」並指向 `/`（`/ask/*` 亦計為激活）。

- **狀態**：頁面內用 `ref/computed`；跨頁共享只有兩項——繁簡設置（localStorage + provide/inject）、問答會話（`features/chat/useChat.ts`）。不引入全局 store（v1 無跨頁共享需求）。
- **數據獲取**：`useFetch` 風格的自寫 composable（`api.get`/`api.askStream`），不用 TanStack Query。
- **SSE 問答**：`fetch` + `ReadableStream` 手動解析（`text/event-stream`），逐塊 append；組件卸載時 `AbortController.abort()`。
- **繁簡**：`useScript()` 提供 `mode`、`toggle()`；渲染層用 opencc-js 轉換（`v-html` 禁用，統一用 `<template>` 插值）；後端返回的 `text` 為繁體，簡體由前端轉（避免雙份數據）。
- **出處跳轉**：`SourceChip` → `router.push('/text/{chapter}/{passageId}')`，目標段落 `scrollIntoView({block:'center'})` + `.flash` 高亮（沿用 demo 的視覺語言）。
- **劃詞問**：原文頁 `mouseup` 取選區（長度 4–120，含漢字）→ 浮動按鈕 → 跳 `/ask/:text`；移動端用長按選字後的浮動按鈕同一入口。
- **樣式與組件**：一律走設計系統（tokens + 組件 + 頁面佈局），細節見 [設計系統文檔](2026-11-25-yanyi-design-system.md)。**禁止在業務組件裡寫死色值/圓角/陰影/字號**。

---

## 9. 評估與驗收

### 9.1 驗收集（`tests/eval/qa-set.json`，v1 30 題）
- 20 題庫內（分四類：事實 8、人物 5、典故/名句 4、跨段綜合 3），每題帶 `expectKeywords`（必須出現的關鍵詞，1–3 個）與 `expectChapter`（可接受的出處回號）。
- 10 題庫外（例：曹操有幾個兒子？／書裡寫到火藥了嗎？／作者羅貫中哪年去世？）→ 必須拒答。

### 9.2 指標與門檻

| 指標 | 定義 | v1 門檻 |
| --- | --- | --- |
| 檢索命中率 | 庫內題中，`expectKeywords` 出現在 topN（N=8）命中塊的比例 | ≥ 85%（20 題裡 ≥ 17） |
| 出處正確率 | 命中塊的 `chapterNo` 屬於 `expectChapter` | ≥ 85% |
| 拒答率 | 庫外題中返回 `mode='not_found'` 的比例 | **100%**（10/10） |
| 回答質量 | 回答含 `expectKeywords` 且不含未命中出處編號 | ≥ 80% |
| 引用檢查通過率 | 生成後規則檢查通過的比例（不通過會降級） | ≥ 90% |

- 已知限制要寫進 `docs`：**多跳/因果題**（「曹操為什麼重用關羽」）在 v1 單跳檢索下命中率低，列為已知限制，不從驗收集裡刪題；解法（查詢改寫、多步檢索、rerank）留到 v1.1。
- 門檻未達時**先調檢索**（切片組裝、閾值標定、FTS/向量權重），再考慮換 embedding 模型；每一步都要重跑 `pnpm eval` 且記錄結果到 `docs/eval-log.md`。

### 9.3 其它驗收
- `pnpm test`：切片（含重疊、超長段）、繁簡歸一、RRF 融合、prompt 組裝、引用檢查、拒答路徑、API 契約（用 `fastify.inject`）全綠。
- 手動走查：問答 → 點出處 → 原文定位高亮 → 選字問 → 追問 → 繁簡切換 → 換頁狀態保留。
- 視覺驗收：見設計系統文檔 §12 檢查表。

---

## 10. 錯誤處理、日誌、成本

- **模型調用**：超時 60s、失敗重試 2 次（指數退避）、embedding 與 chat 錯誤都轉成用戶可讀訊息（不暴露 key 與原始響應體）。
- **降級**：向量檢索失敗（如擴展未加載）→ 只用 FTS5 並在主日誌告警；兩者都失敗 → 返回 503。
- **日誌**：pino；每次 `ask` 記錄 `latency_ms`、命中數、mode、token 用量到 `ask_log`；啟動時打印 DB 路徑、模型名、chunk 數。
- **成本控制**：embedding 內容哈希去重；`ask` 的資料塊上限 3000 tokens；不做「每次都全庫重算」的操作；建庫腳本支持 `--only-missing`。

---

## 11. 非目標（v1 明確不做）

- 帳號、多用戶、收藏、筆記、付費。
- 後台管理界面（v1 用 YAML seeds + 腳本改數據）。
- 豎排（已批注不做）、聽書/TTS、分享卡、生成圖片。
- 索引全量覆蓋（人物 30 人、典故 30 則起步）。
- 多書支持、rerank 模型、查詢改寫、Agent 編排。
- 備案/上線運維（架構留接縫，見 §2）。

## 12. 風險

| 風險 | 影響 | 對策 |
| --- | --- | --- |
| 白話生成質量不穩（人物錯、數字錯、加戲） | 產品可信度 | 雙模型交叉 + 規則檢查 + 校對標記 + 抽樣精校（§6.2） |
| 原文來源有缺段/錯字 | 引用不可信 | 入庫時做完整性校驗（回目數、字數區間）+ 抽查對讀 |
| 多跳問題答不好 | 用戶體驗 | 明說限制；驗收集保留題目；v1.1 上查詢改寫/rerank |
| 繁體語料 + 簡體用戶 | 召回下降 | 查詢與索引雙形式（§7.1） |
| 模型供應商變更/限流 | 服務不可用 | 模型接縫：全走 OpenAI 兼容接口 + 可換 base_url；embedding 與 chat 可分別配置 |
| 版權 | 上線受阻 | 只使用公版原文；白話/注釋自建；不使用現代出版社的校注與譯文 |

## 13. 里程碑與任務分解

> 每個任務都應可獨立驗收；標 ⚠️ 的是容易做錯、必須有測試的點。

### M1 數據底座
1. 初始化工作區（pnpm workspace、tsconfig、ESLint/Prettier、.env.example、.gitignore）與 `pnpm dev/build/test` 腳本。
2. `storage` 包：SQLite 連接、schema 遷移（§5 全部 DDL）、`sqlite-vec` 擴展加載 ⚠️（加載失敗要有明確報錯與降級）。
3. `core/chunk.ts`：切片（段落為單位、超長按句切 + 15% 重疊）+ 檢索文本組裝（§6.4 規則）⚠️。
4. `core/script.ts`：opencc-js 包裝（`toSimplified` / `toTraditional`）+ 快取。
5. `core/embed.ts`：批次 10、重試、哈希去重、維度校驗 ⚠️。
6. `tools/import/source.ts`：公版原文獲取與清洗 → `data/source/chapter-*.txt` + `import-report.json`。
7. `tools/import/build.ts`：讀 source → 寫 passages/chapters → 切塊 → embedding → FTS → 事務提交 ⚠️。
8. `pnpm import:source` / `import:build` / `import:export` 跑通，產出可用 DB；寫 `docs/data-notes.md` 記錄來源、清洗規則、已知瑕疵。

### M2 助手
9. `core/search.ts`：FTS5 + 向量 + RRF + 元數據過濾 + 閾值 ⚠️（RRF 與閾值要有單測）。
10. `core/prompt.ts` + `core/llm.ts`：上下文組裝、token 預算、流式調用 ⚠️。
11. `core/answer.ts`：拒答短路、引用檢查、降級模板 ⚠️。
12. `server`：`/api/ask`（SSE）+ `/api/meta` + `/api/health` + 錯誤處理與 `ask_log` 落庫。
13. `apps/web` 骨架：Vite + Vue + Router + Tailwind + 設計系統 tokens/組件落地（先做 §5 清單中的基礎組件）。
14. 問答頁：對話流、`SourceChip`、`RefPanel`（命中片段與分數）、拒答態、載入/錯誤態、繁簡跟隨。
15. 追問（保留最近 6 輪）與劃詞問（`/ask/:question` 入口）。

### M3 原文閱讀
16. `/api/chapters` `/api/chapters/:no` `/api/passages/:id`。
17. 原文頁：目錄 + 段落渲染（段序、夾注標記、白話切換）+ 出處定位與 `.flash` 高亮 ⚠️（跨頁定位要正確）。
18. 原文內搜尋（`/api/search`）與結果跳轉。
19. 書架頁（繼續閱讀、今日一句、人物榜、典故卡、年表、常駐問一問）。
20. 繁簡切換與 localStorage 記憶；簡體模式下全站（含動態內容）無漏轉 ⚠️（自動化字表比對，沿用 demo 的檢查腳本思路）。

### M4 索引（30 人 / 30 則）
21. `data/seeds/persons.yaml`（30 人）+ `allusions.yaml`（30 則）+ `quotes.yaml` + `timeline.yaml` 人工審定稿。
22. 入庫腳本：seeds → persons/relations/allusions/quotes/timeline + `person_passages` 抽取 ⚠️。
23. 為 person/allusion/quote 建檢索塊（`kind` 區分）並入 embedding/FTS。
24. 人物頁（檔案卡 + 關係 + 出場段落 + 相關提問）、典故名句頁、年表組件。

### M5 評估
25. `tests/eval/qa-set.json`（30 題）+ `tools/eval/run.ts`：輸出五項指標（§9.2），落 `docs/eval-log.md`。
26. 閾值標定：掃 `MIN_SCORE` 區間，選「庫內命中最高、庫外全部拒答」的點，寫入 `settings` 並記錄理由 ⚠️。
27. 未達門檻的調優迭代（切片組裝 → 權重 → 閾值 → embedding 模型），每次記錄改動與指標變化。

### M6 打磨
28. 性能：首屏、原文頁長列表（>100 段）虛擬滾動或分頁、SSE 首字延遲。
29. 響應式與移動端（375/768/1024/1440 四斷點走查，無橫向滾動）。
30. 無障礙：鍵盤全流程、focus 可見、`aria-live` 播報流式回答、夾注可點擊展開（非 hover-only）。
31. 視覺走查與設計系統一致性掃描（見設計系統文檔 §12），修掉所有寫死樣式。
32. 部署腳本（單機）：`pnpm build && pnpm start`，systemd/PM2 示例、備份腳本（拷 `yanyi.db`）、README 部署段。

---

## 14. 開放問題（等上線前再答）

1. 是否國內備案上線（影響雲與域名）。
2. 收費/限額策略（影響是否需要帳號與計費）。
3. 預期用戶規模（決定是否換 Postgres + pgvector、是否加隊列與緩存）。
4. 上線後是否做後台管理界面（v1 用 seeds + 腳本）。

已知的後續技術升級點：Postgres + pgvector 遷移、rerank 模型、查詢改寫（多跳）、更多古籍擴展、聽書。
