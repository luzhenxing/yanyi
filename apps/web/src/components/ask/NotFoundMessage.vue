<script setup lang="ts">
import { CircleQuestionMark } from '@lucide/vue';
import Chip from '../base/Chip.vue';
import ScriptText from '../base/ScriptText.vue';

defineProps<{ text: string; notice: string | null }>();
const emit = defineEmits<{ pick: [question: string] }>();

const SUGGESTIONS = ['關羽的性格是怎樣的？', '三顧茅廬是怎麼發生的？', '空城計是怎麼回事？'];
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="rounded-md border border-line-300 bg-paper-100 px-4 py-3 measure-ui">
      <div class="mb-2 flex items-center gap-2">
        <CircleQuestionMark :size="16" class="text-ink-500" aria-hidden="true" />
        <span class="font-serif text-md text-ink-900">資料裡沒找到</span>
      </div>
      <p class="text-base text-ink-700"><ScriptText :text="text" /></p>
      <p v-if="notice !== null" class="mt-2 text-sm text-ink-500"><ScriptText :text="notice" /></p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <span class="text-sm text-ink-500">可以試試</span>
        <Chip v-for="item in SUGGESTIONS" :key="item" @click="emit('pick', item)">{{ item }}</Chip>
      </div>
    </div>
  </div>
</template>
