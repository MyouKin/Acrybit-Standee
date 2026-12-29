import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerformanceDirector } from '../src/app/director'
import type { Scene } from '../src/compositor/scene'
import type { Avatar } from '../src/avatar/avatar'
import type { Frame } from '../src/motion/controller'
import { neutral } from '../src/motion/pose'
import { preset } from '../src/motion/presets'

function setup(kind: 'live2d' | 'vrm') {
  let present = false
  const scene = {
    tracking: false,
    frontVideo: {},
    settings: { orientation: {} },
    tracker: {
      recent: () => (present ? { head: [0.32, 0.1, 0], expressions: { jawOpen: 0.52 } } : undefined),
    },
    async startFront() {
      scene.tracking = true
    },
    stopFront() {
      scene.tracking = false
    },
  }
  const director = new PerformanceDirector(scene as unknown as Scene, assert.fail, () => {})
  director.character(kind)
  const render = (time: number, seen: boolean) => {
    present = seen
    const frame: Frame = { pose: neutral(), weights: new Map(), values: new Map(), physics: true }
    director.before(time, frame, [])
    director.after(time, frame, [], {} as Avatar, false)
    return frame
  }
  return { director, render, scene }
}

test('one-click motion capture waits for a tracked pose, replays it and releases its camera', async () => {
  for (const kind of ['live2d', 'vrm'] as const) {
    const { director, render, scene } = setup(kind)
    const state = director.state
    await director.camera(undefined, false)
    director.recordLive(true)
    render(0, false)
    render(3000, false)
    assert.equal(state.armed, true)
    assert.equal(state.recording, false)
    const live = render(4010, true)
    assert.equal(state.recording, true)
    assert.ok(live.pose.head.yaw > 0.1)
    render(4060, true)
    director.end()
    assert.equal(state.takes, 1)
    assert.equal(state.duration, 50)
    assert.equal(state.source, 'idle')
    assert.equal(scene.tracking, false)
    assert.equal(director.current().source, kind)
    director.play()
    const replay = render(7040, false)
    assert.equal(replay.playback, true)
    assert.ok(Math.abs(replay.pose.head.yaw - live.pose.head.yaw) < 0.001)
    assert.equal(replay.blendshapes?.jawOpen, 0.52)
  }
})

test('recording within live mode interrupts replay and returns to live until disconnection', async () => {
  const { director, render, scene } = setup('vrm')
  await director.camera(undefined, false)
  director.load(preset('点头微笑'))
  director.play()
  director.recordLive()
  assert.equal(director.state.active, false)
  director.end()
  assert.equal(director.state.takes, 0)
  assert.equal(director.current().source, 'preset')
  director.recordLive()
  render(10, true)
  render(610, true)
  director.end()
  assert.equal(scene.tracking, true)
  assert.equal(director.state.source, 'camera')
  director.recordLive()
  render(800, true)
  render(850, true)
  scene.stopFront()
  render(900, false)
  assert.equal(director.state.takes, 2)
  assert.equal(director.state.duration, 50)
  assert.equal(director.capturing, false)
  assert.equal(director.state.source, 'idle')
})

test('cancelling an empty take releases only a camera owned by the performance', async () => {
  for (const shared of [false, true]) {
    const { director, render, scene } = setup('live2d')
    scene.tracking = shared
    await director.camera(undefined, false)
    director.recordLive(true)
    render(500, false)
    director.end()
    render(800, true)
    assert.equal(scene.tracking, shared)
    assert.equal(director.state.source, 'idle')
    assert.equal(director.capturing, false)
    assert.equal(director.state.takes, 0)
    assert.equal(director.state.duration, 0)
  }
})
