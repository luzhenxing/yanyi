<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import AskComposer from '../components/ask/AskComposer.vue';
import ChatThread from '../components/ask/ChatThread.vue';
import RefPanel from '../components/ask/RefPanel.vue';
import Button from '../components/base/Button.vue';
import PaperCard from '../components/base/PaperCard.vue';
import { useChat } from '../lib/useChat.ts';

const route = useRoute();
const { messages, streaming, activeSources, ask: askChat, retryLast, reset } = useChat();

const lastQuestion = ref('');
const lastAsked = ref('');

const questionFromRoute = computed(() => {
  const raw = route.params['question'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : '';
});

function ask(question: string): void {
  lastQuestion.value = question;
  void askChat(question);
}

onMounted(() => {
  if (questionFromRoute.value !== '') {
    lastAsked.value = questionFromRoute.value;
    ask(questionFromRoute.value);
  }
});

watch(questionFromRoute, (value) => {
  if (value !== '' && value !== lastAsked.value) {
    lastAsked.value = value;
    ask(value);
  }
});
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-2">
      <h1 class="font-serif text-2xl text-ink-900">問答</h1>
      <p class="text-base text-ink-700 measure-ui">
        回答一律附上出處；資料裡沒有依據時會直接說「資料裡沒找到」。右側是「為什麼這樣答」。
      </p>
    </header>

    <div class="grid items-start gap-6 lg:grid-cols-[minmax(420px,1fr)_360px]">
      <PaperCard variant="framed" padding="md">
        <header class="mb-4 flex items-center justify-between gap-2">
          <h2 class="font-serif text-lg text-ink-900">問一問</h2>
          <Button v-if="messages.length > 0" variant="ghost" size="sm" @click="reset()">清空</Button>
        </header>

        <div class="flex flex-col gap-5">
          <ChatThread :messages="messages" :streaming="streaming" @retry="retryLast()" @pick="ask" />
          <AskComposer :disabled="streaming" :streaming="streaming" @submit="ask" />
        </div>
      </PaperCard>

      <RefPanel :sources="activeSources" :question="lastQuestion" />
    </div>
  </section>
</template>
