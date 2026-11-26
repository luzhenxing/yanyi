<script setup lang="ts">
/**
 * 繁簡轉換的唯一出口：任何來自 API／模型的文字都必須經過這裡再渲染
 * （設計系統 §10：「動態內容漏轉」是原型階段踩過的坑）。
 */
import { computed } from 'vue';
import { useScript } from '../../lib/script.ts';

const props = withDefaults(
  defineProps<{
    text: string;
    /** 保留換行（回答、原文用） */
    preserveLines?: boolean;
  }>(),
  { preserveLines: true },
);

const { display } = useScript();
const value = computed(() => display(props.text));
</script>

<template>
  <span data-script-text :class="preserveLines ? 'whitespace-pre-line' : undefined">{{ value }}</span>
</template>
