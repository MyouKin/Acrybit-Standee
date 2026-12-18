<script setup lang="ts">
import Numeric from './Numeric.vue'
import { ref, watch, onBeforeUnmount } from 'vue'
import {
  Sun,
  Stars,
  Image,
  Film,
  Video,
  Grid3x3,
  Blend,
  Palette,
  Scan,
  RotateCcw,
  Check,
  LoaderCircle,
  ScanLine,
} from '@lucide/vue'
import type { Background } from '../compositor/scene'
import { calibration, prototypeGeometry, type Intrinsics } from '../calibration/geometry'
import { desk, desktop } from '../app/desk'
import { api, saveBlob } from '../network/api'
import { photograph, printBoard } from '../calibration/board'
import Range from './Range.vue'
import FramingSwitch from './FramingSwitch.vue'
import CameraOptions from './CameraOptions.vue'
const d = desk(),
  { v, ui, guard } = d
const scene = d.stage.scene
const backgrounds: [Background, string, unknown][] = [
  ['sky', '晴空', Sun],
  ['dusk', '暮色', Stars],
  ['clear', '透明', Blend],
  ['color', '纯色', Palette],
  ['picture', '图片', Image],
  ['video', '视频', Film],
  ['camera', '后摄', Video],
  ['grid', '网格', Grid3x3],
  ['checker', '棋盘', ScanLine],
]
const media = ref<HTMLInputElement>(),
  board = ref<HTMLInputElement>(),
  selected = ref<Background>('picture')
const section = ref(['sky', 'dusk', 'color', 'clear'].includes(v.mode) ? '立牌' : '校准')
const grid = ref({ cols: 9, rows: 6, mm: 24 })
const busy = ref(false),
  taking = ref(false)
const samples = ref<File[]>([])
const preview = ref<HTMLCanvasElement>()
let previewTimer = 0
let abort: AbortController | undefined
function resetSamples() {
  clearInterval(previewTimer)
  abort?.abort()
  samples.value = []
}
function previewBoard(e: Event) {
  clearInterval(previewTimer)
  if (!(e.target as HTMLDetailsElement).open) return
  previewTimer = window.setInterval(() => {
    const video = scene.rearVideo,
      canvas = preview.value
    if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return
    const height = Math.round((460 * video.videoHeight) / video.videoWidth)
    if (canvas.height !== height) canvas.height = height
    canvas.getContext('2d')?.drawImage(video, 0, 0, 460, height)
  }, 190)
}
function saveBoard() {
  const { cols, rows, mm } = grid.value
  saveBlob(
    new Blob([printBoard(grid.value)], { type: 'image/svg+xml' }),
    'Acrybit-' + cols + 'x' + rows + '-' + mm + 'mm.svg',
  )
}
async function grab() {
  const video = scene.rearVideo
  if (!video) throw new Error('后摄或视频还未就绪')
  taking.value = true
  try {
    const sample = await photograph(video)
    if (video !== scene.rearVideo || !preview.value) return
    if (samples.value.reduce((bytes, f) => bytes + f.size, sample.size) > 64 * 1024 ** 2)
      throw new Error('已达到采样大小上限，请降低分辨率或先使用已有样本')
    samples.value.push(sample)
  } finally {
    taking.value = false
  }
}
watch(() => v.mode, resetSamples)
watch(() => [v.rear.id, v.rear.width, v.rear.height], resetSamples)

async function choose(mode: Background) {
  if (mode === 'picture' || mode === 'video') {
    selected.value = mode
    media.value!.accept = mode === 'picture' ? 'image/png,image/webp,image/jpeg' : 'video/*'
    media.value?.click()
    return
  }
  if (mode === 'clear' && desktop && !ui.window.composited) {
    d.notify(ui.window.framed ? '请先在设备页关闭系统边框' : '系统未开启窗口合成，保留原背景')
    return
  }
  if (mode === 'grid' || mode === 'checker' || mode === 'camera') section.value = '校准'
  await scene.background(mode)
}
function load() {
  const f = media.value?.files?.[0]
  if (f) {
    section.value = '校准'
    void scene.background(selected.value, f)
  }
  media.value!.value = ''
}
async function fromFiles() {
  if (!board.value?.files?.length) return
  const list = Array.from(board.value.files)
  board.value.value = ''
  await calibrate(list)
}
async function calibrate(files: File[]) {
  if (
    files.length < 3 ||
    files.length > 24 ||
    files.reduce((bytes, f) => bytes + f.size, 0) > 64 * 1024 ** 2
  ) {
    throw new Error('请选择 3–24 张标定照片，总大小不超过 64 MiB')
  }
  const { cols, rows, mm } = grid.value
  const form = new FormData()
  for (const f of files) form.append('files', f)
  abort = new AbortController()
  busy.value = true
  try {
    const data = await api<Intrinsics & { accepted: number[] }>(
      'calibrate?columns=' + cols + '&rows=' + rows + '&square_mm=' + mm,
      { method: 'POST', body: form, signal: abort.signal },
    )
    v.cal.intrinsics = data
    samples.value = []
    d.notify('已标定 ' + data.accepted.length + ' 张，误差 ' + data.rms!.toFixed(3) + ' px')
  } finally {
    busy.value = false
  }
}
function corners() {
  ui.corners = !ui.corners
  d.stage.solo = ui.corners ? 'background' : 'both'
}
function reset() {
  v.cal = calibration()
  d.notify('已恢复默认校准')
}
watch(section, () => {
  if (section.value !== '镜头') resetSamples()
  if (ui.corners) corners()
})
onBeforeUnmount(() => {
  resetSamples()
  if (ui.corners) corners()
})
</script>
<template>
  <div class="heading">
    <h3>场景与校准</h3>
    <button
      class="link push"
      @click="
        guard(async () => {
          await d.saveVisuals()
          d.notify('显示设置已保存')
        })
      "
    >
      <Check :size="15" />保存设置
    </button>
  </div>
  <div class="backgrounds">
    <button
      v-for="[key, label, icon] in backgrounds"
      :key="key"
      :class="'bg-' + key"
      :aria-pressed="v.mode === key"
      @click="guard(() => choose(key))"
    >
      <component :is="icon" />{{ label }}
    </button>
  </div>
  <input hidden type="file" ref="media" @change="load" />
  <label v-if="v.mode === 'color'" class="row"
    >纯色背景<input type="color" aria-label="背景色" v-model="v.color"
  /></label>
  <p v-if="v.mode === 'clear'" class="hint">移出鼠标后隐藏控件，移回立牌即可恢复。右键打开工作室。</p>
  <template v-if="v.mode === 'camera'">
    <CameraOptions v-model="v.rear" label="后摄" />
    <div class="buttons">
      <button
        class="secondary"
        @click="
          () => {
            resetSamples()
            choose('camera')
          }
        "
      >
        应用设备参数
      </button>
      <button class="link" @click="choose('sky')">关闭后摄</button>
    </div>
  </template>
  <div class="tabs">
    <button
      v-for="name in ['立牌', '校准', '几何', '镜头']"
      :key="name"
      :aria-pressed="section === name"
      @click="section = name"
    >
      {{ name }}
    </button>
  </div>
  <template v-if="section === '立牌'">
    <FramingSwitch />
    <Range label="人物大小" :min="0.45" :max="2.5" v-model="v.scale" unit="×" />
    <Range label="左右位置" :min="-0.45" :max="0.45" v-model="v.offsetX" />
    <Range label="上下位置" :min="-0.45" :max="1" v-model="v.offsetY" />
    <button
      class="link"
      @click="
        () => {
          v.offsetX = v.offsetY = 0
          v.scale = 1
        }
      "
    >
      <RotateCcw :size="14" />还原位置
    </button>
    <label class="row">亚克力底座<input type="checkbox" v-model="v.base" /></label>
    <label class="row">柔和投影<input type="checkbox" v-model="v.shadow" /></label>
    <label class="row">跟随背景光色<input type="checkbox" v-model="v.match" /></label>
    <label class="row">对话字幕<input type="checkbox" v-model="v.subtitles" /></label>
  </template>
  <template v-else>
    <p class="note" v-if="d.stats.p4">
      P4 的后摄在板上取景。调整几何、镜头和四角时请看实机。默认按固定观察点校正，选择第 3 档可跟随观察点。
    </p>
    <p class="note" v-else-if="['sky', 'dusk', 'color', 'clear'].includes(v.mode)">
      校准用于摄像头、图片和视频。可先选择网格或棋盘查看效果。
    </p>
    <label class="row"
      >视角补偿<select v-model.number="v.cal.level" aria-label="视角补偿">
        <option :value="1">1 · 直接显示</option>
        <option :value="2">2 · 固定观察点</option>
        <option :value="3">3 · 动态观察点</option>
      </select></label
    >
    <button v-if="v.cal.level === 3" class="link" @click="ui.tab = 'sensors'">标定前摄或模拟观察点 →</button>
    <template v-if="section === '校准'">
      <div class="buttons">
        <button class="secondary" :aria-pressed="ui.corners" @click="corners">
          <Scan :size="16" />{{ ui.corners ? '完成四角校正' : '拖动四角校正' }}
        </button>
        <button class="link" @click="v.cal.corners = calibration().corners">重置四角</button>
      </div>
      <Range label="缩放" :min="0.35" :max="4" v-model="v.cal.zoom" unit="×" />
      <Range label="水平平移" :min="-0.5" :max="0.5" :step="0.002" v-model="v.cal.panX" />
      <Range label="垂直平移" :min="-0.5" :max="0.5" :step="0.002" v-model="v.cal.panY" />
      <Range label="旋转" :min="-180" :max="180" :step="0.5" v-model="v.cal.rotation" unit="°" />
      <Range label="横向裁切" :min="0" :max="0.85" v-model="v.cal.cropX" />
      <Range label="纵向裁切" :min="0" :max="0.85" v-model="v.cal.cropY" />
      <div class="fields">
        <label class="row">镜像<input type="checkbox" v-model="v.cal.mirror" /></label>
        <label class="row">上下翻转<input type="checkbox" v-model="v.cal.flip" /></label>
      </div>
      <details>
        <summary>亮度和色彩</summary>
        <Range label="亮度" :min="0.25" :max="2" v-model="v.cal.brightness" />
        <Range label="Gamma" :min="0.4" :max="2.4" v-model="v.cal.gamma" />
        <Range label="色温" :min="-1" :max="1" v-model="v.cal.warmth" />
        <Range label="对比度" :min="0.2" :max="2.2" v-model="v.cal.contrast" />
      </details>
    </template>
    <template v-else-if="section === '几何'">
      <p class="note">第 2、3 级使用下列参考平面。屏幕中心为原点，向右和向下为正，单位为毫米。</p>
      <div class="fields">
        <label class="field"
          >屏幕宽度<Numeric min="10" max="2000" step="0.01" v-model="v.cal.screenW"
        /></label>
        <label class="field"
          >屏幕高度<Numeric min="10" max="2000" step="0.01" v-model="v.cal.screenH"
        /></label>
      </div>
      <button class="link" @click="Object.assign(v.cal, prototypeGeometry())">
        恢复微雪 3.5″ 屏幕与后摄初值
      </button>
      <p class="note">OV5647 按居中估算，Z 暂用壳厚 13.5 mm，实测后可微调。</p>
      <Range label="背景深度" :min="100" :max="5000" :step="5" v-model="v.cal.depth" />
      <Range label="观察距离" :min="150" :max="2000" :step="1" v-model="v.cal.distance" />
      <Range label="观察点 X" :min="-250" :max="250" :step="1" v-model="v.cal.viewerX" />
      <Range label="观察点 Y" :min="-250" :max="250" :step="1" v-model="v.cal.viewerY" />
      <h4>后摄安装偏移</h4>
      <Range label="水平偏移 X" :min="-250" :max="250" :step="0.1" v-model="v.cal.offsetX" />
      <Range label="垂直偏移 Y" :min="-250" :max="250" :step="0.1" v-model="v.cal.offsetY" />
      <Range label="向后偏移 Z" :min="-100" :max="90" :step="0.1" v-model="v.cal.offsetZ" />
    </template>
    <template v-else>
      <Range
        label="水平视场角"
        :min="25"
        :max="115"
        :step="1"
        unit="°"
        v-model="v.cal.fov"
        :disabled="!!v.cal.intrinsics"
      />
      <h4>OpenCV 棋盘格标定</h4>
      <p class="note">
        导入同一镜头拍摄的 3–24 张棋盘格照片，变换位置、距离和倾角。标定结果优先于手动视场角。
      </p>
      <div class="fields">
        <label class="field">横向内角点<Numeric min="3" max="16" v-model="grid.cols" /></label>
        <label class="field">纵向内角点<Numeric min="3" max="16" v-model="grid.rows" /></label>
        <label class="field">边长 mm<Numeric min=".1" step=".1" max="500" v-model="grid.mm" /></label>
      </div>
      <input type="file" multiple hidden ref="board" accept=".png,.jpg,.jpeg" @change="guard(fromFiles)" />
      <div class="buttons">
        <button class="secondary" :disabled="busy" @click="board?.click()">
          <LoaderCircle v-if="busy" class="spin" />{{ busy ? '计算中' : '选择标定照片' }}
        </button>
        <button class="link" @click="guard(saveBoard)">下载棋盘格 SVG</button>
      </div>
      <details v-if="v.mode === 'camera' || v.mode === 'video'" @toggle="previewBoard">
        <summary>从{{ v.mode === 'video' ? '视频' : '后摄' }}直接取样 · {{ samples.length }} / 24</summary>
        <canvas
          ref="preview"
          width="460"
          height="259"
          class="camera-preview"
          aria-label="未经校正的镜头预览"
        />
        <p class="note">拍摄时要看清所有方格和白边。只在内存暂存，计算成功或离开镜头页后清除。</p>
        <div class="buttons">
          <button class="secondary" :disabled="taking || busy || samples.length >= 24" @click="guard(grab)">
            采集这一帧
          </button>
          <button
            class="primary"
            :disabled="taking || busy || samples.length < 3"
            @click="guard(() => calibrate(samples))"
          >
            计算标定
          </button>
          <button v-if="samples.length" class="link" :disabled="busy" @click="samples.pop()">撤回一帧</button>
        </div>
      </details>
      <template v-if="v.cal.intrinsics">
        <p class="hint">
          RMS {{ v.cal.intrinsics.rms?.toFixed(3) }} px · {{ v.cal.intrinsics.width }} ×
          {{ v.cal.intrinsics.height }}<br />
          fx / fy {{ v.cal.intrinsics.fx.toFixed(2) }} / {{ v.cal.intrinsics.fy.toFixed(2) }}<br />
          cx / cy {{ v.cal.intrinsics.cx.toFixed(2) }} / {{ v.cal.intrinsics.cy.toFixed(2) }}<br />
          畸变 {{ v.cal.intrinsics.distortion.map(n => n.toFixed(4)).join(' · ') }}
        </p>
        <button class="link danger" @click="v.cal.intrinsics = null">移除标定</button>
      </template>
    </template>
    <div class="row">
      <button class="link" @click="reset"><RotateCcw :size="14" />重置全部校准</button>
    </div>
  </template>
</template>
<style scoped>
.camera-preview {
  display: block;
  width: 100%;
  max-height: 236px;
  object-fit: contain;
  border-radius: 8px;
  margin-top: 10px;
  background: #21223b;
}
</style>
