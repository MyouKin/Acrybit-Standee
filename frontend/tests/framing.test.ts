import assert from 'node:assert/strict'
import test from 'node:test'
import { avatarPoint, place } from '../src/compositor/framing'

const natural = { scale: 1, offsetX: 0, offsetY: 0, base: true }
test('Bust artwork keeps the original proportions and headroom, including a width-limited canvas', () => {
  for (const padding of [
    { top: 0, bottom: 0 },
    { top: 0.18, bottom: 0.18 },
  ]) {
    const shot = place(320, 480, 'full', natural, undefined, padding, true)
    assert.deepEqual(shot, place(320, 480, 'upper', natural, undefined, padding, true))
    assert.equal(shot.radius, 0)
    const b = shot.bounds
    assert.ok(Math.abs(b.w - (b.h * 2) / 3) < 1)
    assert.ok(Math.abs(b.y + (padding.top + 0.0125) * b.h - 4) < 1)
    assert.ok(Math.abs((0.975 - padding.top - padding.bottom) * b.h - 486) < 1)
  }
})

test('Panel taps invert view and user tuning independently of the host window', () => {
  for (const view of ['full', 'upper'] as const) {
    const { bounds: b } = place(320, 480, view, { ...natural, scale: 1.1, offsetX: -0.05, offsetY: 0.06 })
    const hit = avatarPoint(b, b.x + b.w * 0.5, b.y + b.h * 0.25)
    assert.deepEqual(hit, { x: 0.5, y: 0.25 })
  }
})
