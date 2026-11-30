<script setup lang="ts">
/**
 * 首頁 = 問答落地頁（2026-11-30 產品調整）。
 *
 * 為什麼把問答放首頁：本站唯一不可替代的能力是「帶出處的大模型問答」，
 * 核心閉環只有一條——提問 → 附出處的回答 → 回原文查證。首頁就該是這條閉環本身，
 * 而不是一個把六類內容平鋪、讓核心功能去和其他卡片搶注意力的聚合頁。
 *
 * 兩種形態：
 * - 空態（還沒問過）：Hero 大字標題 + 大輸入框 + 隨機示例問題 + 兩則回答示例，讓人一眼看懂「能問、有出處」。
 * - 問答態（問過之後）：左對話流 + 右原文出處聯動，與原問答頁一致。
 *
 * 路由 `/` 與 `/ask/:question?` 都指向這裡：從探索頁、人物、典故、原文跳過來都走 `/ask/<問題>`。
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import AskComposer from '../components/ask/AskComposer.vue';
import ChatThread from '../components/ask/ChatThread.vue';
import RefPanel from '../components/ask/RefPanel.vue';
import Button from '../components/base/Button.vue';
import Chip from '../components/base/Chip.vue';
import PaperCard from '../components/base/PaperCard.vue';
import { ASK_EXAMPLES, drawPresets } from '../lib/ask-presets.ts';
import { useChat } from '../lib/useChat.ts';
import { useMeta } from '../lib/useMeta.ts';
import { chineseNumber } from '../lib/format.ts';

const route = useRoute();
const { messages, streaming, activeSources, ask: askChat, retryLast, reset } = useChat();
const { meta } = useMeta();

const lastQuestion = ref('');
const lastAsked = ref('');

/** 空態的隨機預置問題（有上一批時盡量換一批）。 */
const presets = ref<string[]>(drawPresets());
function shufflePresets(): void {
  presets.value = drawPresets(presets.value);
}

/** 問過之後就換成問答態；清空後回到 Hero。 */
const started = computed(() => messages.value.length > 0);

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

/** 收錄範圍一行摘要（Hero 下方）；還沒載到就不顯示，避免閃出 0。 */
const coverage = computed(() => {
  const value = meta.value;
  if (value === null) return '';
  return `已收錄 ${value.chapters} 回原文（${value.passages} 段）、${value.persons} 位人物、${value.allusions} 則典故、${value.quotes} 句名句、${value.timeline} 條年表。`;
});
</script>

<template>
  <section class="flex flex-col gap-6">
    <!-- 空態：Hero 落地頁 -->
    <template v-if="!started">
      <header class="flex flex-col items-center gap-3 pt-4 text-center md:pt-10">
        <RouterLink to="/about" class="font-kai tracking-seal text-sm text-seal-600 hover:text-seal-700">
          帶出處的《三國演義》問答
        </RouterLink>
        <h1 class="font-serif text-3xl leading-snug text-ink-900 md:text-4xl">問這部書裡的任何事</h1>
        <p class="measure-ui text-base text-ink-700">
          人物性格、典故來歷、某段情節，都可以直接問。每則回答都附上原文出處，方便你回原文查證。
        </p>
      </header>

      <div class="mx-auto w-full max-w-2xl">
        <PaperCard variant="framed" padding="md">
          <AskComposer
            :disabled="false"
            :streaming="false"
            label=""
            placeholder="例如：空城計是怎麼回事？"
            @submit="ask"
          />
          <div class="mt-4 flex items-center justify-between gap-2">
            <p class="text-xs text-ink-500">試試這些問題：</p>
            <Button variant="ghost" size="sm" aria-label="換一批預設問題" @click="shufflePresets">
              換一換
            </Button>
          </div>
          <div class="mt-2 flex flex-wrap gap-2">
            <Chip v-for="question in presets" :key="question" @click="ask(question)">{{ question }}</Chip>
          </div>
          <p v-if="coverage !== ''" class="mt-3 text-xs text-ink-500">{{ coverage }}</p>
        </PaperCard>
      </div>

      <!-- 回答示例：讓人一眼看懂「回答長什麼樣」 -->
      <div class="grid gap-4 md:grid-cols-2">
        <PaperCard
          v-for="example in ASK_EXAMPLES"
          :key="example.question"
          variant="plain"
          padding="md"
          class="flex flex-col gap-2"
        >
          <p class="font-serif text-md text-ink-900">{{ example.question }}</p>
          <p class="text-sm leading-relaxed text-ink-700">{{ example.answer }}</p>
          <div class="mt-auto flex flex-wrap items-center gap-2 pt-2">
            <span
              v-for="chapterNo in example.chapters"
              :key="chapterNo"
              class="inline-flex items-center rounded-sm border border-seal-200 bg-seal-100 px-2 py-0.5 text-xs text-seal-700"
            >
              原文 · 第 {{ chineseNumber(chapterNo) }} 回
            </span>
            <RouterLink
              :to="`/ask/${encodeURIComponent(example.question)}`"
              class="inline-flex items-center text-xs text-seal-600 hover:text-seal-700 max-lg:min-h-11"
            >
              看完整回答 ↗
            </RouterLink>
          </div>
        </PaperCard>
      </div>

      <p class="measure-ui self-center text-center text-sm text-ink-500">
        想先自己讀一段？到
        <RouterLink to="/explore" class="text-seal-600 hover:text-seal-700">探索</RouterLink>
        看書架、人物與典故。
      </p>
    </template>

    <!-- 問答態：對話流 + 出處聯動 -->
    <template v-else>
      <div class="flex items-center justify-between gap-2">
        <h1 class="font-serif text-2xl text-ink-900">問答</h1>
        <Button variant="ghost" size="sm" @click="reset()">清空</Button>
      </div>

      <div class="grid items-start gap-6 lg:grid-cols-[minmax(420px,1fr)_360px]">
        <PaperCard variant="framed" padding="md">
          <div class="flex flex-col gap-5">
            <ChatThread :messages="messages" :streaming="streaming" @retry="retryLast()" @pick="ask" />
            <AskComposer :disabled="streaming" :streaming="streaming" @submit="ask" />
          </div>
        </PaperCard>

        <RefPanel :sources="activeSources" :question="lastQuestion" />
      </div>
    </template>
  </section>
</template>
