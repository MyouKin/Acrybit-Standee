import assert from 'node:assert/strict'
import test from 'node:test'
import { calibration } from '../src/calibration/geometry'
import { p4Grid } from '../src/calibration/p4'

test('P4 direct view uses the full sensor height without mirroring or a physical zoom', () => {
  const c = calibration()
  const grid = new DataView(p4Grid(c).buffer)
  assert.deepEqual(
    [0, 2, 464, 466].map(i => grid.getUint16(i)),
    [16384, 0, 49151, 65535],
  )
  c.depth = 150
  c.distance = 800
  assert.deepEqual(p4Grid(c), new Uint8Array(grid.buffer))
  c.mirror = true
  const mirror = new DataView(p4Grid(c).buffer)
  assert.equal(mirror.getUint16(0), 49151)
  assert.equal(mirror.getUint16(464), 16384)
})

test('P4 roll correction preserves scale and fits the rotated corners inside the sensor', () => {
  for (const rotation of [-5.5, 0, 45, 90, 180]) {
    const grid = new DataView(p4Grid({ ...calibration(), rotation }).buffer)
    const px = (i: number) => (grid.getUint16(i * 4) * 1280) / 65535
    const py = (i: number) => (grid.getUint16(i * 4 + 2) * 960) / 65535
    const length = (i: number) => Math.hypot(px(i) - px(0), py(i) - py(0))
    assert.ok(Math.abs(length(8) / length(108) - 2 / 3) < 0.0001)
    assert.ok(Math.abs(px(58) - 640) < 0.02 && Math.abs(py(58) - 480) < 0.02)
    assert.ok(Math.abs(px(4) - (px(0) + px(8)) / 2) < 0.03)
    assert.ok(Math.abs(py(4) - (py(0) + py(8)) / 2) < 0.03)
  }
})

test('P4 centre follows calibration and the sample edges clamp to real sensor pixels', () => {
  const c = calibration()
  c.intrinsics = {
    width: 1280,
    height: 960,
    fx: 930,
    fy: 940,
    cx: 700,
    cy: 445,
    distortion: [-0.12, 0.1, 0.001, -0.001, 0],
  }
  const centre = 4 * (6 * 9 + 4)
  const grid = new DataView(p4Grid(c).buffer)
  assert.equal(grid.getUint16(centre), Math.round((700 / 1280) * 65535))
  assert.equal(grid.getUint16(centre + 2), Math.round((445 / 960) * 65535))
  c.intrinsics = null
  c.panX = 12
  c.panY = 12
  const clipped = new DataView(p4Grid(c).buffer)
  assert.equal(clipped.getUint16(0), 0)
  assert.equal(clipped.getUint16(2), 0)
})
