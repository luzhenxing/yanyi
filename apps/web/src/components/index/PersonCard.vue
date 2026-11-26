<script setup lang="ts">
import { computed } from 'vue';

import ScriptText from '../base/ScriptText.vue';
import ReviewBadge from '../base/ReviewBadge.vue';
import { chineseNumber } from '../../lib/format.ts';
import type { PersonItem } from '../../lib/api.ts';

const props = defineProps<{ person: PersonItem }>();

const CAMP_LABEL: Record<string, string> = { 蜀: '蜀漢', 魏: '曹魏', 吳: '東吳', 其他: '其他' };

const campLabel = computed(() => CAMP_LABEL[props.person.camp ?? ''] ?? '');

/** 「第七十七回」或「第一–七十七回」；沒有出場回目時留空。 */
const chapterRange = computed(() => {
  const first = props.person.firstChapter;
  const last = props.person.lastChapter;
  if (first === null) return '';
  if (last === null || last === first) return `第${chineseNumber(first)}回`;
  return `第${chineseNumber(first)}–${chineseNumber(last)}回`;
});
</script>

<template>
  <RouterLink :to="`/persons/${person.id}`" class="block h-full">
    <article
      class="paper-card paper-card--plain flex h-full flex-col gap-2 p-4 hover:bg-paper-200 transition-colors duration-150"
    >
      <header class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 class="font-serif text-lg text-ink-900"><ScriptText :text="person.name" /></h3>
        <span v-if="person.zi" class="text-sm text-ink-500">字<ScriptText :text="person.zi" /></span>
        <span v-if="campLabel" class="rounded-sm border border-line-300 px-1.5 py-0.5 text-xs text-ink-500">{{
          campLabel
        }}</span>
        <span v-if="chapterRange" class="ml-auto text-xs tabular-nums text-ink-500">{{ chapterRange }}</span>
      </header>
      <p class="text-sm text-ink-700"><ScriptText :text="person.summary" /></p>
      <ReviewBadge :reviewed="person.reviewed === 1" />
    </article>
  </RouterLink>
</template>
