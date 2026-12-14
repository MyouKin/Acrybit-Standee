<script setup lang="ts">
const value = defineModel<number>({ required: true })
const p = defineProps<{ min: string; max: string; step?: string }>()
function commit(event: Event) {
  const field = event.target as HTMLInputElement
  const incoming = field.valueAsNumber
  const step = Number(p.step ?? 1)
  if (Number.isFinite(incoming)) {
    const rounded = Math.round(incoming / step) * step
    value.value = Number(Math.max(+p.min, Math.min(+p.max, rounded)).toFixed(5))
  }
  field.value = String(value.value)
}
function leave(event: Event) {
  ;(event.target as HTMLInputElement).blur()
}
</script>
<template>
  <input
    type="number"
    :min="p.min"
    :max="p.max"
    :step="p.step"
    :value="value"
    @change="commit"
    @blur="commit"
    @keydown.enter.prevent="leave"
  />
</template>
