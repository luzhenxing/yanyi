<script setup lang="ts">
/**
 * 白話區（設計系統 §7.4）：左側金色豎線 + 淡金底，右上角掛校對狀態。
 */
import ReviewBadge from '../base/ReviewBadge.vue';
import ScriptText from '../base/ScriptText.vue';

const props = defineProps<{ text: string; reviewed: number }>();
</script>

<template>
  <div class="gold-edge-left mt-2 rounded-xs bg-gold-300/25 px-3 py-2">
    <div class="mb-1 flex items-center justify-between gap-2">
      <span class="tag-fold text-xs text-ink-500">白話</span>
      <ReviewBadge :reviewed="props.reviewed === 1" />
    </div>
    <p class="text-base text-ink-700"><ScriptText :text="text" /></p>
  </div>
</template>
