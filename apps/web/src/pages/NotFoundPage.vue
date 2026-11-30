<script setup lang="ts">
import EmptyState from '../components/base/EmptyState.vue';
</script>

<template>
  <section class="flex flex-col gap-5">
    <EmptyState title="找不到這個頁面" description="連結可能已經改變，或這個路徑還沒實作。">
      <template #action>
        <RouterLink to="/" class="text-sm text-seal-600 hover:text-seal-700">回到問答首頁</RouterLink>
      </template>
    </EmptyState>
  </section>
</template>
