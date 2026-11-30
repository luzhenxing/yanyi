<script setup lang="ts">
import GoldRule from '../base/GoldRule.vue';
import Seal from '../base/Seal.vue';
import { useMeta } from '../../lib/useMeta.ts';

const { meta } = useMeta();
</script>

<template>
  <footer class="mt-12 border-t border-line-300 bg-paper-100/50">
    <div class="mx-auto max-w-[1180px] px-5 py-8 md:px-8">
      <GoldRule />
      <div class="mt-6 grid gap-6 md:grid-cols-3">
        <section class="space-y-2">
          <h2 class="font-serif text-lg text-ink-700">資料來源</h2>
          <p class="text-sm text-ink-500">
            原文取自維基文庫《三國演義》公版毛本（120
            回），經清洗後入庫；標點與分段由程式整理，未經逐句人工校勘。
          </p>
        </section>
        <section class="space-y-2">
          <h2 class="font-serif text-lg text-ink-700">收錄與整理</h2>
          <p class="text-sm text-ink-500 tabular-nums">
            <template v-if="meta !== null">
              收錄 {{ meta.chapters }} 回 · {{ meta.passages }} 段；白話
              {{ meta.plainFilled }} 段。白話、夾注與索引由 AI 整理生成，發現錯誤請回報。
            </template>
            <template v-else>正在讀取收錄範圍…</template>
          </p>
        </section>
        <section class="space-y-2">
          <h2 class="font-serif text-lg text-ink-700">關於本站</h2>
          <p class="text-sm text-ink-500">
            問答由語言模型生成，一律附出處；若資料中沒有依據，會直接回覆「資料裡沒找到」而不編造。
          </p>
          <RouterLink to="/about" class="text-sm text-seal-600 underline-offset-2 hover:underline">
            閱讀完整說明
          </RouterLink>
        </section>
      </div>
      <div class="mt-6 flex items-center gap-3 text-xs text-ink-500">
        <Seal text="義" size="sm" />
        <span class="tracking-kai font-kai">演義 · 三國演義知識庫</span>
        <span class="ml-auto tabular-nums">v0.6（原文閱讀／索引／問答／白話／夾注可用）</span>
      </div>
    </div>
  </footer>
</template>
