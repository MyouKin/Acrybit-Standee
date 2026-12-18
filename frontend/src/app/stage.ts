import type { Character, Profile, Capabilities, Gesture, Reaction, Framing } from '../network/types'
import { place, avatarPoint } from '../compositor/framing'
import kit from '../../../tools/device_simulator/waveshare.json'
import { renderer, type Avatar } from '../avatar/avatar'
import { Controller } from '../motion/controller'
import { clamp, neutral, poseValues, readPose } from '../motion/pose'
import { Scene, type Visuals } from '../compositor/scene'
import { acrylic } from '../compositor/sky'
import { Captions } from '../compositor/subtitle'
import { Speaker } from '../audio/speech'
import { RemoteDisplay } from '../display/sink'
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
  fps: 0,
  p4: false,
  width: 0,
  height: 0,
  frames: 0,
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
  scene: Scene
  speaker: Speaker
  remote = new RemoteDisplay()
  avatar?: Avatar
  controller?: Controller
  caption = ''
  private captions = new Captions()
  private panelCaptions = new Captions()
  private panel = document.createElement('canvas')
  private panelContext = this.panel.getContext('2d')!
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
    private demand: () => void,
  ) {
    this.g = canvas.getContext('2d', { alpha: true, desynchronized: false })!
    this.panel.width = kit.display.width
    this.panel.height = kit.display.height
    this.background.width = this.panel.width
    this.background.height = this.panel.height
    this.scene = new Scene(v, warn, () => {
      this.stats.tracker = this.scene.tracking
    })
    this.speaker = new Speaker(warn)
    this.size = new ResizeObserver(() => this.resize())
    this.size.observe(canvas)
    this.resize()
    this.remote.connect(
      (x, y, usb) => this.touch(x, y, usb || this.nativePanel),
      view => {
        this.stats.p4 = this.remote.usb
        if (view) this.stats.view = view
        if (!this.nativePanel && !this.remote.usb) this.panelHit = undefined
        this.updateDemand()
        demand()
      },
      interact,
    )
    this.raf = requestAnimationFrame(this.loop)
  }
  resize() {
    const c = this.canvas
    const ratio = Math.min(window.devicePixelRatio || 1, 2, 2048 / Math.max(c.clientHeight, c.clientWidth))
    const w = Math.max(1, Math.round(c.clientWidth * ratio)),
      h = Math.max(1, Math.round(c.clientHeight * ratio))
    if (w !== c.width) c.width = w
    if (h !== c.height) c.height = h
    this.stats.width = w
    this.stats.height = h
  }
  async load(character: Character, profile: Profile) {
    const id = ++this.generation
    const next = renderer(character.kind)
    try {
      await next.load(character, profile)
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
    this.controller = ctrl
    this.remote.capabilities(next.capabilities.expressions)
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
    this.stats.view = view
    this.remote.setView(view)
  }
  touch(x: number, y: number, panel = false) {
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
  private updateDemand() {
    const active = this.remote.active
    if (active === !!this.remoteTimer) return
    void window.stand?.streaming(active).catch(() => {})
    clearInterval(this.remoteTimer)
    // A minimized or GPU-congested compositor may stop rAF while timers still run.
    // Service only paired displays, and never enqueue another pending encode.
    this.remoteTimer = active
      ? window.setInterval(() => {
          const now = performance.now()
          if (this.stopped || now - this.lastRaf < 85 || !this.remote.writable) return
          this.stats.backup++
          this.render(now)
        }, 50)
      : 0
  }
  private loop = (now: number) => {
    if (this.stopped) return
    this.raf = requestAnimationFrame(this.loop)
    this.lastRaf = performance.now()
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
      if (!this.avatar) return
      console.error(e)
      try {
        this.avatar.dispose()
      } catch {}
      this.avatar = undefined
      this.controller = undefined
      this.warn('角色渲染中断，请重新选择角色')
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
    if (this.solo === 'character') g.clearRect(0, 0, w, h)
    else this.scene.paint(g, w, h, now, dt)
    const native = this.nativePanel
    const network = native && this.remote.needsFrame(now)
    const usb = this.remote.needsUsb(now)
    const output = network || usb
    const pw = this.panel.width,
      ph = this.panel.height
    const ratio = w / Math.max(1, this.canvas.clientWidth)
    const small = this.canvas.clientWidth <= 360 || this.canvas.clientHeight <= 510
    const controls = this.clean
      ? undefined
      : {
          top: (small ? 37 : 56) * ratio,
          bottom: (small ? 65 : 101) * ratio,
        }
    const desktop = place(w, h, this.stats.view, v, controls, a?.padding)
    const panel = place(pw, ph, this.stats.view, v, undefined, a?.padding)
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
      this.panelHit = panel.bounds
    }
    const b = desktop.bounds
    this.hitView = { x: b.x / w, y: b.y / h, w: b.w / w, h: b.h / h }
    if (show && this.solo === 'both' && desktop.radius) {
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
      if (show) {
        // Keep a stable target between network frames. Upper body needs real detail at 320 × 480.
        const height = Math.min(
          2048,
          Math.max(
            1,
            Math.min(b.h, Math.ceil(1.55 * h)),
            native || this.remote.usb ? Math.min(panel.bounds.h, ph * 2) : 0,
          ),
        )
        const width = Math.round((height * 2) / 3)
        if (a.canvas.width !== width) a.canvas.width = width
        if (a.canvas.height !== height) a.canvas.height = height
        a.render(frame, dt, c.layers.native)
        readPose(c.pose, c.parameters)
        this.figure(g, a.canvas, desktop)
        if (output) this.figure(pg, a.canvas, panel)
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
          this.clean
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
    this.canvas.toBlob(blob => {
      if (blob) saveBlob(blob, 'Acrybit-' + Date.now() + '.png')
    }, 'image/png')
  }
  close() {
    this.stopped = true
    this.generation++
    clearInterval(this.remoteTimer)
    cancelAnimationFrame(this.raf)
    this.size.disconnect()
    this.remote.close()
    this.scene.dispose()
    this.speaker.dispose()
    this.avatar?.dispose()
  }
}
