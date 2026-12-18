import { inverseQuad, mapPoint, unit, type Calibration, type Viewer } from './geometry'

// 40-pixel cells. Send sampling coordinates to the board, never camera pixels to the PC.
export function p4Grid(c: Calibration, viewer?: Viewer) {
  const eye = viewer ?? { x: c.viewerX, y: c.viewerY, distance: c.distance }
  const grid = new DataView(new ArrayBuffer(9 * 13 * 4))
  const q = inverseQuad(c.corners) ?? unit
  const a = (c.rotation * Math.PI) / 180
  const sx = ((1 - c.cropX) * (c.mirror ? -1 : 1)) / c.zoom
  const sy = ((1 - c.cropY) * (c.flip ? -1 : 1)) / c.zoom
  const k = c.intrinsics
  const fx = k ? k.fx / k.width : 0.5 / Math.tan((c.fov * Math.PI) / 360)
  const fy = k ? k.fy / k.height : (fx * 4) / 3
  const cx = k ? k.cx / k.width : 0.5,
    cy = k ? k.cy / k.height : 0.5
  const [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0] = k?.distortion ?? []
  const z = Math.max(10, c.depth - c.offsetZ),
    ratio = c.depth / Math.max(100, eye.distance)
  const sample = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 65535)
  for (let y = 0; y <= 12; y++)
    for (let x = 0; x <= 8; x++) {
      const [u, v] = mapPoint(q, x / 8, y / 12)
      const px = ((u - 0.5) * Math.cos(a) - (v - 0.5) * Math.sin(a)) * sx - c.panX
      const py = ((u - 0.5) * Math.sin(a) + (v - 0.5) * Math.cos(a)) * sy - c.panY
      const rx = (px * c.screenW * (1 + ratio) - eye.x * ratio - c.offsetX) / z
      const ry = (py * c.screenH * (1 + ratio) - eye.y * ratio - c.offsetY) / z
      const r = rx * rx + ry * ry
      const radial = 1 + r * (k1 + r * (k2 + r * k3))
      const tx = rx * radial + 2 * p1 * rx * ry + p2 * (r + 2 * rx * rx)
      const ty = ry * radial + 2 * p2 * rx * ry + p1 * (r + 2 * ry * ry)
      const i = 4 * (y * 9 + x)
      // Match the horizontal correction in Waveshare's OV5647 reference application.
      grid.setUint16(i, sample(1 - (tx * fx + cx)))
      grid.setUint16(i + 2, sample(ty * fy + cy))
    }
  return new Uint8Array(grid.buffer)
}
