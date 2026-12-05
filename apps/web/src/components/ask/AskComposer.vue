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
    <!-- 使用者 2026-12-04 反映「輸入框比按鈕高、沒對齊」：
         讓按鈕自己撐成跟輸入框一樣高（輸入框長高時按鈕跟著長），
         用 h-auto 蓋掉 Button 的固定 h-10（實測有效，見 docs/ 驗證記錄）。 -->
    <div class="flex items-stretch gap-2">
      <textarea
        id="ask-input"
        v-model="value"
        rows="1"
        :disabled="disabled"
        :placeholder="props.placeholder"
        :aria-label="props.label === '' ? '問一問' : undefined"
        class="min-h-11 w-full resize-none rounded-sm border border-line-500 bg-paper-50 px-3 py-2 text-base text-ink-900 placeholder:text-ink-400 focus:border-seal-600 disabled:opacity-50"
        @keydown="onKeydown"
      />
      <Button
        class="h-auto self-stretch"
        type="submit"
        variant="primary"
        :loading="streaming"
        :disabled="disabled"
      >
        <Send :size="16" aria-hidden="true" />
        {{ streaming ? '生成中' : '發問' }}
      </Button>
    </div>
    <p class="text-xs text-ink-500">Enter 送出，Shift+Enter 換行。</p>
  </form>
</template>
