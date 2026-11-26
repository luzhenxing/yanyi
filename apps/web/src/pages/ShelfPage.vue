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
import TimelineList from '../components/index/TimelineList.vue';
import {
  fetchAllusions,
  fetchChapter,
  fetchChapters,
  fetchPersons,
  fetchQuotes,
  fetchTimeline,
} from '../lib/api.ts';
import type {
  AllusionItem,
  ChapterSummary,
  PersonItem,
  QuoteItem,
  ReaderPassage,
  TimelineItem,
} from '../lib/api.ts';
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

/* M4 索引資料（人物 / 典故 / 年表 / 名句） */
const persons = ref<PersonItem[]>([]);
const allusions = ref<AllusionItem[]>([]);
const quotes = ref<QuoteItem[]>([]);
const timeline = ref<TimelineItem[]>([]);
const indexLoaded = ref(false);

const readingHeading = computed(() =>
  readingNo.value === null ? '三國演義' : `第 ${chineseNumber(readingNo.value)} 回　${readingTitle.value}`,
);
const readingLabel = computed(() =>
  readingNo.value === null
    ? ''
    : `第 ${chineseNumber(readingNo.value)} 回 · 第 ${readingPassage.value?.seq ?? 1} 段`,
);

/** 人物榜：名單已按出場回號排序，取前 6 位。 */
const topPersons = computed(() => persons.value.slice(0, 6));

/** 典故卡：固定取前三則（桃園結義、怒鞭督郵、溫酒斬華雄），寧可少不亂抽。 */
const topAllusions = computed(() => allusions.value.slice(0, 3));

/** 今日一句：按當天日期輪換，同一天看到同一句。 */
const todayQuote = computed(() => {
  if (quotes.value.length === 0) return null;
  const day = Math.floor(Date.now() / 86_400_000);
  return quotes.value[day % quotes.value.length] ?? null;
});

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

/** 索引資料失敗不能讓整頁掛掉：各卡片顯示 0 並保留下方說明。 */
async function loadIndex(): Promise<void> {
  const [personList, allusionList, quoteList, timelineList] = await Promise.all([
    fetchPersons().catch(() => [] as PersonItem[]),
    fetchAllusions().catch(() => [] as AllusionItem[]),
    fetchQuotes().catch(() => [] as QuoteItem[]),
    fetchTimeline().catch(() => [] as TimelineItem[]),
  ]);
  persons.value = personList;
  allusions.value = allusionList;
  quotes.value = quoteList;
  timeline.value = timelineList;
  indexLoaded.value = true;
}

function ask(question: string): void {
  void router.push(`/ask/${encodeURIComponent(question)}`);
}

function readChapter(): void {
  void router.push(`/text/${readingNo.value ?? 1}`);
}

onMounted(async () => {
  try {
    chapters.value = await fetchChapters();
  } catch {
    chapters.value = [];
  }
  await Promise.all([loadReading(), loadIndex()]);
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
            <RouterLink
              to="/text"
              class="inline-flex items-center self-center text-sm text-seal-600 hover:text-seal-700 max-lg:min-h-11"
            >
              看目錄
            </RouterLink>
          </div>
        </template>
      </PaperCard>

      <PaperCard variant="framed" padding="md" class="flex flex-col">
        <h2 class="font-serif text-lg text-ink-900">今日一句</h2>
        <div class="mt-3 flex items-start gap-2">
          <Quote :size="16" class="mt-1 shrink-0 text-gold-500" aria-hidden="true" />
          <div class="flex flex-col gap-2">
            <template v-if="todayQuote !== null">
              <p class="quote-block measure-text text-base text-ink-900">
                「<ScriptText :text="todayQuote.text" />」
              </p>
              <p class="text-xs text-ink-500"><ScriptText :text="todayQuote.fromLabel" /></p>
            </template>
            <Skeleton v-else-if="!indexLoaded" :lines="2" />
            <p v-else class="text-sm text-ink-500">名句庫還沒有資料（跑 pnpm import:seeds）。</p>
          </div>
        </div>
        <RouterLink
          to="/allusions"
          class="mt-auto inline-flex items-center pt-3 text-sm text-seal-600 hover:text-seal-700 max-lg:min-h-11"
        >
          看典故與名句
        </RouterLink>
      </PaperCard>
    </div>

    <div class="grid items-start gap-4 md:grid-cols-2">
      <PaperCard variant="framed" padding="md" class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Users :size="18" class="text-seal-600" aria-hidden="true" />
            <h2 class="font-serif text-lg text-ink-900">人物榜</h2>
          </div>
          <span class="font-mono text-sm tabular-nums text-ink-500">{{ persons.length }}</span>
        </div>

        <Skeleton v-if="!indexLoaded" :lines="4" />
        <p v-else-if="topPersons.length === 0" class="text-sm text-ink-500">
          人物索引還沒有資料（跑 pnpm import:seeds）。
        </p>
        <ul v-else class="flex flex-wrap gap-2">
          <li v-for="person in topPersons" :key="person.id">
            <RouterLink
              :to="`/persons/${person.id}`"
              class="inline-flex items-center gap-1 rounded-sm border border-line-300 bg-paper-100 px-2.5 py-1 text-sm text-ink-900 hover:bg-paper-200 max-lg:min-h-11"
            >
              <ScriptText :text="person.name" />
              <span v-if="person.zi" class="text-xs text-ink-500">字<ScriptText :text="person.zi" /></span>
            </RouterLink>
          </li>
        </ul>

        <div class="mt-auto flex flex-wrap items-center gap-3 pt-2">
          <RouterLink to="/persons" class="text-sm text-seal-600 hover:text-seal-700">看全部人物</RouterLink>
          <ReviewBadge :reviewed="false" />
        </div>
      </PaperCard>

      <PaperCard variant="framed" padding="md" class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <ScrollText :size="18" class="text-seal-600" aria-hidden="true" />
            <h2 class="font-serif text-lg text-ink-900">典故卡</h2>
          </div>
          <span class="font-mono text-sm tabular-nums text-ink-500">{{ allusions.length }}</span>
        </div>

        <Skeleton v-if="!indexLoaded" :lines="4" />
        <p v-else-if="topAllusions.length === 0" class="text-sm text-ink-500">
          典故索引還沒有資料（跑 pnpm import:seeds）。
        </p>
        <ul v-else class="flex flex-col gap-3">
          <li v-for="item in topAllusions" :key="item.id" class="flex flex-col gap-1">
            <RouterLink
              :to="`/allusions/${item.id}`"
              class="inline-flex items-center text-base text-ink-900 hover:text-seal-600 max-lg:min-h-11"
            >
              <ScriptText :text="item.name" />
            </RouterLink>
            <p class="line-clamp-2 text-sm text-ink-700"><ScriptText :text="item.meaning" /></p>
          </li>
        </ul>

        <div class="mt-auto flex flex-wrap items-center gap-3 pt-2">
          <RouterLink to="/allusions" class="text-sm text-seal-600 hover:text-seal-700">
            看全部典故
          </RouterLink>
          <ReviewBadge :reviewed="false" />
        </div>
      </PaperCard>
    </div>

    <PaperCard variant="framed" padding="md" class="flex flex-col gap-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <CalendarDays :size="18" class="text-seal-600" aria-hidden="true" />
          <h2 class="font-serif text-lg text-ink-900">大事年表</h2>
        </div>
        <span class="font-mono text-sm tabular-nums text-ink-500">{{ timeline.length }}</span>
      </div>

      <Skeleton v-if="!indexLoaded" :lines="5" />
      <p v-else-if="timeline.length === 0" class="text-sm text-ink-500">
        年表還沒有資料（跑 pnpm import:seeds）。
      </p>
      <TimelineList v-else :items="timeline" :limit="8" />
    </PaperCard>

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
        目前收錄 {{ meta?.chapters ?? 120 }} 回原文{{ meta === null ? '' : `（${meta.passages} 段）` }}、{{
          meta?.persons ?? 0
        }}
        位人物、{{ meta?.allusions ?? 0 }} 則典故、{{ meta?.quotes ?? 0 }} 句名句、{{ meta?.timeline ?? 0 }}
        條年表；索引內容標明為 AI 整理、未經人工校對。
      </p>
    </PaperCard>

    <EmptyState
      v-if="!loading && meta === null && error === null"
      title="無法取得資料範圍"
      description="後端 /api/meta 沒有回應，請確認服務已啟動。"
    />
  </section>
</template>
