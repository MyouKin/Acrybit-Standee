import test from 'node:test'
import assert from 'node:assert/strict'
import { restoreVisuals, visuals } from '../src/compositor/scene'
import { paginate } from '../src/compositor/subtitle'

test('filter strength, animation and P4 playback survive saved settings with safe defaults', () => {
  const v = visuals()
  assert.equal(v.p4Local, true)
  assert.equal(v.look.id, 'none')
  v.look = { id: 'bloom', strength: 65, motion: false }
  v.p4Local = false
  const restored = restoreVisuals(JSON.parse(JSON.stringify(v)))
  assert.deepEqual(restored.look, v.look)
  assert.equal(restored.p4Local, false)
  const bad = restoreVisuals({ p4Local: 0, look: { id: '__proto__', strength: 103, motion: 1 } })
  assert.deepEqual(bad.look, { id: 'none', strength: 100, motion: true })
  assert.equal(bad.p4Local, true)
  assert.deepEqual(restoreVisuals({ look: { strength: Infinity } }).look, visuals().look)
})

test('two-line pages keep punctuation and joined emoji with their words', () => {
  const text = '“今天会不会下雨呢？”清晨的第一条小路。\r\n🌸天气晴朗，我们去公园散步吧！👨‍👩‍👧‍👦'
  const lines = paginate(text, t => Array.from(t).length, 9, 2)
  assert.ok(lines.length >= 3)
  assert.ok(lines.every(page => page.lines.length <= 2))
  const all = lines.flatMap(page => page.lines)
  assert.equal(all.join(''), text.replaceAll('\r\n', ''))
  assert.ok(all.every(line => !/^[，。！？”]/u.test(line)))
  assert.ok(all.some(line => line.includes('👨‍👩‍👧‍👦')))
  const pair = ['今天是个好天气我希望能与你分享', '秘密。']
  assert.deepEqual(paginate(pair.join('\n'), t => t.length, 17, 2)[0].lines, pair)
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
