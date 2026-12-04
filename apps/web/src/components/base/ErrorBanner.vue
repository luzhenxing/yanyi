<script setup lang="ts">
import { ref } from 'vue';
import { RotateCcw, Send, TriangleExclamationPoint } from '@lucide/vue';
import Button from './Button.vue';
import { reportFeedback } from '../../lib/api.ts';

const props = defineProps<{
  message: string;
  /** 錯誤代碼（伺服器回傳的 code，便於對照日誌） */
  code?: string;
  retryLabel?: string;
  /** 觸發這次錯誤的問題（回報時一起帶上，站長才查得到） */
  question?: string;
}>();

const emit = defineEmits<{ retry: [] }>();

/** 'idle' → 'sending' → 'sent' | 'failed' */
const reportState = ref<'idle' | 'sending' | 'sent' | 'failed'>('idle');

async function onSubmitReport(): Promise<void> {
  if (reportState.value === 'sending' || reportState.value === 'sent') return;
  reportState.value = 'sending';
  try {
    await reportFeedback({
      kind: 'error',
      code: props.code ?? null,
      message: props.message,
      question: props.question ?? null,
      page: typeof location === 'undefined' ? null : location.pathname,
    });
    reportState.value = 'sent';
  } catch {
    reportState.value = 'failed';
  }
}
</script>

<template>
  <div
    class="flex flex-wrap items-start gap-3 rounded-sm border border-danger-600/40 bg-seal-100 p-3"
    role="alert"
  >
    <TriangleExclamationPoint :size="18" class="mt-0.5 shrink-0 text-danger-600" aria-hidden="true" />
    <div class="min-w-0 flex-1">
      <p class="wrap-anywhere text-base text-ink-900">{{ message }}</p>
      <p v-if="code !== undefined" class="wrap-anywhere mt-0.5 font-mono text-xs text-ink-500">
        錯誤代碼：{{ code }}
      </p>
      <p v-if="reportState === 'sent'" class="mt-1 text-xs text-ink-500">已收到回報，謝謝。</p>
      <p v-else-if="reportState === 'failed'" class="mt-1 text-xs text-danger-600">
        回報沒有送出，請稍後再試。
      </p>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" @click="emit('retry')">
        <RotateCcw :size="14" aria-hidden="true" />
        {{ retryLabel ?? '重試' }}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        :disabled="reportState === 'sending' || reportState === 'sent'"
        @click="onSubmitReport"
      >
        <Send :size="14" aria-hidden="true" />
        {{ reportState === 'sent' ? '已回報' : '回報問題' }}
      </Button>
    </div>
  </div>
</template>
