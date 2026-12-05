<script setup lang="ts">
import { useMeta } from '../../lib/useMeta.ts';

const { meta } = useMeta();
</script>

<template>
  <footer class="mt-16 border-t border-line-300 bg-paper-300">
    <div class="site-shell px-5 py-10 md:px-8">
      <div class="grid gap-8 md:grid-cols-3">
        <section class="space-y-3">
          <p class="mono-label">YANYI / 演義</p>
          <p class="measure-ui text-sm leading-relaxed text-ink-500">
            問答由語言模型依書中原文生成，每則回答都附上出處，方便你回原文查證。原文取自維基文庫《三國演義》公版毛本（120
            回），經清洗後入庫；標點與分段由程式整理，未經逐句人工校勘。
          </p>
        </section>
        <section class="space-y-3">
          <h2 class="text-xs font-semibold tracking-wide text-ink-900">收錄與整理</h2>
          <p class="text-sm leading-relaxed text-ink-500 tabular-nums">
            <template v-if="meta !== null">
              收錄 {{ meta.chapters }} 回 · {{ meta.passages }} 段；白話 {{ meta.plainFilled }} 段。
            </template>
            <template v-else>正在讀取收錄範圍…</template>
          </p>
          <p class="text-sm text-ink-500">
            發現問題請
            <RouterLink to="/about" class="text-seal-600 underline-offset-2 hover:underline">
              聯繫作者
            </RouterLink>
          </p>
        </section>
        <section class="space-y-3">
          <h2 class="text-xs font-semibold tracking-wide text-ink-900">關於本站</h2>
          <p class="text-sm leading-relaxed text-ink-500">
            由一位前端開發者獨立開發與整理。想聊聊這部書，或發現錯誤，歡迎寫信。
          </p>
          <p class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <RouterLink to="/about" class="text-sm text-seal-600 underline-offset-2 hover:underline">
              關於本站與作者
            </RouterLink>
            <a
              class="text-sm text-seal-600 underline-offset-2 hover:underline"
              href="mailto:luzhenxing_1230@163.com"
            >
              寫信給我
            </a>
          </p>
        </section>
      </div>
      <div class="mt-8 flex flex-wrap items-center gap-3 border-t border-line-200 pt-4 text-xs text-ink-500">
        <span class="mono-label">演義 · 三國演義知識庫</span>
        <span class="ml-auto tabular-nums">v0.6（原文閱讀／索引／問答／白話／夾注可用）</span>
      </div>
    </div>
  </footer>
</template>
