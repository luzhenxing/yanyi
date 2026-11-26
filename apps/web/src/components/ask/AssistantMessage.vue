<script setup lang="ts">
import { Info, RotateCcw } from '@lucide/vue';
import Button from '../base/Button.vue';
import ErrorBanner from '../base/ErrorBanner.vue';
import ReviewBadge from '../base/ReviewBadge.vue';
import ScriptText from '../base/ScriptText.vue';
import SourceList from './SourceList.vue';
import type { ChatMessage } from '../../lib/useChat.ts';

const props = defineProps<{ message: ChatMessage }>();
const emit = defineEmits<{ retry: []; jumpToRef: [] }>();

const hasRefs = (): boolean => props.message.badChapterRefs.length > 0;
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="max-w-full rounded-md border border-line-300 bg-paper-50 px-4 py-3 measure-ui">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="font-kai tracking-kai text-sm text-ink-500">回答</span>
        <ReviewBadge v-if="message.mode === 'answered'" :reviewed="false" />
      </div>

      <p v-if="message.text !== ''" class="text-md text-ink-900">
        <ScriptText :text="message.text" /><span v-if="message.streaming" class="stream-caret" />
      </p>
      <p v-else-if="message.streaming" class="text-md text-ink-500">正在檢索原文並生成回答…</p>

      <p
        v-if="message.notice !== null && message.streaming === false"
        class="gold-edge-left mt-3 bg-gold-300/20 py-2 pl-3 text-sm text-ink-700"
      >
        <ScriptText :text="message.notice" />
      </p>

      <div v-if="message.streaming === false && message.sources.length > 0" class="mt-3">
        <SourceList :sources="message.sources" />
      </div>

      <p v-if="message.streaming === false && message.error !== null" class="mt-3 text-sm text-danger-600">
        {{ message.error.message }}
      </p>

      <p
        v-if="message.streaming === false && message.latencyMs !== null"
        class="mt-2 font-mono text-xs text-ink-500 tabular-nums"
      >
        耗時 {{ (message.latencyMs / 1000).toFixed(1) }}s
        <template v-if="message.citationOk === false"> · 引用核對未通過</template>
      </p>
    </div>

    <ErrorBanner
      v-if="message.error !== null && message.streaming === false"
      :message="message.error.message"
      :code="message.error.code"
      @retry="emit('retry')"
    />

    <p v-if="hasRefs()" class="flex items-center gap-1 text-sm text-ink-500">
      <Info :size="14" aria-hidden="true" />
      回答提到的回號有部分不在本次命中的出處中：{{ message.badChapterRefs.join('、') }}
    </p>

    <div v-if="message.streaming === false && message.error !== null" class="flex gap-2">
      <Button size="sm" @click="emit('retry')">
        <RotateCcw :size="14" aria-hidden="true" />
        重問一次
      </Button>
    </div>
  </div>
</template>
