<script setup lang="ts">
import { X } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useMeta } from '../../lib/useMeta.ts';

const DISMISS_KEY = 'sg.notice.dismissed';
const { meta } = useMeta();

const dismissed = ref(readDismissed());

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function dismiss(): void {
  dismissed.value = true;
  try {
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {
    /* 記不住就每次顯示，無害 */
  }
}

const text = computed(
  () =>
    meta.value?.notice ?? '《三國演義》全 120 回原文取自維基文庫公版毛本；白話、夾注與索引由 AI 整理生成。',
);
</script>

<template>
  <div v-if="!dismissed" class="border-b border-line-200 bg-paper-100/60">
    <div class="mx-auto flex max-w-[1180px] items-start gap-3 px-5 py-2 md:px-8">
      <p class="gold-edge-left pl-3 text-sm text-ink-500">
        {{ text }}
      </p>
      <button
        type="button"
        class="press ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-ink-500 transition-colors dur-fast hover:bg-paper-200 max-lg:h-11 max-lg:w-11"
        aria-label="關閉收錄範圍提示"
        @click="dismiss"
      >
        <X :size="14" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
