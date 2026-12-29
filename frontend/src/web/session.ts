import { shallowRef, ref } from 'vue'
import type { Stage } from '../app/stage'
import type { Character, Data, Details } from '../network/types'
import { android } from '../network/android'
import { api } from '../network/api'
import { openLocal, pinFile } from './local'
import { hosted } from './models'
import type { Visuals } from '../compositor/scene'

const key = 'acrybit.visuals.v1'
export function readScene() {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}
export function writeScene({
  mode,
  color,
  scale,
  offsetX,
  offsetY,
  shadow,
  base,
  match,
  look,
  cal,
  front,
  rear,
  orientation,
}: Visuals) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        mode,
        color,
        scale,
        offsetX,
        offsetY,
        shadow,
        base,
        match,
        look,
        cal,
        front,
        rear,
        orientation,
      }),
    )
    return true
  } catch {
    return false
  }
}

type Install = Event & { prompt(): Promise<void> }
export function localSession(
  visuals: Visuals,
  getStage: () => Stage,
  loaded: (item: Character) => void,
  showLibrary: () => void,
  warn: (text: string) => void,
) {
  const install = shallowRef<Install>()
  const sdkReady = ref(false),
    offline = ref(false),
    pinned = ref(''),
    library = ref<Character[]>([])
  const local = shallowRef<File>()
  const busy = ref(false)
  let active = true
  async function run(task: () => Promise<void>) {
    if (busy.value || !active) return
    busy.value = true
    try {
      await task()
    } finally {
      busy.value = false
    }
  }
  async function installWebApp() {
    const event = install.value
    install.value = undefined
    await event?.prompt()
  }
  async function load(file?: File) {
    if (!hosted && file?.name.toLowerCase().endsWith('.zip') && !sdkReady.value) {
      showLibrary()
      throw Error('请先导入本机的 Live2D 组件，再选择角色 ZIP')
    }
    const item = await openLocal(getStage(), file)
    local.value = file
    loaded(item)
  }
  async function updateSdk(file: File | null) {
    const { installSdk } = await import('../avatar/localSdk')
    await installSdk(file)
    sdkReady.value = !!file
    if (!file && local.value && /\.zip$/i.test(local.value.name)) await load()
    showLibrary()
    warn(file ? 'Live2D 组件就绪，可以选择角色 ZIP' : '已移除 Live2D 组件')
  }
  function open(file?: File) {
    return run(() => (!hosted && file && /\.acrysdk$/i.test(file.name) ? updateSdk(file) : load(file)))
  }
  async function listHost() {
    const data = await api<Data>('state')
    library.value = data.characters.filter(c => c.kind !== 'live2d' || data.sdk)
  }
  function choose(item: Character) {
    return run(async () => {
      const { profile } = await api<Details>('characters/' + item.id)
      if (await getStage().load(item, profile)) {
        local.value = undefined
        loaded(item)
      }
    })
  }
  function pin(save: boolean) {
    return run(async () => {
      if (save && !local.value) return
      await pinFile(save ? local.value : null)
      pinned.value = save ? local.value!.name : ''
      if (save) await navigator.storage?.persist?.().catch(() => false)
    })
  }
  function promptInstall(e: Event) {
    e.preventDefault()
    install.value = e as Install
  }
  function pause() {
    const p = getStage()
    writeScene(visuals)
    p?.direct?.close()
    p?.director.idle()
    p?.scene.pause()
  }
  function hide() {
    if (document.hidden && getStage()?.director.state.source !== 'xr') pause()
  }
  async function init() {
    window.addEventListener('beforeinstallprompt', promptInstall)
    window.addEventListener('pagehide', pause)
    document.addEventListener('visibilitychange', hide)
    if (android) offline.value = true
    else if ('serviceWorker' in navigator && import.meta.env.PROD) {
      void navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then(async registration => {
          const worker = registration.installing
          if (worker && !registration.active)
            worker.addEventListener('statechange', () => {
              if (worker.state === 'redundant' && !offline.value)
                warn('离线安装未完成，请检查存储空间，联网后刷新重试')
            })
          await navigator.serviceWorker.ready
          offline.value = true
        })
        .catch(() => warn('离线缓存不可用，仍可在线使用'))
    }

    if (!hosted && 'indexedDB' in window)
      sdkReady.value = await import('../avatar/localSdk').then(s => s.sdkInstalled()).catch(() => false)
    const saved = await pinFile().catch(() => undefined)
    if (!active) return
    if (saved) {
      pinned.value = saved.name
      try {
        await load(saved)
        return
      } catch (e) {
        warn((e as Error).message)
      }
    }
    await load()
  }
  function dispose() {
    active = false
    window.removeEventListener('beforeinstallprompt', promptInstall)
    window.removeEventListener('pagehide', pause)
    document.removeEventListener('visibilitychange', hide)
  }
  return {
    init,
    dispose,
    open,
    choose,
    install,
    installWebApp,
    local,
    pinned,
    pin,
    sdkReady,
    removeSdk: () => run(() => updateSdk(null)),
    offline,
    busy,
    library,
    listHost,
  }
}
