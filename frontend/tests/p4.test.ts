import assert from 'node:assert/strict'
import test from 'node:test'
import { calibration, project } from '../src/calibration/geometry'
import { p4Grid } from '../src/calibration/p4'

test('P4 UVs reproduce the physical projection with the OV5647 mirror correction', () => {
  const c = calibration()
  const eye = { x: 22, y: -8, distance: 470 }
  const grid = new DataView(p4Grid(c, eye).buffer)
  assert.equal(grid.byteLength, 468)
  for (let row = 0; row <= 12; row++)
    for (let col = 0; col <= 8; col++) {
      const [u, v] = project(c, eye, col / 8, row / 12, 4 / 3)
      const i = 4 * (row * 9 + col)
      assert.ok(Math.abs(grid.getUint16(i) / 65535 - (1 - u)) < 1 / 65535)
      assert.ok(Math.abs(grid.getUint16(i + 2) / 65535 - v) < 1 / 65535)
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
  assert.equal(grid.getUint16(centre), Math.round((1 - 700 / 1280) * 65535))
  assert.equal(grid.getUint16(centre + 2), Math.round((445 / 960) * 65535))
  c.intrinsics = null
  c.panX = 12
  c.panY = 12
  const clipped = new DataView(p4Grid(c).buffer)
  assert.equal(clipped.getUint16(0), 65535)
  assert.equal(clipped.getUint16(2), 0)
})
