<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { WandSparkles, LoaderCircle, ChevronRight, Play } from '@lucide/vue'
import { desk } from '../../app/desk'
import Compute from '../settings/Compute.vue'
import PoseSheet from './PoseSheet.vue'
import { api } from '../../network/api'
import type { Data } from '../../network/types'
type Job = {
  available: boolean
  binder: boolean
  layers: boolean
  locked: boolean
  busy: boolean
  running: boolean
  vision: boolean
  message?: string
  percent?: number
  id?: string
  step?: string
  checked?: boolean
  plan?: { rationale: string; layers: { name: string; prompt: string; physics: string }[] }
}
defineProps<{ compact?: boolean }>()
const d = desk(),
  { ui, guard, current } = d
const job = ref<Job>(),
  input = ref<HTMLInputElement>(),
  vision = ref(false),
  working = ref(false)
let timer = 0,
  closed = false
function path() {
  return 'creator/' + current.value.id
}
async function load(method = 'GET', query = '', body?: FormData) {
  const slug = current.value.id
  clearTimeout(timer)
  working.value = true
  try {
    if (method === 'POST' && ui.drafts[slug]) {
      await d.saveProfile(ui.drafts[slug])
      if (closed || current.value.id !== slug) return
    }
    const info = await api<Job>(path() + query, { method, body })
    if (closed || current.value.id !== slug) return
    job.value = info
    if (info.running || info.busy) timer = window.setTimeout(() => guard(() => load()), 1500)
    if (!info.running && info.step === 'done' && !ui.data?.characters.some(c => c.id === info.id)) {
      ui.data!.characters = (await api<Data>('state')).characters
    }
  } finally {
    working.value = false
  }
}
async function attach() {
  const file = input.value?.files?.[0]
  if (!file || !input.value) return
  input.value.value = ''
  if (file.size > 64 * 1024 ** 2) throw Error('分层 PSD 不能超过 64 MiB')
  const form = new FormData()
  form.append('file', file)
  await load('PUT', '/layers', form)
}
async function useModel() {
  const ch = ui.data!.characters.find(c => c.id === job.value?.id)
  if (ch) await d.choose(ch)
  else throw Error('请在工作室检查角色包和制作进度')
}
watch(
  () => current.value.id,
  () => {
    job.value = undefined
    void guard(() => load())
  },
)
watch(
  () => ui.installation?.status,
  state => {
    if (state === 'done' && !working.value) void guard(() => load())
  },
)
onMounted(() => void guard(() => load()))
onBeforeUnmount(() => {
  closed = true
  clearTimeout(timer)
})
</script>
<template>
  <button
    v-if="compact && job"
    class="name make"
    :disabled="working && !job.running"
    :title="job.step === 'done' ? '切换到已制作的 Live2D 模型' : '打开角色制作和姿态检查'"
    @click="guard(() => (job?.step === 'done' ? useModel() : d.studio(true, 'characters')))"
  >
    <template v-if="job.running"
      ><LoaderCircle :size="13" class="spin" />制作 {{ job.percent ?? 0 }}%</template
    >
    <template v-else-if="job.step === 'done'"><Play :size="13" />使用 Live2D</template>
    <template v-else
      ><WandSparkles :size="13" />{{
        job.plan || job.step === 'failed' ? '继续制作' : '制作 Live2D'
      }}</template
    >
  </button>
  <div class="creator" v-else-if="!compact && job">
    <template v-if="job.running || job.busy">
      <p>
        <LoaderCircle :size="14" class="spin" />
        {{ job.busy ? '其他角色正在制作' : job.message || '正在准备' }}
      </p>
      <progress :max="100" :value="job.percent"></progress>
      <button class="link danger" v-if="job.running" @click="guard(() => load('DELETE'))">
        暂停并保留进度
      </button>
    </template>
    <template v-else-if="job.step === 'done'">
      <PoseSheet v-if="job.checked" :key="current.id" :source="current.id" :name="current.name" />
      <div class="buttons">
        <button v-if="!ui.data?.sdk" class="secondary" @click="guard(useModel)">安装 Live2D 组件</button>
        <button v-else class="primary" @click="guard(useModel)">使用新模型<ChevronRight :size="14" /></button>
        <a class="link" :href="'/api/' + path() + '/archive'" download>下载工程 ZIP</a>
      </div>
    </template>
    <template v-else>
      <Compute v-if="job.plan || vision" />
      <p v-if="ui.drafts[current.id]">开始时会一起保存当前的人设修改。</p>
      <p v-if="job.step === 'failed'">{{ job.message }}</p>
      <template v-if="!job.plan">
        <label class="row" v-if="job.vision"
          >用本机视觉模型分析立绘<input v-model="vision" type="checkbox"
        /></label>
        <p>
          {{ vision ? '只在本机读取立绘。会先卸载当前对话模型。' : '先按轮廓估算分层，无需下载制作模型。' }}
        </p>
        <button
          class="secondary"
          :disabled="working"
          @click="guard(() => load('POST', '?plan_only=true&vision=' + vision))"
        >
          <WandSparkles :size="14" />规划 Live2D 模型
        </button>
      </template>
      <template v-else>
        <details>
          <summary>查看规划 · {{ job.plan.layers.length }} 个分件</summary>
          <p>{{ job.plan.rationale }}</p>
          <p v-for="layer in job.plan.layers" :key="layer.name">
            <b>{{ layer.name }}</b> {{ layer.prompt }}
          </p>
        </details>
        <div class="buttons" v-if="!job.locked && job.step !== 'done'">
          <input type="file" accept=".psd" ref="input" hidden @change="guard(attach)" />
          <template v-if="job.layers">
            <span>已选择分层 PSD</span>
            <button class="link" :disabled="working" @click="guard(() => load('DELETE', '/layers'))">
              取消使用
            </button>
          </template>
          <button v-else class="link" :disabled="working" @click="input?.click()">
            已有 See-through 分层 PSD？
          </button>
        </div>
        <template v-if="job.layers ? job.binder : job.available">
          <p>
            {{
              job.layers ? '使用现有 PSD，跳过 GPU 拆层。' : '本地自动拆层和绑定会占用显卡数分钟。'
            }}制作期间暂停本机模型。保留原图，不调用付费服务。
          </p>
          <button class="primary" :disabled="working" @click="guard(() => load('POST', '?plan_only=false'))">
            <WandSparkles :size="14" />{{ job.step === 'failed' ? '继续本地制作' : '开始本地制作' }}
          </button>
        </template>
        <template v-else>
          <p>
            {{
              job.layers
                ? '只需安装绑定工具，跳过 GPU 拆层和模型下载。'
                : '从单张立绘自动拆层需要 NVIDIA 显卡和制作组件。'
            }}
          </p>
          <button class="secondary" @click="d.components(job.layers ? 'binder' : 'creator')">
            {{ job.layers ? '安装 PSD 绑定工具' : '安装立绘转 Live2D' }}
          </button>
        </template>
      </template>
    </template>
  </div>
</template>
<style scoped>
.make {
  color: #5544ae;
  background: #ffffffc2;
  white-space: nowrap;
  font-weight: 500;
  padding: 6px 9px;
}
.make:hover {
  background: white;
}
@container (max-width: 360px) {
  .make {
    padding: 5px 7px;
    gap: 3px;
    font-size: 10px;
  }
}

.creator {
  margin-top: 10px;
  border-top: 1px solid #ded9f5;
  padding-top: 8px;
}
.creator p {
  margin: 6px 0 10px;
}
.creator progress {
  width: 100%;
  accent-color: var(--purple);
}
.creator a {
  text-decoration: none;
  padding: 4px 9px;
}
</style>
