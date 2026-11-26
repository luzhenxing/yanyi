<script setup lang="ts">
import { computed } from 'vue';
import EmptyState from '../base/EmptyState.vue';
import Chip from '../base/Chip.vue';
import type { ChatMessage } from '../../lib/useChat.ts';
import { useScript } from '../../lib/script.ts';
import AssistantMessage from './AssistantMessage.vue';
import NotFoundMessage from './NotFoundMessage.vue';
import UserMessage from './UserMessage.vue';

const props = defineProps<{ messages: ChatMessage[]; streaming: boolean }>();
const emit = defineEmits<{ retry: []; pick: [question: string] }>();

const { display } = useScript();

const LAST_ASSISTANT_ID = computed(() => {
  for (let index = props.messages.length - 1; index >= 0; index -= 1) {
    const message = props.messages[index];
    if (message !== undefined && message.role === 'assistant') return message.id;
  }
  return -1;
});

const PRESETS = [
  '關羽的性格是怎樣的？',
  '三顧茅廬是怎麼發生的？',
  '赤壁之戰前曹操有多少兵？',
  '空城計是怎麼回事？',
];
</script>

<template>
  <div class="flex flex-col gap-4">
    <EmptyState
      v-if="messages.length === 0"
      title="問《三國演義》裡的任何事"
      description="回答只依據庫中的原文與 AI 整理的索引，逐條附上出處；若資料裡沒有依據，會直接說「資料裡沒找到」。"
    >
      <template #icon>
        <span class="font-kai tracking-seal text-3xl text-ink-400">問</span>
      </template>
      <template #action>
        <Chip v-for="item in PRESETS" :key="item" @click="emit('pick', item)">{{ item }}</Chip>
      </template>
    </EmptyState>

    <div class="flex flex-col gap-5" aria-live="polite">
      <template v-for="message in messages" :key="message.id">
        <UserMessage v-if="message.role === 'user'" :text="message.text" />
        <NotFoundMessage
          v-else-if="message.mode === 'not_found' && !message.streaming"
          :text="message.text"
          :notice="message.notice"
          @pick="(question) => emit('pick', question)"
        />
        <AssistantMessage v-else :message="message" @retry="emit('retry')" @jump-to-ref="() => undefined" />
        <p
          v-if="message.role === 'assistant' && message.id === LAST_ASSISTANT_ID && message.streaming"
          class="text-sm text-ink-500"
        >
          {{ display('檢索原文中…') }}
        </p>
      </template>
    </div>
  </div>
</template>
