<script setup lang="ts">
import { CalendarDays, Quote, ScrollText, Users } from '@lucide/vue';
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import AskComposer from '../components/ask/AskComposer.vue';
import Button from '../components/base/Button.vue';
import Chip from '../components/base/Chip.vue';
import EmptyState from '../components/base/EmptyState.vue';
import ErrorBanner from '../components/base/ErrorBanner.vue';
import PaperCard from '../components/base/PaperCard.vue';
import ReviewBadge from '../components/base/ReviewBadge.vue';
import ScriptText from '../components/base/ScriptText.vue';
import Skeleton from '../components/base/Skeleton.vue';
import { fetchChapter, fetchChapters } from '../lib/api.ts';
import type { ChapterSummary, ReaderPassage } from '../lib/api.ts';
import { chapterTitleBody, chineseNumber } from '../lib/format.ts';
import { useMeta } from '../lib/useMeta.ts';

const router = useRouter();
const { meta, loading, error, reload } = useMeta();

const READING_KEY = 'sg.reading';
const PRESET_QUESTIONS = [
  '關羽的性格是怎樣的？',
  '三顧茅廬是怎麼發生的？',
  '赤壁之戰前曹操有多少兵？',
  '空城計是怎麼回事？',
];

const chapters = ref<ChapterSummary[]>([]);
const readingNo = ref<number | null>(null);
const readingTitle = ref('');
const readingPassage = ref<ReaderPassage | null>(null);
const readingLoaded = ref(false);

const readingHeading = computed(() =>
  readingNo.value === null ? '三國演義' : `第 ${chineseNumber(readingNo.value)} 回　${readingTitle.value}`,
);
const readingLabel = computed(() =>
  readingNo.value === null
    ? ''
    : `第 ${chineseNumber(readingNo.value)} 回 · 第 ${readingPassage.value?.seq ?? 1} 段`,
);

/** 上次讀到第幾回（TextPage 寫入 localStorage['sg.reading']）→ 取回該回開頭做預覽。 */
async function loadReading(): Promise<void> {
  const saved = Number.parseInt(localStorage.getItem(READING_KEY) ?? '1', 10);
  const no = Number.isFinite(saved) && saved >= 1 ? saved : 1;
  readingNo.value = no;
  const summary = chapters.value.find((item) => item.no === no);
  readingTitle.value = summary === undefined ? '' : chapterTitleBody(summary.title);
  try {
    const detail = await fetchChapter(no);
    readingPassage.value = detail.passages[0] ?? null;
  } catch {
    readingPassage.value = null;
  }
  readingLoaded.value = true;
}

function ask(question: string): void {
  void router.push(`/ask/${encodeURIComponent(question)}`);
}

function readChapter(): void {
  void router.push(`/text/${readingNo.value ?? 1}`);
}

/** 尚無資料的索引卡（M4 上線）：只說明範圍，不放假資料。 */
const pendingCards = [
  {
    key: 'persons',
    title: '人物榜',
    icon: Users,
    count: computed(() => meta.value?.persons ?? 0),
    note: '30 位主要人物：字號、陣營、事蹟與出處。',
  },
  {
    key: 'allusions',
    title: '典故卡',
    icon: ScrollText,
    count: computed(() => meta.value?.allusions ?? 0),
    note: '30 則典故：出處原文與一句話說明。',
  },
  {
    key: 'timeline',
    title: '大事年表',
    icon: CalendarDays,
    count: computed(() => meta.value?.timeline ?? 0),
    note: '依回目整理的重大事件，可跳回原文。',
  },
];

onMounted(async () => {
  try {
    chapters.value = await fetchChapters();
  } catch {
    chapters.value = [];
  }
  await loadReading();
});
</script>

<template>
  <section class="flex flex-col gap-6">
    <header class="flex flex-col gap-2">
      <h1 class="font-serif text-3xl text-ink-900">書架</h1>
      <p class="text-md text-ink-700 measure-ui">
        以公版毛本原文為底：讀原文、問問題（回答一律附出處）、沿人物與典故串連。庫裡沒有的內容一律明說。
      </p>
    </header>

    <ErrorBanner v-if="error !== null" :message="error" @retry="reload" />

    <div class="grid gap-4 lg:grid-cols-3">
      <PaperCard variant="framed" padding="md" class="lg:col-span-2">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="font-serif text-lg text-ink-900">繼續閱讀</h2>
          <p v-if="readingLabel !== ''" class="text-xs text-ink-500">{{ readingLabel }}</p>
        </div>

        <Skeleton v-if="!readingLoaded" :lines="3" />
        <template v-else>
          <p class="mt-3 font-serif text-md text-ink-900">{{ readingHeading }}</p>
          <div v-if="readingPassage !== null" class="mt-2 line-clamp-4">
            <ScriptText class="font-serif text-md text-ink-700 measure-text" :text="readingPassage.text" />
          </div>
          <p v-else class="mt-2 text-sm text-ink-500">這一回的原文還沒載入，可先看目錄。</p>
          <div class="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="sm" @click="readChapter">繼續閱讀</Button>
            <RouterLink to="/text" class="text-sm text-seal-600 hover:text-seal-700 self-center">
              看目錄
            </RouterLink>
          </div>
        </template>
      </PaperCard>

      <PaperCard variant="framed" padding="md">
        <h2 class="font-serif text-lg text-ink-900">今日一句</h2>
        <div class="mt-3 flex items-start gap-2">
          <Quote :size="16" class="mt-1 shrink-0 text-gold-500" aria-hidden="true" />
          <p class="text-sm text-ink-500">
            名句庫隨 M4 的索引一起上線；上線後這裡每天輪換一句原文，並標明出自哪一回。
          </p>
        </div>
        <RouterLink to="/allusions" class="mt-3 inline-block text-sm text-seal-600 hover:text-seal-700">
          看典故與名句
        </RouterLink>
      </PaperCard>
    </div>

    <div class="grid gap-4 md:grid-cols-3">
      <PaperCard v-for="card in pendingCards" :key="card.key" variant="framed" padding="md">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <component :is="card.icon" :size="18" class="text-seal-600" aria-hidden="true" />
            <h2 class="font-serif text-lg text-ink-900">{{ card.title }}</h2>
          </div>
          <span class="font-mono text-sm text-ink-500 tabular-nums">{{ card.count.value }}</span>
        </div>
        <p class="mt-2 text-sm text-ink-500">{{ card.note }}</p>
        <div class="mt-3 flex items-center gap-2">
          <ReviewBadge :reviewed="false" />
          <span class="text-xs text-ink-500">M4 上線</span>
        </div>
      </PaperCard>
    </div>

    <PaperCard variant="framed" padding="md">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 class="font-serif text-lg text-ink-900">問一問</h2>
        <p class="text-xs text-ink-500">回答一律附出處 · 沒依據會直說</p>
      </div>
      <div class="mt-3">
        <AskComposer :disabled="false" :streaming="false" @submit="ask" />
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <Chip v-for="question in PRESET_QUESTIONS" :key="question" @click="ask(question)">
          {{ question }}
        </Chip>
      </div>
      <p class="mt-3 text-xs text-ink-500">
        目前收錄 {{ meta?.chapters ?? 120 }} 回原文{{
          meta === null ? '' : `（${meta.passages} 段）`
        }}；人物、典故、名句、年表隨 M4 上線，未上線前不顯示假資料。
      </p>
    </PaperCard>

    <EmptyState
      v-if="!loading && meta === null && error === null"
      title="無法取得資料範圍"
      description="後端 /api/meta 沒有回應，請確認服務已啟動。"
    />
  </section>
</template>
