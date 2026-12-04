# 演義（yanyi）· 設計系統與視覺規範（v1）

- 日期：2026-11-25
- 產品名：**演義（yanyi）**（副標「三國演義 · 知識庫」）
- 適用範圍：`apps/web` 全部樣式與組件
- 配套文檔：[產品與技術設計](2026-11-25-yanyi-design.md)
- 基調來源：用戶在原型上確認的「古籍線裝紙感 + 現代排版」；批注確認**繁體默認、頂部繁簡切換、不做豎排**
- 本文件是**樣式的唯一依據**。執行會話不許在業務組件裡臨時發明顏色、圓角、陰影、字號；有缺口先補本文件，再寫代碼。

---

## 1. 基調與三條原則

**一句話基調**：像翻一本做得很講究的現代古籍整理本——紙、墨、朱印三色為主，克制的留白，現代的排版秩序。

三條原則（違反任一條，視覺審查不通過）：

1. **紙墨朱三色制**：底色只有紙系（暖白到米黃），文字只有墨系（深褐到淺褐），強調只用朱紅（印章/主操作/出處），金色只做線與裝飾。**不引入藍、紫、綠等冷色作為品牌色**（語義色除外，見 §3.4）。
2. **樣式全部出自 token**：顏色、字號、行高、間距、圓角、陰影、時長一律取 token。組件文件裡出現 `#` 開頭的色值即為不合格。
3. **古為骨、今為肉**：古籍元素（雙線框、印章、天頭地腳、界行、魚尾）只做「骨架級」裝飾，密度低、對比剋制；正文排版按現代標準（行長 35–40 全角字、行高 1.9、字號 ≥18px），不為了「像古書」犧牲可讀性。

---

## 2. Token 架構

- **唯一來源**：`apps/web/src/design/tokens.css`，用 Tailwind v4 的 `@theme` 聲明，Tailwind 會自動生成對應工具類（`bg-paper-300`、`text-ink-900`、`rounded-sm`…）。
- 深色模式：`<html data-theme="dark">` 時覆蓋同名變量（同一份組件代碼，不改類名）。
- 業務組件只寫工具類 + 少數 `@layer components` 的語義類（如 `.paper-card`、`.seal`），**不寫裸 CSS 值**。
- 頁面層級（紙底、紙紋、app shell 佈局）寫在 `apps/web/src/design/base.css`。

```
apps/web/src/design/
├─ tokens.css        # 本文件 §3–§6 的全部 token（@theme）
├─ base.css          # reset、紙底與紙紋、字體載入、焦點樣式、滾動條
├─ components.css    # @layer components：.paper-card / .seal / .passage / .source-chip ...
└─ README.md         # 落地說明 + 與本文件的對應關係
```

---

## 3. 顏色

### 3.1 紙（背景系）

> **2026-12-01 調整（方向：E-Ink / Paper）**：底色由「宣紙米黃 `#efe3cc`」改成「接近紙白的暖灰白」。
> 原因：米黃底與白卡片明度太接近，卡片與底色幾乎同值，整頁看起來是一塊平色；使用者反映「說不上來哪不對」，逐頁取證後確認問題在**缺層次**而不是不好看。
> 新做法：**頁面底色用 `paper-400`**（比 header 深一檔）、**header／吸頂工具列用 `paper-300`**、**卡片用 `paper-50`**，靠「淺－深－白」三層 + 高對比墨色拉出層次；卡片回到 **1px 細線**（不用投影、不用漸層）。依據＝設計庫 `ui-ux-pro-max` 的 `E-Ink / Paper` 條目（高對比、無漸層、最少 UI 裝飾、閱讀優先）。

| Token | 值 | 用途 |
| --- | --- | --- |
| `paper-50` | `#fdfbf7` | 卡片、輸入框、彈層（最亮） |
| `paper-100` | `#f7f3e9` | 卡片內嵌區、表格斑馬 |
| `paper-200` | `#f1ece1` | 選中態、hover 底色 |
| `paper-300` | `#f3eee3` | 站點 header、吸頂工具列 |
| `paper-400` | `#e9e3d5` | **頁面底色** |

### 3.2 墨（文字系）

| Token | 值 | 用途 | 對比度（在 paper-300 上） |
| --- | --- | --- | --- |
| `ink-900` | `#1a1a1a` | 正文、標題 | 15.0:1 ✅ AAA |
| `ink-700` | `#3c362c` | 次標題、表格表頭 | 10.3:1 ✅ AAA |
| `ink-500` | `#6b6355` | **輔助文字的下限**（說明、元信息、時間戳） | 5.1:1 ✅ AA |
| `ink-400` | `#8b8375` | 僅允許用於 ≥18px 文字或純裝飾（**不得**承載必要信息） | 3.2:1 ❌ 正文不可用 |

> 這條是硬規則：`ink-400` 用在小字上會過不了 AA，視覺審查會抓。要更淡的觀感就減小字號權重、增加留白，而不是把字調更淺。
> 2026-12-01：墨色由 `#2b2317`（帶暖褐）壓到近黑 `#1a1a1a`，把對比從 12.2:1 提到 15.0:1，符合 E-Ink 方向的「高對比閱讀」。

### 3.3 線與朱

| Token | 值 | 用途 |
| --- | --- | --- |
| `line-200` | `#e7e1d3` | 極淡分隔線 |
| `line-300` | `#d9d2c2` | 卡片內框線 |
| `line-500` | `#bfb49c` | 卡片外框線、界行、裝飾線 |
| `line-soft` | `rgba(140,110,60,.35)` | 虛線分隔（點線） |
| `seal-700` | `#7a241b` | 朱紅按下態 |
| `seal-600` | `#8d2b20` | **主色**：主按鈕、印章、出處 chip、強調 |
| `seal-500` | `#a1362a` | hover |
| `seal-200` | `#f3ddd6` | 朱紅淡底（選中、標籤底） |
| `seal-100` | `#fbf1ef` | 朱紅極淡底（hover 底） |
| `gold-500` | `#c9a35c` | 引文左側豎線、裝飾金線、頁腳分隔 |
| `gold-300` | `#e0c48f` | 淡金底（引文塊背景） |

> 金律：**金色不能當文字底色配白字**（`#c9a35c` 上白字僅 2.4:1）。金色只做線、邊框、背景裝飾。

### 3.4 語義色（僅用於狀態，不得用作裝飾）

| 用途 | Token | 值 | 備註 |
| --- | --- | --- | --- |
| 成功 | `jade-600` | `#3f6b52` | 松綠，配 `paper-50` 底 |
| 警告 | `amber-600` | `#a9761b` | 土黃 |
| 危險 / 錯誤 | `danger-600` | `#a12d22` | 與 `seal-600` 區分開（錯誤提示用） |
| 信息 | `indigo-600` | `#33556e` | 靛青，極少用（如「未校對」以外的系統提示） |

語義色必須**同時**有圖標或文案（不能只靠顏色傳達狀態）。

### 3.5 深色模式（`[data-theme="dark"]`）

| Token | 深色值 | 說明 |
| --- | --- | --- |
| `paper-50` | `#2a241d` | 彈層 |
| `paper-100` | `#241f19` | 卡片 |
| `paper-200` | `#2f2820` | hover 底 |
| `paper-300` | `#1c1916` | 頁面底 |
| `paper-400` | `#151310` | 更深區 |
| `ink-900` | `#ece5d8` | 正文 |
| `ink-700` | `#d3c8b4` | 次標題 |
| `ink-500` | `#a89880` | 輔助（在 `#1c1916` 上 ≈ 7:1 ✅） |
| `ink-400` | `#8b7f6b` | 僅裝飾 |
| `line-300` | `#3d3428` | 內框 |
| `line-500` | `#5a4a33` | 外框 |
| `seal-600` | `#c9564a` | 深色下朱紅需提亮才能保證對比 |
| `seal-200` | `#3a211c` | 朱紅淡底 |
| `gold-500` | `#d9b478` | 金線 |

深色模式不是「反轉」，是重新配的暖墨色系；深色下所有文字對比度仍需 ≥4.5:1（大字 ≥3:1）。

---

## 4. 字體與字階

### 4.1 字族

| Token | 字族 | 用途 |
| --- | --- | --- |
| `font-serif` | `"Noto Serif TC", "Songti SC", "SimSun", serif` | 原文正文、頁面標題、回目、引文 |
| `font-sans` | `"Noto Sans TC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif` | 界面文字、按鈕、表單、說明、聊天 |
| `font-kai` | `"LXGW WenKai TC", "KaiTi", "STKaiti", serif` | 印章、書名、品牌字、頁腳落款（少量、大號） |
| `font-mono` | `"JetBrains Mono", ui-monospace, monospace` | 分數、耗時、除錯信息 |

**字體載入**：
- **自託管**（國內訪問不能依賴 Google Fonts）：`apps/web/public/fonts/` 放 woff2 子集，`font-display: swap`。
- Noto Serif TC / Noto Sans TC 各只留 `400 / 500 / 700` 三檔，並按 `unicode-range` 分片（常用字 + 擴展字分檔），只 preload 正文那一檔（≤150KB）。
- LXGW WenKai TC 只做子集（品牌字 + 書名常用字，≤1MB），用於 `font-kai`；缺失時回退系統楷體，**不影響佈局高度**。
- 全部字體必須有 Latin 回退鏈，數字與拼音落入 `font-sans` 或 `font-mono`。

### 4.2 字階（Tailwind `text-*`）

| Token | 大小 / 行高 | 用途 |
| --- | --- | --- |
| `text-xs` | 13 / 1.6 | 角標、印章小字（不承載必要信息） |
| `text-sm` | 14 / 1.7 | 元信息、chip、表格輔助 |
| `text-base` | 16 / 1.75 | 界面正文（按鈕、表單、卡片說明）＝全站基準 |
| `text-md` | 18 / 1.9 | **原文段落正文**、聊天回答 |
| `text-lg` | 20 / 1.75 | 卡片標題（h3）、段落小標 |
| `text-xl` | 24 / 1.6 | 區塊標題（h2） |
| `text-2xl` | 30 / 1.4 | 頁面標題（h1） |
| `text-3xl` | 38 / 1.3 | 書架頁品牌區/首頁大字 |
| `text-4xl` | 46 / 1.2 | 僅首頁 hero（其他頁面不用） |

> 2026-11-30 依使用者要求整體上調：界面基準由 15px 改 16px（`xs` 12→13、`sm` 13→14、`md` 17→18）；`lg` 以上維持不動。

**行長**：原文與回答區控制在 **35–40 個全角字**（約 `max-w-[38em]`）；界面文字更寬（`max-w-[46em]`）。
**字距**：正文 `tracking-normal`；標題（`font-kai`）`tracking-[0.08em]`；印章 `tracking-[0.15em]`。
**數字**：分數、頁碼、時間用 `tabular-nums`。

---

## 5. 間距、圓角、邊框、陰影、動效、層級

| 類 | Token | 值 | 規則 |
| --- | --- | --- | --- |
| 間距 | `--spacing`（Tailwind 4 基準） | 4px | 只用 4 的倍數：`p-2/3/4/6/8`…；卡片內距 `p-5`（20px）或 `p-6`（24px） |
| 圓角 | `rounded-xs` | 2px | 仿古卡片的默認（近乎直角，保留紙感） |
| | `rounded-sm` | 4px | 按鈕、輸入框、chip |
| | `rounded-md` | 8px | 彈層、對話氣泡 |
| | `rounded-full` | 999px | 膠囊（只在膠囊標籤/filter chip 用） |
| 邊框 | `border` / `border-2` | 1px / 2px | 外框用 `line-500`，內框用 `line-300`；仿古卡片用雙框（§8.1） |
| 陰影 | `shadow-e1` | `0 1px 2px rgba(59,45,25,.08)` | 微浮起（hover 卡片） |
| | `shadow-e2` | `0 3px 10px rgba(59,45,25,.10)` | 卡片、下拉 |
| | `shadow-e3` | `0 10px 24px rgba(59,45,25,.14)` | 彈窗、抽屜 |
| 動效 | `--dur-fast` | 150ms | hover/按下 |
| | `--dur-base` | 220ms | 展開、淡入、狀態切換 |
| | `--dur-slow` | 300ms | 頁面級過渡（上限，不超過 400ms） |
| | `ease-out` | `cubic-bezier(.2,.8,.2,1)` | 進入 |
| | `ease-in` | `cubic-bezier(.4,0,1,1)` | 退出（比進入短，約 70%） |
| 層級 | `z-0/10/20/40/100/1000` | — | 內容 / sticky 頭 / 浮動按鈕 / 下拉 / 彈窗遮罩 / toast |
| 斷點 | `sm 375` `md 768` `lg 1024` `xl 1440` | — | 移動優先；容器 `max-w-[1180px]` + 左右 `px-5/8` |
| 模糊 | `backdrop-blur-sm` | 4px | 僅用於彈層遮罩，不做裝飾 |

---

## 6. `tokens.css` 骨架（Tailwind v4）

```css
@import "tailwindcss";

@theme {
  /* 紙 */
  --color-paper-50:  #fdfbf7;
  --color-paper-100: #f7f3e9;
  --color-paper-200: #f1ece1;
  --color-paper-300: #f3eee3;
  --color-paper-400: #e9e3d5;

  /* 墨 */
  --color-ink-900: #1a1a1a;
  --color-ink-700: #3c362c;
  --color-ink-500: #6b6355;
  --color-ink-400: #8b8375;

  /* 線與朱 */
  --color-line-200: #e7e1d3;
  --color-line-300: #d9d2c2;
  --color-line-500: #bfb49c;
  --color-seal-700: #7a241b;
  --color-seal-600: #8d2b20;
  --color-seal-500: #a1362a;
  --color-seal-200: #f3ddd6;
  --color-seal-100: #fbf1ef;
  --color-gold-500: #c9a35c;
  --color-gold-300: #e0c48f;

  /* 語義 */
  --color-jade-600:   #3f6b52;
  --color-amber-600:  #a9761b;
  --color-danger-600: #a12d22;
  --color-indigo-600: #33556e;

  /* 字族 */
  --font-serif: "Noto Serif TC", "Songti SC", "SimSun", serif;
  --font-sans:  "Noto Sans TC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --font-kai:   "LXGW WenKai TC", "KaiTi", "STKaiti", serif;

  /* 字階（2026-11-30 整體上調，界面基準 16px） */
  --text-xs: 0.8125rem; --text-xs--line-height: 1.6;
  --text-sm: 0.875rem;  --text-sm--line-height: 1.7;
  --text-base: 1rem;    --text-base--line-height: 1.75;
  --text-md: 1.125rem;  --text-md--line-height: 1.9;
  --text-lg: 1.25rem;   --text-lg--line-height: 1.75;
  --text-xl: 1.5rem;    --text-xl--line-height: 1.6;
  --text-2xl: 1.875rem; --text-2xl--line-height: 1.4;
  --text-3xl: 2.375rem; --text-3xl--line-height: 1.3;
  --text-4xl: 2.875rem; --text-4xl--line-height: 1.2;

  /* 圓角 */
  --radius-xs: 2px;
  --radius-sm: 4px;
  --radius-md: 8px;

  /* 陰影 */
  --shadow-e1: 0 1px 2px rgba(59,45,25,.08);
  --shadow-e2: 0 3px 10px rgba(59,45,25,.10);
  --shadow-e3: 0 10px 24px rgba(59,45,25,.14);

  /* 動效 */
  --ease-out-paper: cubic-bezier(.2,.8,.2,1);
  --ease-in-paper:  cubic-bezier(.4,0,1,1);
}

/* 深色模式覆蓋（同名變量） */
[data-theme="dark"] {
  --color-paper-50: #2a241d;  --color-paper-100: #241f19;
  --color-paper-200: #2f2820; --color-paper-300: #1c1916;
  --color-paper-400: #151310;
  --color-ink-900: #ece5d8;   --color-ink-700: #d3c8b4;
  --color-ink-500: #a89880;   --color-ink-400: #8b7f6b;
  --color-line-200: #2b251d;  --color-line-300: #3d3428;
  --color-line-500: #5a4a33;
  --color-seal-600: #c9564a;  --color-seal-500: #d96b5e;
  --color-seal-200: #3a211c;  --color-seal-100: #2b1a17;
  --color-gold-500: #d9b478;  --color-gold-300: #6a5636;
}
```

`base.css` 需要包含：

```css
html { color-scheme: light; }
[data-theme="dark"] { color-scheme: dark; }

body {
  background-color: var(--color-paper-300);
  color: var(--color-ink-900);
  font-family: var(--font-sans);
  font-size: var(--text-base);
  line-height: var(--text-base--line-height);
  /* 紙紋：兩層極淡漸層，深色模式自動減弱 */
  background-image:
    radial-gradient(1200px 600px at 15% -10%, rgba(255,255,255,.55), transparent 60%),
    repeating-linear-gradient(0deg, rgba(140,110,60,.045) 0 1px, transparent 1px 4px),
    repeating-linear-gradient(90deg, rgba(140,110,60,.03) 0 1px, transparent 1px 6px);
}

/* 可見焦點：一律朱紅雙層環，不用瀏覽器默認 */
:focus-visible {
  outline: 2px solid var(--color-seal-600);
  outline-offset: 2px;
  border-radius: var(--radius-xs);
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .001ms !important; transition-duration: .001ms !important; }
}
```

---

## 7. 組件清單與規格

命名：`apps/web/src/components/<Name>/<Name>.vue` + `index.ts`；props 用 TS interface；每個組件必須在 `design/README.md` 登記。

### 7.1 佈局與外殼
| 組件 | 規格 |
| --- | --- |
| `AppShell` | 全站骨架：`SiteHeader` + `NoticeBar` + `<main>` + `SiteFooter`。`main` 有 `id="main"`（skip link 目標），容器 `max-w-[1180px] mx-auto px-5 md:px-8 py-6`。 |
| `SiteHeader` | sticky（`z-10`）、`bg-paper-300/95 + backdrop-blur-sm`、底線 `border-b border-line-300`。左：`Wordmark`；中/右：`SiteNav`；最右：`ScriptToggle`。移動端（<768）收成一行：品牌 + 漢堡抽屜 + 繁簡切換。 |
| `SiteNav` | 5 項（書架/原文/人物/典故/問答）。當前項：`text-seal-600` + 底部 2px 朱紅線（`after` 偽元素），不用背景塊。鍵盤可 Tab，`aria-current="page"`。 |
| `NoticeBar` | 一行收錄範圍說明（來自 `/api/meta`），`text-sm text-ink-500`，左側 3px `gold-500` 豎線。可關閉（存 localStorage）。 |
| `SiteFooter` | 三欄：資料來源與版權說明、校對狀態統計、聯絡/回報。`text-sm text-ink-500`，頂部 `border-t border-line-300` + `GoldRule`。 |
| `Container` / `Stack` / `Grid` | 佈局工具組件：`Container(max?)`、`Stack(gap, align)`、`Grid(cols: {sm,md,lg}, gap)`。禁止在頁面裡隨意寫 `grid-cols-*` 而不通過 `Grid`。 |

### 7.2 紙面與品牌
| 組件 | 規格 |
| --- | --- |
| `PaperCard` | 仿古卡片。**`framed`（預設）**：`bg-paper-50` + `box-shadow: inset 0 0 0 3px var(--color-paper-100), inset 0 0 0 4px var(--color-line-500)`（雙框）+ `shadow-e2`；內距 `p-5 md:p-6`。**`plain`**：單框 `border border-line-300`。**`inset`**：`bg-paper-100` 無框（卡片內分區）。圓角 `rounded-xs`。 |
| `SectionHeader` | `h2`（`text-xl font-serif`）+ 右側 `meta` 槽 + 底部 `GoldRule`。 |
| `GoldRule` | 金色細分隔：`h-px bg-gradient-to-r from-gold-500/70 to-transparent`。 |
| `Seal` | 朱紅印章：`bg-seal-600 text-paper-50 font-kai`，尺寸 `sm 20px / md 28px / lg 44px`，`rounded-xs`，內部字數 ≤2；`lg` 用於品牌與頁面落款。純裝飾時 `aria-hidden="true"`。 |
| `Wordmark` | `Seal` + 站名（`font-kai text-lg tracking-[0.08em]`）+ 一行小字副標（`text-xs text-ink-500`）。 |
| `ReviewBadge` | **校對狀態**：`reviewed=0` 顯示「AI 整理 · 未人工校對」。樣式：`bg-seal-100 text-seal-700 border border-seal-200 rounded-sm text-xs px-2 py-0.5`，帶 `AlertCircle` 圖標（Lucide 14px）。`reviewed=1` 不顯示或顯示極淡「已校對」。**不得只靠顏色**。 |
| `EmptyState` | 圖標（Lucide 28px，`ink-400`）+ 一句說明（`text-base text-ink-500`）+ 可選行動按鈕。 |
| `Skeleton` | 紙色微光：`bg-paper-200 animate-pulse rounded-xs`，用於卡片/段落佔位。高度必須與真實內容一致（避免 CLS）。 |
| `Toast` | 右下角，`PaperCard` 樣式 + 左側語義色 3px 豎線，3–5 秒自動消失，`aria-live="polite"`。 |
| `ErrorBanner` | 區塊級錯誤：`bg-seal-100 border border-danger-600/40`，含原因 + 重試按鈕（`error-recovery` 原則）。 |

### 7.3 控制項
| 組件 | 規格 |
| --- | --- |
| `Button` | 變體：`primary`（`bg-seal-600 text-paper-50`，hover `seal-500`，active `seal-700`）、`secondary`（`bg-paper-50 border border-line-500 text-ink-900`）、`ghost`（無底，hover `bg-paper-200`）、`danger`（`bg-danger-600`）。尺寸：`sm 32px / md 40px / lg 48px`。**觸控目標最小 44×44px**（移動端 `md` 起，`sm` 僅桌面用）。狀態：hover / focus-visible（朱紅環）/ active（`scale-[0.99]`）/ disabled（`opacity-50 cursor-not-allowed`）/ loading（左側 14px 旋轉環 + 禁用）。圖標用 Lucide，尺寸與字號匹配。禁用 emoji。 |
| `IconButton` | 正方形，必須有 `aria-label`，僅圖標時 `title` 同步。 |
| `SegmentedControl` | 用於 **繁/簡** 與 **白話/夾注** 開關：容器 `bg-paper-200 rounded-sm p-0.5`，選中項 `bg-paper-50 shadow-e1 text-seal-600`；切換用 `--dur-fast`；鍵盤方向鍵可切（`role="radiogroup"`）。 |
| `Toggle` | 布林開關（如「顯示白話」），樣式：`bg-paper-200` → 開 `bg-seal-600`，帶 12px 圓點；必須有可見 label。 |
| `TextField` | 高 44px（移動端）/ 40px（桌面），`bg-paper-50 border border-line-500 rounded-sm`，focus 時 `border-seal-600` + 外環；**必須有可見 label 或 `aria-label`**；錯誤訊息顯示在欄位下方（`text-sm text-danger-600` + 圖標）。 |
| `SearchField` | `TextField` + 左側 `Search` 圖標 + 清空按鈕；輸入 300ms 防抖；載入中顯示 14px 環。 |
| `Chip` | 變體：`action`（可點，如預設問題：`bg-paper-50 border border-line-300 hover:border-seal-600 hover:text-seal-600 rounded-full px-3 py-1 text-sm`）、`static`（標籤）、`source`（出處：見 `SourceChip`）。可選中態 `bg-seal-100 border-seal-200 text-seal-700`。 |
| `Tooltip` | 用 Reka UI，`bg-paper-50 border border-line-500 shadow-e2 text-sm p-2 rounded-sm max-w-[16em]`；**桌面 hover 顯示、移動端與鍵盤必須可點/可聚焦觸發**（`focus` 也顯示）。 |
| `Popover` / `Dialog` | Reka UI 底座 + 紙面樣式；遮罩 `bg-ink-900/25 backdrop-blur-sm`；`Dialog` 進入用 `ease-out` 220ms（scale .98→1 + fade），退出 150ms；必須能 Esc 關閉、焦點鎖定、關閉後焦點回到觸發元素。 |
| `ScriptToggle` | 繁/簡切換（`SegmentedControl` 特例）：標籤為「繁」「簡」，`aria-label="繁體/簡體切換"`，切換後全站（含動態內容）立即生效並記入 localStorage。 |

### 7.4 原文閱讀
| 組件 | 規格 |
| --- | --- |
| `ChapterCatalog` | 左欄（桌面 240px，移動端抽屜）。標題「目錄 / 共 120 回」+ `ChapterCatalogItem` 列表；當前回 `bg-paper-200` + 左側 3px `seal-600` 豎線。 |
| `ChapterCatalogItem` | 兩行：`第 N 回`（`font-kai text-sm text-seal-600`）+ 回目（`font-serif text-base`，可兩行折行）。觸控高度 ≥44px。 |
| `ReaderPane` | 右欄。頂部 `ReaderToolbar`，內文 `font-serif text-md`，行長 `max-w-[38em]`，段間距 `space-y-4`；**不做豎排**。 |
| `ReaderToolbar` | 左：「白話」「夾註」兩個 `Toggle`；中：當前回目（未黏頂時透明，黏頂後 150ms 淡入；<`lg` 只顯示「第 N 回」）；右：上一回/下一回（`Button ghost sm`，含 `ChevronLeft/Right`）。sticky 在 ReaderPane 頂部（`z-10`，`top: var(--site-header-h)`），**黃底常駐**（`bg-paper-300/95` + `backdrop-blur-sm`，與站點 header 同色）。**2026-11-30 依使用者要求改造**：未黏頂時維持 `-mx-1 px-1`（與正文同欄、兩側各留白 —— 使用者指定這個樣張）；黏頂後改 `-mx-5 md:-mx-6`（配 `px-5 md:px-6`）**出血到卡片左右邊緣**，免得正文從兩側白邊底下穿過（兩種狀態的內容水平位置相同、切換時不跳動）；黏頂後由 JS 在 sentinel 越過 `--site-header-h` 時加 `.toolbar-stuck`（只加一層 `shadow-e1`，底色仍是黃），底色/邊框/陰影走 `transition 150ms`。 |
| `PassageBlock` | 原文段落：`<p>`；段首 `PassageNo`（`font-kai text-sm text-ink-400`，如「一」，`aria-hidden`，供視覺分段）；hover `bg-paper-200/60`；`flash` 態：`@keyframes` 由 `rgba(201,163,92,.55)` 淡出 1.2s（僅用 `background-color` 動畫，尊重 reduced-motion）；`scroll-margin-top: 96px`（避免被 sticky 頭遮住）。 |
| `PassageNo` | 中文序號（一、二、三…），`tabular-nums` 不需要（中文）。 |
| `NoteMark` | 夾注標記：`note-mark mx-0.5 inline-block text-xs text-seal-600 border border-seal-600/35 rounded-xs px-1 cursor-help`；**滑入（hover，含 150ms 緩衝）或點擊/聚焦**打開 `NotePopover`（詞 + 拼音 + 釋義）；`aria-describedby` 指向彈層內容。（2026-11-30 依使用者要求加上 hover 開啟，點擊/鍵盤照舊；同日把原本的 `align-super` 改成 `.note-mark { vertical-align: 0.25em }`（em 以標記自己的 12px 字級為準＝3px）—— 實測 `align-super` 會讓標記中心比正文行中心高 3.56px，3px 量到 +0.09px，與正文垂直居中。） |
| `NoteList` | ~~段落下方彙總的夾注列表（開啟「夾註」時顯示）~~ **2026-11-30 依使用者要求移除**：開啟「夾註」時只在正文就地標記，段落下方不再彙總列表（`NoteList.vue` 已刪除）。 |
| `PlainText` | 白話區：`border-l-[3px] border-gold-500 bg-gold-300/25 px-3 py-2 text-base text-ink-700 rounded-xs`，左側有「白話」小標籤；`reviewed=0` 時右上角掛 `ReviewBadge`。 |

### 7.5 索引（人物/典故/名句/年表）
| 組件 | 規格 |
| --- | --- |
| `PersonListItem` | 列表項（可選中）：姓名（`font-kai text-lg`）+ 字（`text-sm text-ink-500`）+ 陣營 `Pill`；選中態 `border-seal-600 text-seal-700 bg-paper-50`。 |
| `PersonCard` | 檔案卡：姓名 + 字 + 陣營 + 首次出場回 + 生平（`text-md`）+ 事跡 `DeedPill` 組 + 關係列表 + 相關提問 `Chip` 組。 |
| `DeedPill` | `bg-paper-200 border border-line-300 rounded-sm px-2 py-0.5 text-sm`；可點則跳對應回。 |
| `RelationList` / `RelationRow` | 每行：對方姓名 + 關係 `Pill`（`義兄/君臣/敵手`）+ 右側「問這層關係」`Chip`。 |
| `RelationGraph` | 內聯 SVG（`viewBox` 固定、`width:100%`）：中心節點 `Seal` 風格圓（`fill seal-600`）+ 周圍節點（`fill paper-50 stroke line-500`）+ 連線 `stroke line-500/60`；文字 `font-kai`；**附文字版關係列表**（`aria-label` + 可見列表，不以圖為唯一信息源）。 |
| `AllusionCard` | 典故名（`font-kai text-lg`）+ 回次區間（`text-sm text-ink-500`）+ 引文塊（`border-l-[3px] border-gold-500 bg-gold-300/25 font-serif`）+ 釋義（`text-base text-ink-700`）+ 動作（看原文 / 問一問）。 |
| `QuoteCard` | 「引文」（`font-serif text-lg`）+ 出處 + 釋義；書架「今日一句」用它的大號變體。 |
| `TimelineList` / `TimelineItem` | 每行：年份（`font-kai text-seal-600 w-12`）+ 事件；左側 1px `line-300` 貫穿，節點 6px `seal-600` 圓點。 |
| `MetaStrip` | 收錄範圍與校對統計（`120 回 · 30 人 · 30 則 · 已校對 62%`），`text-sm text-ink-500`，數字 `tabular-nums`。 |

### 7.6 問答
| 組件 | 規格 |
| --- | --- |
| `AskComposer` | 輸入列：`TextField`（多行時高至 96px）+ `Button primary`（送出，含 `Send` 圖標）+ 提示文字（「試問：關羽的性格是怎樣的？」）。送出中禁用並顯示載入態。Enter 送出、Shift+Enter 換行。 |
| `PresetQuestions` | 預設問題 `Chip action` 組（3–4 個）。 |
| `ChatThread` | 訊息流容器（`aria-live="polite"` 包裹助手訊息區）。空態用 `EmptyState` 列出可問範圍。 |
| `UserMessage` | 右對齊，`bg-paper-200 rounded-md px-3 py-2 max-w-[80%] text-base`。 |
| `AssistantMessage` | 左對齊，`bg-paper-50 border border-line-300 rounded-md px-4 py-3 max-w-[46em]`，正文 `text-md`；含 `SourceList` 與 `ReviewBadge`（若引用了未校對白話）；流式期間末尾顯示 6px 朱紅閃爍方塊（`prefers-reduced-motion` 下改為靜態省略號）。 |
| `Not FoundMessage` | 拒答態：`bg-paper-100 border border-line-300`，文案「資料裡沒找到」+ 收錄範圍說明 + 可問範圍 `Chip`。**不得**與普通回答同款樣式（要能一眼看出是拒答）。 |
| `SourceChip` | 出處：`bg-seal-100 border border-seal-200 text-seal-700 rounded-sm px-2 py-0.5 text-sm` + `ArrowUpRight` 圖標；點擊跳原文並高亮；`title` 顯示完整回段。 |
| `RefPanel` | 右欄「原文聯動」：顯示本次命中的片段（`RefBlock`）+ `ScoreBar`。桌面上 sticky。 |
| `RefBlock` | 單個命中片段：標題（`原文 · 第N回` / `人物檔 · 關羽`）+ 正文（`font-serif text-md`）+ 命中詞 `<mark>` 高亮（`bg-gold-300/60 text-ink-900 rounded-xs px-0.5`）+ 可選「跳到原文」。 |
| `ScoreBar` | 「為什麼這樣答」：每行 = 來源標籤 + 條形（`bg-paper-200` 底 + `bg-seal-600/70` 填充，高度 6px，`rounded-full`）+ 分數（`font-mono text-xs tabular-nums`）。須標註「模擬/融合分數」含義。 |

**跨組件硬規則**：所有可點元素必須有 hover / focus-visible / active / disabled 四態；所有非同步操作必須有 loading 與錯誤態；所有出處/引用必須可點擊回溯。

---

## 8. 古籍元素規範（骨架級裝飾）

### 8.1 雙線框卡片（`PaperCard framed`）
內外兩道線：外線 `line-500` 1px、內線（內縮 3px）`paper-100` 3px 的 inset 陰影 → 形成「裝裱框」效果。**只有卡片級容器用**，嵌套時內層改用 `plain`，避免框線疊加造成雜亂。

### 8.2 印章（`Seal`）
- 朱紅實底 + 紙色字，`font-kai`，方角（`rounded-xs`）。
- 內容：單字（品牌「三」）、兩字（「閱」「藏」）、或 2–3 字橫排（「知識庫」）。
- 使用位置：頁首品牌、頁腳落款、卡片角落裝飾、`RelationGraph` 中心節點。
- **一屏最多 3 枚**；純裝飾時 `aria-hidden`。

### 8.3 天頭地腳 / 魚尾（僅用於原文閱讀頁頭尾）
- 天頭：閱讀區頂部一行 `text-sm text-ink-500 font-kai`，內容「第 N 回　{回目}」，居中，上下各一條 `GoldRule`。
- 地腳：閱讀區底部一行：左「三國演義 · 第 N 回」、中 `Seal sm`、右「共 M 段（示例/全）」，`text-xs text-ink-500`。
- 魚尾：**v1 可選**（若做，僅在地腳中線用一個 8×8 的 `clip-path` 三角，`bg-line-500`）。不做豎排版心。

### 8.4 界行
- 僅作背景裝飾：閱讀區 `background-image: repeating-linear-gradient(90deg, rgba(140,110,60,.08) 0 1px, transparent 1px 32px)`，透明度必須 ≤0.1（不能干擾閱讀），深色模式下關閉。

### 8.5 引文塊
`border-l-[3px] border-gold-500 bg-gold-300/25 rounded-xs px-3 py-2 font-serif`；引文一律用「」（直角引號），不用 “”。

### 8.6 命中高亮與定位閃爍
- 命中詞：`<mark class="bg-gold-300/60 text-ink-900 rounded-xs px-0.5">`。
- 跳轉定位：目標段落 `flash` 動畫，僅動 `background-color`，時長 1.2s 由 `rgba(201,163,92,.55)` 淡出；`prefers-reduced-motion` 時改為 1.5s 靜態描邊。

---

## 9. 頁面佈局規格

| 頁面 | 桌面（≥1024） | 平板（768–1023） | 手機（<768） |
| --- | --- | --- | --- |
| 書架 `/` | 2 欄（繼續閱讀 / 今日一句）+ 3 欄（人物榜 / 典故卡 / 年表）+ 底部問一問卡片 | 2 欄，年表整行 | 單欄堆疊，順序：繼續閱讀 → 今日一句 → 人物榜 → 典故 → 年表 → 問一問 |
| 原文 `/text/:ch/:id` | 左目錄 240px + 右閱讀區（`max-w-[38em]`） | 目錄收成抽屜，閱讀區占滿 | 同平板；工具列吸頂 |
| 人物 `/persons/:id` | 左列表 220px + 右檔案卡（含關係圖） | 列表在上（橫向滾動 chip 化），檔案卡在下 | 同平板 |
| 典故 `/allusions` | 3 欄卡片網格 | 2 欄 | 1 欄 |
| 問答 `/ask/:q?` | 左對話（min 420px）+ 右原文聯動 | 左右變上下，聯動面板折疊為「查看出處」抽屜 | 同平板 |
| 關於 `/about` | 單欄 `max-w-[46em]` | 同左 | 同左 |

**通用**：不使用固定像素容器寬度；任何斷點都不得出現橫向滾動；sticky 元素必須給下方內容留 `scroll-margin`。

---

## 10. 繁簡切換規範

- **默認繁體**；切換控件固定出現在頁首右側（桌面與移動端都要在一屏內可見）。
- 存 `localStorage: sg.script = 't' | 's'`；首屏渲染前（`index.html` 內聯小腳本）讀取並設 `data-script`，避免閃爍。
- **轉換在渲染層**：API 一律回繁體；前端用 opencc-js 轉簡體（詞組級轉換，不用單字表）。
- **範圍必須覆蓋動態內容**：聊天訊息、出處 chip、彈層、toast、表單錯誤訊息都要轉（demo 階段踩過「動態 DOM 漏轉」的坑）。
- 專名保持通行譯法（`關羽→关羽`）；引文轉簡後仍用「」。
- **驗收**：自動化腳本對五個頁面在簡體模式下逐字比對，`unconverted` 必須為空（排除繁簡同形字）。

---

## 11. 動效規範

| 場景 | 時長 / 緩動 | 說明 |
| --- | --- | --- |
| hover、按下 | 150ms `ease-out`（按下 `scale-[0.99]`） | 要有即時反饋 |
| 展開/折疊、toggle | 220ms `ease-out` | 只動 `transform` / `opacity` / `background-color` |
| 彈層 | 進 220ms / 出 150ms | 由觸發元素方向淡入 + 微縮放 |
| 頁面切換 | 220ms 淡入（內容區） | 不做橫向滑動 |
| 流式輸出 | 逐字 append | 不做逐字打字機延遲 |
| 定位閃爍 | 1200ms 淡出 | 只動背景色 |

硬規則：不許動畫 `width/height/top/left`；一屏最多 1–2 處動效；全部尊重 `prefers-reduced-motion`。

---

## 12. 視覺驗收（執行會話必須跑）

### 12.1 自動化檢查（可寫成 `pnpm lint:design`）
1. **無硬編碼樣式**：`grep -rE '#[0-9a-fA-F]{3,8}|rgb\(|rgba\(' apps/web/src --include=*.vue` → 只允許出現在 `design/tokens.css` 與 `components.css`；組件內命中即失敗。
2. **只用定義過的檔位**：檢查是否出現 `rounded-[7px]`、`text-[15.5px]`、`shadow-[...]` 這類任意值（允許清單須寫在腳本裡並保持極短）。
3. **對比度**：腳本對 §3 中每組「文字色 / 底色」計算 WCAG 比值，正文對 ≥4.5:1、大字 ≥3:1；輸出表格存 `docs/a11y-contrast.md`。
4. **繁簡完整度**：五頁在簡體模式下 dump 全文，與繁簡同形字表比對，未轉字必須為 0。
5. **觸控目標**：對所有 `button` / `a` / `[role=button]` 檢查渲染尺寸 ≥44×44（移動端視口），列出不合格清單。
6. **四斷點截圖**：375 / 768 / 1024 / 1440，繁體/簡體 × 淺色/深色 共 16 張，人工過一遍；不得有橫向滾動（`document.scrollWidth <= innerWidth + 1`）。

### 12.2 人工走查清單
- [ ] 紙、墨、朱三色制成立：整屏沒有冷色品牌色（語義狀態除外）。
- [ ] 卡片雙框整齊、沒有框線疊三層的情況。
- [ ] 原文閱讀：行長 35–40 全角字、行高舒適、夾注標記不打斷閱讀節奏。
- [ ] 問答：拒答態與普通回答一眼可分；出處 chip 可點且跳轉準確。
- [ ] 四態齊全：hover / focus-visible（朱紅環）/ active / disabled。
- [ ] 深色模式下紙紋、印章、引文塊都還「像紙」，不是黑底灰字。
- [ ] 縮放到 200% 不破版（無障礙要求）。
- [ ] 鍵盤走完：Enter 提問 → Tab 到出處 → Enter 跳原文 → Esc 關彈層。

### 12.3 反模式（出現即不合格）
- 用 emoji 當圖標；用純黑 `#000` 或純白 `#fff` 做大面積底。
- 圓角 > 12px 的「卡片」（會失去仿古氣質）；多層重陰影。
- 把金色當文字底色配白字；把 `ink-400` 當正文。
- 在組件內寫死色值/陰影/字號；用 `style=""` 傳樣式。
- hover-only 的信息（移動端看不到）；把 `<div>` 當按鈕。
- 一屏超過 3 枚印章；每段都加裝飾線。
- 沒有 loading/錯誤/空態的異步區塊。

---

## 13. 落地順序（M2/M3 內執行）

1. `tokens.css` + `base.css` + `components.css` 骨架 → 全站紙底、字體、focus 環先對。
2. 基礎組件第一批：`Button`、`TextField`、`Chip`、`PaperCard`、`SectionHeader`、`Seal`、`GoldRule`、`SegmentedControl`、`ReviewBadge`、`Skeleton`、`EmptyState`（先做這批，後面頁面才有磚）。
3. `AppShell` + `SiteHeader` + `SiteNav` + `SiteFooter` + `ScriptToggle`（繁簡要先通，因為它是全站機制）。
4. 問答批次：`ChatThread`、`AssistantMessage`、`Not FoundMessage`、`SourceChip`、`RefPanel`、`RefBlock`、`ScoreBar`、`AskComposer`。
5. 閱讀批次：`ChapterCatalog`、`ReaderPane`、`ReaderToolbar`、`PassageBlock`、`NoteMark`、`PlainText`。
6. 索引批次：人物/典故/名句/年表組件。
7. 每批完成即跑 §12.1 的自動化檢查；M6 做完整 16 張截圖走查。
