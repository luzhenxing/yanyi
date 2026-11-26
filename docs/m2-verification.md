# M2 驗收記錄（任務 9–15：問答助手）

資料獲取日期：2026-11-25。環境：Windows + Node v24.9.0 + pnpm 10.12.3，資料庫 `data/yanyi.db`（120 回 / 2814 段 / 2869 塊 / 2869 向量，dim 1024）。
模型：chat `deepseek-v4.1-flash`（供應商回報 id `deepseek-v4-1-flash-260910`）、embedding `text-embedding-v3`。

## 1. 自動化檢查

| 項目                | 指令                                 | 結果                                                                    |
| ------------------- | ------------------------------------ | ----------------------------------------------------------------------- |
| 型別（後端 + 工具） | `pnpm typecheck`                     | 通過                                                                    |
| 型別（前端）        | `pnpm --filter @yanyi/web typecheck` | 通過                                                                    |
| 單元／整合測試      | `pnpm test`                          | 175 通過 / 0 失敗（22 個 suite）                                        |
| 前端建置            | `pnpm build`（= `vite build`）       | 成功（主 chunk 1.27 MB / gzip 552 KB，opencc-js 字典佔大宗，M6 要處理） |
| 程式碼檢查          | `pnpm lint`                          | 零 error 零 warning                                                     |
| 格式                | `pnpm format:check`                  | 全部符合                                                                |
| 設計系統            | `pnpm lint:design`                   | 檢查 1–3 通過（對比度表見 [a11y-contrast.md](a11y-contrast.md)）        |

測試分佈：core（chunk / script / embed / search / prompt / llm / answer）、storage（schema / FTS / knn / 事務 / metaCounts）、import（source 抓取清洗 / build 建庫）、server（SSE / 契約 / 錯誤處理）。

## 2. 真機驗收（不是離線模擬）

### 2.1 後端 API（背景啟動 `pnpm start`，curl 直打）

| 請求                                          | 結果                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                             | `{"ok":true,"db":"ok","embed":"vec","chat":"configured","chunks":2869,"vecEnabled":true}`                                       |
| `GET /api/meta`                               | chapters 120 / passages 2814 / chunks 2869 / schemaVersion 2 / persons 0，notice 明寫「人物檔案、典故索引、名句、年表尚未上線」 |
| `POST /api/ask`（`桃園結義的是哪三個人？`）   | answered，1.3–3.7 秒，首命 `第1回 · 第7段`                                                                                      |
| `POST /api/ask`（`曹操為什麼殺呂伯奢一家？`） | answered，8.8 秒                                                                                                                |
| `POST /api/ask`（`三顧茅廬`）                 | answered，14.6 秒（104 個 SSE 事件）                                                                                            |
| `POST /api/ask`（`空城計是怎麼回事？`）       | answered，4.4 秒（模型先說「資料裡沒找到這個詞」再引第 95 回原文）                                                              |
| `POST /api/ask`（`紅燒肉怎麼做才好吃？`）     | **not_found**，4.6 秒，未呼叫模型                                                                                               |
| 空問題 / 超長問題 / 未知路徑                  | 400 / 400 / 404，錯誤格式 `{error:{code,message}}`                                                                              |

ask_log 實際落庫欄位：`id, created_at, question, hits, mode, latency_ms, prompt_tokens, completion_tokens`（`hits` 內含命中的 chunkId@score、引用核對結果、錯誤碼）。

### 2.2 前端（ego-browser 真瀏覽器，非 jsdom）

流程：開 `http://localhost:5173/ask` → 填問題 → 點「發問」→ 等回答 → 切繁簡 → 再問庫外問題。

| 檢查                          | 結果                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------- |
| 回答流（串流逐字）            | 助手卡出現全文、8 個出處 chip、耗時 2.1–3.8 秒，與伺服器一致                                |
| 右欄「原文聯動」              | 列出命中片段、標籤（第 N 回 · 第 X 段）、「跳到原文」連結、分數條                           |
| 拒答態                        | 庫外問題顯示「資料裡沒找到」+ 收錄範圍 + 三個建議問題，且無「耗時」                         |
| 繁簡切換（繁體 → 簡體）       | 逐文字節點比對繁體字集：**簡體模式 0 個漏轉**（繁體模式 22 處＝預期）                       |
| 繁簡切換（簡體 → 繁體）       | 精確還原（唯一告警「俗云」的「云」是稽核字集的誤判）                                        |
| 版面                          | header `position: sticky; top: 0; height: 71`；無橫向滾動                                   |
| 深色模式（`data-theme=dark`） | token 生效：`--color-paper-100` → `#241f19`、`--color-seal-600` → `#dc7367`，畫面實看正常   |
| 375px 視窗                    | `scrollWidth 375 == innerWidth 375`，橫向溢出 0；漢堡抽屜鈕出現（`aria-haspopup="dialog"`） |

截圖（已入版本庫）：`docs/screenshots/m2/` 下 ask-answered-1440 / ask-simplified-1440 / ask-dark-1440 / ask-mobile-375 / ask-06-answered / ask-07-notfound / ask-08-simplified / ask-12-refpanel。

## 3. 只有真跑才會發現、已修掉的問題

| #   | 症狀                                    | 根因                                                                  | 修法                                                                                      |
| --- | --------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | 問答回 502，前端一直轉                  | 推理模型把 `max_tokens` 全花在思考、`content` 空                      | 預設 `reasoning_effort: 'none'`（實測 5 種參數後唯一有效且通用的一個）；`max_tokens` 1000 |
| 2   | 好答案被標成「資料裡沒找到」            | 模型在回答中段順口寫到「資料裡沒找到」，舊啟發式直接判拒答            | `looksLikeDecline()` 四條件同時成立才算拒答（無回號、無引文、≤200 字、出現在前 40 字內）  |
| 3   | 頁面一直顯示「正在檢索原文並生成回答…」 | `useChat` 改到 push 前的原始物件，繞過 Vue 的 set 攔截器 → 不觸發重繪 | 全部更新改走 `patch(id, changes)`（以響應式代理為對象）                                   |
| 4   | 簡體模式殘留繁體字                      | 靜態模板文案沒經過 `ScriptText`                                       | 新增 `installDomScriptConversion()`，DOM 層就地轉換 + MutationObserver                    |
| 5   | 供應商 `usage: null` 讓解析崩潰         | 中間 SSE 塊帶 `usage: null`，真用量在最後一個 `choices: []` 的塊      | `toUsage()` 容錯解析                                                                      |
| 6   | package script 啟動時開錯資料庫         | 預設 DB 路徑依賴 cwd，cwd 是 `packages/server`                        | 以 `import.meta.url` 推算倉庫根目錄                                                       |
| 7   | 對比度檢查整批失真                      | 解析 tokens.css 時把深色塊的 hex 也併進淺色盤                         | 改成按塊（`@theme` / `[data-theme='dark']`）取值                                          |

## 4. 刻意偏離設計文檔的地方（全部有理由）

1. **`min_score` 初值**：設計寫 0.02，改為 `1/67 ≈ 0.014925`。0.02 高於單路 RRF 上限，實測會讓「三顧茅廬」「草船借箭」「赤壁之戰」「曹操」全部 0 命中 → 一律拒答。詳見 [data-notes.md](data-notes.md) §5.1／§5.2。
2. **向量層的事務粒度**：設計要求整批建庫放在一個事務，改為內容層單事務 + 向量層每 200 塊一個事務（網路呼叫不進長事務，失敗可續算）。
3. **拒答文案的收錄範圍**：設計寫「30 位人物、30 則典故」，M2 時人物／典故表是空的，改為依實際計數動態生成（目前只提 120 回原文），避免對使用者說假話。
4. **引文判定門檻**：設計要求「引文必須能在命中塊找到（相似度 > 0.9）」；實作用 trigram 覆蓋率而非 Jaccard（塊 200+ 字、引文 10 字時 Jaccard 上限僅 0.05），並跳過問句（模型會把建議追問也寫成「」）。
5. **繁簡與深色 token**：見 [../apps/web/src/design/README.md](../apps/web/src/design/README.md) §3（深色 seal／語義色提亮、淺色 amber 加深、兩個新檔位）。

## 5. 尚未驗證 / 已知限制（不假裝完成）

- **sqlite-vec 缺失時的 FTS-only 降級路徑沒有實跑過**（本機扩展一直可用）；程式碼路徑有單測覆蓋，但沒有在真的缺扩展的環境跑一次。
- **深色模式沒有做人工視覺走查**，只有 token 層的對比度計算通過。
- **四斷點（375/768/1024/1440）截圖走查、觸控目標 44px 稽核** 屬 M6，尚未做。
- **檢索質量仍是 M2 的短板**：`桃園結義` 首位是第 28 回、`空城計` 首位是第 61 回（正確答案第 95 回排第 8）。向量距離無法區分庫內／庫外，M5 要用標定集處理。
- **供應商偶發延遲**：一次 `三顧茅廬` 在 60 秒逾時（設計上回 504），不是程式缺陷，但真實使用者會遇到。
- 人物／典故／名句／年表四張表仍是空的（M4 任務），因此 `/api/persons` 等端點目前回空列表。
- 程式尚未 commit（依使用者約定，全部改動留在工作樹）。
