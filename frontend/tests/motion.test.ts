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
  param('Tilt', 'head.roll'),
  param('Mouth', 'mouth.open', 0, 1),
  param('Eyelid', 'eyes.left_open', 0, 1, 1),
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
