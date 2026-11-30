<script setup lang="ts">
/**
 * 深色／淺色切換（設計系統 §3.5 的兩套配色）。
 *
 * 圖示是「接下來會變成什麼」的直覺做法：目前淺色顯示月亮（點了變深色）、
 * 目前深色顯示太陽。狀態用 `role="switch"` + `aria-checked` 表達，
 * 和站內其他開關（白話／夾註）同一套無障礙語意。
 */
import { Moon, Sun } from '@lucide/vue';
import { useTheme } from '../../lib/theme.ts';

const { isDark, toggle } = useTheme();
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="isDark ? 'true' : 'false'"
    :aria-label="isDark ? '切換淺色模式' : '切換深色模式'"
    :title="isDark ? '切換淺色模式' : '切換深色模式'"
    class="press inline-flex h-8 w-8 items-center justify-center rounded-sm text-ink-700 transition-colors dur-fast hover:bg-paper-200 max-lg:h-11 max-lg:w-11"
    @click="toggle"
  >
    <Sun v-if="isDark" :size="16" aria-hidden="true" />
    <Moon v-else :size="16" aria-hidden="true" />
  </button>
</template>
