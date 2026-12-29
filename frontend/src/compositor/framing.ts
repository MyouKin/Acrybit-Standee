import type { Framing } from '../network/types'
import type { Offset } from '../calibration/placement'

export type Placement = { x: number; y: number; w: number; h: number }
type Tuning = { scale: number; offsetX: number; offsetY: number; base: boolean }

// The exported 320 × 480 plate is the coordinate system for later adjustments.
export function galleryTuning(id: string, view: Framing, upperOnly: boolean): Tuning {
  if (upperOnly) return { base: false, scale: 1, offsetX: 0, offsetY: 0 }
  const mascot = id === 'acry' && view === 'upper'
  return {
    base: false,
    scale: mascot ? 0.65 : 1,
    offsetX: id === 'mao-demo' && view === 'upper' ? -0.25 : 0,
    offsetY: mascot ? -0.05 : -0.02,
  }
}

export function plateRect(crop?: Offset): Placement {
  const k = (crop?.zoom ?? 100) / 100
  return { x: 160 * (1 - k) + (crop?.x ?? 0), y: 240 * (1 - k) + (crop?.y ?? 0), w: 320 * k, h: 480 * k }
}

// Match the board's 320 × 480 origin. Keep background, controls and captions in panel space.
export function panFigure(layout: ReturnType<typeof place>, crop?: Offset) {
  if (!crop) return layout
  const k = crop.zoom / 100,
    b = layout.bounds,
    plate = plateRect(crop)
  const x = (v: number) => v * k + plate.x
  const y = (v: number) => v * k + plate.y
  return {
    bounds: { x: x(b.x), y: y(b.y), w: b.w * k, h: b.h * k },
    x: x(layout.x),
    baseY: y(layout.baseY),
    radius: layout.radius * k,
  }
}

// Both passes sample the same transparent avatar, once per animation tick.
// In the device pass the bottom edge is available for the feet and acrylic base.
export function place(
  width: number,
  height: number,
  view: Framing,
  tuning: Tuning,
  controls?: { top: number; bottom: number },
  padding = { top: 0, bottom: 0 },
  upperOnly = false,
) {
  const upper = upperOnly || view === 'upper'
  const x = width * (0.5 + tuning.offsetX)
  const y = height * tuning.offsetY
  const top = controls?.top ?? height * 0.007
  const bottom = controls?.bottom ?? (tuning.base ? height * 0.045 : height * 0.01)
  const available = Math.max(height / 2, height - top - bottom)
  if (upperOnly) {
    // A bust already fills its source. Undo the renderer's fitted margins
    // instead of applying the waist crop used for full-length artwork.
    const crown = controls?.top ?? (height * 4) / 480
    const visible = Math.max(0.01, 0.975 - padding.top - padding.bottom)
    const h = Math.round((((height - crown) * 486) / 476 / visible) * tuning.scale)
    const w = Math.round((h * 2) / 3)
    const bounds = {
      x: Math.round(x - w / 2),
      y: Math.round(crown + y - (padding.top + 0.0125) * h),
      w,
      h,
    }
    return { bounds, baseY: height, x, radius: 0 }
  }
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
