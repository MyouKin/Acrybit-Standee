<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { Play, Square, AudioLines, Check, Save } from '@lucide/vue'
import { desk } from '../app/desk'
import Range from './Range.vue'

const d = desk(),
  { ui, stats, cfg, guard } = d
const s = ref({ ...cfg.value.speech })
const key = ref(''),
  forget = ref(false)
const sample = ref('你好，今天想从哪件小事聊起？')
const ready = ui.data!.speech
watch(
  () => s.value.base_url,
  () => {
    key.value = ''
    forget.value = false
  },
  { flush: 'sync' },
)
watch(
  () => cfg.value.speech.enabled,
  enabled => {
    s.value.enabled = enabled
  },
)
const saved = computed(
  () =>
    cfg.value.speech_key_set &&
    s.value.base_url === cfg.value.speech.base_url &&
    s.value.provider === cfg.value.speech.provider,
)
async function apply(preview = false) {
  d.stop()
  await d.apply({ ...cfg.value, speech: s.value }, { speech_key: forget.value ? '' : key.value || undefined })
  key.value = ''
  forget.value = false
  if (preview) {
    await d.stage.speaker.unlock()
    d.say(sample.value)
    await d.stage.speaker.speak(sample.value, ui.character!.id, s.value)
  } else d.notify('语音设置已保存')
}
</script>
<template>
  <div class="heading"><h3>语音与口型</h3></div>
  <form @submit.prevent="guard(() => apply())">
    <label class="row">自动朗读回复<input type="checkbox" v-model="s.enabled" /></label>
    <label class="field"
      >语音合成<select
        v-model="s.provider"
        @change="
          () => {
            key = ''
            forget = false
          }
        "
      >
        <option value="local">本机语音 · 中文 / 日本語</option>
        <option value="openai">OpenAI 兼容 TTS</option>
        <option value="mock">模拟声包络 · 非人声</option>
      </select></label
    >
    <p v-if="s.provider === 'local'" class="note">
      中文 MeloTTS {{ ready.zh ? '已就绪' : '未安装' }} · 日文 Open JTalk {{ ready.ja ? '已就绪' : '未安装' }}
    </p>
    <template v-if="s.provider === 'openai'">
      <label class="field">服务地址<input v-model="s.base_url" type="url" required /></label>
      <div class="fields">
        <label class="field">模型<input v-model="s.model" required maxlength="120" /></label>
        <label class="field">音色<input v-model="s.voice" required maxlength="100" /></label>
      </div>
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
      <p class="hint">开启后，回复和试听文字会发送到该合成服务。麦克风录音仍只在本机转写。</p>
    </template>
    <label class="row"
      >语音语言<select
        v-model="s.language"
        @change="
          sample =
            s.language === 'ja'
              ? 'おはようございます。今日はいい天気ですね。'
              : '你好，今天想从哪件小事聊起？'
        "
      >
        <option value="auto">自动识别</option>
        <option value="zh">中文</option>
        <option value="ja">日本語</option>
      </select></label
    >
    <Range label="朗读速度" :min="0.65" :max="1.55" v-model="s.speed" unit="×" />
    <Range label="播放音量" :min="0" :max="1" v-model="s.volume" />
    <div class="row sample">
      <input v-model.trim="sample" aria-label="试听文字" maxlength="180" placeholder="试听一句话" />
      <button v-if="stats.speaking" type="button" class="secondary" @click="d.stop">
        <Square :size="14" />停止
      </button>
      <button v-else type="button" class="secondary" @click="guard(() => apply(true))" :disabled="!sample">
        <Play :size="14" />应用并试听
      </button>
    </div>
    <label class="row"
      >播放能量<meter :value="stats.audio" min="0" max="1" /><output
        >{{ Math.round(stats.audio * 100) }}%</output
      ></label
    >
    <h4>麦克风输入</h4>
    <label class="field"
      >本地识别引擎<select v-model="s.asr">
        <option value="small" :disabled="!ready.small">
          Whisper small · 中日文{{ ready.small ? '' : '（未安装）' }}
        </option>
        <option value="sensevoice" :disabled="!ready.sensevoice">
          SenseVoice · 中文优先，自动识别{{ ready.sensevoice ? '' : '（未安装）' }}
        </option>
        <option value="tiny" :disabled="!ready.asr">
          Whisper tiny · 轻量{{ ready.asr ? '' : '（未安装）' }}
        </option>
      </select></label
    >
    <p class="note">
      点麦克风录音，再点一次结束。也可以在立牌内按住 F2 说话，松开转写。最长 28
      秒，识别文字会接在草稿后，确认后再发送。Whisper 使用 Silero VAD 过滤静音。
    </p>
    <p v-if="!ready.asr || !ready.zh || !ready.ja || !ready.small || !ready.sensevoice" class="hint">
      <button
        class="link"
        type="button"
        @click="
          d.components(!ready.asr || !ready.zh || !ready.ja ? 'speech' : !ready.small ? 'small' : 'sense')
        "
      >
        安装语音和识别组件
      </button>
    </p>
    <footer class="form-footer">
      <button class="primary"><Save :size="16" />保存语音设置</button>
    </footer>
  </form>
</template>
