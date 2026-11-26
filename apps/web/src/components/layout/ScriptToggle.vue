<script setup lang="ts">
import { computed } from 'vue';
import { useScript } from '../../lib/script.ts';
import SegmentedControl from '../base/SegmentedControl.vue';
import type { SegmentedItem } from '../base/SegmentedControl.vue';

const { script, setScript } = useScript();

const items: SegmentedItem[] = [
  { value: 't', label: '繁', ariaLabel: '繁體' },
  { value: 's', label: '簡', ariaLabel: '簡體' },
];

const value = computed({
  get: () => script.value,
  set: (next: string) => setScript(next === 's' ? 's' : 't'),
});
</script>

<template>
  <SegmentedControl v-model="value" :items="items" ariaLabel="繁體/簡體切換" />
</template>
