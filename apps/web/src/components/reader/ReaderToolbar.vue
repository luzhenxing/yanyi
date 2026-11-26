<script setup lang="ts">
/**
 * 閱讀工具列（設計系統 §7.4）：左「白話」「夾註」兩個 Toggle，右上一回／下一回。
 * sticky 在 ReaderPane 頂部（z-10、bg-paper-300/95），所以給內容留 scroll-margin。
 */
import { ChevronLeft, ChevronRight } from '@lucide/vue';
import Button from '../base/Button.vue';
import Toggle from '../base/Toggle.vue';

const props = defineProps<{
  chapterNo: number;
  hasPrevious: boolean;
  hasNext: boolean;
  plain: boolean;
  notes: boolean;
  plainAvailable: boolean;
}>();

const emit = defineEmits<{
  'update:plain': [value: boolean];
  'update:notes': [value: boolean];
  go: [offset: number];
}>();

function togglePlain(value: boolean): void {
  emit('update:plain', value);
}
function toggleNotes(value: boolean): void {
  emit('update:notes', value);
}
</script>

<template>
  <div
    class="toolbar-sticky sticky z-10 -mx-1 flex flex-wrap items-center gap-2 border-b border-line-200 bg-paper-300/95 px-1 py-2 backdrop-blur-sm"
  >
    <Toggle
      :model-value="plain"
      :label="plainAvailable ? '白話' : '白話（本回暫無）'"
      :disabled="!plainAvailable"
      @update:model-value="togglePlain"
    />
    <Toggle :model-value="notes" label="夾註" @update:model-value="toggleNotes" />

    <div class="ml-auto flex items-center gap-1">
      <Button variant="ghost" size="sm" :disabled="!hasPrevious" @click="emit('go', -1)">
        <ChevronLeft :size="14" aria-hidden="true" />
        上一回
      </Button>
      <Button variant="ghost" size="sm" :disabled="!hasNext" @click="emit('go', 1)">
        下一回
        <ChevronRight :size="14" aria-hidden="true" />
      </Button>
    </div>
  </div>
</template>
