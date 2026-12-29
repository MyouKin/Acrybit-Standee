<script setup lang="ts">
import { ref, provide, onMounted, onBeforeUnmount, computed, nextTick } from 'vue'
import {
  Ellipsis,
  Smartphone,
  Sparkles,
  Pin,
  PinOff,
  Settings2,
  Minus,
  X,
  Mic,
  ArrowUp,
  Square,
  Volume2,
  VolumeX,
  ChevronDown,
  Check,
  Plus,
  Upload,
  MessageCircle,
  Scan,
  ScanFace,
  PersonStanding,
  Focus,
  LoaderCircle,
  CameraOff,
  Maximize,
  Minimize,
  Camera,
  AudioLines,
} from '@lucide/vue'
import { createDesk, deskKey, desktop, standalone, kindName } from './desk'
import { clamp } from '../motion/pose'
import { inverseQuad, type Point } from '../calibration/geometry'
import { centered, cropFor, editCrop } from '../calibration/placement'
import Studio from '../ui/Studio.vue'
import Creator from '../ui/character/Creator.vue'
import PanelControls from '../ui/device/PanelControls.vue'
import PanelMirror from '../ui/device/PanelMirror.vue'
import kit from '../../../tools/device_simulator/waveshare.json'

const mark = import.meta.env.BASE_URL + 'mark.svg'
const d = createDesk(),
  { ui, v, stats, cfg, guard } = d
provide(deskKey, d)
const canvas = ref<HTMLCanvasElement>()
const message = ref<HTMLInputElement>()
const files = ref<HTMLInputElement>()
const active = computed(() => stats.tracker || v.mode === 'camera' || ui.recording)
const device = computed(() => !standalone && ui.window.studio && ui.tab === 'screen')
const connected = computed(() => stats.p4 || d.stage?.direct?.state.status === 'ready')
const loading = computed(() => ui.loading || (d.local?.busy.value ? '本地文件' : ''))
const busy = computed(() => ui.busy || stats.speaking)
const clear = computed(() => v.mode === 'clear' && !ui.window.studio)
const chassis = {
  '--body-ratio': kit.body_mm[0] / kit.body_mm[1],
  '--screen-width': (100 * kit.active_mm[0]) / kit.body_mm[0] + '%',
  '--corner': (100 * kit.radius_mm) / kit.body_mm[0] + '% / ' + (100 * kit.radius_mm) / kit.body_mm[1] + '%',
}
let press = 0
let dragStart:
  { id: string; view: typeof stats.view; left: number; top: number; x: number; y: number } | undefined
let dragged = false
const moving = computed(
  () => ui.movingFigure && ui.window.studio && !ui.clean && !stats.asleep && !stats.p4Saving,
)
function pressed(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return
  press = e.timeStamp
  dragged = false
  if (!moving.value || !ui.character) return
  const id = ui.character.id,
    view = stats.view
  const [left, top] = coords(e)
  const { x, y } = cropFor(v.board, id, view) ?? centered()
  dragStart = { id, view, left, top, x, y }
  canvas.value?.setPointerCapture(e.pointerId)
}
function cancelPress() {
  press = 0
  dragged = false
  dragStart = undefined
}
const coords = (e: PointerEvent | MouseEvent) => {
  const b = canvas.value!.getBoundingClientRect()
  return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height] as Point
}
function pointer(e: PointerEvent) {
  const start = dragStart
  if (start && e.isPrimary && moving.value && canvas.value?.hasPointerCapture(e.pointerId)) {
    if (ui.character?.id !== start.id || stats.view !== start.view) return
    const [x, y] = coords(e)
    const dx = Math.round((x - start.left) * 320),
      dy = Math.round((y - start.top) * 480)
    if (!dragged && Math.abs(dx) + Math.abs(dy) < 3) return
    dragged = true
    try {
      editCrop(v.board, start.id, start.view, {
        x: clamp(start.x + dx, -320, 320),
        y: clamp(start.y + dy, -480, 480),
      })
    } catch (error) {
      dragStart = undefined
      d.report(error)
    }
    return
  }
  if (ui.available && !ui.corners) d.stage.point(...coords(e))
}
function touched(e: MouseEvent) {
  if (dragged) {
    dragged = false
    press = 0
    return
  }
  if (ui.extra || ui.drawer) {
    ui.extra = ui.drawer = false
    return
  }
  if (!ui.available || ui.corners) return
  const [x, y] = coords(e)
  if (ui.window.studio && !ui.clean) {
    const held = press && e.timeStamp - press >= 550
    press = 0
    if (stats.asleep) return d.stage.panelAction('wake')
    if (held && !stats.upperOnly) return d.stage.panelAction('view')
    if (device.value && ((x >= 0.8 && y * 480 < 290) || !d.stage.onFigure(x, y)))
      return d.stage.panelAction('controls')
  }
  d.stage.touch(x, y)
}
const holding = ref(false)
function cancelHeld() {
  if (holding.value && ui.recording) d.stop()
  holding.value = false
}
function release(e: KeyboardEvent) {
  if (e.key !== 'F2' || !holding.value) return
  holding.value = false
  if (ui.recording) {
    void guard(d.record)
    message.value?.focus()
  }
}
function key(e: KeyboardEvent) {
  if (e.isComposing || document.querySelector('dialog[open]')) return
  if (!standalone && e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
    if (e.repeat || holding.value || ui.recording || ui.transcribing || !ui.available || ui.loading) return
    if (ui.clean || (e.target instanceof HTMLElement && e.target.closest('.studio'))) return
    e.preventDefault()
    if (ui.window.studio) ui.tab = 'chat'
    holding.value = true
    void guard(d.record)
    return
  }
  if (e.key === 'Escape') {
    if (ui.corners) {
      ui.corners = false
      d.stage.solo = 'both'
    } else if (ui.extra || ui.drawer) ui.extra = ui.drawer = false
    else if (ui.clean) ui.clean = false
    else if (busy.value || ui.recording || ui.transcribing) d.stop()
    else if (ui.window.studio && !['perform', 'appearance'].includes(ui.tab)) ui.tab = 'perform'
    else if (ui.window.fullscreen) void guard(d.fullscreen)
  } else if (e.key === 'F11') {
    e.preventDefault()
    void guard(d.fullscreen)
  } else if ((e.ctrlKey || e.metaKey) && desktop && e.key === ',') {
    e.preventDefault()
    void d.studio()
  } else if ((e.ctrlKey || e.metaKey) && !standalone && e.key === 'k') {
    e.preventDefault()
    ui.clean = false
    if (ui.window.studio) ui.tab = 'chat'
    void nextTick(() => message.value?.focus())
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'h') {
    e.preventDefault()
    ui.clean = !ui.clean
  }
}
function adjust(index: number, e: PointerEvent) {
  if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return
  const p: Point = coords(e)
  const arr = [...v.cal.corners]
  arr[index] = [clamp(p[0], 0, 1), clamp(p[1], 0, 1)]
  if (inverseQuad(arr)) v.cal.corners = arr
}
function drop(e: DragEvent) {
  ui.drag = false
  if (e.dataTransfer && ui.available) void guard(() => d.upload(Array.from(e.dataTransfer!.files)))
}
function pick() {
  if (files.value?.files?.length) {
    const list = Array.from(files.value.files)
    files.value.value = ''
    void guard(() => d.upload(list))
  }
}
function reload() {
  location.reload()
}
function mini() {
  window.stand?.minimize()
}
function dismiss() {
  if (window.stand) window.stand.close()
}
function enter(e: KeyboardEvent) {
  if (!e.isComposing && !ui.recording && !ui.transcribing) void guard(d.send)
}
function context(e: MouseEvent) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  e.preventDefault()
  if (ui.clean) ui.clean = false
  else if (ui.available && !ui.window.studio) void d.studio(true)
}
onMounted(() => {
  window.addEventListener('keydown', key)
  window.addEventListener('keyup', release)
  window.addEventListener('blur', cancelHeld)
  if (!standalone) window.addEventListener('pagehide', d.close)
  void d.start(canvas.value!)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', key)
  window.removeEventListener('keyup', release)
  window.removeEventListener('blur', cancelHeld)
  window.removeEventListener('pagehide', d.close)
  d.close()
})
</script>

<template>
  <main
    :class="{
      workbench: ui.window.studio,
      shell: !ui.window.studio,
      focusMode: ui.window.studio && ui.clean,
      clear,
      framed: ui.window.framed,
      alpha: ui.window.composited,
    }"
    @dragover.prevent="ui.drag = true"
    @dragleave.self="ui.drag = false"
    @drop.prevent="drop"
  >
    <header v-if="ui.window.studio && !ui.clean" class="studio-bar">
      <div class="studio-logo"><img :src="mark" alt="" />Acrybit <span>Studio</span></div>
      <button
        class="studio-role"
        title="切换或导入角色"
        aria-label="切换或导入角色"
        :disabled="!ui.available"
        :aria-expanded="ui.tab === 'library'"
        @click="ui.tab = ui.tab === 'library' ? 'perform' : 'library'"
      >
        <b>{{ ui.character?.name || '选择角色' }}</b>
        <small v-if="ui.character && ['live2d', 'vrm'].includes(ui.character.kind)">{{
          kindName[ui.character.kind]
        }}</small>
        <ChevronDown />
      </button>
      <div class="studio-tools" v-if="ui.available">
        <button
          v-if="d.stage.director.capturing && ui.tab !== 'perform'"
          class="take-stop"
          @click="
            () => {
              d.stage.director.end()
              ui.tab = 'perform'
            }
          "
        >
          <Square fill="currentColor" />{{ d.stage.director.state.armed ? '取消录制' : '停止录制' }}
        </button>
        <button v-if="active" title="关闭摄像头和麦克风" @click="d.pause"><CameraOff /></button>
        <button
          v-if="!standalone || d.stage.direct?.state.available"
          class="device-link"
          :class="{ connected }"
          title="显示与设备"
          aria-label="显示与设备"
          :aria-pressed="ui.tab === 'screen'"
          @click="ui.tab = ui.tab === 'screen' ? 'perform' : 'screen'"
        >
          <Smartphone />P4
        </button>
        <button
          aria-label="更多"
          title="更多"
          :aria-expanded="ui.tab === 'more'"
          @click="ui.tab = ui.tab === 'more' ? 'perform' : 'more'"
        >
          <Ellipsis />
        </button>
      </div>
      <div class="studio-tools window-buttons" v-if="desktop && !ui.window.framed">
        <button title="最小化" @click="mini"><Minus /></button>
        <button title="关闭" class="exit" @click="dismiss"><X /></button>
      </div>
    </header>
    <section
      class="stand"
      :class="{
        device,
        clean: ui.clean,
        night: v.mode === 'dusk',
        custom: !['sky', 'dusk'].includes(v.mode),
      }"
      @contextmenu="context"
      aria-label="立牌"
    >
      <div class="prototype" :style="chassis">
        <div class="viewport">
          <canvas
            ref="canvas"
            id="stage"
            :class="{ moving }"
            :data-character="ui.character?.id"
            :data-view="stats.view"
            :aria-label="device ? '微雪 P4 设备预览' : ui.window.studio ? '角色画面' : '桌宠'"
            @pointermove="pointer"
            @pointerdown="pressed"
            @lostpointercapture="dragStart = undefined"
            @pointercancel="cancelPress"
            @click="touched"
          />
          <PanelMirror
            v-show="!ui.comparing"
            v-if="ui.window.studio && stats.p4Preview && stats.p4Mirror && !stats.asleep && !ui.clean"
            :key="stats.p4Character + stats.view"
          />
          <PanelControls
            v-if="(device || stats.asleep) && ui.available && !ui.clean && !ui.corners && !stats.rearOnly"
          />
          <div v-if="ui.corners" class="corners">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <polygon :points="v.cal.corners.map(p => p.join(',')).join(' ')" />
            </svg>
            <button
              v-for="(p, i) in v.cal.corners"
              :key="i"
              :title="'调整顶点 ' + (i + 1)"
              :style="{ left: p[0] * 100 + '%', top: p[1] * 100 + '%' }"
              @pointerdown="($event.currentTarget as HTMLElement).setPointerCapture($event.pointerId)"
              @pointermove="adjust(i, $event)"
            >
              {{ i + 1 }}
            </button>
          </div>
        </div>
      </div>
      <div
        class="preview-dock"
        v-if="ui.window.studio && ui.available && !ui.clean && !device && !ui.corners && !stats.asleep"
      >
        <template v-if="!stats.upperOnly">
          <button :aria-pressed="stats.view === 'full'" @click="d.stage.setView('full')">
            <PersonStanding />全身
          </button>
          <button :aria-pressed="stats.view === 'upper'" @click="d.stage.setView('upper')">
            <ScanFace />上半身
          </button>
          <i></i>
        </template>
        <button
          v-if="stats.canPeace"
          :aria-pressed="stats.peaceActive"
          title="右手比耶 · 眯眼笑"
          @click="d.stage.peace()"
        >
          <Sparkles />比耶
        </button>
        <button
          :title="stats.mirrorStatus === 'live' ? '仅保存本机预览，不含实机回传画面' : '保存 PNG'"
          aria-label="截图"
          @click="d.stage.capture()"
        >
          <Camera />
        </button>
        <button title="专注预览" aria-label="专注预览" @click="ui.clean = true"><Scan /></button>
      </div>
      <header v-if="!ui.window.studio" class="topbar controls">
        <div class="brand"><img :src="mark" alt="" />Acrybit</div>
        <div class="top-actions glass">
          <button v-if="desktop" title="窗口置顶" :aria-pressed="ui.window.pin" @click="guard(d.pin)">
            <PinOff v-if="ui.window.pin" /><Pin v-else />
          </button>
          <button
            v-if="!ui.window.studio"
            title="工作室 · Ctrl + ,"
            aria-label="工作室"
            :aria-expanded="ui.window.studio"
            @click="guard(() => d.studio())"
          >
            <Settings2 />
          </button>
          <i v-if="desktop && !ui.window.framed"></i>
          <button v-if="desktop && !ui.window.framed" title="最小化" @click="mini()"><Minus /></button>
          <button v-if="desktop && !ui.window.framed" title="关闭" class="exit" @click="dismiss">
            <X />
          </button>
        </div>
      </header>
      <template v-if="ui.available && !standalone && (!ui.window.studio || ui.tab === 'chat')">
        <template v-if="!ui.window.studio">
          <div class="identity controls">
            <button
              class="name"
              title="切换角色"
              @click="
                () => {
                  ui.extra = !ui.extra
                  ui.drawer = false
                }
              "
            >
              <i class="presence" :class="{ sleeping: stats.present === false }"></i>
              <strong>{{ ui.character?.name }}</strong><ChevronDown :size="14" />
            </button>
            <Creator
              v-if="ui.character?.kind === 'portrait' && !(ui.window.studio && ui.tab === 'characters')"
              compact
            />
            <button v-if="active" class="glass pause" title="关闭摄像头和麦克风" @click="d.pause">
              <CameraOff :size="15" /> 暂停感知
            </button>
          </div>
          <div v-if="ui.extra" class="popover switcher">
            <button v-for="ch in ui.data?.characters" :key="ch.id" @click="guard(() => d.choose(ch))">
              <span>{{ ch.name }}</span><small>{{ kindName[ch.kind] }}</small
              ><Check v-if="ch.id === ui.character?.id" :size="15" />
            </button>
            <hr />
            <button @click="files?.click()"><Plus />导入立绘或模型</button>
          </div>
          <div class="actions controls">
            <button
              v-if="!stats.upperOnly"
              class="glass change-view"
              :title="stats.view === 'full' ? '切换到上半身' : '切换到全身'"
              @click="d.stage.setView(stats.view === 'full' ? 'upper' : 'full')"
            >
              <ScanFace v-if="stats.view === 'full'" /><PersonStanding v-else />
            </button>
            <button
              class="glass"
              title="对话记录"
              @click="
                () => {
                  ui.drawer = !ui.drawer
                  ui.extra = false
                }
              "
            >
              <MessageCircle />
            </button>
            <button class="glass" title="保存当前画面" @click="d.stage.capture()"><Camera /></button>
            <button class="glass" title="全屏 · F11" @click="guard(d.fullscreen)">
              <Minimize v-if="ui.window.fullscreen" /><Maximize v-else />
            </button>
            <button
              class="glass"
              title="隐藏界面 · 右键恢复"
              @click="
                () => {
                  ui.clean = true
                  ui.extra = ui.drawer = false
                }
              "
            >
              <Scan />
            </button>
          </div>
        </template>
        <section v-if="ui.drawer" class="popover history">
          <header>
            <h3>和 {{ ui.character?.name }} 的对话</h3>
            <button title="收起对话" @click="ui.drawer = false"><X /></button>
          </header>
          <div class="log">
            <p v-if="!ui.details?.history.length">{{ ui.character?.greeting }}</p>
            <p v-for="(h, i) in ui.details?.history.slice().reverse()" :key="i" :class="h.role">
              {{ h.content }}
            </p>
          </div>
        </section>
        <span class="sr-only" role="status" id="reply" aria-live="polite" :aria-busy="ui.busy">{{
          ui.reply
        }}</span>
        <div class="bottom controls">
          <div v-if="(ui.busy && !ui.reply) || ui.transcribing || ui.recording" class="thinking glass">
            <AudioLines v-if="ui.recording" /><LoaderCircle v-else class="spin" />
            {{
              ui.transcribing
                ? '正在转写'
                : ui.recording
                  ? holding
                    ? '松开 F2 转写'
                    : '再点一次麦克风结束录音'
                  : '正在想…'
            }}
          </div>
          <div class="composer glass">
            <button
              class="speak"
              :title="cfg.speech.enabled ? '关闭语音' : '开启语音'"
              :disabled="ui.voiceChanging"
              @click="guard(d.voiceToggle)"
            >
              <Volume2 v-if="cfg.speech.enabled" /><VolumeX v-else />
            </button>
            <span class="divider"></span>
            <input
              ref="message"
              v-model="ui.input"
              :placeholder="'和 ' + ui.character?.name + ' 聊聊…'"
              maxlength="3000"
              autocomplete="off"
              aria-label="消息"
              @keydown.enter="enter"
              @focus="ui.extra = false"
            />
            <button
              class="record"
              :class="{ lit: ui.recording || ui.transcribing }"
              :title="ui.recording ? '结束录音' : ui.transcribing ? '取消转写' : '语音输入'"
              aria-keyshortcuts="F2"
              aria-description="在立牌内按住 F2 录音，松开转写"
              @click="guard(d.record)"
            >
              <Square v-if="ui.recording || ui.transcribing" :size="16" fill="currentColor" /><Mic v-else />
            </button>
            <button v-if="busy && !ui.input.trim()" class="send" title="打断" @click="d.stop">
              <Square :size="16" fill="currentColor" />
            </button>
            <button
              v-else
              class="send"
              title="发送"
              :disabled="ui.recording || ui.transcribing"
              @click="ui.input.trim() ? guard(d.send) : message?.focus()"
            >
              <ArrowUp :size="22" stroke-width="2.35" />
            </button>
          </div>
        </div>
      </template>
      <button v-if="ui.clean" class="show-ui glass" title="恢复界面" @click="ui.clean = false">
        <Focus />
      </button>
      <div v-if="!ui.available && !ui.failed" class="starting">
        <img :src="mark" alt="Acrybit" /><LoaderCircle class="spin" />正在准备立牌
      </div>
      <div v-if="ui.failed" class="starting">
        <p>{{ ui.failed }}</p>
        <button class="primary" @click="reload">重试</button>
      </div>
      <div v-if="ui.notice || (loading && ui.available)" class="toast" role="status" @click="ui.notice = ''">
        {{ ui.notice || '正在加载 ' + loading }}
      </div>
    </section>
    <Studio v-if="ui.available" v-show="ui.window.studio && !ui.clean" />
    <div v-if="ui.drag" class="dnd" @dragleave="ui.drag = false">
      <Upload :size="32" /><b>松开以导入</b><span>角色文件或动作数据</span>
    </div>
    <input ref="files" type="file" hidden accept=".vrm,.zip,.jpg,.jpeg,.webp,.png" @change="pick" />
  </main>
</template>
