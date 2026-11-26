<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string;
    description?: string;
  }>(),
  { description: '' },
);
</script>

<template>
  <div class="flex flex-col items-center gap-3 px-4 py-8 text-center">
    <div v-if="$slots.icon" class="text-ink-400">
      <slot name="icon" />
    </div>
    <p class="font-serif text-lg text-ink-700">{{ title }}</p>
    <p v-if="description !== ''" class="measure-ui text-base text-ink-500">{{ description }}</p>
    <div v-if="$slots.action" class="mt-1 flex flex-wrap items-center justify-center gap-2">
      <slot name="action" />
    </div>
  </div>
</template>
