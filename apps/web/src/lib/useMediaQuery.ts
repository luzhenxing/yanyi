import { onScopeDispose, ref } from 'vue';
import type { Ref } from 'vue';

/**
 * 極簡媒體查詢 hook（不引依賴）：用於「桌面顯示內聯導覽 / 移動端收進抽屜」。
 * SSR 不在範圍內（本專案是純 SPA），但仍在無 window 時安全退化。
 */
export function useMediaQuery(query: string): Ref<boolean> {
  const matches = ref(false);
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return matches;

  const list = window.matchMedia(query);
  matches.value = list.matches;
  const onChange = (event: MediaQueryListEvent): void => {
    matches.value = event.matches;
  };
  list.addEventListener('change', onChange);
  onScopeDispose(() => list.removeEventListener('change', onChange));
  return matches;
}
