<script setup lang="ts">
/**
 * 回目目錄（設計系統 §7.4、§9）：桌面固定 240px 左欄，<1024 收成抽屜。
 * 標題「目錄 / 共 N 回」；載入中顯示 Skeleton。
 */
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
import { computed, ref } from 'vue';
import type { ChapterSummary } from '../../lib/api.ts';
import { useScript } from '../../lib/script.ts';
import Button from '../base/Button.vue';
import ChapterCatalogItem from './ChapterCatalogItem.vue';

const props = defineProps<{
  chapters: ChapterSummary[];
  current: number | null;
  loading?: boolean;
}>();

const emit = defineEmits<{ pick: [no: number] }>();

const { display } = useScript();
const open = ref(false);

const reason = computed(() =>
  props.current === null ? null : (props.chapters.find((item) => item.no === props.current) ?? null),
);
</script>

<template>
  <div class="lg:w-60 lg:shrink-0">
    <div class="mb-2 flex items-baseline justify-between gap-2">
      <h2 class="font-serif text-lg text-ink-900">目錄</h2>
      <span class="text-sm text-ink-500 tabular-nums">
        {{ loading === true ? '載入中…' : `共 ${chapters.length} 回` }}
      </span>
    </div>

    <!-- 桌面：固定左欄，自己滾動 -->
    <nav class="catalog-scroll hidden flex-col gap-0.5 overflow-y-auto pr-1 lg:flex" aria-label="回目目錄">
      <ChapterCatalogItem
        v-for="chapter in chapters"
        :key="chapter.no"
        :chapter="chapter"
        :active="chapter.no === current"
      />
    </nav>

    <!-- 移動端：抽屜 -->
    <div class="lg:hidden">
      <DialogRoot v-model:open="open">
        <DialogTrigger as-child>
          <Button variant="secondary" size="sm">
            <Menu :size="14" aria-hidden="true" />
            選回目
            <template v-if="reason !== null">（第 {{ reason.no }} 回）</template>
          </Button>
        </DialogTrigger>
        <DialogPortal>
          <DialogOverlay class="fixed inset-0 z-40 bg-ink-900/25 backdrop-blur-sm" />
          <DialogContent
            class="drawer-panel fixed left-0 top-0 z-1000 flex h-full w-72 flex-col border-r border-line-300 bg-paper-50 p-4 shadow-e3"
          >
            <div class="mb-3 flex items-center justify-between">
              <DialogTitle class="font-serif text-lg text-ink-900">目錄</DialogTitle>
              <DialogClose as-child>
                <button
                  type="button"
                  class="inline-flex h-11 w-11 items-center justify-center rounded-sm text-ink-700 hover:bg-paper-200"
                  aria-label="關閉目錄"
                >
                  <X :size="18" aria-hidden="true" />
                </button>
              </DialogClose>
            </div>
            <DialogDescription class="mb-2 text-sm text-ink-500">
              {{ display(`共 ${chapters.length} 回`) }}
            </DialogDescription>
            <nav class="flex flex-1 flex-col gap-0.5 overflow-y-auto pr-1" aria-label="回目目錄">
              <ChapterCatalogItem
                v-for="chapter in chapters"
                :key="chapter.no"
                :chapter="chapter"
                :active="chapter.no === current"
                @click="
                  () => {
                    emit('pick', chapter.no);
                    open = false;
                  }
                "
              />
            </nav>
          </DialogContent>
        </DialogPortal>
      </DialogRoot>
    </div>
  </div>
</template>
