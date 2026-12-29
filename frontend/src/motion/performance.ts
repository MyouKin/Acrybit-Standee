import { Euler, Quaternion } from 'three'
import type { Character, Parameter } from '../network/types'
import type { Frame } from './controller'
import type { Observation } from '../camera/tracking'
import { clamp, clampPose, lerp, neutral, poseValues, toNative } from './pose'

export type Rotation = [number, number, number, number]
export type Channels = Record<string, number>
// Right-handed VRM 1 normalized local rotations, in xyzw order. Hips offset in metres.
export type Skeleton = {
  bones: Record<string, Rotation>
  expressions?: Channels
  hips?: [number, number, number]
}
export type Keyframe = Partial<Skeleton> & {
  t: number
  pose?: Channels
  parameters?: Channels
  peace?: boolean
}
export type PerformanceClip = {
  format: 'acrybit.motion/1'
  name: string
  source: Character['kind'] | 'vrma' | 'bvh' | 'preset'
  frames: Keyframe[]
}
export const maxDuration = 120_000
export const maxBytes = 24 * 1024 * 1024
const rounded = (x: number) => Math.round(x * 100000) / 100000
const safeId = (s: string) =>
  /^[\p{L}\p{N}_:./ -]{1,100}$/u.test(s) && !['__proto__', 'constructor', 'prototype'].includes(s)
const keys = new Set(Object.keys(poseValues(neutral())))
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const invalid = (): never => {
  throw Error('动作文件无效，请检查时间、通道和格式')
}
function checkChannels(data: unknown, limit: number, lo: number, hi: number, semantic = false) {
  if (data === undefined) return
  if (!record(data) || Object.keys(data).length > limit) return invalid()
  for (const [name, v] of Object.entries(data))
    if (!safeId(name) || (semantic && !keys.has(name)) || !finite(v) || v < lo || v > hi) invalid()
}
export function checkClip(raw: unknown): PerformanceClip {
  if (
    !record(raw) ||
    raw.format !== 'acrybit.motion/1' ||
    typeof raw.name !== 'string' ||
    !raw.name.trim() ||
    raw.name.length > 64 ||
    typeof raw.source !== 'string' ||
    !['live2d', 'vrm', 'procedural', 'portrait', 'bvh', 'vrma', 'preset'].includes(raw.source) ||
    Object.keys(raw).some(k => !['format', 'name', 'source', 'frames'].includes(k)) ||
    !Array.isArray(raw.frames) ||
    raw.frames.length < 2 ||
    raw.frames.length > 3602 ||
    raw.frames[0]?.t !== 0
  )
    return invalid()
  let last = -1
  for (const key of raw.frames) {
    if (
      !record(key) ||
      !finite(key.t) ||
      !Number.isInteger(key.t) ||
      key.t <= last ||
      key.t > maxDuration ||
      Object.keys(key).some(
        k => !['t', 'pose', 'parameters', 'expressions', 'bones', 'hips', 'peace'].includes(k),
      ) ||
      (key.peace !== undefined && typeof key.peace !== 'boolean')
    )
      return invalid()
    checkChannels(key.pose, 32, -1.001, 1.001, true)
    checkChannels(key.parameters, 512, -100000, 100000)
    checkChannels(key.expressions, 160, 0, 1)
    if (
      key.hips !== undefined &&
      (!Array.isArray(key.hips) || key.hips.length !== 3 || key.hips.some(x => !finite(x) || Math.abs(x) > 5))
    )
      invalid()
    if (key.bones !== undefined) {
      if (!record(key.bones) || Object.keys(key.bones).length > 70) return invalid()
      for (const [bone, q] of Object.entries(key.bones)) {
        if (
          !safeId(bone) ||
          !Array.isArray(q) ||
          q.length !== 4 ||
          !q.every(finite) ||
          Math.abs(Math.hypot(...q) - 1) > 0.028
        )
          return invalid()
      }
    }
    if (![key.pose, key.parameters, key.expressions, key.bones].some(x => record(x) && Object.keys(x).length))
      invalid()
    last = key.t
  }
  return raw as PerformanceClip
}
export function duration(clip: PerformanceClip) {
  return clip.frames[clip.frames.length - 1].t
}
export function encodeClip(clip: PerformanceClip) {
  const data = JSON.stringify(checkClip(clip))
  if (new Blob([data]).size > maxBytes) throw Error('动作超过 24 MiB，请缩短时长')
  return data
}
const encoder = new TextEncoder()
export function storedFrameBytes(key: Keyframe) {
  // The desktop library re-serializes axis values and weights as floats.
  // A neutral quaternion alone gains eight bytes when 0 and 1 become 0.0 and 1.0.
  let extra = 1
  const json = JSON.stringify(key, (_, value) => {
    if (Number.isInteger(value)) extra += 2
    return value
  })
  return encoder.encode(json).byteLength + extra
}
export const rotation = (x: number, y: number, z: number): Rotation =>
  new Quaternion().setFromEuler(new Euler(x, y, z, 'YXZ')).toArray()
export function mixRotation(a: Rotation, b: Rotation, k: number): Rotation {
  return new Quaternion(...a)
    .slerp(new Quaternion(...b), k)
    .normalize()
    .toArray()
}
function mixChannels(a: Channels | undefined, b: Channels | undefined, k: number) {
  if (!a || !b) return a
  const result: Channels = {}
  for (const name in a) result[name] = lerp(a[name], b[name] ?? a[name], k)
  return result
}
export function sampleClip(clip: PerformanceClip, t: number): Keyframe {
  const frames = clip.frames
  let lo = 0,
    hi = frames.length - 1
  if (t <= 0) return frames[0]
  if (t >= frames[hi].t) return frames[hi]
  while (hi - lo > 1) {
    const m = (hi + lo) >> 1
    if (frames[m].t <= t) lo = m
    else hi = m
  }
  const a = frames[lo],
    b = frames[hi],
    k = (t - a.t) / (b.t - a.t)
  // Missing joints stay absent until observed again. Do not synthesize an
  // identity rotation, which would override the destination rig's rest pose.
  const bones: Skeleton['bones'] | undefined = a.bones && {}
  if (a.bones && bones)
    for (const [name, q] of Object.entries(a.bones)) bones[name] = mixRotation(q, b.bones?.[name] ?? q, k)
  return {
    t,
    bones,
    pose: mixChannels(a.pose, b.pose, k),
    parameters: mixChannels(a.parameters, b.parameters, k),
    expressions: mixChannels(a.expressions, b.expressions, k),
    peace: a.peace,
    hips: a.hips?.map((v, i) => lerp(v, b.hips?.[i] ?? v, k)) as Skeleton['hips'],
  }
}

export function facePose(face: Observation): Channels {
  const [yaw, pitch, roll] = face.head
  const e = face.expressions
  const read = (k: string) => clamp(e[k] ?? 0, 0, 1)
  const smile = (read('mouthSmileLeft') + read('mouthSmileRight')) * 0.72
  const eyes = (side: string) => clamp(1.06 - 1.58 * read('eyeBlink' + side), 0, 1)
  const pose: Channels = {
    'eyes.left_open': eyes('Left'),
    'eyes.right_open': eyes('Right'),
    'eyes.smile': clamp(smile),
    'mouth.form': clamp(smile - read('mouthFrownLeft') - read('mouthFrownRight')),
    'mouth.open': clamp((read('jawOpen') - 0.035) * 1.6, 0, 1),
    'brows.left': clamp(read('browInnerUp') + read('browOuterUpLeft') - read('browDownLeft')),
    'brows.right': clamp(read('browInnerUp') + read('browOuterUpRight') - read('browDownRight')),
    'gaze.x': clamp(
      read('eyeLookOutLeft') + read('eyeLookInRight') - read('eyeLookInLeft') - read('eyeLookOutRight'),
    ),
    'gaze.y': clamp(
      read('eyeLookUpLeft') + read('eyeLookUpRight') - read('eyeLookDownLeft') - read('eyeLookDownRight'),
    ),
  }
  if ([yaw, pitch, roll].every(finite))
    Object.assign(pose, {
      'head.yaw': clamp(yaw / 0.64),
      'head.pitch': clamp(-pitch / 0.53),
      'head.roll': clamp(roll / 0.52),
    })
  return pose
}

function semanticMotion(sample: Keyframe) {
  const values: Channels = {}
  for (const [channel, q] of [
    ['head', sample.bones?.head ?? sample.bones?.neck],
    ['body', sample.bones?.spine ?? sample.bones?.hips],
  ] as const) {
    if (!q) continue
    const e = new Euler().setFromQuaternion(new Quaternion(...q), 'YXZ')
    values[channel + '.yaw'] = clamp(e.y / 0.58)
    values[channel + '.pitch'] = clamp(-e.x / 0.44)
    values[channel + '.roll'] = clamp(e.z / 0.46)
  }
  const ex = sample.expressions
  if (ex) {
    if (ex.blinkLeft !== undefined || ex.blink !== undefined)
      values['eyes.left_open'] = 1 - Math.max(ex.blinkLeft ?? 0, ex.blink ?? 0)
    if (ex.blinkRight !== undefined || ex.blink !== undefined)
      values['eyes.right_open'] = 1 - Math.max(ex.blinkRight ?? 0, ex.blink ?? 0)
    if ([ex.aa, ex.ih, ex.ou, ex.ee, ex.oh].some(finite))
      values['mouth.open'] = Math.max(ex.aa ?? 0, ex.ih ?? 0, ex.ou ?? 0, ex.ee ?? 0, ex.oh ?? 0)
    if (ex.happy !== undefined || ex.sad !== undefined) {
      values['mouth.form'] = (ex.happy ?? 0) - (ex.sad ?? 0)
      values['eyes.smile'] = ex.happy ?? 0
    }
  }
  return { ...values, ...sample.pose }
}

// Feed both the normalized pose and the mapped native parameter path.
// Live2D playback can additionally restore final post-physics controls by their original IDs.
export function drive(frame: Frame, channels: Parameter[], sample: Keyframe, native = false) {
  const pose = semanticMotion(sample)
  for (const [name, value] of Object.entries(pose)) {
    if (!keys.has(name) || !finite(value)) continue
    const [group, axis] = name.split('.')
    if (group === 'breath' || group === 'cheek') frame.pose[group] = clamp(value, 0, 1)
    else {
      const v = (frame.pose as unknown as Record<string, Channels>)[group]
      if (v && Object.hasOwn(v, axis)) v[axis] = clampPose(name, value)
    }
  }
  const values = poseValues(frame.pose)
  for (const channel of channels) {
    const exact = native ? sample.parameters?.[channel.id] : undefined
    if (!channel.writable || (!finite(exact) && !Object.hasOwn(values, channel.semantic))) continue
    const n = finite(exact)
      ? clamp(exact, channel.min, channel.max)
      : toNative(channel, values[channel.semantic])
    frame.values.set(channel.id, n)
    frame.weights.set(channel.id, 1)
  }
  frame.skeleton =
    sample.bones || sample.expressions || sample.hips
      ? { bones: sample.bones ?? {}, expressions: sample.expressions, hips: sample.hips }
      : undefined
  // Perfect Sync rigs should use tracked shapes instead of also playing the
  // fallback blink and mouth. Generic rigs still consume the semantic pose.
  frame.blendshapes = sample.expressions
  return pose
}
export function captureFrame(
  t: number,
  frame: Frame,
  channels: Parameter[],
  skeleton?: Skeleton,
  live2d = false,
  peace = false,
  drivenPose?: Channels,
): Keyframe {
  const key: Keyframe = { t, pose: {} }
  for (const [name, value] of Object.entries(poseValues(frame.pose)))
    if (finite(value)) key.pose![name] = rounded(value)
  if (live2d) {
    const parameters: Channels = {}
    let count = 0
    for (const p of channels)
      if (p.writable && safeId(p.id) && finite(p.current) && count++ < 512)
        parameters[p.id] = rounded(clamp(p.current, -100000, 100000))
    if (Object.keys(parameters).length) key.parameters = parameters
  }
  // A 2D avatar has no skeleton readback. Even a VRM may lack finger joints
  // or facial bindings. Preserve input channels absent from the rendered rig.
  const input = frame.skeleton
  if (input || skeleton || frame.blendshapes) {
    const bones: Skeleton['bones'] = {}
    let count = 0
    for (const source of [input, skeleton]) {
      if (!source) continue
      for (const [name, q] of Object.entries(source.bones)) {
        if (!safeId(name) || !q || q.length !== 4 || !q.every(finite)) continue
        const norm = Math.hypot(...q)
        if (!finite(norm) || norm < 1e-6) continue
        if (!Object.hasOwn(bones, name) && count++ >= 70) continue
        bones[name] = q.map(x => rounded(x / norm)) as Rotation
      }
    }
    if (Object.keys(bones).length) key.bones = bones
    const hips = skeleton?.hips ?? input?.hips
    if (hips?.length === 3 && hips.every(finite))
      key.hips = hips.map(x => rounded(clamp(x, -5, 5))) as Skeleton['hips']
    const expressions: Channels = {}
    count = 0
    for (const source of [input?.expressions, frame.blendshapes, skeleton?.expressions]) {
      if (!source) continue
      for (const [name, x] of Object.entries(source)) {
        if (!safeId(name) || !finite(x)) continue
        if (!Object.hasOwn(expressions, name) && count++ >= 160) continue
        expressions[name] = rounded(clamp(x, 0, 1))
      }
    }
    if (Object.keys(expressions).length) {
      key.expressions = expressions
      // Preserve native expressions for same-model playback, and carry common controls to other rigs.
      const {
        happy = 0,
        sad = 0,
        blink = 0,
        blinkLeft = 0,
        blinkRight = 0,
        aa = 0,
        ih = 0,
        ou = 0,
        ee = 0,
        oh = 0,
      } = key.expressions
      const pose = key.pose!
      if (happy - sad > Math.max(0, pose['mouth.form']) || sad - happy > Math.max(0, -pose['mouth.form']))
        pose['mouth.form'] = rounded(happy - sad)
      pose['eyes.smile'] = Math.max(pose['eyes.smile'] ?? 0, happy)
      pose['mouth.open'] = Math.max(pose['mouth.open'] ?? 0, aa, ih, ou, ee, oh)
      pose['eyes.left_open'] = rounded(Math.min(pose['eyes.left_open'] ?? 1, 1 - Math.max(blink, blinkLeft)))
      pose['eyes.right_open'] = rounded(
        Math.min(pose['eyes.right_open'] ?? 1, 1 - Math.max(blink, blinkRight)),
      )
    }
  }
  // Native readback can clamp a turn or average a wink into one combined
  // blink. Preserve the original driver for replay on a more expressive rig.
  for (const [name, value] of Object.entries(drivenPose ?? {}))
    if (keys.has(name) && finite(value)) key.pose![name] = rounded(clampPose(name, value))
  if (peace) key.peace = true
  return key
}
