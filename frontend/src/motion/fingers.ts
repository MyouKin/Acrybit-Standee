import { Vector3 } from 'three'
import { clamp } from './pose'
import { mixRotation, rotation, type Skeleton } from './performance'

type Point = { x: number; y: number; z: number }
export type HandSample = { points: Point[]; side: 'left' | 'right' }

// MediaPipe and WebXR both have a wrist followed by the thumb and four fingers.
// Measuring relative joint angles avoids dependence on camera scale or wrist orientation.
export function fingerBones({ side, points }: HandSample, previous?: Skeleton) {
  const result: Skeleton['bones'] = {}
  if (points.length !== 21 || points.some(p => ![p.x, p.y, p.z].every(Number.isFinite))) return result
  const v = points.map(p => new Vector3(p.x, p.y, p.z))
  const forward = v[9].clone().sub(v[0])
  const normal = forward.clone().cross(v[5].clone().sub(v[17])).normalize()
  const sign = side === 'left' ? 1 : -1
  for (const [i, digit] of ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].entries()) {
    const id = 1 + i * 4
    const joints = i ? ['Proximal', 'Intermediate', 'Distal'] : ['Metacarpal', 'Proximal', 'Distal']
    for (let j = 0; j < 3; j++) {
      const at = id + j
      const before = v[at].clone().sub(v[j ? at - 1 : 0])
      const after = v[at + 1].clone().sub(v[at])
      if (Math.min(before.lengthSq(), after.lengthSq()) < 1e-8) continue
      const spread =
        i && j === 0
          ? clamp(Math.atan2(normal.dot(forward.clone().cross(after)), forward.dot(after)), -0.42, 0.42)
          : 0
      const flex = clamp(
        before.angleTo(after) - 0.075 - (j === 0 ? 0.45 * Math.abs(spread) : 0),
        0,
        j === 1 ? 1.72 : 1.31,
      )
      const q = i
        ? rotation(0, sign * spread, -sign * flex)
        : rotation(0, sign * flex * 0.64, -sign * flex * 0.55)
      const bone = side + digit + joints[j]
      const last = previous?.bones[bone]
      result[bone] = last ? mixRotation(last, q, 0.66) : q
    }
  }
  return result
}
