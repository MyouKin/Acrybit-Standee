<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Images, X, ZoomIn, ZoomOut } from '@lucide/vue'
import { api } from '../../network/api'
import { desk } from '../../app/desk'
type Pose = { index: number; id: string; label: string; check: string }
type Review = { poses: Pose[]; parameters?: number }
const props = defineProps<{ source: string; name: string; compact?: boolean }>()
const { guard } = desk()
const root = 'creator/' + props.source
const sheet = '/api/' + root + '/poses'
const modal = ref<HTMLDialogElement>()
const viewport = ref<HTMLDivElement>()
const info = ref<Review>()
const selected = ref(0)
const pose = computed(() => info.value?.poses[selected.value])
const magnified = ref(false)
const src = computed(() => (pose.value ? sheet + '/' + pose.value.id : sheet))
async function open() {
  selected.value = 0
  magnified.value = false
  info.value ??= await api<Review>(root + '/review')
  await nextTick()
  modal.value?.showModal()
}
function move(delta: number) {
  const n = info.value?.poses.length ?? 0
  if (n) selected.value = (n + selected.value + delta) % n
}
async function zoom() {
  magnified.value = !magnified.value
  await nextTick()
  const v = viewport.value
  if (v) v.scrollTo(Math.floor((v.scrollWidth - v.clientWidth) / 2), 0)
}
// The contact sheet produced by report.py contains 254px thumbnails at a 288 × 286 pitch.
// Reuse a single decoded sheet for the list. Only the selected full-resolution frame loads.
function tile(index: number) {
  return {
    width: (1152 / 254) * 100 + '%',
    left: -((((index % 4) * 288 + 17) / 254) * 100) + '%',
    top: -(((Math.floor(index / 4) * 286 + 4) / 254) * 100) + '%',
  }
}
</script>
<template>
  <button v-if="compact" class="link" @click="guard(open)"><Images :size="15" />查看姿态预览</button>
  <button v-else class="sheet" title="放大查看每个姿态" @click="guard(open)">
    <img :src="sheet" alt="角色姿态预览" />
    <span><ZoomIn :size="14" />放大查看</span>
  </button>
  <Teleport to="body">
    <dialog
      ref="modal"
      class="review"
      aria-label="姿态检查"
      @keydown.left.prevent="move(-1)"
      @keydown.right.prevent="move(1)"
      @click.self="modal?.close()"
    >
      <section v-if="info">
        <header>
          <h2>姿态检查</h2>
          <span class="who">{{ name }}</span>
          <small v-if="info.parameters">{{ info.parameters }} 个参数</small>
          <button class="exit" autofocus title="关闭预览" @click="modal?.close()"><X /></button>
        </header>
        <div class="review-body" :class="{ single: !pose }">
          <div class="panel-image" ref="viewport">
            <button
              :aria-label="magnified ? '缩小至适应窗口' : '查看原始尺寸'"
              :class="{ magnified }"
              @click="guard(zoom)"
            >
              <img :src="src" :alt="compact ? '角色姿态预览' : '放大后的姿态'" draggable="false" />
              <span><ZoomOut v-if="magnified" /><ZoomIn v-else /></span>
            </button>
          </div>
          <section v-if="pose" class="options">
            <div class="caption">
              <strong>{{ pose.label }}</strong><small>{{ pose.check }}</small>
            </div>
            <div class="tiles">
              <button
                v-for="(p, i) of info.poses"
                :key="p.id"
                :aria-pressed="selected === i"
                @click="selected = i"
              >
                <span><img :src="sheet" :style="tile(p.index)" alt="" draggable="false" /></span>
                {{ p.label }}
              </button>
            </div>
            <p>用 ← → 切换姿态。点击大图可放大检查接缝。</p>
          </section>
        </div>
      </section>
    </dialog>
  </Teleport>
</template>
<style scoped>
.sheet {
  display: block;
  position: relative;
  width: 100%;
  cursor: zoom-in;
}
.sheet img {
  display: block;
  width: 100%;
}
.sheet span {
  position: absolute;
  bottom: 7px;
  right: 6px;
  display: flex;
  align-items: center;
  gap: 5px;
  background: #393461dd;
  color: white;
  font-size: 12px;
  border-radius: 16px;
  padding: 6px 10px;
  opacity: 0;
  transition: opacity 0.18s;
}
.sheet:hover span,
.sheet:focus-visible span {
  opacity: 1;
}
.review {
  position: fixed;
  margin: auto;
  width: min(94vw, 978px);
  border: none;
  border-radius: 24px;
  padding: 0;
  color: var(--ink);
  box-shadow: 0 20px 80px #15133b4a;
}
.review::backdrop {
  background: #27254478;
  backdrop-filter: blur(7px);
}
.review header,
.caption {
  display: flex;
  align-items: center;
  gap: 14px;
}
.review header {
  padding: 13px 18px 13px 24px;
}
.review h2 {
  font-size: 17px;
  flex: none;
}
.who {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--purple);
  font-weight: 600;
}
.review header small {
  flex: none;
  color: var(--muted);
}
.review .exit {
  margin-left: auto;
  background: var(--paper);
  width: 32px;
  height: 32px;
  border-radius: 50%;
}
.exit:hover {
  background: #eeecff;
  color: var(--purple);
}
.review-body {
  display: grid;
  grid-template-columns: 46% 1fr;
  height: min(76vh, 760px);
  gap: 0;
  margin: 0 16px 16px;
}
.review-body.single {
  grid-template-columns: 1fr;
}
.panel-image {
  position: relative;
  border-radius: 17px;
  background:
    radial-gradient(ellipse at 65% 45%, #fffafc, transparent 72%),
    linear-gradient(155deg, #d6e3ff, #eee8ff 60%, #dddaf5);
  overflow: auto;
  min-width: 0;
}
.panel-image button {
  display: flex;
  width: 100%;
  height: 100%;
  cursor: zoom-in;
}
.panel-image button:active {
  transform: none;
}
.panel-image button img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.panel-image span {
  position: absolute;
  bottom: 14px;
  right: 14px;
  background: #ffffffdd;
  box-shadow: var(--elevation);
  padding: 9px;
  border-radius: 100%;
}
.panel-image button.magnified {
  cursor: zoom-out;
  width: max-content;
  height: max-content;
  min-width: 100%;
  min-height: 100%;
}
.magnified span {
  display: none;
}
.panel-image .magnified img {
  width: auto;
  height: auto;
  display: block;
}
.options {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
  padding: 0 12px 0 28px;
  min-width: 0;
  overflow: auto;
}
.caption strong {
  font-size: 17px;
}
.caption small {
  background: #f0eefb;
  color: #6551c1;
  font-size: 12px;
  border-radius: 20px;
  padding: 4px 11px;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 9px;
  max-height: calc(76vh - 135px);
  overflow: auto;
  padding: 3px;
}
.tiles button {
  flex-direction: column;
  padding: 5px 5px 8px;
  border-radius: 16px;
  gap: 7px;
  font-size: 12px;
  color: #5d5b7c;
  border: 1.5px solid transparent;
  background: #f8f8fc;
}
.tiles button:hover {
  background: #edeafb;
}
.tiles span {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 11px;
}
.tiles img {
  position: absolute;
  display: block;
  max-width: none;
}
.tiles button[aria-pressed='true'] {
  color: #6851db;
  background: #efecff;
  border-color: #8c78f7;
  font-weight: 650;
}
.options p {
  color: var(--muted);
  font-size: 12px;
}
@media (max-width: 710px) {
  .review-body {
    grid-template-columns: 1fr;
    grid-template-rows: 1fr auto;
  }
  .review-body.single {
    grid-template-rows: 1fr;
  }
  .options {
    padding: 8px;
    gap: 4px;
  }
  .tiles {
    display: flex;
    overflow-x: auto;
    max-height: none;
  }
  .tiles button {
    width: 82px;
  }
  .options p {
    display: none;
  }
}
</style>
