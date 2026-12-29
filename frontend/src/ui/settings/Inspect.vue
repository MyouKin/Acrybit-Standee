<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch, reactive } from 'vue'
import { Download, RotateCcw, Check } from '@lucide/vue'
import { desk } from '../../app/desk'
import { saveBlob } from '../../network/api'
import { standard, neutral } from '../../motion/pose'
import { layers } from '../../motion/controller'
import type { Parameter } from '../../network/types'

const d = desk(),
  { ui, stats, detail, guard } = d
const labels: Record<keyof typeof layers, string> = {
  idle: '待机呼吸',
  emotion: '情绪',
  gestures: '语义动作',
  dynamic: '生成曲线',
  tracking: '跟随',
  speech: '语音口型',
  physics: '物理',
  native: '原生动作',
}
const toggles = reactive({ ...(d.stage.controller?.layers || layers) })
const debug = ref(d.stage.debug)
const graph = ref<HTMLCanvasElement>()
const search = ref(''),
  selected = ref('')
const editing = ref<string | null>(null)
const tick = ref(0),
  points: number[][] = []
const pose = ref(neutral())
const pins = reactive<Record<string, number>>({})
const manual = ref({ ...detail.value.profile.parameter_map })
const visible = computed(() =>
  ui.caps.parameters.filter(p =>
    (p.id + ' ' + p.semantic).toLowerCase().includes(search.value.toLowerCase()),
  ),
)
const parameter = computed(() => ui.caps.parameters.find(p => p.id === selected.value))
let timer = 0
function sample() {
  const c = d.stage.controller,
    g = graph.value?.getContext('2d')
  if (!c || !g) return
  tick.value++
  pose.value = c.pose
  points.push([c.pose.head.yaw, c.pose.head.pitch, c.pose.head.roll, c.pose.mouth.open])
  if (points.length > 150) points.shift()
  g.clearRect(0, 0, 760, 204)
  ;['#735cda', '#34a9ba', '#ed8daa', '#f7a652'].forEach((color, i) => {
    g.lineWidth = 3
    g.strokeStyle = color
    g.beginPath()
    points.forEach((p, k) => g.lineTo(760 - (points.length - k) * 5, 102 - p[i] * 92))
    g.stroke()
  })
}
function change(p: Parameter, value: number) {
  if (!Number.isFinite(value)) return
  pins[p.id] = Math.min(p.max, Math.max(p.min, value))
  d.stage.controller?.debug.set(p.id, pins[p.id])
}
function clear(id?: string) {
  const c = d.stage.controller
  if (id) {
    delete pins[id]
    c?.debug.delete(id)
  } else {
    Object.keys(pins).forEach(k => delete pins[k])
    c?.debug.clear()
  }
}
function snapshot() {
  const data = {
    model: ui.character?.id,
    capabilities: ui.caps,
    pose: pose.value,
    state: stats.state,
    version: 1,
  }
  saveBlob(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    'Acrybit-' + ui.character?.id + '.capabilities.json',
  )
}
function reset() {
  clear()
  d.stop()
  for (const k of Object.keys(toggles) as (keyof typeof layers)[]) toggles[k] = false
}
function restore() {
  clear()
  Object.assign(toggles, layers)
  d.stop()
}
async function apply() {
  const next = Object.fromEntries(Object.entries(manual.value).filter(([, v]) => v))
  if (new Set(Object.values(next)).size !== Object.keys(next).length)
    throw new Error('同一参数只能映射到一个语义')
  await d.saveProfile({ ...detail.value.profile, parameter_map: next })
}
watch(
  toggles,
  () => {
    if (d.stage.controller) d.stage.controller.layers = { ...toggles }
  },
  { deep: true },
)
watch(
  () => ui.character,
  () => {
    clear()
    search.value = ''
    selected.value = ''
    manual.value = { ...detail.value.profile.parameter_map }
  },
)
onMounted(() => {
  timer = window.setInterval(sample, 67)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  clear()
})
</script>
<template>
  <div class="heading">
    <h3>实时调试</h3>
    <button class="link push" @click="snapshot"><Download :size="15" />导出能力清单</button>
  </div>
  <div class="readings">
    <div>
      <small>桌面帧率</small><b>{{ stats.fps }} FPS</b>
    </div>
    <div>
      <small>提交帧 CPU</small><b>{{ stats.render }} ms</b>
    </div>
    <div>
      <small>首字延迟</small><b>{{ stats.firstToken ? stats.firstToken + ' ms' : '—' }}</b>
    </div>
  </div>
  <p class="note" v-if="stats.backup">
    窗口刷新暂停时，已为外接终端补画 {{ stats.backup }} 帧。桌面帧率只计算窗口刷新回调。
  </p>
  <p class="note">
    {{ stats.width }} × {{ stats.height }} px · {{ stats.state }} · {{ stats.mood }} {{ stats.action }}
  </p>
  <canvas class="scope" width="760" height="204" ref="graph" aria-label="实时头部与口型曲线"></canvas>
  <div class="legend">
    <small style="color: #735cda">● 转头 {{ pose.head.yaw.toFixed(2) }}</small
    ><small style="color: #34a9ba">● 俯仰 {{ pose.head.pitch.toFixed(2) }}</small>
    <small style="color: #db678a">● 歪头 {{ pose.head.roll.toFixed(2) }}</small
    ><small style="color: #db8025">● 口型 {{ pose.mouth.open.toFixed(2) }}</small>
  </div>
  <label class="row"
    >画面叠加状态<input type="checkbox" v-model="debug" @change="d.stage.debug = debug"
  /></label>
  <details open>
    <summary>动画分层</summary>
    <div class="fields dual">
      <label class="row" v-for="(name, key) in labels" :key="key"
        >{{ name }}<input type="checkbox" v-model="toggles[key]"
      /></label>
    </div>
    <div class="buttons">
      <button class="secondary" @click="reset">中立姿态</button>
      <button class="secondary" @click="restore"><RotateCcw :size="14" />恢复全部</button>
    </div>
  </details>
  <h4>参数检查 · {{ ui.caps.parameters.length }}</h4>
  <p class="note">
    {{ ui.caps.parts.length }} 个部件 · {{ ui.caps.motions.length }} 段动作 ·
    {{ ui.caps.expressions.length }} 个表情 · {{ ui.caps.physics ? '有' : '无' }}物理 ·
    {{ ui.caps.pose ? '有' : '无' }}姿势<br />点击区域 {{ ui.caps.hitAreas.join('、') || '按主画面估算' }}
  </p>
  <div class="row">
    <input v-model="search" type="search" aria-label="搜索参数" placeholder="搜索参数 ID 或语义" />
    <button class="link" @click="clear()">释放全部参数</button>
  </div>
  <div class="parameters" :data-refresh="tick">
    <button v-for="p in visible" :key="p.id" :aria-pressed="p.id === selected" @click="selected = p.id">
      <code>{{ p.id }}</code><span>{{ p.semantic }}</span>
      <b :class="{ fixed: p.id in pins }">{{ +p.current.toFixed(3) }}</b>
    </button>
  </div>
  <div v-if="parameter" class="param-editor">
    <b>{{ parameter.id }}</b>　<small
      >默认 {{ parameter.default }} · {{ parameter.min }} 至 {{ parameter.max }}</small
    >
    <div class="row">
      <input
        type="range"
        aria-label="手动参数值"
        :min="parameter.min"
        :max="parameter.max"
        :disabled="!parameter.writable"
        step="any"
        :value="pins[parameter.id] ?? parameter.current"
        @input="change(parameter, ($event.target as HTMLInputElement).valueAsNumber)"
      />
      <input
        type="number"
        :disabled="!parameter.writable"
        step="any"
        aria-label="输入参数值"
        :value="editing ?? pins[parameter.id] ?? +parameter.current.toFixed(3)"
        @focus="editing = ($event.target as HTMLInputElement).value"
        @input="editing = ($event.target as HTMLInputElement).value"
        @keyup.enter="($event.target as HTMLInputElement).blur()"
        @blur="editing = null"
        @change="change(parameter, ($event.target as HTMLInputElement).valueAsNumber)"
      />
      <button class="link" @click="clear(parameter.id)">释放</button>
    </div>
    <p class="note">离开调试页后自动释放。服装、部件开关等受保护参数只读。</p>
  </div>
  <details>
    <summary>部件列表</summary>
    <p class="note">{{ ui.caps.parts.join(' · ') }}</p>
  </details>
  <details v-if="ui.character?.kind === 'live2d'">
    <summary>语义映射</summary>
    <label class="row" v-for="(_, key) in standard" :key="key"
      >{{ key }}
      <select v-model="manual[key]">
        <option :value="undefined">自动</option>
        <option v-for="p in ui.caps.parameters.filter(p => p.writable)" :key="p.id">{{ p.id }}</option>
      </select>
    </label>
    <button class="secondary" @click="guard(apply)"><Check :size="15" />重新映射</button>
  </details>
</template>
