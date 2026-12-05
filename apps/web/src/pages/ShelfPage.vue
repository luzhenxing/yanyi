<script setup lang="ts">
/**
 * 探索頁（原「書架」，2026-11-30 產品調整）。
 *
 * 為什麼改名與瘦身：問答搬到首頁之後，這裡不再需要承擔「首頁」的職責，
 * 改成純粹的探索入口——回答「我還能從哪裡開始讀」。
 * 移除的內容：問一問大輸入框（已在首頁）、問答示例（已在首頁的「回答示例」）；
 * 保留的內容：繼續閱讀、今日一句、人物榜、典故卡、大事年表。
 *
 * 路由從 `/` 移到 `/explore`；導覽標籤由「書架」改為「探索」。
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from '../components/base/Button.vue';
import Chip from '../components/base/Chip.vue';
import EmptyState from '../components/base/EmptyState.vue';
import ErrorBanner from '../components/base/ErrorBanner.vue';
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

/** 人物榜：名單已按出場回號排序，取前 3 位（與典故卡條數對稱）。 */
const topPersons = computed(() => persons.value.slice(0, 3));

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

function readChapter(): void {
  void router.push(`/text/${readingNo.value ?? 1}`);
}

/** 「問這一句」：沿用典故／名句頁的入口格式，跳去首頁問答。 */
function askQuote(): void {
  const quote = todayQuote.value;
  if (quote === null) return;
  void router.push(`/ask/${encodeURIComponent(`「${quote.text}」是什麼意思？`)}`);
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
  <section class="flex flex-col gap-10">
    <header class="grid gap-6 border-b border-line-300 pb-8 lg:grid-cols-4 lg:items-end">
      <div class="lg:col-span-3">
        <p class="mono-label">INDEX / 探索</p>
        <h1 class="page-title">探索</h1>
        <p class="mt-4 max-w-3xl text-md leading-relaxed text-ink-700">
          以公版毛本原文為底：從上次讀到的地方接著讀，或沿人物、典故與年表逛進這部書。有問題也可以直接問。
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-3 lg:justify-end">
        <span class="font-mono text-xs tabular-nums text-ink-500">
          {{ meta?.chapters ?? '—' }} 回 · {{ meta?.passages ?? '—' }} 段
        </span>
        <ReviewBadge :reviewed="false" />
      </div>
    </header>

    <ErrorBanner v-if="error !== null" :message="error" @retry="reload" />

    <div class="grid gap-10 xl:grid-cols-4">
      <aside class="order-2 flex flex-col gap-8 xl:order-1 xl:col-span-1">
        <section>
          <p class="mono-label">QUOTE / 今日一句</p>
          <blockquote class="mt-4">
            <template v-if="todayQuote !== null">
              <p class="quote-block font-reading text-xl leading-relaxed text-ink-900">
                「<ScriptText :text="todayQuote.text" />」
              </p>
              <p v-if="todayQuote.meaning !== null" class="mt-3 text-sm leading-relaxed text-ink-600">
                <ScriptText :text="todayQuote.meaning" />
              </p>
              <p class="mt-2 text-xs text-ink-500"><ScriptText :text="todayQuote.fromLabel" /></p>
            </template>
            <Skeleton v-else-if="!indexLoaded" :lines="2" />
            <p v-else class="text-sm text-ink-500">名句庫還沒有資料（跑 pnpm import:seeds）。</p>
          </blockquote>
          <div class="mt-4 flex flex-wrap items-center gap-3">
            <Chip v-if="todayQuote !== null" variant="action" @click="askQuote">問這一句</Chip>
            <RouterLink to="/allusions" class="text-sm text-seal-600 hover:text-seal-700">
              看典故與名句 →
            </RouterLink>
          </div>
        </section>

        <section class="border-t border-line-300 pt-5">
          <p class="mono-label">START / 從這裡開始</p>
          <p class="mt-2 text-sm leading-relaxed text-ink-500">
            第一次來，可以先看回目，或從人物與典故跳著讀。
          </p>
          <RouterLink to="/text" class="mt-3 inline-flex text-sm font-medium text-seal-600 hover:text-seal-700">
            看 120 回目錄 →
          </RouterLink>
        </section>
      </aside>

      <div class="order-1 border-t border-ink-900 xl:order-2 xl:col-span-3">
        <article class="grid gap-4 border-b border-line-300 px-6 py-6 md:grid-cols-12 md:px-8">
          <span class="font-mono text-xs tabular-nums text-ink-500 md:col-span-1">01</span>
          <div class="md:col-span-7">
            <h2 class="text-xl font-semibold tracking-tight text-ink-900">繼續閱讀</h2>
            <Skeleton v-if="!readingLoaded" :lines="3" />
            <template v-else>
              <p class="mt-2 font-reading text-lg text-ink-900">{{ readingHeading }}</p>
              <div v-if="readingPassage !== null" class="mt-2 line-clamp-3">
                <ScriptText
                  class="font-reading text-base leading-relaxed text-ink-600"
                  :text="readingPassage.text"
                />
              </div>
              <p v-else class="mt-2 text-sm text-ink-500">這一回的原文還沒載入，可先看目錄。</p>
            </template>
          </div>
          <div class="flex flex-col items-start gap-3 md:col-span-4 md:items-end">
            <p v-if="readingLabel !== ''" class="font-mono text-xs text-ink-500">{{ readingLabel }}</p>
            <Button variant="primary" size="sm" @click="readChapter">繼續閱讀</Button>
            <RouterLink to="/text" class="text-sm text-seal-600 hover:text-seal-700">看目錄 →</RouterLink>
          </div>
        </article>

        <article class="grid gap-4 border-b border-line-300 px-6 py-6 md:grid-cols-12 md:px-8">
          <span class="font-mono text-xs tabular-nums text-ink-500 md:col-span-1">02</span>
          <div class="md:col-span-7">
            <div class="flex items-baseline justify-between gap-3">
              <h2 class="text-xl font-semibold tracking-tight text-ink-900">人物</h2>
              <span class="font-mono text-sm tabular-nums text-ink-500">{{ persons.length }}</span>
            </div>
            <p class="mt-1 text-sm leading-relaxed text-ink-500">從出場回目與關係入手，先認識最常被問到的人。</p>
            <Skeleton v-if="!indexLoaded" :lines="2" />
            <ul v-else-if="topPersons.length > 0" class="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              <li v-for="person in topPersons" :key="person.id">
                <RouterLink
                  :to="`/persons/${person.id}`"
                  class="inline-flex items-baseline gap-1 text-base text-ink-900 hover:text-seal-600 max-lg:min-h-11"
                >
                  <ScriptText :text="person.name" />
                  <span v-if="person.zi" class="text-xs text-ink-500">字<ScriptText :text="person.zi" /></span>
                </RouterLink>
              </li>
            </ul>
            <p v-else class="mt-3 text-sm text-ink-500">人物索引還沒有資料（跑 pnpm import:seeds）。</p>
          </div>
          <div class="flex flex-col items-start gap-2 md:col-span-4 md:items-end">
            <RouterLink to="/persons" class="text-sm text-seal-600 hover:text-seal-700">看全部人物 →</RouterLink>
            <ReviewBadge :reviewed="false" />
          </div>
        </article>

        <article class="grid gap-4 border-b border-line-300 px-6 py-6 md:grid-cols-12 md:px-8">
          <span class="font-mono text-xs tabular-nums text-ink-500 md:col-span-1">03</span>
          <div class="md:col-span-7">
            <div class="flex items-baseline justify-between gap-3">
              <h2 class="text-xl font-semibold tracking-tight text-ink-900">典故</h2>
              <span class="font-mono text-sm tabular-nums text-ink-500">{{ allusions.length }}</span>
            </div>
            <p class="mt-1 text-sm leading-relaxed text-ink-500">從一句成語回到原文，看它在書裡第一次出現的樣子。</p>
            <Skeleton v-if="!indexLoaded" :lines="2" />
            <ul v-else-if="topAllusions.length > 0" class="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              <li v-for="item in topAllusions" :key="item.id">
                <RouterLink
                  :to="`/allusions/${item.id}`"
                  class="inline-flex items-center text-base text-ink-900 hover:text-seal-600 max-lg:min-h-11"
                >
                  <ScriptText :text="item.name" />
                </RouterLink>
              </li>
            </ul>
            <p v-else class="mt-3 text-sm text-ink-500">典故索引還沒有資料（跑 pnpm import:seeds）。</p>
          </div>
          <div class="flex flex-col items-start gap-2 md:col-span-4 md:items-end">
            <RouterLink to="/allusions" class="text-sm text-seal-600 hover:text-seal-700">看全部典故 →</RouterLink>
            <ReviewBadge :reviewed="false" />
          </div>
        </article>

        <article class="grid gap-4 border-b border-line-300 px-6 py-6 md:grid-cols-12 md:px-8">
          <span class="font-mono text-xs tabular-nums text-ink-500 md:col-span-1">04</span>
          <div class="md:col-span-11">
            <div class="flex items-baseline justify-between gap-3">
              <h2 class="text-xl font-semibold tracking-tight text-ink-900">大事年表</h2>
              <span class="font-mono text-sm tabular-nums text-ink-500">{{ timeline.length }}</span>
            </div>
            <p class="mt-1 text-sm leading-relaxed text-ink-500">把人物與事件放回時間軸，看哪一年發生了什麼。</p>
            <Skeleton v-if="!indexLoaded" :lines="3" />
            <p v-else-if="timeline.length === 0" class="mt-3 text-sm text-ink-500">
              年表還沒有資料（跑 pnpm import:seeds）。
            </p>
            <TimelineList v-else class="mt-4" :items="timeline" :limit="6" />
          </div>
        </article>
      </div>
    </div>

    <EmptyState
      v-if="!loading && meta === null && error === null"
      title="無法取得資料範圍"
      description="後端 /api/meta 沒有回應，請確認服務已啟動。"
    />
  </section>
</template>
