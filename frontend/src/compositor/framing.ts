import type { Framing } from '../network/types'

export type Placement = { x: number; y: number; w: number; h: number }
type Tuning = { scale: number; offsetX: number; offsetY: number; base: boolean }

// Both passes sample the same transparent avatar, once per animation tick.
// In the device pass the bottom edge is available for the feet and acrylic base.
export function place(
  width: number,
  height: number,
  view: Framing,
  tuning: Tuning,
  controls?: { top: number; bottom: number },
  padding = { top: 0, bottom: 0 },
) {
  const upper = view === 'upper'
  const x = width * (0.5 + tuning.offsetX)
  const y = height * tuning.offsetY
  const top = controls?.top ?? height * 0.007
  const bottom = controls?.bottom ?? (tuning.base ? height * 0.045 : height * 0.01)
  const available = Math.max(height / 2, height - top - bottom)
  // Zoom around the crown, not the centre of the original frame.
  const h = Math.round((upper ? (height - top) * 2.01 : Math.min(available, width * 1.52)) * tuning.scale)
  const w = Math.round((h * 2) / 3)
  const baseY = height - bottom + y
  const bounds = {
    x: Math.round(x - w / 2),
    y: Math.round(upper ? top + y - padding.top * h : baseY - (0.982 - padding.bottom) * h),
    w,
    h,
  }
  return {
    bounds,
    baseY,
    x,
    radius: upper || !tuning.base ? 0 : Math.min(width * 0.29, height * 0.184) * tuning.scale,
  }
}

export function avatarPoint(b: Placement, x: number, y: number) {
  return { x: (x - b.x) / b.w, y: (y - b.y) / b.h }
}
