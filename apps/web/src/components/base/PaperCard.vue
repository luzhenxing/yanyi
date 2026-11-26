<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    /** framed：雙線框（仿古裝裱）；plain：單框；inset：卡片內分區無框 */
    variant?: 'framed' | 'plain' | 'inset';
    padding?: 'none' | 'sm' | 'md';
  }>(),
  { variant: 'framed', padding: 'md' },
);

const classes = computed(() => [
  'paper-card',
  props.variant === 'framed' ? 'paper-card--framed' : '',
  props.variant === 'plain' ? 'paper-card--plain' : '',
  props.variant === 'inset' ? 'paper-card--inset' : '',
  props.padding === 'md' ? 'p-5 md:p-6' : '',
  props.padding === 'sm' ? 'p-4' : '',
]);
</script>

<template>
  <section :class="classes">
    <slot />
  </section>
</template>
