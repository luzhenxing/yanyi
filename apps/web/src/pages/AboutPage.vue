<script setup lang="ts">
import { computed } from 'vue';
import PaperCard from '../components/base/PaperCard.vue';
import { useMeta } from '../lib/useMeta.ts';

const { meta } = useMeta();

const coverage = computed(() => {
  const value = meta.value;
  if (value === null) return '';
  return `收錄《三國演義》全 ${value.chapters} 回原文，共 ${value.passages} 段（${value.chunks} 個檢索塊）。`;
});
</script>

<template>
  <section class="flex flex-col gap-5">
    <header class="flex flex-col gap-3">
      <p class="mono-label">ABOUT / 關於本站</p>
      <h1 class="page-title">關於本站</h1>
      <span class="rule-seal" aria-hidden="true"></span>
      <p class="text-base text-ink-700 measure-ui">
        一個可以查證的《三國演義》知識庫：回答都標明出自哪一回，方便你回原文核對。
      </p>
    </header>

    <!-- 由使用者拍板加入（2026-12-04）：作者放第一欄、頁腳只放一行入口＋聯絡方式 -->
    <PaperCard variant="framed" padding="md">
      <h2 class="font-serif text-lg text-ink-900">關於作者</h2>
      <p class="mt-2 text-base text-ink-700 measure-ui">
        本站由一位前端開發者獨立完成。做的原因很簡單：讀《三國演義》時常想核對原文出處，而手邊的資料要麼是零散片段、要麼不標回目，於是想做一個「每個回答都能回到原文第幾回」的知識庫。
      </p>
      <p class="mt-2 text-base text-ink-700 measure-ui">
        原文整理、檢索、問答、白話與索引都由一個人完成。如果你發現錯誤，或想聊聊這部書，歡迎寫信給我。
      </p>
      <p class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-500">
        <span>郵箱</span>
        <a class="text-seal-600 underline-offset-2 hover:underline" href="mailto:luzhenxing_1230@163.com">
          luzhenxing_1230@163.com
        </a>
        <span aria-hidden="true">·</span>
        <span>微信 <span class="tabular-nums">luzhenxing1230</span></span>
      </p>
    </PaperCard>

    <!-- 使用者 2026-12-04 要求：補一節「有什麼、怎麼用」，一律用白話，不談技術 -->
    <PaperCard variant="framed" padding="md">
      <h2 class="font-serif text-lg text-ink-900">這裡有什麼，怎麼用</h2>
      <ul class="mt-2 flex list-disc flex-col gap-2 pl-5 text-base text-ink-700 measure-ui">
        <li>
          <span class="font-serif text-ink-900">問答</span
          >（導覽「問答」）：像問人一樣直接問，例如「空城計是怎麼回事？」。回答下面會列出它依據的原文，點一下就能跳到那一回那一段，自己核對。
        </li>
        <li>
          <span class="font-serif text-ink-900">讀原文</span
          >（「原文」）：先選回目，再一段一段往下讀。文言不好懂就打開工具列上的「白話」看白話翻譯；遇到人名、地名或難詞，段落裡會標小標記，游標移上去（手機點一下）就看得到解釋。
        </li>
        <li>
          <span class="font-serif text-ink-900">人物檔案</span>（「人物」）：30
          位主要人物的字號、屬於哪一方、在哪些回登場、做過什麼事。
        </li>
        <li>
          <span class="font-serif text-ink-900">典故與名句</span
          >（「典故」）：空城計、草船借箭這類典故與常見名句，寫明出自哪一回、原文怎麼說、是什麼意思。
        </li>
        <li>
          <span class="font-serif text-ink-900">不知道從哪開始</span
          >（「探索」）：隨機給你一個問題、一句原文，還有繼續閱讀、人物榜與大事年表，點一下就能進去。
        </li>
      </ul>
      <p class="mt-3 text-sm text-ink-500">
        導覽列在頁面最上方，手機上點左上角的選單圖示展開；右上角可以切換繁體／簡體與淺色／深色。
      </p>
    </PaperCard>

    <PaperCard variant="framed" padding="md">
      <h2 class="font-serif text-lg text-ink-900">資料來源與版權</h2>
      <p class="mt-2 text-base text-ink-700 measure-ui">
        原文取自維基文庫的公版《三國演義》（毛本，120 回），經清洗後入庫。公版原文可自由使用；
        本站的問答、白話、夾注與索引由 AI 整理生成，發現錯誤歡迎回報。
      </p>
      <p class="mt-2 text-sm text-ink-500">{{ coverage }}</p>
    </PaperCard>

    <PaperCard variant="framed" padding="md">
      <h2 class="font-serif text-lg text-ink-900">回答是怎麼來的</h2>
      <ol class="mt-2 flex list-decimal flex-col gap-1 pl-5 text-base text-ink-700 measure-ui">
        <li>把問題同時用關鍵字（FTS5）與語意（向量）檢索，融合排序取前幾段原文。</li>
        <li>檢索不到相關原文時不會硬生成答案，而是直接告訴你沒有找到。</li>
        <li>有片段時把片段當唯一依據生成回答，並核對回答提到的回號與引文是否真的在片段裡。</li>
        <li>核對不通過就把結論降級成「不確定」，並在使用者看不到的地方記錄下來。</li>
      </ol>
    </PaperCard>
  </section>
</template>
