<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import Button from '../components/base/Button.vue';
import Chip from '../components/base/Chip.vue';
import EmptyState from '../components/base/EmptyState.vue';
import ErrorBanner from '../components/base/ErrorBanner.vue';
import PaperCard from '../components/base/PaperCard.vue';
import ReviewBadge from '../components/base/ReviewBadge.vue';
import ScriptText from '../components/base/ScriptText.vue';
import SectionHeader from '../components/base/SectionHeader.vue';
import Skeleton from '../components/base/Skeleton.vue';
import PersonCard from '../components/index/PersonCard.vue';
import { ApiError, fetchPerson, fetchPersons } from '../lib/api.ts';
import type { PersonDetail, PersonItem } from '../lib/api.ts';
import { chineseNumber } from '../lib/format.ts';

const route = useRoute();
const router = useRouter();

const persons = ref<PersonItem[]>([]);
const detail = ref<PersonDetail | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const errorCode = ref('');

const personId = computed(() => {
  const raw = route.params['id'];
  return typeof raw === 'string' && raw !== '' ? raw : null;
});

const CAMPS = [
  { key: '蜀', label: '蜀漢' },
  { key: '魏', label: '曹魏' },
  { key: '吳', label: '東吳' },
  { key: '其他', label: '其他' },
] as const;

const grouped = computed(() =>
  CAMPS.map((camp) => ({
    ...camp,
    items: persons.value.filter((person) => (person.camp ?? '其他') === camp.key),
  })).filter((group) => group.items.length > 0),
);

const chapterRange = computed(() => {
  const person = detail.value?.person;
  if (person === undefined || person.firstChapter === null) return '';
  const first = `第${chineseNumber(person.firstChapter)}回`;
  if (person.lastChapter === null || person.lastChapter === person.firstChapter) return first;
  return `${first}–第${chineseNumber(person.lastChapter)}回`;
});

const questions = computed(() => {
  const name = detail.value?.person.name;
  if (name === undefined) return [];
  return [`${name}的性格是怎樣的？`, `${name}有哪些著名事蹟？`, `${name}最後是怎麼死的？`];
});

function describe(err: unknown): void {
  error.value = err instanceof ApiError ? err.message : '載入失敗，請稍後再試';
  errorCode.value = err instanceof ApiError ? err.code : '';
}

async function loadList(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    persons.value = await fetchPersons();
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
    detail.value = await fetchPerson(id);
  } catch (err) {
    describe(err);
  } finally {
    loading.value = false;
  }
}

function sync(): void {
  const id = personId.value;
  if (id === null) {
    detail.value = null;
    void loadList();
    return;
  }
  void loadDetail(id);
}

onMounted(sync);
watch(personId, sync);
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-3">
      <p class="mono-label">INDEX / 人物</p>
      <h1 class="page-title">人物</h1>
      <span class="rule-seal" aria-hidden="true"></span>
      <!-- 頁面導語：不加 measure 限寬，讓它在寬螢幕上保持一行（2026-12-04 使用者要求） -->
      <p class="text-base text-ink-700">
        收錄 30 位主要人物：字號、陣營、出場回目、事蹟與關係。每張檔案都標明整理狀態。
      </p>
    </header>

    <ErrorBanner v-if="error" :message="error" :code="errorCode" @retry="sync" />

    <template v-if="personId === null">
      <Skeleton v-if="loading" :lines="6" height="lg" />

      <template v-else-if="!error">
        <EmptyState
          v-if="persons.length === 0"
          title="人物索引還沒有資料"
          description="請先執行 pnpm import:seeds 把 data/seeds/persons.yaml 寫進資料庫。"
        />

        <div v-for="group in grouped" :key="group.key" class="flex flex-col gap-3">
          <SectionHeader>
            {{ group.label }}
            <template #meta>{{ group.items.length }} 人</template>
          </SectionHeader>
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <PersonCard v-for="person in group.items" :key="person.id" :person="person" />
          </div>
        </div>
      </template>
    </template>

    <template v-else>
      <Button variant="ghost" size="sm" class="self-start" @click="router.push('/persons')">
        ← 全部人物
      </Button>

      <Skeleton v-if="loading" :lines="8" height="lg" />

      <EmptyState
        v-else-if="detail === null && !error"
        title="找不到這位人物"
        description="連結可能已經失效，或這位人物不在目前的 30 人名單裡。"
      />

      <template v-else-if="detail !== null">
        <PaperCard variant="framed" padding="md" class="flex flex-col gap-4">
          <header class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 class="font-serif text-2xl text-ink-900">
              <ScriptText :text="detail.person.name" />
            </h2>
            <span v-if="detail.person.zi" class="text-base text-ink-700">
              字<ScriptText :text="detail.person.zi" />
            </span>
            <span v-if="detail.person.alias" class="text-sm text-ink-500">
              別稱：<ScriptText :text="detail.person.alias" />
            </span>
            <span v-if="chapterRange" class="ml-auto text-sm tabular-nums text-ink-500">{{
              chapterRange
            }}</span>
          </header>

          <p class="measure-text text-md text-ink-900">
            <ScriptText :text="detail.person.summary" />
          </p>

          <section v-if="detail.person.deeds.length > 0" class="flex flex-col gap-2">
            <h3 class="font-serif text-base text-ink-900">事蹟</h3>
            <ul class="flex flex-col gap-1">
              <li v-for="deed in detail.person.deeds" :key="deed" class="flex gap-2 text-base text-ink-700">
                <span class="text-gold-500" aria-hidden="true">·</span>
                <ScriptText :text="deed" />
              </li>
            </ul>
          </section>

          <ReviewBadge :reviewed="detail.person.reviewed === 1" />
        </PaperCard>

        <PaperCard variant="plain" padding="md" class="flex flex-col gap-3">
          <h3 class="font-serif text-lg text-ink-900">關係</h3>
          <p v-if="detail.relations.length === 0" class="text-sm text-ink-500">種子檔未登記關係。</p>
          <div v-else class="flex flex-wrap gap-2">
            <template v-for="relation in detail.relations" :key="`${relation.name}-${relation.type}`">
              <RouterLink
                v-if="relation.personRef"
                :to="`/persons/${relation.personRef}`"
                class="inline-flex items-center gap-1 rounded-sm border border-line-300 bg-paper-100 px-2.5 py-1 text-sm text-ink-900 hover:bg-paper-200 max-lg:min-h-11"
              >
                <ScriptText :text="relation.name" />
                <span class="text-xs text-ink-500"><ScriptText :text="relation.type" /></span>
              </RouterLink>
              <Chip v-else variant="static">
                <ScriptText :text="relation.name" />
                <span class="ml-1 text-xs text-ink-500"><ScriptText :text="relation.type" /></span>
              </Chip>
            </template>
          </div>
        </PaperCard>

        <PaperCard variant="plain" padding="md" class="flex flex-col gap-3">
          <SectionHeader>
            出場段落
            <template #meta>{{ detail.passages.length }} 段</template>
          </SectionHeader>
          <p v-if="detail.passages.length === 0" class="text-sm text-ink-500">
            沒有在原文中比對到這位人物的段落。
          </p>
          <p v-else-if="detail.passages.length >= 60" class="text-xs text-ink-500">
            出場次數較多，這裡只列前 60 段（依回號排序）；想知道其餘出處可以直接問答。
          </p>
          <ul v-else class="flex flex-col gap-3">
            <li
              v-for="passage in detail.passages"
              :key="passage.passageId"
              class="flex flex-col gap-1 border-b border-line-200 pb-3 last:border-b-0 last:pb-0"
            >
              <RouterLink
                :to="`/text/${passage.chapterNo}#p${passage.seq}`"
                class="text-sm text-seal-600 hover:text-seal-700"
              >
                第{{ chineseNumber(passage.chapterNo) }}回 · 第{{ passage.seq }}段 ↗
              </RouterLink>
              <p class="measure-text text-base text-ink-900">
                <ScriptText :text="passage.excerpt" />
              </p>
            </li>
          </ul>
        </PaperCard>

        <PaperCard variant="inset" padding="md" class="flex flex-col gap-3">
          <h3 class="font-serif text-lg text-ink-900">相關提問</h3>
          <div class="flex flex-wrap gap-2">
            <Chip
              v-for="question in questions"
              :key="question"
              @click="router.push(`/ask/${encodeURIComponent(question)}`)"
            >
              <ScriptText :text="question" />
            </Chip>
          </div>
          <p class="text-xs text-ink-500">回答會附上原文出處。</p>
        </PaperCard>
      </template>
    </template>
  </section>
</template>
