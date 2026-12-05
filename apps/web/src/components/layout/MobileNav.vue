<script setup lang="ts">
import { Menu, X } from '@lucide/vue';
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
} from 'reka-ui';
import { ref } from 'vue';
import SiteNav from './SiteNav.vue';

const open = ref(false);
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogTrigger as-child>
      <button
        type="button"
        class="press inline-flex h-10 w-10 items-center justify-center text-ink-700 transition-colors dur-fast hover:bg-paper-100 lg:hidden"
        aria-label="打開導覽選單"
      >
        <Menu :size="20" aria-hidden="true" />
      </button>
    </DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-ink-900/40 backdrop-blur-sm" />
      <DialogContent
        class="drawer-panel fixed left-0 top-0 z-1000 flex h-full w-72 flex-col gap-5 border-r border-line-300 bg-paper-50 p-6 shadow-e3"
      >
        <div class="flex items-center justify-between">
          <div class="flex flex-col gap-1">
            <span class="mono-label">MENU / 選單</span>
            <DialogTitle class="text-lg font-semibold tracking-tight text-ink-900">演義</DialogTitle>
          </div>
          <DialogClose as-child>
            <button
              type="button"
              class="inline-flex h-10 w-10 items-center justify-center text-ink-700 hover:bg-paper-100"
              aria-label="關閉導覽選單"
            >
              <X :size="18" aria-hidden="true" />
            </button>
          </DialogClose>
        </div>
        <DialogDescription class="text-sm text-ink-500">選擇要前往的頁面</DialogDescription>
        <SiteNav orientation="column" @navigate="open = false" />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
