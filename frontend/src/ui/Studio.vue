<script setup lang="ts">
import {
  X,
  UserRound,
  MessagesSquare,
  AudioLines,
  WandSparkles,
  Palette,
  ScanFace,
  MonitorSmartphone,
  Activity,
  Blocks,
} from '@lucide/vue'
import { desk, stateName, type Panel } from '../app/desk'
import Characters from './Characters.vue'
import Dialogue from './Dialogue.vue'
import Voice from './Voice.vue'
import Workshop from './Workshop.vue'
import Scene from './Scene.vue'
import Sensors from './Sensors.vue'
import Screen from './Screen.vue'
import Inspect from './Inspect.vue'
import Components from './Components.vue'
const panels = {
  components: Components,
  characters: Characters,
  dialogue: Dialogue,
  voice: Voice,
  workshop: Workshop,
  scene: Scene,
  sensors: Sensors,
  screen: Screen,
  inspect: Inspect,
}
const d = desk(),
  { ui, stats } = d
const tabs: [Panel, string, unknown][] = [
  ['characters', '角色', UserRound],
  ['dialogue', '对话', MessagesSquare],
  ['voice', '语音', AudioLines],
  ['workshop', '动作', WandSparkles],
  ['scene', '场景', Palette],
  ['sensors', '追踪', ScanFace],
  ['screen', '设备', MonitorSmartphone],
  ['inspect', '调试', Activity],
  ['components', '组件', Blocks],
]
function select(key: Panel) {
  ui.requested = null
  ui.tab = key
  ui.corners = false
  d.stage.solo = 'both'
}
</script>
<template>
  <aside class="studio" aria-label="工作室">
    <header class="studio-title">
      <h2>工作室</h2>
      <small>STUDIO</small>
      <div class="status">
        <i class="presence"></i>{{ stateName[stats.state] }} <span>{{ Math.round(stats.fps) }} FPS</span>
      </div>
      <button title="收起工作室" @click="d.studio(false)"><X /></button>
    </header>
    <div class="studio-content">
      <nav>
        <button
          v-for="[key, title, icon] in tabs"
          :key="key"
          :aria-pressed="ui.tab === key"
          @click="select(key)"
        >
          <component :is="icon" />{{ title }}
        </button>
      </nav>
      <div :key="ui.tab" class="panel">
        <component :is="panels[ui.tab]" />
      </div>
    </div>
  </aside>
</template>
