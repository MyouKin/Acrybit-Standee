import assert from 'node:assert/strict'
import test from 'node:test'
import {
  panels,
  panelGroups,
  prototypePanel,
  frameBudget,
  spiTime,
  panelColors,
  framing,
  product,
  request,
  touchPoint,
  wireDelay,
} from '../../tools/device_simulator/panels.js'
import { calibration } from '../src/calibration/geometry'
import { rgb565 } from '../src/display/wire'

test('The battery-equipped Waveshare prototype shares its display area with rear camera calibration', () => {
  const p = prototypePanel
  assert.equal(panels[0], p)
  assert.equal(p.sku, '33360')
  assert.equal(p.part, 'ESP32-P4-WIFI6-Touch-LCD-3.5')
  assert.equal(p.board, 'ESP32-P4 + ESP32-C6')
  assert.equal(p.bus, 'ST7796 / SPI')
  assert.equal(p.ram, 32)
  assert.deepEqual(p.body, [63.67, 95.11])
  assert.deepEqual(p.mm, [48.96, 73.44])
  const c = calibration()
  assert.deepEqual([c.screenW, c.screenH, c.offsetX, c.offsetY, c.offsetZ], [...p.mm, 0, 0, 13.5])
  assert.deepEqual(request(p, false, 'jpeg', 0), {
    width: 320,
    height: 480,
    fps: 12,
    quality: 0.84,
    format: 'jpeg',
  })
  assert.deepEqual(frameBudget(p, 12), { doubleKiB: 600, mbit: 29.4912 })
  assert.equal(spiTime(p), 30.72)
  assert.deepEqual(touchPoint(framing(p, 320, 480, 1, false), 0, 1), { type: 'touch', x: 0, y: 1 })
})
test('P4 preview quantization preserves the exact RGB565 bytes on export', () => {
  const pixel = new Uint8ClampedArray([178, 107, 48, 255])
  const wire = rgb565(pixel)
  panelColors(pixel)
  assert.deepEqual([...pixel], [181, 105, 49, 255])
  assert.deepEqual(rgb565(pixel), wire)
})

test('All panel requests respect wire v1 and have a Chinese product page', () => {
  assert.equal(new Set(panels.map(p => p.id)).size, 13)
  assert.deepEqual(
    panelGroups.map(group => group.length),
    [7, 6],
  )
  for (const p of panels) {
    for (const compare of [true, false]) {
      const d = request(p, compare, 'jpeg', 0)
      assert.ok(d.width >= 80 && d.height >= 80 && d.width <= 1280 && d.height <= 1920)
      assert.ok(d.fps > 0 && d.fps <= 60)
      assert.equal(d.quality, compare || p === prototypePanel ? 0.84 : 0.75)
      if (compare) assert.deepEqual([d.width, d.height, d.fps], [320, 480, 8])
    }
    assert.match(product(p), /^https:\/\/www\.(waveshare\.net|dfrobot\.com\.cn)\//)
  }
})
const byId = (id: string) => panels.find(p => p.id === id)!
test('RGB565 requires a full buffer pair and transport time includes headers', () => {
  assert.deepEqual(frameBudget(byId('p43'), 10), { doubleKiB: 1500, mbit: 61.44 })
  assert.deepEqual(frameBudget(byId('s35'), 6), { doubleKiB: 600, mbit: 14.7456 })
  assert.equal(wireDelay(307228, 8), 307.228)
  assert.equal(wireDelay(307228, 0), 0)
})
test('Touch ignores letterboxes and the corners outside the circle', () => {
  const round = framing(byId('badge'), 240, 240, 1, false)
  assert.equal(touchPoint(round, 0.04, 0.04), undefined)
  assert.deepEqual(touchPoint(round, 0.5, 0.5), { type: 'touch', x: 0.5, y: 0.5 })
  const strip = framing(byId('strip'), 480, 800, 1, false)
  assert.equal(touchPoint(strip, 0.5, 0.05), undefined)
  assert.equal(touchPoint(strip, 0.5, 0.5)?.x, 0.5)
})
test('Reflection and close-up invert their crop before touch is sent', () => {
  const view = framing(byId('p43'), 480, 800, 2, true)
  const hit = touchPoint(view, 0.75, 0.5)!
  assert.equal(hit.x, 0.375)
  assert.equal(hit.y, 0.25)
  assert.equal(request(byId('watch'), false, 'png', 24).fps, 24)
})
