<script setup lang="ts">
import { ArrowUpRight } from '@lucide/vue';
import { computed } from 'vue';
import type { AnswerSource } from '../../lib/api.ts';
import { useScript } from '../../lib/script.ts';

const props = defineProps<{ source: AnswerSource }>();

const { display } = useScript();

const KIND_LABEL: Record<AnswerSource['kind'], string> = {
  passage: '原文',
  person: '人物檔',
  allusion: '典故',
  quote: '名句',
};

/** 原文可跳到閱讀頁並定位；其餘 kind 留待 M4 的索引頁上線後再接 */
const to = computed(() => {
  const source = props.source;
  if (source.kind !== 'passage') return null;
  const seq = source.passageId.split('-p')[1];
  const anchor = seq === undefined ? source.passageId : `p${Number(seq)}`;
  return `/text/${source.chapterNo}#${anchor}`;
});

const title = computed(() => `${display(props.source.label)}（相關度 ${props.source.score.toFixed(3)}）`);
</script>

<template>
  <RouterLink
    v-if="to !== null"
    :to="to"
    class="press inline-flex items-center gap-1 rounded-sm border border-seal-200 bg-seal-100 px-2 py-0.5 text-sm text-seal-700 transition-colors dur-fast hover:border-seal-600 max-lg:min-h-11"
    :title="title"
  >
    {{ display(KIND_LABEL[source.kind]) }} · {{ display(source.label) }}
    <ArrowUpRight :size="13" aria-hidden="true" />
  </RouterLink>
  <span
    v-else
    class="inline-flex items-center gap-1 rounded-sm border border-seal-200 bg-seal-100 px-2 py-0.5 text-sm text-seal-700"
    :title="title"
  >
    {{ display(KIND_LABEL[source.kind]) }} · {{ display(source.label) }}
  </span>
</template>
