import { printBoard } from '../src/calibration/board'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FaceTracker } from '../src/camera/tracking'
import { calibration, project, inverseQuad, mapPoint, unit, type Point } from '../src/calibration/geometry'
import { pack, rgb565 } from '../src/display/wire'

const near = (a: number, b: number, epsilon = 0.001) =>
  assert.ok(Math.abs(a - b) < epsilon, JSON.stringify({ a, b }))

test('inverse homography restores the four destination corners', () => {
  const src = calibration().corners
  const p: Point[] = [
    [0.13, 0.06],
    [0.81, 0.1],
    [0.93, 0.87],
    [0.08, 0.76],
  ]
  const h = inverseQuad(p)!
  p.forEach(([x, y], i) => {
    const dst = mapPoint(h, x, y)
    dst.forEach((v, j) => near(v, src[i][j]))
  })
  assert.equal(inverseQuad([...p].reverse()), null)
  assert.equal(inverseQuad([p[1], p[1], p[2], p[3]]), null)
  assert.deepEqual(mapPoint(unit, 0.3, 0.7), [0.3, 0.7])
})

test('reference rays shift against viewer motion, with depth cancellation for a camera on the screen plane', () => {
  const c = calibration(),
    v = { x: 0, y: 0, distance: 500 }
  c.offsetZ = 0
  assert.deepEqual(project(c, v, 0.5, 0.5, 1), [0.5, 0.5])
  v.x = 100
  const x = project(c, v, 0.5, 0.5, 1)[0]
  assert.ok(x < 0.5)
  c.depth *= 2
  near(project(c, v, 0.5, 0.5, 1)[0], x)
  c.offsetX = 10
  assert.ok(project(c, v, 0.5, 0.5, 1)[0] < x)
})

test('gaze is usable before calibration, millimetres require an anchored estimate', () => {
  const c = calibration(),
    t = new FaceTracker()
  c.level = 3
  c.frontOffsetX = 39
  c.frontOffsetY = -73
  c.viewerX = 10
  c.viewerY = 4
  assert.throws(() => t.align(c))
  t.present = true
  t.target = {
    present: true,
    x: 0.65,
    y: 0.21,
    span: 0.11,
    aspect: 1.4,
    landmarks: 478,
    head: [],
    expressions: {},
  }
  let view = t.update(c, 0.5, null)
  near(view.x, 10)
  assert.ok(t.gaze.x > 0.3)
  t.align(c)
  view = t.update(c, 1, null)
  near(view.x, 10)
  near(view.y, 4)
  near(view.distance, c.distance)
  t.target.x = 0.73
  view = t.update(c, 1, null)
  assert.ok(view.x > 45 && view.x < 60)
  const was = view.x
  t.present = false
  t.update(c, 1 / 60, null)
  assert.ok(view.x < was && view.x > was - 5)
  t.update(c, 7, null)
  near(view.x, 10)
  const far = t.update(c, 3, { x: 10000, y: -9999, distance: 3000 })
  near(far.x, 270)
  near(far.y, -216)
  near(far.distance, 2000)
  c.level = 2
  assert.deepEqual(t.update(c, 0.2, { x: 160, y: 20, distance: 800 }), { x: 10, y: 4, distance: c.distance })
})

test('wire bytes match the Python receiver, including big-endian RGB565', () => {
  const pixels = rgb565(
    new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
  )
  assert.deepEqual([...pixels], [248, 0, 7, 224, 0, 31, 255, 255])
  const raw = pack(
    pixels.subarray(0, 4),
    { width: 2, height: 1, fps: 12, format: 'rgb565', quality: 0.85 },
    42,
    0x010203040506,
  )
  assert.equal(
    Buffer.from(raw).toString('hex'),
    '41435259010200000000002a00020001000001020304050600000004f80007e0',
  )
})
test('the printed target preserves physical dimensions, border and 9×6 internal corners', () => {
  const svg = printBoard({ cols: 9, rows: 6, mm: 24 })
  assert.match(svg, /264.00mm.*192.00mm/)
  assert.equal(svg.split('<rect x=').length - 1, 35)
  assert.match(svg, /x="0.5" y="0.5"/)
  assert.throws(() => printBoard({ cols: 9.2, rows: 6, mm: 22 }))
  assert.throws(() => printBoard({ cols: 9, rows: 6, mm: NaN }))
})
