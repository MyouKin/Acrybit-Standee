<script setup lang="ts">
import { ref } from 'vue'
import { ImagePlus, SlidersHorizontal } from '@lucide/vue'
import { desk, desktop } from '../app/desk'
import type { Background } from '../compositor/scene'
import PortraitFilters from './controls/PortraitFilters.vue'
import Position from './controls/Position.vue'

const d = desk(),
  { v, ui } = d
const picker = ref<HTMLInputElement>()
const position = ref(false)
const modes: [Background, string][] = [
  ['sky', '晴空'],
  ['dusk', '暮色'],
  ['color', '纯色'],
  ['clear', '透明'],
  ['camera', '后置摄像头'],
]
function change(mode: Background, file?: File) {
  void d.guard(() => d.background(mode, file))
}
function pick(input: HTMLInputElement) {
  const file = input.files?.[0]
  input.value = ''
  if (file) change(file.type.startsWith('video/') ? 'video' : 'picture', file)
}
</script>
<template>
  <div class="heading effect-heading">
    <h4 class="group-title">角色滤镜</h4>
    <button
      class="link push"
      title="场景、镜头与观察点校准"
      @click="
        () => {
          ui.sceneSection = '校准'
          ui.tab = 'scene'
        }
      "
    >
      <SlidersHorizontal :size="15" />校准
    </button>
  </div>
  <PortraitFilters />
  <div class="backdrop-choice">
    <label for="backdrop">背景</label>
    <select
      id="backdrop"
      :value="v.mode"
      @change="change(($event.target as HTMLSelectElement).value as Background)"
    >
      <option
        v-for="[mode, label] in modes"
        :key="mode"
        :value="mode"
        :disabled="mode === 'clear' && desktop && !ui.window.composited"
      >
        {{ label }}
      </option>
      <option v-if="!modes.some(([mode]) => mode === v.mode)" :value="v.mode" disabled>
        {{ v.mode === 'picture' ? '自选图片' : v.mode === 'video' ? '自选视频' : '校准图' }}
      </option>
    </select>
    <input v-if="v.mode === 'color'" type="color" aria-label="背景颜色" v-model="v.color" />
    <button class="secondary" title="导入背景图片或视频" @click="picker?.click()"><ImagePlus /></button>
    <input type="file" ref="picker" hidden accept="image/*,video/*" @change="pick(picker!)" />
  </div>
  <details class="fold" @toggle="position = ($event.currentTarget as HTMLDetailsElement).open">
    <summary>位置与光影</summary>
    <Position v-if="position" />
  </details>
</template>
