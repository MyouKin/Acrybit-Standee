<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Download, Check, LoaderCircle, Square } from '@lucide/vue'
import { desk } from '../../app/desk'
import type { ComponentID } from '../../network/types'
import { json } from '../../network/api'

const d = desk(),
  { ui, guard } = d
const accepted = ref(false),
  waiting = ref(false)
const job = computed(() => ui.installation)
const busy = computed(() => waiting.value || ['installing', 'cancelling'].includes(job.value?.status ?? ''))
const items = computed(() => {
  const { sdk, characters, creator, binder, speech, tracker } = ui.data!
  const list = [
    {
      id: 'demo',
      title: 'Live2D 与两位示例角色',
      blurb: 'Cubism Web R5 · Mao、Hiyori · 约 20 MB',
      ready: sdk && ['mao-demo', 'hiyori-demo'].every(id => characters.some(c => c.id === id)),
    },
    {
      id: 'speech',
      title: '中日文语音',
      blurb: '朗读和 Whisper tiny 识别 · 模型约 240 MB',
      ready: speech.zh && speech.ja && speech.asr,
    },
    {
      id: 'tracker',
      title: '人脸、身体与手指追踪',
      blurb: '表情、肢体动捕与视差补偿 · 约 17 MB',
      ready: tracker && ui.data!.body_tracker && ui.data!.hand_tracker,
    },
    {
      id: 'sense',
      title: 'SenseVoice',
      blurb: '中文优先，多语言语音识别 · 模型约 160 MB',
      ready: speech.sensevoice,
    },
    { id: 'small', title: 'Whisper small', blurb: '中日文语音识别 · 模型约 465 MB', ready: speech.small },
    {
      id: 'creator',
      title: '立绘转 Live2D',
      blurb: 'See-through 和 PSD2Live · 建议预留 25 GiB',
      ready: creator,
    },
    {
      id: 'binder',
      title: '仅绑定分层 PSD',
      blurb: '已有 See-through 分层图时选此项 · 无需拆层权重',
      ready: binder,
    },
  ] satisfies { id: ComponentID; title: string; blurb: string; ready: boolean }[]
  const available = ui.data?.production_tools
    ? list
    : list.filter(item => item.ready || item.id === 'demo' || item.id === 'tracker')
  return ui.requested
    ? available.sort((a, b) => Number(b.id === ui.requested) - Number(a.id === ui.requested))
    : available
})
const back = computed(() => {
  if (!ui.requested) return
  if (ui.requested === 'tracker') return { label: '追踪', tab: 'sensors' } as const
  if (['speech', 'small', 'sense'].includes(ui.requested)) return { label: '语音', tab: 'voice' } as const
  return { label: '角色', tab: 'characters' } as const
})
async function submit(id?: ComponentID) {
  waiting.value = true
  try {
    await d.installStatus(
      id ? json({ component: id, accept_licenses: id === 'demo' && accepted.value }) : { method: 'DELETE' },
    )
  } finally {
    waiting.value = false
  }
}
onMounted(() => {
  if (!busy.value) void guard(d.installStatus)
})
</script>
<template>
  <div class="heading">
    <h3>本机组件</h3>
    <button v-if="back" class="link" @click="d.studio(true, back.tab)">返回{{ back.label }}</button>
    <small class="push" v-if="job">磁盘可用 {{ job.free_gib }} GiB</small>
  </div>
  <p class="note">按需下载，在本机运行。安装时可以继续使用立牌，退出应用会中断下载。</p>
  <p v-if="!ui.data?.production_tools" class="note">
    当前版本可安装 Live2D 和追踪组件。模型制作与离线语音环境请使用 Linux 源码版。
  </p>
  <article v-for="item in items" :key="item.id">
    <div class="entry">
      <div>
        <strong>{{ item.title }}</strong><small>{{ item.blurb }}</small>
      </div>
      <template v-if="job?.name === item.id && ['installing', 'cancelling'].includes(job.status)">
        <button
          class="link"
          :disabled="waiting || job.status === 'cancelling'"
          @click="guard(() => submit())"
        >
          <Square :size="13" />{{ job.status === 'cancelling' ? '正在取消' : '取消' }}
        </button>
      </template>
      <span class="ready" v-else-if="item.ready"><Check :size="16" />已安装</span>
      <button
        v-else
        class="secondary"
        :disabled="busy || (item.id === 'demo' && !accepted)"
        @click="guard(() => submit(item.id))"
      >
        <Download :size="15" />{{ job?.name === item.id && job.status === 'failed' ? '重试' : '安装' }}
      </button>
    </div>
    <div v-if="item.id === 'demo' && !item.ready" class="terms">
      <a href="https://www.live2d.com/en/sdk/download/web/" target="_blank" rel="noopener noreferrer"
        >SDK 许可</a
      >
      <a
        href="https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html"
        target="_blank"
        rel="noopener noreferrer"
        >素材许可</a
      >
      <a href="https://www.live2d.com/en/learn/sample/model-terms/" target="_blank" rel="noopener noreferrer"
        >样例条款</a
      >
      <label
        ><input
          type="checkbox"
          v-model="accepted"
          :disabled="busy"
        />已阅读并接受以上条款，仅在本机安装测试</label
      >
    </div>
    <template v-if="job?.name === item.id">
      <p v-if="busy"><LoaderCircle class="spin" :size="14" /> 正在准备并校验本地文件…</p>
      <p v-else-if="job.status === 'failed'">
        安装未完成，请检查网络或磁盘后重试。<br />日志在 .local/logs/install-{{ job.name }}.log
      </p>
      <p v-else-if="job.status === 'cancelled'">安装已取消，可以重新安装。</p>
    </template>
    <p v-if="item.id === 'creator' && !item.ready">
      包含下方的 PSD 绑定工具。单图自动拆层需要 NVIDIA 显卡，开始制作才会读取立绘。预览需要 Live2D 组件。
    </p>
  </article>
</template>
<style scoped>
article {
  border-top: 1px solid #edecf5;
  padding: 16px 0;
}
.entry,
.ready,
.terms label,
article p {
  display: flex;
  gap: 8px;
  align-items: center;
}
.entry {
  justify-content: space-between;
}
.entry button {
  flex: none;
}
.ready {
  flex: none;
  color: #378278;
  font-size: 12px;
  padding-right: 7px;
  gap: 5px;
}
.entry small {
  display: block;
  margin-top: 5px;
  line-height: 1.5;
}
.terms,
article p {
  padding-top: 10px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted);
  user-select: text;
}
.terms a {
  color: var(--purple);
  margin-right: 15px;
  text-underline-offset: 3px;
}
.terms label {
  margin-top: 7px;
  cursor: pointer;
}
</style>
