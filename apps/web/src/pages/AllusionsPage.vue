<script setup lang="ts">
import EmptyState from '../components/base/EmptyState.vue';
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-2">
      <h1 class="font-serif text-2xl text-ink-900">典故與名句</h1>
      <p class="text-base text-ink-700 measure-ui">典故卡、名句與年表屬於 M4 的範圍，還沒實作。</p>
    </header>

    <EmptyState
      title="典故索引尚未上線"
      description="規劃收錄 30 則典故（含出處回目、原文引文、使用說明）與名句卡。目前 allusions、quotes、timeline 表都是空的。"
    >
      <template #action>
        <RouterLink to="/ask" class="text-sm text-seal-600 hover:text-seal-700">用問答查典故</RouterLink>
      </template>
    </EmptyState>
  </section>
</template>
