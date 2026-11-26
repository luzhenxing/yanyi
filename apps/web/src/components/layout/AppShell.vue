<script setup lang="ts">
import NoticeBar from './NoticeBar.vue';
import SiteFooter from './SiteFooter.vue';
import SiteHeader from './SiteHeader.vue';
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <a class="skip-link" href="#main">跳到主要內容</a>
    <SiteHeader />
    <NoticeBar />
    <main id="main" class="mx-auto w-full max-w-[1180px] flex-1 px-5 py-6 md:px-8">
      <slot />
    </main>
    <SiteFooter />
  </div>
</template>
