<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { desk } from '../../app/desk'

// Separate DOM layer. The board camera never enters the compositor or remote encoders.
const { stats, stage } = desk()
const screen = ref<HTMLCanvasElement>()
let timer = 0,
  last = 0,
  decoding = false,
  stopped = false
async function refresh() {
  if (performance.now() - last > 1200) stats.mirrorStatus = 'stale'
  if (stopped || decoding || stats.p4Saving) return
  decoding = true
  try {
    const rear = stats.rearOnly
    const jpeg = await stage.remote.previewFrame(rear)
    if (!jpeg || stopped) return
    const image = await createImageBitmap(jpeg)
    try {
      if (stopped || rear !== stats.rearOnly || image.width !== 320 || image.height !== 480) return
      screen.value!.getContext('2d', { alpha: false })!.drawImage(image, 0, 0)
      last = performance.now()
      stats.mirrorStatus = 'live'
    } finally {
      image.close()
    }
  } catch {
    // Leave the last frame briefly visible while the board recovers.
  } finally {
    decoding = false
  }
}
onMounted(() => {
  last = performance.now()
  stats.mirrorStatus = 'waiting'
  timer = window.setInterval(refresh, 160)
  void refresh()
})
onBeforeUnmount(() => {
  stopped = true
  clearInterval(timer)
  stats.mirrorStatus = 'off'
})
</script>
<template>
  <canvas
    ref="screen"
    id="p4-mirror"
    width="320"
    height="480"
    aria-label="实机画面"
    :style="{ visibility: stats.mirrorStatus === 'live' ? 'visible' : 'hidden', pointerEvents: 'none' }"
  />
</template>
