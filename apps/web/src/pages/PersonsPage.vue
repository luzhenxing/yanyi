<script setup lang="ts">
import EmptyState from '../components/base/EmptyState.vue';
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-2">
      <h1 class="font-serif text-2xl text-ink-900">人物</h1>
      <p class="text-base text-ink-700 measure-ui">人物檔案、關係與出場回目屬於 M4 的範圍，還沒實作。</p>
    </header>

    <EmptyState
      title="人物索引尚未上線"
      description="規劃收錄 30 位主要人物：生平摘要、字號、陣營、出場回目與相關原文。目前資料庫的 persons 表是空的，不會顯示任何看起來像真的內容。"
    >
      <template #action>
        <RouterLink to="/ask" class="text-sm text-seal-600 hover:text-seal-700"> 先問問某個人物 </RouterLink>
      </template>
    </EmptyState>
  </section>
</template>
