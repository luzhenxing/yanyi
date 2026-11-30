<script setup lang="ts">
import { Send } from '@lucide/vue';
import { ref } from 'vue';
import Button from '../base/Button.vue';

const props = withDefaults(
  defineProps<{
    disabled: boolean;
    streaming: boolean;
    placeholder?: string;
    /** 表單上方的標籤；首頁已經有「問一問」大標題時傳空字串把它藏起來，避免同一個詞出現兩次 */
    label?: string;
  }>(),
  { label: '問一問', placeholder: '例如：關羽的性格是怎樣的？' },
);
const emit = defineEmits<{ submit: [question: string] }>();

const value = ref('');

function submit(): void {
  const text = value.value.trim();
  if (text === '' || props.disabled) return;
  emit('submit', text);
  value.value = '';
}

function onKeydown(event: KeyboardEvent): void {
  // Enter 送出、Shift+Enter 換行
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    submit();
  }
}
</script>

<template>
  <form class="flex flex-col gap-2" @submit.prevent="submit">
    <label v-if="props.label !== ''" class="text-sm text-ink-500" for="ask-input">{{ props.label }}</label>
    <div class="flex items-end gap-2">
      <textarea
        id="ask-input"
        v-model="value"
        rows="1"
        :disabled="disabled"
        :placeholder="props.placeholder"
        :aria-label="props.label === '' ? '問一問' : undefined"
        class="min-h-11 w-full resize-y rounded-sm border border-line-500 bg-paper-50 px-3 py-2 text-base text-ink-900 placeholder:text-ink-400 focus:border-seal-600 disabled:opacity-50"
        @keydown="onKeydown"
      />
      <Button type="submit" variant="primary" :loading="streaming" :disabled="disabled">
        <Send :size="16" aria-hidden="true" />
        {{ streaming ? '生成中' : '發問' }}
      </Button>
    </div>
    <p class="text-xs text-ink-500">
      Enter 送出、Shift+Enter 換行。回答一律附出處；資料裡沒有依據時會直接說「資料裡沒找到」。
    </p>
  </form>
</template>
