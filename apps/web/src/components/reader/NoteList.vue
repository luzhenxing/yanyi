<script setup lang="ts">
/**
 * 段落下方彙總的夾注清單（設計系統 §7.4，開啟「夾註」時顯示）。
 */
import type { ReaderNote } from '../../lib/api.ts';
import ScriptText from '../base/ScriptText.vue';

const props = defineProps<{ notes: ReaderNote[] }>();
</script>

<template>
  <ul class="mt-2 flex flex-col gap-0.5 border-t border-line-200 pt-2 text-sm text-ink-500">
    <li v-for="note in props.notes" :key="note.word">
      <span class="text-ink-700"><ScriptText :text="note.word" :preserve-lines="false" /></span>
      <template v-if="note.pinyin !== null">（{{ note.pinyin }}）</template>：
      <ScriptText :text="note.meaning" :preserve-lines="false" />
    </li>
  </ul>
</template>
