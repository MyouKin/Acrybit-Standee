import assert from 'node:assert/strict'
import test from 'node:test'
import { avatarPoint, place } from '../src/compositor/framing'

const natural = { scale: 1, offsetX: 0, offsetY: 0, base: true }
test('320 × 480 full-body framing uses the panel up to its base and clears desktop controls', () => {
  const panel = place(320, 480, 'full', natural)
  const b = panel.bounds
  assert.ok(b.y >= 0 && b.h >= 450 && b.y + b.h < 480)
  assert.ok(panel.radius > 0 && panel.baseY + panel.radius * 0.2 < 480)
  const desk = place(320, 480, 'full', natural, { top: 37, bottom: 65 })
  assert.ok(desk.bounds.y >= 37 && desk.baseY <= 415)
  assert.ok(place(320, 480, 'full', { ...natural, base: false }).bounds.h > b.h)
})
test('Upper body keeps headroom and the waist in view without a floating stand', () => {
  const upper = place(320, 480, 'upper', natural)
  const b = upper.bounds
  assert.equal(upper.radius, 0)
  assert.ok(b.y >= 0 && b.y <= 6)
  assert.ok(Math.abs(b.y + b.h / 2 - 480) <= 8)
  assert.ok(Math.abs(b.w / b.h - 2 / 3) < 0.002)
  assert.ok(Math.abs(avatarPoint(b, 160, 120).y - 0.12) < 0.01)
})
test('Panel taps invert view and user tuning independently of the host window', () => {
  for (const view of ['full', 'upper'] as const) {
    const { bounds: b } = place(320, 480, view, { ...natural, scale: 1.1, offsetX: -0.05, offsetY: 0.06 })
    const hit = avatarPoint(b, b.x + b.w * 0.5, b.y + b.h * 0.25)
    assert.deepEqual(hit, { x: 0.5, y: 0.25 })
  }
})
test('Width-limited images stay visible and wide models still meet the stand', () => {
  const landscape = { top: 0.97 - (2 / 3) * (9 / 16), bottom: 0 }
  const upper = place(320, 480, 'upper', natural, undefined, landscape).bounds
  const crown = upper.y + (landscape.top + 0.018) * upper.h
  assert.ok(crown > 0 && crown < 25 && upper.y + 0.988 * upper.h > 360)
  const wide = { top: 0.16, bottom: 0.16 }
  const { bounds: b, baseY } = place(320, 480, 'full', natural, undefined, wide)
  assert.ok(Math.abs(b.y + (0.9875 - wide.bottom) * b.h - baseY) < 4)
})
