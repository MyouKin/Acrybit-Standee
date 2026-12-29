<script setup lang="ts">
import { RotateCcw } from '@lucide/vue'
import { desk, standalone } from '../../app/desk'
import Range from './Range.vue'
import P4Calibration from '../device/P4Calibration.vue'
const d = desk(),
  { v, ui } = d
</script>
<template>
  <P4Calibration
    v-if="
      d.stats.p4Adjust &&
      !d.stats.hostOnly &&
      v.p4Local &&
      d.stats.p4Characters.includes(ui.character?.id ?? '')
    "
  />
  <template v-else>
    <Range label="人物大小" :min="0.45" :max="2.5" v-model="v.scale" unit="×" />
    <Range label="左右位置" :min="-0.45" :max="0.45" v-model="v.offsetX" />
    <Range label="上下位置" :min="-0.45" :max="1" v-model="v.offsetY" />
    <button
      class="link"
      @click="
        () => {
          v.offsetX = v.offsetY = 0
          v.scale = 1
        }
      "
    >
      <RotateCcw :size="14" />还原位置
    </button>
    <label v-if="!d.stats.upperOnly" class="row">亚克力底座<input type="checkbox" v-model="v.base" /></label>
  </template>
  <label class="row">柔和投影<input type="checkbox" v-model="v.shadow" /></label>
  <label class="row">跟随背景光色<input type="checkbox" v-model="v.match" /></label>
  <label v-if="!standalone" class="row">对话字幕<input type="checkbox" v-model="v.subtitles" /></label>
</template>
