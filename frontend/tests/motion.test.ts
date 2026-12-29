import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Controller } from '../src/motion/controller'
import { neutral, poseValues, retarget, toNative, toNormal } from '../src/motion/pose'
import type { Parameter, Behavior } from '../src/network/types'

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

test('idle smile clears the P4 expression threshold and fades back to neutral', () => {
  const c = new Controller([...params, param('Form', 'mouth.form', -1, 1)], {
    ...base,
    amplitude: 0.62,
    idle: true,
  })
  let peak = 0
  for (let i = 0; i <= 360; i++) {
    const { pose } = c.step((i * 1000) / 30, 1 / 30, input)
    peak = Math.max(peak, pose.mouth.form)
  }
  assert.ok(peak > 32 / 127 && peak < 0.5)
  assert.ok(c.pose.mouth.form < 0.01)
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
