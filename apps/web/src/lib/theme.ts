/**
 * 深色模式切換（設計系統 §3.5）。
 *
 * 兩套配色其實早就都在 `apps/web/src/design/tokens.css`：預設是米黃紙感，
 * `[data-theme='dark']` 覆蓋同名變量（同一份組件代碼，不改類名）。缺的一直是
 * 「讓使用者按得到」的那個開關——設計文件只規定繁/簡切換要固定在頁首右側，
 * 沒提主題按鈕，所以 2026-11-30 依使用者要求補上。
 *
 * 偏好存 localStorage `sg.theme`；首屏由 `index.html` 的內聯腳本先套
 * `data-theme`（防閃爍），這裡是元件層的保險與後續切換。
 * 沒存過偏好時跟隨系統 `prefers-color-scheme`，系統變更也跟著變；一旦使用者
 * 自己按過按鈕，就以他的選擇為準（不再被系統覆蓋）。
 */
import { computed, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'sg.theme';

const media: MediaQueryList | null =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

function readSaved(): Theme | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* 私密模式下 localStorage 可能不可用，忽略即可 */
  }
  return null;
}

const saved = readSaved();
const theme = ref<Theme>(saved ?? (media?.matches === true ? 'dark' : 'light'));

function apply(next: Theme): void {
  theme.value = next;
  document.documentElement.dataset['theme'] = next;
}

export function setTheme(next: Theme): void {
  apply(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* 記不住偏好不影響當次使用 */
  }
}

export function toggleTheme(): void {
  setTheme(theme.value === 'dark' ? 'light' : 'dark');
}

// 套到 <html>（內聯腳本已先做過一次，這裡是元件層的保險）
apply(theme.value);

// 使用者還沒明確選過：跟著系統走
if (saved === null && media !== null) {
  media.addEventListener('change', (event) => {
    apply(event.matches ? 'dark' : 'light');
  });
}

export interface ThemeContext {
  theme: Ref<Theme>;
  isDark: ComputedRef<boolean>;
  setTheme: (next: Theme) => void;
  toggle: () => void;
}

export function useTheme(): ThemeContext {
  return { theme, isDark: computed(() => theme.value === 'dark'), setTheme, toggle: toggleTheme };
}
