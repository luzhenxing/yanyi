<script setup lang="ts">
import type { AnswerSource } from '../../lib/api.ts';
import SourceChip from './SourceChip.vue';

defineProps<{ sources: AnswerSource[] }>();
</script>

<template>
  <div v-if="sources.length > 0" class="flex flex-wrap items-center gap-2">
    <span class="text-sm text-ink-500">出處</span>
    <SourceChip v-for="source in sources" :key="`${source.kind}:${source.passageId}`" :source="source" />
  </div>
</template>
