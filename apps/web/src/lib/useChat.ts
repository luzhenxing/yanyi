/**
 * 問答會話狀態（設計 §8：不引全局 store，這一個 composable 就是會話的唯一來源）。
 * 只保留最近 6 輪歷史（設計 §7.3），超過就從最舊丟。
 */
import { computed, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { ApiError, askStream } from './api.ts';
import type { AnswerMode, AnswerSource, ChatTurn } from './api.ts';

export const MAX_HISTORY_TURNS = 6;

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  /** 回答的最終全文（模式無關） */
  text: string;
  /** 使用者提問原文 */
  question: string;
  sources: AnswerSource[];
  mode: AnswerMode | null;
  notice: string | null;
  latencyMs: number | null;
  /** 引用核對是否通過（null 表示尚在生成） */
  citationOk: boolean | null;
  badChapterRefs: number[];
  badQuotes: string[];
  /** 這則訊息是否為「資料裡沒找到」 */
  streaming: boolean;
  error: { code: string; message: string } | null;
}

export interface ChatState {
  messages: Ref<ChatMessage[]>;
  streaming: Ref<boolean>;
  /** 最近一次回答引用的出處（右欄聯動用） */
  activeSources: ComputedRef<AnswerSource[]>;
  lastLatencyMs: ComputedRef<number | null>;
  hasMessages: ComputedRef<boolean>;
  ask: (question: string) => Promise<void>;
  abort: () => void;
  retryLast: () => Promise<void>;
  reset: () => void;
}

let nextId = 1;

/**
 * 會話狀態是**模組級單例**：設計 §8 要求問答會話跨頁保留
 * （在原文頁問完、去書架、再回來，對話還在），而且多個組件呼叫 useChat()
 * 必須拿到同一份狀態，否則畫面與狀態會各說各話。
 */
const messages: Ref<ChatMessage[]> = ref([]);
const streaming = ref(false);
let controller: AbortController | null = null;

let cached: ChatState | null = null;

export function useChat(): ChatState {
  if (cached !== null) return cached;

  /** 歷史只帶問與答的純文字（設計 §7.3：保留最近 6 輪） */
  function history(): ChatTurn[] {
    const turns: ChatTurn[] = [];
    for (const message of messages.value) {
      if (message.streaming) continue;
      if (message.error !== null) continue;
      if (message.text === '') continue;
      turns.push({ role: message.role, content: message.text });
    }
    return turns.slice(-MAX_HISTORY_TURNS * 2);
  }

  /**
   * 更新某一則訊息（**必須經由 messages.value 取回響應式代理**）。
   *
   * 這裡踩過一個只有真跑才會出現的坑：push 進 ref 陣列後若繼續改**原本那個物件**，
   * 寫入不會經過 Vue 的 set 攔截器，畫面因此不會更新 —— 使用者只看到
   * 「正在檢索原文並生成回答…」一直轉，直到別的響應式變動順手觸發一次重繪才冒出答案。
   * 所以所有更新都走這個 helper。
   */
  function patch(id: number, changes: Partial<ChatMessage>): void {
    const target = messages.value.find((message) => message.id === id);
    if (target === undefined) return;
    Object.assign(target, changes);
  }

  async function ask(question: string): Promise<void> {
    const trimmed = question.trim();
    if (trimmed === '' || streaming.value) return;

    const userMessage: ChatMessage = {
      id: nextId++,
      role: 'user',
      text: trimmed,
      question: trimmed,
      sources: [],
      mode: null,
      notice: null,
      latencyMs: null,
      citationOk: null,
      badChapterRefs: [],
      badQuotes: [],
      streaming: false,
      error: null,
    };
    const assistantId = nextId++;
    const assistant: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      question: trimmed,
      sources: [],
      mode: null,
      notice: null,
      latencyMs: null,
      citationOk: null,
      badChapterRefs: [],
      badQuotes: [],
      streaming: true,
      error: null,
    };

    const requestHistory = history(); // 先取更早的輪次，再把自己的提問加進去

    messages.value = [...messages.value, userMessage, assistant];
    streaming.value = true;
    controller = new AbortController();

    try {
      await askStream(
        {
          question: trimmed,
          ...(requestHistory.length === 0 ? {} : { history: requestHistory }),
          signal: controller.signal,
        },
        {
          onSources: (sources) => {
            patch(assistantId, { sources });
          },
          onDelta: (text) => {
            const target = messages.value.find((message) => message.id === assistantId);
            if (target !== undefined) target.text += text;
          },
          onDone: (done) => {
            patch(assistantId, {
              mode: done.mode,
              notice: done.notice,
              latencyMs: done.latencyMs,
              citationOk: done.citation.ok,
              badChapterRefs: done.citation.badChapterRefs,
              badQuotes: done.citation.badQuotes,
            });
          },
        },
      );
    } catch (err) {
      if (err instanceof ApiError) {
        patch(assistantId, { error: { code: err.code, message: err.message } });
      } else if (err instanceof DOMException && err.name === 'AbortError') {
        patch(assistantId, { error: null }); // 使用者主動中止，不算錯誤
      } else {
        patch(assistantId, {
          error: {
            code: 'network_error',
            message: err instanceof Error ? err.message : '網路連線失敗，請重試',
          },
        });
      }
      // 失敗時若已經吐了半句，保留半句並顯示錯誤（不假裝完整）
      const target = messages.value.find((message) => message.id === assistantId);
      if (target !== undefined && target.mode === null) target.mode = 'unsure';
    } finally {
      patch(assistantId, { streaming: false });
      streaming.value = false;
      controller = null;
    }
  }

  function abort(): void {
    controller?.abort();
    controller = null;
    streaming.value = false;
  }

  async function retryLast(): Promise<void> {
    const lastUser = [...messages.value].reverse().find((message) => message.role === 'user');
    if (lastUser === undefined) return;
    // 移除最後一輪（使用者提問 + 失敗的回答）後重問
    const index = messages.value.findIndex((message) => message.id === lastUser.id);
    if (index !== -1) messages.value = messages.value.slice(0, index);
    await ask(lastUser.question);
  }

  function reset(): void {
    abort();
    messages.value = [];
  }

  const activeSources = computed(() => {
    for (let index = messages.value.length - 1; index >= 0; index -= 1) {
      const message = messages.value[index];
      if (message !== undefined && message.role === 'assistant' && !message.streaming) return message.sources;
    }
    return [];
  });

  const lastLatencyMs = computed(() => {
    for (let index = messages.value.length - 1; index >= 0; index -= 1) {
      const message = messages.value[index];
      if (message !== undefined && message.role === 'assistant' && message.latencyMs !== null) {
        return message.latencyMs;
      }
    }
    return null;
  });

  cached = {
    messages,
    streaming,
    activeSources,
    lastLatencyMs,
    hasMessages: computed(() => messages.value.length > 0),
    ask,
    abort,
    retryLast,
    reset,
  };
  return cached;
}
