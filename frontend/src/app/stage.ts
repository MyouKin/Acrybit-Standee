import type { Character, Profile, Capabilities, Gesture, Reaction } from '../network/types'
import { renderer, type Avatar } from '../avatar/avatar'
import { Controller } from '../motion/controller'
import { clamp, lerp, neutral, poseValues, readPose } from '../motion/pose'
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
  fps: 0,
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
  private look = { x: 0, y: 0 }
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
    this.scene = new Scene(v, warn, () => {
      this.stats.tracker = this.scene.tracking
    })
    this.speaker = new Speaker(warn)
    this.size = new ResizeObserver(() => this.resize())
    this.size.observe(canvas)
    this.resize()
    this.remote.connect(
      (x, y) => this.touch(x, y),
      () => {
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
  touch(x: number, y: number) {
    if (!this.controller || !this.avatar) return
    this.interact()
    const v = this.hitView
    const area = this.avatar.hit((x - v.x) / v.w, (y - v.y) / v.h)
    this.lastTouch = 'touch ' + area
    this.stats.touches++
    this.tap = { x, y, t: performance.now() }
    this.point(x, y)
    this.cue(/head|头|顔/i.test(area) ? 'wink' : 'head_tilt')
  }
  cue(type: Gesture) {
    this.avatar?.stop?.()
    this.controller?.cue(type, 1, 1350, 3)
  }
  react(value: Reaction, voice: boolean) {
    if (voice && !this.speaker.cue) this.pendingReaction = { value, until: performance.now() + 3000 }
    else this.controller?.react(value)
  }
  interrupt() {
    this.pendingReaction = undefined
    this.captions.clear()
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
    const small = this.canvas.clientHeight < 510
    const base = (small ? 0.805 : 0.852) + v.offsetY
    const cx = 0.5 + v.offsetX
    const amount = (small ? 0.714 : 0.796) * v.scale
    // Align both passes to backing pixels to avoid a second fractional filter on thin line art.
    const aw = Math.max(1, Math.round(Math.min(w * 1.04, h * 0.8) * v.scale)),
      ah = Math.max(1, Math.round(h * amount))
    const left = Math.round(w * cx - aw / 2),
      top = Math.round(h * base - ah * 0.977)
    this.hitView = { x: left / w, y: top / h, w: aw / w, h: ah / h }
    if (v.base && show && this.solo === 'both')
      acrylic(g, cx * w, base * h, Math.min(0.318 * w, 0.19 * h) * v.scale)
    if (a && c) {
      const t = this.scene.tracker
      if (this.lastPresence === false && t.present === true) c.cue('smile', 1, 1800)
      this.lastPresence = t.present
      const active = now - this.pointer.time < 2300 && this.pointer.time > 0
      const target = active ? this.pointer : t.gaze
      const filter = 1 - Math.exp(-dt * 7)
      this.look.x = lerp(this.look.x, target.x, filter)
      this.look.y = lerp(this.look.y, target.y, filter)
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
        ...this.look,
        ...sound,
        present: active || v.simulation ? true : t.present,
      })
      if (show) {
        const res = Math.min(1, (1.18 * w) / aw, (1.18 * h) / ah)
        const width = Math.ceil(aw * res),
          height = Math.ceil(ah * res)
        if (a.canvas.width !== width) a.canvas.width = width
        if (a.canvas.height !== height) a.canvas.height = height
        a.render(frame, dt, c.layers.native)
        readPose(c.pose, c.parameters)
        g.save()
        if (v.shadow && this.solo === 'both') {
          g.shadowColor = '#3e336d3b'
          g.shadowBlur = Math.min(w / 34, 26)
          g.shadowOffsetY = h * 0.009
        }
        const tone = this.scene.tone()
        if (tone !== 'none') g.filter = tone
        g.drawImage(a.canvas, left, top, aw, ah)
        g.restore()
      }
    }
    if (this.solo === 'both') {
      if (this.tap) {
        const f = clamp((now - this.tap.t) / 530, 0, 1)
        if (f >= 1) this.tap = undefined
        else {
          g.save()
          g.globalAlpha = 1 - f
          g.strokeStyle = '#fff'
          g.lineWidth = 2
          g.beginPath()
          g.arc(this.tap.x * w, this.tap.y * h, w * (0.02 + 0.08 * f), 0, Math.PI * 2)
          g.stroke()
          g.restore()
        }
      }
      if (v.subtitles)
        this.captions.draw(
          g,
          this.caption,
          w,
          h,
          v.mode === 'dusk',
          w / Math.max(1, this.canvas.clientWidth),
          now,
          this.speaker.cue,
          this.speaker.failed,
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
    this.remote.present(
      this.canvas,
      now,
      c?.pose || neutral(),
      c?.state || 'idle',
      c?.layers.gestures ? c.actions : [],
      c?.layers.native ? a?.activeExpression : undefined,
    )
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
