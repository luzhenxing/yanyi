<script setup lang="ts">
import AppShell from './components/layout/AppShell.vue';
import { provideScript } from './lib/script.ts';

// 全站唯一的繁簡狀態（設計系統 §10）
provideScript();
</script>

<template>
  <AppShell>
    <RouterView v-slot="{ Component }">
      <component :is="Component" class="page-fade" />
    </RouterView>
  </AppShell>
</template>
