<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, FolderOpen, Upload, Cat, Flower2, UserRound, Pin, Trash2, ChevronRight } from '@lucide/vue'
import { desk, kindName } from '../../app/desk'
import { assets } from '../../network/api'
import { android } from '../../network/android'
import { hosted } from '../../web/models'
import { mascot } from '../../web/local'
import type { Character } from '../../network/types'
const d = desk(),
  { ui, guard, current, local } = d
const file = ref<HTMLInputElement>(),
  folder = ref<HTMLInputElement>(),
  sdk = ref<HTMLInputElement>()
const roles = computed(
  () => ui.data?.characters ?? (local?.library.value.length ? local.library.value : [mascot]),
)
const busy = computed(() => !!ui.loading || !!local?.busy.value)
function upload(el?: HTMLInputElement) {
  if (!el?.files?.length) return
  const list = Array.from(el.files)
  el.value = ''
  void guard(async () => {
    await d.upload(list)
    if (!local && ui.tab === 'library') ui.tab = 'perform'
  })
}
async function select(ch: Character) {
  if (local) return ch.id === 'acry' ? local.open() : local.choose(ch)
  await d.choose(ch)
  if (ui.tab === 'library') ui.tab = 'perform'
}
</script>
<template>
  <div class="role-upload">
    <button class="primary" :disabled="busy" @click="file?.click()"><Upload />导入角色</button>
    <button v-if="!local" class="secondary" :disabled="busy" title="导入模型文件夹" @click="folder?.click()">
      <FolderOpen />
    </button>
  </div>
  <input
    hidden
    type="file"
    ref="file"
    :accept="android ? '*/*' : '.vrm,.zip,.png,.jpg,.jpeg,.webp'"
    @change="upload(file)"
  />
  <input v-if="!local" hidden type="file" ref="folder" webkitdirectory multiple @change="upload(folder)" />
  <p class="note">支持 Live2D ZIP、VRM 和图片。VRoid 角色请先导出为 VRM。</p>
  <button v-if="!local" class="menu-item" @click="ui.tab = 'characters'">
    <UserRound />编辑当前角色与人设<ChevronRight />
  </button>
  <template v-else>
    <button
      class="menu-item"
      v-if="local.local.value"
      :disabled="busy"
      @click="guard(() => local!.pin(true))"
    >
      <Pin />在此设备保留当前角色
    </button>
    <button
      class="menu-item"
      v-if="local.pinned.value"
      :disabled="busy"
      @click="guard(() => local!.pin(false))"
    >
      <Trash2 />移除离线副本 · {{ local.pinned.value }}
    </button>
    <button v-if="hosted" class="menu-item" @click="guard(local.listHost)">读取本机角色库</button>
  </template>
  <h4>角色库</h4>
  <div class="collection">
    <button
      class="character"
      v-for="ch in roles"
      :key="ch.id"
      :data-id="ch.id"
      :title="ch.name + ' · ' + ch.credit"
      :aria-pressed="ch.id === current.id"
      :disabled="busy"
      @click="guard(() => select(ch))"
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

  <template v-if="local && !hosted">
    <h4>Live2D · {{ local.sdkReady.value ? '组件就绪' : '首次使用需安装组件' }}</h4>
    <p class="note" v-if="!local.sdkReady.value">
      已获 Web SDK 5 R5 授权时，从项目的 .local/sdk 中选取 Studio.acrysdk。仅供本机使用。
    </p>
    <input ref="sdk" type="file" hidden :accept="android ? '*/*' : '.acrysdk'" @change="upload(sdk)" />
    <button
      class="secondary"
      :disabled="busy"
      @click="local.sdkReady.value ? guard(local.removeSdk) : sdk?.click()"
    >
      {{ local.sdkReady.value ? '移除本机组件' : '导入本机组件' }}
    </button>
    <details v-if="!local.sdkReady.value" class="fold">
      <summary>怎样准备组件</summary>
      <p>在已安装并获准使用官方 SDK 的项目目录执行</p>
      <code>python scripts/desktop.py local-sdk --accept-licenses</code>
    </details>
  </template>
  <button class="secondary" v-else-if="!local && !ui.data?.sdk" @click="d.components('demo')">
    安装 Live2D 组件
  </button>
</template>
