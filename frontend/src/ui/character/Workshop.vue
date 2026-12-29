<script setup lang="ts">
import FramingSwitch from '../controls/FramingSwitch.vue'
import { onBeforeUnmount, ref, watch } from 'vue'
import { Save, Play, Square, WandSparkles, Download, LoaderCircle, Trash2 } from '@lucide/vue'
import { desk } from '../../app/desk'
import { gestures } from '../../motion/gestures'
import { api, json, saveBlob } from '../../network/api'
import type { Motion, Curve } from '../../network/types'
import Range from '../controls/Range.vue'
const d = desk(),
  { ui, cfg, detail, guard } = d
const prompt = ref('轻轻点头')
const motion = ref<Motion>()
const base = ref<Motion>()
const applied = { strength: 1, tempo: 1 }
let tuning: AbortController | undefined
const tempo = ref(1),
  strength = ref(1)
const status = ref(''),
  generating = ref(false)
const color = ['#745de0', '#29b7b1', '#f18ab9', '#ee984c', '#6585d9']
const native = ref(''),
  exp = ref('')
let job: AbortController | undefined
const samples = ['轻轻点头', '害羞地笑', '向左看', '有些不耐烦']
const packed = () => ({ catalog: d.stage.catalog(), motion: motion.value })
function cancelGeneration() {
  tuning?.abort()
  tuning = undefined
  job?.abort()
  job = undefined
  generating.value = false
}
function cancel() {
  cancelGeneration()
  d.stop()
}
function preview(m = motion.value) {
  if (!m) return
  cancel()
  d.stage.controller?.play(m)
}
async function adjust() {
  if (!base.value || !motion.value || generating.value) return
  tuning?.abort()
  const task = (tuning = new AbortController())
  const next = { strength: strength.value, tempo: tempo.value }
  try {
    const result = await api<Motion>(
      'motion/adjust',
      json(
        {
          catalog: d.stage.catalog(),
          motion: base.value,
          ...next,
        },
        'POST',
        task.signal,
      ),
    )
    if (task.signal.aborted) return
    Object.assign(applied, next)
    result.name = motion.value.name
    motion.value = result
    preview()
  } catch (error) {
    if (task.signal.aborted) return
    strength.value = applied.strength
    tempo.value = applied.tempo
    throw error
  } finally {
    if (tuning === task) tuning = undefined
  }
}
async function generate() {
  if (!prompt.value) return
  cancel()
  const task = (job = new AbortController())
  const id = ui.character?.id
  generating.value = true
  status.value = ''
  try {
    const result = await api<{ source: string; attempts?: number; motion: Motion; base: Motion }>(
      'motion',
      json(
        {
          prompt: prompt.value,
          catalog: d.stage.catalog(),
          strength: strength.value,
          tempo: tempo.value,
        },
        'POST',
        task.signal,
      ),
    )
    if (id !== ui.character?.id || task.signal.aborted) return
    motion.value = result.motion
    base.value = result.base
    applied.strength = strength.value
    applied.tempo = tempo.value
    status.value =
      result.source === 'model'
        ? '模型生成 · 第 ' + result.attempts + ' 次通过校验'
        : result.source === 'offline'
          ? '离线动作 · 校验通过'
          : '模型未产出有效曲线，已使用离线动作'
    preview()
  } finally {
    if (job === task) generating.value = false
  }
}
async function save() {
  if (!motion.value) return
  const item = await api<{ id: string; motion: Motion }>(
    'characters/' + ui.character!.id + '/motions',
    json(packed()),
  )
  detail.value.motions.unshift(item)
  d.notify('已保存到当前角色的动作库')
}
async function remove(id: string) {
  await api('characters/' + ui.character!.id + '/motions/' + id, { method: 'DELETE' })
  detail.value.motions = detail.value.motions.filter(m => m.id !== id)
}
async function exportMotion() {
  if (!motion.value) return
  const data = await api('motion/export', json(packed()))
  saveBlob(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    motion.value.name + '.motion3.json',
  )
}
function use(m: Motion) {
  motion.value = JSON.parse(JSON.stringify(m))
  base.value = m
  strength.value = tempo.value = applied.strength = applied.tempo = 1
  status.value = '已保存的动作'
  preview()
}
function path(c: Curve) {
  const max = Math.max(0.01, ...c.keyframes.map(k => Math.abs(k.value)))
  let s = ''
  c.keyframes.forEach((k, i) => {
    const x = (k.t_ms / motion.value!.duration_ms) * 330,
      y = 44 - (k.value / max) * 33
    if (!i) s = 'M' + x + ' ' + y
    else {
      const prev = c.keyframes[i - 1],
        x0 = (prev.t_ms / motion.value!.duration_ms) * 330
      s +=
        ' C' +
        (x0 + (x - x0) / 3) +
        ' ' +
        (44 - (prev.value / max) * 33) +
        ' ' +
        (x - (x - x0) / 3) +
        ' ' +
        y +
        ' ' +
        x +
        ' ' +
        y
    }
  })
  return s
}
function playNative(name: string, expression: boolean) {
  if (!d.stage.controller?.layers.native) {
    d.notify('请先在调试面板开启原生动作层')
    return
  }
  if (expression) cancelGeneration()
  else cancel()
  d.stage.avatar?.action?.(name, expression)
}
watch(
  () => ui.character,
  () => {
    cancel()
    status.value = ''
    base.value = motion.value = undefined
    native.value = exp.value = ''
  },
)
onBeforeUnmount(() => {
  job?.abort()
  tuning?.abort()
})
</script>
<template>
  <div class="heading">
    <h3>动作工坊</h3>
    <button class="link push" @click="cancel"><Square :size="14" />停止动作</button>
  </div>
  <p class="note">
    {{ ui.caps.parameters.filter(p => p.writable).length }} 个可写参数 ·
    {{ cfg.llm.provider === 'mock' ? '离线动作模板' : '当前模型生成，失败时使用模板' }}
  </p>
  <p v-if="ui.character?.kind === 'portrait'" class="hint">
    当前为静态立绘，仅能摆动身体和呼吸。请切换 Live2D 或程序化测试角色体验更多动作。
  </p>
  <FramingSwitch />
  <form @submit.prevent="guard(generate)">
    <label class="field">
      <textarea
        rows="2"
        v-model.trim="prompt"
        aria-label="动作描述"
        maxlength="500"
        required
        placeholder="描述希望角色做的动作…"
      />
    </label>
    <div class="chips">
      <button type="button" v-for="s in samples" :key="s" :aria-pressed="s === prompt" @click="prompt = s">
        {{ s }}
      </button>
    </div>
    <Range
      v-model="strength"
      label="动作幅度"
      :disabled="generating"
      @commit="guard(adjust)"
      :min="0.15"
      :max="1.4"
      unit="×"
    />
    <Range
      v-model="tempo"
      label="动作速度"
      :disabled="generating"
      @commit="guard(adjust)"
      :min="0.5"
      :max="1.6"
      unit="×"
    />
    <p v-if="motion" class="note">松开滑块即可预览调整，无需重新生成。</p>
    <button v-if="!generating" class="primary wide" :disabled="!prompt">
      <WandSparkles :size="16" />生成并预览
    </button>
    <button class="secondary wide" v-else type="button" @click="cancel">
      <LoaderCircle class="spin" />生成中，点击取消
    </button>
  </form>
  <p v-if="status" class="hint">{{ status }}</p>
  <template v-if="motion">
    <div class="row">
      <input aria-label="动作名称" type="text" v-model.trim="motion.name" maxlength="64" /><small
        >{{ motion.duration_ms }} ms</small
      >
    </div>
    <svg viewBox="0 0 330 88" class="scope" role="img" aria-label="参数随时间变化的曲线">
      <path
        v-for="(c, i) in motion.curves"
        :key="c.parameter"
        :d="path(c)"
        :stroke="color[i % color.length]"
        fill="none"
        stroke-width="2"
      />
    </svg>
    <div class="legend">
      <small v-for="(c, i) in motion.curves" :key="c.parameter" :style="{ color: color[i % color.length] }"
        >● {{ c.parameter }}</small
      >
    </div>
    <div class="buttons">
      <button class="secondary" @click="guard(() => preview())"><Play :size="14" />重播</button>
      <button class="secondary" :disabled="!motion.name" @click="guard(save)"><Save :size="14" />保存</button>
      <button class="secondary" @click="guard(exportMotion)"><Download :size="14" />导出 motion3</button>
    </div>
  </template>
  <template v-if="detail.motions.length">
    <h4>已保存</h4>
    <div class="row" v-for="{ id, motion: m } in detail.motions" :key="id">
      <button class="link" @click="guard(() => use(m))"><Play :size="15" />{{ m.name }}</button
      ><small>{{ m.duration_ms }} ms</small>
      <button title="删除此动作" class="link danger" @click="guard(() => remove(id))">
        <Trash2 :size="15" />
      </button>
    </div>
  </template>
  <template v-if="ui.caps.motions.length || ui.caps.expressions.length">
    <h4>模型自带</h4>
    <div class="row" v-if="ui.caps.motions.length">
      <select v-model="native" aria-label="预制动作">
        <option value="" disabled>选择预制动作</option>
        <option v-for="n in ui.caps.motions" :key="n">{{ n }}</option>
      </select>
      <button class="secondary" :disabled="!native" @click="playNative(native, false)">
        <Play :size="14" />播放
      </button>
    </div>
    <div class="row" v-if="ui.caps.expressions.length">
      <select v-model="exp" aria-label="模型表情">
        <option value="" disabled>选择表情</option>
        <option v-for="n in ui.caps.expressions" :key="n">{{ n }}</option>
      </select>
      <button class="secondary" :disabled="!exp" @click="playNative(exp, true)">
        <Play :size="14" />应用
      </button>
    </div>
  </template>
  <template v-if="ui.character?.kind !== 'portrait'">
    <h4>即兴互动</h4>
    <div class="chips">
      <button
        v-for="(label, key) in gestures"
        :key="key"
        @click="
          () => {
            cancel()
            d.stage.cue(key)
          }
        "
      >
        {{ label }}
      </button>
    </div>
  </template>
</template>
