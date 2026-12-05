<script setup lang="ts">
import { useRoute } from 'vue-router';
import { NAV_ITEMS } from './nav-items.ts';
import type { NavItem } from './nav-items.ts';

withDefaults(defineProps<{ orientation?: 'row' | 'column' }>(), { orientation: 'row' });
const emit = defineEmits<{ navigate: [] }>();

const route = useRoute();

/** 當前項：'/' 需精確匹配（但 /ask/* 也算首頁問答），其餘按前綴（/text/12 仍算「原文」） */
function isActive(item: NavItem): boolean {
  if (item.to === '/') {
    return (
      route.path === '/' ||
      (item.match ?? []).some((prefix) => route.path === prefix || route.path.startsWith(`${prefix}/`))
    );
  }
  return route.path === item.to || route.path.startsWith(`${item.to}/`);
}
</script>

<template>
  <nav
    :class="orientation === 'row' ? 'flex items-center gap-0.5' : 'flex flex-col gap-0.5'"
    aria-label="站內導覽"
  >
    <RouterLink
      v-for="item in NAV_ITEMS"
      :key="item.to"
      :to="item.to"
      class="press relative inline-flex min-h-10 items-center px-3 text-sm font-medium tracking-tight transition-colors dur-fast hover:bg-paper-100 hover:text-seal-600"
      :class="isActive(item) ? 'nav-underline text-seal-600' : 'text-ink-700'"
      :aria-current="isActive(item) ? 'page' : undefined"
      @click="emit('navigate')"
    >
      {{ item.label }}
    </RouterLink>
  </nav>
</template>

<style scoped>
/* 當前項用底部 2px 朱紅線，不用背景塊（設計系統 §7.1）。
   這裡只引用 token 變量，色值仍出自 tokens.css。 */
.nav-underline::after {
  content: '';
  position: absolute;
  left: 0.75rem;
  right: 0.75rem;
  bottom: 0.3rem;
  height: 2px;
  background-color: var(--color-seal-600);
}
</style>
