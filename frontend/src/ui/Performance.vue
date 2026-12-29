<script setup lang="ts">
import { computed, ref, nextTick, onMounted, onBeforeUnmount, watch, watchEffect } from 'vue'
import {
  ChevronDown,
  Play,
  Pause,
  Square,
  Circle,
  Repeat2,
  Download,
  Save,
  Trash2,
  FolderUp,
  Share2,
  AudioLines,
  Video,
} from '@lucide/vue'
import { type PerformanceDirector, type VisionModels } from '../app/director'
import { preset, presets } from '../motion/presets'
import { encodeClip, type PerformanceClip } from '../motion/performance'
import { MotionLibrary, readMotionFile, writeVrma, type TakeInfo } from '../network/motionLibrary'
import { android, exportAndroid } from '../network/android'
import { saveBlob } from '../network/api'

const props = defineProps<{
  director: PerformanceDirector
  standalone?: boolean
  tracker?: boolean
  body?: boolean
  hands?: boolean
  bundled?: boolean
  visible: boolean
  models?: (fingers: boolean, signal: AbortSignal) => Promise<VisionModels>
  install?: (signal: AbortSignal) => Promise<void>
  expressions?: string[]
}>()
const emit = defineEmits<{ expression: [name: string] }>()
const p = props.director,
  s = p.state
const library = new MotionLibrary(!!props.standalone)
const items = ref<TakeInfo[]>([])
const files = ref<HTMLInputElement>()
const preview = ref<HTMLVideoElement>()
const takePanel = ref<HTMLElement>()
const mirror = ref(false)
watchEffect(() => {
  const video = preview.value
  // The readiness string also changes when getUserMedia finishes.
  const stream = s.signal && s.source === 'camera' && mirror.value ? p.cameraStream : null
  if (video && video.srcObject !== stream) video.srcObject = stream
})
const canXr = ref(false)
const busy = ref(false)
const saving = ref(false)
const saveMessage = ref('')
let catalogRevision = 0
const message = ref(''),
  confirm = ref(''),
  search = ref(''),
  expressionSearch = ref('')
const filteredItems = computed(() => {
  const query = search.value.trim().toLowerCase()
  return items.value.filter(item => item.name.toLowerCase().includes(query))
})
const filteredExpressions = computed(() => {
  const query = expressionSearch.value.trim().toLowerCase()
  return props.expressions?.filter(name => name.toLowerCase().includes(query))
})
watch(
  () => props.expressions,
  () => {
    expressionSearch.value = ''
  },
)
const source = ref<'camera' | 'fingers' | 'vmc' | 'xr' | 'actor'>(s.fingers ? 'fingers' : 'camera')
const needsInstall = computed(
  () => !props.standalone && (!props.tracker || !props.body || (source.value === 'fingers' && !props.hands)),
)
const preparing = ref('')
let connection: AbortController | undefined
function cancelConnection() {
  if (!connection) return
  connection.abort()
  p.idle()
}
function hide() {
  if (source.value === 'xr') return
  cancelConnection()
  if (s.source === 'camera') p.idle()
}
watch(
  () => props.visible,
  visible => {
    // Changing Studio panels must keep a performance running. Only cancel
    // pending permissions so the camera cannot turn on later in a hidden panel.
    if (!visible && source.value !== 'xr') cancelConnection()
  },
)
watch(
  () => s.source,
  input => {
    if (input !== 'camera') mirror.value = false
    if (input === 'vmc' || input === 'xr') source.value = input
  },
  { immediate: true },
)
watch(
  () => s.recording,
  recording => {
    if (recording) saveMessage.value = ''
  },
)
watch(
  () => s.takes,
  () => {
    void store()
    if (props.visible) void nextTick(() => takePanel.value?.scrollIntoView({ block: 'nearest' }))
  },
  { flush: 'sync' },
)
const stop = new AbortController()
const canShare =
  android ||
  (!!props.standalone && typeof navigator.share === 'function' && typeof navigator.canShare === 'function')
const sec = (ms: number) => (ms / 1000).toFixed(1) + ' s'
const perform = async (run: () => Promise<void> | void) => {
  if (busy.value) return
  busy.value = true
  message.value = ''
  try {
    await run()
  } catch (e) {
    if (!stop.signal.aborted && (e as Error).name !== 'AbortError')
      message.value = (e as Error).message || '操作未完成'
  } finally {
    busy.value = false
  }
}
async function refresh() {
  const request = ++catalogRevision
  const result = await library.list()
  if (stop.signal.aborted || request !== catalogRevision) return
  // Merge a save which may have completed while IndexedDB was reading.
  const ids = new Set(result.map(item => item.id))
  items.value = [...items.value.filter(item => !ids.has(item.id)), ...result]
}
onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility)
  void refresh().catch(e => {
    if (!stop.signal.aborted && !busy.value) message.value = e.message || '动作库暂时无法读取'
  })
  if (navigator.xr)
    void navigator.xr
      .isSessionSupported('immersive-vr')
      .then(ok => (canXr.value = ok))
      .catch(() => {})
})
function onVisibility() {
  if (document.hidden) hide()
}
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  hide()
  stop.abort()
})
async function connect(signal: AbortSignal) {
  if (source.value === 'vmc') {
    if (!Number.isInteger(s.port) || s.port < 1024 || s.port > 65535)
      throw Error('VMC 端口请输入 1024 到 65535 之间的整数')
    return p.listen()
  }
  if (source.value === 'xr') return p.headset()
  s.fingers = source.value === 'fingers'
  let data: VisionModels | undefined
  if (needsInstall.value && props.install) {
    preparing.value = '正在安装 MediaPipe 动捕模型…'
    await props.install(signal)
  } else if (props.models) {
    preparing.value = '正在准备 MediaPipe 动捕模型…'
    data = await props.models(s.fingers, signal)
  }
  signal.throwIfAborted()
  preparing.value = '请允许使用摄像头'
  await p.camera(data)
  signal.throwIfAborted()
  if (s.source === 'idle') throw Error('摄像头未启动，请检查权限和设备占用情况')
}
async function begin(record: boolean) {
  if (source.value === 'actor') return p.start()
  const quickTake = s.source === 'idle'
  if (quickTake) {
    const request = new AbortController()
    connection = request
    preparing.value = '正在连接…'
    try {
      // getUserMedia can remain pending after the user cancels from Studio.
      await Promise.race([
        connect(request.signal),
        new Promise<void>(resolve =>
          request.signal.addEventListener('abort', () => resolve(), { once: true }),
        ),
      ])
      request.signal.throwIfAborted()
    } finally {
      connection = undefined
      preparing.value = ''
    }
  }
  if (record) p.recordLive(quickTake)
}
function open(clip: PerformanceClip, dirty = false) {
  if (stop.signal.aborted) return
  p.load(clip, dirty)
  saveMessage.value = ''
  p.play()
  void nextTick(() => takePanel.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
}
async function playSaved(item: TakeInfo) {
  message.value = '正在读取 · ' + item.name
  const clip = await library.read(item.id)
  message.value = ''
  open(clip)
}
watchEffect(() => {
  if (!busy.value && s.pendingFiles) void perform(() => readFiles(p.nextFiles()))
})
async function importFiles() {
  const input = files.value!
  const selection = Array.from(input.files ?? [])
  input.value = ''
  return readFiles(selection)
}
async function readFiles(selection: File[]) {
  if (!selection.length) return
  if (selection.length > 40) throw Error('每批最多导入 40 个动作')
  const batch = selection.length > 1
  const errors: string[] = []
  for (const [index, file] of selection.entries()) {
    message.value = '读取 ' + (index + 1) + ' / ' + selection.length
    try {
      const clip = await readMotionFile(file, stop.signal)
      if (batch) await library.save(clip)
      else open(clip, true)
    } catch (error) {
      if (stop.signal.aborted) return
      errors.push(file.name + ' · ' + (error as Error).message)
    }
  }
  if (batch || !items.value.length) await refresh()
  message.value =
    (batch ? '已存入 ' + (selection.length - errors.length) + ' 个动作。' : '') +
    (errors.length ? errors.length + ' 个失败，' + errors[0] : '')
}
async function store() {
  if (saving.value) return
  saving.value = true
  message.value = saveMessage.value = ''
  try {
    const clip = p.current()
    const info = await library.save(clip)
    const current = p.markSaved(clip)
    if (!stop.signal.aborted) {
      items.value = [info, ...items.value.filter(item => item.id !== info.id)]
      if (current) saveMessage.value = '已存入动作库 · ' + info.name
    }
  } catch (error) {
    if (!stop.signal.aborted) message.value = (error as Error).message || '保存失败，仍可导出动作'
  } finally {
    saving.value = false
  }
}
async function exportTake(share = false, vrma = false) {
  const clip = p.current()
  const name = clip.name.replace(/[<>:"/\\|?*]/g, '-') + (vrma ? '.vrma' : '.acrymotion')
  const data = vrma ? await writeVrma(clip, stop.signal) : encodeClip(clip)
  if (android) return exportAndroid(data, name, share)
  const file = new File([data], name, {
    type: vrma ? 'model/gltf-binary' : 'application/json',
  })
  if (share && navigator.canShare?.({ files: [file] }))
    await navigator.share({ title: clip.name, files: [file] })
  else {
    saveBlob(file, name)
    if (share) message.value = '此系统无法直接分享该文件，已改为导出'
  }
}
async function remove(id: string) {
  if (confirm.value !== id) {
    confirm.value = id
    return
  }
  await library.remove(id)
  catalogRevision++
  items.value = items.value.filter(i => i.id !== id)
  if (items.value.length <= 5) search.value = ''
  confirm.value = ''
}
</script>

<template>
  <div class="acting">
    <section ref="takePanel" aria-label="实时动捕与录制">
      <div class="record-row" :class="{ compact: source === 'actor' || preparing || p.capturing }">
        <template v-if="preparing">
          <span role="status">{{ preparing }}</span>
          <button @click="cancelConnection">取消启动</button>
        </template>
        <template v-else-if="s.source === 'idle'">
          <label class="source">
            <select aria-label="驱动来源" v-model="source" :disabled="busy || p.capturing">
              <option value="camera">摄像头</option>
              <option value="fingers">摄像头含手指</option>
              <option v-if="!standalone" value="vmc">动捕 VMC</option>
              <option v-if="canXr" value="xr">VR 头显</option>
              <option value="actor">仅录角色动作</option>
            </select>
            <ChevronDown :size="15" aria-hidden="true" />
          </label>
          <button
            v-if="source !== 'actor'"
            class="connect"
            :disabled="busy || !s.ready"
            @click="perform(() => begin(false))"
          >
            <Video :size="15" />实时动捕
          </button>
        </template>
        <template v-else>
          <span class="signal" role="status" :title="s.signal">{{ s.signal }}</span>
          <button v-if="s.active" class="connect" @click="p.stop()">回到实时</button>
          <button v-else-if="!p.capturing" class="connect" @click="p.idle()">断开</button>
        </template>
        <button
          v-if="!preparing"
          type="button"
          class="capture"
          :class="{ stop: p.capturing }"
          :disabled="!p.capturing && (!s.ready || busy || saving)"
          @click="p.capturing ? p.end() : perform(() => begin(true))"
        >
          <Square v-if="p.capturing" :size="12" fill="currentColor" />
          <Circle v-else :size="12" fill="currentColor" />{{
            s.armed ? '取消录制' : s.recording ? '停止录制' : '录制动作'
          }}
        </button>
      </div>
      <div class="hint-line">
        <span v-if="s.armed">识别到动作后自动开始录制</span>
        <span v-else-if="s.recording" class="clock">{{ sec(s.recordTime) }} / 120 s</span>
        <span v-else-if="s.active && s.source !== 'idle'">回放中，停止后恢复实时驱动</span>
        <span v-else-if="s.source === 'camera' && s.fingers">手指动作可录制，显示取决于角色绑定</span>
        <span v-else-if="s.source === 'camera'">摄像头仅在本机分析 · 只录动作</span>
        <span v-else-if="s.source === 'xr' || source === 'xr'">用手柄扳机切换录制</span>
        <span v-else-if="source === 'vmc'">将 VMC 输出指向 127.0.0.1</span>
        <span v-else-if="source === 'actor'">直接录制角色表演，无需启用摄像头</span>
        <span v-else-if="needsInstall">首次使用将自动安装约 17 MB 的动捕模型</span>
        <span v-else-if="standalone && !bundled"
          >首次使用将下载约 {{ source === 'fingers' ? 17 : 10 }} MB 的动捕模型</span
        >
        <span v-else-if="source === 'fingers'"
          >摄像头跟拍全身和手指。手指动作可在有绑定的 3D 角色上回放。</span
        >
        <span v-else>本机识别面部与身体 · 只录动作，最长 2 分钟</span>
        <button
          v-if="s.source === 'camera'"
          class="camera-monitor"
          :aria-expanded="mirror"
          @click="mirror = !mirror"
        >
          {{ mirror ? '收起' : '显示' }}取景
        </button>
        <label v-else-if="source === 'vmc'" class="vmc">
          端口<input
            aria-label="VMC 端口"
            type="number"
            min="1024"
            max="65535"
            step="1"
            :disabled="s.source === 'vmc'"
            v-model.number="s.port"
          />
        </label>
      </div>
      <div v-if="s.source === 'camera' && mirror" class="viewfinder">
        <video
          ref="preview"
          playsinline
          muted
          autoplay
          :style="{
            transform:
              'scale(' +
              (p.cameraOrientation.mirror ? -1 : 1) +
              ',' +
              (p.cameraOrientation.flip ? -1 : 1) +
              ') rotate(' +
              p.cameraOrientation.angle +
              'deg)',
          }"
        ></video>
      </div>
      <div v-if="s.duration && !p.capturing && !preparing" class="take-detail">
        <div class="take-name">
          <input
            class="take-title"
            v-model="s.name"
            maxlength="64"
            aria-label="动作名称"
            @input="s.dirty = true"
          />
          <button class="time-code" title="回到开头" aria-label="回到开头" @click="p.seek(0)">
            {{ sec(s.position) }} / {{ sec(s.duration) }}
          </button>
        </div>
        <div class="transport">
          <button
            class="replay"
            :aria-label="s.playing ? '暂停' : '回放'"
            @click="s.playing ? p.pause() : p.play()"
          >
            <Pause v-if="s.playing" /><Play v-else />{{ s.playing ? '暂停' : '回放' }}
          </button>
          <input
            class="scrub"
            type="range"
            aria-label="回放位置"
            min="0"
            :max="s.duration"
            step="1"
            :value="s.position"
            :aria-valuetext="sec(s.position)"
            @input="p.seek(+($event.target as HTMLInputElement).value)"
          />
          <button
            title="停止并返回实时"
            aria-label="停止并返回实时"
            :disabled="!s.active && !s.position"
            @click="p.stop()"
          >
            <Square />
          </button>
          <button title="循环" aria-label="循环" :aria-pressed="s.loop" @click="s.loop = !s.loop">
            <Repeat2 />
          </button>
          <select aria-label="回放速度" v-model.number="s.speed">
            <option v-for="x in [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]" :key="x" :value="x">{{ x }}×</option>
          </select>
        </div>
        <div class="exports">
          <button
            v-if="!saveMessage || s.dirty || saving"
            :disabled="busy || saving || !s.name.trim()"
            @click="store"
          >
            <Save :size="15" />{{ saving ? '保存中…' : '存入动作库' }}
          </button>
          <button :disabled="busy || !s.name.trim()" @click="perform(() => exportTake())">
            <Download :size="15" />导出动作
          </button>
          <button v-if="canShare" :disabled="busy || !s.name.trim()" @click="perform(() => exportTake(true))">
            <Share2 :size="15" />分享
          </button>
        </div>
        <p v-if="s.dirty && !saving" class="tip">尚未保存，录制或打开其他动作会替换这段动作。</p>
        <details class="interchange">
          <summary>
            导出为 VRMA <small>{{ s.format.toUpperCase() }} · {{ s.channelCount }} 通道</small>
          </summary>
          <p class="tip">VRMA 保留通用骨骼与表情。保留 Live2D 自定义参数和立绘手势请用“导出动作”。</p>
          <div class="exports">
            <button :disabled="busy || !s.name.trim()" @click="perform(() => exportTake(false, true))">
              <Download :size="15" />导出 VRMA
            </button>
            <button
              v-if="canShare"
              :disabled="busy || !s.name.trim()"
              @click="perform(() => exportTake(true, true))"
            >
              <Share2 :size="15" />分享 VRMA
            </button>
          </div>
        </details>
      </div>
    </section>
    <p v-if="saveMessage" class="feedback" role="status">{{ saveMessage }}</p>
    <p v-if="message" class="feedback" role="status">{{ message }}</p>
    <section class="examples">
      <h4>示例动作</h4>
      <div class="preset-row">
        <button
          v-for="name in presets"
          :key="name"
          :aria-pressed="s.name === name && s.active"
          :disabled="p.capturing || busy"
          @click="open(preset(name))"
        >
          {{ name }}
        </button>
      </div>
    </section>
    <details v-if="expressions?.length" class="expressions" v-memo="[filteredExpressions]">
      <summary>
        角色表情 <small>{{ expressions.length }} 个</small>
      </summary>
      <input
        v-if="expressions.length > 8"
        class="search"
        type="search"
        aria-label="查找表情"
        placeholder="按名称查找表情"
        v-model="expressionSearch"
      />
      <div class="expression-list">
        <button v-for="exp in filteredExpressions" :key="exp" @click="emit('expression', exp)">
          {{ exp }}
        </button>
      </div>
      <p v-if="!filteredExpressions?.length" class="tip">没有匹配的表情</p>
    </details>
    <!-- Keep the library independent of the per-frame playhead updates. -->
    <details class="library" v-memo="[filteredItems, confirm, busy, p.capturing]">
      <summary>
        动作库 <small>{{ items.length }} 条 · 导入动作</small>
      </summary>
      <button class="import" :disabled="busy || p.capturing" @click="files?.click()">
        <FolderUp :size="16" />导入动作
      </button>
      <input
        ref="files"
        hidden
        type="file"
        multiple
        :accept="android ? '*/*' : '.bvh,.vrma,.acrymotion,.json'"
        @change="perform(importFiles)"
      />
      <p class="tip">
        支持 BVH、VRMA 和 .acrymotion。多选会批量存入{{
          android ? '本应用' : standalone ? '本浏览器' : '本机'
        }}。
      </p>
      <input
        v-if="items.length > 5"
        class="search"
        type="search"
        aria-label="查找动作"
        placeholder="按名称查找动作"
        v-model="search"
      />
      <p v-if="items.length && !filteredItems.length" class="tip">没有匹配的动作</p>
      <div v-for="item in filteredItems" :key="item.id" class="library-row">
        <button class="play-saved" :disabled="busy || p.capturing" @click="perform(() => playSaved(item))">
          <AudioLines :size="16" /><span>{{ item.name }}</span
          ><small>{{ sec(item.duration) }}</small>
        </button>
        <button
          class="remove"
          title="删除动作"
          :aria-label="(confirm === item.id ? '确认删除 ' : '删除动作 ') + item.name"
          :disabled="busy"
          @click="perform(() => remove(item.id))"
          @blur="confirm = ''"
        >
          <template v-if="confirm === item.id">确认删除</template><Trash2 v-else :size="16" />
        </button>
      </div>
    </details>
  </div>
</template>

<style scoped>
.acting {
  container: performance / inline-size;
  width: 100%;
  color: var(--ink);
  font-size: 13px;
  min-width: 0;
  text-align: left;
}
.acting button,
.acting select,
.acting input {
  min-height: 36px;
  border-radius: 9px;
}
.acting button {
  gap: 5px;
  padding: 0 9px;
  font-weight: 550;
}
.acting :is(button, select, summary, input):focus-visible {
  outline: 2px solid var(--purple);
  outline-offset: 1px;
}
.acting button:not(:disabled):hover,
.acting button[aria-pressed='true'] {
  color: var(--purple);
  background: var(--lilac);
}
.acting small,
.acting .time-code,
.hint-line,
.tip,
.feedback {
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}
.acting small {
  white-space: nowrap;
  margin-left: auto;
}
.record-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 6px;
}
.record-row.compact {
  grid-template-columns: minmax(0, 1fr) auto;
}
.record-row button,
.source select,
.preset-row button,
.search,
.vmc input {
  border: 1px solid var(--line);
  background: white;
  min-height: 40px;
}
.source {
  position: relative;
  min-width: 0;
}
.source select {
  appearance: none;
  width: 100%;
  padding: 0 24px 0 10px;
  cursor: pointer;
}
.source svg {
  position: absolute;
  top: calc(50% - 7px);
  right: 7px;
  pointer-events: none;
}
.play-saved span,
.source select {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.signal {
  color: var(--purple);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.acting .connect {
  color: var(--purple);
  background: var(--lilac);
  border-color: transparent;
}
.acting .connect:not(:disabled):hover {
  color: white;
  background: var(--purple);
}
.capture svg,
.clock,
.acting .remove:not(:disabled):hover {
  color: #c03451;
}
.acting .capture.stop,
.acting .capture:not(:disabled):hover {
  color: #b62445;
  background: #fff1f4;
  border-color: #f5c5cd;
}
.hint-line,
.vmc,
.take-name,
.transport,
.exports,
.library-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.hint-line {
  margin-top: 6px;
  min-height: 24px;
  justify-content: space-between;
}
.acting .camera-monitor {
  flex-shrink: 0;
  min-height: 32px;
  color: var(--purple);
}
.vmc {
  flex-shrink: 0;
}
.acting .vmc input {
  width: 78px;
  min-height: 32px;
  padding: 0 6px;
  color: var(--ink);
}
.viewfinder {
  margin-top: 8px;
  overflow: hidden;
  border-radius: 10px;
  background: #f6f6fb;
}
.viewfinder video {
  display: block;
  margin: auto;
  width: 100%;
  max-height: 180px;
  object-fit: contain;
}
.take-detail {
  margin-top: 10px;
  padding: 6px 10px 0;
  border-radius: 12px;
  background: #f7f7fb;
}
.take-title {
  flex: 1;
  background: transparent;
  font-weight: 600;
  padding: 0 4px;
}
.take-title:focus {
  background: white;
}
.acting .time-code {
  padding: 0 3px;
}
.transport {
  gap: 2px;
}
.transport button {
  width: 36px;
}
.transport .replay {
  width: auto;
  padding: 0 6px;
  color: var(--purple);
}
.transport select {
  background: none;
  padding: 0 2px;
}
.scrub {
  flex: 1;
  width: 0;
  margin: 0 4px;
  accent-color: var(--purple);
  cursor: pointer;
}
.exports {
  margin: 6px 0;
}
.exports button,
.import {
  background: white;
  border: 1px solid var(--line);
  flex: 1 1 auto;
}
.feedback,
.tip {
  overflow-wrap: anywhere;
  margin: 6px 0;
}
.feedback {
  color: var(--purple);
}
.examples {
  margin: 16px 0;
}
.examples h4 {
  margin-bottom: 9px;
  font-size: inherit;
}
.preset-row,
.expression-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.expression-list {
  max-height: 180px;
  padding: 3px;
  overflow: auto;
}
.expression-list button {
  overflow-wrap: anywhere;
  background: #f7f7fb;
}
.acting details {
  border-top: 1px solid var(--line);
  margin: 0;
}
.acting details[open] {
  padding-bottom: 10px;
}
.acting summary {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0;
  min-height: 46px;
  cursor: pointer;
  font-weight: 600;
  list-style: none;
}
.acting summary::-webkit-details-marker {
  display: none;
}
.acting summary::after {
  content: '';
  width: 6px;
  height: 6px;
  border: solid var(--muted);
  border-width: 0 1.5px 1.5px 0;
  margin-right: 4px;
  transform: rotate(45deg);
}
.acting details[open] > summary::after {
  transform: rotate(225deg);
}
.interchange summary {
  font-size: 12px;
  min-height: 38px;
}
.import {
  width: 100%;
  color: var(--purple);
}
.search {
  width: 100%;
  padding: 0 10px;
  margin-bottom: 6px;
}
.library-row {
  border-top: 1px solid var(--line);
  padding: 3px 0;
}
.play-saved {
  flex: 1;
  justify-content: flex-start;
}
.remove {
  color: var(--muted);
}
@container performance (min-width: 366px) {
  .preset-row {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .expression-list {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container performance (max-width: 308px) {
  .acting button {
    gap: 4px;
    padding: 0 6px;
  }
  .source select {
    padding-left: 6px;
    padding-right: 17px;
  }
  .source svg {
    right: 3px;
  }
  .exports {
    gap: 4px;
    font-size: 12px;
  }
}
@container performance (max-width: 322px) {
  .record-row:not(.compact) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .record-row:not(.compact) > :first-child {
    grid-column: 1 / -1;
  }
  .exports {
    flex-wrap: wrap;
  }
}
</style>
