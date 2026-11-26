/**
 * 收錄範圍（/api/meta）的共享狀態：NoticeBar、About 頁、問答空態共用一次請求。
 */
import { computed, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { fetchMeta } from './api.ts';
import type { MetaResponse } from './api.ts';

const meta: Ref<MetaResponse | null> = ref(null);
const error: Ref<string | null> = ref(null);
const loading: Ref<boolean> = ref(false);
let started = false;

function describe(err: unknown): string {
  return err instanceof Error ? err.message : '無法取得收錄範圍';
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    meta.value = await fetchMeta();
  } catch (err) {
    error.value = describe(err);
  } finally {
    loading.value = false;
  }
}

export interface MetaState {
  meta: Ref<MetaResponse | null>;
  error: Ref<string | null>;
  loading: Ref<boolean>;
  /** 收錄範圍的一行摘要，數字用 tabular-nums 顯示 */
  summary: ComputedRef<string>;
  reload: () => Promise<void>;
}

export function useMeta(): MetaState {
  if (!started) {
    started = true;
    void load();
  }

  const summary = computed(() => {
    const value = meta.value;
    if (value === null) return '';
    const parts = [`${value.chapters} 回`, `${value.passages} 段`];
    parts.push(value.persons > 0 ? `${value.persons} 人` : '人物檔未上線');
    parts.push(value.allusions > 0 ? `${value.allusions} 則典故` : '典故未上線');
    return parts.join(' · ');
  });

  return { meta, error, loading, summary, reload: load };
}
