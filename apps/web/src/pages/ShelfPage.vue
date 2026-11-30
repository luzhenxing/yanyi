<script setup lang="ts">
import { CalendarDays, Quote, RotateCcw, ScrollText, Users } from '@lucide/vue';
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import AskComposer from '../components/ask/AskComposer.vue';
import Button from '../components/base/Button.vue';
import Chip from '../components/base/Chip.vue';
import EmptyState from '../components/base/EmptyState.vue';
import ErrorBanner from '../components/base/ErrorBanner.vue';
import PaperCard from '../components/base/PaperCard.vue';
import ReviewBadge from '../components/base/ReviewBadge.vue';
import ScriptText from '../components/base/ScriptText.vue';
import Skeleton from '../components/base/Skeleton.vue';
import TimelineList from '../components/index/TimelineList.vue';
import {
  fetchAllusions,
  fetchChapter,
  fetchChapters,
  fetchPersons,
  fetchQuotes,
  fetchTimeline,
} from '../lib/api.ts';
import type {
  AllusionItem,
  ChapterSummary,
  PersonItem,
  QuoteItem,
  ReaderPassage,
  TimelineItem,
} from '../lib/api.ts';
import { chapterTitleBody, chineseNumber } from '../lib/format.ts';
import { useMeta } from '../lib/useMeta.ts';

const router = useRouter();
const { meta, loading, error, reload } = useMeta();

const READING_KEY = 'sg.reading';
/**
 * 問答預設問題池（2026-11-30）：原本固定 4 題，每次都一樣；現在 50 題隨機抽 4 題。
 *
 * 來源與驗證方式（不是憑空寫的）：
 * - 前 19 題取自 `tests/eval/qa-set.json` 的庫內題（驗收集裡已通過檢索與出處檢查），
 *   刻意排除 p04（「呂布是在哪裡被擒」原文段沒進 top 8）；
 * - 其餘 31 題是先對照索引（30 位人物／30 則典故）寫候選，再用 `answerOnce` 逐題真跑
 *   一次（47 題候選、42 題答得出來且有出處），最後按「大眾認得的橋段」與「同類題材
 *   不重複」挑進來；重跑會回 not_found 或答案過短的（董卓／曹丕／趙雲／黃忠／王允／
 *   魏延／姜維／荀彧）與過多重複的「某某是怎麼死的」都沒收。
 * - 模型偶爾仍會回「資料裡沒找到」，這時問答頁會照規矩直說，不會硬編。
 */
const ASK_POOL = [
  // 驗收集題目（已通過檢索／出處檢查）
  '溫酒斬華雄的時候，那杯酒後來怎麼了？',
  '曹操割髮代首，是為了替自己立下的什麼規矩？',
  '望梅止渴這個說法是怎麼出現的？',
  '顏良是被誰、怎麼殺的？',
  '官渡之戰曹操劫了袁紹的糧草之後，戰果如何？',
  '長坂坡之戰時趙雲做了什麼？',
  '諸葛亮在五丈原臨終前說了什麼？',
  '劉禪在洛陽說了什麼讓司馬昭放心？',
  '關羽的性格如何？他最後是怎麼死的？',
  '諸葛亮的字和別稱是什麼？',
  '周瑜是怎麼死的？',
  '魯肅請關羽赴宴時發生了什麼？',
  '三顧茅廬是怎麼發生的？',
  '空城計是怎麼回事？',
  '草船借箭說的是什麼？',
  '白衣渡江是誰的主意、怎麼做的？',
  '赤壁之戰的過程和結果是什麼？',
  '桃園結義時三個人立下了什麼誓言？',
  '三國最後是怎麼歸於一統的？',
  // 人物
  '曹操是怎麼起家的？',
  '夏侯惇的眼睛是怎麼受傷的？',
  '袁紹在官渡之戰為什麼會輸？',
  '張飛的性格如何？他最後是怎麼死的？',
  '典韋是怎麼死的？',
  '郭嘉是個什麼樣的人？',
  '孫權為什麼能守住江東？',
  '張遼在合肥之戰做了什麼？',
  '馬超為什麼最後投了劉備？',
  '許褚是個什麼樣的人？',
  '陸遜在夷陵之戰做了什麼？',
  '司馬懿是怎麼奪權的？',
  '龐統是怎麼死的？',
  // 典故
  '怒鞭督郵是怎麼回事？',
  '三英戰呂布說的是什麼？',
  '貂蟬在連環計裡做了什麼？',
  '轅門射戟是怎麼回事？',
  '青梅煮酒論英雄時曹操和劉備說了什麼？',
  '過五關斬六將是怎麼回事？',
  '徐庶走馬薦諸葛是怎麼回事？',
  '隆中對裡諸葛亮說了什麼？',
  '舌戰群儒是怎麼回事？',
  '蔣幹盜書是怎麼回事？',
  '借東風是怎麼回事？',
  '三氣周瑜是怎麼回事？',
  '水淹七軍是怎麼回事？',
  '刮骨療毒是怎麼回事？',
  '敗走麥城是怎麼回事？',
  '七步成詩是怎麼回事？',
  '火燒連營是怎麼回事？',
  '揮淚斬馬謖是怎麼回事？',
];
const PRESET_COUNT = 4;

/** 洗牌（不用 sort 亂數，避免不同引擎行為不一致） */
function shuffled<T>(items: readonly T[]): T[] {
  const pool = [...items];
  const out: T[] = [];
  while (pool.length > 0) {
    const [item] = pool.splice(Math.floor(Math.random() * pool.length), 1);
    if (item !== undefined) out.push(item);
  }
  return out;
}

/** 抽一批問題；有上一批時最多重抽 8 次，避免「換一換」幾乎換出同一組 */
function drawPresets(previous: readonly string[] = []): string[] {
  let picked = shuffled(ASK_POOL).slice(0, PRESET_COUNT);
  for (let attempt = 0; attempt < 8 && previous.length > 0; attempt += 1) {
    if (picked.filter((question) => previous.includes(question)).length <= 1) break;
    picked = shuffled(ASK_POOL).slice(0, PRESET_COUNT);
  }
  return picked;
}

const presets = ref<string[]>(drawPresets());

function shufflePresets(): void {
  presets.value = drawPresets(presets.value);
}

/**
 * 首屏問答示例（靜態文案，不是即時生成）。
 *
 * 每條都逐字核對過原文才寫進來（2026-11-30）：
 * - 第 91 回 `c091-p011` 有《前出師表》（「臣亮言：先帝創業未半…」「親賢臣，遠小人…」），
 *   第 97 回有「臣鞠躬盡瘁，死而後已」；
 * - 第 95 回回目即「馬謖拒諫失街亭　武侯彈琴退仲達」，內文有「大開城門」「必有埋伏」。
 * 點「看完整回答」會走真正的問答流程（/ask/<問題>），示例只負責讓人一眼看懂亮點。
 */
const ASK_EXAMPLES = [
  {
    question: '諸葛亮的出師表寫了什麼？',
    answer:
      '第 91 回有《前出師表》：勸後主廣開言路、賞罰公平、親賢臣遠小人；第 97 回另有《後出師表》，留下「鞠躬盡瘁，死而後已」。',
    chapters: [91, 97],
  },
  {
    question: '空城計是怎麼回事？',
    answer:
      '第 95 回：司馬懿兵臨西城，諸葛亮大開城門、在城樓彈琴，司馬懿料他平生謹慎不敢弄險，疑有伏兵而退。',
    chapters: [95],
  },
];

const chapters = ref<ChapterSummary[]>([]);
const readingNo = ref<number | null>(null);
const readingTitle = ref('');
const readingPassage = ref<ReaderPassage | null>(null);
const readingLoaded = ref(false);

/* M4 索引資料（人物 / 典故 / 年表 / 名句） */
const persons = ref<PersonItem[]>([]);
const allusions = ref<AllusionItem[]>([]);
const quotes = ref<QuoteItem[]>([]);
const timeline = ref<TimelineItem[]>([]);
const indexLoaded = ref(false);

const readingHeading = computed(() =>
  readingNo.value === null ? '三國演義' : `第 ${chineseNumber(readingNo.value)} 回　${readingTitle.value}`,
);
const readingLabel = computed(() =>
  readingNo.value === null
    ? ''
    : `第 ${chineseNumber(readingNo.value)} 回 · 第 ${readingPassage.value?.seq ?? 1} 段`,
);

/** 人物榜：名單已按出場回號排序，取前 6 位。 */
const topPersons = computed(() => persons.value.slice(0, 6));

/** 典故卡：固定取前三則（桃園結義、怒鞭督郵、溫酒斬華雄），寧可少不亂抽。 */
const topAllusions = computed(() => allusions.value.slice(0, 3));

/** 今日一句：按當天日期輪換，同一天看到同一句。 */
const todayQuote = computed(() => {
  if (quotes.value.length === 0) return null;
  const day = Math.floor(Date.now() / 86_400_000);
  return quotes.value[day % quotes.value.length] ?? null;
});

/** 上次讀到第幾回（TextPage 寫入 localStorage['sg.reading']）→ 取回該回開頭做預覽。 */
async function loadReading(): Promise<void> {
  const saved = Number.parseInt(localStorage.getItem(READING_KEY) ?? '1', 10);
  const no = Number.isFinite(saved) && saved >= 1 ? saved : 1;
  readingNo.value = no;
  const summary = chapters.value.find((item) => item.no === no);
  readingTitle.value = summary === undefined ? '' : chapterTitleBody(summary.title);
  try {
    const detail = await fetchChapter(no);
    readingPassage.value = detail.passages[0] ?? null;
  } catch {
    readingPassage.value = null;
  }
  readingLoaded.value = true;
}

/** 索引資料失敗不能讓整頁掛掉：各卡片顯示 0 並保留下方說明。 */
async function loadIndex(): Promise<void> {
  const [personList, allusionList, quoteList, timelineList] = await Promise.all([
    fetchPersons().catch(() => [] as PersonItem[]),
    fetchAllusions().catch(() => [] as AllusionItem[]),
    fetchQuotes().catch(() => [] as QuoteItem[]),
    fetchTimeline().catch(() => [] as TimelineItem[]),
  ]);
  persons.value = personList;
  allusions.value = allusionList;
  quotes.value = quoteList;
  timeline.value = timelineList;
  indexLoaded.value = true;
}

function ask(question: string): void {
  void router.push(`/ask/${encodeURIComponent(question)}`);
}

function readChapter(): void {
  void router.push(`/text/${readingNo.value ?? 1}`);
}

onMounted(async () => {
  try {
    chapters.value = await fetchChapters();
  } catch {
    chapters.value = [];
  }
  await Promise.all([loadReading(), loadIndex()]);
});
</script>

<template>
  <section class="flex flex-col gap-6">
    <header class="flex flex-col gap-2">
      <h1 class="font-serif text-3xl text-ink-900">書架</h1>
      <p class="text-md text-ink-700 measure-ui">
        以公版毛本原文為底：讀原文、問問題（回答一律附出處）、沿人物與典故串連。庫裡沒有的內容一律明說。
      </p>
    </header>

    <ErrorBanner v-if="error !== null" :message="error" @retry="reload" />

    <!-- 首屏主入口：問答是本站的主要功能，放第一屏（2026-11-30 產品調整）。 -->
    <div class="grid items-start gap-4 lg:grid-cols-3">
      <PaperCard variant="framed" padding="md" class="lg:col-span-2">
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 class="font-serif text-2xl text-ink-900">問一問</h2>
          <p class="text-xs text-ink-500">回答一律附出處 · 沒依據會直說</p>
        </div>
        <p class="mt-2 text-sm text-ink-700">
          用自然語言問這部書裡的任何事：人物性格、典故來歷、某段情節，回答會標明出自第幾回，並把原文段列在右邊。
        </p>
        <div class="measure-ui mt-4">
          <AskComposer
            :disabled="false"
            :streaming="false"
            label=""
            placeholder="例如：空城計是怎麼回事？"
            @submit="ask"
          />
        </div>
        <div class="mt-4 flex items-center justify-between gap-2">
          <p class="text-xs text-ink-500">試試這些問題：</p>
          <Button variant="ghost" size="sm" aria-label="換一批預設問題" @click="shufflePresets">
            <RotateCcw :size="14" aria-hidden="true" />
            換一換
          </Button>
        </div>
        <div class="mt-2 flex flex-wrap gap-2">
          <Chip v-for="question in presets" :key="question" @click="ask(question)">
            {{ question }}
          </Chip>
        </div>
        <p class="mt-3 text-xs text-ink-500">
          目前收錄 {{ meta?.chapters ?? 120 }} 回原文{{ meta === null ? '' : `（${meta.passages} 段）` }}、{{
            meta?.persons ?? 0
          }}
          位人物、{{ meta?.allusions ?? 0 }} 則典故、{{ meta?.quotes ?? 0 }} 句名句、{{ meta?.timeline ?? 0 }}
          條年表；索引內容由 AI 整理生成。
        </p>
      </PaperCard>

      <PaperCard variant="plain" padding="md" class="flex flex-col gap-3">
        <div class="flex items-baseline justify-between gap-2">
          <h2 class="font-serif text-lg text-ink-900">問答示例</h2>
          <p class="text-xs text-ink-500">實際回答長這樣</p>
        </div>
        <div
          v-for="example in ASK_EXAMPLES"
          :key="example.question"
          class="flex flex-col gap-2 border-t border-line-300 pt-3 first:border-t-0 first:pt-0"
        >
          <p class="text-sm text-ink-900">{{ example.question }}</p>
          <p class="text-sm leading-relaxed text-ink-700">{{ example.answer }}</p>
          <div class="flex flex-wrap items-center gap-2">
            <span
              v-for="chapterNo in example.chapters"
              :key="chapterNo"
              class="inline-flex items-center rounded-sm border border-seal-200 bg-seal-100 px-2 py-0.5 text-xs text-seal-700"
            >
              原文 · 第 {{ chineseNumber(chapterNo) }} 回
            </span>
            <RouterLink
              :to="`/ask/${encodeURIComponent(example.question)}`"
              class="inline-flex items-center text-xs text-seal-600 hover:text-seal-700 max-lg:min-h-11"
            >
              看完整回答 ↗
            </RouterLink>
          </div>
        </div>
      </PaperCard>
    </div>

    <div class="grid gap-4 lg:grid-cols-3">
      <PaperCard variant="framed" padding="md" class="lg:col-span-2">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="font-serif text-lg text-ink-900">繼續閱讀</h2>
          <p v-if="readingLabel !== ''" class="text-xs text-ink-500">{{ readingLabel }}</p>
        </div>

        <Skeleton v-if="!readingLoaded" :lines="3" />
        <template v-else>
          <p class="mt-3 font-serif text-md text-ink-900">{{ readingHeading }}</p>
          <div v-if="readingPassage !== null" class="mt-2 line-clamp-4">
            <ScriptText class="font-serif text-md text-ink-700 measure-text" :text="readingPassage.text" />
          </div>
          <p v-else class="mt-2 text-sm text-ink-500">這一回的原文還沒載入，可先看目錄。</p>
          <div class="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="sm" @click="readChapter">繼續閱讀</Button>
            <RouterLink
              to="/text"
              class="inline-flex items-center self-center text-sm text-seal-600 hover:text-seal-700 max-lg:min-h-11"
            >
              看目錄
            </RouterLink>
          </div>
        </template>
      </PaperCard>

      <PaperCard variant="framed" padding="md" class="flex flex-col">
        <h2 class="font-serif text-lg text-ink-900">今日一句</h2>
        <div class="mt-3 flex items-start gap-2">
          <Quote :size="16" class="mt-1 shrink-0 text-gold-500" aria-hidden="true" />
          <div class="flex flex-col gap-2">
            <template v-if="todayQuote !== null">
              <p class="quote-block measure-text text-base text-ink-900">
                「<ScriptText :text="todayQuote.text" />」
              </p>
              <p class="text-xs text-ink-500"><ScriptText :text="todayQuote.fromLabel" /></p>
            </template>
            <Skeleton v-else-if="!indexLoaded" :lines="2" />
            <p v-else class="text-sm text-ink-500">名句庫還沒有資料（跑 pnpm import:seeds）。</p>
          </div>
        </div>
        <RouterLink
          to="/allusions"
          class="mt-auto inline-flex items-center pt-3 text-sm text-seal-600 hover:text-seal-700 max-lg:min-h-11"
        >
          看典故與名句
        </RouterLink>
      </PaperCard>
    </div>

    <div class="grid items-start gap-4 md:grid-cols-2">
      <PaperCard variant="framed" padding="md" class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Users :size="18" class="text-seal-600" aria-hidden="true" />
            <h2 class="font-serif text-lg text-ink-900">人物榜</h2>
          </div>
          <span class="font-mono text-sm tabular-nums text-ink-500">{{ persons.length }}</span>
        </div>

        <Skeleton v-if="!indexLoaded" :lines="4" />
        <p v-else-if="topPersons.length === 0" class="text-sm text-ink-500">
          人物索引還沒有資料（跑 pnpm import:seeds）。
        </p>
        <ul v-else class="flex flex-wrap gap-2">
          <li v-for="person in topPersons" :key="person.id">
            <RouterLink
              :to="`/persons/${person.id}`"
              class="inline-flex items-center gap-1 rounded-sm border border-line-300 bg-paper-100 px-2.5 py-1 text-sm text-ink-900 hover:bg-paper-200 max-lg:min-h-11"
            >
              <ScriptText :text="person.name" />
              <span v-if="person.zi" class="text-xs text-ink-500">字<ScriptText :text="person.zi" /></span>
            </RouterLink>
          </li>
        </ul>

        <div class="mt-auto flex flex-wrap items-center gap-3 pt-2">
          <RouterLink to="/persons" class="text-sm text-seal-600 hover:text-seal-700">看全部人物</RouterLink>
          <ReviewBadge :reviewed="false" />
        </div>
      </PaperCard>

      <PaperCard variant="framed" padding="md" class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <ScrollText :size="18" class="text-seal-600" aria-hidden="true" />
            <h2 class="font-serif text-lg text-ink-900">典故卡</h2>
          </div>
          <span class="font-mono text-sm tabular-nums text-ink-500">{{ allusions.length }}</span>
        </div>

        <Skeleton v-if="!indexLoaded" :lines="4" />
        <p v-else-if="topAllusions.length === 0" class="text-sm text-ink-500">
          典故索引還沒有資料（跑 pnpm import:seeds）。
        </p>
        <ul v-else class="flex flex-col gap-3">
          <li v-for="item in topAllusions" :key="item.id" class="flex flex-col gap-1">
            <RouterLink
              :to="`/allusions/${item.id}`"
              class="inline-flex items-center text-base text-ink-900 hover:text-seal-600 max-lg:min-h-11"
            >
              <ScriptText :text="item.name" />
            </RouterLink>
            <p class="line-clamp-2 text-sm text-ink-700"><ScriptText :text="item.meaning" /></p>
          </li>
        </ul>

        <div class="mt-auto flex flex-wrap items-center gap-3 pt-2">
          <RouterLink to="/allusions" class="text-sm text-seal-600 hover:text-seal-700">
            看全部典故
          </RouterLink>
          <ReviewBadge :reviewed="false" />
        </div>
      </PaperCard>
    </div>

    <PaperCard variant="framed" padding="md" class="flex flex-col gap-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <CalendarDays :size="18" class="text-seal-600" aria-hidden="true" />
          <h2 class="font-serif text-lg text-ink-900">大事年表</h2>
        </div>
        <span class="font-mono text-sm tabular-nums text-ink-500">{{ timeline.length }}</span>
      </div>

      <Skeleton v-if="!indexLoaded" :lines="5" />
      <p v-else-if="timeline.length === 0" class="text-sm text-ink-500">
        年表還沒有資料（跑 pnpm import:seeds）。
      </p>
      <TimelineList v-else :items="timeline" :limit="8" />
    </PaperCard>

    <EmptyState
      v-if="!loading && meta === null && error === null"
      title="無法取得資料範圍"
      description="後端 /api/meta 沒有回應，請確認服務已啟動。"
    />
  </section>
</template>
