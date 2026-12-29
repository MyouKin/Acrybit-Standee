<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { RefreshCw } from '@lucide/vue'
import { api } from '../../network/api'
import { desk } from '../../app/desk'
type Compute = {
  ram: number
  vram: number | null
  utilization: number
  loaded: boolean
  gpu_offload: boolean | null
  creating: boolean
}
const d = desk()
const info = ref<Compute>(),
  pending = ref(false)
let timer = 0,
  closed = false
function gib(size: number) {
  return (size / 1024).toFixed(1) + ' GiB'
}
async function update(release = false) {
  clearTimeout(timer)
  if (pending.value) return
  pending.value = true
  try {
    if (release) d.stop()
    info.value = await api<Compute>('compute', { method: release ? 'DELETE' : 'GET' })
    if (release) d.notify('本机对话模型已卸载')
  } finally {
    pending.value = false
    if (!closed) timer = window.setTimeout(() => d.guard(() => update()), 10000)
  }
}
onMounted(() => void d.guard(() => update()))
onBeforeUnmount(() => {
  closed = true
  clearTimeout(timer)
})
</script>
<template>
  <div class="compute" v-if="info">
    <div>
      <b>{{
        info.creating
          ? '正在制作角色'
          : info.loaded
            ? info.gpu_offload
              ? '本机模型 · 允许 GPU 加速'
              : '本机模型 · CPU 运行中'
            : '本机对话模型未加载'
      }}</b>
      <button type="button" title="刷新内存与显存" :disabled="pending" @click="d.guard(() => update())">
        <RefreshCw :size="14" />
      </button>
      <button
        type="button"
        class="link push"
        v-if="info.loaded"
        :disabled="pending"
        @click="d.guard(() => update(true))"
      >
        卸载模型
      </button>
    </div>
    <small
      >可用内存 {{ gib(info.ram) }} ·
      {{
        info.vram === null
          ? '未检测到可监测的显卡'
          : '可用显存 ' + gib(info.vram) + ' · GPU ' + info.utilization + '%'
      }}</small
    >
  </div>
</template>
<style scoped>
.compute {
  margin: 10px 0;
  padding: 11px 13px;
  border-radius: 12px;
  background: #f5f6fa;
}
.compute > div {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 12px;
  color: #565277;
  min-height: 24px;
}
.compute small {
  display: block;
  margin-top: 4px;
  font-variant-numeric: tabular-nums;
}
</style>
