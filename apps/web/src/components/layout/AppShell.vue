<script setup lang="ts">
import { MessageCircleQuestionMark } from '@lucide/vue';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import ArchiveRail from './ArchiveRail.vue';
import NoticeBar from './NoticeBar.vue';
import SiteFooter from './SiteFooter.vue';
import SiteHeader from './SiteHeader.vue';

const route = useRoute();

/**
 * 手機版的問答入口。
 *
 * 窄機（<768px）的導覽收在漢堡抽屜裡，問答這個主要功能等於要兩次點擊才到得了；
 * 這裡補一顆固定的「問一問」浮動鈕。桌面（≥1024px）導覽在左側索引欄，不需要它；
 * 已經在問答（首頁 `/` 或 `/ask/*`）時也不顯示（免得佔位）。
 */
const showAskFab = computed(
  () =>
    route.path !== '/' &&
    !route.path.startsWith('/ask') &&
    !route.path.startsWith('/text'),
);
</script>

<template>
  <div class="min-h-dvh bg-paper-50">
    <a class="skip-link" href="#main">跳到主要內容</a>
    <ArchiveRail />
    <div class="flex min-h-dvh flex-col lg:pl-60">
      <SiteHeader class="lg:hidden" />
      <NoticeBar />
      <main id="main" class="site-shell w-full flex-1 px-5 py-8 md:px-8 md:py-10">
        <slot />
      </main>
      <SiteFooter />
      <RouterLink
        v-if="showAskFab"
        to="/"
        class="press btn-on-accent fixed bottom-5 right-5 z-30 inline-flex min-h-11 items-center gap-1.5 rounded-none bg-seal-600 px-4 text-base shadow-e2 transition-colors dur-fast hover:bg-seal-700 md:hidden"
        aria-label="前往問答"
      >
        <MessageCircleQuestionMark :size="18" aria-hidden="true" />
        問一問
      </RouterLink>
    </div>
  </div>
</template>
