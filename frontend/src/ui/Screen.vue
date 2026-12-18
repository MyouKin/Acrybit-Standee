<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import {
  RefreshCw,
  MonitorSmartphone,
  PanelsTopLeft,
  Camera,
  Maximize,
  Minimize,
  ChevronsUp,
  RotateCw,
} from '@lucide/vue'
import qr from 'qrcode-generator'
import { desk, desktop } from '../app/desk'
import { api, json } from '../network/api'
import type { Display, Device } from '../network/types'
import Range from './Range.vue'
import FramingSwitch from './FramingSwitch.vue'
import kit from '../../../tools/device_simulator/waveshare.json'
import { prototypeGeometry } from '../calibration/geometry'

const d = desk(),
  { ui, stats, v, guard } = d
const native: Display = { ...kit.display, format: 'jpeg' }
const sizes = [
  [240, 320],
  [native.width, native.height],
  [480, 800],
  [720, 1280],
]
const win = ref({ width: ui.window.width, height: ui.window.height })
const target = ref<Display>({
  ...(ui.device?.display || native),
})
const ip = ref('')
const enlarged = ref(false)
// A Wi-Fi change can reorder the interface list while the panel is open.
const link = computed({
  get: () => (ui.device?.urls.includes(ip.value) ? ip.value : ui.device?.urls[0] || ''),
  set: (url: string) => (ip.value = url),
})
const payload = computed(() => (ui.device?.lan && link.value ? link.value + '#' + ui.device.code : ''))
const pairing = computed(() => {
  if (!payload.value) return null
  const code = qr(0, 'M')
  code.addData(payload.value)
  code.make()
  // Four CSS pixels per module at normal size, with a full four-module quiet zone.
  return { src: code.createDataURL(8, 32), size: (code.getModuleCount() + 8) * 4 }
})
function hostName(url: string) {
  return new URL(url).hostname
}
async function resize(w: number, h: number) {
  if (window.stand) {
    ui.window = await window.stand.resize(w, h)
    win.value = { width: ui.window.width, height: ui.window.height }
  }
}
async function frame() {
  if (!window.stand) return
  if (!ui.window.framed && v.mode === 'clear') await d.stage.scene.background('sky')
  await d.saveVisuals()
  await window.stand.frame(!ui.window.framed)
}
async function fullscreen() {
  if (window.stand) ui.window = await window.stand.fullscreen()
}
async function apply() {
  ui.device = await api<Device>('display', json(target.value, 'PUT'))
  d.notify('已应用显示输出设置')
}
async function usePrototype() {
  ui.device = await api<Device>('display', json(native, 'PUT'))
  target.value = { ...ui.device.display }
  await resize(native.width, native.height)
  const { screenW, screenH } = prototypeGeometry()
  Object.assign(v.cal, { screenW, screenH })
  await d.saveVisuals()
  d.notify('已应用微雪 3.5″ 尺寸与输出，保留现有镜头标定')
}
async function lan() {
  ui.device = await api<Device>('lan?enabled=' + !ui.device?.lan, { method: 'PUT' })
  ip.value = ''
  enlarged.value = false
}
function open(lab = false) {
  const code = ui.device!.code
  if (window.stand) window.stand.simulator(code, lab)
  else window.open((lab ? '/terminal/lab.html#' : '/terminal/#') + code, '_blank', 'noopener,noreferrer')
}
async function rotate() {
  ui.device = await api<Device>('display/rotate', { method: 'POST' })
}
function layer(e: Event) {
  d.stage.solo = (e.target as HTMLSelectElement).value as typeof d.stage.solo
}
onMounted(() => void d.display())
watch(
  () => JSON.stringify(ui.device?.display),
  () => {
    if (ui.device) target.value = { ...ui.device.display }
  },
)
</script>
<template>
  <div class="heading"><h3>显示与设备</h3></div>
  <div v-if="ui.device">
    <b>微雪 P4 3.5″ · {{ kit.variant }}</b>
    <p class="note">{{ kit.soc }} + {{ kit.wireless }} · {{ kit.lcd }} / {{ kit.bus }} · {{ kit.camera }}</p>
    <FramingSwitch />
    <p v-if="d.stats.p4" class="note">
      P4 已通过 USB
      连接。右上角风景键切换后摄、晴空和暮色，眼睛键隐藏或恢复背景。点空白处收起或显示按钮，长按画面切换视角。
    </p>
    <button class="link" @click="guard(usePrototype)">
      应用原型尺寸与输出 · {{ native.width }} × {{ native.height }} · {{ native.fps }} FPS
    </button>
    <button class="primary wide" @click="open(true)"><PanelsTopLeft />ESP32 选屏模拟器</button>
    <button class="secondary wide" @click="open()"><MonitorSmartphone />打开独立模拟终端</button>
    <div class="readings">
      <div>
        <small>已连接</small><b>{{ ui.device.device_count }} 台</b>
      </div>
      <div>
        <small>已发送</small><b>{{ stats.frames }} 帧</b>
      </div>
      <div>
        <small>触摸回传</small><b id="touches">{{ stats.touches }}</b>
      </div>
    </div>
    <details>
      <summary>手机与局域网接入</summary>
      <p class="note">
        开启后，同一网络内持码的设备可查看合成画面并回传触摸，包括桌面上的后摄背景和字幕。P4
        板载摄像头画面只留在板上。仅在可信网络使用，连接为明文。
      </p>
      <button class="secondary" @click="guard(lan)">{{ ui.device.lan ? '关闭局域网' : '开启局域网' }}</button>
      <template v-if="ui.device.lan">
        <p v-if="!pairing" class="hint">没有可用的 IPv4 地址，请检查电脑网络。</p>
        <div class="pairing" v-else :class="{ enlarged }">
          <button
            :aria-label="enlarged ? '缩小二维码' : '放大二维码'"
            :aria-expanded="enlarged"
            @click="enlarged = !enlarged"
          >
            <img :src="pairing.src" :width="pairing.size * (enlarged ? 2 : 1)" alt="本机配对二维码" />
          </button>
          <div>
            <b>用手机扫码连接</b>
            <select v-if="ui.device.urls.length > 1" v-model="link" aria-label="选择网卡">
              <option v-for="(url, index) in ui.device.urls" :key="url" :value="url">
                网卡 {{ index + 1 }} · {{ hostName(url) }}
              </option>
            </select>
            <p class="note">
              点击可{{ enlarged ? '缩小' : '放大' }}二维码。也可在手机浏览器打开下面的地址，输入配对码。
            </p>
            <code>{{ link }}</code>
          </div>
        </div>
      </template>
      <div class="row">
        配对码 <code>{{ ui.device.code }}</code><button
          class="link"
          @click="guard(rotate)"
          title="断开设备并更换配对码"
        >
          <RefreshCw :size="14" />换码
        </button>
      </div>
    </details>
    <details>
      <summary>画面输出与帧率</summary>
      <form @submit.prevent="guard(apply)">
        <div class="fields">
          <label class="field"
            >宽度<input type="number" v-model.number="target.width" min="80" max="1280" required
          /></label>
          <label class="field"
            >高度<input type="number" v-model.number="target.height" min="80" max="1920" required
          /></label>
          <label class="field"
            >帧率<input type="number" v-model.number="target.fps" min="1" max="60" required
          /></label>
        </div>
        <label class="row"
          >编码<select v-model="target.format">
            <option value="jpeg">JPEG</option>
            <option value="rgb565">RGB565 BE</option>
            <option value="png">PNG</option>
          </select></label
        >
        <Range
          label="JPEG 质量"
          :min="0.35"
          :max="1"
          v-model="target.quality"
          v-if="target.format === 'jpeg'"
        />
        <button class="secondary">应用输出设置</button>
        <p class="note">网络终端共用一个画面档位。USB 立牌独立输出 320 × 480，帧率随画面变化。</p>
      </form>
    </details>
  </div>
  <template v-if="desktop">
    <h4>立牌窗口</h4>
    <div class="chips">
      <button
        v-for="[w, h] in sizes"
        :key="w"
        :aria-pressed="ui.window.width === w && ui.window.height === h"
        @click="guard(() => resize(w, h))"
      >
        {{ w }} × {{ h }}
      </button>
    </div>
    <form class="row" @submit.prevent="guard(() => resize(win.width, win.height))">
      <input type="number" aria-label="窗口宽度" min="240" max="2400" v-model.number="win.width" required />×
      <input type="number" aria-label="窗口高度" min="320" max="2400" v-model.number="win.height" required />
      <button class="secondary">调整尺寸</button>
    </form>
    <p class="note">收起工作室后按所选逻辑尺寸显示。透明桌面需要无边框和系统合成器。</p>
    <div class="buttons">
      <button class="secondary" @click="guard(fullscreen)">
        <Maximize :size="15" />{{ ui.window.fullscreen ? '退出全屏' : '全屏' }}
      </button>
      <button class="secondary" @click="guard(frame)">
        {{ ui.window.framed ? '改为无边框' : '改为系统边框' }}
      </button>
    </div>
  </template>
  <h4>画面快照</h4>
  <div class="row">
    <select :value="d.stage.solo" aria-label="输出图层" @change="layer">
      <option value="both">完整画面</option>
      <option value="character">仅角色 · 透明</option>
      <option value="background">仅背景</option>
    </select>
    <button class="secondary" @click="d.stage.capture()"><Camera :size="15" />保存 PNG</button>
  </div>
</template>
