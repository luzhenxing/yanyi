<script setup lang="ts">
import { computed } from 'vue';
import type { AnswerSource } from '../../lib/api.ts';
import { useScript } from '../../lib/script.ts';

const props = defineProps<{ sources: AnswerSource[] }>();
const { display } = useScript();

const maxScore = computed(() => props.sources.reduce((max, item) => Math.max(max, item.score), 0));
</script>

<template>
  <div class="flex flex-col gap-3">
    <h3 class="font-serif text-lg text-ink-900">為什麼這樣答</h3>
    <div v-for="source in sources" :key="`score:${source.chunkId}`" class="flex flex-col gap-1">
      <div class="flex items-baseline justify-between gap-3">
        <span class="text-sm text-ink-700">{{ display(source.label) }}</span>
        <span class="font-mono text-xs text-ink-500 tabular-nums">{{ source.score.toFixed(3) }}</span>
      </div>
      <div class="score-track" role="img" :aria-label="`相關度 ${source.score.toFixed(3)}`">
        <div
          class="score-fill"
          :class="maxScore > 0 ? '' : ''"
          :style="{ width: `${maxScore > 0 ? Math.max(4, (source.score / maxScore) * 100) : 0}%` }"
        />
      </div>
    </div>
    <p class="text-xs text-ink-500">
      分數是檢索階段的融合相關度（RRF 倒數排名和，非機率），只用來排序與過濾；它不是「有沒有資料」的判斷，
      庫外問題也可能拿到相近分數，因此拒答由模型看著檢索到的原文決定。
    </p>
  </div>
</template>
