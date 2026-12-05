<script setup lang="ts">
/**
 * 原文閱讀頁（設計 §8 路由 `/text/:chapter?/:passageId?`）。
 *
 * 目錄 + 閱讀區兩欄；出處定位走 URL hash（`#p12`，SourceChip 就是這樣連過來的）：
 * 捲到該段（block: center）並加 `.flash` 高亮。
 *
 * 原本還有「原文內搜尋」（`/api/search` + 命中詞高亮），依使用者 2026-11-30 的要求移除；
 * 伺服器端點與 `lib/api.ts` 的 `searchPassages()` 仍保留（未有其他呼叫者）。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ChapterCatalog from '../components/reader/ChapterCatalog.vue';
import ReaderPane from '../components/reader/ReaderPane.vue';
import ErrorBanner from '../components/base/ErrorBanner.vue';
import PaperCard from '../components/base/PaperCard.vue';
import Skeleton from '../components/base/Skeleton.vue';
import Chip from '../components/base/Chip.vue';
import { ApiError, fetchChapter, fetchChapters } from '../lib/api.ts';
import type { ChapterDetail, ChapterSummary } from '../lib/api.ts';

const route = useRoute();
const router = useRouter();

const READING_KEY = 'sg.reading';
const PLAIN_KEY = 'sg.reader.plain';
const NOTES_KEY = 'sg.reader.notes';

function readPreference(key: string, fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? fallback : saved === '1';
  } catch {
    /* 私密模式忽略 */
    return fallback;
  }
}

function writePreference(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    /* 私密模式忽略 */
  }
}

const chapters = ref<ChapterSummary[]>([]);
const detail = ref<ChapterDetail | null>(null);
const catalogError = ref<string | null>(null);
const chapterError = ref<string | null>(null);
const loadingChapter = ref(false);

const showPlain = ref(readPreference(PLAIN_KEY, false));
const showNotes = ref(readPreference(NOTES_KEY, true));

watch(showPlain, (value) => writePreference(PLAIN_KEY, value));
watch(showNotes, (value) => writePreference(NOTES_KEY, value));

const flashSeq = ref<number | null>(null);
let flashTimer: ReturnType<typeof setTimeout> | null = null;

const chapterNo = computed(() => {
  const raw = route.params['chapter'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = Number.parseInt(typeof value === 'string' ? value : '1', 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 120 ? parsed : 1;
});

const hasPrevious = computed(() => chapterNo.value > 1);
const hasNext = computed(
  () => chapterNo.value < (chapters.value.length === 0 ? 120 : chapters.value[chapters.value.length - 1]!.no),
);

function rememberReading(): void {
  try {
    localStorage.setItem(READING_KEY, String(chapterNo.value));
  } catch {
    /* 私密模式忽略 */
  }
}

async function loadCatalog(): Promise<void> {
  try {
    chapters.value = await fetchChapters();
  } catch (error) {
    catalogError.value = error instanceof ApiError ? error.message : '目錄載入失敗';
  }
}

async function loadChapter(no: number): Promise<void> {
  loadingChapter.value = true;
  chapterError.value = null;
  try {
    detail.value = await fetchChapter(no);
    rememberReading();
  } catch (error) {
    detail.value = null;
    chapterError.value = error instanceof ApiError ? error.message : '這一回載入失敗';
  } finally {
    loadingChapter.value = false;
  }
}

/**
 * URL hash `#p12` → 捲到第 12 段並閃一下。
 *
 * 兩個坑（真機走查才發現）：
 * ① 章節剛換時 DOM 還沒渲染出目標段落，必須等 `nextTick()`；只等 microtask 會捲不到。
 * ② 資料是從 API 來的，極端情況（慢網路）目標比渲染還晚，所以再加有上限的重試。
 */
async function locateFromHash(): Promise<void> {
  const matched = /^#p(\d{1,4})$/.exec(route.hash);
  if (matched === null) return;
  const seq = Number.parseInt(matched[1] ?? '0', 10);
  flashSeq.value = seq;

  await nextTick();
  let target = document.getElementById(`p${seq}`);
  for (let attempt = 0; target === null && attempt < 12; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    target = document.getElementById(`p${seq}`);
  }
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' });

  if (flashTimer !== null) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    flashSeq.value = null;
  }, 1500);
}

function go(offset: number): void {
  const next = chapterNo.value + offset;
  if (next < 1 || next > 120) return;
  void router.push(`/text/${next}`);
}

onMounted(async () => {
  await loadCatalog();
  // 沒有指定回時，接續上次讀到的地方（設計 §19「繼續閱讀」的資料來源）
  if (route.params['chapter'] === undefined) {
    let last = 1;
    try {
      const saved = Number.parseInt(localStorage.getItem(READING_KEY) ?? '1', 10);
      if (Number.isInteger(saved) && saved >= 1 && saved <= 120) last = saved;
    } catch {
      /* 私密模式忽略 */
    }
    if (last !== 1) {
      void router.replace(`/text/${last}`);
      return;
    }
  }
  await loadChapter(chapterNo.value);
  locateFromHash();
});

watch(chapterNo, async (no) => {
  await loadChapter(no);
  locateFromHash();
});

watch(
  () => route.hash,
  () => locateFromHash(),
);
</script>

<template>
  <section class="flex flex-col gap-5">
    <!-- 2026-11-30 依使用者要求移除畫面上的「原文」大標；保留給讀屏器的頁面標題 -->
    <h1 class="sr-only">原文</h1>

    <ErrorBanner v-if="catalogError !== null" :message="catalogError" @retry="loadCatalog" />

    <div class="flex flex-col gap-5 lg:flex-row lg:gap-6">
      <div class="catalog-sticky lg:shrink-0">
        <ChapterCatalog
          :chapters="chapters"
          :current="chapterNo"
          :loading="chapters.length === 0 && catalogError === null"
          @pick="(no) => router.push(`/text/${no}`)"
        />
      </div>

      <PaperCard variant="plain" padding="md" class="reader-surface min-w-0 flex-1 reader-card">
        <Skeleton v-if="loadingChapter && detail === null" :lines="6" />
        <ErrorBanner
          v-else-if="chapterError !== null"
          :message="chapterError"
          :retry-label="'重試'"
          @retry="loadChapter(chapterNo)"
        />
        <ReaderPane
          v-else-if="detail !== null"
          :detail="detail"
          :flash-seq="flashSeq"
          :show-plain="showPlain"
          :show-notes="showNotes"
          :has-previous="hasPrevious"
          :has-next="hasNext"
          @update:show-plain="(value) => (showPlain = value)"
          @update:show-notes="(value) => (showNotes = value)"
          @go="go"
        />
      </PaperCard>
    </div>

    <p class="text-sm text-ink-500">
      原文取自維基文庫公版毛本，僅做標點與段落整理；想找某段情節，可以從
      <Chip @click="router.push('/ask')">問答</Chip> 直接問。
    </p>
  </section>
</template>
