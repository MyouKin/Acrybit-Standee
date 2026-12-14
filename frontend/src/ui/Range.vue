<script setup lang="ts">
defineProps<{ label: string; min: number; max: number; step?: number; unit?: string; disabled?: boolean }>()
const emit = defineEmits<{ commit: [] }>()
const value = defineModel<number>({ required: true })
</script>
<template>
  <label class="range"
    ><span>{{ label }}</span>
    <input
      type="range"
      :aria-label="label"
      :min="min"
      :max="max"
      :step="step ?? 0.01"
      :disabled="disabled"
      v-model.number="value"
      @change="emit('commit')"
      :style="{ '--value': (100 * (value - min)) / (max - min) + '%' }"
    />
    <output>{{ +Number(value).toFixed(2) }}{{ unit }}</output>
  </label>
</template>
