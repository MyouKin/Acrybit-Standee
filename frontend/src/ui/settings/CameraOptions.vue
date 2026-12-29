<script setup lang="ts">
import Numeric from '../controls/Numeric.vue'
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { RefreshCw } from '@lucide/vue'
import { devices, type CameraSettings } from '../../camera/provider'
const cfg = defineModel<CameraSettings>({ required: true })
defineProps<{ label: string }>()
const list = ref<MediaDeviceInfo[]>([])
async function scan() {
  list.value = await devices().catch(() => [])
}
onMounted(() => {
  void scan()
  navigator.mediaDevices?.addEventListener('devicechange', scan)
})
onBeforeUnmount(() => navigator.mediaDevices?.removeEventListener('devicechange', scan))
</script>
<template>
  <div class="row">
    <select v-model="cfg.id" :aria-label="label">
      <option value="">系统默认{{ label }}</option>
      <option v-for="(item, i) in list.filter(i => i.deviceId)" :key="item.deviceId" :value="item.deviceId">
        {{ item.label || '摄像头 ' + (i + 1) }}
      </option>
      <option v-if="cfg.id && !list.some(i => i.deviceId === cfg.id)" :value="cfg.id">
        上次的设备（未找到）
      </option>
    </select>
    <button class="secondary" title="刷新设备" @click="scan"><RefreshCw :size="15" /></button>
  </div>
  <div class="fields">
    <label class="field">宽度<Numeric v-model="cfg.width" min="160" max="4096" /></label>
    <label class="field">高度<Numeric v-model="cfg.height" min="120" max="2160" /></label>
    <label class="field">帧率<Numeric v-model="cfg.fps" min="1" max="60" /></label>
  </div>
</template>
