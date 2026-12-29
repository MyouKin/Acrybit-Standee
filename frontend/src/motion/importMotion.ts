import { Euler, LoadingManager, Quaternion, type Interpolant, type KeyframeTrack } from 'three'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMAnimationLoaderPlugin, type VRMAnimation } from '@pixiv/three-vrm-animation'
import { glbDocument } from '../avatar/glb'
import {
  checkClip,
  maxBytes,
  maxDuration,
  type Keyframe,
  type PerformanceClip,
  type Rotation,
} from './performance'
import { clamp } from './pose'

const aliases: Record<string, string> = Object.create(null)
for (const [bone, names] of Object.entries({
  hips: 'hip pelvis root',
  spine: 'spine0 lowerback abdomen',
  chest: 'spine1 midback thorax',
  upperChest: 'spine2 spine3 upperback',
  neck: 'neck1 lowerneck',
  head: 'head1',
}))
  for (const name of [bone.toLowerCase(), ...names.split(' ')]) aliases[name] = bone
for (const side of ['left', 'right']) {
  for (const [part, names] of Object.entries({
    Shoulder: 'collar clavicle',
    UpperArm: 'arm humerus shldr',
    LowerArm: 'forearm elbow radius',
    Hand: 'wrist',
    UpperLeg: 'upleg thigh hip femur',
    LowerLeg: 'leg knee shin tibia',
    Foot: 'ankle',
    Toes: 'toebase toe',
  }))
    for (const name of [part.toLowerCase(), ...names.split(' ')]) {
      aliases[side + name] = aliases[side[0] + name] = aliases[name + side[0]] = side + part
    }
  for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
    const joints =
      finger === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal']
    joints.forEach((joint, i) => {
      const bone = side + finger + joint
      aliases[bone.toLowerCase()] = aliases[
        side + 'hand' + (finger === 'Little' ? 'pinky' : finger.toLowerCase()) + (i + 1)
      ] = bone
    })
  }
}
export function bvhBone(name: string) {
  return aliases[
    name
      .toLowerCase()
      .replace(/^.*:|^mixamorig\d*/, '')
      .replace(/[^a-z0-9]/g, '')
  ]
}

class Tracks {
  rotations = new Map<string, KeyframeTrack>()
  expressions = new Map<string, KeyframeTrack>()
  hips?: KeyframeTrack
  gaze?: KeyframeTrack
  scale = 1
  read(name: string, source: 'bvh' | 'vrma', duration: number) {
    const ms = Math.round(duration * 1000)
    if (
      !Number.isFinite(ms) ||
      ms < 1 ||
      ms > maxDuration ||
      (!this.rotations.size && !this.expressions.size && !this.gaze && !this.hips)
    )
      throw Error('没有匹配的人形动作，或动作超过 120 秒')
    const interpolate = (track: KeyframeTrack) => {
      if (!track.validate()) throw Error('动作包含无效关键帧')
      return (track as KeyframeTrack & { createInterpolant(): Interpolant }).createInterpolant()
    }
    const bones = [...this.rotations].map(([id, tr]) => [id, interpolate(tr)] as const)
    const faces = [...this.expressions].map(([id, tr]) => [id, interpolate(tr)] as const)
    const hips = this.hips && interpolate(this.hips)
    const gaze = this.gaze && interpolate(this.gaze)
    const angle = new Euler()
    const origin = hips ? (Array.from(hips.evaluate(0)) as number[]) : []
    const frames: Keyframe[] = []
    const count = Math.ceil(ms * 0.03)
    const r = (v: number) => Math.round(v * 100000) / 100000
    const q = new Quaternion()
    for (let i = 0; i <= count; i++) {
      const t = Math.round((i * ms) / count),
        sec = t / 1000
      const frame: Keyframe = { t }
      if (bones.length) {
        frame.bones = {}
        for (const [id, tr] of bones)
          frame.bones[id] = q.fromArray(tr.evaluate(sec)).normalize().toArray().map(r) as Rotation
      }
      if (faces.length) {
        frame.expressions = {}
        for (const [id, tr] of faces) frame.expressions[id] = r(clamp(tr.evaluate(sec)[0], 0, 1))
      }
      if (gaze) {
        angle.setFromQuaternion(q.fromArray(gaze.evaluate(sec)).normalize(), 'YXZ')
        frame.pose = { 'gaze.x': r(clamp(angle.y / 0.17)), 'gaze.y': r(clamp(-angle.x / 0.12)) }
      }
      if (hips) {
        if (!frame.bones && !frame.pose && !frame.expressions) frame.bones = { hips: [0, 0, 0, 1] }
        const v = hips.evaluate(sec)
        frame.hips = origin.map((x, j) => r(clamp((v[j] - x) * this.scale, -5, 5))) as Keyframe['hips']
      }
      frames.push(frame)
    }
    return checkClip({ format: 'acrybit.motion/1', name, source, frames })
  }
}

export function importBvh(text: string, name: string) {
  const header = /^MOTION\s+Frames:\s+(\d+)\s+Frame\s+Time:\s+([\d.e+-]+)\s*$/im.exec(text)
  if (!header || header.index > 150000 || !text.trimStart().startsWith('HIERARCHY'))
    throw Error('BVH 缺少运动时间或骨架')
  const skeleton = text.slice(0, header.index)
  const nodes = skeleton.match(/{/g)?.length ?? 0
  const channels = [...skeleton.matchAll(/CHANNELS\s+(\d+)/gi)].reduce((n, m) => n + Number(m[1]), 0)
  const frames = Number(header[1]),
    step = Number(header[2])
  if (
    !nodes ||
    nodes > 256 ||
    nodes !== skeleton.match(/}/g)?.length ||
    channels < 3 ||
    channels > 1024 ||
    frames < 2 ||
    frames > 18000 ||
    frames * nodes > 600000 ||
    frames * channels > 2400000 ||
    !Number.isFinite(step) ||
    step <= 0 ||
    step * (frames - 1) > 120.001
  )
    throw Error('请截取不超过两分钟的单人 BVH 动作')
  const numbers = text
    .slice(header.index + header[0].length)
    .trim()
    .split(/[\r\n]+/)
  if (
    numbers.length !== frames ||
    numbers.some(line => line.length > 65536 || line.trim().split(/\s+/).length !== channels)
  )
    throw Error('BVH 帧数或通道不匹配')
  const data = new BVHLoader().parse(text)
  const tracks = new Tracks()
  for (const tr of data.clip.tracks) {
    const dot = tr.name.lastIndexOf('.'),
      id = bvhBone(tr.name.slice(0, dot))
    if (!id) continue
    if (tr.name.endsWith('.quaternion')) tracks.rotations.set(id, tr)
    else if (id === 'hips') tracks.hips = tr
  }
  // Normalize the source length unit using the leg length. Keep relative motion only.
  const legs = data.skeleton.bones.filter(b => ['leftLowerLeg', 'leftFoot'].includes(bvhBone(b.name)))
  const len = legs.reduce((s, b) => s + b.position.length(), 0)
  tracks.scale = len > 0.0001 ? 0.8 / len : 1
  return tracks.read(name, 'bvh', data.clip.duration)
}

export async function importVrma(buffer: ArrayBuffer, name: string) {
  const doc = glbDocument(buffer, true)
  if (doc.animations?.length !== 1 || doc.animations[0].channels?.length > 240 || doc.nodes?.length > 512)
    throw Error('请选择只包含一个人形动作的 VRMA')
  const manager = new LoadingManager()
  manager.setURLModifier(() => {
    throw Error('不能引用其他文件')
  })
  const loader = new GLTFLoader(manager)
  loader.register(parser => new VRMAnimationLoaderPlugin(parser))
  const gltf = await loader.parseAsync(buffer, '')
  const a = gltf.userData.vrmAnimations?.[0] as VRMAnimation | undefined
  if (!a) throw Error('没有读到 VRMA 动作')
  const tracks = new Tracks()
  for (const [id, track] of a.humanoidTracks.rotation) tracks.rotations.set(id, track)
  for (const group of [a.expressionTracks.preset, a.expressionTracks.custom])
    for (const [id, track] of group) if (id !== '__proto__') tracks.expressions.set(id, track)
  tracks.hips = a.humanoidTracks.translation.get('hips')
  tracks.gaze = a.lookAtTrack ?? undefined
  return tracks.read(name, 'vrma', a.duration)
}

export async function importMotion(file: File): Promise<PerformanceClip> {
  if (!file.size || file.size > 32 * 1024 ** 2) throw Error('动作文件需小于 32 MiB')
  const name =
    file.name
      .replace(/\.[^.]*$/, '')
      .trim()
      .slice(0, 64) || '新动作'
  if (/\.bvh$/i.test(file.name)) return importBvh(await file.text(), name)
  if (/\.vrma$/i.test(file.name)) return importVrma(await file.arrayBuffer(), name)
  if (!/\.(acrymotion|json)$/i.test(file.name) || file.size > maxBytes)
    throw Error('请选择 Acrybit、BVH 或 VRMA 动作')
  return checkClip(JSON.parse(await file.text()))
}
