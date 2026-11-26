<script setup lang="ts">
import { computed } from 'vue';
import ScriptText from '../base/ScriptText.vue';

const props = defineProps<{ text: string; terms: string[] }>();

interface Segment {
  text: string;
  hit: boolean;
}

/** 把命中詞標出來；沒有命中詞時整段原樣輸出（不猜測） */
const segments = computed<Segment[]>(() => {
  const terms = props.terms.filter((term) => term.length >= 2).sort((a, b) => b.length - a.length);
  if (terms.length === 0) return [{ text: props.text, hit: false }];

  const result: Segment[] = [];
  let cursor = 0;
  let plain = '';

  while (cursor < props.text.length) {
    const matched = terms.find((term) => props.text.startsWith(term, cursor));
    if (matched === undefined) {
      plain += props.text[cursor] ?? '';
      cursor += 1;
      continue;
    }
    if (plain !== '') {
      result.push({ text: plain, hit: false });
      plain = '';
    }
    result.push({ text: matched, hit: true });
    cursor += matched.length;
  }
  if (plain !== '') result.push({ text: plain, hit: false });
  return result;
});
</script>

<template>
  <ScriptText v-if="segments.length === 1" :text="text" />
  <template v-else>
    <template v-for="(segment, index) in segments" :key="index">
      <mark v-if="segment.hit" class="mark-hit">{{ segment.text }}</mark>
      <span v-else>{{ segment.text }}</span>
    </template>
  </template>
</template>
