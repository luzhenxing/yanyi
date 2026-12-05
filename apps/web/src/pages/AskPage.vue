<script setup lang="ts">
/**
 * 首頁 = 問答落地頁（2026-11-30 產品調整）。
 *
 * 空態：左側是「提出問題」的主路徑，右側是一張收錄範圍檔案卡；
 * 問答態：左對話流 + 右原文出處聯動。
 *
 * 2026-12-05 視覺改版：從「古籍封面」改成「現代檔案館」——
 * 左對齊、搜索優先、編號與細線建立層次；問答邏輯完全未動。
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
  <section class="flex flex-col gap-12 md:gap-16">
    <!-- 空態：Hero 落地頁 -->
    <template v-if="!started">
      <div
        class="ask-hero-grid grid gap-10 border-b border-line-300 pb-10 lg:items-end lg:gap-14 lg:pb-14"
      >
        <div class="flex flex-col gap-6">
          <RouterLink
            to="/about"
            class="mono-label w-fit text-seal-600 transition-colors hover:text-seal-700"
          >
            帶出處的《三國演義》問答
          </RouterLink>

          <h1 class="page-title page-title--hero">
            問這部書裡的<br />
            任何事。
          </h1>

          <p class="measure-ui text-base leading-relaxed text-ink-700 md:text-md">
            人物性格、典故來歷、某段情節，都可以直接問。每則回答都附上原文出處，方便你回原文查證。
          </p>

          <div class="ask-hero mt-1 max-w-2xl border border-line-300 bg-paper-50 p-4 md:p-5">
            <AskComposer
              :disabled="false"
              :streaming="false"
              label=""
              placeholder="例如：空城計是怎麼回事？"
              @submit="ask"
            />
            <div class="mt-4 flex items-center justify-between gap-2 border-t border-line-200 pt-3">
              <p class="text-xs text-ink-500">試試這些問題：</p>
              <Button variant="ghost" size="sm" aria-label="換一批預設問題" @click="shufflePresets">
                換一換
              </Button>
            </div>
            <div class="mt-2 flex flex-wrap gap-2">
              <Chip v-for="question in presets" :key="question" @click="ask(question)">{{ question }}</Chip>
            </div>
            <p v-if="coverage !== ''" class="mt-3 text-xs leading-relaxed text-ink-500">{{ coverage }}</p>
          </div>
        </div>

        <aside class="border border-night-700 bg-night-900 p-5 text-night-50 md:p-6">
          <div class="flex items-center justify-between border-b border-night-700 pb-3">
            <p class="mono-label text-night-500">ARCHIVE / 收錄範圍</p>
            <span class="h-2 w-2 bg-seal-600" aria-hidden="true"></span>
          </div>
          <dl class="mt-5 grid grid-cols-2 gap-x-6 gap-y-5">
            <div>
              <dt class="mono-label text-night-500">回目</dt>
              <dd class="mt-1 text-3xl font-semibold tabular-nums">{{ meta?.chapters ?? '—' }}</dd>
            </div>
            <div>
              <dt class="mono-label text-night-500">段落</dt>
              <dd class="mt-1 text-3xl font-semibold tabular-nums">{{ meta?.passages ?? '—' }}</dd>
            </div>
            <div>
              <dt class="mono-label text-night-500">人物</dt>
              <dd class="mt-1 text-2xl font-semibold tabular-nums">{{ meta?.persons ?? '—' }}</dd>
            </div>
            <div>
              <dt class="mono-label text-night-500">典故</dt>
              <dd class="mt-1 text-2xl font-semibold tabular-nums">{{ meta?.allusions ?? '—' }}</dd>
            </div>
          </dl>
          <p class="mt-6 border-t border-night-700 pt-3 text-xs leading-relaxed text-night-500">
            原文取自維基文庫公版毛本（120 回）；標點與分段由程式整理，未經逐句人工校勘。
          </p>
        </aside>
      </div>

      <!-- 回答示例 -->
      <section class="flex flex-col gap-6">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <div class="flex flex-col gap-2">
            <p class="mono-label">EXAMPLES / 回答示例</p>
            <h2 class="text-xl font-semibold tracking-tight text-ink-900 md:text-2xl">回答長什麼樣</h2>
          </div>
          <p class="text-sm text-ink-500">每一則都附上可跳轉的原文出處。</p>
        </div>

        <div class="grid gap-x-10 gap-y-8 md:grid-cols-2">
          <article
            v-for="(example, index) in ASK_EXAMPLES"
            :key="example.question"
            class="flex flex-col border-t border-line-300 pt-5"
          >
            <p class="mono-label">
              {{ String(index + 1).padStart(2, '0') }} / 回答示例
            </p>
            <h3 class="mt-3 text-lg font-semibold leading-snug tracking-tight text-ink-900">
              {{ example.question }}
            </h3>
            <p class="mt-3 text-sm leading-relaxed text-ink-700 md:text-base">{{ example.answer }}</p>
            <div class="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-4">
              <RouterLink
                v-for="chapterNo in example.chapters"
                :key="chapterNo"
                :to="`/text/${chapterNo}`"
                class="font-mono text-xs text-seal-600 underline-offset-4 hover:underline"
              >
                第 {{ chineseNumber(chapterNo) }} 回 ↗
              </RouterLink>
              <RouterLink
                :to="`/ask/${encodeURIComponent(example.question)}`"
                class="ml-auto inline-flex items-center text-sm font-medium text-seal-600 hover:text-seal-700 max-lg:min-h-11"
              >
                看完整回答 →
              </RouterLink>
            </div>
          </article>
        </div>
      </section>

      <p class="flex flex-wrap items-center gap-1 text-sm text-ink-500">
        想先自己讀一段？到
        <RouterLink to="/explore" class="text-seal-600 underline-offset-4 hover:underline">探索</RouterLink>
        看書架、人物與典故。
      </p>
    </template>

    <!-- 問答態：對話流 + 出處聯動 -->
    <template v-else>
      <div class="flex flex-wrap items-end justify-between gap-3 border-b border-line-300 pb-4">
        <div class="flex flex-col gap-1">
          <p class="mono-label">ASK / 問答</p>
          <h1 class="page-title">問答</h1>
        </div>
        <Button variant="ghost" size="sm" @click="reset()">清空</Button>
      </div>

      <div class="grid items-start gap-6 lg:grid-cols-[minmax(420px,1fr)_360px]">
        <PaperCard variant="plain" padding="md">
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

<style scoped>
@media (min-width: 1024px) {
  .ask-hero-grid {
    grid-template-columns: minmax(0, 1fr) 360px;
  }
}

.ask-hero :deep(#ask-input) {
  min-height: 60px;
  padding: 1rem 1.1rem;
  border-color: var(--color-line-500);
  background-color: var(--color-paper-50);
  font-size: 1.0625rem;
  line-height: 1.6;
}

@media (max-width: 640px) {
  .ask-hero :deep(#ask-input) {
    min-height: 56px;
    font-size: 1rem;
  }
}
</style>
