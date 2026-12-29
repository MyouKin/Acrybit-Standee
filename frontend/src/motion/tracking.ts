import { Quaternion, Vector3, Matrix4 } from 'three'
import { mixRotation, rotation, type Channels, type Rotation, type Skeleton } from './performance'

type Landmark = { x: number; y: number; z: number; visibility?: number }
const v = (x: number, y: number, z: number) => new Vector3(x, y, z)
const valid = (p: Landmark | undefined) =>
  p && [p.x, p.y, p.z].every(Number.isFinite) && (p.visibility ?? 1) > 0.57

// Face and shoulders are observed in the same camera space. Keep the face's
// absolute orientation in the 2D pose, but store a local head joint for VRM.
export function cameraBones(body?: Skeleton, pose?: Channels): Skeleton | undefined {
  if (!body?.bones.spine || !pose || !Number.isFinite(pose['head.yaw'])) return body
  const world = rotation(
    -(pose['head.pitch'] ?? 0) * 0.43,
    pose['head.yaw'] * 0.58,
    (pose['head.roll'] ?? 0) * 0.44,
  )
  const head = new Quaternion(...body.bones.spine).invert().multiply(new Quaternion(...world))
  return { ...body, bones: { ...body.bones, head: head.toArray() } }
}

// MediaPipe world landmarks (x right, y down, z away) -> VRM normalized T-pose, local rotations.
export function solveBody(points: Landmark[], previous?: Skeleton): Skeleton | undefined {
  if (![11, 12].every(i => valid(points[i]))) return
  const at = (i: number) => v(points[i].x, -points[i].y, -points[i].z)
  const skeleton: Skeleton = { bones: {} }
  function write(id: string, q: Quaternion) {
    const prev = previous?.bones[id]
    const next: Rotation = q.normalize().toArray()
    skeleton.bones[id] = prev ? mixRotation(prev, next, 0.58) : next
  }
  const across = at(11).sub(at(12))
  if (across.lengthSq() < 0.002) return
  across.normalize()
  const torso = valid(points[23]) && valid(points[24])
  const up = torso ? at(11).add(at(12)).sub(at(23)).sub(at(24)).normalize() : v(0, 1, 0)
  const front = across.clone().cross(up)
  if (front.lengthSq() < 0.01) return
  front.normalize()
  const spine = new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(across, front.clone().cross(across), front),
  )
  write('spine', new Quaternion().slerp(spine, 0.72))
  function aim(id: string, a: number, b: number, axis: Vector3, parent: Quaternion) {
    if (!valid(points[a]) || !valid(points[b])) return
    const d = at(b).sub(at(a))
    if (d.lengthSq() < 0.0004) return
    d.normalize().applyQuaternion(parent.clone().invert())
    const local = new Quaternion().setFromUnitVectors(axis, d)
    write(id, local)
    return parent.clone().multiply(local)
  }
  for (const idx of [0, 1]) {
    const side = idx ? 'right' : 'left'
    const axis = v(idx ? -1 : 1, 0, 0)
    const trunk = new Quaternion(...skeleton.bones.spine)
    write(side + 'Shoulder', new Quaternion())
    const arm = aim(side + 'UpperArm', 11 + idx, 13 + idx, axis, trunk)
    if (arm) {
      const lower = aim(side + 'LowerArm', 13 + idx, 15 + idx, axis, arm)
      if (lower) aim(side + 'Hand', 15 + idx, 19 + idx, axis, lower)
    }
    const down = v(0, -1, 0)
    const leg = aim(side + 'UpperLeg', 23 + idx, 25 + idx, down, new Quaternion())
    if (leg) aim(side + 'LowerLeg', 25 + idx, 27 + idx, down, leg)
  }
  return skeleton
}
