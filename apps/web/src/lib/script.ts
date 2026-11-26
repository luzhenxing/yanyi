/**
 * 繁簡切換（設計系統 §10）：API 一律回繁體，轉換只發生在渲染層。
 * 使用 opencc-js 的詞組級轉換；偏好存 localStorage `sg.script`，
 * 首屏閃爍由 index.html 的內聯腳本先套 `data-script` 解決。
 */
import { Converter } from 'opencc-js';
import type { ConverterFunction } from 'opencc-js';
import { computed, inject, provide, ref, watch } from 'vue';
import type { ComputedRef, InjectionKey, Ref } from 'vue';

export type ScriptVariant = 't' | 's';

const STORAGE_KEY = 'sg.script';

let t2sConverter: ConverterFunction | null = null;
let s2tConverter: ConverterFunction | null = null;

function toSimplifiedText(text: string): string {
  if (text === '') return '';
  t2sConverter ??= Converter({ from: 'tw', to: 'cn' });
  return t2sConverter(text);
}

function toTraditionalText(text: string): string {
  if (text === '') return '';
  s2tConverter ??= Converter({ from: 'cn', to: 'tw' });
  return s2tConverter(text);
}

export interface ScriptContext {
  script: Ref<ScriptVariant>;
  isSimplified: ComputedRef<boolean>;
  /** 依當前設置輸出：繁體模式原樣、簡體模式轉換。動態內容也必須走這裡。 */
  display: (text: string) => string;
  setScript: (variant: ScriptVariant) => void;
  toggle: () => void;
}

export const SCRIPT_KEY: InjectionKey<ScriptContext> = Symbol('yanyi.script');

function readSaved(): ScriptVariant {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 's' || saved === 't') return saved;
  } catch {
    /* 私密模式忽略 */
  }
  return 't';
}

export function createScript(): ScriptContext {
  const script = ref<ScriptVariant>(readSaved());

  function setScript(variant: ScriptVariant): void {
    script.value = variant;
    document.documentElement.dataset['script'] = variant;
    try {
      localStorage.setItem(STORAGE_KEY, variant);
    } catch {
      /* 記不住偏好不影響當次使用 */
    }
  }

  // 把已存的偏好套到 <html>（內聯腳本已先做過一次，這裡是元件層的保險）
  document.documentElement.dataset['script'] = script.value;

  return {
    script,
    isSimplified: computed(() => script.value === 's'),
    display: (text: string) => (script.value === 's' ? toSimplifiedText(text) : text),
    setScript,
    toggle: () => setScript(script.value === 't' ? 's' : 't'),
  };
}

export function provideScript(): ScriptContext {
  const context = createScript();
  installDomScriptConversion(context.script);
  provide(SCRIPT_KEY, context);
  return context;
}

/**
 * 靜態模板文字的繁簡轉換（設計系統 §10 驗收：五頁在簡體模式下不得有漏轉字）。
 *
 * 為什麼需要這一層：`ScriptText` 只覆蓋來自 API／模型的動態文字；導覽、標題、
 * 按鈕、提示這些寫在模板裡的文案不會經過它，簡體模式下就會殘留繁體字。
 *
 * 做法與界線：
 * - 走 DOM：把文字節點（以及 placeholder / title / aria-label / alt）就地轉換，
 *   用 MutationObserver 追上後續插入的節點（串流回答、彈層都算）。
 * - **原文保留在 WeakMap**：opencc 簡→繁是有損的（「頭髮→头发」再轉回來會變「頭發」），
 *   所以切回繁體時還原的是當初那份繁體原文，而不是反向轉換的結果。
 * - 跳過 `[data-script-text]`（ScriptText 子樹，由 Vue 反應式重繪轉換）與
 *   `[data-no-script]`，避免兩套機制互相蓋掉。
 */
export function installDomScriptConversion(script: Ref<ScriptVariant>): () => void {
  if (typeof document === 'undefined') return () => undefined;

  const CONVERT_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const SKIP_SELECTOR = '[data-script-text],[data-no-script]';
  const textState = new WeakMap<Text, { source: string; written: string }>();
  const attrState = new WeakMap<Element, Map<string, { source: string; written: string }>>();

  function skipped(node: Node): boolean {
    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    return element === null || element.closest(SKIP_SELECTOR) !== null;
  }

  function convertText(node: Text): void {
    if (skipped(node)) return;
    const current = node.data;
    let state = textState.get(node);
    // 內容被 Vue 重繪過（不是我們上次寫的值）→ 以現在的內容當作原文
    if (state === undefined || state.written !== current) {
      state = { source: current, written: current };
      textState.set(node, state);
    }
    const target = script.value === 's' ? toSimplifiedText(state.source) : state.source;
    if (target !== current) {
      state.written = target;
      node.data = target;
    }
  }

  function convertAttr(element: Element, name: string): void {
    if (skipped(element)) return;
    const current = element.getAttribute(name);
    if (current === null || current === '') return;
    let map = attrState.get(element);
    if (map === undefined) {
      map = new Map();
      attrState.set(element, map);
    }
    let state = map.get(name);
    if (state === undefined || state.written !== current) {
      state = { source: current, written: current };
      map.set(name, state);
    }
    const target = script.value === 's' ? toSimplifiedText(state.source) : state.source;
    if (target !== current) {
      state.written = target;
      element.setAttribute(name, target);
    }
  }

  function convertAttributes(element: Element): void {
    for (const name of CONVERT_ATTRS) convertAttr(element, name);
    for (const child of element.querySelectorAll('*')) convertAttributes(child);
  }

  function convertSubtree(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
      convertText(node as Text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    convertTextNodes(element);
    convertAttributes(element);
  }

  function convertTextNodes(root: Node): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      convertText(node as Text);
    }
  }

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') {
        convertText(record.target as Text);
        continue;
      }
      if (record.type === 'attributes' && record.attributeName !== null) {
        convertAttr(record.target as Element, record.attributeName);
        continue;
      }
      for (const added of record.addedNodes) convertSubtree(added);
    }
  });

  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: CONVERT_ATTRS,
  });

  // 切換時整棵樹重掃一次（涵蓋「改成繁體要還原」的方向）
  watch(script, () => convertSubtree(document.body), { flush: 'post' });

  convertSubtree(document.body);

  return () => observer.disconnect();
}

export function useScript(): ScriptContext {
  const context = inject(SCRIPT_KEY);
  if (context === undefined) {
    throw new Error('useScript() 必須在 App 的子元件中使用（缺少 provideScript）');
  }
  return context;
}

export { toSimplifiedText, toTraditionalText };
