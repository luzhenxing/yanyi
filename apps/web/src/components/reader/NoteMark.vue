<script setup lang="ts">
/**
 * 夾注標記（設計系統 §7.4）：滑入（hover）或點擊/聚焦打開彈層（詞 + 拼音 + 釋義）。
 * 用 Reka UI 的 Popover，自己管 `open`：hover 進出有 150ms 緩衝，滑鼠從標記移進彈層不會被關掉；
 * 觸控與鍵盤仍走原本的點擊/Enter（觸控沒有 hover）。
 * 2026-11-30 依使用者要求：原本只有點擊展開，改成「hover 也開、點擊照舊」。
 *
 * 滑鼠路徑要擋掉 Reka 關閉時「把焦點還給觸發鈕」的預設行為——那個程式化聚焦會讓 `:focus-visible`
 * 命中，於是滑出後標記多出一圈紅色 outline（使用者 2026-11-30 回報）。鍵盤路徑仍保留焦點歸還。
 */
import { onBeforeUnmount, ref } from 'vue';
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';
import type { ReaderNote } from '../../lib/api.ts';
import { useScript } from '../../lib/script.ts';

const props = defineProps<{ note: ReaderNote }>();
const { display } = useScript();

const HOVER_DELAY_MS = 150;
const open = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
/** 這輪彈層是不是滑鼠操作的（決定關閉時要不要把焦點還給標記）。 */
let pointerDriven = false;

function cancel(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

/** 滑入標記或彈層：立刻開（不延遲，手感才跟得上）。 */
function openNow(): void {
  cancel();
  open.value = true;
}

/** 滑出：延遲一點再關，讓滑鼠有時間滑進彈層看完整釋義。 */
function closeSoon(): void {
  cancel();
  timer = setTimeout(() => {
    open.value = false;
    timer = null;
  }, HOVER_DELAY_MS);
}

function markPointer(): void {
  pointerDriven = true;
}

function markKeyboard(): void {
  pointerDriven = false;
}

/** 滑鼠操作時不要讓焦點跳到標記（否則會畫出 focus ring）。 */
function onCloseAutoFocus(event: Event): void {
  if (pointerDriven) event.preventDefault();
}

onBeforeUnmount(cancel);
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="note-mark mx-0.5 inline-block cursor-help rounded-xs border border-seal-600/35 px-1 text-xs text-seal-600 hover:bg-seal-100"
        :aria-label="`夾注：${note.word}`"
        @mouseenter="
          markPointer();
          openNow();
        "
        @mouseleave="closeSoon"
        @pointerdown="markPointer"
        @keydown="markKeyboard"
      >
        {{ display(props.note.word) }}
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        class="measure-pop z-1000 rounded-sm border border-line-500 bg-paper-50 p-2 text-sm shadow-e2"
        :side-offset="6"
        @mouseenter="
          markPointer();
          openNow();
        "
        @mouseleave="closeSoon"
        @close-auto-focus="onCloseAutoFocus"
      >
        <p class="font-kai text-base text-ink-900">
          {{ display(note.word) }}
          <span v-if="note.pinyin !== null" class="ml-1 font-sans text-sm text-ink-500">
            {{ note.pinyin }}
          </span>
        </p>
        <p class="mt-1 text-ink-700">{{ display(note.meaning) }}</p>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
