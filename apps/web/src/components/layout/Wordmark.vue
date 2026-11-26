<script setup lang="ts">
import Seal from '../base/Seal.vue';
</script>

<template>
  <RouterLink to="/" class="flex items-center gap-2.5" aria-label="演義 · 首頁">
    <Seal text="三" size="md" />
    <span class="flex flex-col leading-tight">
      <span class="font-kai tracking-kai text-lg text-ink-900">演義</span>
      <span class="text-xs text-ink-500">三國演義 · 知識庫</span>
    </span>
  </RouterLink>
</template>
