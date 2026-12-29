import assert from 'node:assert/strict'
import test from 'node:test'
import {
  prototypePanel,
  frameBudget,
  spiTime,
  framing,
  request,
  touchPoint,
} from '../../tools/device_simulator/panels.js'
import { calibration } from '../src/calibration/geometry'

test('The battery-equipped Waveshare prototype shares its display area with rear camera calibration', () => {
  const p = prototypePanel
  assert.deepEqual(p.pixels, [320, 480])
  assert.equal(p.sku, '33360')
  assert.equal(p.part, 'ESP32-P4-WIFI6-Touch-LCD-3.5')
  assert.equal(p.board, 'ESP32-P4 + ESP32-C6')
  assert.equal(p.bus, 'ST7796 / SPI')
  assert.equal(p.ram, 32)
  assert.deepEqual(p.body, [63.67, 95.11])
  assert.deepEqual(p.mm, [48.96, 73.44])
  const c = calibration()
  assert.deepEqual([c.screenW, c.screenH, c.offsetX, c.offsetY, c.offsetZ], [...p.mm, 0, 0, 13.5])
  assert.deepEqual(request('jpeg', 0), {
    width: 320,
    height: 480,
    fps: 30,
    quality: 0.84,
    format: 'jpeg',
  })
  assert.deepEqual(frameBudget(p.fps), { doubleKiB: 600, mbit: 73.728 })
  assert.equal(request('jpeg', 12).fps, 12)
  assert.equal(spiTime(), 30.72)
  assert.deepEqual(touchPoint(framing(320, 480, 1, false), 0, 1), { type: 'touch', x: 0, y: 1 })
})
