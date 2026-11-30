# 演義（yanyi）

《三國演義》知識庫 —— 帶出處的問答 + 原文閱讀 + 人物典故索引。

**當前狀態：M7 白話與設計 §6.3 夾注都已上線，M1–M7 全部完成**（2026-11-27）。原文 120 回（2786 段）可讀可搜、可問可查（回答一律帶出處、檢索不到就拒答）、30 位人物 / 30 則典故 / 12 句名句 / 24 條年表已上線並接入檢索、**每段都有白話對照（雙模型各譯一次＋規則檢查＋交叉一致度，全量 2786/2786、待審 6.6%，全由 AI 生成）**、**每段的生僻詞／官名／地名都有夾注（5728 條／2494 段，詞表 `data/seeds/glossary.yaml` + 模型抽詞，全由 AI 生成）**。（**2026-11-30 首頁改為問答**：本站核心是「帶出處的大模型問答」，首頁即承載核心閉環——`/` 與 `/ask/:question?` 同為問答頁，未提問時是 Hero 落地頁（大輸入框＋示例問題＋回答示例），提問後就地展開對話流與右欄出處聯動；原「書架」聚合頁降為二級探索頁 `/explore`，移除與首頁重複的問答輸入與示例，只留繼續閱讀、今日一句、人物榜、典故卡、年表；導覽第一項改為「問答」指向 `/`。見 `docs/superpowers/specs/2026-11-25-yanyi-design.md` §8。）30 題驗收集五項指標達標（檢索 100% / 出處 100% / 庫外拒答 100% / 回答質量 85–100% / 引用檢查 90–100%——後兩項同一份題集每輪會落在不同關鍵詞上，屬模型措辭噪音，逐輪數字見 `docs/eval-log.md`，分析見 `docs/m7-verification.md` §6.2）。M6 做了性能（首屏 JS 553 KB → 67 KB gzip）、四斷點響應式（20 組走查 0 橫向滾動）、鍵盤與播報無障礙、視覺走查（抓到 2 個真缺陷）、部署（`pnpm build && pnpm start` 單進程同時提供 API 與前端 + `pnpm backup` 線上備份），見 `docs/m6-verification.md`。（2026-11-27 補記一：修掉使用者回報的「問出師表相關內容都回『資料裡沒找到』」——自然問句改為抽詞檢索、新增稀有詞錨定與專名直達，排序修正後表文回到第 1 名、模型逐句引用並標回號；根因與已知限制見 `docs/data-notes.md` §5.3。補記二：M7 的白話試譯反過來照出語料缺陷——第 2–15 回夾進 28 段維基跨語言連結當正文，已修 `splitParagraphs` 並重建，順帶補上 `import:build` 不會刪除消失段落的缺口，見 `docs/data-notes.md` §3.1。）**尚未做**：白話的增量重譯策略；內容錯誤的回報入口。**2026-11-27 使用者決定不再逐條人工審核**（全量核對不現實），因此站點撤掉每一條的「AI 整理 · 未人工校對」標籤，改由頁腳、收錄範圍提示與〈關於本站〉統一說明「白話、夾注與索引由 AI 整理生成」，個別錯誤日後靠使用者回報處理；待審清單（白話 183 段、夾注 2611 個詞）仍保留在 `data/exports/review-plain.txt` 與 `data/exports/review-notes.txt`，需要時可再啟用人工審定流程（`pnpm import:notes --refresh-reviewed`）。各里程碑驗收見 `docs/m1-contracts.md`、`docs/m2-verification.md`、`docs/m3-verification.md`、`docs/m4-verification.md`、`docs/m5-verification.md`、`docs/m6-verification.md`、`docs/m7-verification.md`、`docs/notes-verification.md`。

## 現在有什麼

| 路徑                                                                                                                      | 內容                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/`                                                                                                          | 核心庫：繁簡轉換、段落切塊、embedding 客戶端、檢索（FTS5 + 向量 + RRF）、提示詞組裝、流式對話、回答與引用核對（`@yanyi/core`）。                                                                                                                                                                                              |
| `packages/storage/`                                                                                                       | 存儲層：SQLite + sqlite-vec + FTS5 的 schema、寫入、檢索（`@yanyi/storage`）。換 Postgres 只改這一層。                                                                                                                                                                                                                        |
| `packages/server/`                                                                                                        | HTTP 服務：`/api/ask`（SSE 串流）、`/api/meta`、`/api/health`，閱讀接口 `/api/chapters`、`/api/chapters/:no`、`/api/passages/:id`、`/api/search`，索引接口 `/api/persons`、`/api/persons/:id`、`/api/allusions`、`/api/allusions/:id`、`/api/quotes`、`/api/timeline`，錯誤一律 `{error:{code,message}}`（`@yanyi/server`）。 |
| `apps/web/`                                                                                                               | Vue 3 + Vite 前端：書架、原文、人物、典故、問答五頁；設計系統樣式集中在 `apps/web/src/design/`。                                                                                                                                                                                                                              |
| `tools/import/`                                                                                                           | 公版原文抓取清洗（`source.ts`）、入庫建索引（`build.ts`）、人物典故等種子入庫（`seeds.ts`，讀 `data/seeds/*.yaml`）、白話生成（`plain.ts`，雙模型交叉 + 規則檢查）、夾注生成（`notes.ts`，詞表 + 模型抽詞；`--report-only` 只讀庫重建報告、`--refresh-reviewed` 只同步人工審定旗標）、Markdown 匯出（`export.ts`）。          |
| `data/seeds/`                                                                                                             | 索引與詞表的唯一編輯入口：`persons.yaml`（30 人）、`allusions.yaml`（30 則）、`quotes.yaml`（12 句）、`timeline.yaml`（24 條）、`glossary.yaml`（夾注詞表 143 條）。改完跑 `pnpm import:seeds`／`pnpm import:notes`。                                                                                                         |
| `tools/db-stats.ts`                                                                                                       | 資料庫規模／一致性檢查、「內容覆蓋」（白話與夾注的覆蓋率與人工審定數），`--check` 直接跑 M1 驗收。                                                                                                                                                                                                                            |
| `tools/plain-stats.ts`                                                                                                    | 白話體檢：覆蓋率、`plain_reviewed` 統計、長度比分布、待審清單比例；`--check` 跑 M7 驗收門檻（覆蓋 100% + 待審 < 10%）。                                                                                                                                                                                                       |
| `tools/plain-sample.ts`                                                                                                   | 抽「人工複核」用的 20 段樣本（人物相關／韻文／其他分層，確定性抽樣）→ `data/exports/plain-sample-20.md`。                                                                                                                                                                                                                     |
| `tools/lint-design.mjs`                                                                                                   | 設計系統自動檢查（硬編碼樣式、任意值檔位、對比度 → `docs/a11y-contrast.md`）。                                                                                                                                                                                                                                                |
| `tools/eval/run.ts`                                                                                                       | 驗收集執行器：`--validate` 只校驗、`--ids`／`--only`／`--min-score`／`--show-answers` 支援複查與閾值標定，報告追加到 `docs/eval-log.md`。                                                                                                                                                                                     |
| `tools/backup-db.ts`                                                                                                      | 資料庫線上備份（`pnpm backup`）：better-sqlite3 串流備份 + `integrity_check` + 保留最近 N 份。                                                                                                                                                                                                                                |
| `deploy/`                                                                                                                 | 部署設定：`yanyi.service`（systemd）與 `ecosystem.config.cjs`（PM2，fork 單實例）。                                                                                                                                                                                                                                           |
| `tests/eval/qa-set.json`                                                                                                  | 30 題驗收集（庫內 20 + 庫外 10），設計 §9.1。                                                                                                                                                                                                                                                                                 |
| `tests/`                                                                                                                  | 236 個測試 / 28 個 suite（core、storage、import、server、eval 五層）。                                                                                                                                                                                                                                                        |
| `docs/data-notes.md`                                                                                                      | 資料底座說明：來源、規模、清洗規則、檢索閾值實測、已知限制、復現步驟。                                                                                                                                                                                                                                                        |
| `docs/m2-verification.md`                                                                                                 | M2 驗收記錄：實測數據、7 個只有真跑才會發現的 bug、5 處刻意偏離、未驗證清單。                                                                                                                                                                                                                                                 |
| `docs/m3-verification.md`                                                                                                 | M3 驗收記錄：閱讀接口實測、原文頁走查（含 sticky 疊層與定位兩個真機 bug）、繁簡 0 漏轉、未驗證清單。                                                                                                                                                                                                                          |
| `docs/m4-verification.md`                                                                                                 | M4 驗收記錄：seeds 逐字校驗（27 項不合格 → 0）、索引塊檢索效果、索引接口實測、真機走查、4 個真機問題與未驗證清單。                                                                                                                                                                                                            |
| `docs/m5-verification.md`、`docs/eval-log.md`                                                                             | M5 驗收記錄：五項指標結果、閾值標定（0.02 / 0.014925 / 0.005 對照）、三處判準修正與已知風險。                                                                                                                                                                                                                                 |
| `docs/m7-verification.md`                                                                                                 | M7 驗收記錄：全量批次數字、規則檢查三輪校準、語料缺陷（28 段跨語言連結）、抽樣複核 20 段結果、評測盲點與已知限制。                                                                                                                                                                                                            |
| `docs/notes-verification.md`                                                                                              | 夾注驗收記錄（設計 §6.3）：生成邏輯、全量批次數字、品質抽樣、前端走查（含修掉的開關 bug 與鍵盤開啟）、人工審定流程、已知限制。                                                                                                                                                                                                |
| `docs/m1-contracts.md`                                                                                                    | M1 模組間接口契約（凍結）。                                                                                                                                                                                                                                                                                                   |
| `docs/screenshots/m2/`、`docs/screenshots/m3/`、`docs/screenshots/m4/`、`docs/screenshots/m7/`、`docs/screenshots/notes/` | 真機截圖（回答、拒答、簡體、深色、375px；原文頁與書架；人物、典故、年表；原文頁白話開／關；夾注彈層與開關）。                                                                                                                                                                                                                 |
| `demo/`                                                                                                                   | 純靜態交互原型（零依賴、無構建）：只作視覺與交互參考，不複用代碼。                                                                                                                                                                                                                                                            |
| `docs/superpowers/specs/2026-11-25-yanyi-design.md`                                                                       | 產品與技術設計：技術選型、SQLite schema、數據流水線、檢索與生成、API 契約、30 題評估集、里程碑 M1–M6（32 個任務）。                                                                                                                                                                                                           |
| `docs/superpowers/specs/2026-11-25-yanyi-design-system.md`                                                                | 設計系統：配色/字階/間距 token、45 個組件規格、五頁佈局、繁簡規範、視覺驗收（`pnpm lint:design` 六項自動檢查）。                                                                                                                                                                                                              |
| `demo/screenshots/`                                                                                                       | 原型截圖（視覺基準，供實現時對照）。                                                                                                                                                                                                                                                                                          |

## 上手

```powershell
pnpm install
pnpm import:source      # 抓 120 回公版原文（約 3–4 分鐘，會快取）
pnpm import:seeds       # 人物／典故／名句／年表入庫（讀 data/seeds/*.yaml）
pnpm import:build       # 入庫 + 切塊 + 向量 + FTS（約 2 分鐘）
pnpm db:stats --check   # 看規模並跑 M1 驗收
pnpm import:plain       # 白話生成（雙模型，全量約 60–70 分鐘）；--sample 60 先試譯、--only-missing 續跑
pnpm plain:stats --check # 白話覆蓋率與待審比例（M7 驗收門檻）
pnpm plain:sample       # 抽 20 段人工複核樣本 → data/exports/plain-sample-20.md
pnpm import:notes       # 夾注生成（詞表 + 模型抽詞，全量約 30 分鐘）；--report-only 只讀庫重建報告、--refresh-reviewed 只同步人工審定旗標

pnpm dev                # 同時起 API（8787）與前端（5173），打開 http://localhost:5173
pnpm build              # 前端生產建置
pnpm start              # 只起 API 服務
pnpm test               # 236 個測試
pnpm eval               # 30 題驗收評估（約 70 秒，報告追加到 docs/eval-log.md）
pnpm lint:design        # 設計系統自動檢查
pnpm backup             # 線上備份資料庫（保留最近 7 份，--keep N 可改）
```

前端開發時 `/api` 由 Vite 代理到 `127.0.0.1:8787`（可用 `YANYI_API` 改），所以不需要開 CORS。前端埠被佔用時 Vite 會自動換埠（例如 5174），以終端機印出的網址為準。

## 打開原型

雙擊 `demo/index.html` 即可（原型用經典 `<script>`，不需要伺服器）。想用 HTTP 打開：

```powershell
python -m http.server 5123 --directory demo
# 然後瀏覽 http://localhost:5123
```

原型只是前端模擬：檢索是本地關鍵詞規則、回答是模板拼接、相似度是模擬值——目的是把**交互與視覺**定下來，不代表產品實現。

## 產品定位（已定）

- 這是**要上線的正式產品**，不是練習項目；用戶本人只是用戶之一。
- 第一階段：先做「助手（帶出處問答）+ 原文閱讀」；人物檔案核心 30 人、典故名句先 30 則，之後持續擴充。
- 形態：單機 + SQLite + 無帳號起步，但保留**存儲、模型、部署**三個接縫（換 Postgres + pgvector、換模型供應商、上線部署都只改一層）。
- 版權：原文用公版毛本，可公開；**不抄**現代出版社的白話與注釋（白話由雙模型交叉生成 + 規則檢查 + 抽樣精校）。

## 配置

複製 `.env.example` 為 `.env`，填入對話模型與 embedding 的 key。真實值沿用 `D:\code\job\English-learning\.env`（同一個內部網關，key 與 URL 通用）：對話 `deepseek-v4.1-flash`、向量 `text-embedding-v3`（1024 維、批次上限 10）。`.env` 已被 `.gitignore` 忽略。

對話模型預設帶 `reasoning_effort: 'none'` 送出（即關閉思考）：這個供應商的推理模型會把 `max_tokens` 全花在思考上導致正文為空。想對照品質可設 `CHAT_REASONING_EFFORT=medium`，同時把 `CHAT_MAX_TOKENS` 調大。

## 部署

單進程同時提供 API 與前端：`pnpm build` 產出 `apps/web/dist`，`pnpm start` 起的 Fastify 會在 `/api/*` 之外把 `index.html` 交給前端（SPA 回退），`assets/*` 帶一年 immutable 快取。

```bash
pnpm install --frozen-lockfile
pnpm build              # 前端生產建置（dist 會被打包進靜態服務）
pnpm start              # 監聽 127.0.0.1:8787；HOST/PORT 可覆蓋
```

- 靜態目錄預設 `apps/web/dist`，可用 `YANYI_STATIC` 指定；設為空字串則只提供 API。
- 資料庫路徑由 `YANYI_DB` 指定（預設 `data/yanyi.db`，線上建議放在 `/srv/yanyi/data`）。
- 常駐方式：systemd 用 `deploy/yanyi.service`（`ProtectSystem=full`、只允許寫 `data/` 與 `logs/`）；PM2 用 `deploy/ecosystem.config.cjs`——**必須 fork 單實例**，SQLite 單檔寫鎖不允許叢集多進程寫同一份庫。
- 備份：`pnpm backup`（`--out` 改目錄、`--keep N` 改保留份數、`--list` 只看清單）會做線上備份並跑 `PRAGMA integrity_check`；建議搭配 cron 每日一次。
- 反向代理（Nginx/Caddy）請把 `Host` 與 `X-Forwarded-Proto/For` 轉發進來（服務已 `trustProxy`），並注意 `/api/ask` 是 SSE：要關閉回應緩衝（`proxy_buffering off`）。

## 開發約定

- 界面：Vue 3 + Vite + TypeScript（Composition API + `<script setup>`）、Tailwind CSS v4（CSS-first `@theme`）、樣式**全部出自** `apps/web/src/design/tokens.css`，不許硬編碼色值。
- 服務：Node ≥ 22 + Fastify 5；存儲 `better-sqlite3 + sqlite-vec + FTS5`。
- 質量門檻與里程碑見設計文檔 §9 與 §13。
