<script setup lang="ts">
/**
 * 布林開關（設計系統 §7.3）：bg-paper-200 ↔ bg-seal-600，帶 12px 圓點。
 * 必須有可見 label（用 slot 傳），並用 role="switch" 供鍵盤與螢幕閱讀器辨識。
 */
const props = defineProps<{ modelValue: boolean; label: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

function toggle(): void {
  if (props.disabled === true) return;
  emit('update:modelValue', !props.modelValue);
}
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue ? 'true' : 'false'"
    :disabled="disabled"
    class="press inline-flex shrink-0 items-center gap-2 rounded-sm px-1.5 py-1 text-sm transition-colors dur-fast hover:bg-paper-200 disabled:cursor-not-allowed disabled:opacity-50 max-lg:min-h-11"
    @click="toggle"
  >
    <span
      class="inline-flex h-4 w-7 items-center rounded-full transition-colors dur-fast"
      :class="modelValue ? 'bg-seal-600' : 'bg-paper-200 border border-line-300'"
    >
      <span
        class="h-3 w-3 rounded-full bg-white shadow-e1 transition-transform dur-fast"
        :class="modelValue ? 'translate-x-3.5' : 'translate-x-0.5'"
      />
    </span>
    <span class="whitespace-nowrap" :class="modelValue ? 'text-ink-900' : 'text-ink-500'">{{ label }}</span>
  </button>
</template>
