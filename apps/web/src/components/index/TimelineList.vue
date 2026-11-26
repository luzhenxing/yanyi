<script setup lang="ts">
import { computed, ref } from 'vue';

import Button from '../base/Button.vue';
import ScriptText from '../base/ScriptText.vue';
import { chineseNumber } from '../../lib/format.ts';
import type { TimelineItem } from '../../lib/api.ts';

const props = withDefaults(defineProps<{ items: TimelineItem[]; limit?: number }>(), { limit: 6 });

const expanded = ref(false);

const visible = computed(() =>
  expanded.value || props.limit <= 0 ? props.items : props.items.slice(0, props.limit),
);
const hiddenCount = computed(() => Math.max(props.items.length - visible.value.length, 0));
</script>

<template>
  <ol class="flex flex-col gap-0">
    <li
      v-for="item in visible"
      :key="item.id"
      class="flex gap-3 border-b border-line-200 py-2 last:border-b-0"
    >
      <span class="w-12 shrink-0 font-mono text-sm tabular-nums text-seal-700">
        <ScriptText :text="item.year" />
      </span>
      <span class="flex flex-1 flex-col gap-0.5">
        <span class="text-base text-ink-900"><ScriptText :text="item.event" /></span>
        <RouterLink
          v-if="item.chapterNo !== null"
          :to="`/text/${item.chapterNo}`"
          class="inline-flex items-center self-start text-xs text-seal-600 hover:text-seal-700 max-lg:min-h-11"
        >
          第{{ chineseNumber(item.chapterNo) }}回 ↗
        </RouterLink>
      </span>
    </li>
  </ol>

  <Button
    v-if="hiddenCount > 0 || (expanded && items.length > limit)"
    variant="ghost"
    size="sm"
    class="self-start"
    :aria-expanded="expanded"
    @click="expanded = !expanded"
  >
    {{ expanded ? '收起' : `還有 ${hiddenCount} 條（展開全部）` }}
  </Button>
</template>
