<script setup lang="ts">
import { computed } from 'vue'
import { Eye, EyeOff, Image, Moon, PersonStanding, ScanFace, Sparkles } from '@lucide/vue'
import { looks } from '../../compositor/looks'
import { desk } from '../../app/desk'

const { stage, stats, v } = desk()
const currentLook = computed(() => looks.find(look => v.look.id === look.id)?.name)
const backgrounds = ['当前场景', '晴空', '暮色']
</script>

<template>
  <button v-if="stats.asleep" class="wake" @click="stage.panelAction('wake')"><Moon />点击唤醒</button>
  <div
    v-else-if="stats.panelControls"
    class="panel-keys"
    :class="{ mirrored: stats.mirrorStatus === 'live' }"
    role="group"
    aria-label="设备触控"
  >
    <button
      aria-label="切换背景"
      :title="'切换背景 · ' + backgrounds[stats.panelMode]"
      @click="stage.panelAction('background')"
    >
      <Image />
      <span class="indicators"
        ><i v-for="(_, i) in backgrounds" :key="i" :class="{ active: i === stats.panelMode }"></i
      ></span>
    </button>
    <button :title="stats.panelVisible ? '隐藏背景' : '显示背景'" @click="stage.panelAction('visible')">
      <Eye v-if="stats.panelVisible" /><EyeOff v-else />
    </button>
    <button
      v-if="!stats.upperOnly"
      aria-label="切换视角"
      :title="stats.view === 'full' ? '上半身视角' : '全身视角'"
      @click="stage.panelAction('view')"
    >
      <ScanFace v-if="stats.view === 'full'" /><PersonStanding v-else />
    </button>
    <button
      v-else-if="stats.canPeace"
      class="peace"
      aria-label="比耶"
      :aria-pressed="stats.peaceActive"
      :title="stats.peaceActive ? '取消比耶' : '右手比耶'"
      @click="stage.peace()"
    >
      <svg
        viewBox="-112 -112 224 224"
        fill="none"
        stroke="currentColor"
        stroke-width="14"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path
          d="M-52 6 -78 -80 Q-80 -96 -68 -99 Q-54 -103 -46 -91 L-10 -16 22 -91 Q30 -110 43 -105 Q60 -102 57 -87 L32 -1 57 8 Q67 13 66 34 C65 85 28 101 -10 100 Q-69 97 -70 51 L-71 25 Q-71 1 -49 7 Q-40 10 -34 39 Q-34 56 -48 55 Q-64 55 -70 37"
        />
        <path
          d="M-43 13 Q-45 -6 -26 -5 Q-14 -5 -12 10 L-4 33 Q-5 58 -34 44 M32 -1 Q-5 -12 -7 15 Q-7 25 26 36 Q9 45 6 62"
        />
      </svg>
    </button>
    <button
      aria-label="切换滤镜"
      :title="'切换滤镜 · ' + currentLook"
      :aria-pressed="v.look.id !== 'none'"
      @click="stage.panelAction('filter')"
    >
      <Sparkles />
    </button>
    <button
      aria-label="自动熄屏"
      :title="stats.autoSleep ? '关闭自动熄屏' : '启用 5 分钟自动熄屏'"
      :aria-pressed="stats.autoSleep"
      @click="stage.panelAction('sleep')"
    >
      <Moon />
    </button>
  </div>
</template>

<style scoped>
.panel-keys {
  position: absolute;
  top: 2.083333%;
  right: 3.125%;
  display: grid;
  grid-template-rows: repeat(5, 1fr);
  gap: 3.26%;
  width: 15%;
  height: 57.5%;
  pointer-events: none;
}
.panel-keys button {
  position: relative;
  pointer-events: auto;
  color: white;
  border-radius: 50%;
  background: #202452cb;
  border: 1px solid #e6e2ff80;
  box-shadow: 0 1px 4px #1f1d4120;
}
.panel-keys button:hover {
  background: #38326cef;
}
.mirrored button:not(:focus-visible) {
  opacity: 0;
}
.panel-keys button[aria-pressed='true'] {
  color: #9ff9df;
}
.panel-keys button svg.lucide {
  width: 53%;
  height: 53%;
}
.panel-keys .peace svg {
  width: 61%;
  height: 61%;
}
.panel-keys .peace::after {
  content: '';
  position: absolute;
  inset: -12%;
}
.panel-keys button:first-child svg {
  transform: translateY(-10%);
}
.panel-keys button:nth-last-child(2) {
  grid-row: 4;
}
.panel-keys button:last-child {
  grid-row: 5;
}
.indicators {
  position: absolute;
  bottom: 10%;
  display: flex;
  width: 40%;
  justify-content: space-between;
}
.indicators i {
  width: 20%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: #83959c;
}
.indicators .active {
  background: #8bffde;
}
.wake {
  position: absolute;
  inset: 0;
  background: #090a10;
  color: #c9c8db;
  font-size: 13px;
  flex-direction: column;
  border-radius: 0;
}
</style>
