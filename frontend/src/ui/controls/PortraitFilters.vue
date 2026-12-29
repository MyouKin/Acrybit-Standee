<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import { Check, Columns2, Sparkles } from '@lucide/vue'
import { desk } from '../../app/desk'
import { looks } from '../../compositor/looks'
import Range from './Range.vue'

const { stage, v, stats, ui } = desk()
const grid = ref<HTMLDivElement>()
const selected = computed(() => looks.find(look => look.id === v.look.id) ?? looks[0])
const original = computed(() => selected.value.id === 'none')
const comparing = toRef(ui, 'comparing')
let unsubscribe: (() => void) | undefined

function compare(on: boolean) {
  comparing.value = stage.compareOriginal = on
}
function press(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return
  const target = e.currentTarget as HTMLButtonElement
  target.setPointerCapture(e.pointerId)
  compare(true)
}
function release() {
  compare(false)
}
watch(selected, release)
onMounted(() => {
  // Vue does not guarantee v-for template ref order. Match the rendered buttons.
  unsubscribe = stage.previewLooks(Array.from(grid.value!.querySelectorAll('canvas')))
  window.addEventListener('blur', release)
  document.addEventListener('visibilitychange', release)
})
onBeforeUnmount(() => {
  release()
  unsubscribe?.()
  window.removeEventListener('blur', release)
  document.removeEventListener('visibilitychange', release)
})
</script>

<template>
  <div ref="grid" class="looks" role="group" aria-label="角色滤镜">
    <button
      v-for="look in looks"
      :key="look.id"
      class="look"
      type="button"
      :data-look="look.id"
      :aria-pressed="selected.id === look.id"
      :aria-label="look.name"
      :title="look.description"
      @click="v.look.id = look.id"
    >
      <canvas width="160" height="160" aria-hidden="true"></canvas>
      <Check v-if="selected.id === look.id" :size="18" aria-hidden="true" />
      <span>{{ look.name }}</span>
    </button>
  </div>
  <template v-if="!original">
    <div class="look-caption">
      <p class="note" aria-live="polite">{{ selected.description }}</p>
      <button
        class="secondary compare"
        type="button"
        aria-label="按住对比原图"
        :aria-pressed="comparing"
        :disabled="original || v.look.strength === 0"
        @pointerdown="press"
        @pointerup="release"
        @pointercancel="release"
        @lostpointercapture="release"
        @blur="release"
        @contextmenu.stop.prevent
        @keydown.space.enter.prevent="compare(true)"
        @keyup.space.enter.prevent="release"
      >
        <Columns2 :size="15" />{{ comparing ? '松开看滤镜' : '按住对比原图' }}
      </button>
    </div>
    <Range
      label="滤镜强度"
      :min="0"
      :max="100"
      :step="1"
      unit="%"
      :disabled="original"
      v-model="v.look.strength"
    />
    <label class="row">
      <span class="motion"><Sparkles :size="15" />动态光效</span>
      <input type="checkbox" v-model="v.look.motion" :disabled="original" />
    </label>
    <p v-if="stats.p4Character && !stats.hostOnly && v.p4Local" class="note">
      <template v-if="stats.p4LookMotion">动态光效开关会同步到 P4，由设备在本地绘制。</template>
      <template v-else>当前固件仅支持静态滤镜，动态光效只在工作室显示。</template>
      按住对比仅影响工作室预览。<template v-if="stats.p4Preview">截图不含实机回传画面。</template>
    </p>
  </template>
</template>

<style scoped>
.looks {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px 8px;
}
.look {
  position: relative;
  flex-direction: column;
  gap: 0;
  color: #5c5976;
  font-size: 12px;
  font-weight: 550;
  background: var(--paper);
  box-shadow: inset 0 0 0 1px var(--line);
  padding: 3px;
}
.look canvas {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 1;
  border-radius: 8px;
  background: radial-gradient(ellipse at 65% 20%, #fdfcff, #eeeafa 65%, #dbd6f2);
}
.look span {
  padding-block: 5px 3px;
  overflow-wrap: anywhere;
}
.look:hover {
  color: var(--purple);
  box-shadow: inset 0 0 0 1px #b6ade7;
}
.look[aria-pressed='true'] {
  box-shadow: inset 0 0 0 2px var(--purple);
  font-weight: 650;
}
.look svg {
  position: absolute;
  right: 6px;
  top: 6px;
  padding: 2px;
  color: white;
  background: var(--purple);
  border-radius: 50%;
  box-shadow: 0 0 0 1px #ffffffab;
  stroke-width: 3px;
}
.look-caption,
.motion {
  display: flex;
  align-items: center;
  gap: 6px;
}
.look-caption {
  justify-content: space-between;
  margin-block: 8px 2px;
  min-height: 44px;
  gap: 12px;
}
.look-caption .note {
  margin: 0;
}
.motion svg {
  color: var(--purple);
}
.compare {
  touch-action: none;
  user-select: none;
  min-width: 116px;
  padding: 7px 10px;
  font-size: 12px;
}
.compare[aria-pressed='true'] {
  border-color: #b6abea;
}
@container (max-width: 300px) {
  .looks {
    gap: 6px 4px;
  }
  .look {
    font-size: 11px;
    padding: 2px;
  }
  .look svg {
    width: 14px;
    height: 14px;
    top: 4px;
    right: 4px;
  }
  .look-caption {
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
  }
}
</style>
