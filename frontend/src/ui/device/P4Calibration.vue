<script setup lang="ts">
import { computed, ref, watch, watchEffect, onBeforeUnmount } from 'vue'
import { Camera, Download, Move, RotateCcw, Upload, Save } from '@lucide/vue'
import { desk } from '../../app/desk'
import {
  availableCrops,
  centered,
  cropFor,
  editCrop,
  parseBoard,
  rearCamera,
  syncFile,
  type Offset,
  type Crop,
} from '../../calibration/placement'
import { calibration } from '../../calibration/geometry'
import { importSync } from '../../compositor/scene'
import { saveBlob } from '../../network/api'
import Range from '../controls/Range.vue'

const d = desk(),
  { ui, stats, v, guard } = d
const opened = ref(false),
  showCharacter = ref(false),
  camera = ref(false),
  enabled = ref<boolean>(),
  file = ref<HTMLInputElement>()
const id = computed(() => ui.character?.id ?? '')
const view = computed(() => (stats.upperOnly ? 'upper' : stats.view))
const active = computed(() => cropFor(v.board, id.value, view.value) ?? centered())
const supported = computed(() => stats.p4Adjust && stats.p4Characters.includes(id.value))
const canPreview = computed(
  () => supported.value && !stats.hostOnly && v.p4Local && stats.p4Character === id.value,
)
const mirrored = computed(() => stats.p4Mirror && canPreview.value)
const live = computed(() => opened.value && canPreview.value && (enabled.value ?? mirrored.value))
const batch = computed(() => availableCrops(v.board, stats.p4Characters, ui.data?.characters ?? []))
const current = (): Crop => ({ ...active.value, character: id.value, view: view.value })
function change(patch: Partial<Offset>) {
  try {
    editCrop(v.board, id.value, view.value, patch)
  } catch (e) {
    d.report(e)
  }
}
function resetCamera() {
  Object.assign(v.cal, rearCamera(calibration()))
  v.board.exposure = 80
  v.board.auto = true
}
async function save(all: boolean) {
  const entries = all ? batch.value : [current()]
  await d.stage.writeCrops(entries)
  await d.saveVisuals()
  d.notify('设备确认写入后摄校准和 ' + entries.length + ' 个角色画幅')
}
function download() {
  const data = syncFile(v.board, v.cal)
  if (!cropFor(data.board, id.value, view.value)) editCrop(data.board, id.value, view.value, centered())
  saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'Acrybit-P4.json')
}
async function load() {
  const selected = file.value?.files?.[0]
  if (!selected || !file.value) return
  file.value.value = ''
  if (selected.size > 65536) throw Error('同步文件须小于 64 KiB')
  const data = importSync(JSON.parse(await selected.text()))
  const next = parseBoard(v.board)
  next.auto = data.board.auto
  next.exposure = data.board.exposure
  for (const { character, view, x, y, zoom } of data.board.crops)
    editCrop(next, character, view, { x, y, zoom })
  v.board = next
  Object.assign(v.cal, data.camera)
  await d.saveVisuals()
  d.notify('已导入后摄和 ' + data.board.crops.length + ' 个画幅。请核对后写入设备。')
}
watchEffect(() => {
  ui.movingFigure = opened.value && !camera.value
  stats.rearOnly = camera.value && live.value && stats.rearAvailable && !showCharacter.value
})
watch([live, id, view], ([on], [was]) => {
  d.stage.setBoardPreview(on, on && !was && !!enabled.value)
})
watch([camera, live], ([rear, on]) => {
  if (rear && on && (stats.panelMode || !stats.panelVisible)) d.stage.resetPanelPreview()
})
function toggle(e: Event) {
  opened.value = (e.currentTarget as HTMLDetailsElement).open
  if (!opened.value) enabled.value = undefined
}
function toggleLive() {
  const retry = live.value && !stats.p4Preview
  enabled.value = !stats.p4Preview
  if (retry) d.stage.setBoardPreview(true, true)
}
onBeforeUnmount(() => {
  stats.rearOnly = false
  ui.movingFigure = false
  d.stage.setBoardPreview(false)
})
</script>
<template>
  <details class="p4-tune" @toggle="toggle">
    <summary>画幅与后摄校准</summary>
    <div class="line status">
      <label class="row"
        >实机实时预览<input
          type="checkbox"
          :disabled="!canPreview || stats.p4Saving"
          :checked="stats.p4Preview"
          @change="toggleLive"
      /></label>
      <span
        v-if="stats.p4Preview && mirrored"
        role="status"
        :class="{ ready: stats.mirrorStatus === 'live' }"
      >
        {{
          stats.asleep
            ? '实机已熄屏'
            : stats.mirrorStatus === 'live'
              ? 'USB 实机画面'
              : stats.mirrorStatus === 'stale'
                ? '回传延迟 · 本机预览'
                : '等待实机画面'
        }}
      </span>
    </div>
    <div class="tabs">
      <button :aria-pressed="!camera" @click="camera = false"><Move :size="15" />角色画幅</button>
      <button :aria-pressed="camera" @click="camera = true"><Camera :size="15" />后摄校准</button>
    </div>
    <template v-if="!camera">
      <div class="line">
        <strong>{{ ui.character?.name }} · {{ view === 'full' ? '全身' : '上半身' }}</strong>
        <button class="link" @click="change(centered())"><RotateCcw :size="14" />重置此视角</button>
      </div>
      <Range
        label="水平位置"
        :min="-320"
        :max="320"
        :step="1"
        unit=" px"
        :model-value="active.x"
        @update:model-value="x => change({ x })"
      />
      <Range
        label="垂直位置"
        :min="-480"
        :max="480"
        :step="1"
        unit=" px"
        :model-value="active.y"
        @update:model-value="y => change({ y })"
      />
      <Range
        label="人物缩放"
        :min="50"
        :max="200"
        :step="1"
        unit="%"
        :model-value="active.zoom"
        @update:model-value="zoom => change({ zoom })"
      />
      <p class="note">直接在左侧屏幕拖动人物，允许移出画面。位置和缩放按角色与视角分别记忆。</p>
    </template>
    <template v-else>
      <div class="line">
        <strong>所有角色共用</strong
        ><button class="link" @click="resetCamera"><RotateCcw :size="14" />重置后摄</button>
      </div>
      <label class="row" v-if="live && stats.rearAvailable">
        在取景画面叠加角色<input type="checkbox" v-model="showCharacter" />
      </label>
      <p class="note" v-if="mirrored">左侧显示实机取景，仅在本机预览。收起后停止回传。</p>
      <p class="note" v-else>后摄通过支持预览的设备经 USB 回传。未连接时可编辑本机参数。</p>
      <button
        v-if="canPreview && (stats.panelMode || !stats.panelVisible)"
        class="secondary"
        @click="d.stage.resetPanelPreview()"
      >
        显示实机后摄
      </button>
      <Range label="取景缩放" :min="0.35" :max="4" v-model="v.cal.zoom" unit="×" />
      <Range label="水平平移" :min="-0.5" :max="0.5" :step="0.002" v-model="v.cal.panX" />
      <Range label="垂直平移" :min="-0.5" :max="0.5" :step="0.002" v-model="v.cal.panY" />
      <Range label="画面旋转" :min="-180" :max="180" :step="0.5" v-model="v.cal.rotation" unit="°" />
      <details>
        <summary>分轴裁切</summary>
        <Range label="横向裁切" :min="0" :max="0.85" v-model="v.cal.cropX" />
        <Range label="纵向裁切" :min="0" :max="0.85" v-model="v.cal.cropY" />
        <button class="link" @click="v.cal.cropX = v.cal.cropY = 0">还原画幅比例</button>
      </details>
      <div class="line">
        <label class="row">左右镜像<input type="checkbox" v-model="v.cal.mirror" /></label>
        <label class="row">上下翻转<input type="checkbox" v-model="v.cal.flip" /></label>
      </div>
      <label class="row">自动调整测光目标<input type="checkbox" v-model="v.board.auto" /></label>
      <Range
        v-if="!v.board.auto"
        label="目标亮度"
        :min="52"
        :max="104"
        :step="1"
        v-model="v.board.exposure"
      />
      <p class="note">自动测光从 80 起调。手动指定目标时，传感器仍自动控制曝光和增益。</p>
    </template>
    <div class="sync">
      <p class="note" v-if="!canPreview">
        {{
          !stats.p4
            ? '未连接实机，调整自动保存在本机。'
            : !stats.p4Adjust
              ? '当前固件不支持写入。'
              : !supported
                ? '实机未内置此角色。'
                : '请切换到同一角色的板端播放。'
        }}
      </p>
      <p class="note" v-else>调整自动保存在本机。实时预览仅临时生效，写入后断电保留。</p>
      <div class="buttons">
        <button class="primary" :disabled="!supported || stats.p4Saving" @click="guard(() => save(false))">
          <Save :size="15" />{{ stats.p4Saving ? '等待设备确认…' : '写入当前视角与后摄' }}
        </button>
        <button
          class="secondary"
          :disabled="!stats.p4Adjust || !batch.length || stats.p4Saving"
          @click="guard(() => save(true))"
        >
          批量写入 · {{ batch.length }}
        </button>
      </div>
      <div class="line">
        <button class="link" @click="guard(download)"><Download :size="15" />导出同步文件</button>
        <button class="link" :disabled="stats.p4Saving" @click="file?.click()">
          <Upload :size="15" />导入同步文件
        </button>
        <input hidden ref="file" type="file" accept=".json,application/json" @change="guard(load)" />
      </div>
    </div>
  </details>
</template>
<style scoped>
.p4-tune .tabs {
  margin: 8px 0 14px;
}
.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.line strong {
  font-size: 13px;
  overflow-wrap: anywhere;
}
.status {
  color: var(--muted);
  font-size: 12px;
}
.status .row {
  gap: 10px;
}
.status .ready {
  color: #197366;
}
.sync {
  border-top: 1px solid var(--line);
  margin-top: 12px;
  padding: 6px 0 12px;
}
.sync .buttons {
  margin: 10px 0;
}
.sync .buttons button {
  flex: 1 0 auto;
}
.p4-tune :deep(output) {
  min-width: 55px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.p4-tune :deep(input[type='range']) {
  min-width: 36px;
}
</style>
