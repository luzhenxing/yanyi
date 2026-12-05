<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue';
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'sm' | 'md' | 'lg';
    type?: 'button' | 'submit';
    loading?: boolean;
    disabled?: boolean;
    block?: boolean;
    ariaLabel?: string;
  }>(),
  {
    variant: 'secondary',
    size: 'md',
    type: 'button',
    loading: false,
    disabled: false,
    block: false,
  },
);

const VARIANTS: Record<string, string> = {
  primary: 'btn-on-accent bg-seal-600 hover:bg-seal-500 active:bg-seal-700',
  secondary: 'bg-paper-50 border border-line-500 text-ink-900 hover:bg-paper-200',
  ghost: 'text-ink-700 hover:bg-paper-200',
  danger: 'btn-on-danger bg-danger-600 hover:opacity-90',
};

const SIZES: Record<string, string> = {
  sm: 'h-8 px-3 text-sm max-lg:min-h-11',
  md: 'h-10 px-4 text-base max-lg:min-h-11',
  lg: 'h-12 px-5 text-md',
};

const classes = computed(() => [
  'press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm font-sans transition-colors dur-fast disabled:cursor-not-allowed disabled:opacity-50',
  VARIANTS[props.variant] ?? VARIANTS['secondary'],
  SIZES[props.size] ?? SIZES['md'],
  props.block === true ? 'w-full' : '',
]);
</script>

<template>
  <button
    :class="classes"
    :type="type"
    :disabled="disabled || loading"
    :aria-busy="loading ? 'true' : undefined"
    :aria-label="ariaLabel"
  >
    <LoaderCircle v-if="loading" :size="14" class="animate-spin" aria-hidden="true" />
    <slot />
  </button>
</template>
