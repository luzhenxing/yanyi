<script setup lang="ts">
/**
 * 校對標記：只有「已人工校對」的內容才顯示。
 *
 * 2026-11-27 產品決定（使用者）：站點不再逐條標「AI 整理 · 未人工校對」——
 * 全量人工核對不現實，逐條標記只造成噪音；內容由 AI 整理這件事改由頁腳、
 * 收錄範圍提示與〈關於本站〉統一說明，個別錯誤日後靠使用者回報處理。
 * 因此未校對（reviewed=false）時不輸出任何標記；等真的有人核對過某條，
 * 才顯示「已人工校對」。
 */
import { Info } from '@lucide/vue';

defineProps<{
  /** 是否經過人工校對；false 時不顯示標記 */
  reviewed: boolean;
}>();
</script>

<template>
  <span v-if="reviewed" class="inline-flex items-center gap-1 text-xs text-ink-500">
    <Info :size="14" aria-hidden="true" />
    已人工校對
  </span>
</template>
