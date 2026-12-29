import { computed, inject, markRaw, reactive, watch, type InjectionKey } from 'vue'
import { api, chat, configure, json, login } from '../network/api'
import type {
  Data,
  Device,
  Details,
  Installation,
  ComponentID,
  WindowInfo,
  Character,
  Settings,
  Profile,
} from '../network/types'
import { Microphone } from '../audio/speech'
import { visuals, restoreVisuals, type Background } from '../compositor/scene'
import { Stage, emptyCaps, metrics } from './stage'
import { localSession, readScene, writeScene } from '../web/session'
import kit from '../../../tools/device_simulator/waveshare.json'

export type Panel =
  | 'characters'
  | 'dialogue'
  | 'voice'
  | 'workshop'
  | 'scene'
  | 'sensors'
  | 'screen'
  | 'inspect'
  | 'components'
  | 'perform'
  | 'appearance'
  | 'library'
  | 'more'
  | 'chat'
export const kindName = { portrait: '静态立绘', live2d: 'Live2D', procedural: '程序化测试', vrm: '3D · VRM' }
// Both URLs mount the same application. Only the server entry has a login session.
export const standalone = document.querySelector('meta[name="acrybit-host"]') !== null
export const desktop = !!window.stand

export function createDesk() {
  const ui = reactive({
    data: null as Data | null,
    details: null as Details | null,
    character: null as Character | null,
    window: {
      width: kit.display.width,
      height: kit.display.height,
      framed: false,
      composited: false,
      pin: false,
      studio: true,
      fullscreen: false,
      wayland: false,
    } as WindowInfo,
    drafts: {} as Record<string, Profile>,
    device: null as Device | null,
    installation: null as Installation | null,
    requested: null as ComponentID | null,
    tab: 'perform' as Panel,
    sceneSection: '',
    drawer: false,
    corners: false,
    comparing: false,
    movingFigure: false,
    caps: markRaw(emptyCaps()),
    input: '',
    notice: '',
    busy: false,
    available: false,
    recording: false,
    transcribing: false,
    loading: '',
    failed: '',
    drag: false,
    clean: false,
    extra: false,
    reply: '',
    voiceChanging: false,
  })
  const v = reactive(visuals()),
    stats = reactive(metrics())
  const cfg = computed(() => ui.data!.settings)
  const current = computed(() => ui.character!)
  const detail = computed(() => ui.details!)
  let pendingModel: { id: string; previous: string } | undefined
  let stage: Stage
  let abort: AbortController | undefined,
    noticeTime = 0,
    captionTime = 0,
    poll = 0,
    lastActive = performance.now()
  let saver = 0,
    alive = true,
    checkInstall = 0,
    revision = 0
  const local = standalone
    ? localSession(
        v,
        () => stage,
        item => {
          ui.character = item
          ui.caps = markRaw(stage.avatar?.capabilities ?? emptyCaps())
          ui.available = true
          ui.tab = 'perform'
        },
        () => (ui.tab = 'library'),
        notify,
      )
    : undefined
  watch(
    () => ui.tab,
    tab => {
      ui.corners = false
      if (stage) stage.solo = 'both'
      if (tab !== 'components') ui.requested = null
      if (tab === 'screen' && !local) void display()
    },
  )
  function notify(msg: string) {
    ui.notice = msg
    clearTimeout(noticeTime)
    noticeTime = window.setTimeout(() => (ui.notice = ''), 3600)
  }
  function report(e: unknown) {
    if ((e as Error)?.name !== 'AbortError') notify((e as Error)?.message || '操作没有完成')
  }
  async function guard(fn: () => unknown) {
    try {
      await fn()
    } catch (e) {
      report(e)
    }
  }
  async function display() {
    try {
      ui.device = await api<Device>('display')
    } catch {}
  }
  async function installStatus(init?: RequestInit) {
    const id = ++revision
    clearTimeout(checkInstall)
    let job: Installation
    try {
      job = await api<Installation>('components', init)
    } catch (error) {
      if (alive && id === revision)
        checkInstall = window.setTimeout(() => void installStatus().catch(() => {}), 3500)
      throw error
    }
    if (!alive || id !== revision) return
    const old = ui.installation
    if (job.status === 'done' && old?.status !== 'done') {
      const data = await api<Data>('state').catch(error => {
        if (alive && id === revision) checkInstall = window.setTimeout(() => void guard(installStatus), 3500)
        throw error
      })
      if (!alive || id !== revision) return
      Object.assign(ui.data!, {
        sdk: data.sdk,
        tracker: data.tracker,
        body_tracker: data.body_tracker,
        hand_tracker: data.hand_tracker,
        creator: data.creator,
        binder: data.binder,
        characters: data.characters,
        local_models: data.local_models,
      })
      Object.assign(ui.data!.speech, data.speech)
      ui.installation = job
      if (ui.character)
        ui.character = ui.data!.characters.find(c => c.id === ui.character!.id) ?? ui.character
      if (job.name === 'demo' && data.sdk && pendingModel) {
        const pending = pendingModel
        pendingModel = undefined
        const ch = ui.data!.characters.find(c => c.id === pending.id)
        if (
          ch &&
          ui.character?.id === pending.previous &&
          !ui.busy &&
          !ui.loading &&
          !ui.recording &&
          !stats.speaking
        ) {
          await choose(ch)
          notify('已载入 ' + ch.name)
          return
        }
      }
      if (old) notify('组件已就绪，可直接使用')
    } else {
      ui.installation = job
      if (['installing', 'cancelling'].includes(job.status))
        checkInstall = window.setTimeout(() => void guard(installStatus), 1300)
      else if (job.status === 'failed' && old?.status === 'installing')
        notify('组件安装未完成，可在工作室重试')
    }
  }
  async function prepareTracker(signal: AbortSignal) {
    const current = ui.installation
    if (current?.name !== 'tracker' || current.status !== 'installing')
      await installStatus(json({ component: 'tracker' }))
    signal.throwIfAborted()
    if (ui.installation?.status === 'installing') {
      await new Promise<void>((resolve, reject) => {
        const unwatch = watch(
          () => ui.installation,
          job => {
            if (job?.status === 'installing' && job.name === 'tracker') return
            unwatch()
            signal.removeEventListener('abort', cancel)
            resolve()
          },
        )
        function cancel() {
          unwatch()
          reject(signal.reason)
        }
        signal.addEventListener('abort', cancel, { once: true })
      })
    }
    if (!ui.data?.tracker || !ui.data.body_tracker || !ui.data.hand_tracker)
      throw Error('动捕模型未就绪，请检查网络并重试')
  }
  async function components(target: ComponentID) {
    ui.requested = target
    return studio(true, 'components')
  }
  async function studio(on = !ui.window.studio, tab?: Panel) {
    if (!stage) return
    ui.extra = false
    ui.drawer = false
    ui.clean = false
    if (tab) ui.tab = tab
    if (!on) {
      ui.corners = false
      stage.solo = 'both'
    }
    if (window.stand) ui.window = await window.stand.studio(on)
    else ui.window.studio = true
    stage.setDevicePreview(ui.window.studio)
  }
  function say(line: string, ms = 4100) {
    clearTimeout(captionTime)
    stage.caption = line
    if (ms > 0)
      captionTime = window.setTimeout(() => {
        if (stats.speaking || ui.busy) say(line, 1500)
        else stage.caption = ''
      }, ms)
  }
  const mic = new Microphone(
    (value, error) => {
      ui.recording = false
      ui.transcribing = false
      if (error) notify(error)
      else if (value) {
        const draft = ui.input
        const next = draft + (draft && !/\s$/.test(draft) ? ' ' : '') + value
        if (next.length <= 3000) ui.input = next
        else notify('输入框已满，原来的文字已保留')
      }
      stage.controller?.status('idle')
    },
    () => {
      ui.recording = false
      ui.transcribing = true
    },
  )
  function stop() {
    lastActive = performance.now()
    abort?.abort()
    abort = undefined
    ui.busy = ui.recording = ui.transcribing = false
    mic.cancel()
    stage?.interrupt()
    if (stage) say('')
  }
  function pause() {
    stop()
    v.simulation = false
    stage.director.idle()
    stage.scene.pause()
    notify('摄像头、麦克风和追踪已关闭')
  }
  async function record() {
    if (ui.recording) {
      // Releasing a held key before permission arrives must not start a later recording.
      if (!mic.finish()) stop()
      return
    }
    if (ui.transcribing) {
      stop()
      return
    }
    if (!ui.data?.speech[cfg.value.speech.asr === 'tiny' ? 'asr' : cfg.value.speech.asr]) {
      const available = ui.data?.speech
      if (available && (available.small || available.sensevoice || available.asr)) {
        await studio(true, 'voice')
        notify('请先选择已安装的本地识别包')
      } else {
        await components('speech')
        notify('安装中日文语音即可在本机转写')
      }
      return
    }
    stop()
    ui.recording = true
    try {
      await mic.record()
      if (ui.recording) stage.controller?.status('listening')
    } catch {
      stop()
      notify('麦克风不可用，请检查设备或权限')
    }
  }
  async function apply(next: Settings, keys: { llm_key?: string; speech_key?: string } = {}) {
    ui.data!.settings = await configure(next, keys)
  }
  let narration = 0
  async function voiceToggle() {
    if (ui.voiceChanging) return
    const s = cfg.value.speech
    if (!s.enabled && s.provider === 'local' && !ui.data?.speech[s.language === 'ja' ? 'ja' : 'zh']) {
      await components('speech')
      notify('安装中日文语音即可朗读，也可以在语音页选择已有服务')
      return
    }
    ui.voiceChanging = true
    try {
      if (s.enabled) {
        // Later deltas in this turn must not requeue synthesis after a mute.
        narration++
        stage.speaker.stop()
      } else await stage.speaker.unlock()
      await apply({ ...cfg.value, speech: { ...s, enabled: !s.enabled } })
      notify(s.enabled ? '已静音' : '已开启语音')
    } finally {
      ui.voiceChanging = false
    }
  }
  let nextDrop: File[] | undefined
  let importing = false
  function loadFinished() {
    ui.loading = ''
    if (nextDrop && !importing && alive) {
      const files = nextDrop
      nextDrop = undefined
      queueMicrotask(() => void guard(() => upload(files)))
    }
  }
  async function choose(ch: Character, persist = true) {
    if (ui.loading) return
    if (ch.kind === 'live2d' && !ui.data?.sdk) {
      if (!ui.character) throw new Error('请先安装官方 Cubism Web SDK')
      pendingModel = { id: ch.id, previous: ui.character.id }
      await components('demo')
      notify('安装 Live2D 组件后将自动载入 ' + ch.name)
      return
    }
    pendingModel = undefined
    ui.loading = ch.name
    stop()
    try {
      const info = await api<Details>('characters/' + ch.id)
      const cap = await stage.load(ch, info.profile)
      if (!cap) return
      ui.caps = markRaw(cap)
      ui.character = ch
      ui.details = info
      ui.reply = ui.input = ''
      ui.available = true
      ui.extra = ui.drawer = false
      if (persist && cfg.value.selected !== ch.id) await apply({ ...cfg.value, selected: ch.id })
    } finally {
      loadFinished()
    }
  }
  async function saveProfile(profile: Profile) {
    const c = current.value
    const next = await api<Profile>('characters/' + c.id, json(profile, 'PUT'))
    if (ui.character?.id !== c.id) return
    const refresh = JSON.stringify(next.parameter_map) !== JSON.stringify(detail.value.profile.parameter_map)
    c.name = next.name
    detail.value.profile = next
    delete ui.drafts[c.id]
    if (stage.controller) stage.controller.behavior = next.behavior
    if (refresh) await choose(c)
    notify('已保存 ' + next.name + ' 的人设与记忆')
  }
  async function upload(files: FileList | File[]) {
    if (!files.length) return
    if (ui.loading || importing) {
      nextDrop = Array.from(files)
      return
    }
    if (stage.director.queueFiles(Array.from(files))) return studio(true, 'perform')
    if (local) {
      if (files.length !== 1) throw Error('每次选择一个角色，或同批导入多个动作')
      return local.open(files[0])
    }
    importing = true
    try {
      await importNow(files)
    } finally {
      importing = false
      loadFinished()
    }
  }
  async function importNow(files: FileList | File[]) {
    const form = new FormData()
    let size = 0
    for (const file of Array.from(files)) {
      if (file.webkitRelativePath && !/\.(png|jpg|jpeg|webp|json|moc3|md|vrm)$/i.test(file.name)) continue
      size += file.size
      form.append('files', file, file.webkitRelativePath || file.name)
    }
    if (size > 256 * 1024 ** 2) throw new Error('请选择小于 256 MiB 的素材')
    ui.loading = '导入中'
    let ch: Character
    try {
      ch = await api<Character>('import', { method: 'POST', body: form })
      if (!ui.data!.characters.some(c => c.id === ch.id)) ui.data!.characters.push(ch)
    } finally {
      ui.loading = ''
    }
    if (ch.id !== ui.character?.id) await choose(ui.data!.characters.find(c => c.id === ch.id)!)
    if (ch.kind === 'live2d' && !ui.data!.sdk) return
    notify((ch.reused ? '已找到原立绘和已有进度 · ' : '已导入 ') + ch.name)
  }
  async function send(text = ui.input) {
    text = text.trim()
    if (!text || !ui.available || ui.loading) return
    const ch = current.value,
      c = cfg.value
    const body = { ...stage.summary(), text }
    stop()
    const task = (abort = new AbortController())
    const start = performance.now()
    const voice = c.speech
    const turn = narration
    const audible = () => voice.enabled && !ui.voiceChanging && turn === narration && cfg.value.speech.enabled
    if (audible()) void stage.speaker.unlock().catch(report)
    stage.lastTouch = ''
    ui.busy = true
    ui.input = ''
    ui.extra = false
    ui.reply = ''
    stage.controller?.status('thinking')
    try {
      for await (const ev of chat(ch.id, body, task.signal)) {
        if (task.signal.aborted) return
        switch (ev.type) {
          case 'delta': {
            if (!ui.reply) {
              stats.firstToken = Math.round(performance.now() - start)
              stage.controller?.status('idle')
            }
            ui.reply += ev.text
            say(ui.reply, 0)
            if (audible()) stage.speaker.feed(ev.text, ch.id, voice)
            break
          }
          case 'behavior': {
            stage.speaker.style(ev.value.speech_style.speed, ev.value.speech_style.energy)
            if (c.llm.autonomous) stage.react(ev.value, audible())
            break
          }
          case 'warning':
            notify(ev.message)
            break
          case 'done': {
            if (audible()) stage.speaker.feed('', ch.id, voice, true)
            const created = Date.now() / 1000
            detail.value.history.push(
              { role: 'user', content: text, created },
              { role: 'assistant', content: ui.reply, created },
            )
            detail.value.history = detail.value.history.slice(-50)
            break
          }
        }
      }
    } catch (e) {
      report(e)
    } finally {
      if (!task.signal.aborted) {
        stage.controller?.status('idle')
        ui.busy = false
        say(ui.reply, Math.max(4800, Math.min(90000, ui.reply.length * 164 + 1700)))
        lastActive = performance.now()
      }
    }
  }
  async function background(mode: Background, file?: File) {
    if (mode === 'clear' && desktop && !ui.window.composited) {
      notify(ui.window.framed ? '请先在设备页关闭系统边框' : '系统未开启窗口合成，保留原背景')
      return
    }
    await stage.scene.background(mode, file)
    if (!local && (stats.asleep || !stats.panelVisible || stats.panelMode)) stage.resetPanelPreview()
  }
  async function fullscreen() {
    if (window.stand) ui.window = await window.stand.fullscreen()
    else if (!document.fullscreenElement) await document.documentElement.requestFullscreen()
    else await document.exitFullscreen()
  }
  async function pin() {
    if (window.stand) ui.window = await window.stand.pin(!ui.window.pin)
  }
  async function saveVisuals() {
    clearTimeout(saver)
    saver = 0
    if (local) {
      if (!writeScene(v)) throw Error('本机存储不可用，当前设置仅在本次会话中有效')
      return
    }
    await api('visuals', json(v, 'PUT'))
  }
  async function start(canvas: HTMLCanvasElement) {
    try {
      if (local) {
        Object.assign(v, restoreVisuals(readScene()))
      } else {
        await login()
        const [data, win] = await Promise.all([api<Data>('state'), window.stand?.info()])
        if (!alive) return
        if (win) ui.window = win
        ui.data = data
        void guard(installStatus)
        Object.assign(v, restoreVisuals(data.visuals))
        if (v.mode === 'clear' && win && !win.composited) v.mode = 'sky'
      }
      stage = new Stage(
        canvas,
        v,
        stats,
        notify,
        stop,
        () => {
          if (!local) void display()
        },
        standalone,
      )
      stage.setDevicePreview(ui.window.studio)
      watch(
        () => ui.clean,
        clean => {
          stage.clean = clean
        },
        { immediate: true },
      )
      await stage.scene.background(v.mode)
      watch(
        v,
        () => {
          clearTimeout(saver)
          saver = window.setTimeout(() => void guard(saveVisuals), 400)
        },
        { deep: true },
      )
      if (!alive) return
      if (local) {
        await local.init()
        return
      }
      const data = ui.data!
      const first = data.characters.find(c => c.id === data.settings.selected)
      try {
        if (!first) throw new Error('未找到上次使用的角色')
        await choose(first, false)
      } catch (e) {
        console.error(e)
        notify('角色加载失败，已切换测试角色。' + (e as Error).message)
        await choose(
          data.characters.find(c => c.kind === 'procedural')!,
          false,
        )
      }
      if (data.errors.length) notify('这些角色包需要修复 · ' + data.errors.join('、'))
      await display()
      poll = window.setInterval(() => {
        if (ui.window.studio && ui.tab === 'screen') void display()
        const mins = detail.value?.profile.behavior.proactive_minutes
        if (
          mins &&
          performance.now() - lastActive >= mins * 60000 &&
          stage.controller?.state === 'idle' &&
          !ui.busy &&
          !ui.recording
        ) {
          lastActive = performance.now()
          stage.controller.cue('smile')
          say(current.value.greeting)
        }
      }, 3000)
    } catch (e) {
      console.error(e)
      ui.failed = (e as Error).message
    }
  }
  function close() {
    if (!alive) return
    alive = false
    local?.dispose()
    if (saver && local) writeScene(v)
    if (saver && !local) void fetch('/api/visuals', { ...json(v, 'PUT'), keepalive: true }).catch(() => {})
    stop()
    stage?.close()
    clearTimeout(checkInstall)
    clearInterval(poll)
    clearTimeout(captionTime)
    clearTimeout(saver)
    clearTimeout(noticeTime)
  }
  return {
    local,
    ui,
    v,
    stats,
    cfg,
    current,
    detail,
    get stage() {
      return stage
    },
    notify,
    guard,
    report,
    display,
    installStatus,
    prepareTracker,
    components,
    studio,
    stop,
    pause,
    record,
    apply,
    voiceToggle,
    choose,
    saveProfile,
    upload,
    send,
    saveVisuals,
    background,
    fullscreen,
    pin,
    start,
    close,
    say,
  }
}

export const deskKey: InjectionKey<ReturnType<typeof createDesk>> = Symbol('Acrybit')
export const desk = () => inject(deskKey)!
