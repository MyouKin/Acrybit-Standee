import type { Behavior, Curve, Gesture, Motion, Parameter, Reaction } from '../network/types'
import { applyGesture, type Action } from './gestures'
import { Idle } from './idle'
import type { Skeleton } from './performance'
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
  skeleton?: Skeleton
  blendshapes?: Record<string, number>
  framing?: 'upper' | 'full'
  playback?: boolean
  resetPhysics?: boolean
  restored?: Record<string, number>
  values: Map<string, number>
  weights: Map<string, number>
  pose: ReturnType<typeof neutral>
  physics: boolean
  speaking?: boolean
  tracking?: number
  pinned?: ReadonlyMap<string, number>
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
  dynamic?: { motion: Motion; start: number; tracks: Map<string, Curve>; channels: Set<string> }
  actions: Action[] = []
  private moodUntil = 0
  private moodLevel = 0.5
  private idle = new Idle()
  private attention = new Spring()
  private voiceLevel = new Spring()
  private next = 0
  private idleSmile = true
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
    const duration = duration_ms / this.behavior.tempo
    this.actions.push({
      gesture,
      intensity,
      duration_ms: gesture === 'blink' ? clamp(duration, 215, 320) : duration,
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
    const tracks = new Map(motion.curves.map(c => [c.parameter, c]))
    const channels = new Set(this.parameters.filter(p => tracks.has(p.id)).map(p => p.semantic))
    this.dynamic = { motion, start: t, tracks, channels }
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
    const curves = this.layers.dynamic ? this.dynamic : undefined
    const t = curves ? now - curves.start : 0
    const blend = curves ? smooth(t / 120) * smooth((curves.motion.duration_ms - t) / 180) : 0
    const follow = this.layers.tracking && input.present === true
    const tracking = this.attention.step(follow ? 1 : 0, dt, 18)
    const mouth = this.layers.speech && input.speaking
    if (this.layers.idle && b.idle) {
      const eyeAction =
        (this.layers.gestures &&
          this.actions.some(
            a => ['blink', 'wink', 'happy_eyes', 'sleepy'].includes(a.gesture) && now >= a.start - 180,
          )) ||
        !!curves?.channels.has('eyes.left_open') ||
        !!curves?.channels.has('eyes.right_open')
      this.idle.update(p, now, dt, b, amp, this.state, follow, eyeAction)
      if (
        !this.debug.size &&
        this.layers.gestures &&
        this.state === 'idle' &&
        this.emotion === 'neutral' &&
        now > this.next
      ) {
        const first = !this.next
        if (!first) {
          // The P4 selects a smile above 32/127 after the character's amplitude is applied.
          this.cue(this.idleSmile ? 'smile' : 'head_tilt', this.idleSmile ? 0.58 : 0.34, 2000, 1, now)
          this.idleSmile = !this.idleSmile
        }
        this.next = now + ((first ? 5300 : 8300) + Math.random() * 3800) / b.tempo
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
    if (this.layers.gestures) {
      for (const a of this.actions) {
        if (a.start <= now && !(this.debug.size && a.priority === 1)) applyGesture(p, a, now, amp)
      }
    }
    // Eyes acquire the target first. The head eases in, then the shoulders turn.
    if (follow) {
      const directed =
        this.state === 'thinking' ||
        (this.layers.gestures &&
          this.actions.some(
            a =>
              a.start <= now &&
              (a.gesture.startsWith('look_') || a.gesture === 'shy' || a.gesture === 'think'),
          ))
      const attention = directed ? 0.16 : 1
      const x = input.x * attention * (curves?.channels.has('gaze.x') ? 1 - blend : 1)
      const y = input.y * attention * (curves?.channels.has('gaze.y') ? 1 - blend : 1)
      p.gaze.x += x * 0.71
      p.gaze.y += y * 0.68
      p.head.yaw += x * 0.31 * amp
      p.head.pitch += y * 0.24 * amp
    }
    if (this.layers.gestures || follow) {
      p.body.yaw += p.head.yaw * 0.36
      p.body.roll += p.head.roll * 0.23
    }
    const downward = clamp(-p.gaze.y, 0, 1)
    p.eyes.left_open *= 1 - downward * 0.135
    p.eyes.right_open *= 1 - downward * 0.135
    // The jaw follows the PCM envelope. Longer syllables gently lift the face.
    const energy = this.voiceLevel.step(mouth ? input.level : 0, dt, 11) * b.activity
    p.head.pitch += energy * 0.105
    p.brows.left += energy * 0.082
    p.brows.right += energy * 0.076
    const raw = poseValues(p)
    const solved: Record<string, number> = {}
    for (const [key, value] of Object.entries(raw)) {
      let spring = this.smoothPose.get(key)
      if (!spring) {
        spring = new Spring(key.endsWith('_open') ? 1 : 0)
        this.smoothPose.set(key, spring)
      }
      const rate = key.endsWith('_open')
        ? 110
        : key.startsWith('gaze.')
          ? 60
          : key.startsWith('body.')
            ? 9
            : key.startsWith('head.')
              ? 15
              : 22
      solved[key] = spring.step(value, dt, rate)
    }
    if (mouth) {
      solved['mouth.open'] = clamp(input.level, 0, 1)
      solved['mouth.form'] += input.form * 0.32
    }
    let smile = 0,
      smiles = 0,
      angle = 0,
      angles = 0
    for (const param of this.parameters) {
      const id = param.id,
        key = param.semantic
      let val = key ? toNative(param, clamp(solved[key] ?? 0)) : param.default
      let weight = key ? 1 : 0
      const curve = curves?.tracks.get(id)
      if (curve && !(mouth && key === 'mouth.open')) {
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
      const rate = key.endsWith('_open') ? 130 : key === 'mouth.open' ? 76 : key.startsWith('gaze.') ? 57 : 26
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
    return {
      values: this.values,
      weights: this.weights,
      pose: p,
      physics: this.layers.physics,
      speaking: mouth,
      tracking,
      pinned: this.debug,
    }
  }
}
