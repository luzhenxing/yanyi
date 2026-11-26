<script setup lang="ts">
import { computed } from 'vue';
import PaperCard from '../components/base/PaperCard.vue';
import ReviewBadge from '../components/base/ReviewBadge.vue';
import { useMeta } from '../lib/useMeta.ts';

const { meta } = useMeta();

const coverage = computed(() => {
  const value = meta.value;
  if (value === null) return '';
  return `收錄《三國演義》全 ${value.chapters} 回原文，共 ${value.passages} 段（${value.chunks} 個檢索塊）。`;
});
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-2">
      <h1 class="font-serif text-2xl text-ink-900">關於本站</h1>
      <p class="text-base text-ink-700 measure-ui">
        一個可以查證的《三國演義》知識庫：回答只依據庫中原文，逐條附出處；查不到就直說。
      </p>
    </header>

    <PaperCard variant="framed" padding="md">
      <h2 class="font-serif text-lg text-ink-900">資料來源與版權</h2>
      <p class="mt-2 text-base text-ink-700 measure-ui">
        原文取自維基文庫的公版《三國演義》（毛本，120 回），經清洗後入庫。公版原文可自由使用；
        本站的問答、白話與索引內容一律標註由 AI 整理，未經人工逐句校對。
      </p>
      <p class="mt-2 text-sm text-ink-500">{{ coverage }}</p>
    </PaperCard>

    <PaperCard variant="framed" padding="md">
      <h2 class="font-serif text-lg text-ink-900">回答是怎麼來的</h2>
      <ol class="mt-2 flex list-decimal flex-col gap-1 pl-5 text-base text-ink-700 measure-ui">
        <li>把問題同時用關鍵字（FTS5）與語意（向量）檢索，融合排序取前幾段原文。</li>
        <li>檢索不到任何片段時不呼叫模型，直接回「資料裡沒找到」。</li>
        <li>有片段時把片段當唯一依據生成回答，並核對回答提到的回號與引文是否真的在片段裡。</li>
        <li>核對不通過就把結論降級成「不確定」，並在使用者看不到的地方記錄下來。</li>
      </ol>
      <p class="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-500">
        <span>校對狀態：</span>
        <ReviewBadge :reviewed="false" />
      </p>
    </PaperCard>

    <PaperCard variant="framed" padding="md">
      <h2 class="font-serif text-lg text-ink-900">目前還沒做的部分</h2>
      <p class="mt-2 text-base text-ink-700 measure-ui">
        {{ meta?.notice ?? '原文閱讀介面、人物檔案、典故索引與年表尚未上線。' }}
      </p>
    </PaperCard>
  </section>
</template>
