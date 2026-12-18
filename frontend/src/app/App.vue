<script setup lang="ts">
import { ref, provide, onMounted, onBeforeUnmount, computed, nextTick } from 'vue'
import {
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
  EyeOff,
  LoaderCircle,
  CameraOff,
  Maximize,
  Minimize,
  Camera,
  AudioLines,
} from '@lucide/vue'
import { createDesk, deskKey, desktop, kindName, stateName } from './desk'
import { clamp } from '../motion/pose'
import { inverseQuad, type Point } from '../calibration/geometry'
import Studio from '../ui/Studio.vue'
import Creator from '../ui/Creator.vue'

const d = createDesk(),
  { ui, v, stats, cfg, guard } = d
provide(deskKey, d)
const canvas = ref<HTMLCanvasElement>()
const message = ref<HTMLInputElement>()
const files = ref<HTMLInputElement>()
const active = computed(() => stats.tracker || v.mode === 'camera' || ui.recording)
const busy = computed(() => ui.busy || stats.speaking)
const clear = computed(() => v.mode === 'clear' && !ui.window.studio)
const coords = (e: PointerEvent | MouseEvent) => {
  const b = canvas.value!.getBoundingClientRect()
  return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height] as Point
}
function pointer(e: PointerEvent) {
  if (ui.available && !ui.corners) d.stage.point(...coords(e))
}
function touched(e: MouseEvent) {
  if (ui.extra || ui.drawer) {
    ui.extra = ui.drawer = false
    return
  }
  if (ui.available && !ui.corners) d.stage.touch(...coords(e))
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
  if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
    if (e.repeat || holding.value || ui.recording || ui.transcribing || !ui.available || ui.loading) return
    if (ui.clean || (e.target instanceof HTMLElement && e.target.closest('.studio'))) return
    e.preventDefault()
    holding.value = true
    void guard(d.record)
    return
  }
  if (e.key === 'Escape') {
    if (ui.corners) ui.corners = false
    else if (ui.extra || ui.drawer) ui.extra = ui.drawer = false
    else if (ui.clean) ui.clean = false
    else if (busy.value || ui.recording || ui.transcribing) d.stop()
    else if (ui.window.studio) void d.studio(false)
    else if (ui.window.fullscreen) void full()
  } else if (e.key === 'F11') {
    e.preventDefault()
    void full()
  } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
    e.preventDefault()
    void d.studio()
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault()
    ui.clean = false
    void nextTick(() => message.value?.focus())
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'h') {
    e.preventDefault()
    ui.clean = !ui.clean
  }
}
async function full() {
  if (window.stand) ui.window = await window.stand.fullscreen()
  else if (!document.fullscreenElement) await document.documentElement.requestFullscreen()
  else await document.exitFullscreen()
}
async function pin() {
  if (window.stand) ui.window = await window.stand.pin(!ui.window.pin)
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
  if (e.dataTransfer && ui.data) void guard(() => d.upload(e.dataTransfer!.files))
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
  else if (ui.available) void d.studio()
}
onMounted(() => {
  window.addEventListener('keydown', key)
  window.addEventListener('keyup', release)
  window.addEventListener('blur', cancelHeld)
  window.addEventListener('pagehide', d.close)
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
    class="shell"
    :class="{
      expanded: ui.window.studio,
      web: !desktop,
      clear,
      framed: ui.window.framed,
      alpha: ui.window.composited,
    }"
    @dragover.prevent="ui.drag = true"
    @dragleave.self="ui.drag = false"
    @drop.prevent="drop"
  >
    <section
      class="stand"
      :class="{ clean: ui.clean, night: v.mode === 'dusk', custom: !['sky', 'dusk'].includes(v.mode) }"
      @contextmenu="context"
      aria-label="立牌"
    >
      <canvas
        ref="canvas"
        id="stage"
        :data-character="ui.character?.id"
        :data-view="stats.view"
        @pointermove="pointer"
        @click="touched"
      />
      <header class="topbar controls">
        <div class="brand"><img src="/mark.svg" alt="" />Acrybit</div>
        <div class="top-actions glass">
          <button v-if="desktop" title="窗口置顶" :aria-pressed="ui.window.pin" @click="guard(pin)">
            <PinOff v-if="ui.window.pin" /><Pin v-else />
          </button>
          <button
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
      <template v-if="ui.available">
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
          <button class="glass" title="全屏 · F11" @click="guard(full)">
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
        <img src="/mark.svg" alt="Acrybit" /><LoaderCircle class="spin" />正在准备立牌
      </div>
      <div v-if="ui.failed" class="starting">
        <p>{{ ui.failed }}</p>
        <button class="primary" @click="reload">重试</button>
      </div>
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
      <div
        v-if="ui.notice || (ui.loading && ui.available)"
        class="toast"
        role="status"
        @click="ui.notice = ''"
      >
        {{ ui.notice || '正在加载 ' + ui.loading }}
      </div>
    </section>
    <Studio v-if="ui.window.studio && ui.available" />
    <div v-if="ui.drag" class="dnd" @dragleave="ui.drag = false">
      <Upload :size="32" /><b>松开，添加新角色</b><span>一张立绘，或完整模型 ZIP</span>
    </div>
    <input ref="files" type="file" hidden accept=".zip,.jpg,.jpeg,.webp,.png" @change="pick" />
  </main>
</template>
