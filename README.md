# 演義（yanyi）

《三國演義》知識庫 —— 帶出處的問答 + 原文閱讀 + 人物典故索引。

**當前狀態：設計與原型階段。** 這個倉庫裡目前只有交互原型和兩份設計文檔，還沒有可運行產品代碼；下一步按設計文檔的 M1–M6 落地。

## 現在有什麼

| 路徑 | 內容 |
| --- | --- |
| `demo/` | 純靜態交互原型（零依賴、無構建）：書架首頁、原文閱讀（繁/簡切換、白話、夾註、選字問句）、人物檔案與關係圖、典故名句、帶出處問答（含拒答路徑）。數據為 5 回節選的**模擬數據**。 |
| `docs/superpowers/specs/2026-11-25-yanyi-design.md` | 產品與技術設計：技術選型、SQLite schema、數據流水線、檢索與生成、API 契約、30 題評估集、里程碑 M1–M6（32 個任務）。 |
| `docs/superpowers/specs/2026-11-25-yanyi-design-system.md` | 設計系統：配色/字階/間距 token、45 個組件規格、五頁佈局、繁簡規範、視覺驗收（`pnpm lint:design` 六項自動檢查）。 |
| `demo/screenshots/` | 原型截圖（視覺基準，供實現時對照）。 |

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

## 開發約定

- 界面：Vue 3 + Vite + TypeScript（Composition API + `<script setup>`）、Tailwind CSS v4（CSS-first `@theme`）、樣式**全部出自** `apps/web/src/design/tokens.css`，不許硬編碼色值。
- 服務：Node ≥ 22 + Fastify 5；存儲 `better-sqlite3 + sqlite-vec + FTS5`。
- 質量門檻與里程碑見設計文檔 §9 與 §13。
