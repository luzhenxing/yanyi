<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useMediaQuery } from '../../lib/useMediaQuery.ts';
import MobileNav from './MobileNav.vue';
import ScriptToggle from './ScriptToggle.vue';
import SiteNav from './SiteNav.vue';
import ThemeToggle from './ThemeToggle.vue';
import Wordmark from './Wordmark.vue';

const isNarrow = useMediaQuery('(max-width: 767px)');
const showInlineNav = computed(() => !isNarrow.value);

const header = ref<HTMLElement | null>(null);
let observer: ResizeObserver | null = null;

/**
 * 把 header 實高寫進 `--site-header-h`。
 *
 * 原文頁的工具列要黏在 header 下方，而 header 高度會隨斷點與字體載入變化
 * （實測桌面 71px、窄機更矮），寫死一個 top 值遲早會疊在一起。
 */
function publishHeight(): void {
  const el = header.value;
  if (el === null) return;
  document.documentElement.style.setProperty(
    '--site-header-h',
    `${Math.round(el.getBoundingClientRect().height)}px`,
  );
}

onMounted(() => {
  publishHeight();
  if (typeof ResizeObserver === 'undefined' || header.value === null) return;
  observer = new ResizeObserver(publishHeight);
  observer.observe(header.value);
  window.addEventListener('resize', publishHeight);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  window.removeEventListener('resize', publishHeight);
});
</script>

<template>
  <header ref="header" class="sticky top-0 z-20 border-b border-line-300 bg-paper-300/95 backdrop-blur-sm">
    <div class="mx-auto flex max-w-[1180px] items-center gap-4 px-5 py-2 md:px-8">
      <Wordmark />
      <div class="ml-auto flex items-center gap-2">
        <SiteNav v-if="showInlineNav" />
        <MobileNav v-else />
        <ScriptToggle />
        <ThemeToggle />
      </div>
    </div>
  </header>
</template>
