<script setup lang="ts">
import Numeric from '../controls/Numeric.vue'
import { onBeforeUnmount, ref } from 'vue'
import { ScanFace, CameraOff, LocateFixed } from '@lucide/vue'
import { desk, standalone } from '../../app/desk'
import { faceModel, bundled } from '../../web/models'
import Range from '../controls/Range.vue'
import CameraOptions from './CameraOptions.vue'
const d = desk(),
  { ui, v, stats, guard } = d
const scene = d.stage.scene
function align() {
  scene.tracker.align(v.cal)
  d.notify('已记住正视位置和参考距离')
}
function simulate() {
  if (v.simulation) {
    scene.stopFront()
    v.cal.level = 3
    if (['sky', 'dusk', 'color', 'clear'].includes(v.mode)) void scene.background('grid')
  }
}
const preparing = ref(false)
let closed = false
onBeforeUnmount(() => (closed = true))
async function start() {
  if (preparing.value) return
  preparing.value = true
  try {
    const model = standalone ? await faceModel() : undefined
    if (closed || document.hidden || v.simulation) return
    await scene.startFront(model)
  } finally {
    preparing.value = false
  }
}
</script>
<template>
  <div class="heading">
    <h3>观察者追踪</h3>
    <button class="link push" @click="d.pause"><CameraOff :size="16" />暂停感知</button>
  </div>
  <p class="note">前摄在本机估算观察点，用于凝视、头部跟随和动态透视。关闭窗口会释放摄像头。</p>
  <div class="readings">
    <div>
      <small>用户在场</small
      ><b>{{
        v.simulation
          ? '模拟'
          : !stats.tracker
            ? '已关闭'
            : stats.present === null
              ? '识别中'
              : stats.present
                ? '在场'
                : '离开'
      }}</b>
    </div>
    <div>
      <small>特征点</small><b>{{ stats.trackingCount }}</b>
    </div>
    <div>
      <small>观察距离</small><b>{{ v.cal.calibrated || v.simulation ? stats.z + ' mm' : '未标定' }}</b>
    </div>
  </div>
  <p class="note" v-if="stats.expression">{{ stats.expression }}</p>
  <label class="row">模拟观察点<input type="checkbox" v-model="v.simulation" @change="simulate" /></label>
  <template v-if="v.simulation">
    <p class="hint">已切换动态补偿。调整滑杆观察背景视差，角色本身保持比例。</p>
    <Range label="水平位置" :min="-240" :max="240" :step="1" unit=" mm" v-model="v.eye.x" />
    <Range label="垂直位置" :min="-210" :max="210" :step="1" unit=" mm" v-model="v.eye.y" />
    <Range label="观察距离" :min="200" :max="1500" :step="1" unit=" mm" v-model="v.eye.distance" />
    <button class="secondary" @click="v.eye = { x: 0, y: 0, distance: v.cal.distance }">回到中心</button>
  </template>
  <template v-else>
    <h4>前置摄像头</h4>
    <CameraOptions v-model="v.front" label="前摄" />
    <label class="row"
      >画面旋转<select v-model.number="v.orientation.angle">
        <option v-for="n in [0, 90, 180, 270]" :value="n" :key="n">{{ n }}°</option>
      </select></label
    >
    <div class="fields">
      <label class="row">镜像<input type="checkbox" v-model="v.orientation.mirror" /></label>
      <label class="row">上下翻转<input type="checkbox" v-model="v.orientation.flip" /></label>
    </div>
    <div class="buttons">
      <button
        class="primary"
        :disabled="preparing || (!standalone && !ui.data?.tracker)"
        @click="guard(start)"
      >
        <ScanFace />{{ preparing ? '正在准备…' : stats.tracker ? '重启前摄' : '开启前摄' }}
      </button>
      <button class="secondary" v-if="stats.tracker" @click="scene.stopFront()">关闭前摄</button>
    </div>
    <p v-if="standalone && !bundled" class="note">首次使用前摄时将加载人脸追踪组件，识别在本机进行。</p>
    <p v-if="!standalone && !ui.data?.tracker" class="hint">
      <button class="link" type="button" @click="d.components('tracker')">安装人脸追踪组件</button
      >，或使用模拟观察点。
    </p>
    <h4>正视校准</h4>
    <p class="note">填写实际瞳距和眼睛到屏幕的距离，坐在屏幕正中，直视前方后标定。标定前只跟随方向。</p>
    <div class="fields">
      <label class="field">瞳距 mm<Numeric min="35" max="90" v-model="v.cal.pupilMM" /></label>
      <label class="field">观察距离 mm<Numeric min="150" max="2000" v-model="v.cal.distance" /></label>
    </div>
    <Range label="前摄水平偏移" :min="-200" :max="200" :step="1" unit=" mm" v-model="v.cal.frontOffsetX" />
    <Range label="前摄垂直偏移" :min="-200" :max="200" :step="1" unit=" mm" v-model="v.cal.frontOffsetY" />
    <div class="buttons">
      <button class="secondary" @click="guard(align)" :disabled="!stats.present">
        <LocateFixed :size="16" />标定当前观察点
      </button>
      <button class="link" v-if="v.cal.calibrated" @click="v.cal.calibrated = false">清除标定</button>
    </div>
    <p class="note" v-if="v.cal.calibrated">
      估算水平视场角 {{ v.cal.frontFov.toFixed(1) }}°　观察点 ({{ stats.x }}, {{ stats.y }}, {{ stats.z }}) mm
    </p>
  </template>
  <button class="link" @click="ui.tab = 'scene'">前往场景调整背景透视 →</button>
</template>
