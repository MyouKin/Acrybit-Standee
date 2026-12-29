import { clamp, toNormal } from '../motion/pose'
import type { Parameter } from '../network/types'

type FaceModel = {
  getDrawableCount(): number
  getDrawableId(index: number): { getString(): string }
  getDrawableVertices(index: number): Float32Array
}

function extent(xy: Float32Array) {
  let left = 0,
    right = 0
  for (let i = 2; i < xy.length; i += 2) {
    if (xy[i] < xy[left]) left = i
    if (xy[i] > xy[right]) right = i
  }
  return { left, right, width: xy[right] - xy[left] }
}

// The auto-rig's small proxy mouth has three overlapping meshes. Bend them
// together along the same moving lip axis so head rotation cannot split the seam.
export function proxyFace(model: FaceModel, params: Parameter[], portraitTilt = false) {
  const byName = new Map<string, number>()
  for (let i = 0; i < model.getDrawableCount(); i++) byName.set(model.getDrawableId(i).getString(), i)
  const part = (id: string) => {
    const index = byName.get('ArtMesh' + id)
    if (index === undefined) return
    const xy = model.getDrawableVertices(index)
    if (xy.length < 6) return
    return { index, original: xy.slice(), ...extent(xy) }
  }
  const mouth = part('Mouth'),
    top = part('Mouth_lip_0'),
    bottom = part('Mouth_lip_1')
  if (!mouth || !top || !bottom || !mouth.width) return
  const lips = [mouth, top, bottom]
  const irises = [part('IridesL'), part('IridesR')].filter(p => p !== undefined)
  const meshes = [...lips, ...irises]
  const controls = new Map(params.map(p => [p.semantic, p]))
  const read = (key: string) => {
    const p = controls.get(key)
    return p ? toNormal(p, p.current) : 0
  }
  const { left, right } = mouth
  const horizontal = portraitTilt ? 0.034 : 0.115
  const vertical = portraitTilt ? 0.025 : 0.065
  return <T>(draw: () => T) => {
    const smile = Math.max(0, read('mouth.form'))
    const open = read('mouth.open')
    const gx = read('gaze.x'),
      gy = read('gaze.y')
    if (!portraitTilt && !smile && !open && !gx && !gy) return draw()
    const corners = model.getDrawableVertices(mouth.index)
    const dx = corners[right] - corners[left],
      dy = corners[right + 1] - corners[left + 1]
    const span = Math.hypot(dx, dy)
    if (!span || span < mouth.width * 0.45) return draw()
    const cx = (corners[left] + corners[right]) / 2
    const cy = (corners[left + 1] + corners[right + 1]) / 2
    const ux = dx / span,
      uy = dy / span
    for (const part of meshes) part.original.set(model.getDrawableVertices(part.index))
    try {
      for (const part of lips) {
        const xy = model.getDrawableVertices(part.index)
        for (let i = 0; i < xy.length; i += 2) {
          const x = xy[i] - cx,
            y = xy[i + 1] - cy
          const along = x * ux + y * uy
          const across = y * ux - x * uy
          const t = clamp((along * 2) / span)
          if (portraitTilt) {
            // Keep the short lip seam parallel to the tilted eye line as the jaw opens.
            const scale = 0.91 + 0.14 * smile + 0.02 * open
            const slope = 0.114 + 0.066 * open
            const width = along * (scale - 1) - across * slope - 0.02 * span
            const height =
              along * slope * scale +
              across * (0.25 - 0.51 * open) +
              span * (-0.094 + 0.042 * open + 0.04 * smile * t * t)
            xy[i] += ux * width - uy * height
            xy[i + 1] += uy * width + ux * height
            continue
          }
          const widen = along * (0.43 * smile + 0.08 * open)
          // Keep the closed stroke visible when the full body is only 470 px tall.
          const lipLine = across + span * (0.05 + 0.08 * smile) * (1 - t * t)
          const lift =
            span * smile * (0.13 * t * t + 0.05) + 0.34 * smile * (1 - open) * lipLine + 0.16 * open * across
          xy[i] += ux * widen - uy * lift
          xy[i + 1] += uy * widen + ux * lift
        }
      }
      // The original eye-white masks continue clipping the irises during blinks.
      for (const part of irises) {
        const xy = model.getDrawableVertices(part.index)
        for (let i = 0; i < xy.length; i += 2) {
          xy[i] += part.width * (ux * gx * horizontal - uy * gy * vertical)
          xy[i + 1] += part.width * (uy * gx * horizontal + ux * gy * vertical)
        }
      }
      return draw()
    } finally {
      // Cubism may reuse unchanged vertices on the next frame.
      for (const part of meshes) model.getDrawableVertices(part.index).set(part.original)
    }
  }
}
