<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { Check, LockKeyhole, RefreshCw, PlugZap } from '@lucide/vue'
import { api, json } from '../../network/api'
import { desk } from '../../app/desk'
import type { Settings } from '../../network/types'
import Compute from './Compute.vue'
import Range from '../controls/Range.vue'
const d = desk(),
  { ui, cfg, guard } = d
type Engine = Settings['llm']
const selected = ref<Engine>({ ...cfg.value.llm })
const key = ref(''),
  forget = ref(false),
  saving = ref(false)
const models = computed(() => ui.data!.local_models)
const choices = ref<string[]>([])
const listing = ref(false)
const knownKey = ref(false)
let listingRequest: AbortController | undefined
function cancelListing() {
  listingRequest?.abort()
  listingRequest = undefined
  listing.value = false
  choices.value = []
}
watch(
  () => selected.value.base_url,
  () => {
    key.value = ''
    forget.value = false
    knownKey.value = false
    cancelListing()
  },
  { flush: 'sync' },
)
watch([key, forget], cancelListing)
onBeforeUnmount(cancelListing)
async function discover() {
  cancelListing()
  const req = new AbortController()
  listingRequest = req
  listing.value = true
  const { provider, base_url } = selected.value
  try {
    if (provider === 'local') {
      const entries = await api<SettingsModel[]>('models', { signal: req.signal })
      if (req.signal.aborted) return
      ui.data!.local_models = entries
      if (!entries.some(m => m.id === selected.value.model)) selected.value.model = entries[0]?.id || ''
      d.notify(
        entries.length
          ? '找到 ' + entries.length + ' 个本机模型'
          : '未找到本机模型，请检查 GGUF 目录和 llama-server',
      )
    } else {
      const info = await api<{ models: string[]; key_set: boolean }>(
        'models',
        json(
          {
            provider,
            base_url,
            llm_key: forget.value ? '' : key.value || undefined,
          },
          'POST',
          req.signal,
        ),
      )
      if (req.signal.aborted) return
      choices.value = info.models
      knownKey.value = info.key_set
      if (!choices.value.includes(selected.value.model))
        selected.value.model = choices.value.length === 1 ? choices.value[0] : ''
    }
  } finally {
    if (listingRequest === req) listing.value = false
  }
}
type SettingsModel = { id: string; name: string }
function lmStudio() {
  selected.value.base_url = 'http://127.0.0.1:1234/v1'
  selected.value.model = ''
}
const providers: [Engine['provider'], string, string][] = [
  ['mock', '离线演示', '无需模型或密钥'],
  ['local', '本机模型', '直接加载 GGUF'],
  ['ollama', 'Ollama', '本机或远端服务'],
  ['llama', 'llama.cpp', '连接现有服务'],
  ['openai', 'OpenAI 兼容', '支持自定义地址'],
]
const defaults = {
  openai: 'https://api.openai.com/v1',
  ollama: 'http://127.0.0.1:11434',
  llama: 'http://127.0.0.1:8080/v1',
  mock: 'http://127.0.0.1:1234/v1',
  local: 'http://127.0.0.1:1234/v1',
}
const remote = computed(() => !['mock', 'local'].includes(selected.value.provider))
const saved = computed(
  () =>
    knownKey.value ||
    (cfg.value.llm_key_set &&
      selected.value.provider === cfg.value.llm.provider &&
      selected.value.base_url === cfg.value.llm.base_url),
)
function change(id: Engine['provider']) {
  const cur = selected.value
  if (cur.provider === id) return
  cancelListing()
  knownKey.value = false
  key.value = ''
  forget.value = false
  if (id === cfg.value.llm.provider) selected.value = { ...cfg.value.llm }
  else {
    cur.provider = id
    cur.base_url = defaults[id]
    cur.model = id === 'local' ? models.value[0]?.id || '' : id === 'llama' ? 'local' : ''
  }
}
async function save() {
  if (selected.value.provider !== 'mock' && !selected.value.model.trim()) throw new Error('请选择或填写模型')
  saving.value = true
  try {
    d.stop()
    await d.apply(
      { ...cfg.value, llm: selected.value },
      { llm_key: forget.value ? '' : key.value || undefined },
    )
    key.value = ''
    forget.value = false
    knownKey.value = false
    d.notify('已切换至 ' + providers.find(p => p[0] === selected.value.provider)![1])
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <div class="heading"><h3>对话模型</h3></div>
  <form @submit.prevent="guard(save)">
    <div class="collection providers">
      <button
        v-for="[id, name, tip] in providers"
        :key="id"
        type="button"
        class="character"
        :aria-pressed="selected.provider === id"
        @click="change(id)"
      >
        <span class="truncate"
          ><b>{{ name }}</b
          ><small>{{ tip }}</small></span
        >
        <Check v-if="selected.provider === id" class="chosen" :size="15" />
      </button>
    </div>
    <p v-if="selected.provider === 'mock'" class="hint">
      用规则演示对话和动作。试试「向左看」或「害羞地笑一下」。自由聊天请切换到本机模型或已有服务。
    </p>
    <template v-if="selected.provider === 'local'">
      <label class="field"
        >本机已发现的 GGUF<select v-model="selected.model" :disabled="!models.length" required>
          <option v-if="!models.length" value="">尚未找到可用模型</option>
          <option v-for="m in models" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select></label
      >
      <button class="link" type="button" :disabled="listing" @click="guard(discover)">
        <RefreshCw :size="14" :class="{ spin: listing }" />重新查找本机模型
      </button>
      <label class="row">本机对话仅用 CPU<input v-model="selected.cpu_only" type="checkbox" /></label>
      <Compute />
      <p class="hint">
        {{
          models.length
            ? selected.cpu_only
              ? '仅对本机对话模型生效。内存不足时退回演示。'
              : '优先用 GPU。显存不足、内存充足时使用 CPU，资源都不足时退回演示。空闲约 3 分钟后卸载。'
            : '需要 llama-server 与 GGUF。可直接复用 LM Studio 的本地安装，或按 README 指定路径。'
        }}
      </p>
    </template>
    <template v-if="remote">
      <label class="field"
        >服务地址<input
          v-model.trim="selected.base_url"
          required
          type="url"
          :placeholder="defaults[selected.provider]"
      /></label>
      <button
        v-if="selected.provider === 'openai' && selected.base_url !== 'http://127.0.0.1:1234/v1'"
        class="link"
        type="button"
        @click="lmStudio"
      >
        填入本机 LM Studio 地址
      </button>
      <label class="field"
        >API Key<input
          type="password"
          v-model="key"
          maxlength="2048"
          :disabled="forget"
          autocomplete="new-password"
          :placeholder="saved ? '已保存，留空不修改' : '无鉴权可留空'"
      /></label>
      <label v-if="saved" class="row">清除此地址的密钥<input type="checkbox" v-model="forget" /></label>
      <div class="row">
        <button type="button" class="link" :disabled="listing || !selected.base_url" @click="guard(discover)">
          <RefreshCw :size="14" :class="{ spin: listing }" />{{ listing ? '正在读取…' : '读取模型列表' }}
        </button>
        <button v-if="choices.length" class="link push" type="button" @click="choices = []">手动填写</button>
      </div>
      <label v-if="choices.length" class="field"
        >模型名称<select v-model="selected.model" aria-label="可选模型" required>
          <option value="" disabled>请选择支持对话的模型</option>
          <option v-for="name in choices" :key="name" :value="name">{{ name }}</option>
        </select></label
      >
      <label class="field" v-else
        >模型名称<input
          v-model.trim="selected.model"
          required
          maxlength="280"
          placeholder="填写服务端的模型 ID"
      /></label>
      <p class="hint">
        <LockKeyhole :size="14" />
        读取列表会向该地址请求可用模型。查询和对话都可能发送密钥，对话还会发送人设、文字、记忆、动作参数和交互状态。只连接你信任的服务。
      </p>
    </template>
    <h4>行为与上下文</h4>
    <label class="row">自主动作生成<input type="checkbox" v-model="selected.autonomous" /></label>
    <label class="row">加入观察位置与场景摘要<input type="checkbox" v-model="selected.vision" /></label>
    <p class="note">
      开启后会附上是否在场、相对位置和场景类型。本机模型可在本地感知位置。不会发送摄像头画面。
    </p>
    <template v-if="selected.provider !== 'mock'">
      <Range label="温度" :min="0" :max="2" v-model="selected.temperature" />
      <div class="fields">
        <label class="field"
          >上下文长度<input
            type="number"
            required
            min="1024"
            :max="selected.provider === 'local' ? 32768 : 131072"
            v-model.number="selected.context"
        /></label>
        <label class="field"
          >最大输出长度<input type="number" required min="64" max="8192" v-model.number="selected.max_tokens"
        /></label>
      </div>
    </template>
    <footer class="form-footer">
      <button class="primary" :disabled="saving || listing"><PlugZap :size="16" />应用对话设置</button>
    </footer>
  </form>
</template>
