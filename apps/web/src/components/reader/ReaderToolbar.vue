<script setup lang="ts">
/**
 * 閱讀工具列（設計系統 §7.4）：左「白話」「夾註」兩個 Toggle，中間當前回目，右上一回／下一回。
 * sticky 在 ReaderPane 頂部（z-10）：未黏頂時與卡片同色（看不出邊界），黏頂後才淡入紙色底與下緣線
 * ——由 ReaderPane 監聽滾動，把 `stuck` 傳進來（2026-11-30 依使用者要求，原本常駐半透明米色底會透出白卡片）。
 */
import { ChevronLeft, ChevronRight } from '@lucide/vue';
import { computed } from 'vue';
import { useScript } from '../../lib/script.ts';
import Button from '../base/Button.vue';
import Toggle from '../base/Toggle.vue';

const props = defineProps<{
  chapterNo: number;
  chapterTitle: string;
  stuck: boolean;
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

const { display } = useScript();
const chapterLabel = computed(() => display(`第 ${props.chapterNo} 回`));
const chapterFull = computed(() => display(`第 ${props.chapterNo} 回　${props.chapterTitle}`));

function togglePlain(value: boolean): void {
  emit('update:plain', value);
}
function toggleNotes(value: boolean): void {
  emit('update:notes', value);
}
</script>

<template>
  <!--
    左右寬度隨黏頂狀態變化（2026-11-30 依使用者要求）：
    未黏頂時與正文同一欄（左右各留白，`-mx-1 px-1`）；
    黏頂後出血到卡片邊緣（`-mx-5 md:-mx-6`），免得正文從兩側白邊底下穿過去。
    兩種狀態的內容（Toggle / 回目 / 上一回下一回）水平位置相同，切換時不會跳動。
  -->
  <div
    class="toolbar-sticky relative sticky z-10 flex items-center gap-2 border-b border-line-200 bg-paper-300/95 py-2 backdrop-blur-sm"
    :class="stuck ? 'toolbar-stuck -mx-5 px-5 md:-mx-6 md:px-6' : '-mx-1 px-1'"
  >
    <Toggle
      :model-value="plain"
      :label="plainAvailable ? '白話' : '白話（本回暫無）'"
      :disabled="!plainAvailable"
      @update:model-value="togglePlain"
    />
    <Toggle :model-value="notes" label="夾註" @update:model-value="toggleNotes" />

    <!-- 中間：黏頂後淡入「第 N 回」（窄螢幕只留回號，寬螢幕連回目一起顯示）。
         用絕對定位而不是 flex-1，才會真正落在卡片正中（左右兩組按鈕寬度不同）。 -->
    <p
      class="pointer-events-none absolute top-1/2 left-1/2 w-2/5 -translate-x-1/2 -translate-y-1/2 truncate text-center font-kai text-xs transition-opacity dur-fast"
      :class="stuck ? 'text-ink-700 opacity-100' : 'text-ink-500 opacity-0'"
      aria-hidden="true"
    >
      <span class="lg:hidden">{{ chapterLabel }}</span>
      <span class="hidden lg:inline">{{ chapterFull }}</span>
    </p>

    <div class="ml-auto flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        :disabled="!hasPrevious"
        aria-label="上一回"
        @click="emit('go', -1)"
      >
        <ChevronLeft :size="14" aria-hidden="true" />
        <span class="max-sm:hidden">上一回</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        :disabled="!hasNext"
        aria-label="下一回"
        @click="emit('go', 1)"
      >
        <span class="max-sm:hidden">下一回</span>
        <ChevronRight :size="14" aria-hidden="true" />
      </Button>
    </div>
  </div>
</template>
