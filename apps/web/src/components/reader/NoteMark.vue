<script setup lang="ts">
/**
 * 夾注標記（設計系統 §7.4）：點擊或聚焦打開彈層（詞 + 拼音 + 釋義）。
 * 用 Reka UI 的 Popover，鍵盤與觸控都能開（不做 hover-only）。
 */
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';
import type { ReaderNote } from '../../lib/api.ts';
import { useScript } from '../../lib/script.ts';

const props = defineProps<{ note: ReaderNote }>();
const { display } = useScript();
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger as-child>
      <button
        type="button"
        class="mx-0.5 inline-block cursor-help rounded-xs border border-seal-600/35 px-1 align-super text-xs text-seal-600 hover:bg-seal-100"
        :aria-label="`夾注：${note.word}`"
      >
        {{ display(props.note.word) }}
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        class="measure-pop z-1000 rounded-sm border border-line-500 bg-paper-50 p-2 text-sm shadow-e2"
        :side-offset="6"
      >
        <p class="font-kai text-base text-ink-900">
          {{ display(note.word) }}
          <span v-if="note.pinyin !== null" class="ml-1 font-sans text-sm text-ink-500">
            {{ note.pinyin }}
          </span>
        </p>
        <p class="mt-1 text-ink-700">{{ display(note.meaning) }}</p>
        <p v-if="note.reviewed === 0" class="mt-1 text-xs text-ink-500">AI 整理 · 未人工校對</p>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
