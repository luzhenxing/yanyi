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

/** 資料帶：空態封面下方的一行檔案數字。 */
const stats = computed(() => [
  { label: '回目', value: meta.value?.chapters ?? '—' },
  { label: '段落', value: meta.value?.passages ?? '—' },
  { label: '人物', value: meta.value?.persons ?? '—' },
  { label: '典故', value: meta.value?.allusions ?? '—' },
  { label: '名句', value: meta.value?.quotes ?? '—' },
  { label: '年表', value: meta.value?.timeline ?? '—' },
]);

/** 首頁目錄：四種進入方式。 */
const contents = computed(() => [
  {
    to: '/text',
    title: '原文',
    desc: '一百二十回，按回目與段落編排，附白話與夾註。',
    meta: `${meta.value?.chapters ?? '—'} 回`,
  },
  {
    to: '/persons',
    title: '人物',
    desc: '從出場回目與關係入手，讀懂每個人為什麼這樣做。',
    meta: `${meta.value?.persons ?? '—'} 人`,
  },
  {
    to: '/allusions',
    title: '典故',
    desc: '桃園結義、溫酒斬華雄，查一個詞的來歷與原文。',
    meta: `${meta.value?.allusions ?? '—'} 則`,
  },
  {
    to: '/explore',
    title: '探索',
    desc: '繼續閱讀、今日一句、人物榜與大事年表。',
    meta: '四種索引',
  },
]);
</script>

<template>
  <section class="flex flex-col gap-12 md:gap-16">
    <!-- 空態：Hero 落地頁 -->
    <template v-if="!started">
      <div class="grid gap-10 pb-10 xl:grid-cols-12 xl:gap-0 xl:pb-12">
        <div class="flex flex-col xl:col-span-8 xl:border-r xl:border-line-300 xl:pr-12">
          <div class="flex items-baseline justify-between border-b border-line-300 pb-3">
            <p class="mono-label">三國演義 · 知識庫</p>
            <p class="font-mono text-xs tabular-nums text-ink-500">VOL. 01 / 2026.12</p>
          </div>

          <h1 class="page-title page-title--hero mt-8">
            問這部書裡的<br />
            任何事。
          </h1>

          <p class="measure-ui mt-5 text-base leading-relaxed text-ink-700 md:text-md">
            人物性格、典故來歷、某段情節，都可以直接問。每則回答都附上原文出處，方便你回原文查證。
          </p>

          <div class="ask-cover mt-8 border-y border-ink-900 py-3">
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
            <div class="mt-2 flex flex-wrap gap-x-5 gap-y-2">
              <button
                v-for="question in presets"
                :key="question"
                type="button"
                class="text-left text-sm text-ink-700 underline-offset-4 transition-colors hover:text-seal-600 hover:underline"
                @click="ask(question)"
              >
                {{ question }}
              </button>
            </div>
          </div>
        </div>

        <aside class="flex flex-col xl:col-span-4 xl:pl-12">
          <p class="mono-label">開篇 / 臨江仙</p>
          <blockquote class="mt-6 border-l-2 border-seal-600 pl-5">
            <p class="font-reading text-2xl leading-relaxed text-ink-900">
              滾滾長江東逝水，<br />
              浪花淘盡英雄。
            </p>
            <cite class="mt-4 block font-mono text-xs not-italic text-ink-500">— 毛本開篇詞</cite>
          </blockquote>
          <p class="mt-8 text-sm leading-relaxed text-ink-600">
            這裡不是把原文丟給你看，而是把「這個人是誰、這句話什麼意思、這件事在哪一回」拆開回答，再把你送回原文。
          </p>
          <RouterLink
            to="/text"
            class="mt-6 inline-flex items-center text-sm font-medium text-seal-600 hover:text-seal-700"
          >
            從第一回開始讀 →
          </RouterLink>

          <div class="mt-10 border-t border-line-300 pt-4 xl:mt-auto">
            <p class="mono-label">READING / 使用方式</p>
            <ol class="mt-3 flex flex-col gap-2 text-sm text-ink-600">
              <li class="flex gap-3"><span class="font-mono text-xs text-ink-500">01</span> 問一句</li>
              <li class="flex gap-3"><span class="font-mono text-xs text-ink-500">02</span> 讀出處</li>
              <li class="flex gap-3"><span class="font-mono text-xs text-ink-500">03</span> 回原文</li>
            </ol>
          </div>
        </aside>
      </div>

      <dl class="grid grid-cols-2 border-y border-line-300 md:grid-cols-3 lg:grid-cols-6">
        <div
          v-for="item in stats"
          :key="item.label"
          class="border-l border-t border-line-300 px-4 py-5 first:border-l-0"
        >
          <dt class="mono-label">{{ item.label }}</dt>
          <dd class="mt-2 text-2xl font-semibold tabular-nums text-ink-900">{{ item.value }}</dd>
        </div>
      </dl>

      <section class="mt-12">
        <div class="flex flex-wrap items-baseline justify-between gap-2 px-6 md:px-8">
          <p class="mono-label">CONTENTS / 目錄</p>
          <p class="text-sm text-ink-500">四種讀法，同一套原文。</p>
        </div>
        <ol class="mt-4 border-t border-ink-900">
          <li v-for="(entry, index) in contents" :key="entry.to">
            <RouterLink
              :to="entry.to"
              class="group grid gap-3 border-b border-line-300 px-6 py-5 transition-colors hover:bg-paper-100 md:grid-cols-12 md:items-center md:gap-4 md:px-8"
            >
              <span class="font-mono text-xs tabular-nums text-ink-500 md:col-span-1">
                {{ String(index + 1).padStart(2, '0') }}
              </span>
              <div class="md:col-span-7">
                <h2 class="text-xl font-semibold tracking-tight text-ink-900 group-hover:text-seal-600">
                  {{ entry.title }}
                </h2>
                <p class="mt-1 text-sm leading-relaxed text-ink-600">{{ entry.desc }}</p>
              </div>
              <span class="hidden font-mono text-xs text-ink-500 md:col-span-3 md:block">{{ entry.meta }}</span>
              <span class="hidden text-right font-mono text-sm text-ink-400 md:col-span-1 md:block" aria-hidden="true">
                →
              </span>
            </RouterLink>
          </li>
        </ol>
      </section>

      <section class="mt-12 grid gap-8 lg:grid-cols-4">
        <div class="lg:col-span-1">
          <p class="mono-label">EXAMPLES / 回答示例</p>
          <h2 class="mt-3 text-2xl font-semibold tracking-tight text-ink-900">回答長什麼樣</h2>
          <p class="mt-3 text-sm leading-relaxed text-ink-500">每一則都附上可跳轉的原文出處。</p>
        </div>

        <div class="grid gap-x-10 gap-y-8 md:grid-cols-2 lg:col-span-3">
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
.ask-cover :deep(#ask-input) {
  min-height: 3.5rem;
  padding: 0.75rem 0;
  border: 0;
  border-bottom: 1px solid var(--color-ink-900);
  border-radius: 0;
  background-color: transparent;
  font-size: 1.5rem;
  line-height: 1.4;
}

.ask-cover :deep(#ask-input:focus) {
  border-bottom-color: var(--color-seal-600);
}

@media (max-width: 640px) {
  .ask-cover :deep(#ask-input) {
    min-height: 3rem;
    padding: 0.5rem 0;
    font-size: 1.125rem;
  }
}
</style>
