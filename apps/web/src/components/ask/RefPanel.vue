<script setup lang="ts">
import { ChevronRight } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import type { AnswerSource } from '../../lib/api.ts';
import { useScript } from '../../lib/script.ts';
import Button from '../base/Button.vue';
import PaperCard from '../base/PaperCard.vue';
import RefBlock from './RefBlock.vue';
import ScoreBar from './ScoreBar.vue';

const props = defineProps<{ sources: AnswerSource[]; question: string }>();
const { display } = useScript();

/** 窄屏把聯動折起來，預設收起；每次出處變動時自動展開一次，免得使用者找不到 */
const collapsed = ref(true);

/**
 * 一則回答常常命中 8 段，全攤開會讓右欄比整頁還長（實測 2500px 高）。
 * 桌機先只列前幾段，其餘收在「還有 N 段」後面；分數排序本來就是高的在前。
 */
const BLOCK_LIMIT = 3;
const expanded = ref(false);

const visibleSources = computed(() => (expanded.value ? props.sources : props.sources.slice(0, BLOCK_LIMIT)));
const hiddenCount = computed(() => Math.max(0, props.sources.length - BLOCK_LIMIT));

watch(
  () => props.sources.map((source) => source.chunkId).join(','),
  () => {
    collapsed.value = true;
    expanded.value = false;
  },
);

/** 命中詞：問題裡的漢字詞（≥2 字），用來在原文片段上標記 */
const terms = computed(() => {
  const matches = props.question.match(/[\p{Script=Han}]{2,}/gu);
  return matches === null ? [] : [...new Set(matches)];
});

const seqOf = (passageId: string): string => {
  const raw = passageId.split('-p')[1];
  return raw === undefined ? passageId : `p${Number(raw)}`;
};
</script>

<template>
  <aside class="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
    <PaperCard variant="framed" padding="md">
      <header class="mb-3 flex items-center justify-between gap-2">
        <h2 class="font-serif text-lg text-ink-900">原文聯動</h2>
        <Button
          v-if="sources.length > 0"
          variant="ghost"
          size="sm"
          class="lg:hidden"
          :aria-expanded="!collapsed"
          @click="collapsed = !collapsed"
        >
          查看出處
          <ChevronRight :size="14" aria-hidden="true" />
        </Button>
      </header>

      <p v-if="sources.length === 0" class="text-sm text-ink-500">
        提出問題後，這裡會列出命中的原文片段與檢索分數。
      </p>

      <div v-else class="flex flex-col gap-4" :class="collapsed ? 'max-lg:hidden' : ''">
        <div v-for="source in visibleSources" :key="`ref:${source.chunkId}`" class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <span class="font-kai tracking-kai text-sm text-ink-500">{{ display(source.label) }}</span>
            <RouterLink
              v-if="source.kind === 'passage'"
              :to="`/text/${source.chapterNo}#${seqOf(source.passageId)}`"
              class="text-sm text-seal-600 hover:text-seal-700"
            >
              跳到原文
            </RouterLink>
          </div>
          <p class="font-reading text-md text-ink-900">
            <RefBlock :text="source.excerpt" :terms="terms" />
          </p>
        </div>

        <Button
          v-if="hiddenCount > 0"
          variant="ghost"
          size="sm"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          {{ expanded ? '只看前幾段' : `還有 ${hiddenCount} 段（展開全部）` }}
        </Button>

        <div class="border-t border-line-200 pt-4">
          <ScoreBar :sources="sources" />
        </div>
      </div>
    </PaperCard>
  </aside>
</template>
