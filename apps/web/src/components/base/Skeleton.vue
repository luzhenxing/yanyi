<script setup lang="ts">
withDefaults(
  defineProps<{
    lines?: number;
    /** 佔位高度（與最終內容一致，避免 CLS） */
    height?: 'sm' | 'md' | 'lg';
  }>(),
  { lines: 3, height: 'md' },
);
</script>

<template>
  <div class="space-y-2" aria-hidden="true">
    <div
      v-for="line in lines"
      :key="line"
      class="animate-pulse rounded-xs bg-paper-200"
      :class="[
        height === 'sm' ? 'h-3' : height === 'lg' ? 'h-6' : 'h-4',
        line === lines ? 'w-3/5' : 'w-full',
      ]"
    />
  </div>
</template>
