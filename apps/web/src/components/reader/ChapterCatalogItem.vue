<script setup lang="ts">
/**
 * 目錄項（設計系統 §7.4）：兩行「第 N 回」+ 回目，觸控高度 ≥44px，
 * 當前回 bg-paper-200 + 左側 3px 朱紅豎線。
 */
import { computed } from 'vue';
import type { ChapterSummary } from '../../lib/api.ts';
import { chineseNumber, chapterTitleBody } from '../../lib/format.ts';
import { useScript } from '../../lib/script.ts';

const props = defineProps<{ chapter: ChapterSummary; active: boolean }>();
const { display } = useScript();

const label = computed(() => `第 ${chineseNumber(props.chapter.no)} 回`);
const body = computed(() => chapterTitleBody(props.chapter.title));
</script>

<template>
  <RouterLink
    :to="`/text/${chapter.no}`"
    class="relative flex min-h-11 flex-col justify-center gap-0.5 rounded-xs py-1.5 pl-3 pr-2 transition-colors dur-fast hover:bg-paper-200/70"
    :class="active ? 'bg-paper-200' : ''"
    :aria-current="active ? 'page' : undefined"
  >
    <span v-if="active" class="absolute inset-y-1 left-0 w-0.5 rounded-full bg-seal-600" aria-hidden="true" />
    <span class="font-kai text-sm text-seal-600">{{ display(label) }}</span>
    <span class="font-serif text-base leading-snug text-ink-900">{{ display(body) }}</span>
  </RouterLink>
</template>
