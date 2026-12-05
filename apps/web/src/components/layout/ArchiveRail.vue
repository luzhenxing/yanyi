<script setup lang="ts">
import { useRoute } from 'vue-router';
import ScriptToggle from './ScriptToggle.vue';
import ThemeToggle from './ThemeToggle.vue';
import Wordmark from './Wordmark.vue';
import { NAV_ITEMS } from './nav-items.ts';
import type { NavItem } from './nav-items.ts';

const route = useRoute();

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
  <aside
    class="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line-300 bg-paper-50 px-6 py-7 lg:flex"
    aria-label="站內索引"
  >
    <Wordmark />

    <div class="mt-10 flex items-baseline justify-between border-b border-ink-900 px-3 pb-3">
      <p class="mono-label">INDEX / 索引</p>
      <p class="font-mono text-xs tabular-nums text-ink-500">2026.12</p>
    </div>

    <nav class="flex flex-col" aria-label="站內導覽">
      <RouterLink
        v-for="(item, index) in NAV_ITEMS"
        :key="item.to"
        :to="item.to"
        class="rail-link flex items-baseline gap-3 border-b border-line-300 px-3 py-4 transition-colors dur-fast hover:text-seal-600"
        :class="isActive(item) ? 'rail-link--active text-seal-600' : 'text-ink-700'"
        :aria-current="isActive(item) ? 'page' : undefined"
      >
        <span class="font-mono text-xs tabular-nums text-ink-500">{{ String(index + 1).padStart(2, '0') }}</span>
        <span class="text-lg font-medium tracking-tight">{{ item.label }}</span>
        <span class="ml-auto font-mono text-xs text-ink-400" aria-hidden="true">↗</span>
      </RouterLink>
    </nav>

    <div class="mt-auto flex flex-col gap-5">
      <p class="text-xs leading-relaxed text-ink-500">
        以公版毛本為底，<br />
        每則回答附原文出處。
      </p>
      <div class="flex items-center justify-between border-t border-line-300 pt-4">
        <ScriptToggle />
        <ThemeToggle />
      </div>
      <RouterLink to="/about" class="font-mono text-xs text-ink-500 transition-colors hover:text-seal-600">
        關於本站 →
      </RouterLink>
    </div>
  </aside>
</template>

<style scoped>
.rail-link {
  position: relative;
}

.rail-link--active {
  box-shadow: inset 2px 0 0 var(--color-seal-600);
}
</style>
