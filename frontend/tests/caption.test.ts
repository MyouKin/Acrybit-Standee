import test from 'node:test'
import assert from 'node:assert/strict'
import { restoreVisuals, visuals } from '../src/compositor/scene'
import { neutral, readPose } from '../src/motion/pose'
import { paginate, displayText } from '../src/compositor/subtitle'

test('captions paginate CJK, emoji and punctuation without dropping words', () => {
  const text = '第一页有一句很长很长的话，会自动换行。接着呢？\nもう一度、一緒に！你说呢？🌸🌱'.repeat(12)
  const pages = paginate(text, t => Array.from(t).length, 11)
  assert.ok(pages.length > 10)
  assert.equal(pages.flatMap(p => p.lines).join(''), text.replaceAll('\n', ''))
  for (const page of pages) {
    assert.ok(page.lines.length > 0 && page.lines.length <= 3)
    assert.ok(page.duration >= 1850 && page.duration <= 8500)
    for (const line of page.lines) assert.ok(Array.from(line).length <= 11)
  }
  assert.deepEqual(
    paginate(' \n\n', s => s.length, 20),
    [],
  )
})

test('very long streams have a bounded, UTF-16 safe preview', () => {
  const s = displayText('x'.repeat(979) + '🌱'.repeat(400))
  assert.ok(s.length < 1000)
  assert.ok(s.includes('对话记录'))
  assert.equal(s[979], '…')
})

test('settings restore without requesting devices or breaking the projection', () => {
  const s = visuals()
  s.mode = 'grid'
  s.orientation.angle = 90
  s.cal.level = 3
  s.cal.zoom = 1.45
  s.cal.intrinsics = {
    width: 1280,
    height: 720,
    fx: 800,
    fy: 810,
    cx: 640,
    cy: 360,
    distortion: [0, 1, 2, 3, 4],
    rms: 0.5,
  }
  assert.deepEqual(restoreVisuals(s), s)
  const corrupt = restoreVisuals({
    mode: 'camera',
    color: 'url(bogus)',
    cal: { level: 6, gamma: 0, corners: [1], distance: '', intrinsics: { fx: 0 } },
    orientation: null,
    front: { fps: -1 },
    rear: false,
  })
  assert.equal(corrupt.mode, 'sky')
  assert.equal(corrupt.cal.level, 3)
  assert.deepEqual(corrupt.cal.corners, visuals().cal.corners)
  assert.equal(corrupt.cal.gamma, 0.4)
  assert.equal(corrupt.front.fps, 1)
  assert.equal(corrupt.cal.distance, 480)
  assert.equal(corrupt.cal.intrinsics, null)
})

test('the normalized pose reflects the visible native yaw, wink, and averaged smiles', () => {
  const p = neutral()
  const param = (semantic: string, current: number, min = 0, max = 1) => ({
    min,
    max,
    semantic,
    id: semantic,
    default: 0,
    current,
    writable: true,
  })
  readPose(p, [
    param('head.yaw', 12, -10, 20),
    param('eyes.left_open', 0),
    param('eyes.left_smile', 0.4),
    param('eyes.right_smile', 0.8),
  ])
  assert.equal(p.head.yaw, 0.6)
  assert.equal(p.eyes.left_open, 0)
  assert.ok(Math.abs(p.eyes.smile - 0.6) < 1e-6)
})
