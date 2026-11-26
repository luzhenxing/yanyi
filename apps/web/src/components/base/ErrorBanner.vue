<script setup lang="ts">
import { RotateCcw, TriangleExclamationPoint } from '@lucide/vue';
import Button from './Button.vue';

defineProps<{
  message: string;
  /** 錯誤代碼（伺服器回傳的 code，便於對照日誌） */
  code?: string;
  retryLabel?: string;
}>();

const emit = defineEmits<{ retry: [] }>();
</script>

<template>
  <div
    class="flex flex-wrap items-start gap-3 rounded-sm border border-danger-600/40 bg-seal-100 p-3"
    role="alert"
  >
    <TriangleExclamationPoint :size="18" class="mt-0.5 shrink-0 text-danger-600" aria-hidden="true" />
    <div class="min-w-0 flex-1">
      <p class="text-base text-ink-900">{{ message }}</p>
      <p v-if="code !== undefined" class="mt-0.5 font-mono text-xs text-ink-500">錯誤代碼：{{ code }}</p>
    </div>
    <Button size="sm" @click="emit('retry')">
      <RotateCcw :size="14" aria-hidden="true" />
      {{ retryLabel ?? '重試' }}
    </Button>
  </div>
</template>
