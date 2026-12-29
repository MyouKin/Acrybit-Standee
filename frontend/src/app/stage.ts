import type { Character, Profile, Capabilities, Gesture, Reaction, Framing } from '../network/types'
import { PortraitPass } from '../compositor/portrait'
import { lookForCode, looks } from '../compositor/looks'
import type { PanelEvent } from '../network/types'
import { place, avatarPoint, panFigure, galleryTuning, plateRect } from '../compositor/framing'
import { centered, cropFor, type Crop } from '../calibration/placement'
import { p4Grid } from '../calibration/p4'
import kit from '../../../tools/device_simulator/waveshare.json'
import { renderer, type Avatar } from '../avatar/avatar'
import { PerformanceDirector } from './director'
import { Controller } from '../motion/controller'
import { clamp, neutral, poseValues, readPose } from '../motion/pose'
import { Scene, type Visuals } from '../compositor/scene'
import { acrylic } from '../compositor/sky'
import { Captions } from '../compositor/subtitle'
import { Speaker } from '../audio/speech'
import { RemoteDisplay } from '../display/sink'
import { DirectDisplay } from '../display/direct'
import { android, exportAndroid } from '../network/android'
import { saveBlob } from '../network/api'

export const emptyCaps = (): Capabilities => ({
  parameters: [],
  parts: [],
  motions: [],
  expressions: [],
  hitAreas: [],
  physics: false,
  pose: false,
})
export const metrics = () => ({
  view: 'full' as Framing,
  upperOnly: false,
  hostOnly: false,
  vrm: false,
  canPeace: false,
  peaceActive: false,
  fps: 0,
  p4: false,
  p4Character: '',
  p4Characters: [] as string[],
  p4Pose: false,
  p4LookMotion: false,
  p4Adjust: false,
  p4Preview: false,
  p4Mirror: false,
  rearAvailable: false,
  rearOnly: false,
  mirrorStatus: 'off' as 'off' | 'waiting' | 'live' | 'stale',
  p4Saving: false,
  panelMode: 0 as 0 | 1 | 2,
  panelVisible: true,
  panelControls: true,
  autoSleep: true,
  asleep: false,
  width: 0,
  height: 0,
  frames: 0,
  motionSent: 0,
  backup: 0,
  tracker: false,
  present: null as boolean | null,
  trackingCount: 0,
  x: 0,
  y: 0,
  z: 0,
  expression: '',
  state: 'idle',
  mood: 'neutral',
  action: '',
  audio: 0,
  speaking: false,
  active: false,
  head: 0,
  mouth: 0,
  touches: 0,
  render: 0,
  firstToken: 0,
})

export class Stage {
  private preview = false
  private minimized = false
  private detachVisibility = window.stand?.onMinimized?.(value => (this.minimized = value))
  private characterId = ''
  private unlockedView: Framing = 'full'
  private hitMask = document.createElement('canvas')
  // Only taps read a pixel. Leave this canvas GPU-eligible when copying each frame.
  private hitContext = this.hitMask.getContext('2d')!
  private capturePending = false
  private plateClip?: ReturnType<typeof plateRect>
  private lastPanelInput = performance.now()
  setDevicePreview(on: boolean) {
    this.preview = on
    this.resize()
  }
  onFigure(x: number, y: number) {
    if (!this.avatar || this.solo === 'background' || x < 0 || y < 0 || x >= 1 || y >= 1) return false
    const r = this.plateClip
    if (r && (x * 320 < r.x || y * 480 < r.y || x * 320 >= r.x + r.w || y * 480 >= r.y + r.h)) return false
    const mask = this.hitMask
    return (
      this.hitContext.getImageData(Math.floor(x * mask.width), Math.floor(y * mask.height), 1, 1).data[3] >=
      128
    )
  }
  resetPanelPreview() {
    this.stats.panelMode = 0
    this.stats.panelVisible = true
    this.panelAction('wake')
  }
  private receivePanel = (event: PanelEvent) => {
    const s = this.stats
    s.panelMode = (event.flags & 3) as 0 | 1 | 2
    s.panelVisible = !!(event.flags & 4)
    s.panelControls = !!(event.flags & 8)
    s.autoSleep = !!(event.flags & 16)
    s.asleep = event.asleep
    // While streaming, panel status describes its last resident portrait. In particular,
    // a wake or sleep event must not replace a host-rendered avatar's filter or framing.
    if (this.remote.localPlayback && (!this.characterId || this.characterId === this.remote.localCharacter)) {
      if (s.canPeace && this.remote.canPeace) s.peaceActive = this.remote.peaceActive
      if (!s.upperOnly) s.view = event.upper ? 'upper' : 'full'
      const look = lookForCode(event.look)
      if (look) {
        this.v.look.id = look.id
        this.v.look.strength = event.strength
      }
    }
    // Studio owns the animation preference. A delayed panel echo must not undo a toggle.
    s.p4LookMotion = this.remote.supportsLookMotion
    s.p4Adjust = this.remote.canAdjust
    s.p4Mirror = !!event.preview
    s.rearAvailable = !!event.rear_preview
    s.p4Characters = event.characters ?? []
    this.lastPanelInput = performance.now()
    this.updateDemand()
  }
  panelAction(action: 'background' | 'visible' | 'view' | 'filter' | 'sleep' | 'controls' | 'wake') {
    const s = this.stats
    if (action === 'view' && s.upperOnly) return
    this.lastPanelInput = performance.now()
    s.asleep = false
    if (action === 'background') {
      s.panelMode = ((s.panelMode + 1) % 3) as 0 | 1 | 2
      s.panelVisible = true
    } else if (action === 'visible') s.panelVisible = !s.panelVisible
    else if (action === 'view') this.setView(s.view === 'full' ? 'upper' : 'full')
    else if (action === 'filter') {
      this.v.look.id = looks[(looks.findIndex(l => l.id === this.v.look.id) + 1) % looks.length].id
      if (!this.v.look.strength) this.v.look.strength = 85
    } else if (action === 'sleep') s.autoSleep = !s.autoSleep
    else if (action === 'controls') s.panelControls = !s.panelControls
    // View and filter travel in SET. A separate UI echo would race the new values.
    if (action !== 'view' && action !== 'filter')
      this.remote.panelControl(
        32 | s.panelMode | (+s.panelVisible << 2) | (+s.panelControls << 3) | (+s.autoSleep << 4),
      )
    this.syncLocal()
  }
  compareOriginal = false
  private portrait = new PortraitPass(message => this.warn(message))
  previewLooks(targets: HTMLCanvasElement[]) {
    return this.portrait.subscribe(targets)
  }
  director: PerformanceDirector
  scene: Scene
  speaker: Speaker
  remote = new RemoteDisplay()
  readonly direct?: DirectDisplay
  avatar?: Avatar
  controller?: Controller
  caption = ''
  private captions = new Captions()
  private panelCaptions = new Captions()
  private panel = document.createElement('canvas')
  private panelContext = this.panel.getContext('2d', { willReadFrequently: true })!
  private background = document.createElement('canvas')
  private panelHit?: ReturnType<typeof place>['bounds']
  private panelTap?: { x: number; y: number; t: number }
  clean = false
  private pendingReaction?: { value: Reaction; until: number }
  debug = false
  solo: 'both' | 'character' | 'background' = 'both'
  private generation = 0
  private raf = 0
  private remoteTimer = 0
  private controlTimer = 0
  private lastRaf = 0
  private draws = 0
  private last = 0
  private statAt = 0
  private count = 0
  private cost = 0
  private pointer = { x: 0, y: 0, time: 0 }
  private hitView = { x: 0, y: 0, w: 1, h: 1 }
  private tap?: { x: number; y: number; t: number }
  private g: CanvasRenderingContext2D
  private size: ResizeObserver
  private lastPresence: boolean | null = null
  private stopped = false
  lastTouch = ''
  constructor(
    public canvas: HTMLCanvasElement,
    public v: Visuals,
    public stats: ReturnType<typeof metrics>,
    private warn: (msg: string) => void,
    private interact: () => void,
    demand: () => void,
    private standalone = false,
  ) {
    if (standalone) this.direct = new DirectDisplay(warn)
    this.g = canvas.getContext('2d', { alpha: true, desynchronized: false })!
    this.panel.width = kit.display.width
    this.panel.height = kit.display.height
    this.background.width = this.panel.width
    this.background.height = this.panel.height
    this.scene = new Scene(v, warn, () => {
      this.stats.tracker = this.scene.tracking
    })
    this.director = new PerformanceDirector(
      this.scene,
      warn,
      () => this.updateDemand(),
      canvas,
      now => {
        if (this.stopped || now <= this.last) return
        this.draws++
        this.lastRaf = performance.now()
        this.render(now)
      },
    )
    this.speaker = new Speaker(warn)
    this.size = new ResizeObserver(() => this.resize())
    this.size.observe(canvas)
    this.resize()
    if (!standalone)
      this.remote.connect(
        (x, y, usb) => this.touch(x, y, usb || this.nativePanel),
        view => {
          this.stats.p4 = this.remote.usb
          this.stats.p4Character = this.remote.localCharacter
          this.stats.p4Characters = this.remote.panel?.characters ?? []
          this.stats.p4Pose = !!this.remote.panel
          this.stats.p4LookMotion = this.remote.supportsLookMotion
          this.stats.p4Adjust = this.remote.canAdjust
          this.stats.p4Mirror = !!this.remote.panel?.preview
          this.stats.rearAvailable = !!this.remote.panel?.rear_preview
          if (!this.stats.p4Adjust) this.setBoardPreview(false)
          if (!this.remote.panel) this.stats.asleep = false
          if (view && !this.stats.upperOnly) this.stats.view = view
          if (!this.nativePanel && !this.remote.usb) this.panelHit = undefined
          this.updateDemand()
          demand()
        },
        interact,
        this.receivePanel,
      )
    this.raf = requestAnimationFrame(this.loop)
  }
  resize() {
    const c = this.canvas
    const ratio = Math.min(window.devicePixelRatio || 1, 2, 2048 / Math.max(c.clientHeight, c.clientWidth))
    const w = this.preview ? this.panel.width : Math.max(1, Math.round(c.clientWidth * ratio)),
      h = this.preview ? this.panel.height : Math.max(1, Math.round(c.clientHeight * ratio))
    if (w !== c.width) c.width = w
    if (h !== c.height) c.height = h
    this.stats.width = w
    this.stats.height = h
  }
  async load(character: Character, profile: Profile, prepared?: Avatar) {
    const id = ++this.generation
    const next = prepared ?? (await renderer(character.kind))
    try {
      if (!prepared) await next.load(character, profile)
    } catch (e) {
      try {
        next.dispose()
      } catch {}
      throw e
    }
    if (id !== this.generation || this.stopped) {
      next.dispose()
      return
    }
    const ctrl = new Controller(next.capabilities.parameters, profile.behavior)
    if (this.controller) ctrl.layers = { ...this.controller.layers }
    const previous = this.avatar
    this.avatar = next
    this.stats.vrm = character.kind === 'vrm'
    this.setBoardPreview(false)
    const wasLocked = this.stats.upperOnly
    if (!wasLocked && previous) this.unlockedView = this.stats.view
    this.stats.upperOnly = character.upper_only === true
    this.stats.canPeace = this.stats.upperOnly && character.id === 'myoukin' && !!next.peacePortrait
    const heldPeace = character.id === this.characterId && this.stats.peaceActive
    if (this.stats.upperOnly) this.stats.view = 'upper'
    else if (
      wasLocked ||
      (!previous && this.remote.localCharacter && this.remote.localCharacter !== character.id)
    )
      this.stats.view = this.unlockedView
    this.characterId = character.id
    this.controller = ctrl
    this.remote.setView(this.stats.view, this.stats.upperOnly, this.characterId)
    // character() can synchronously start the P4 control timer. Publish the new ID first.
    this.director.character(character.kind)
    this.stats.peaceActive =
      this.stats.canPeace &&
      (this.remote.localPlayback && this.remote.canPeace ? this.remote.peaceActive : heldPeace)
    this.remote.capabilities(next.capabilities.expressions)
    this.updateDemand()
    this.syncLocal()
    previous?.dispose()
    return next.capabilities
  }
  catalog() {
    const { parameters, motions, expressions } = this.avatar?.capabilities || emptyCaps()
    return { parameters, motions, expressions }
  }
  summary() {
    const t = this.scene.tracker,
      c = this.controller
    return {
      catalog: this.catalog(),
      state: c?.state,
      mood: c?.emotion,
      pose: poseValues(c?.pose || neutral()),
      present: this.v.simulation ? true : t.present,
      position: t.present || this.v.simulation ? [t.gaze.x, t.gaze.y] : null,
      event: this.lastTouch || 'message',
      scene: '背景类型 ' + this.v.mode + (t.present ? '，观察者正在屏幕前' : ''),
    }
  }
  point(x: number, y: number) {
    this.pointer = { x: clamp(x * 2 - 1), y: clamp(1 - y * 2), time: performance.now() }
  }
  private get nativePanel() {
    const d = this.remote.config
    return this.remote.showingFrames && d?.width === this.panel.width && d.height === this.panel.height
  }
  setView(view: Framing) {
    if (this.stats.upperOnly || view === this.stats.view) return
    this.setBoardPreview(false)
    this.stats.view = view
    this.remote.setView(view, false, this.characterId)
    this.syncLocal()
  }
  setLocalPlayback(on: boolean) {
    if (on === this.v.p4Local) return
    this.setBoardPreview(false)
    this.v.p4Local = on
    this.updateDemand()
    if (
      on &&
      this.stats.canPeace &&
      this.remote.canPeace &&
      this.stats.peaceActive !== this.remote.peaceActive
    )
      this.syncPeace()
  }
  touch(x: number, y: number, panel = false) {
    this.lastPanelInput = performance.now()
    if (!this.controller || !this.avatar) return
    this.interact()
    const target = panel ? this.panelHit : undefined
    const p = target
      ? avatarPoint(target, x * this.panel.width, y * this.panel.height)
      : avatarPoint(this.hitView, x, y)
    const area = this.avatar.hit(p.x, p.y)
    this.lastTouch = 'touch ' + area
    this.stats.touches++
    const tap = { x, y, t: performance.now() }
    if (target) this.panelTap = tap
    else this.tap = tap
    this.point(x, y)
    this.cue(/head|头|顔/i.test(area) ? 'wink' : 'head_tilt')
  }
  private raisedAt?: number
  peace() {
    const s = this.stats
    if (!s.canPeace || !this.controller) return
    this.lastPanelInput = performance.now()
    s.asleep = false
    s.peaceActive = !s.peaceActive
    this.syncPeace()
  }
  private syncPeace() {
    const s = this.stats
    if (
      s.canPeace &&
      this.remote.canPeace &&
      this.remote.localPlayback &&
      this.characterId === this.remote.localCharacter
    )
      this.remote.panelControl(
        (+s.peaceActive << 7) |
          64 |
          32 |
          s.panelMode |
          (+s.panelVisible << 2) |
          (+s.panelControls << 3) |
          (+s.autoSleep << 4),
      )
  }
  cue(type: Gesture) {
    this.avatar?.stop?.()
    const duration = type === 'blink' ? 300 : type === 'wink' ? 870 : 1350
    this.controller?.cue(type, 1, duration, 3)
  }
  react(value: Reaction, voice: boolean) {
    if (voice && !this.speaker.cue) this.pendingReaction = { value, until: performance.now() + 3000 }
    else this.controller?.react(value)
  }
  interrupt() {
    this.pendingReaction = undefined
    this.captions.clear()
    this.panelCaptions.clear()
    this.speaker.stop()
    this.controller?.interrupt()
    this.avatar?.stop?.()
  }
  private boardTimer = 0
  setBoardPreview(enabled: boolean, applyDraft = false) {
    clearInterval(this.boardTimer)
    this.stats.p4Preview = enabled
    if (!enabled) return
    if (this.stats.asleep) this.panelAction('wake')
    const id = this.characterId,
      view = this.stats.view
    let sent: string | undefined
    const tick = () => {
      if (
        this.stopped ||
        !this.remote.canAdjust ||
        this.remote.localCharacter !== id ||
        !this.remote.localPlayback ||
        this.stats.view !== view ||
        id !== this.characterId ||
        !this.remote.panel?.characters?.includes(id)
      ) {
        this.setBoardPreview(false)
        return
      }
      const { board, cal } = this.v
      const { x, y, zoom } = cropFor(board, id, view) ?? centered()
      const grid = p4Grid(cal)
      const target = board.auto ? 80 : board.exposure
      const key = [x, y, zoom, +board.auto, target, grid].join(',')
      // Viewing a calibrated device must never replace its settings with a host draft.
      if (sent === undefined && !applyDraft) sent = key
      if (sent === key || this.stats.p4Saving || !this.remote.writableControl) return
      if (this.stats.asleep) this.panelAction('wake')
      sent = key
      void this.remote.adjust(id, view, x, y, zoom, board.auto, target, grid, false).catch(error => {
        this.setBoardPreview(false)
        this.warn(error.message)
      })
    }
    this.boardTimer = window.setInterval(tick, 160)
    tick()
  }
  async writeCrops(crops: Crop[]) {
    if (this.stats.p4Saving || !crops.length) throw Error('请选择一个可写入的画幅')
    if (this.stats.asleep) this.panelAction('wake')
    this.stats.p4Saving = true
    const { board, cal } = this.v
    const { auto, exposure } = board
    // Persist the configured viewpoint, never a transient face-tracker sample.
    const grid = p4Grid(cal)
    let done = 0
    try {
      for (const { character, view, x, y, zoom } of crops.map(c => ({ ...c }))) {
        await this.remote.adjust(character, view, x, y, zoom, auto, auto ? 80 : exposure, grid, true)
        done++
      }
    } catch (error) {
      throw Error(`设备已确认 ${done}/${crops.length} 个画幅。${(error as Error).message}`)
    } finally {
      this.stats.p4Saving = false
    }
  }
  private syncLocal = () => {
    if (!this.characterId || this.stats.hostOnly) return
    const { cal, look } = this.v
    this.remote.localControl(
      this.stats.view,
      // A temporary desktop comparison must not invalidate the board's pose cache.
      look.id,
      look.strength,
      this.speaker.speaking,
      cal,
      cal.level === 3 ? this.scene.tracker.viewer : undefined,
      look.motion,
      this.characterId,
    )
  }
  private updateDemand() {
    this.stats.hostOnly = this.director.hostOnly || this.remote.missingCharacter
    if (this.standalone) return
    if (this.stats.hostOnly && this.stats.p4Preview) this.setBoardPreview(false)
    this.remote.setLocalPlayback(this.v.p4Local && !this.stats.hostOnly)
    // Coalesce sliders, tracking and speech transitions. A static state sends nothing.
    if (this.remote.localPlayback) {
      if (!this.controlTimer) {
        this.syncLocal()
        this.controlTimer = window.setInterval(this.syncLocal, 100)
      }
    } else {
      clearInterval(this.controlTimer)
      this.controlTimer = 0
    }
    const active = this.remote.active || this.remote.driving(this.characterId)
    if (active === !!this.remoteTimer) return
    void window.stand?.streaming(active).catch(() => {})
    clearInterval(this.remoteTimer)
    // A minimized or GPU-congested compositor may stop rAF while timers still run.
    // Service only paired displays, and never enqueue another pending encode.
    this.remoteTimer = active
      ? window.setInterval(() => {
          const now = performance.now()
          if (this.stopped || now - this.lastRaf < 85) return
          if (!this.remote.writable && !this.remote.driving(this.characterId)) return
          this.stats.backup++
          this.render(now)
        }, 1000 / 30)
      : 0
  }
  private loop = (now: number) => {
    if (this.stopped) return
    this.raf = requestAnimationFrame(this.loop)
    if (this.director.state.source === 'xr') return
    this.lastRaf = performance.now()
    if (this.minimized && !this.remote.active && now - this.last < 32) return
    this.draws++
    if (now > this.last) this.render(now)
  }
  private render(now: number) {
    const dt = clamp((now - this.last) / 1000 || 1 / 60, 0.001, 0.08)
    this.last = now
    const t = performance.now()
    try {
      this.paint(now, dt)
    } catch (e) {
      this.capturePending = false
      if (!this.avatar) return
      console.error(e)
      try {
        this.avatar.dispose()
      } catch {}
      this.avatar = undefined
      this.controller = undefined
      this.warn('角色渲染中断，请重新选择角色')
    }
    if (this.capturePending) {
      this.capturePending = false
      this.saveSnapshot()
    }
    this.count++
    this.cost += performance.now() - t
    if (now - this.statAt > 500) {
      const s = this.stats,
        c = this.controller,
        o = this.scene.tracker
      s.fps = Math.round((this.draws * 10000) / (now - this.statAt)) / 10
      this.draws = 0
      s.render = +(this.cost / this.count).toFixed(2)
      this.statAt = now
      this.count = 0
      this.cost = 0
      s.frames = this.remote.sent
      s.motionSent = this.remote.motionSent
      s.present = o.present
      s.trackingCount = o.present ? o.target?.landmarks || 0 : 0
      s.x = Math.round(o.viewer?.x || 0)
      s.y = Math.round(o.viewer?.y || 0)
      s.z = Math.round(o.viewer?.distance || 0)
      s.expression = o.present
        ? Object.entries(o.target?.expressions || {})
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(([k, v]) => k + ' ' + Math.round(v * 100) + '%')
            .join(' · ')
        : ''
      s.mood = c?.emotion || ''
      s.state = c?.state || ''
      s.action = c?.dynamic?.motion.name || c?.actions[0]?.gesture || ''
      s.head = c?.pose.head.yaw || 0
      s.mouth = c?.pose.mouth.open || 0
      s.active = !!c?.dynamic || !!c?.actions.length
    }
  }
  private paint(now: number, dt: number) {
    const { width: w, height: h } = this.canvas
    const g = this.g,
      v = this.v,
      c = this.controller,
      a = this.avatar
    const show = this.solo !== 'background'
    const directActive = this.direct?.state.status === 'ready'
    const hidden =
      !this.capturePending &&
      this.director.state.source !== 'xr' &&
      !this.remote.active &&
      !directActive &&
      (this.minimized || (this.preview && this.stats.asleep))
    const motionOnly =
      (hidden || !show) && (this.remote.driving(this.characterId) || this.director.capturing)
    // Camera motion must stay live for transparent captures, recording and resident
    // P4 playback even when this frame needs no background or visible host canvas.
    if (!hidden || motionOnly) {
      const viewer = this.scene.track(now, dt)
      if (!hidden) {
        if (this.solo === 'character') g.clearRect(0, 0, w, h)
        else this.scene.paint(g, w, h, now, viewer)
      }
    }
    if (!hidden && this.preview && this.solo === 'both') {
      const s = this.stats
      if (!this.standalone && !s.p4Pose && s.autoSleep && now - this.lastPanelInput > 300000) s.asleep = true
      if (!s.panelVisible || s.panelMode) {
        const grad = g.createLinearGradient(0, 0, 0, h)
        grad.addColorStop(0, s.panelMode === 2 ? '#181c39' : '#b4ceff')
        grad.addColorStop(1, s.panelMode === 2 ? '#624c83' : '#fff2f6')
        g.fillStyle = s.panelVisible ? grad : '#000'
        g.fillRect(0, 0, w, h)
      }
    }
    const native = this.nativePanel
    const network = native && this.remote.needsFrame(now)
    const usb = this.remote.needsUsb(now)
    const direct = this.direct?.needsFrame(now)
    const output = network || usb || direct
    const pw = this.panel.width,
      ph = this.panel.height
    const ratio = w / Math.max(1, this.canvas.clientWidth)
    const small = this.canvas.clientWidth <= 360 || this.canvas.clientHeight <= 510
    const controls =
      this.clean || this.preview
        ? undefined
        : {
            top: (small ? 37 : 56) * ratio,
            bottom: (small ? 65 : 101) * ratio,
          }
    const crop = cropFor(v.board, this.characterId, this.stats.view)
    const resident =
      this.preview &&
      this.remote.canAdjust &&
      this.remote.localPlayback &&
      this.stats.p4Characters.includes(this.characterId)
    const tuning = resident ? galleryTuning(this.characterId, this.stats.view, this.stats.upperOnly) : v
    this.plateClip = resident && crop ? plateRect(crop) : undefined
    // A 3D camera already frames the bust. Use the whole render target exactly once.
    const view = this.stats.vrm ? 'full' : this.stats.view
    const bust = this.stats.upperOnly || (this.stats.vrm && this.stats.view === 'upper')
    const screen = place(w, h, view, tuning, controls, a?.padding, bust)
    const desktop = this.preview ? panFigure(screen, crop) : screen
    const panel = panFigure(place(pw, ph, view, v, undefined, a?.padding, bust), crop)
    const pg = this.panelContext
    if (output) {
      // Copy only the background, before painting the figure, base, tap and captions.
      pg.clearRect(0, 0, pw, ph)
      if (network) {
        const bg = usb ? this.background.getContext('2d')! : pg
        bg.clearRect(0, 0, pw, ph)
        const scale = Math.max(pw / w, ph / h)
        bg.drawImage(this.canvas, (pw - w * scale) / 2, (ph - h * scale) / 2, w * scale, h * scale)
      }
    }
    if (output || this.remote.localPlayback) this.panelHit = resident ? desktop.bounds : panel.bounds
    const b = desktop.bounds
    this.hitView = { x: b.x / w, y: b.y / h, w: b.w / w, h: b.h / h }
    if (!hidden && show && this.solo === 'both' && desktop.radius) {
      acrylic(g, desktop.x, desktop.baseY, desktop.radius)
      if (output) acrylic(pg, panel.x, panel.baseY, panel.radius)
    }
    if (a && c) {
      const t = this.scene.tracker
      if (this.lastPresence === false && t.present === true) c.cue('smile', 1, 1800)
      this.lastPresence = t.present
      const active = now - this.pointer.time < 2300 && this.pointer.time > 0
      const target = active ? this.pointer : t.gaze
      const sound = this.speaker.read()
      if (
        this.pendingReaction &&
        (sound.speaking ||
          (!this.speaker.queued && !this.speaker.speaking) ||
          now >= this.pendingReaction.until)
      ) {
        c.react(this.pendingReaction.value, now)
        this.pendingReaction = undefined
      }
      this.stats.speaking = sound.speaking || this.speaker.queued > 0
      this.stats.audio = sound.level
      const frame = c.step(now, dt, {
        x: target.x,
        y: target.y,
        ...sound,
        present: active || v.simulation ? true : t.present,
      })
      frame.framing = this.stats.view
      const held = this.director.before(now, frame, c.parameters)
      const peace = this.stats.canPeace && (held ?? this.stats.peaceActive)
      const draw = (visible: boolean) => {
        a.render(frame, dt, c.layers.native && !frame.playback, visible)
        readPose(c.pose, c.parameters)
        this.director.after(now, frame, c.parameters, a, peace)
        this.remote.motion(now, this.characterId, c.pose, c.parameters)
      }
      if (hidden || !show) {
        if (motionOnly) draw(false)
        if (hidden) return
      } else {
        // Keep a stable target between network frames. Upper body needs real detail at 320 × 480.
        const height = Math.min(
          2048,
          Math.max(
            1,
            Math.min(b.h, Math.ceil(1.55 * h)),
            native || this.remote.streamingUsb || directActive ? Math.min(panel.bounds.h, ph * 2) : 0,
          ),
        )
        const width = Math.round((height * 2) / 3)
        if (a.canvas.width !== width) a.canvas.width = width
        if (a.canvas.height !== height) a.canvas.height = height
        if (!peace) this.raisedAt = undefined
        const portraitPose = peace
          ? a.peacePortrait?.(width, height, now - (this.raisedAt ??= now))
          : undefined
        draw(!portraitPose)
        const source = portraitPose ?? a.canvas
        if (this.preview) {
          // Preserve a small alpha hit map before WebGL releases its drawing buffer.
          const mask = this.hitMask
          if (mask.width !== 80) {
            mask.width = 80
            mask.height = 120
          }
          this.hitContext.clearRect(0, 0, 80, 120)
          this.hitContext.drawImage(source, b.x / 4, b.y / 4, b.w / 4, b.h / 4)
        }
        // A press-and-hold comparison only bypasses the Studio preview. USB and Web
        // Serial continue to consume the same filtered frame even during comparison.
        const portrait = this.portrait.apply(source, v.look, now, this.compareOriginal && !output, bust)
        this.figure(g, this.compareOriginal ? source : portrait, desktop)
        if (output) this.figure(pg, portrait, panel)
      }
    }
    if (this.solo === 'both') {
      this.tap = this.ripple(g, this.tap, now)
      if (output) {
        this.panelTap = this.ripple(pg, this.panelTap, now)
        if (v.subtitles)
          this.panelCaptions.draw(
            pg,
            this.caption,
            pw,
            ph,
            v.mode === 'dusk',
            1,
            now,
            this.speaker.cue,
            this.speaker.failed,
            { width: pw, height: ph, standalone: true },
          )
      }
      if (v.subtitles)
        this.captions.draw(
          g,
          this.caption,
          w,
          h,
          v.mode === 'dusk',
          ratio,
          now,
          this.speaker.cue,
          this.speaker.failed,
          this.preview
            ? { width: w, height: h, standalone: true }
            : this.clean
              ? { width: this.canvas.clientWidth, height: this.canvas.clientHeight, standalone: true }
              : undefined,
        )
      if (this.debug) {
        g.save()
        g.fillStyle = '#222444bc'
        g.fillRect(12, h * 0.14, 185, 48)
        g.font = '13px monospace'
        g.fillStyle = 'white'
        g.fillText(this.stats.fps + ' fps · ' + w + ' × ' + h, 22, h * 0.14 + 19)
        g.fillText(this.stats.state + ' · ' + this.stats.mood, 22, h * 0.14 + 37)
        g.restore()
      }
    }
    this.canvas.toggleAttribute('data-caption', !!this.caption && v.subtitles && this.solo === 'both')
    if (direct) this.direct?.present(pg, now, v.cal)
    if (usb) this.remote.foreground(pg, now, v.cal, v.cal.level === 3 ? this.scene.tracker.viewer : undefined)
    if (network && usb) {
      pg.save()
      pg.globalCompositeOperation = 'destination-over'
      pg.drawImage(this.background, 0, 0)
      pg.restore()
    }
    this.remote.present(
      native ? this.panel : this.canvas,
      now,
      c?.pose || neutral(),
      c?.state || 'idle',
      c?.layers.gestures ? c.actions : [],
      c?.layers.native ? a?.activeExpression : undefined,
    )
  }
  private figure(g: CanvasRenderingContext2D, source: HTMLCanvasElement, layout: ReturnType<typeof place>) {
    g.save()
    if (g === this.g && this.plateClip) {
      const r = this.plateClip
      g.beginPath()
      g.rect(r.x, r.y, r.w, r.h)
      g.clip()
    }
    if (this.v.shadow && this.solo === 'both') {
      g.shadowColor = '#3e336d3b'
      g.shadowBlur = Math.min(g.canvas.width / 34, 26)
      g.shadowOffsetY = g.canvas.height * 0.009
    }
    const tone = this.scene.tone()
    if (tone !== 'none') g.filter = tone
    const { x, y, w, h } = layout.bounds
    g.drawImage(source, x, y, w, h)
    g.restore()
  }
  private ripple(g: CanvasRenderingContext2D, tap: Stage['tap'], now: number) {
    if (!tap) return
    const f = clamp((now - tap.t) / 530, 0, 1)
    if (f >= 1) return
    const { width, height } = g.canvas
    g.save()
    g.globalAlpha = 1 - f
    g.strokeStyle = '#fff'
    g.lineWidth = 2
    g.beginPath()
    g.arc(tap.x * width, tap.y * height, width * (0.02 + 0.08 * f), 0, Math.PI * 2)
    g.stroke()
    g.restore()
    return tap
  }
  capture() {
    // Layer, character and filter switches can land between two animation frames.
    // Snapshot the next complete composition without stepping physics a second time.
    this.capturePending = true
  }
  private saveSnapshot() {
    try {
      this.canvas.toBlob(blob => {
        if (!blob) return this.warn('无法保存截图')
        const name = 'Acrybit-' + Date.now() + '.png'
        if (android) void exportAndroid(blob, name).catch(e => this.warn(e.message))
        else saveBlob(blob, name)
      }, 'image/png')
    } catch {
      this.warn('无法保存截图')
    }
  }
  close() {
    this.stopped = true
    this.setBoardPreview(false)
    this.detachVisibility?.()
    this.generation++
    clearInterval(this.remoteTimer)
    clearInterval(this.controlTimer)
    cancelAnimationFrame(this.raf)
    this.size.disconnect()
    this.remote.close()
    this.portrait.dispose()
    this.direct?.close()
    this.director.dispose()
    this.scene.dispose()
    this.speaker.dispose()
    this.avatar?.dispose()
  }
}
