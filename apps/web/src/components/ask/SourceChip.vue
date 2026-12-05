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

/** 原文跳到閱讀頁並定位；人物、典故接到索引頁；名句回到它所屬的回。 */
function passageTarget(source: AnswerSource): string | null {
  if (source.passageId === '') return null;
  const seq = source.passageId.split('-p')[1];
  const anchor = seq === undefined ? source.passageId : `p${Number(seq)}`;
  return `/text/${source.chapterNo}#${anchor}`;
}

function refIdOf(source: AnswerSource, prefix: string): string | null {
  const head = `${prefix}:`;
  if (!source.chunkId.startsWith(head)) return null;
  const id = source.chunkId.slice(head.length).split('#')[0]?.trim() ?? '';
  return id === '' ? null : id;
}

const to = computed(() => {
  const source = props.source;
  if (source.kind === 'passage') return passageTarget(source);
  if (source.kind === 'person') {
    const id = refIdOf(source, 'person');
    return id === null ? null : `/persons/${id}`;
  }
  if (source.kind === 'allusion') {
    const id = refIdOf(source, 'allusion');
    return id === null ? null : `/allusions/${id}`;
  }
  if (source.kind === 'quote') return passageTarget(source) ?? `/text/${source.chapterNo}`;
  return null;
});

const title = computed(() => `${display(props.source.label)}（相關度 ${props.source.score.toFixed(3)}）`);

/** passage 的 label 只有回/段，需要補 kind；其餘 chunk 的 label 已自帶前綴。 */
const label = computed(() => {
  const value = display(props.source.label);
  return props.source.kind === 'passage'
    ? `${display(KIND_LABEL[props.source.kind])} · ${value}`
    : value;
});
</script>

<template>
  <RouterLink
    v-if="to !== null"
    :to="to"
    class="press inline-flex items-center gap-1 rounded-sm border border-seal-200 bg-seal-100 px-2 py-0.5 text-sm text-seal-700 transition-colors dur-fast hover:border-seal-600 max-lg:min-h-11"
    :title="title"
  >
    {{ label }}
    <ArrowUpRight :size="13" aria-hidden="true" />
  </RouterLink>
  <span
    v-else
    class="inline-flex items-center gap-1 rounded-sm border border-seal-200 bg-seal-100 px-2 py-0.5 text-sm text-seal-700"
    :title="title"
  >
    {{ label }}
  </span>
</template>
