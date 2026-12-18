import kit from '../../../tools/device_simulator/waveshare.json'

export type Point = [number, number]
export type Viewer = { x: number; y: number; distance: number }
export type Intrinsics = {
  width: number
  height: number
  fx: number
  fy: number
  cx: number
  cy: number
  distortion: number[]
  rms?: number
}
// Nominal mounting only. Replace the assumed optical centre and depth after measuring the unit.
export function prototypeGeometry() {
  return {
    screenW: kit.active_mm[0],
    screenH: kit.active_mm[1],
    offsetX: 0,
    offsetY: 0,
    offsetZ: kit.case_depth_mm,
  }
}
export function calibration() {
  return {
    level: 1,
    ...prototypeGeometry(),
    depth: 550,
    distance: 480,
    viewerX: 0,
    viewerY: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
    mirror: false,
    flip: false,
    fov: 64,
    cropX: 0,
    cropY: 0,
    brightness: 1,
    gamma: 1,
    contrast: 1,
    warmth: 0,
    corners: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as Point[],
    intrinsics: null as Intrinsics | null,
    frontFov: 68,
    pupilMM: 63,
    centerX: 0.5,
    centerY: 0.5,
    frontOffsetX: 0,
    frontOffsetY: 0,
    calibrated: false,
  }
}
export type Calibration = ReturnType<typeof calibration>
export const unit = [1, 0, 0, 0, 1, 0, 0, 0, 1]

// Inverse homography, destination rectangle -> unit texture coordinates. Row-major.
export function inverseQuad(c: Point[]): number[] | null {
  if (c.length !== 4 || c.some(p => !Array.isArray(p) || p.length !== 2 || p.some(v => !Number.isFinite(v))))
    return null
  for (let i = 0; i < 4; i++) {
    const a = c[i],
      b = c[(i + 1) % 4],
      d = c[(i + 2) % 4]
    if ((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) < 0.015) return null
  }
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = c
  const ux = x1 - x2,
    uy = y1 - y2,
    vx = x3 - x2,
    vy = y3 - y2
  const sx = x0 - x1 + x2 - x3,
    sy = y0 - y1 + y2 - y3
  const det = ux * vy - vx * uy
  if (Math.abs(det) < 1e-5) return null
  const g = (sx * vy - vx * sy) / det,
    h = (ux * sy - sx * uy) / det
  const a = x1 - x0 + g * x1,
    b = x3 - x0 + h * x3,
    d = y1 - y0 + g * y1,
    e = y3 - y0 + h * y3
  const m = [
    e - y0 * h,
    x0 * h - b,
    b * y0 - x0 * e,
    y0 * g - d,
    a - x0 * g,
    x0 * d - a * y0,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ]
  if (Math.abs(m[8]) < 1e-6) return null
  return m.map(v => v / m[8])
}

export function mapPoint(m: number[], x: number, y: number): Point {
  const d = m[6] * x + m[7] * y + m[8]
  return [(m[0] * x + m[1] * y + m[2]) / d, (m[3] * x + m[4] * y + m[5]) / d]
}

// Screen point (mm) to reference plane, reprojected in the rear camera.
export function project(c: Calibration, v: Viewer, u: number, w: number, aspect: number): Point {
  const z = Math.max(10, c.depth - c.offsetZ)
  const r = c.depth / Math.max(v.distance, 100)
  const f = 0.5 / Math.tan((c.fov * Math.PI) / 360)
  const x = (u - 0.5) * c.screenW,
    y = (w - 0.5) * c.screenH
  return [
    0.5 + ((x + (x - v.x) * r - c.offsetX) * f) / z,
    0.5 + ((y + (y - v.y) * r - c.offsetY) * f * aspect) / z,
  ]
}
