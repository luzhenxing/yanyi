/**
 * 設計系統 §12.1 的自動化檢查（1–3）。
 *
 *   1. 無硬編碼樣式：組件裡不准出現 #rrggbb / rgb() / rgba()，顏色只能來自 tokens.css
 *   2. 只用定義過的檔位：不准出現 `rounded-[7px]`、`text-[15.5px]`、`shadow-[...]` 這類任意值
 *   3. 對比度：對 tokens.css 裡「文字色 / 底色」的組合算 WCAG 比值，輸出 docs/a11y-contrast.md
 *
 * 檢查 4（繁簡完整度）、5（觸控目標）、6（四斷點截圖）需要真實瀏覽器，
 * 由 ego-browser 腳本在 M6 走查時跑（見 docs/m2-verification.md 的說明）。
 *
 * 用法：node tools/lint-design.mjs（= pnpm lint:design）
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB_SRC = join(ROOT, 'apps', 'web', 'src');
const DESIGN_DIR = join(WEB_SRC, 'design');
const TOKENS_PATH = join(DESIGN_DIR, 'tokens.css');
const CONTRAST_DOC = join(ROOT, 'docs', 'a11y-contrast.md');

/** 允許清單：真的沒有對應檔位、且不影響視覺一致性的少量例外（保持極短）。 */
const ARBITRARY_ALLOW = new Set([
  // 容器寬度是版面常數（設計系統 §5 指定 max-w-[1180px]）
  'max-w-[1180px]',
  // 問答右欄寬度（設計系統 §9 指定 360px 聯動欄）
  'lg:grid-cols-[minmax(420px,1fr)_360px]',
]);

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(/;
const ARBITRARY_RE =
  /(?:^|[\s"'`:])(?:[a-z-]+:)*(rounded|text|shadow|leading|tracking|w|h|min-w|min-h|max-w|max-h|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|top|left|right|bottom|inset|z|basis|grid-cols|grid-rows|aspect|border|bg|from|to|via)-\[[^\]]+\]/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function rel(path) {
  return relative(ROOT, path).replace(/\\/g, '/');
}

/** 檢查 1：組件裡不准有硬編碼顏色 */
function checkHardcodedColors() {
  const problems = [];
  for (const file of walk(WEB_SRC)) {
    if (!/\.(vue|css|ts)$/.test(file)) continue;
    // tokens.css 與 components.css 是顏色的唯一去處
    if (file.startsWith(DESIGN_DIR) && /(tokens|components)\.css$/.test(file)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (line.trimStart().startsWith('*') || line.trimStart().startsWith('//')) return; // 註解不算
      if (COLOR_RE.test(line)) {
        problems.push(`${rel(file)}:${index + 1} 硬編碼顏色未走 token：${line.trim().slice(0, 90)}`);
      }
    });
  }
  return problems;
}

/** 檢查 2：不准出現未定義的任意值檔位 */
function checkArbitraryValues() {
  const problems = [];
  for (const file of walk(WEB_SRC)) {
    if (!/\.(vue|ts|css)$/.test(file)) continue;
    if (file.startsWith(DESIGN_DIR)) continue; // 設計層自己定義檔位
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(ARBITRARY_RE)) {
      const hit = match[0].trim();
      if (ARBITRARY_ALLOW.has(hit)) continue;
      const line = source.slice(0, match.index ?? 0).split('\n').length;
      problems.push(`${rel(file)}:${line} 任意值檔位：${hit}`);
    }
  }
  return problems;
}

/** 取出某個選擇器後面大括號內的內容（簡單 CSS，不處理嵌套） */
function blockAfter(css, selector) {
  const start = css.indexOf(selector);
  if (start === -1) return '';
  const open = css.indexOf('{', start);
  if (open === -1) return '';
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    const char = css[index];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, index);
    }
  }
  return '';
}

/** 從 tokens.css 讀出顏色（淺色 = @theme 塊，深色 = [data-theme='dark'] 塊覆蓋） */
function readTokens() {
  const css = readFileSync(TOKENS_PATH, 'utf8');
  const collect = (block, target) => {
    for (const match of block.matchAll(/--color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
      target[match[1]] = match[2];
    }
  };
  const light = {};
  const darkOverrides = {};
  collect(blockAfter(css, '@theme'), light);
  collect(blockAfter(css, "[data-theme='dark']"), darkOverrides);
  collect(blockAfter(css, '[data-theme="dark"]'), darkOverrides);
  return { light, dark: { ...light, ...darkOverrides } };
}

function toRgb(hex) {
  let value = hex.replace('#', '');
  if (value.length === 3) value = [...value].map((c) => c + c).join('');
  const int = Number.parseInt(value, 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

function luminance(hex) {
  const { r, g, b } = toRgb(hex);
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** 檢查 3：對比度表 */
function checkContrast() {
  const { light, dark } = readTokens();
  const palettes = [
    ['淺色', light],
    ['深色', dark],
  ];
  const pairs = [
    ['正文 ink-700 / paper-100', 'ink-700', 'paper-100', 4.5],
    ['正文 ink-700 / paper-50', 'ink-700', 'paper-50', 4.5],
    ['次要 ink-500 / paper-100', 'ink-500', 'paper-100', 4.5],
    ['次要 ink-500 / paper-200', 'ink-500', 'paper-200', 4.5],
    ['標題 ink-900 / paper-100', 'ink-900', 'paper-100', 4.5],
    ['標題 ink-900 / paper-300', 'ink-900', 'paper-300', 4.5],
    ['朱紅連結 seal-600 / paper-100', 'seal-600', 'paper-100', 4.5],
    ['朱紅連結 seal-600 / paper-50', 'seal-600', 'paper-50', 4.5],
    ['按鈕文字 paper-50 / seal-600', 'paper-50', 'seal-600', 4.5],
    ['出處 chip 文字 seal-700 / seal-100', 'seal-700', 'seal-100', 4.5],
    ['勾選 chip hover 邊框 seal-600 / seal-100', 'seal-600', 'seal-100', 3],
    ['錯誤訊息 danger-600 / paper-100', 'danger-600', 'paper-100', 4.5],
    ['錯誤訊息 danger-600 / seal-100', 'danger-600', 'seal-100', 4.5],
    ['成功 jade-600 / paper-100', 'jade-600', 'paper-100', 4.5],
    ['提醒 amber-600 / paper-100', 'amber-600', 'paper-100', 4.5],
    ['資訊 indigo-600 / paper-100', 'indigo-600', 'paper-100', 4.5],
    // gold 只用於裝飾（規則線、漸變端點、focus 環），不承載文字；仍列出來記錄現值
    ['裝飾線 gold-500 / paper-100（無文字用途）', 'gold-500', 'paper-100', 0],
    ['弱化 ink-400 / paper-100（僅 ≥18px 或裝飾）', 'ink-400', 'paper-100', 3],
    ['分隔線 line-300 / paper-100（裝飾）', 'line-300', 'paper-100', 1],
  ];

  const rows = [];
  const problems = [];
  for (const [mode, tokens] of palettes) {
    rows.push(`\n### ${mode}模式\n`);
    rows.push('| 組合 | 前景 | 底色 | WCAG 比值 | 要求 | 結果 |');
    rows.push('| --- | --- | --- | --- | --- | --- |');
    for (const [label, fg, bg, min] of pairs) {
      const fgHex = tokens[fg];
      const bgHex = tokens[bg];
      if (fgHex === undefined || bgHex === undefined) {
        rows.push(`| ${label} | — | — | — | ${min}:1 | 缺 token |`);
        problems.push(`${mode}模式：找不到 token ${fg} 或 ${bg}`);
        continue;
      }
      const ratio = contrast(fgHex, bgHex);
      const requirement = min === 0 ? '無（裝飾）' : `≥${min}:1`;
      const ok = min === 0 ? true : ratio >= min;
      rows.push(
        `| ${label} | \`${fgHex}\` | \`${bgHex}\` | ${ratio.toFixed(2)}:1 | ${requirement} | ${ok ? '✅' : '❌'} |`,
      );
      if (!ok) problems.push(`${mode}模式：${label} 只有 ${ratio.toFixed(2)}:1（要求 ${requirement}）`);
    }
  }

  const header = [
    '# 對比度檢查（設計系統 §12.1 第 3 項）',
    '',
    `由 \`pnpm lint:design\` 產生，資料來源 \`apps/web/src/design/tokens.css\`。`,
    '正文要求 ≥4.5:1，大字（≥18px / 14px 粗體）與裝飾線要求 ≥3:1（線只要求可辨識）。',
  ].join('\n');
  writeFileSync(CONTRAST_DOC, `${header}\n${rows.join('\n')}\n`, 'utf8');
  return problems;
}

export function runLintDesign() {
  const colorProblems = checkHardcodedColors();
  const arbitraryProblems = checkArbitraryValues();
  const contrastProblems = checkContrast();
  return { colorProblems, arbitraryProblems, contrastProblems };
}

function main() {
  const { colorProblems, arbitraryProblems, contrastProblems } = runLintDesign();
  const sections = [
    ['檢查 1 · 無硬編碼樣式', colorProblems],
    ['檢查 2 · 只用定義過的檔位', arbitraryProblems],
    ['檢查 3 · 對比度（表格已寫入 docs/a11y-contrast.md）', contrastProblems],
  ];
  let failed = 0;
  for (const [title, problems] of sections) {
    if (problems.length === 0) {
      console.log(`✅ ${title}`);
      continue;
    }
    failed += problems.length;
    console.log(`❌ ${title}（${problems.length} 項）`);
    for (const problem of problems.slice(0, 20)) console.log(`   - ${problem}`);
    if (problems.length > 20) console.log(`   … 其餘 ${problems.length - 20} 項省略`);
  }
  console.log(failed === 0 ? '\n設計系統檢查通過。' : `\n設計系統檢查未通過：${failed} 項。`);
  process.exitCode = failed === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
