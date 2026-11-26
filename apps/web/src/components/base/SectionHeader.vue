<template>
  <div class="mb-3 flex items-baseline justify-between gap-3">
    <h2 class="font-serif text-xl text-ink-900"><slot /></h2>
    <div v-if="$slots.meta" class="text-sm text-ink-500 tabular-nums"><slot name="meta" /></div>
  </div>
  <GoldRule />
</template>

<script setup lang="ts">
import GoldRule from './GoldRule.vue';
</script>
