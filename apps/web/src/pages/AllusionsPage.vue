<script setup lang="ts">
import { onMounted, ref, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import Button from '../components/base/Button.vue';
import Chip from '../components/base/Chip.vue';
import EmptyState from '../components/base/EmptyState.vue';
import ErrorBanner from '../components/base/ErrorBanner.vue';
import PaperCard from '../components/base/PaperCard.vue';
import ReviewBadge from '../components/base/ReviewBadge.vue';
import ScriptText from '../components/base/ScriptText.vue';
import SectionHeader from '../components/base/SectionHeader.vue';
import SegmentedControl from '../components/base/SegmentedControl.vue';
import Skeleton from '../components/base/Skeleton.vue';
import { ApiError, fetchAllusion, fetchAllusions, fetchQuotes } from '../lib/api.ts';
import type { AllusionItem, QuoteItem } from '../lib/api.ts';
import { chapterFromPassageId, chineseNumber, passageSeq } from '../lib/format.ts';

const route = useRoute();
const router = useRouter();

const allusions = ref<AllusionItem[]>([]);
const quotes = ref<QuoteItem[]>([]);
const detail = ref<AllusionItem | null>(null);
const tab = ref<'allusion' | 'quote'>('allusion');
const loading = ref(true);
const error = ref<string | null>(null);
const errorCode = ref('');

const TABS = [
  { value: 'allusion', label: '典故' },
  { value: 'quote', label: '名句' },
];

const allusionId = computed(() => {
  const raw = route.params['id'];
  return typeof raw === 'string' && raw !== '' ? raw : null;
});

function chapterLabel(item: AllusionItem): string {
  const from = item.chapterFrom;
  if (from === null) return '';
  const to = item.chapterTo;
  if (to === null || to === from) return `第${chineseNumber(from)}回`;
  return `第${chineseNumber(from)}–${chineseNumber(to)}回`;
}

/** 出處段落的原文連結（/text/{回}#p{段}）。 */
function passageLink(passageId: string): string {
  return `/text/${chapterFromPassageId(passageId)}#p${passageSeq(passageId)}`;
}

function describe(err: unknown): void {
  error.value = err instanceof ApiError ? err.message : '載入失敗，請稍後再試';
  errorCode.value = err instanceof ApiError ? err.code : '';
}

async function loadAll(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const [allusionList, quoteList] = await Promise.all([fetchAllusions(), fetchQuotes()]);
    allusions.value = allusionList;
    quotes.value = quoteList;
  } catch (err) {
    describe(err);
  } finally {
    loading.value = false;
  }
}

async function loadDetail(id: string): Promise<void> {
  loading.value = true;
  error.value = null;
  detail.value = null;
  try {
    detail.value = await fetchAllusion(id);
  } catch (err) {
    describe(err);
  } finally {
    loading.value = false;
  }
}

function sync(): void {
  const id = allusionId.value;
  if (id === null) {
    detail.value = null;
    void loadAll();
    return;
  }
  void loadDetail(id);
}

onMounted(sync);
watch(allusionId, sync);
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-3">
      <p class="mono-label">INDEX / 典故與名句</p>
      <h1 class="page-title">典故 · 名句</h1>
      <span class="rule-seal" aria-hidden="true"></span>
      <!-- 頁面導語：不加 measure 限寬，讓它在寬螢幕上保持一行（2026-12-04 使用者要求） -->
      <p class="text-base text-ink-700">
        30 則典故與書中名句，每則都附原文與出處回目；引文逐字取自 120 回原文。
      </p>
    </header>

    <ErrorBanner v-if="error" :message="error" :code="errorCode" @retry="sync" />

    <template v-if="allusionId === null">
      <SegmentedControl v-model="tab" :items="TABS" ariaLabel="典故或名句" />

      <Skeleton v-if="loading" :lines="6" height="lg" />

      <template v-else-if="tab === 'allusion'">
        <EmptyState
          v-if="allusions.length === 0"
          title="典故索引還沒有資料"
          description="請先執行 pnpm import:seeds 把 data/seeds/allusions.yaml 寫進資料庫。"
        />
        <div v-else class="grid gap-3 md:grid-cols-2">
          <PaperCard
            v-for="item in allusions"
            :key="item.id"
            variant="plain"
            padding="md"
            class="flex flex-col gap-2"
          >
            <header class="flex flex-wrap items-baseline gap-2">
              <h2 class="font-serif text-lg text-ink-900">
                <RouterLink
                  :to="`/allusions/${item.id}`"
                  class="inline-flex items-center hover:text-seal-600 max-lg:min-h-11"
                >
                  <ScriptText :text="item.name" />
                </RouterLink>
              </h2>
              <span v-if="chapterLabel(item)" class="ml-auto text-xs tabular-nums text-ink-500">{{
                chapterLabel(item)
              }}</span>
            </header>
            <blockquote class="quote-block text-base text-ink-900">
              「<ScriptText :text="item.text" />」
            </blockquote>
            <p class="text-sm text-ink-700"><ScriptText :text="item.meaning" /></p>
            <p v-if="item.passageId" class="text-xs text-ink-500">
              <RouterLink
                :to="passageLink(item.passageId)"
                class="inline-flex items-center text-seal-600 hover:text-seal-700 max-lg:min-h-11"
              >
                跳到原文 ↗
              </RouterLink>
            </p>
          </PaperCard>
        </div>
      </template>

      <template v-else>
        <EmptyState
          v-if="quotes.length === 0"
          title="名句還沒有資料"
          description="請先執行 pnpm import:seeds 把 data/seeds/quotes.yaml 寫進資料庫。"
        />
        <PaperCard v-else variant="plain" padding="md" class="flex flex-col gap-4">
          <ul class="flex flex-col gap-4">
            <li
              v-for="quote in quotes"
              :key="quote.id"
              class="flex flex-col gap-2 border-b border-line-200 pb-4 last:border-b-0 last:pb-0"
            >
              <blockquote class="quote-block measure-text text-md text-ink-900">
                「<ScriptText :text="quote.text" />」
              </blockquote>
              <div class="flex flex-wrap items-baseline gap-3">
                <span class="text-sm text-ink-500"><ScriptText :text="quote.fromLabel" /></span>
                <RouterLink
                  v-if="quote.passageId"
                  :to="passageLink(quote.passageId)"
                  class="inline-flex items-center text-sm text-seal-600 hover:text-seal-700 max-lg:min-h-11"
                >
                  跳到原文 ↗
                </RouterLink>
                <Chip
                  variant="action"
                  @click="router.push(`/ask/${encodeURIComponent(`「${quote.text}」是什麼意思？`)}`)"
                >
                  問這一句
                </Chip>
              </div>
              <p v-if="quote.meaning" class="text-sm text-ink-700">
                <ScriptText :text="quote.meaning" />
              </p>
            </li>
          </ul>
        </PaperCard>
      </template>
    </template>

    <template v-else>
      <Button variant="ghost" size="sm" class="self-start" @click="router.push('/allusions')">
        ← 全部典故
      </Button>

      <Skeleton v-if="loading" :lines="6" height="lg" />

      <EmptyState
        v-else-if="detail === null && !error"
        title="找不到這則典故"
        description="連結可能已經失效，或這則典故不在目前的 30 則名單裡。"
      />

      <template v-else-if="detail !== null">
        <PaperCard variant="framed" padding="md" class="flex flex-col gap-3">
          <header class="flex flex-wrap items-baseline gap-2">
            <h2 class="font-serif text-2xl text-ink-900"><ScriptText :text="detail.name" /></h2>
            <span v-if="chapterLabel(detail)" class="ml-auto text-sm tabular-nums text-ink-500">{{
              chapterLabel(detail)
            }}</span>
          </header>
          <blockquote class="quote-block measure-text text-md text-ink-900">
            「<ScriptText :text="detail.text" />」
          </blockquote>
          <p class="measure-text text-base text-ink-700"><ScriptText :text="detail.meaning" /></p>
          <div class="flex flex-wrap items-center gap-3">
            <RouterLink
              v-if="detail.passageId"
              :to="passageLink(detail.passageId)"
              class="inline-flex items-center text-sm text-seal-600 hover:text-seal-700 max-lg:min-h-11"
            >
              跳到原文 ↗
            </RouterLink>
            <Chip
              variant="action"
              @click="router.push(`/ask/${encodeURIComponent(`${detail?.name ?? ''}是怎麼回事？`)}`)"
            >
              問這一則
            </Chip>
          </div>
          <ReviewBadge :reviewed="detail.reviewed === 1" />
        </PaperCard>
      </template>
    </template>
  </section>
</template>
