<script setup lang="ts">
/**
 * 白話區（設計系統 §7.4）：左側金色豎線 + 淡金底。
 * 2026-11-27 產品決定：不再逐條標「AI 整理 · 未人工校對」，改由頁腳與〈關於本站〉統一說明。
 */
import ScriptText from '../base/ScriptText.vue';

defineProps<{ text: string }>();
</script>

<template>
  <div class="gold-edge-left mt-2 rounded-xs bg-gold-300/25 px-3 py-2">
    <p class="tag-fold mb-1 text-xs text-ink-500">白話</p>
    <p class="text-base text-ink-700"><ScriptText :text="text" /></p>
  </div>
</template>
