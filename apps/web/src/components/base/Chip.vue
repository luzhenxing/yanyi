<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    variant?: 'action' | 'static';
    selected?: boolean;
    title?: string;
  }>(),
  { variant: 'action', selected: false },
);

const emit = defineEmits<{ click: [] }>();

const classes = computed(() => {
  const base =
    'inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm transition-colors dur-fast max-lg:min-h-11';
  if (props.selected === true) {
    return `${base} bg-seal-100 border border-seal-200 text-seal-700`;
  }
  if (props.variant === 'static') {
    return `${base} bg-paper-200 border border-line-200 text-ink-700`;
  }
  return `${base} bg-paper-50 border border-line-300 text-ink-700 hover:border-seal-600 hover:text-seal-600`;
});
</script>

<template>
  <button v-if="variant === 'action'" :class="classes" type="button" :title="title" @click="emit('click')">
    <slot />
  </button>
  <span v-else :class="classes" :title="title"><slot /></span>
</template>
