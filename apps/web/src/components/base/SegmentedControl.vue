<script setup lang="ts">
import { computed, ref } from 'vue';

export interface SegmentedItem {
  value: string;
  label: string;
  ariaLabel?: string;
}

const props = defineProps<{
  modelValue: string;
  items: SegmentedItem[];
  ariaLabel: string;
}>();

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const buttons = ref<HTMLButtonElement[]>([]);

const selectedIndex = computed(() => props.items.findIndex((item) => item.value === props.modelValue));

function select(value: string): void {
  if (value !== props.modelValue) emit('update:modelValue', value);
}

/** 方向鍵在段內移動（role=radiogroup 的鍵盤約定） */
function onKeydown(event: KeyboardEvent): void {
  const delta =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : 0;
  if (delta === 0) return;
  event.preventDefault();
  const next = (selectedIndex.value + delta + props.items.length) % props.items.length;
  const item = props.items[next];
  if (item === undefined) return;
  emit('update:modelValue', item.value);
  buttons.value[next]?.focus();
}
</script>

<template>
  <div
    class="inline-flex items-center rounded-sm bg-paper-200 p-0.5"
    role="radiogroup"
    :aria-label="ariaLabel"
    @keydown="onKeydown"
  >
    <button
      v-for="(item, index) in items"
      :key="item.value"
      :ref="
        (el) => {
          if (el) buttons[index] = el as HTMLButtonElement;
        }
      "
      type="button"
      role="radio"
      :aria-checked="item.value === modelValue ? 'true' : 'false'"
      :aria-label="item.ariaLabel"
      :tabindex="index === selectedIndex ? 0 : -1"
      class="press min-h-8 min-w-9 rounded-xs px-3 py-1 text-sm transition-colors dur-fast max-lg:min-h-11 max-lg:min-w-11"
      :class="
        item.value === modelValue ? 'bg-paper-50 text-seal-600 shadow-e1' : 'text-ink-700 hover:text-seal-600'
      "
      @click="select(item.value)"
    >
      {{ item.label }}
    </button>
  </div>
</template>
