import type { Parameter, Motion, Curve } from '../network/types'

export type AvatarState =
  'idle' | 'listening' | 'thinking' | 'speaking' | 'reacting' | 'sleeping' | 'user_absent'
export type AvatarPose = {
  head: { yaw: number; pitch: number; roll: number }
  body: { yaw: number; pitch: number; roll: number }
  gaze: { x: number; y: number }
  eyes: { left_open: number; right_open: number; smile: number }
  brows: { left: number; right: number; angle: number }
  mouth: { form: number; open: number; viseme?: string }
  breath: number
  cheek: number
}
export const neutral = (): AvatarPose => ({
  head: { yaw: 0, pitch: 0, roll: 0 },
  body: { yaw: 0, pitch: 0, roll: 0 },
  gaze: { x: 0, y: 0 },
  eyes: { left_open: 1, right_open: 1, smile: 0 },
  brows: { left: 0, right: 0, angle: 0 },
  mouth: { open: 0, form: 0 },
  breath: 0,
  cheek: 0,
})
export const standard: Record<string, string[]> = {
  'head.yaw': ['ParamAngleX'],
  'head.pitch': ['ParamAngleY'],
  'head.roll': ['ParamAngleZ'],
  'body.yaw': ['ParamBodyAngleX'],
  'body.pitch': ['ParamBodyAngleY'],
  'body.roll': ['ParamBodyAngleZ'],
  'eyes.left_open': ['ParamEyeLOpen'],
  'eyes.right_open': ['ParamEyeROpen'],
  'eyes.left_smile': ['ParamEyeLSmile'],
  'eyes.right_smile': ['ParamEyeRSmile'],
  'gaze.x': ['ParamEyeBallX'],
  'gaze.y': ['ParamEyeBallY'],
  'brows.left': ['ParamBrowLY'],
  'brows.right': ['ParamBrowRY'],
  'brows.left_angle': ['ParamBrowLAngle'],
  'brows.right_angle': ['ParamBrowRAngle'],
  'mouth.open': ['ParamMouthOpenY'],
  'mouth.form': ['ParamMouthForm', 'ParamMouthUp'],
  breath: ['ParamBreath'],
  cheek: ['ParamCheek'],
}

export function retarget(
  params: Parameter[],
  manual: Record<string, string>,
  lip: string[] = [],
  blink: string[] = [],
) {
  const ids = new Set(params.map(p => p.id))
  const map: Record<string, string> = Object.create(null)
  const prefer: Record<string, string[]> = {
    'mouth.open': lip,
    'eyes.left_open': blink.slice(0, 1),
    'eyes.right_open': blink.slice(1, 2),
  }
  for (const [semantic, names] of Object.entries(standard)) {
    const id = [manual[semantic], ...names, ...(prefer[semantic] || [])].find(i => ids.has(i))
    if (id) map[id] = semantic
  }
  for (const [key, id] of Object.entries(manual)) {
    if (ids.has(id) && (Object.hasOwn(standard, key) || key === 'eyes.smile' || key === 'brows.angle'))
      map[id] = key
  }
  for (const p of params) p.semantic = map[p.id] || ''
}
export const clamp = (n: number, min = -1, max = 1) => Math.min(max, Math.max(min, n))
export const smooth = (v: number) => {
  v = clamp(v, 0, 1)
  return v * v * (3 - 2 * v)
}
export const lerp = (a: number, b: number, f: number) => a + (b - a) * f
export function sample(c: Curve, time: number) {
  const keys = c.keyframes
  if (time <= 0) return keys[0].value
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1],
      b = keys[i]
    if (time <= b.t_ms) return lerp(a.value, b.value, smooth((time - a.t_ms) / (b.t_ms - a.t_ms)))
  }
  return keys[keys.length - 1].value
}
export function validMotion(motion: Motion, parameters: Parameter[]) {
  return motion.curves.every(c => {
    const p = parameters.find(x => x.id === c.parameter && x.writable)
    return (
      p &&
      c.keyframes.every(k => {
        const v = k.value + (c.mode === 'absolute' ? 0 : p.default)
        return Number.isFinite(v) && v >= p.min - 1e-6 && v <= p.max + 1e-6
      })
    )
  })
}

const single = /^(eyes\.|mouth\.open$|breath$|cheek$)/
export const clampPose = (name: string, value: number) => clamp(value, single.test(name) ? 0 : -1, 1)
export function poseValues(p: AvatarPose): Record<string, number> {
  const result: Record<string, number> = { breath: p.breath, cheek: p.cheek }
  for (const group of ['head', 'body', 'eyes', 'mouth', 'brows', 'gaze'] as const) {
    for (const [key, val] of Object.entries(p[group]))
      if (typeof val === 'number') result[group + '.' + key] = val
  }
  result['eyes.left_smile'] = result['eyes.right_smile'] = p.eyes.smile
  result['brows.left_angle'] = result['brows.right_angle'] = p.brows.angle
  for (const name in result) result[name] = clampPose(name, result[name])
  return result
}
export function toNative(p: Parameter, v: number) {
  if (p.semantic.endsWith('_open')) return lerp(p.min, p.default > p.min ? p.default : p.max, clamp(v, 0, 1))
  v = clampPose(p.semantic, v)
  return p.default + v * (v > 0 ? p.max - p.default : p.default - p.min)
}
export function toNormal(p: Parameter, n: number) {
  if (p.semantic.endsWith('_open'))
    return clamp((n - p.min) / ((p.default > p.min ? p.default : p.max) - p.min || 1), 0, 1)
  return clampPose(
    p.semantic,
    (n - p.default) / ((n >= p.default ? p.max - p.default : p.default - p.min) || 1),
  )
}

/** Copy the final visible values after native motion, expressions and physics. */
export function readPose(pose: AvatarPose, parameters: Parameter[]) {
  let smiles = 0,
    angle = 0,
    nSmile = 0,
    nAngle = 0
  for (const p of parameters) {
    const key = p.semantic
    if (!key || !Number.isFinite(p.current)) continue
    const value = toNormal(p, p.current)
    if (key.endsWith('_smile')) {
      smiles += value
      nSmile++
      continue
    }
    if (key.endsWith('_angle')) {
      angle += value
      nAngle++
      continue
    }
    if (key === 'breath' || key === 'cheek') {
      pose[key] = value
      continue
    }
    const [group, axis] = key.split('.')
    if (!Object.hasOwn(pose, group)) continue
    const target = (pose as unknown as Record<string, unknown>)[group]
    if (target && typeof target === 'object' && Object.hasOwn(target, axis)) {
      ;(target as Record<string, number>)[axis] = value
    }
  }
  if (nSmile) pose.eyes.smile = smiles / nSmile
  if (nAngle) pose.brows.angle = angle / nAngle
}

export class Spring {
  velocity = 0
  constructor(public value = 0) {}
  step(target: number, dt: number, rate = 20) {
    const delta = this.value - target,
      c = this.velocity + rate * delta,
      e = Math.exp(-rate * dt)
    this.value = target + (delta + c * dt) * e
    this.velocity = (this.velocity - rate * c * dt) * e
    return this.value
  }
}
