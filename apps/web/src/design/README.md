# 設計系統落地說明（apps/web/src/design）

設計系統文檔：[docs/superpowers/specs/2026-11-25-yanyi-design-system.md](../../../docs/superpowers/specs/2026-11-25-yanyi-design-system.md)。
這一頁講「程式碼裡實際怎麼落地、哪些地方跟設計文檔不同、怎麼驗證」。

## 1. 樣式的唯一入口

```
apps/web/src/design/
├── index.css      ← 唯一被 import 的檔案：@import 'tailwindcss' + 下面三個
├── tokens.css     ← 顏色 / 字階 / 間距 / 圓角 / 陰影 / 時長（@theme，Tailwind v4）
├── base.css       ← reset、紙底與紙紋、focus-visible、滾動條、reduced-motion
└── components.css ← 允許存在的複合類：.paper-card / .seal / .quote-block / .flash / .measure-* …
```

- **組件裡不准出現 `#rrggbb`、`rgb()`、`rgba()`**，顏色一律用 token（`bg-paper-100`、`text-seal-600`）。
- **不准出現任意值檔位**（`rounded-[7px]`、`text-[15.5px]`、`shadow-[…]`）。需要新檔位就先在 `components.css` 定義一個有名稱的類。
  目前允許清單只有兩項版面常數：`max-w-[1180px]`（§5 容器寬）與 `lg:grid-cols-[minmax(420px,1fr)_360px]`（問答頁兩欄）。
- 字體目前走系統回退鏈；自託管的 woff2 子集留到 M6（設計系統 §4）。

## 2. 繁簡轉換：兩套機制，界線分明

| 文字來源                                                                | 機制                                                              | 為什麼                                                                         |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| API／模型的動態文字（回答、原文、出處標籤、錯誤訊息）                   | `<ScriptText :text="…" />` → `useScript().display()` 反應式轉換   | 走 Vue 的 computed，切換時自動重繪；每個節點都用原始繁體重新計算，不會累積誤差 |
| 寫在模板裡的靜態文案（導覽、標題、按鈕、提示、placeholder、aria-label） | `installDomScriptConversion()`：DOM 就地轉換 + `MutationObserver` | 靜態文案不可能每一句都包一層元件；用 DOM 層轉換一次覆蓋全站                    |

兩者靠 `data-script-text` 屬性分工：`ScriptText` 的根 `<span>` 帶這個屬性，全域轉換器會跳過它底下的子樹（反之亦然，用 `data-no-script` 可整塊排除）。

**為什麼全域轉換器要存「原文」**：opencc 的簡→繁是有損的（`頭髮 → 头发 → 頭發`），所以每個文字節點／屬性的繁體原文存在 `WeakMap`，切回繁體時還原的是當初那份原文，而不是反向轉換的結果。

驗收方式見 [docs/m2-verification.md](../../../docs/m2-verification.md)：簡體模式下逐文字節點比對繁體字集，必須 0 個漏轉。

## 3. 深色模式

- 由 `<html data-theme="dark">` 驅動，token 在 `tokens.css` 的 `[data-theme='dark']` 塊同名覆蓋，組件類名不動。
- 目前**沒有**深色切換 UI（設計系統 §3.5 只要求 token 就位、預設淺色）；`index.html` 的內聯腳本已會讀 `sg.theme` 並套上屬性，等 M6 決定要不要放開關。
- 跟設計文檔不同的地方（都為了過 AA 對比，實測數字見 [docs/a11y-contrast.md](../../../docs/a11y-contrast.md)）：
  1. 深色 `seal-600/500/700` 提亮（`#c9564a` 當連結只有 3.82:1、當按鈕底只有 3.59:1 → 改 `#dc7367` / `#e88478` / `#e79c92`）。
  2. 深色語義色（jade / amber / danger / indigo）提亮：原本沿用淺色值，在深紙底上只有 2.07–2.67:1。
  3. 淺色 `amber-600` 由 `#a9761b` 加深為 `#8a5f10`（3.59:1 → 5.09:1）。目前沒有組件用到它，先改好以免日後誤用。
  4. 新增兩個有名稱的檔位：`.measure-bubble`（使用者氣泡 80%）、`.drawer-panel`（移動端抽屜 85vw），取代原本的任意值寫法。

## 4. 自動檢查

```bash
pnpm lint:design
```

- 檢查 1：組件裡沒有硬編碼顏色（`design/tokens.css`、`design/components.css` 例外）。
- 檢查 2：沒有未定義的任意值檔位（允許清單極短，寫在 `tools/lint-design.mjs`）。
- 檢查 3：對 `tokens.css` 的「文字色 / 底色」組合算 WCAG 比值，表格寫進 `docs/a11y-contrast.md`；正文 ≥4.5:1，大字／裝飾 ≥3:1，純裝飾（gold 規則線）不計入。
- 檢查 4–6（繁簡完整度、觸控目標 ≥44px、四斷點截圖）需要真實瀏覽器，用 ego-browser 腳本在 M6 走查；繁簡完整度已在 M2 對問答頁做過一次（0 漏轉）。
