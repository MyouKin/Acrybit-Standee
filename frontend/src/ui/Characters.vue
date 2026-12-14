<script setup lang="ts">
import { ref, watch } from 'vue'
import { Check, ImagePlus, FolderOpen, Trash2, Save, Cat, Flower2, Download, UserRound } from '@lucide/vue'
import { desk, kindName } from '../app/desk'
import type { Profile } from '../network/types'
import { api } from '../network/api'
import { assets } from '../network/api'
import Numeric from './Numeric.vue'
import Creator from './Creator.vue'
import PoseSheet from './PoseSheet.vue'
import Range from './Range.vue'
const d = desk(),
  { ui, current, detail, guard } = d
const file = ref<HTMLInputElement>(),
  folder = ref<HTMLInputElement>()
const copy = (): Profile => JSON.parse(JSON.stringify(detail.value.profile))
const draft = ref(ui.drafts[current.value.id] ?? copy())
const confirm = ref(false),
  section = ref('人设')
const emotions = {
  neutral: '平静',
  happy: '开心',
  shy: '害羞',
  curious: '好奇',
  sad: '低落',
  sleepy: '困倦',
  surprised: '惊喜',
}
watch(
  () => current.value.id,
  id => {
    draft.value = ui.drafts[id] ?? copy()
    confirm.value = false
  },
)
watch(
  draft,
  value => {
    if (JSON.stringify(value) === JSON.stringify(detail.value.profile)) delete ui.drafts[current.value.id]
    else ui.drafts[current.value.id] = value
  },
  { deep: true },
)
function upload(el?: HTMLInputElement) {
  if (!el?.files?.length) return
  const list = Array.from(el.files)
  el.value = ''
  void guard(() => d.upload(list))
}
async function clearHistory() {
  if (!confirm.value) {
    confirm.value = true
    return
  }
  await api('characters/' + current.value.id + '/history', { method: 'DELETE' })
  detail.value.history = []
  confirm.value = false
  ui.reply = ''
  d.say('')
  d.notify('已清空本角色的对话记录')
}
</script>
<template>
  <div class="heading">
    <h3>我的角色</h3>
    <span class="counter">{{ ui.data?.characters.length }}</span>
    <button class="link push" @click="file?.click()"><ImagePlus />导入</button>
    <button class="link" title="导入模型文件夹" @click="folder?.click()"><FolderOpen /></button>
  </div>
  <input hidden type="file" ref="file" accept=".zip,.png,.jpg,.jpeg,.webp" @change="upload(file)" />
  <input hidden type="file" ref="folder" webkitdirectory multiple @change="upload(folder)" />
  <div class="collection">
    <button
      class="character"
      v-for="ch in ui.data?.characters"
      :key="ch.id"
      :data-id="ch.id"
      :title="ch.name + ' · ' + ch.credit"
      :aria-pressed="ch.id === current.id"
      @click="guard(() => d.choose(ch))"
    >
      <span class="portrait">
        <img v-if="ch.preview" :src="assets(ch.id, ch.preview)" loading="lazy" alt="" />
        <Cat v-else-if="ch.kind === 'procedural' || ch.id === 'mao-demo'" />
        <Flower2 v-else-if="ch.id === 'hiyori-demo'" />
        <UserRound v-else />
      </span>
      <span class="truncate"
        ><b>{{ ch.name }}</b
        ><small>{{ kindName[ch.kind] }}</small></span
      >
      <Check v-if="ch.id === current.id" class="chosen" :size="15" />
    </button>
  </div>
  <p class="note">可直接将一张立绘或完整的 Live2D 模型 ZIP 拖进立牌。</p>
  <div class="project" v-if="detail.project">
    <PoseSheet
      v-if="detail.project.poses"
      :key="current.id"
      :source="detail.project.source"
      :name="current.name"
      compact
    />
    <a
      class="link"
      :href="'/api/creator/' + detail.project.source + '/archive'"
      title="制作完成时的源文件和运行角色，不含此后的修改和聊天记录"
      download
    >
      <Download :size="14" />下载工程 ZIP
    </a>
  </div>
  <p v-if="!ui.data?.sdk" class="hint">
    立绘和程序化测试角色可直接使用。<button type="button" class="link" @click="d.components('demo')">
      安装 Live2D 组件
    </button>
  </p>
  <div v-if="current.kind === 'portrait'" class="hint">
    静态立绘支持轻微呼吸和身体摆动。眨眼、转头和口型需要绑定后的模型。<Creator />
  </div>
  <div class="tabs">
    <button
      v-for="key in ['人设', '动作习惯', '记忆']"
      :key="key"
      :aria-pressed="section === key"
      @click="section = key"
    >
      {{ key }}
    </button>
  </div>
  <form @submit.prevent="guard(() => d.saveProfile(draft))">
    <template v-if="section === '人设'">
      <label class="field"
        >名字<input aria-label="角色名字" v-model="draft.name" required maxlength="48" autocomplete="off"
      /></label>
      <label class="field"
        >角色设定<textarea
          aria-label="角色设定"
          v-model="draft.persona"
          required
          maxlength="16000"
          rows="6"
          placeholder="来历、性格、兴趣、说话方式和你们的关系…"
        ></textarea>
      </label>
      <details>
        <summary>角色专属语音</summary>
        <label class="field"
          >远程音色 ID<input v-model="draft.voice.voice" placeholder="留空跟随全局语音设置" maxlength="100"
        /></label>
        <Range label="语速倍率" :min="0.7" :max="1.5" v-model="draft.voice.speed" unit="×" />
      </details>
    </template>

    <template v-else-if="section === '动作习惯'">
      <label class="row"
        >默认心情<select v-model="draft.behavior.default_emotion">
          <option v-for="(value, key) in emotions" :value="key" :key="key">{{ value }}</option>
        </select></label
      >
      <label class="row">自然待机<input type="checkbox" v-model="draft.behavior.idle" /></label>
      <Range label="动作幅度" :min="0" :max="1.5" v-model="draft.behavior.amplitude" />
      <Range label="动作速度" :min="0.4" :max="2" v-model="draft.behavior.tempo" unit="×" />
      <Range
        label="眨眼间隔"
        :min="1"
        :max="18"
        :step="0.1"
        v-model="draft.behavior.blink_seconds"
        unit=" s"
      />
      <Range label="呼吸幅度" :min="0" :max="1" v-model="draft.behavior.breath" />
      <Range label="表情强度" :min="0" :max="1" v-model="draft.behavior.expression" />
      <Range label="说话活跃度" :min="0" :max="1.5" v-model="draft.behavior.activity" />
      <label class="row"
        >主动招呼间隔（分钟，0 关闭）<Numeric min="0" max="240" v-model="draft.behavior.proactive_minutes"
      /></label>
      <label class="row"
        >观察者离开时<select v-model="draft.behavior.absent">
          <option value="rest">休息</option>
          <option value="sleep">闭眼睡觉</option>
          <option value="idle">照常待机</option>
        </select></label
      >
      <details>
        <summary>按心情调节动作幅度</summary>
        <Range
          v-for="(_, mood) in draft.behavior.styles"
          :key="mood"
          :label="emotions[mood as keyof typeof emotions] || mood"
          :min="0"
          :max="1.6"
          v-model="draft.behavior.styles[mood]"
        />
      </details>
    </template>
    <template v-else>
      <label class="field"
        >长期记忆<textarea
          rows="6"
          v-model="draft.memory"
          maxlength="6000"
          placeholder="写下希望这个角色记住的事…"
        ></textarea>
      </label>
      <p class="note">只用于当前角色。使用外部模型时，记忆和近期对话会作为上下文发送。</p>
      <div class="row">
        <button type="button" class="link" @click="ui.drawer = true">查看近期对话</button>
        <button type="button" class="danger link" @click="guard(clearHistory)">
          <Trash2 />{{ confirm ? '确认清空全部记录' : '清空对话' }}
        </button>
        <button type="button" v-if="confirm" @click="confirm = false">取消</button>
      </div>
    </template>
    <footer class="form-footer">
      <small v-if="ui.drafts[current.id]">有未保存的修改</small>
      <button type="button" class="link" @click="draft = copy()">还原</button>
      <button class="primary"><Save :size="16" />保存角色</button>
    </footer>
  </form>
  <p class="note">{{ current.credit }}</p>
</template>
<style scoped>
.project {
  margin: 4px 0 15px;
  padding: 8px 14px;
  background: #f6f5ff;
  border-radius: 15px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 4px 12px;
}
.project a {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
  flex: none;
  font-size: 12px;
}
</style>
