<script setup lang="ts">
/**
 * 原文段落（設計系統 §7.4、§8.6）：
 * 段首中文序號（aria-hidden）、hover 底色、`flash` 定位閃爍、scroll-margin-top 預留 sticky 高度。
 * 夾注詞在正文裡就地標記（點擊或聚焦打開彈層）。
 */
import { computed } from 'vue';
import type { ReaderNote, ReaderPassage } from '../../lib/api.ts';
import { chineseNumber } from '../../lib/format.ts';
import NoteList from './NoteList.vue';
import NoteMark from './NoteMark.vue';
import PlainText from './PlainText.vue';

const props = defineProps<{
  passage: ReaderPassage;
  showPlain: boolean;
  showNotes: boolean;
  flash: boolean;
  /** 搜尋命中詞（在正文裡標成 <mark>） */
  terms: string[];
}>();

interface Segment {
  text: string;
  kind: 'plain' | 'note' | 'hit';
  note?: ReaderNote;
}

/** 依「夾注詞 → 搜尋命中詞」的優先序把正文切成片段（長的詞先比對）。 */
const segments = computed<Segment[]>(() => {
  const text = props.passage.text;
  const anchors: { word: string; kind: 'note' | 'hit'; note?: ReaderNote }[] = [];
  // 「夾註」關掉時正文要回到乾淨的原文（夾注詞不標記、下方清單也不顯示）——兩者由同一個開關控制。
  if (props.showNotes) {
    for (const note of props.passage.notes) {
      if (note.word !== '') anchors.push({ word: note.word, kind: 'note', note });
    }
  }
  for (const term of props.terms) {
    if (term.length >= 2 && !anchors.some((anchor) => anchor.word === term)) {
      anchors.push({ word: term, kind: 'hit' });
    }
  }
  anchors.sort((a, b) => b.word.length - a.word.length);
  if (anchors.length === 0) return [{ text, kind: 'plain' }];

  const out: Segment[] = [];
  let cursor = 0;
  let buffer = '';
  const flush = (): void => {
    if (buffer !== '') {
      out.push({ text: buffer, kind: 'plain' });
      buffer = '';
    }
  };

  while (cursor < text.length) {
    const matched = anchors.find((anchor) => text.startsWith(anchor.word, cursor));
    if (matched === undefined) {
      buffer += text[cursor] ?? '';
      cursor += 1;
      continue;
    }
    flush();
    out.push({
      text: matched.word,
      kind: matched.kind,
      ...(matched.note === undefined ? {} : { note: matched.note }),
    });
    cursor += matched.word.length;
  }
  flush();
  return out;
});
</script>

<template>
  <article
    :id="`p${passage.seq}`"
    class="scroll-mt-28 rounded-xs px-2 py-1.5 transition-colors dur-fast hover:bg-paper-200/60"
    :class="flash ? 'flash' : ''"
  >
    <p class="font-serif text-md text-ink-900">
      <span class="mr-1 select-none font-kai text-sm text-ink-400" aria-hidden="true">
        {{ chineseNumber(passage.seq) }}
      </span>
      <template v-for="(segment, index) in segments" :key="index">
        <NoteMark v-if="segment.kind === 'note' && segment.note !== undefined" :note="segment.note" />
        <mark v-else-if="segment.kind === 'hit'" class="mark-hit">{{ segment.text }}</mark>
        <span v-else>{{ segment.text }}</span>
      </template>
    </p>

    <PlainText
      v-if="showPlain && passage.plain !== null && passage.plain !== ''"
      :text="passage.plain"
      :reviewed="passage.plainReviewed"
    />
    <NoteList v-if="showNotes && passage.notes.length > 0" :notes="passage.notes" />
  </article>
</template>
