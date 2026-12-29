import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector3, Quaternion } from 'three'
import { neutral } from '../src/motion/pose'
import { FacialRig } from '../src/motion/expressions'
import { PerformanceDirector } from '../src/app/director'
import { BodyTracker } from '../src/camera/body'
import { CameraSampler } from '../src/camera/sampler'
import { poseHumanoid } from '../src/motion/humanoid'
import { VmcInput } from '../src/network/vmc'
import { exportVrma } from '../src/motion/exportVrma'
import { headHands } from '../src/motion/vr'
import { cameraBones, solveBody } from '../src/motion/tracking'
import { importBvh, importVrma, bvhBone } from '../src/motion/importMotion'
import { preset, presets } from '../src/motion/presets'
import {
  checkClip,
  drive,
  encodeClip,
  facePose,
  rotation,
  sampleClip,
  captureFrame,
  storedFrameBytes,
  type Skeleton,
  type Rotation,
} from '../src/motion/performance'
import type { Frame } from '../src/motion/controller'
import type { Scene } from '../src/compositor/scene'
import type { Avatar } from '../src/avatar/avatar'
import type { Parameter } from '../src/network/types'

const frame = (): Frame => ({ pose: neutral(), weights: new Map(), values: new Map(), physics: true })
const param: Parameter = {
  id: 'HeadX',
  writable: true,
  min: -35,
  max: 35,
  current: 4.52,
  default: 0,
  semantic: 'head.yaw',
}
const approx = (a: number, b: number, e = 0.0001) => assert.ok(Math.abs(a - b) < e, [a, b].join(' != '))

test('restores post-physics Live2D values, held gesture and source-neutral head motion', () => {
  const director = new PerformanceDirector({} as Scene, assert.fail, () => {})
  director.character('live2d')
  director.start()
  const f = frame()
  for (let i = 0; i <= 120; i++) {
    f.pose.head.yaw = i / 120
    director.after((i * 1000) / 60, f, [param], {} as Avatar, i >= 60)
  }
  director.end()
  const clip = checkClip(JSON.parse(encodeClip(director.current())))
  assert.equal(clip.frames.length, 61)
  assert.equal(clip.frames.at(-1)?.t, 2000)
  assert.equal(clip.frames[0].peace, undefined)
  assert.ok(clip.frames.at(-1)?.peace)
  director.seek(1100)
  const replay = frame()
  assert.equal(director.before(2100, replay, [param]), true)
  assert.equal(replay.restored?.HeadX, 4.52)
  director.character('vrm')
  const other = frame()
  director.before(2300, other, [param])
  assert.equal(other.restored, undefined)
  approx(other.pose.head.yaw, 0.55, 0.002)
  director.state.loop = true
  director.state.speed = 2
  director.play()
  director.before(3000, frame(), [])
  director.before(3600, frame(), [])
  approx(director.state.position, 300)
  director.stop()
  const saved = director.current()
  director.load(clip, true)
  director.markSaved(saved)
  assert.ok(director.state.dirty, 'late saves must not mark a same-name replacement as stored')
  director.markSaved(director.current())
  assert.ok(!director.state.dirty)
  director.dispose()
})

test('motion files are purely numeric and rotations interpolate on the shortest arc', () => {
  for (const name of presets) checkClip(JSON.parse(encodeClip(preset(name))))
  const sample = checkClip({
    format: 'acrybit.motion/1',
    name: '测试',
    source: 'vrm',
    frames: [
      { t: 0, bones: { head: rotation(0, 0.1, 0) }, expressions: { happy: 0.4 }, hips: [0, 0, 0] },
      {
        t: 1000,
        bones: { head: rotation(0, 0.48, 0).map(v => -v) },
        expressions: { happy: 1 },
        hips: [0.5, 0.1, 0],
      },
    ],
  })
  const key = sampleClip(sample, 500)
  approx(Math.hypot(...key.bones!.head), 1)
  approx(key.hips![0], 0.25)
  const picture = frame()
  drive(picture, [param], key)
  approx(picture.pose.head.yaw, 0.5)
  approx(picture.pose.mouth.form, 0.7)
  approx(picture.values.get('HeadX')!, 17.5)
  for (const patch of [
    { t: -1 },
    { t: 0 },
    { t: 120001 },
    { parameters: { constructor: 1 } },
    { pose: { oops: 0 } },
    { url: 'bad' },
    { bones: { head: [0, 0, 0, 0] } },
  ]) {
    assert.throws(() =>
      checkClip({ ...sample, frames: [sample.frames[0], { ...sample.frames[1], ...patch }] }),
    )
  }
})

test('Live2D records camera fingers, fine face controls and the unclamped driver pose for VRM', t => {
  const scene = {
    tracking: true,
    frontVideo: {},
    settings: { orientation: {} },
    tracker: {
      recent: () => ({ head: [0.32, 0, 0], expressions: { jawOpen: 0.35, eyeBlinkLeft: 0.76 } }),
    },
  } as unknown as Scene
  const director = new PerformanceDirector(scene, assert.fail, () => {})
  const finger = rotation(0, 0, 0.7)
  t.mock.method(BodyTracker.prototype, 'sample', () => ({ bones: { rightIndexProximal: finger } }))
  director.state.fingers = true
  director.character('live2d')
  assert.ok(director.state.fingers)
  director.state.source = 'camera'
  director.start()
  for (const now of [0, 31, 68, 99]) {
    const f = frame()
    director.before(now, f, [param])
    f.pose.head.yaw = 0.13 // Simulate a bound model clamping the control on readback.
    director.after(now, f, [param], {} as Avatar, false)
  }
  director.end()
  const clip = checkClip(JSON.parse(encodeClip(director.current())))
  assert.deepEqual(
    clip.frames.map(f => f.t),
    [0, 31, 68, 99],
  )
  assert.equal(clip.frames[0].parameters?.HeadX, 4.52)
  director.idle()
  director.character('vrm')
  director.seek(50)
  const replay = frame()
  director.before(200, replay, [])
  approx(replay.pose.head.yaw, 0.5)
  approx(replay.skeleton!.bones.rightIndexProximal[2], finger[2])
  assert.equal(replay.skeleton!.bones.leftIndexProximal, undefined)
  const weights = new FacialRig(['EyeBlinkLeft', 'JawOpen', 'aa', 'blink']).map(
    replay.pose,
    replay.blendshapes,
    replay.skeleton?.expressions,
  )
  assert.deepEqual({ ...weights }, { EyeBlinkLeft: 0.76, JawOpen: 0.35 })
  director.stop()
  director.before(300, replay, [])
  assert.equal(replay.skeleton, undefined)
  assert.equal(replay.blendshapes, undefined)
  assert.ok(!replay.playback)
  director.dispose()
})

test('partial VMC and headset inputs retain valid joints and do not stick after signal loss', t => {
  const hand = headHands({
    head: { position: [0, 1.5, 0], rotation: [0, 0, 0, 1] },
    left: { position: [0.41, 1.55, 0.23], rotation: [0, 0, 0, 1], grip: 0.5 },
  })
  const input: Skeleton = {
    ...hand,
    expressions: { happy: 0.7 },
    hips: [0.08, 0, -0.12],
  }
  const director = new PerformanceDirector({} as Scene, assert.fail, () => {})
  t.mock.method(VmcInput.prototype, 'sample', (now: number) => (now < 60 ? input : undefined))
  director.character('live2d')
  director.state.source = 'vmc'
  director.start()
  const f = frame()
  for (const now of [0, 33, 66, 100]) {
    director.before(now, f, [])
    director.after(now, f, [], {} as Avatar, false)
  }
  director.end()
  const clip = director.current()
  const first = sampleClip(clip, 15)
  assert.deepEqual(first.hips, input.hips)
  assert.equal(first.expressions?.happy, 0.7)
  approx(first.bones!.leftIndexProximal[2], hand.bones.leftIndexProximal[2])
  const missing = sampleClip(clip, 82)
  assert.equal(missing.bones, undefined)
  assert.equal(missing.expressions, undefined)
  assert.equal(missing.hips, undefined)
  // A VRM without fingers still records the incoming joints and its own expression.
  drive(f, [], first)
  const key = captureFrame(0, f, [], {
    bones: { head: rotation(0, 0.5, 0), leftIndexProximal: [0, 0, 0, 0] },
    expressions: { relaxed: 0.45 },
  })
  approx(key.bones!.head[1], Math.sin(0.25))
  approx(key.bones!.leftIndexProximal[2], hand.bones.leftIndexProximal[2])
  assert.deepEqual(key.expressions, { happy: 0.7, relaxed: 0.45 })
  director.dispose()
})

test('motion byte budget accounts for UTF-8 and the library decimal expansion of neutral values', () => {
  const key = { t: 0, bones: { head: [0, 0, 0, 1] as Rotation }, parameters: { 嘴: 0, 笑: 1 } }
  const stored = '{"t":0,"bones":{"head":[0.0,0.0,0.0,1.0]},"parameters":{"嘴":0.0,"笑":1.0}}'
  assert.ok(storedFrameBytes(key) >= Buffer.byteLength(stored) + 1)
})

test('maps camera blinks, jaw and smile without doubling Perfect Sync controls', () => {
  const expressions = {
    eyeBlinkLeft: 0.8,
    eyeBlinkRight: 0.2,
    jawOpen: 0.73,
    mouthSmileLeft: 0.3,
    mouthSmileRight: 0.5,
  }
  const pose = facePose({
    expressions,
    head: [0.12, 0, 0.3],
    landmarks: 478,
    x: 0.5,
    y: 0.5,
    span: 0.2,
    aspect: 1,
    present: true,
  })
  const f = frame()
  drive(f, [param], { t: 0, pose })
  assert.equal(f.pose.eyes.left_open, 0)
  const perfect = new FacialRig([
    'JawOpen',
    'MouthSmileLeft',
    'MouthSmileRight',
    'EyeBlinkLeft',
    'EyeBlinkRight',
    'blink',
    'aa',
    'happy',
  ])
  const weights = perfect.map(f.pose, expressions)
  assert.deepEqual(
    { ...weights },
    { EyeBlinkLeft: 0.8, EyeBlinkRight: 0.2, JawOpen: 0.73, MouthSmileLeft: 0.3, MouthSmileRight: 0.5 },
  )
  const fallback = new FacialRig(['blink', 'aa', 'happy']).map(f.pose, expressions)
  assert.ok(fallback.blink > 0 && fallback.aa > 0.9 && fallback.happy > 0.4)

  // Record with a single-blink VRM. A Live2D or Perfect Sync replay should
  // recover the original asymmetric wink, not the generic model's average.
  const live = frame()
  const driven = drive(live, [], { t: 0, pose, expressions })
  const key = captureFrame(0, live, [], { bones: {}, expressions: fallback }, false, false, driven)
  const replay = frame()
  const eye = { ...param, id: 'ParamEyeROpen', semantic: 'eyes.right_open', min: 0, max: 1, default: 1 }
  drive(replay, [eye], key)
  approx(replay.values.get(eye.id)!, f.pose.eyes.right_open)
  assert.deepEqual(
    { ...perfect.map(replay.pose, replay.blendshapes, replay.skeleton?.expressions) },
    { ...weights },
  )
  // A rig with native shapes also reports its inactive preset sliders as zero.
  const reverse = { ...expressions, aa: 0, happy: 0, blink: 0 }
  const generic = new FacialRig(['aa', 'happy', 'blink'])
  assert.deepEqual(generic.map(replay.pose, reverse, reverse), generic.map(replay.pose, expressions))
})

test('headset and landmark inputs produce local arm rotations and ignore missing observations', () => {
  const q: Rotation = [0, 0, 0, 1]
  const { bones } = headHands({
    head: { position: [0, 1.5, 0], rotation: q },
    right: { position: [-0.43, 1.5, 0.23], rotation: q, grip: 0.99 },
  })
  assert.ok(bones.rightIndexProximal && !bones.leftUpperArm)
  const upper = new Quaternion(...bones.rightUpperArm)
  const lower = upper.clone().multiply(new Quaternion(...bones.rightLowerArm))
  const reach = new Vector3(-0.285, 0, 0)
    .applyQuaternion(upper)
    .add(new Vector3(-0.26, 0, 0).applyQuaternion(lower))
  approx(reach.x, -0.26)
  approx(reach.y, 0.19)
  approx(reach.z, 0.255)
  const points = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 }))
  assert.equal(solveBody(points), undefined)
  for (const [i, x, y] of [
    [11, 0.2, 0],
    [12, -0.2, 0],
    [13, 0.2, -0.25],
    [15, 0.2, -0.42],
  ])
    points[i] = { x, y, z: 0, visibility: 1 }
  const tracked = solveBody(points)!
  assert.ok(tracked.bones.leftUpperArm && !tracked.bones.rightUpperArm)
  approx(new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...tracked.bones.leftUpperArm)).y, 1)

  // Turning the torso must not turn the head a second time.
  const pose = { 'head.yaw': 0.5, 'head.pitch': 0, 'head.roll': 0 }
  const body = { bones: { spine: rotation(0, 0.24, 0) } }
  const input = cameraBones(body, pose)!
  const f = frame()
  drive(f, [param], { t: 0, ...input, pose })
  approx(f.values.get('HeadX')!, 17.5)
  const local = new Quaternion(...input.bones.spine).multiply(new Quaternion(...input.bones.head))
  approx(local.angleTo(new Quaternion(...rotation(0, 0.29, 0))), 0)
  const fallback = new Set<string>()
  poseHumanoid(f.pose, 1, name => fallback.add(name), input.bones)
  assert.ok(!fallback.has('hips') && !fallback.has('neck'))
})

test('camera workers only consume fresh frames, skip pending input and back off under load', async t => {
  let clock = 0
  t.mock.method(performance, 'now', () => clock)
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async () => ({ close() {} }),
  })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'createImageBitmap', descriptor)
    else Reflect.deleteProperty(globalThis, 'createImageBitmap')
  })
  const sent: number[] = []
  const worker = {
    terminate() {},
    postMessage(packet: { t?: number }) {
      if (packet.t !== undefined) sent.push(packet.t)
    },
  } as unknown as Worker
  const reply = (data: object) => worker.onmessage!({ data } as MessageEvent)
  const sample = new CameraSampler(480, 33)
  sample.start(worker, undefined, () => {}, assert.fail)
  const webcam = { videoWidth: 640, videoHeight: 480, readyState: 4, currentTime: 0 } as HTMLVideoElement
  const detect = (time: number) =>
    sample.detect(webcam, (clock = time), { angle: 0, mirror: false, flip: false })
  await detect(0)
  reply({ ready: true })
  await detect(33)
  webcam.currentTime += 0.033
  await detect(66)
  clock = 133
  reply({ present: true })
  await detect(135)
  await detect(201)
  clock = 205
  reply({ present: true })
  await detect(440)
  assert.deepEqual(sent, [33, 201])
  sample.stop()
})

test('BVH motion dataset import reads timed joints, removes world offset and bounds oversized takes', () => {
  const bvh = [
    'HIERARCHY',
    'ROOT Hips',
    '{',
    'OFFSET 0 95 0',
    'CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
    'JOINT LeftArm',
    '{',
    'OFFSET 0.2 0 0',
    'CHANNELS 3 Zrotation Xrotation Yrotation',
    'End Site',
    '{',
    'OFFSET 0.3 0 0',
    '}',
    '}',
    '}',
    'MOTION',
    'Frames: 2',
    'Frame Time: 0.5',
    '20 2 0 0 0 0 0 0 0',
    '20.25 2 0 0 0 0 45 0 0',
  ].join('\n')
  assert.equal(bvhBone('mixamorig:LeftForeArm'), 'leftLowerArm')
  const motion = importBvh(bvh, 'sample')
  assert.equal(motion.frames.length, 16)
  assert.equal(motion.frames[0].hips?.[0], 0)
  approx(motion.frames.at(-1)!.hips![0], 0.25)
  approx(motion.frames.at(-1)!.bones!.leftUpperArm[2], Math.sin(Math.PI / 8))
  assert.throws(() => importBvh(bvh.replace('Frames: 2', 'Frames: 23456789'), 'large'))
})

function vrma(external = false) {
  const values = new Float32Array([0, 1, 0, 0, 0, 1, ...rotation(0.4, 0, 0)])
  const ext = 'VRMC_vrm_animation'
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    extensionsUsed: [ext],
    extensions: {
      [ext]: { specVersion: '1.0', humanoid: { humanBones: { hips: { node: 0 }, head: { node: 1 } } } },
    },
    nodes: [
      { name: 'hips', translation: [0, 1, 0], children: [1] },
      { name: 'head', translation: [0, 0.52, 0] },
    ],
    buffers: [{ byteLength: values.byteLength, ...(external ? { uri: 'out.bin' } : {}) }],
    bufferViews: [
      { buffer: 0, byteLength: 8 },
      { buffer: 0, byteOffset: 8, byteLength: 32 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 1, componentType: 5126, count: 2, type: 'VEC4' },
    ],
    animations: [
      {
        samplers: [{ input: 0, output: 1, interpolation: 'LINEAR' }],
        channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }],
      },
    ],
  }
  const text = JSON.stringify(doc)
  const data = new TextEncoder().encode(text.padEnd(Math.ceil(text.length / 4) * 4))
  const buffer = new ArrayBuffer(data.length + values.byteLength + 28)
  new Uint32Array(buffer, 0, 5).set([0x46546c67, 2, buffer.byteLength, data.length, 0x4e4f534a])
  new Uint8Array(buffer, 20, data.length).set(data)
  new Uint32Array(buffer, 20 + data.length, 2).set([values.byteLength, 0x004e4942])
  new Float32Array(buffer, 28 + data.length).set(values)
  return buffer
}
test('self-contained VRMA imports via the VRM animation plugin and rejects linked buffers', async () => {
  const motion = await importVrma(vrma(), 'nod')
  assert.equal(motion.frames.length, 31)
  approx(motion.frames[15].bones!.head[0], Math.sin(0.1))
  await assert.rejects(importVrma(vrma(true), 'external'))
})

test('VRMA roundtrip retains custom mouth shapes, preset fallback and finger joints', async t => {
  // Three's binary GLTF exporter uses just the FileReader ArrayBuffer callback.
  if (!globalThis.FileReader) {
    class BinaryReader {
      result?: ArrayBuffer
      onloadend?: () => void
      async readAsArrayBuffer(blob: Blob) {
        this.result = await blob.arrayBuffer()
        this.onloadend?.()
      }
    }
    Object.defineProperty(globalThis, 'FileReader', { value: BinaryReader, configurable: true })
    t.after(() => {
      Reflect.deleteProperty(globalThis, 'FileReader')
    })
  }
  const data = await exportVrma({
    format: 'acrybit.motion/1',
    source: 'live2d',
    name: 'finger',
    frames: [0, 500].map(t => ({
      t,
      pose: { 'mouth.open': 0.6, 'eyes.left_open': 0.25 },
      expressions: { jawOpen: 0.42 },
      bones: { rightIndexProximal: rotation(0, 0, 0.73) },
    })),
  })
  const clip = await importVrma(data, 'finger')
  const key = clip.frames[0]
  approx(key.expressions!.jawOpen, 0.42)
  approx(key.expressions!.aa, 0.6)
  approx(key.expressions!.blinkLeft, 0.75)
  approx(key.bones!.rightIndexProximal[2], Math.sin(0.73 / 2))
})

test('P4 direct foreground preserves transparent runs, JPEG offset, network order and CRC', async () => {
  const { bleed, packMask, foregroundPacket } = await import('../src/display/p4Wire')
  const { crc32 } = await import('node:zlib')
  const pixels = new Uint8ClampedArray(320 * 480 * 4)
  pixels.set([90, 160, 212, 255], 320 * 4)
  const mask = packMask(pixels)
  const runs = new DataView(mask.buffer, mask.byteOffset, mask.length)
  const alpha: number[] = []
  for (let offset = 0; offset < mask.length; offset += 2) {
    const bits = runs.getUint16(offset)
    alpha.push(...Array(1 + (bits & 4095)).fill(bits >>> 12))
  }
  assert.equal(alpha.length, 320 * 480)
  assert.equal(alpha[320], 15)
  assert.equal(
    alpha.reduce((a, b) => a + b, 0),
    15,
  )
  bleed(pixels, new Uint8Array(320 * 480))
  assert.deepEqual([...pixels.slice(0, 4)], [90, 160, 212, 255])
  assert.deepEqual([...pixels.slice(319 * 4, 320 * 4)], [0, 0, 0, 255])
  const data = foregroundPacket(Uint8Array.of(255, 216, 255, 217), new Uint8Array(468), mask, 15, 5)
  const header = new DataView(data.buffer)
  assert.equal(header.getUint32(0), 0x41435259)
  assert.equal(header.getUint32(8), 15)
  assert.equal(header.getUint16(12), 320)
  assert.equal(header.getUint16(14), 480)
  assert.equal(header.getUint32(500), mask.length)
  assert.equal(header.getUint32(data.length - 4), crc32(data.subarray(0, -4)))
  for (let i = 0; i < pixels.length; i += 8) pixels[i + 3] = 0
  const dense = packMask(pixels)
  assert.equal(dense.length, (320 * 480) / 2)
  assert.ok(dense.every(byte => byte === 15))
})

test('P4 ACRT tracks previous sent pixels, separate tile order and transparent deltas', async () => {
  const { TileEncoder, tilePacket } = await import('../src/display/p4Tiles')
  const { crc32 } = await import('node:zlib')
  const encoder = new TileEncoder(),
    dist = new Uint8Array(320 * 480)
  const frame = new Uint8ClampedArray(320 * 480 * 4)
  const next = (time: number) => encoder.encode(frame.slice(), dist, time)
  const first = next(0)
  assert.equal(first.rows, 480)
  assert.ok(first.flags.every(v => v === 255))
  frame[0] = 255 // hidden RGB
  const idle = next(40)
  const data = tilePacket(new Uint8Array(), new Uint8Array(468), idle.mask, idle.flags, 0x12345678)
  assert.equal(data.length, 564)
  assert.equal(new DataView(data.buffer).getUint32(4), 0x12345678)
  assert.equal(new DataView(data.buffer).getUint32(560), crc32(data.subarray(0, -4)))
  frame.set([1, 2, 3, 255], 4 * 16 * 320) // first pixel of tile 20
  frame.set([4, 5, 6, 136], frame.length - 4) // last pixel of tile 599
  const delta = next(80)
  assert.equal(delta.rows, 16)
  assert.equal(delta.flags[2], 16)
  assert.equal(delta.flags[74], 128)
  assert.deepEqual([...delta.mask], [0xf0, 0, 1, 0xfd, 0x80, 0])
  assert.deepEqual([...delta.atlas.slice(0, 4)], [1, 2, 3, 255])
  const last = 4 * (320 * 15 + 31)
  assert.deepEqual([...delta.atlas.slice(last, last + 4)], [4, 5, 6, 255])
  assert.equal(next(110).rows, 0)
  frame.fill(0)
  assert.equal(next(140).rows, 16)
  assert.ok(next(5001).flags.every(v => v === 255))
})

test('offline Cubism ZIP resolves only bounded model assets, never script files', async () => {
  const { zipSync, strToU8 } = await import('fflate')
  const { readModel, modelResource } = await import('../src/avatar/zipModel')
  const pack = (extra: Record<string, Uint8Array> = {}) =>
    zipSync({
      'root/sample.model3.json': strToU8(
        JSON.stringify({ Version: 3, FileReferences: { Moc: 'sample.moc3', Textures: ['tex.png'] } }),
      ),
      'root/sample.moc3': strToU8('mock'),
      'root/tex.png': Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=',
        'base64',
      ),
      'root/example.js': strToU8('ignored'),
      ...extra,
    }).buffer as ArrayBuffer
  const model = readModel(pack())
  assert.equal(model.start, 'sample.model3.json')
  assert.equal(model.files.size, 3)
  const open = modelResource(model.files)
  try {
    assert.equal(await (await fetch(open.resource('./sample.moc3'))).text(), 'mock')
    assert.throws(() => open.resource('example.js'))
    assert.throws(() => open.resource('https://example.invalid/a.png'))
  } finally {
    open.release()
  }
  assert.throws(() => readModel(pack({ 'root/../other.json': strToU8('{}') })))
  assert.throws(() => readModel(pack({ 'root/dup.model3.json': strToU8('{}') })))
})
