import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Controller } from '../src/motion/controller'
import {
  neutral,
  poseValues,
  sample,
  validMotion,
  retarget,
  toNative,
  toNormal,
  Spring,
} from '../src/motion/pose'
import { gestures, applyGesture } from '../src/motion/gestures'
import type { Parameter, Behavior, Motion, Gesture } from '../src/network/types'

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, JSON.stringify({ a, b }))
const param = (id: string, semantic: string, min = -30, max = 30, d = 0): Parameter => ({
  id,
  min,
  max,
  default: d,
  current: d,
  semantic,
  writable: true,
})
const params = [
  param('Side', 'head.yaw', -20, 20),
  param('Pitch', 'head.pitch', -20, 20),
  param('Shoulders', 'body.yaw', -10, 10),
  param('Gaze', 'gaze.x', -1, 1),
  param('Tilt', 'head.roll'),
  param('Mouth', 'mouth.open', 0, 1),
  param('Eyelid', 'eyes.left_open', 0, 1, 1),
  param('OtherLid', 'eyes.right_open', 0, 2, 1),
  param('Breathe', 'breath', 0, 1),
  param('LSmile', 'eyes.left_smile', 0, 1),
  param('RSmile', 'eyes.right_smile', 0, 1),
  param('Extra', '', -5, 5),
]
const base: Behavior = {
  amplitude: 1,
  blink_seconds: 3,
  breath: 0.65,
  expression: 1,
  activity: 1,
  idle: false,
  proactive_minutes: 0,
  absent: 'sleep',
  tempo: 1,
  styles: { happy: 1.1 },
  default_emotion: 'neutral',
}
const input = { x: 0, y: 0, present: null, level: 0, form: 0, speaking: false }
const clip: Motion = {
  name: 'look',
  duration_ms: 1200,
  curves: [
    {
      parameter: 'Side',
      mode: 'additive',
      keyframes: [
        { t_ms: 0, value: 0 },
        { t_ms: 600, value: -15 },
        { t_ms: 1200, value: 0 },
      ],
    },
  ],
}

test('cubic interpolation has a smooth arrival, no overshoot', () => {
  const c = clip.curves[0]
  near(sample(c, -1), 0)
  near(sample(c, 150), -15 * 0.15625)
  near(sample(c, 300), -7.5)
  near(sample(c, 600), -15)
  near(sample(c, 900), -7.5)
  near(sample(c, 3500), 0)
  assert.ok(Math.abs(sample(c, 600) - sample(c, 599)) < 0.001)
  assert.equal(validMotion(clip, params), true)
  assert.equal(validMotion(clip, []), false)
  assert.equal(validMotion(clip, [param('Side', 'head.yaw', -1, 1)]), false)
})

test('retargeting tolerates a non-standard rig, asymmetric range and eyelids', () => {
  const list = [
    param('Eye', '', -0.1, 1.5, 0.9),
    param('ParamAngleX', '', -45, 20, 5),
    param('Vowel', '', 0, 1),
    param('Custom', ''),
    param('Nothing', ''),
  ]
  retarget(list, { 'head.pitch': 'Custom' }, ['Vowel'], ['Eye'])
  assert.deepEqual(
    list.map(p => p.semantic),
    ['eyes.left_open', 'head.yaw', 'mouth.open', 'head.pitch', ''],
  )
  for (const n of [-1, -0.5, 0, 0.34, 1]) near(toNormal(list[1], toNative(list[1], n)), n)
  near(toNative(list[0], 1), 0.9)
  near(toNative(list[0], 0), -0.1)
  near(toNormal(list[0], 1.3), 1)
  near(toNormal(list[2], -1), 0)
  assert.ok(!Object.hasOwn(poseValues(neutral()), 'arm'))
})

test('all semantic actions stay inside the transport domain', () => {
  for (const g of Object.keys(gestures) as Gesture[]) {
    for (let t = 0; t <= 1000; t += 20) {
      const pose = neutral()
      applyGesture(pose, { gesture: g, intensity: 1, start: 0, duration_ms: 1000, priority: 2 }, t, 2.4)
      const values = poseValues(pose)
      for (const [key, val] of Object.entries(values)) {
        assert.ok(val >= (/^(eyes\.|cheek|breath|mouth.open)/.test(key) ? 0 : -1) && val <= 1, key)
      }
    }
  }
})

test('damped solution is independent of frame partition', () => {
  const a = new Spring(6),
    b = new Spring(6)
  a.step(-3, 0.15)
  for (let n = 0; n < 9; n++) b.step(-3, 1 / 60)
  near(a.value, b.value)
  near(a.velocity, b.velocity)
})

test('idle blinks briefly close both lids across refresh rates', () => {
  for (const hz of [30, 60, 120]) {
    // The one-second limit fixes the first blink time, even with randomized cadence.
    const c = new Controller(params, { ...base, idle: true, blink_seconds: 1 })
    const eyes = Array.from(
      { length: 1.3 * hz + 1 },
      (_, i) => c.step((i * 1000) / hz, 1 / hz, input).pose.eyes,
    )
    for (const { left_open, right_open } of eyes) near(left_open, right_open)
    const closedMs = (eyes.filter(e => e.left_open < 0.05).length * 1000) / hz
    assert.ok(closedMs >= 25 && closedMs <= 110, `${hz} Hz: ${closedMs} ms closed`)
    assert.ok(eyes.at(-1)!.left_open > 0.95)
  }
})

test('a restrained wink reserves the other eye through an otherwise due idle blink', () => {
  const c = new Controller(params, { ...base, amplitude: 0.62, idle: true, blink_seconds: 1 })
  for (let t = 0; t <= 1900; t += 10) {
    if (t === 750) c.cue('wink', 0.73, 1000, 3, t)
    const { left_open, right_open } = c.step(t, 0.01, input).pose.eyes
    if (t >= 1040 && t <= 1130) assert.ok(left_open < 0.05)
    assert.ok(right_open > 0.95)
  }
  assert.ok(c.pose.eyes.left_open > 0.95)
})

test('gaze leads the head and shoulders, then all three release a lost target', () => {
  const c = new Controller(params, { ...base, absent: 'rest' })
  const follow = { ...input, x: 1, present: true }
  const poses = Array.from({ length: 100 }, (_, i) => c.step(i * 10, 0.01, follow).pose)
  // Compare each axis with its own settled amplitude.
  const halfway = (values: number[]) => {
    const target = values.at(-1)!
    assert.ok(target > 0.05)
    return values.findIndex(value => value >= target / 2)
  }
  const eyes = halfway(poses.map(p => p.gaze.x))
  const head = halfway(poses.map(p => p.head.yaw))
  const body = halfway(poses.map(p => p.body.yaw))
  assert.ok(eyes < head && head < body)
  for (let t = 1000; t < 2200; t += 10) c.step(t, 0.01, { ...follow, present: false })
  near(c.pose.gaze.x, 0, 0.001)
  near(c.pose.head.yaw, 0, 0.001)
  near(c.pose.body.yaw, 0, 0.001)
})

test('a directed gaze wins against a cursor, then returns to following it', () => {
  const c = new Controller(params, base)
  const target = { ...input, present: true, x: 1 }
  for (let t = 0; t < 500; t += 10) c.step(t, 0.01, target)
  assert.ok(c.pose.gaze.x > 0.65)
  c.play(
    {
      ...clip,
      curves: [
        {
          parameter: 'Gaze',
          mode: 'additive',
          keyframes: [
            { t_ms: 0, value: 0 },
            { t_ms: 600, value: -0.65 },
            { t_ms: 1200, value: 0 },
          ],
        },
      ],
    },
    500,
  )
  for (let t = 500; t <= 1100; t += 10) c.step(t, 0.01, target)
  assert.ok(c.pose.gaze.x < -0.6)
  for (let t = 1110; t <= 2000; t += 10) c.step(t, 0.01, target)
  near(c.pose.gaze.x, 0.71, 0.001)
})

test('a nod rebounds less than the downward stroke and settles at neutral', () => {
  const c = new Controller(params, base)
  c.cue('nod', 1, 1300, 2, 0)
  const pitch = Array.from({ length: 120 }, (_, i) => c.step((i * 1000) / 60, 1 / 60, input).pose.head.pitch)
  const down = Math.min(...pitch)
  const rebound = Math.max(...pitch.slice(pitch.indexOf(down)))
  assert.ok(down < -0.25 && rebound > 0.04 && rebound < -down / 2)
  near(c.pose.head.pitch, 0, 0.001)
})

test('speech activity controls the head lift without changing lip sync', () => {
  const voice = { ...input, level: 0.6, speaking: true }
  for (const activity of [0, 1]) {
    const c = new Controller(params, { ...base, activity })
    for (let t = 0; t < 1000; t += 10) c.step(t, 0.01, voice)
    near(c.pose.mouth.open, voice.level)
    if (activity === 0) near(c.pose.head.pitch, 0)
    else assert.ok(c.pose.head.pitch > 0.02 && c.pose.head.pitch < 0.1)
  }
})

test('interruption retains current posture before settling into a new one', () => {
  const c = new Controller(params, base)
  c.play(clip, 0)
  let before = 0
  for (let t = 0; t <= 480; t += 16) before = c.step(t, 0.016, input).values.get('Side')!
  assert.ok(before < -9)
  c.interrupt()
  c.cue('look_right', 1, 1000, 3, 480)
  c.cue('smile', 1, 1000, 1, 480)
  assert.deepEqual(
    c.actions.map(a => a.gesture),
    ['look_right'],
  )
  const after = c.step(496, 0.016, input).values.get('Side')!
  assert.ok(Math.abs(before - after) < 1.2)
  assert.equal(c.dynamic, undefined)
  for (let t = 512; t < 1030; t += 16) c.step(t, 0.016, input)
  assert.ok(c.pose.head.yaw > 0.35)
  for (let t = 1030; t < 2600; t += 16) c.step(t, 0.016, input)
  assert.equal(c.state, 'idle')
  near(c.pose.head.yaw, 0, 0.0001)
})

test('real speech takes priority over a generated closed-mouth curve', () => {
  const c = new Controller(params, base)
  c.play(
    {
      name: 'quiet',
      duration_ms: 1100,
      curves: [
        { parameter: 'Mouth', mode: 'absolute', keyframes: [0, 500, 1100].map(t_ms => ({ t_ms, value: 0 })) },
      ],
    },
    0,
  )
  for (let t = 0; t < 700; t += 16) c.step(t, 0.016, { ...input, level: 0.52, speaking: true })
  assert.equal(c.state, 'speaking')
  near(c.pose.mouth.open, 0.52)
  c.layers.speech = false
  for (let t = 710; t < 1030; t += 16) c.step(t, 0.016, { ...input, level: 0.52, speaking: true })
  near(c.pose.mouth.open, 0)
  c.interrupt()
  c.step(1200, 0.016, { ...input, present: false })
  assert.equal(c.state, 'sleeping')
})

test('idle varies over time and debug parameters are bounded', () => {
  const c = new Controller(params, { ...base, idle: true })
  const values = [],
    eyes = []
  const start = performance.now()
  for (let t = 0; t < 7300; t += 16) {
    const { pose } = c.step(start + t, 0.016, input)
    values.push(pose.breath)
    eyes.push(pose.eyes.left_open)
  }
  assert.ok(Math.max(...values) - Math.min(...values) > 0.33)
  assert.ok(Math.min(...eyes) < 0.5)
  c.debug.set('Extra', 50)
  c.debug.set('LSmile', 1)
  let f
  for (let t = 7300; t < 8100; t += 16) f = c.step(start + t, 0.016, input)
  near(f!.values.get('Extra')!, 5, 0.0001)
  near(f!.pose.eyes.smile, 0.5, 0.001)
  assert.equal(f!.weights.get('Extra'), 1)
})
