<script setup lang="ts">
/**
 * 閱讀區（設計系統 §7.4、§8.3）：天頭（回目，上下金線）→ 工具列 → 段落列表 → 地腳。
 * 內文用 font-serif text-md、行長 .measure-text（35–40 全角字）、段落間距 space-y-4；不做豎排。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ChapterDetail } from '../../lib/api.ts';
import { chapterTitleBody } from '../../lib/format.ts';
import { useScript } from '../../lib/script.ts';
import GoldRule from '../base/GoldRule.vue';
import Seal from '../base/Seal.vue';
import PassageBlock from './PassageBlock.vue';
import ReaderToolbar from './ReaderToolbar.vue';

const props = defineProps<{
  detail: ChapterDetail;
  flashSeq: number | null;
  showPlain: boolean;
  showNotes: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
}>();

const emit = defineEmits<{
  'update:showPlain': [value: boolean];
  'update:showNotes': [value: boolean];
  go: [offset: number];
}>();

const { display } = useScript();
const plainAvailable = computed(() =>
  props.detail.passages.some((passage) => passage.plain !== null && passage.plain !== ''),
);
const reviewedCount = computed(
  () => props.detail.passages.filter((passage) => passage.plainReviewed === 1).length,
);

/**
 * 工具列是否已黏在站點 header 下方：哨兵 div 就貼在工具列前方，它的頂端越過 header 高度即代表黏住
 * （header 高度由 SiteHeader 寫進 --site-header-h）。黏住時工具列淡入實心底與下緣線，見 ReaderToolbar。
 */
const sentinel = ref<HTMLElement | null>(null);
const stuck = ref(false);

function updateStuck(): void {
  const element = sentinel.value;
  if (element === null) return;
  const headerHeight = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue('--site-header-h'),
  );
  const limit = Number.isFinite(headerHeight) ? headerHeight : 0;
  stuck.value = element.getBoundingClientRect().top <= limit + 0.5;
}

onMounted(() => {
  window.addEventListener('scroll', updateStuck, { passive: true });
  window.addEventListener('resize', updateStuck);
  updateStuck();
});

onBeforeUnmount(() => {
  window.removeEventListener('scroll', updateStuck);
  window.removeEventListener('resize', updateStuck);
});

watch(
  () => props.detail.chapter.no,
  () => {
    void nextTick(updateStuck);
  },
);
</script>

<template>
  <div class="min-w-0 flex-1">
    <!-- 天頭 -->
    <div class="mb-3">
      <GoldRule />
      <p class="py-1 text-center font-kai text-sm text-ink-500">
        {{ display(`第 ${detail.chapter.no} 回　${chapterTitleBody(detail.chapter.title)}`) }}
      </p>
      <GoldRule />
    </div>

    <!-- 工具列吸頂偵測用哨兵（零高，不影響版面） -->
    <div ref="sentinel" aria-hidden="true" class="h-0"></div>

    <ReaderToolbar
      :chapter-no="detail.chapter.no"
      :chapter-title="chapterTitleBody(detail.chapter.title)"
      :stuck="stuck"
      :has-previous="hasPrevious"
      :has-next="hasNext"
      :plain="showPlain"
      :notes="showNotes"
      :plain-available="plainAvailable"
      @update:plain="(value) => emit('update:showPlain', value)"
      @update:notes="(value) => emit('update:showNotes', value)"
      @go="(offset) => emit('go', offset)"
    />

    <div class="ruled-paper mt-4 measure-reading space-y-4">
      <PassageBlock
        v-for="passage in detail.passages"
        :key="passage.id"
        :passage="passage"
        :show-plain="showPlain"
        :show-notes="showNotes"
        :flash="flashSeq === passage.seq"
      />
    </div>

    <!-- 地腳 -->
    <div class="mt-8 measure-reading">
      <GoldRule />
      <div class="flex items-center justify-between gap-2 py-2 text-xs text-ink-500">
        <span>{{ display(`三國演義 · 第 ${detail.chapter.no} 回`) }}</span>
        <Seal text="閱" size="sm" />
        <span class="tabular-nums">
          {{ display(`共 ${detail.passages.length} 段`) }}
          <template v-if="reviewedCount > 0">（已校對 {{ reviewedCount }} 段）</template>
        </span>
      </div>
    </div>
  </div>
</template>
