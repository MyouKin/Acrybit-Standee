<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import {
  RefreshCw,
  MonitorSmartphone,
  PanelsTopLeft,
  Camera,
  Maximize,
  Moon,
  Smartphone,
  SlidersHorizontal,
  Sparkles,
  Cpu,
  Cable,
} from '@lucide/vue'
import qr from 'qrcode-generator'
import { desk, desktop } from '../../app/desk'
import { api, json } from '../../network/api'
import type { Display, Device } from '../../network/types'
import Range from '../controls/Range.vue'
import P4Calibration from './P4Calibration.vue'
import FramingSwitch from '../controls/FramingSwitch.vue'
import kit from '../../../../tools/device_simulator/waveshare.json'
import { prototypeGeometry } from '../../calibration/geometry'
import { looks } from '../../compositor/looks'

const d = desk(),
  { ui, stats, v, guard } = d
const native: Display = { ...kit.display, format: 'jpeg' }
const boardCharacter = computed(
  () => ui.data?.characters.find(c => c.id === stats.p4Character)?.name || stats.p4Character,
)
const synced = computed(
  () => stats.p4Character === ui.character?.id && v.p4Local && !stats.hostOnly && stats.p4Pose,
)
const switching = computed(
  () =>
    !!ui.character && ui.character.id !== stats.p4Character && stats.p4Characters.includes(ui.character.id),
)
const connection = computed(() => {
  if (!stats.p4) return ui.window.openP4 ? '仅预览' : '等待 USB 连接'
  if (stats.asleep) return '设备已熄屏'
  if (stats.hostOnly || !stats.p4Character || !v.p4Local) return 'USB 逐帧同步'
  if (switching.value) return '正在切换角色'
  return synced.value ? '动作参数同步' : '板端播放'
})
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
  <div class="heading">
    <h3>显示与设备</h3>
    <span class="connection push" :class="{ live: stats.p4 }" role="status">
      <i class="presence" :class="{ sleeping: !stats.p4 }"></i>{{ connection }}
    </span>
  </div>
  <section class="kit">
    <Smartphone :size="25" />
    <div>
      <strong>微雪 P4 · 3.5″</strong>
      <p>{{ kit.soc }} + {{ kit.wireless }} · {{ kit.camera }} · {{ kit.variant }}</p>
    </div>
    <b>{{ native.width }} × {{ native.height }}</b>
  </section>
  <p class="note" v-if="!stats.p4">
    {{
      ui.window.openP4
        ? '当前只预览。要连接已绑定的实机，启动时去掉 --p4。'
        : '已绑定的设备接入 UART 口后自动连接。离线也能预览触控。'
    }}
  </p>
  <p class="note" v-else-if="stats.p4Character && v.p4Local && !stats.hostOnly" aria-live="polite">
    板载角色 · <b :title="stats.p4Character">{{ boardCharacter }}</b>。
    <template v-if="switching">正在切换到「{{ ui.character?.name }}」。</template>
    <template v-else-if="synced">只同步动作参数和设置，画面由设备绘制。</template>
    <template v-else-if="ui.character && ui.character.id !== stats.p4Character">
      当前预览「{{ ui.character.name }}」。要让实机显示这个角色，请在「播放方式」中选择逐帧同步。
    </template>
    <template v-else>设备独立播放，设置变化时同步。</template>
  </p>
  <p v-else class="note">电脑通过 USB 持续发送当前角色画面。</p>
  <p v-if="stats.hostOnly" class="note">
    {{ stats.vrm ? '3D 模型' : '非板载角色或录制动作' }}由主机渲染，连接 P4
    后自动逐帧同步。切回板载角色会恢复你的播放设置。
  </p>
  <FramingSwitch />
  <button v-if="stats.canPeace" class="secondary" :aria-pressed="stats.peaceActive" @click="d.stage.peace()">
    <Sparkles :size="16" />右手比耶 · 眯眼笑
    <span aria-hidden="true">{{ stats.peaceActive ? '已开启' : '已关闭' }}</span>
  </button>
  <P4Calibration v-if="ui.character" />
  <div class="device-rows">
    <label class="row">
      <span><Sparkles :size="16" />角色滤镜</span>
      <select v-model="v.look.id">
        <option v-for="look in looks" :key="look.id" :value="look.id">{{ look.name }}</option>
      </select>
    </label>
    <label class="row">
      <span><SlidersHorizontal :size="16" />屏幕触控按钮</span>
      <input type="checkbox" :checked="stats.panelControls" @change="d.stage.panelAction('controls')" />
    </label>
    <label class="row">
      <span><Moon :size="16" />5 分钟自动熄屏</span>
      <input type="checkbox" :checked="stats.autoSleep" @change="d.stage.panelAction('sleep')" />
    </label>
  </div>
  <p class="note">
    轻点空白处显示或收起按钮。<template v-if="!stats.upperOnly">长按切换视角。</template
    >展开「画幅与后摄校准」可查看实机画面。
  </p>
  <div v-if="ui.device">
    <details v-if="stats.p4Character && !stats.hostOnly">
      <summary>播放方式</summary>
      <div class="tabs" role="group" aria-label="P4 播放方式">
        <button type="button" :aria-pressed="v.p4Local" @click="d.stage.setLocalPlayback(true)">
          <Cpu :size="16" />板端播放
        </button>
        <button type="button" :aria-pressed="!v.p4Local" @click="d.stage.setLocalPlayback(false)">
          <Cable :size="16" />逐帧同步
        </button>
      </div>
      <p class="note">
        <template v-if="stats.p4Characters.length > 1">
          设备内置 {{ stats.p4Characters.length }} 位角色。板端播放时，在工作室选择内置角色即可同步切换。
        </template>
        <template v-else>板载角色 · {{ boardCharacter }}。</template>
        逐帧模式支持其他桌面角色，帧率受 USB 传输速度影响。
      </p>
    </details>
    <div class="readings">
      <div>
        <small>已连接</small><b>{{ ui.device.device_count }} 台</b>
      </div>
      <div v-if="synced">
        <small>动作参数</small><b>{{ stats.motionSent }} 包</b>
      </div>
      <div v-else>
        <small>已发送</small><b>{{ stats.frames }} 帧</b>
      </div>
      <div>
        <small>触摸回传</small><b id="touches">{{ stats.touches }}</b>
      </div>
    </div>
    <details>
      <summary>模拟终端与 P4 测试</summary>
      <p class="note">模拟器固定使用微雪 P4 的屏幕与机身尺寸。独立终端可测试手机连接。</p>
      <button class="secondary wide" @click="open(true)"><PanelsTopLeft />微雪 P4 模拟器</button>
      <button class="secondary wide" @click="open()"><MonitorSmartphone />打开独立模拟终端</button>
    </details>
    <details>
      <summary>手机与局域网接入</summary>
      <p class="note">
        开启后，同一网络内持码的设备可查看合成画面并回传触摸，包括桌面上的后摄背景和字幕。P4 的实机预览仅经
        USB 在本机显示，不转发至网络。仅在可信网络使用，连接为明文。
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
      <p class="note">{{ kit.lcd }} · {{ kit.bus }} · {{ kit.touch }} · {{ kit.active_mm.join(' × ') }} mm</p>
      <button class="link" @click="guard(usePrototype)">
        应用原型尺寸与输出 · {{ native.width }} × {{ native.height }} · {{ native.fps }} FPS
      </button>
      <form @submit.prevent="guard(apply)">
        <h4>软件终端输出</h4>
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
        <p class="note">网络终端共用一个画面档位。调整宽高不会改变 P4 屏幕和模拟器的尺寸。</p>
      </form>
    </details>
  </div>
  <details v-if="desktop">
    <summary>桌宠窗口设置</summary>
    <div class="chips">
      <button
        :aria-pressed="ui.window.width === native.width && ui.window.height === native.height"
        @click="guard(() => resize(native.width, native.height))"
      >
        {{ native.width }} × {{ native.height }}
      </button>
    </div>
    <form class="row" @submit.prevent="guard(() => resize(win.width, win.height))">
      <input type="number" aria-label="窗口宽度" min="240" max="2400" v-model.number="win.width" required />×
      <input type="number" aria-label="窗口高度" min="320" max="2400" v-model.number="win.height" required />
      <button class="secondary">调整尺寸</button>
    </form>
    <p class="note">切换为桌宠后按所选逻辑尺寸显示。透明桌面需要无边框和系统合成器。</p>
    <div class="buttons">
      <button class="secondary" @click="guard(fullscreen)">
        <Maximize :size="15" />{{ ui.window.fullscreen ? '退出全屏' : '全屏' }}
      </button>
      <button class="secondary" @click="guard(frame)">
        {{ ui.window.framed ? '改为无边框' : '改为系统边框' }}
      </button>
    </div>
  </details>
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
<style scoped>
.connection,
.kit,
.device-rows span {
  display: flex;
  align-items: center;
  gap: 9px;
}
.connection {
  font-size: 12px;
  color: var(--muted);
}
.connection.live {
  color: #168468;
}
.kit {
  padding: 15px 13px;
  border-radius: 15px;
  background: linear-gradient(117deg, #eeedff, #f4f5fc 65%, #edf5fb);
  line-height: 1.55;
}
.kit svg,
.device-rows svg {
  color: #7866ce;
  flex: none;
}
.kit strong {
  font-size: 15px;
}
.kit p {
  color: #706f8d;
  font-size: 11px;
  margin-top: 2px;
}
.kit b {
  margin-left: auto;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: #535676;
}
.device-rows .row {
  min-height: 40px;
}
.device-rows select {
  width: 122px;
  flex: none;
}
@container (max-width: 350px) {
  .kit svg {
    display: none;
  }
  .kit {
    padding: 11px;
  }
}
</style>
