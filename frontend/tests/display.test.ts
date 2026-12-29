import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { crc32 } from 'node:zlib'
import { calibration } from '../src/calibration/geometry'
import { p4Grid } from '../src/calibration/p4'
import { lookForCode, looks } from '../src/compositor/looks'
import { motionPacket, RemoteDisplay } from '../src/display/sink'
import { neutral } from '../src/motion/pose'
import type { PanelEvent, Parameter } from '../src/network/types'

const panel: PanelEvent = { type: 'p4panel', flags: 12, upper: false, look: 0, strength: 85, asleep: false }

function host(t: TestContext) {
  let socket: Socket, worker: Encoder
  const counts = { usb: 0, poses: 0, frames: 0, encodes: 0 }
  const controls: Uint8Array[] = []
  const adjustments: Uint8Array[] = []
  const motions: Uint8Array[] = []
  const actions: Uint8Array[] = []
  const panels: PanelEvent[] = []
  class Socket {
    readyState = 1
    bufferedAmount = 0
    onmessage!: (event: { data: string }) => void
    constructor() {
      socket = this
    }
    close() {
      this.readyState = 3
    }
    send(data: string | Uint8Array | ArrayBuffer) {
      if (typeof data === 'string') {
        if (JSON.parse(data).type === 'pose') counts.poses++
        this.bufferedAmount += data.length
      } else {
        if (data instanceof Uint8Array && data.byteLength === 484) {
          assert.equal(new TextDecoder().decode(data.subarray(0, 4)), 'P4CF')
          adjustments.push(data.slice())
        } else if (data instanceof Uint8Array && data.byteLength === 476) {
          assert.equal(new TextDecoder().decode(data.subarray(0, 4)), 'P4LC')
          controls.push(data.slice())
        } else if (data instanceof Uint8Array && data.byteLength === 28) {
          assert.equal(new TextDecoder().decode(data.subarray(0, 4)), 'P4PS')
          motions.push(data.slice())
        } else if (data instanceof Uint8Array && data.byteLength === 5) {
          assert.equal(new TextDecoder().decode(data.subarray(0, 4)), 'P4UI')
          actions.push(data.slice())
        } else if (data instanceof Uint8Array) {
          assert.equal(data.byteLength, 614876)
          assert.equal(new DataView(data.buffer).getUint32(4), counts.usb++)
        } else counts.frames++
        this.bufferedAmount += data.byteLength
      }
    }
  }
  class Encoder {
    onmessage!: (event: { data: ArrayBuffer }) => void
    constructor() {
      worker = this
    }
    postMessage() {
      counts.encodes++
    }
    terminate() {}
  }
  const globals = {
    location: { host: 'example.invalid' },
    WebSocket: Socket,
    Worker: Encoder,
    createImageBitmap: async () => ({ close() {} }),
  }
  for (const [key, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (before) Object.defineProperty(globalThis, key, before)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const sink = new RemoteDisplay()
  const noop = () => {}
  sink.connect(noop, noop, noop, event => panels.push(event))
  t.after(() => sink.close())
  const canvas = { width: 320, height: 480 } as HTMLCanvasElement
  const data = new Uint8ClampedArray(320 * 480 * 4)
  const ctx = { getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D
  return {
    counts,
    controls,
    adjustments,
    result(crc: number, ok: boolean) {
      socket.onmessage({ data: JSON.stringify({ type: 'p4cfg', crc, ok }) })
    },
    motions,
    actions,
    panels,
    sink,
    panelEvent(event: PanelEvent) {
      socket.onmessage({ data: JSON.stringify(event) })
    },
    demand(fps: number, frames = 1, p4 = true, p4_local?: string, poses = 1, p4_panel?: PanelEvent) {
      const display = { width: 320, height: 480, fps, format: 'jpeg', quality: 0.84 }
      socket.onmessage({
        data: JSON.stringify({ type: 'demand', frames, p4, p4_local, display, poses, p4_panel }),
      })
    },
    async tick(now: number, buffered = 0) {
      socket.bufferedAmount = buffered
      const encode = sink.needsFrame(now)
      if (sink.needsUsb(now)) sink.foreground(ctx, now, calibration())
      sink.present(canvas, now, neutral(), 'idle')
      await Promise.resolve()
      if (!encode) return
      const current = worker
      return () => current.onmessage({ data: new ArrayBuffer(32000) })
    },
  }
}

test('P4PS packs 17 pose and 7 normalized physics channels in signed wire order', () => {
  const p = neutral()
  p.head = { yaw: -2, pitch: 2, roll: -0.25 }
  p.body = { yaw: 0.25, pitch: -0.75, roll: 0.75 }
  p.gaze = { x: 0.2, y: -0.2 }
  p.eyes = { left_open: 0, right_open: 1, smile: 0.5 }
  p.brows = { left: -0.4, right: 0.4, angle: -0.6 }
  p.mouth = { form: 0.6, open: 0.3 }
  p.breath = 0.7
  const param = (id: string, current: number): Parameter => ({
    id,
    current,
    min: -5,
    default: 5,
    max: 25,
    semantic: '',
    writable: true,
  })
  const packet = motionPacket(p, [
    param('ParamArmRSwing', -3),
    param('ParamHairBack1L3', 0),
    param('ParamHairFront2C2', 21),
    param('ParamHairBack1C3', -5),
    param('ParamMouthSpring', 9),
    param('ParamHairBack1R3', 15),
    param('ParamArmLSwing', 25),
    param('ParamHairBack1L2', 25),
  ])
  assert.equal(packet.byteLength, 28)
  assert.equal(new TextDecoder().decode(packet.subarray(0, 4)), 'P4PS')
  const bytes = new Int8Array(packet.buffer, packet.byteOffset + 4, 24)
  assert.deepEqual(
    Array.from(bytes),
    [
      -127, 127, -32, 32, -95, 95, 25, -25, 0, 127, 64, -51, 51, -76, 76, 38, 89, -127, -63, 64, 102, 127,
      -102, 25,
    ],
  )
  assert.deepEqual(motionPacket(p, []).subarray(21), new Uint8Array(7))
})

test('P4PS caps changing poses at 30 Hz and refreshes a held pose every 300 ms', async t => {
  const h = host(t)
  h.demand(30, 0, true, 'a', 0, panel)
  const pose = neutral()
  for (let i = 0; i < 120; i++) {
    pose.head.roll = i / 127
    h.sink.motion((i * 1000) / 120, 'a', pose, [])
  }
  assert.deepEqual(
    h.motions.map(m => m[6]),
    Array.from({ length: 30 }, (_, i) => i * 4),
  )
  h.sink.motion(1000, 'a', pose, [])
  for (let i = 1; i < 9; i++) h.sink.motion(1000 + (i * 1000) / 30, 'a', pose, [])
  assert.equal(h.motions.length, 31)
  h.sink.motion(1300, 'a', pose, [])
  assert.equal(h.motions.length, 32)
  assert.deepEqual(h.motions[31], h.motions[30])
  await h.tick(1700, 4097)
  h.sink.motion(1700, 'a', pose, [])
  assert.equal(h.motions.length, 32)
  await h.tick(1701)
  h.sink.motion(1701, 'a', pose, [])
  assert.equal(h.motions.length, 33)
})

test('sleep blocks motion until the panel reports wake, while P4UI still reaches the panel', t => {
  const h = host(t)
  const asleep = { ...panel, asleep: true }
  const flags = 32 | 16 | 8 | 4 | 2
  h.sink.panelControl(flags)
  assert.equal(h.actions.length, 0)
  h.demand(30, 0, true, 'a', 0, asleep)
  h.sink.motion(0, 'a', neutral(), [])
  h.sink.panelControl(flags)
  assert.deepEqual(h.actions, [new Uint8Array([80, 52, 85, 73, 62])])
  h.sink.motion(500, 'a', neutral(), [])
  assert.equal(h.motions.length, 0)
  const awake = { ...panel, flags: 30 }
  h.panelEvent(awake)
  h.sink.motion(501, 'a', neutral(), [])
  assert.equal(h.motions.length, 1)
  h.panelEvent(asleep)
  h.sink.motion(901, 'a', neutral(), [])
  assert.equal(h.motions.length, 1)
  assert.deepEqual(h.panels, [asleep, awake, asleep])
  h.demand(30, 0, false, '', 0)
  h.sink.panelControl(flags)
  assert.equal(h.actions.length, 1)
})

test('peace sets an explicit, reversible portrait only on a matching Mingjin board', t => {
  const h = host(t)
  const base = { ...panel, placement: true, character_index: 0, characters: ['myoukin', 'm2'] }
  const event = { ...base, peace: true, peace_active: false }
  const toggle = (on: boolean) => h.sink.panelControl((+on << 7) | 64 | 32 | 28)
  h.demand(30, 0, true, 'myoukin', 0, base)
  assert.equal(h.sink.canPeace, false)
  toggle(true)
  h.panelEvent(event)
  assert.equal(h.sink.canPeace, true)
  toggle(true)
  assert.equal(h.sink.peaceActive, true)
  toggle(false)
  h.panelEvent({ ...event, peace_active: true })
  assert.equal(h.sink.peaceActive, false)
  h.panelEvent(event)
  h.panelEvent({ ...event, peace_active: true })
  assert.equal(h.sink.peaceActive, true)
  h.sink.panelControl(128)
  h.sink.panelControl(127)
  h.sink.localControl('full', 'none', 85, false, calibration(), undefined, true, 'm2')
  assert.equal(h.sink.canPeace, false)
  toggle(true)
  h.panelEvent({ ...event, character_index: 1 })
  assert.equal(h.sink.canPeace, false)
  toggle(true)
  h.panelEvent({ ...event, characters: ['m2', 'myoukin'] })
  assert.equal(h.sink.canPeace, false)
  toggle(true)
  h.sink.panelControl(32 | 28)
  assert.deepEqual(
    h.actions.map(a => a[4]),
    [252, 124, 60],
  )
  h.demand(30, 0, false)
  assert.equal(h.sink.canPeace, false)
})

test('a busy encoder never blocks USB or poses, and a full socket never queues another frame', async t => {
  const h = host(t)
  h.demand(30)
  const finish = await h.tick(0)
  assert.ok(finish)
  await h.tick(34)
  await h.tick(68, 614876)
  await h.tick(102)
  assert.deepEqual(h.counts, { usb: 3, frames: 0, encodes: 1, poses: 3 })
  finish()
  assert.equal(h.counts.frames, 1)
  h.demand(8)
  for (let i = 0; i < 60; i++) (await h.tick(1000 + (i * 1000) / 60))?.()
  assert.deepEqual(h.counts, { usb: 33, frames: 9, encodes: 9, poses: 33 })
})

test('P4LC animation is opt-in by panel capability and independent of speech and USB frames', async t => {
  const h = host(t)
  const c = calibration()
  const sync = (motion: boolean, speaking = false) =>
    h.sink.localControl('upper', 'pixel', 85, speaking, c, undefined, motion)
  h.demand(30, 0, true, 'a', 0, { ...panel, look_motion: false })
  assert.equal(h.sink.supportsLookMotion, true)
  sync(true)
  sync(true)
  sync(false)
  h.panelEvent({ ...panel, upper: true, look: 3, look_motion: true })
  sync(false)
  sync(false, true)
  sync(true, true)
  await h.tick(100)
  assert.deepEqual(
    h.controls.map(msg => msg[7]),
    [0, 128, 129, 1],
  )
  for (const msg of h.controls) {
    assert.deepEqual(Array.from(msg.subarray(4, 7)), [1, 3, 85])
    assert.deepEqual(msg.subarray(8), p4Grid(c))
  }
  h.demand(30, 0, false, '', 0)
  h.demand(30, 0, true, 'a', 0, panel)
  assert.equal(h.sink.supportsLookMotion, false)
  sync(false)
  sync(true)
  sync(false, true)
  assert.deepEqual(
    h.controls.slice(4).map(msg => msg[7]),
    [0, 1],
  )
  // The user changed the view/filter on the P4 and then selected the previous setting in Studio.
  h.panelEvent(panel)
  sync(false, true)
  assert.equal(h.controls.length, 7)
  assert.deepEqual(h.controls[6], h.controls[5])
  assert.deepEqual(h.counts, { usb: 0, frames: 0, encodes: 0, poses: 0 })
})

test('P4LC changes only to a listed character and waits for acknowledgement before streaming poses', async t => {
  const h = host(t)
  const c = calibration()
  const roster = { ...panel, look_motion: true, character_index: 1, characters: ['a', 'b', 'c', 'd'] }
  h.demand(30, 0, true, 'b', 0, roster)
  const sync = (id: string, speaking = false) =>
    h.sink.localControl('upper', 'noir', 85, speaking, c, undefined, false, id)
  sync('unknown', true)
  assert.equal(h.controls[0][7], 130)
  sync('d')
  sync('d')
  assert.equal(h.controls[1][7], 134)
  assert.equal(h.controls.length, 2)
  h.sink.motion(0, 'd', neutral(), [])
  h.sink.motion(100, 'b', neutral(), [])
  assert.equal(h.motions.length, 0)
  const switched = { ...roster, upper: true, look: 6, character_index: 3, look_motion: false }
  h.demand(30, 0, true, 'd', 0, switched)
  h.panelEvent(switched)
  sync('d')
  assert.equal(h.controls.length, 2)
  sync('d', true)
  assert.equal(h.controls[2][7], 135)
  h.sink.motion(150, 'd', neutral(), [])
  assert.equal(h.motions.length, 1)
  sync('a', true)
  assert.equal(h.controls[3][7], 129)
  h.panelEvent({ ...switched, character_index: 0 })
  assert.equal(h.sink.localCharacter, 'a')
  assert.equal(h.sink.driving('a'), true)
  await h.tick(200)
  assert.deepEqual(h.counts, { usb: 0, frames: 0, encodes: 0, poses: 0 })
})

test('host-only portraits stream without changing the P4 slot, then resume the resident filter', async t => {
  const h = host(t)
  const c = calibration()
  h.demand(30, 0, true, 'a', 0, { ...panel, character_index: 0, characters: ['a', 'b'] })
  h.sink.setView('full', false, 'a')
  for (const look of looks) {
    h.sink.localControl('full', look.id, 75, false, c, undefined, true, 'a')
    assert.equal(lookForCode(h.controls.at(-1)![5])?.id, look.id)
    await h.tick(10)
  }
  h.sink.setView('full', false, 'imported-live2d')
  assert.equal(h.sink.missingCharacter, true)
  h.sink.localControl('full', 'film', 75, false, c, undefined, true, 'imported-live2d')
  await h.tick(50)
  assert.equal(h.controls.length, looks.length)
  assert.equal(h.counts.usb, 1)
  h.sink.setView('full', false, 'a')
  await h.tick(100)
  assert.equal(h.sink.driving('a'), true)
  h.sink.localControl('full', looks.at(-1)!.id, 75, false, c, undefined, true, 'a')
  assert.equal(h.controls.length, looks.length + 1)
  assert.deepEqual(h.controls.at(-1), h.controls.at(-2))
  assert.equal(h.counts.usb, 1)
})

test('CFG1 checks ranges and requires an acknowledged save for the requested slot', async t => {
  const h = host(t)
  const roster = { ...panel, look_motion: true, character_index: 0, characters: ['a', 'b'] }
  h.demand(30, 0, true, 'a', 0, roster)
  const grid = p4Grid(calibration())
  const adjust = (save: boolean, id = 'b', zoom = 200, data = grid) =>
    h.sink.adjust(id, 'upper', -320, 480, zoom, true, 52, data, save)
  assert.equal(h.sink.canAdjust, false)
  await assert.rejects(adjust(true), /固件/)
  h.panelEvent({ ...roster, placement: true })
  assert.equal(h.sink.canAdjust, true)
  await assert.rejects(adjust(true, 'unknown'), /角色/)
  await assert.rejects(adjust(true, 'b', 201), /范围/)
  await assert.rejects(adjust(true, 'b', 100, grid.subarray(1)), /范围/)
  assert.equal(h.adjustments.length, 0)
  await adjust(false)
  assert.equal(h.adjustments[0][7], 0)
  const saved = adjust(true)
  const packet = h.adjustments[1]
  assert.deepEqual(Array.from(packet.subarray(4, 16)), [1, 1, 1, 1, 0xfe, 0xc0, 1, 0xe0, 0, 200, 1, 52])
  assert.deepEqual(packet.subarray(16), grid)
  h.result(crc32(h.adjustments[0].subarray(4)), true)
  await assert.rejects(adjust(true), /上一次/)
  const crc = crc32(packet.subarray(4))
  h.result(crc, true)
  await saved
  const rejected = adjust(true)
  h.result(crc, false)
  await assert.rejects(rejected, /确认/)
  const disconnected = adjust(true)
  h.demand(30, 0, false)
  await assert.rejects(disconnected, /断开/)
  assert.equal(h.sink.canAdjust, false)
})
