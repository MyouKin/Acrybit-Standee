import {
  AnimationClip,
  Group,
  QuaternionKeyframeTrack,
  Scene,
  VectorKeyframeTrack,
  type KeyframeTrack,
} from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import {
  checkClip,
  drive,
  duration,
  maxBytes,
  rotation,
  type PerformanceClip,
  type Rotation,
} from './performance'
import { poseHumanoid } from './humanoid'
import { FacialRig } from './expressions'
import { neutral } from './pose'
import type { Frame } from './controller'

// A generic, metre-scale T-pose is deliberately built from scratch. No loaded scene,
// user mesh, model metadata, material, spring parameters or texture is reachable here.
function rig(scene: Scene) {
  const bones = new Map<string, Group>()
  function add(name: string, parent: Group | Scene, x: number, y: number, z = 0) {
    const node = new Group()
    node.name = name
    node.position.set(x, y, z)
    parent.add(node)
    bones.set(name, node)
    return node
  }
  const pelvis = add('hips', scene, 0, 1)
  const spine = add('spine', pelvis, 0, 0.1)
  const chest = add('chest', spine, 0, 0.17)
  const upper = add('upperChest', chest, 0, 0.13)
  const head = add('head', add('neck', upper, 0, 0.12), 0, 0.1)
  add('jaw', head, 0, -0.03, 0.075)
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? 1 : -1
    const thigh = add(side + 'UpperLeg', pelvis, s * 0.09, -0.06)
    const knee = add(side + 'LowerLeg', thigh, 0, -0.43)
    const foot = add(side + 'Foot', knee, 0, -0.43)
    add(side + 'Toes', foot, 0, -0.06, 0.12)
    const shoulder = add(side + 'Shoulder', upper, s * 0.07, 0.028)
    const arm = add(side + 'UpperArm', shoulder, s * 0.11, 0)
    const elbow = add(side + 'LowerArm', arm, s * 0.28, 0)
    const hand = add(side + 'Hand', elbow, s * 0.26, 0)
    for (const [i, finger] of ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].entries()) {
      const parts = i ? ['Proximal', 'Intermediate', 'Distal'] : ['Metacarpal', 'Proximal', 'Distal']
      let parent = hand
      for (const [j, part] of parts.entries()) {
        const x = j ? 0.03 : i ? 0.085 : 0.035,
          z = j ? (i ? 0 : 0.016) : 0.048 - 0.02 * i
        parent = add(side + finger + part, parent, s * x, 0, z)
      }
    }
  }
  return bones
}

const presetNames = [
  'neutral',
  'happy',
  'angry',
  'sad',
  'relaxed',
  'surprised',
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
  'blink',
  'blinkLeft',
  'blinkRight',
  'lookUp',
  'lookDown',
  'lookLeft',
  'lookRight',
]
const presetFace = new FacialRig(presetNames)
const identity: Rotation = [0, 0, 0, 1]

export async function exportVrma(clip: PerformanceClip) {
  const { frames } = checkClip(clip)
  const scene = new Scene()
  const bones = rig(scene)
  const boneTracks = new Map<string, Float32Array>()
  const expressionTracks = new Map<string, Float32Array>()
  const length = frames.length
  const times = Float32Array.from(frames, f => f.t / 1000)
  const hips = new Float32Array(length * 3)
  const look = new Float32Array(length * 4)
  const frame: Frame = { pose: neutral(), values: new Map(), weights: new Map(), physics: false }
  for (const [i, key] of frames.entries()) {
    frame.pose = neutral()
    drive(frame, [], key)
    const p = frame.pose
    const fallback: Record<string, Rotation> = {}
    poseHumanoid(
      p,
      key.t / 1000,
      (name, x, y, z) => {
        fallback[name] = rotation(x, y, z)
      },
      key.bones,
    )
    for (const name of bones.keys()) {
      const q = key.bones?.[name] ?? fallback[name] ?? identity
      let track = boneTracks.get(name)
      if (!track) {
        track = new Float32Array(length * 4)
        boneTracks.set(name, track)
      }
      const scale = 1 / Math.hypot(...q)
      const offset = 4 * i
      let sign = 1
      if (i > 0 && q.reduce((v, r, j) => v + r * track![offset + j - 4], 0) < 0) sign = -1
      for (let j = 0; j < 4; j++) track[offset + j] = q[j] * scale * sign
    }
    const [x, y, z] = key.hips ?? [0, 0, 0]
    hips.set([x, y + 1, z], i * 3)
    look.set(key.bones?.leftEye ?? fallback.leftEye ?? identity, i * 4)
    // Camera blendshapes are custom VRMA tracks. Retain them and fill missing
    // preset channels so a rig without Perfect Sync still moves its eyes and mouth.
    const authored = key.expressions
    const expr = { ...presetFace.map(p), ...authored }
    if (authored) {
      if (authored.aa === undefined && (authored.ih || authored.ou || authored.ee || authored.oh))
        delete expr.aa
      if (authored.blink) {
        delete expr.blinkLeft
        delete expr.blinkRight
      }
    }
    for (const [name, value] of Object.entries(expr)) {
      if (!value) continue
      let track = expressionTracks.get(name)
      if (!track) {
        if (expressionTracks.size >= 160) throw Error('VRMA 最多导出 160 个表情通道')
        track = new Float32Array(length * 3)
        expressionTracks.set(name, track)
      }
      track[i * 3] = value
    }
  }

  const tracks: KeyframeTrack[] = []
  for (const [name, values] of boneTracks) {
    if (!values.some((v, i) => i % 4 !== 3 && Math.abs(v) > 0.00001)) continue
    tracks.push(new QuaternionKeyframeTrack(name + '.quaternion', times.slice(), values).optimize())
  }
  tracks.push(new VectorKeyframeTrack('hips.position', times.slice(), hips).optimize())
  const gaze = new Group()
  gaze.name = 'Gaze'
  scene.add(gaze)
  tracks.push(new QuaternionKeyframeTrack('Gaze.quaternion', times.slice(), look).optimize())
  const names = new Map<string, string>()
  for (const [name, values] of expressionTracks) {
    const node = new Group()
    node.name = 'Face_' + names.size
    names.set(name, node.name)
    scene.add(node)
    tracks.push(new VectorKeyframeTrack(node.name + '.position', times.slice(), values).optimize())
  }
  const exporter = new GLTFExporter()
  exporter.register(writer => ({
    afterParse() {
      // The extension uses exported glTF node indices, never Three object IDs.
      const { json } = writer as unknown as {
        json: { nodes: { name: string }[]; extensions?: Record<string, unknown> }
      }
      const map = new Map(json.nodes.map((node, i) => [node.name, i]))
      function ref(name: string) {
        const node = map.get(name)
        if (node === undefined) throw Error('骨架导出不完整')
        return { node }
      }
      const humanBones = Object.fromEntries([...bones.keys()].map(id => [id, ref(id)]))
      const expressions: Record<string, Record<string, { node: number }>> = {}
      for (const [name, id] of names) {
        const kind = presetNames.includes(name) ? 'preset' : 'custom'
        ;(expressions[kind] ??= Object.create(null))[name] = ref(id)
      }
      const extension = 'VRMC_vrm_animation'
      writer.extensionsUsed[extension] = true
      json.extensions = {
        ...json.extensions,
        [extension]: {
          specVersion: '1.0',
          humanoid: { humanBones },
          lookAt: ref(gaze.name),
          ...(names.size ? { expressions } : {}),
        },
      }
    },
  }))
  const result = await exporter.parseAsync(scene, {
    binary: true,
    trs: true,
    animations: [new AnimationClip(clip.name, duration(clip) / 1000, tracks)],
  })
  if (!(result instanceof ArrayBuffer) || result.byteLength > maxBytes)
    throw Error('VRMA 超过 24 MiB，请缩短时长')
  return result
}
