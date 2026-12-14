import type { Behavior, Gesture, Motion, Parameter, Reaction } from '../network/types'
import { applyGesture, type Action } from './gestures'
import {
  clamp,
  clampPose,
  lerp,
  neutral,
  poseValues,
  sample,
  smooth,
  Spring,
  toNative,
  toNormal,
  validMotion,
  type AvatarState,
} from './pose'

export type AnimationInputs = {
  x: number
  y: number
  present: boolean | null
  level: number
  form: number
  speaking: boolean
}
export type Frame = {
  values: Map<string, number>
  weights: Map<string, number>
  pose: ReturnType<typeof neutral>
  physics: boolean
}
export const layers = {
  idle: true,
  emotion: true,
  gestures: true,
  dynamic: true,
  tracking: true,
  speech: true,
  physics: true,
  native: true,
}
export class Controller {
  state: AvatarState = 'idle'
  layers = { ...layers }
  pose = neutral()
  emotion = 'neutral'
  debug = new Map<string, number>()
  dynamic?: { motion: Motion; start: number }
  actions: Action[] = []
  private moodUntil = 0
  private moodLevel = 0.5
  private nextBlink = performance.now() + 1000 + Math.random() * 2300
  private blinkAt = -1000
  private blinkLength = 190
  private lookAt = 0
  private lookX = 0
  private lookY = 0
  private phase = Math.random() * Math.PI
  private next = 0
  private springs = new Map<string, Spring>()
  private readonly smoothPose = new Map<string, Spring>()
  private weights = new Map<string, number>()
  private values = new Map<string, number>()
  private inputState: AvatarState = 'idle'
  constructor(
    public parameters: Parameter[],
    public behavior: Behavior,
  ) {}
  status(s: AvatarState) {
    this.inputState = s
  }
  interrupt() {
    this.actions = []
    this.dynamic = undefined
    this.moodUntil = 0
    this.inputState = 'idle'
    // Springs retain the previous value AND velocity across interruptions.
  }
  cue(gesture: Gesture, intensity = 1, duration_ms = 1350, priority = 2, now = performance.now()) {
    if (this.actions.some(a => a.priority > priority && a.start + a.duration_ms > now)) return
    if (priority >= 3) {
      this.actions = []
      this.dynamic = undefined
    }
    this.actions = this.actions.filter(a => a.priority >= priority && a.gesture !== gesture).slice(-3)
    this.actions.push({
      gesture,
      intensity,
      duration_ms: duration_ms / this.behavior.tempo,
      start: now,
      priority,
    })
  }
  react(r: Reaction, t = performance.now()) {
    this.moodUntil = t + 3600
    this.moodLevel = r.emotion.intensity
    this.emotion = r.emotion.name
    r.behavior.forEach((a, i) => this.cue(a.gesture, a.intensity, a.duration_ms, 2, t + i * 230))
    if (r.motion) this.play(r.motion, t)
  }
  play(motion: Motion, t = performance.now()) {
    if (!validMotion(motion, this.parameters)) throw new Error('动作与当前角色参数不匹配')
    this.actions = []
    this.dynamic = { motion, start: t }
  }
  step(now: number, dt: number, input: AnimationInputs): Frame {
    dt = clamp(dt, 0.001, 0.08)
    const b = this.behavior
    this.actions = this.actions.filter(a => now < a.start + a.duration_ms)
    if (this.dynamic && now >= this.dynamic.start + this.dynamic.motion.duration_ms) this.dynamic = undefined
    this.state = input.speaking
      ? 'speaking'
      : this.inputState !== 'idle'
        ? this.inputState
        : this.actions.length || this.dynamic
          ? 'reacting'
          : input.present === false && b.absent !== 'idle'
            ? b.absent === 'sleep'
              ? 'sleeping'
              : 'user_absent'
            : 'idle'
    if (now > this.moodUntil) this.emotion = b.default_emotion
    const amp = b.amplitude * (Object.hasOwn(b.styles, this.emotion) ? b.styles[this.emotion] : 1)
    const p = neutral()
    this.phase += dt * b.tempo * (1.43 + 0.18 * Math.sin(now / 3620))
    const phase = this.phase
    if (this.layers.idle && b.idle) {
      if (now >= this.lookAt) {
        this.lookAt = now + 1200 + Math.random() * 3700
        this.lookX = (Math.random() - 0.5) * 0.59
        this.lookY = (Math.random() - 0.5) * 0.35
      }
      if (now >= this.nextBlink) {
        this.blinkAt = now
        this.blinkLength = 155 + Math.random() * 85
        this.nextBlink =
          now + (Math.random() < 0.09 ? 390 : b.blink_seconds * 1000 * (0.7 + Math.random() * 0.7))
      }
      const f = (now - this.blinkAt) / this.blinkLength
      if (f < 1)
        p.eyes.left_open = p.eyes.right_open = 1 - (f < 0.4 ? smooth(f / 0.4) : smooth((1 - f) / 0.6))
      p.breath = b.breath * (0.51 + 0.4 * Math.sin(phase) + 0.09 * Math.sin(phase * 1.73))
      p.body.yaw = 0.052 * Math.sin(phase * 0.39) * amp
      p.body.pitch = 0.05 * (p.breath - 0.25)
      p.body.roll = 0.037 * Math.sin(phase * 0.63 + 0.22) * amp
      p.head.yaw = (0.067 * Math.sin(phase * 0.6) + this.lookX * 0.17) * amp
      p.head.pitch = 0.049 * Math.sin(phase - 0.43) * amp
      p.head.roll = 0.063 * Math.sin(phase * 0.4) * amp
      p.gaze.x = this.lookX * amp
      p.gaze.y = this.lookY * amp
      if (this.state === 'idle' && now > this.next) {
        if (this.next > 0) this.cue(Math.random() > 0.5 ? 'head_tilt' : 'smile', 0.34, 2200, 1, now)
        this.next = now + (10000 + Math.random() * 19000) / b.tempo
      }
    }
    if (this.layers.emotion) {
      const mood = now <= this.moodUntil ? this.moodLevel * b.expression : 0.22 * b.expression
      if (this.emotion === 'happy') {
        p.mouth.form = mood
        p.eyes.smile = mood * 0.8
      }
      if (this.emotion === 'sad' || this.emotion === 'annoyed') {
        p.mouth.form = -mood
        p.brows.angle = -mood * 0.55
      }
      if (this.emotion === 'shy') {
        p.cheek = mood
        p.head.pitch -= 0.27 * mood
      }
      if (this.emotion === 'surprised') {
        p.brows.left = p.brows.right = mood
        p.mouth.open = mood * 0.3
      }
      if (this.emotion === 'curious') p.head.roll += 0.24 * mood
    }
    if (this.state === 'thinking') {
      p.gaze.y += 0.39
      p.head.roll += amp * 0.22
    }
    if (this.state === 'listening') {
      p.head.pitch += 0.1
      p.head.roll -= amp * 0.18
    }
    if (this.state === 'sleeping') {
      p.eyes.left_open = p.eyes.right_open = 0
      p.head.pitch = -0.33
    }
    if (this.state === 'user_absent') {
      p.head.pitch -= 0.16
      p.gaze.y -= 0.35
    }
    if (this.layers.gestures) for (const a of this.actions) if (a.start <= now) applyGesture(p, a, now, amp)
    const raw = poseValues(p)
    const curves = this.layers.dynamic ? this.dynamic : undefined
    const solved: Record<string, number> = {}
    for (const [key, value] of Object.entries(raw)) {
      let spring = this.smoothPose.get(key)
      if (!spring) {
        spring = new Spring(value)
        this.smoothPose.set(key, spring)
      }
      solved[key] = spring.step(value, dt, key.includes('_open') ? 90 : 22)
    }
    const follow = this.layers.tracking && input.present !== false
    const mouth = this.layers.speech && input.speaking
    if (follow) {
      solved['gaze.x'] += input.x * 0.69
      solved['gaze.y'] += input.y * 0.68
      solved['head.yaw'] += input.x * 0.26 * amp
      solved['head.pitch'] += input.y * 0.23 * amp
    }
    if (mouth) {
      solved['mouth.open'] = clamp(input.level, 0, 1)
      solved['mouth.form'] += input.form * 0.32
      solved['head.pitch'] += input.level * 0.105 * b.activity
    }
    const t = curves ? now - curves.start : 0
    let smile = 0,
      smiles = 0,
      angle = 0,
      angles = 0
    for (const param of this.parameters) {
      const id = param.id,
        key = param.semantic
      let val = key ? toNative(param, clamp(solved[key] ?? 0)) : param.default
      let weight = key ? 1 : 0
      const curve = curves?.motion.curves.find(c => c.parameter === id)
      if (curve && curves && !(mouth && key === 'mouth.open')) {
        const blend = smooth(t / 120) * smooth((curves.motion.duration_ms - t) / 180)
        const v = sample(curve, t)
        val = lerp(val, curve.mode === 'additive' ? val + v : v, blend)
        weight = 1
      }
      if (this.debug.has(id)) {
        val = this.debug.get(id)!
        weight = 1
      }
      let spring = this.springs.get(id)
      if (!spring) {
        spring = new Spring(param.default)
        this.springs.set(id, spring)
      }
      const rate = key.includes('_open') ? 110 : key === 'mouth.open' ? 76 : key.startsWith('gaze') ? 37 : 26
      const actual = clamp(spring.step(clamp(val, param.min, param.max), dt, rate), param.min, param.max)
      this.values.set(id, actual)
      if (!weight && Math.abs(actual - param.default) > 0.001) weight = 1
      this.weights.set(id, weight)
      if (key) solved[key] = toNormal(param, actual)
      if (key.endsWith('_smile')) {
        smile += solved[key]
        smiles++
      }
      if (key.endsWith('_angle')) {
        angle += solved[key]
        angles++
      }
    }
    if (smiles) solved['eyes.smile'] = smile / smiles
    if (angles) solved['brows.angle'] = angle / angles
    for (const [k, v] of Object.entries(solved)) {
      const [group, axis] = k.split('.')
      const target = (p as unknown as Record<string, unknown>)[group]
      if (!axis) (p as unknown as Record<string, number>)[group] = clamp(v, 0, 1)
      else if (target && typeof target === 'object' && axis in target)
        (target as Record<string, number>)[axis] = clampPose(k, v)
    }
    this.pose = p
    return { values: this.values, weights: this.weights, pose: p, physics: this.layers.physics }
  }
}
