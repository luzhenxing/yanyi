<script setup lang="ts">
/**
 * 原文閱讀頁（設計 §8 路由 `/text/:chapter?/:passageId?`）。
 *
 * 目錄 + 閱讀區兩欄；出處定位走 URL hash（`#p12`，SourceChip 就是這樣連過來的）：
 * 捲到該段（block: center）並加 `.flash` 高亮。
 * 原文內搜尋（`/api/search`）結果可直接跳到對應回與段落，並把命中詞標出來。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ChapterCatalog from '../components/reader/ChapterCatalog.vue';
import ReaderPane from '../components/reader/ReaderPane.vue';
import ErrorBanner from '../components/base/ErrorBanner.vue';
import PaperCard from '../components/base/PaperCard.vue';
import SearchField from '../components/base/SearchField.vue';
import Skeleton from '../components/base/Skeleton.vue';
import Chip from '../components/base/Chip.vue';
import { ApiError, fetchChapter, fetchChapters, searchPassages } from '../lib/api.ts';
import type { ChapterDetail, ChapterSummary, PassageSearchResult } from '../lib/api.ts';
import { useScript } from '../lib/script.ts';

const route = useRoute();
const router = useRouter();
const { display } = useScript();

const READING_KEY = 'sg.reading';

const chapters = ref<ChapterSummary[]>([]);
const detail = ref<ChapterDetail | null>(null);
const catalogError = ref<string | null>(null);
const chapterError = ref<string | null>(null);
const loadingChapter = ref(false);

const showPlain = ref(false);
const showNotes = ref(true);

const flashSeq = ref<number | null>(null);
let flashTimer: ReturnType<typeof setTimeout> | null = null;

/* 原文內搜尋 */
const query = ref('');
const searching = ref(false);
const searchResults = ref<PassageSearchResult[]>([]);
const searchError = ref<string | null>(null);
const terms = ref<string[]>([]);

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

async function runSearch(value: string): Promise<void> {
  query.value = value;
  if (value === '') {
    searchResults.value = [];
    searchError.value = null;
    return;
  }
  searching.value = true;
  searchError.value = null;
  try {
    const response = await searchPassages(value, { limit: 20 });
    searchResults.value = response.results;
  } catch (error) {
    searchResults.value = [];
    searchError.value = error instanceof ApiError ? error.message : '搜尋失敗';
  } finally {
    searching.value = false;
  }
}

/** 跳到搜尋結果：指定回與段落，並帶上查詢詞以便高亮 */
function jumpTo(result: PassageSearchResult): void {
  terms.value = query.value === '' ? [] : [query.value];
  void router.push({ path: `/text/${result.chapterNo}`, hash: `#p${result.seq}`, query: { q: query.value } });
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

watch(
  () => route.query['q'],
  (value) => {
    const text = Array.isArray(value) ? value[0] : value;
    if (typeof text === 'string' && text !== '') terms.value = [text];
  },
);
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-3">
      <h1 class="font-serif text-2xl text-ink-900">原文</h1>
      <div class="measure-ui">
        <SearchField
          v-model="query"
          label="原文內搜尋"
          placeholder="例：桃園豪傑、董卓、華容道"
          :loading="searching"
          @search="runSearch"
        />
        <div v-if="searchError !== null" class="mt-2">
          <ErrorBanner :message="searchError" @retry="runSearch(query)" />
        </div>
        <div v-else-if="query !== ''" class="mt-2 rounded-xs border border-line-300 bg-paper-50 p-3">
          <p class="mb-2 text-sm text-ink-500">
            <template v-if="searching">搜尋中…</template>
            <template v-else>找到 {{ searchResults.length }} 段</template>
          </p>
          <ul v-if="searchResults.length > 0" class="flex flex-col gap-2">
            <li v-for="result in searchResults" :key="result.chunkId">
              <button
                type="button"
                class="w-full rounded-xs px-2 py-1.5 text-left transition-colors dur-fast hover:bg-paper-200 max-lg:min-h-11"
                @click="jumpTo(result)"
              >
                <span class="font-kai text-sm text-seal-600">{{ display(result.label) }}</span>
                <span class="ml-2 text-base text-ink-700">{{ display(result.excerpt) }}</span>
              </button>
            </li>
          </ul>
          <p v-else-if="!searching" class="text-base text-ink-500">
            沒有命中；試試更短或更常見的字詞（兩個字以上才搜得到）。
          </p>
        </div>
      </div>
    </header>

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

      <PaperCard variant="plain" padding="md" class="min-w-0 flex-1 reader-card">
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
          :terms="terms"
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
      原文取自維基文庫公版毛本，僅做標點與段落整理；可用上方搜尋框查關鍵詞，或從
      <Chip @click="router.push('/ask')">問答</Chip> 直接發問。
    </p>
  </section>
</template>
