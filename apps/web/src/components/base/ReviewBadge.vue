<script setup lang="ts">
import { Info } from '@lucide/vue';

defineProps<{
  /** 是否經過人工校對；false（預設）時必須明確標註未校對 */
  reviewed: boolean;
}>();
</script>

<template>
  <span
    v-if="!reviewed"
    class="inline-flex items-center gap-1 rounded-sm border border-seal-200 bg-seal-100 px-2 py-0.5 text-xs text-seal-700"
  >
    <Info :size="14" aria-hidden="true" />
    AI 整理 · 未人工校對
  </span>
  <span v-else class="inline-flex items-center gap-1 text-xs text-ink-500">
    <Info :size="14" aria-hidden="true" />
    已人工校對
  </span>
</template>
