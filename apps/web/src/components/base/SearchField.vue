<script setup lang="ts">
/**
 * 搜尋框（設計系統 §7.3）：TextField + 左側 Search 圖示 + 清空鈕 + 300ms 防抖。
 * 只負責輸入與防抖，實際檢索由呼叫方處理。
 */
import { LoaderCircle, Search, X } from '@lucide/vue';
import { onScopeDispose, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    placeholder?: string;
    label: string;
    loading?: boolean;
    debounceMs?: number;
  }>(),
  { placeholder: '', loading: false, debounceMs: 300 },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  /** 防抖後的查詢（空字串代表清空） */
  search: [value: string];
}>();

const inner = ref(props.modelValue);
let timer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => props.modelValue,
  (value) => {
    if (value !== inner.value) inner.value = value;
  },
);

watch(inner, (value) => {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    emit('update:modelValue', value);
    emit('search', value.trim());
  }, props.debounceMs);
});

onScopeDispose(() => {
  if (timer !== null) clearTimeout(timer);
});

function clear(): void {
  inner.value = '';
  emit('update:modelValue', '');
  emit('search', '');
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <label class="text-sm text-ink-500" :for="`search-${label}`">{{ label }}</label>
    <div class="relative flex items-center">
      <Search :size="16" class="pointer-events-none absolute left-3 text-ink-400" aria-hidden="true" />
      <input
        :id="`search-${label}`"
        v-model="inner"
        type="search"
        :placeholder="placeholder"
        class="search-input h-10 w-full rounded-sm border border-line-500 bg-paper-50 py-2 pl-9 pr-9 text-base text-ink-900 placeholder:text-ink-400 focus:border-seal-600 max-lg:h-11"
      />
      <span v-if="loading" class="absolute right-3 text-ink-500" aria-hidden="true">
        <LoaderCircle :size="14" class="animate-spin" />
      </span>
      <button
        v-else-if="inner !== ''"
        type="button"
        class="press absolute right-2 inline-flex h-7 w-7 items-center justify-center rounded-sm text-ink-500 hover:bg-paper-200 max-lg:h-11 max-lg:w-11"
        :aria-label="`清空${label}`"
        @click="clear"
      >
        <X :size="14" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
