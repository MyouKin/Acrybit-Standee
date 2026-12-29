<script setup lang="ts">
import { defineAsyncComponent, ref, watch, computed } from 'vue'
import {
  ArrowLeft,
  PictureInPicture2,
  UserRound,
  MessagesSquare,
  AudioLines,
  Clapperboard,
  WandSparkles,
  Palette,
  ScanFace,
  Activity,
  Blocks,
  ChevronRight,
  SlidersHorizontal,
  Download,
  Pin,
  Maximize,
  MessageCircle,
} from '@lucide/vue'
import { desktop, desk, type Panel } from '../app/desk'
import { hosted } from '../web/models'
import Acting from './Acting.vue'
import Appearance from './Appearance.vue'
import RoleLibrary from './character/RoleLibrary.vue'

const d = desk(),
  { ui, stats, local, guard } = d
const Scene = defineAsyncComponent(() => import('./settings/Scene.vue'))
const Sensors = defineAsyncComponent(() => import('./settings/Sensors.vue'))
const panels =
  import.meta.env.MODE === 'standalone'
    ? {}
    : {
        components: defineAsyncComponent(() => import('./settings/Components.vue')),
        characters: defineAsyncComponent(() => import('./character/Characters.vue')),
        dialogue: defineAsyncComponent(() => import('./settings/Dialogue.vue')),
        voice: defineAsyncComponent(() => import('./settings/Voice.vue')),
        workshop: defineAsyncComponent(() => import('./character/Workshop.vue')),
        screen: defineAsyncComponent(() => import('./device/Screen.vue')),
        inspect: defineAsyncComponent(() => import('./settings/Inspect.vue')),
      }
const menu: [Panel, string, unknown][] = [
  ['chat', '和角色聊天', MessageCircle],
  ['characters', '人设与记忆', UserRound],
  ['workshop', '动作工坊', WandSparkles],
  ['dialogue', '对话设置', MessagesSquare],
  ['voice', '语音', AudioLines],
  ['scene', '场景与校准', SlidersHorizontal],
  ['sensors', '感知与追踪', ScanFace],
  ['components', '组件管理', Blocks],
  ['inspect', '调试信息', Activity],
]
const primary = computed(() => ui.tab === 'perform' || ui.tab === 'appearance')
const previous = ref<Panel>('perform'),
  parent = ref<Panel>('perform')
const content = ref<HTMLElement>()
const direct = d.stage.direct
const canFullscreen = desktop || document.fullscreenEnabled
const panel = computed(() => panels[ui.tab as keyof typeof panels])
const heading = computed(
  () =>
    menu.find(([key]) => key === ui.tab)?.[1] ??
    (ui.tab === 'library' ? '我的角色' : ui.tab === 'screen' ? '设备' : '更多'),
)
watch(
  () => ui.tab,
  (tab, from) => {
    if (from === 'perform' || from === 'appearance') previous.value = from
    if (primary.value) parent.value = tab
    else if (tab === 'sensors' && from === 'scene') parent.value = 'scene'
    else if (from === 'more' || (from === 'library' && tab === 'characters')) parent.value = from
    else parent.value = previous.value
    if (content.value) content.value.scrollTop = 0
  },
)
</script>
<template>
  <aside class="studio" aria-label="工作室">
    <nav v-if="primary" class="work-tabs" aria-label="工作区">
      <button :aria-pressed="ui.tab === 'perform'" @click="ui.tab = 'perform'"><Clapperboard />表演</button>
      <button :aria-pressed="ui.tab === 'appearance'" @click="ui.tab = 'appearance'"><Palette />画面</button>
    </nav>
    <div v-else class="work-back">
      <button aria-label="返回" title="返回" @click="ui.tab = parent"><ArrowLeft /></button>
      <b>{{ heading }}</b>
    </div>
    <div class="panel" ref="content">
      <div v-show="ui.tab === 'perform'"><Acting /></div>
      <template v-if="ui.window.studio && !ui.clean">
        <Appearance v-if="ui.tab === 'appearance'" />
        <RoleLibrary v-else-if="ui.tab === 'library'" />
        <template v-else-if="ui.tab === 'more'">
          <template v-if="!local">
            <button class="menu-item" v-for="[key, label, icon] of menu" :key="key" @click="ui.tab = key">
              <component :is="icon" />{{ label }}<ChevronRight />
            </button>
            <hr />
            <button v-if="desktop" class="menu-item" @click="d.studio(false)">
              <PictureInPicture2 />切换为桌宠
            </button>
            <a v-else href="./studio.html" class="menu-item"><Download />打开独立版 Studio</a>
          </template>
          <template v-else>
            <button class="menu-item" v-if="local.install.value" @click="guard(local.installWebApp)">
              <Download />安装到此设备
            </button>
            <a class="menu-item" v-if="hosted" href="./"><ChevronRight />连接本机工作室</a>
            <button class="menu-item" @click="ui.tab = 'library'">
              <UserRound />角色与 Live2D 组件<ChevronRight />
            </button>
          </template>
          <button class="menu-item" v-if="desktop" @click="guard(d.pin)" :aria-pressed="ui.window.pin">
            <Pin />{{ ui.window.pin ? '取消置顶' : '窗口置顶' }}
          </button>
          <button class="menu-item" v-if="canFullscreen" @click="guard(d.fullscreen)">
            <Maximize />切换全屏
          </button>
          <p class="note">
            Acrybit Studio · {{ Math.round(stats.fps) }} FPS
            <template v-if="local"> · {{ local.offline.value ? '离线就绪' : '在线运行' }}</template>
          </p>
        </template>
        <div v-else-if="ui.tab === 'chat'" class="log">
          <p v-if="!ui.details?.history.length">{{ ui.character?.greeting }}</p>
          <p v-if="ui.reply && ui.busy">{{ ui.reply }}</p>
          <p v-for="(h, i) in ui.details?.history.slice().reverse()" :key="i" :class="h.role">
            {{ h.content }}
          </p>
        </div>
        <template v-else-if="ui.tab === 'screen' && direct">
          <h3>微雪 P4 · USB</h3>
          <button v-if="direct.state.status === 'off'" class="primary" @click="direct.connect()">
            连接微雪 P4 · USB
          </button>
          <button v-else class="secondary" @click="direct.close()">
            {{ direct.state.status === 'waiting' ? '取消连接' : '停止送屏' }}
          </button>
          <p class="note" v-if="direct.state.status === 'ready'" role="status">
            已确认 {{ direct.state.frames }} 帧 · {{ direct.state.fps }} FPS ·
            {{ direct.state.tiles ? '分块' : '整帧' }} · 320 × 480
          </p>
          <p class="note" v-else-if="direct.state.status === 'waiting'" role="status">
            正在等待授权和 P4 固件回应…
          </p>
          <p class="note" v-else>
            连接 UART 口并关闭电脑端串口。发送角色前景，保留板载背景。切到后台会断开。
          </p>
        </template>
        <Scene v-else-if="ui.tab === 'scene'" />
        <Sensors v-else-if="ui.tab === 'sensors'" />
        <component v-else-if="!local && panel" :is="panel" />
      </template>
    </div>
  </aside>
</template>
