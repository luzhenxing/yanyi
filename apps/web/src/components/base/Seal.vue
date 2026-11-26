<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    text: string;
    size?: 'sm' | 'md' | 'lg';
    /** 純裝飾時隱藏於無障礙樹（設計系統 §8.2） */
    decorative?: boolean;
  }>(),
  { size: 'md', decorative: true },
);

const SIZES: Record<string, string> = {
  sm: 'h-5 w-5 text-xs',
  md: 'h-7 w-7 text-base',
  lg: 'h-11 w-11 text-xl',
};

const classes = computed(() => ['seal', SIZES[props.size] ?? SIZES['md']]);
</script>

<template>
  <span :class="classes" :aria-hidden="decorative ? 'true' : undefined">{{ text }}</span>
</template>
