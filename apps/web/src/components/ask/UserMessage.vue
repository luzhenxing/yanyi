<script setup lang="ts">
import ScriptText from '../base/ScriptText.vue';

defineProps<{ text: string }>();
</script>

<template>
  <div class="flex justify-end">
    <p class="measure-bubble rounded-md bg-paper-200 px-3 py-2 text-base text-ink-900">
      <ScriptText :text="text" />
    </p>
  </div>
</template>
