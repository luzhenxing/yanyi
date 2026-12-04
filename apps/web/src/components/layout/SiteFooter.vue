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
              收錄 {{ meta.chapters }} 回 · {{ meta.passages }} 段；白話 {{ meta.plainFilled }} 段。
            </template>
            <template v-else>正在讀取收錄範圍…</template>
          </p>
          <!-- 使用者 2026-12-04 要求：拿掉 AI 字樣，改成請讀者聯繫作者（連到關於頁；路由會把頁面帶到最上方） -->
          <p class="text-sm text-ink-500">
            發現問題請
            <RouterLink to="/about" class="text-seal-600 underline-offset-2 hover:underline">
              聯繫作者
            </RouterLink>
          </p>
        </section>
        <section class="space-y-2">
          <h2 class="font-serif text-lg text-ink-700">關於本站</h2>
          <p class="text-sm text-ink-500">
            問答由語言模型依書中原文生成，每則回答都附上出處，方便你回原文查證。
          </p>
          <!-- 由使用者拍板加入（2026-12-04）：頁腳給一行「是誰做的」＋兩個入口 -->
          <p class="text-sm text-ink-500">由一位前端開發者獨立開發與整理。</p>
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
      <div class="mt-6 flex items-center gap-3 text-xs text-ink-500">
        <Seal text="義" size="sm" />
        <span class="tracking-kai font-kai">演義 · 三國演義知識庫</span>
        <span class="ml-auto tabular-nums">v0.6（原文閱讀／索引／問答／白話／夾注可用）</span>
      </div>
    </div>
  </footer>
</template>
