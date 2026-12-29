import { Euler, Quaternion, Vector3 } from 'three'
import type { Rotation, Skeleton } from './performance'
import { clamp } from './pose'

export type Vec = [number, number, number]
export type TrackedPose = { position: Vec; rotation: Rotation; grip?: number }
export type Trackers = { head: TrackedPose; left?: TrackedPose; right?: TrackedPose }

// WebXR faces -Z. A normalized VRM faces +Z with the avatar's left on +X.
export function xrPose(transform: XRRigidTransform, grip = 0): TrackedPose {
  const p = transform.position,
    q = transform.orientation
  return { position: [-p.x, p.y, -p.z], rotation: [-q.x, q.y, -q.z, q.w], grip }
}

// Solve both upper limbs from a head anchor. Distances are in metres. Use the
// bent elbow closest to a natural downward/outward resting pose.
export function headHands(input: Trackers): Skeleton {
  const q = new Quaternion(...input.head.rotation).normalize()
  const turn = new Euler().setFromQuaternion(q, 'YXZ')
  const yaw = clamp(turn.y * 0.32, -0.62, 0.62)
  const torso = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw)
  const inverse = torso.clone().invert()
  const head = inverse.clone().multiply(q)
  const bones: Skeleton['bones'] = { head: head.toArray(), spine: torso.toArray() }
  const origin = new Vector3(...input.head.position)
  for (const side of ['left', 'right'] as const) {
    const controller = input[side]
    if (!controller) continue
    const sign = side === 'left' ? 1 : -1
    const shoulder = new Vector3(0.17 * sign, -0.19, -0.025)
    const reach = new Vector3(...controller.position).sub(origin).applyQuaternion(inverse).sub(shoulder)
    const distance = reach.length()
    if (!Number.isFinite(distance) || distance < 0.001 || distance > 2.5) continue
    const a = 0.285,
      b = 0.26,
      d = clamp(distance, Math.abs(a - b) + 0.015, a + b - 0.0005)
    const axis = reach.normalize()
    const pole = new Vector3(0.46 * sign, -1, -0.38)
    pole.addScaledVector(axis, -pole.dot(axis))
    if (pole.lengthSq() < 1e-5) pole.crossVectors(axis, new Vector3(sign, 0, 0))
    const along = (a * a - b * b + d * d) / (2 * d)
    const elbow = axis
      .clone()
      .multiplyScalar(along)
      .addScaledVector(pole.normalize(), Math.sqrt(Math.max(0, a * a - along * along)))
    const rest = new Vector3(sign, 0, 0)
    const upper = new Quaternion().setFromUnitVectors(rest, elbow.clone().normalize())
    const lowerDir = axis
      .clone()
      .multiplyScalar(d)
      .sub(elbow)
      .normalize()
      .applyQuaternion(upper.clone().invert())
    const lower = new Quaternion().setFromUnitVectors(rest, lowerDir)
    const wrist = torso
      .clone()
      .multiply(upper)
      .multiply(lower)
      .invert()
      .multiply(new Quaternion(...controller.rotation))
    // A controller points forward in the grip pose, while the hand bind axis lies along the arm.
    wrist.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (-sign * Math.PI) / 2)).normalize()
    bones[side + 'Shoulder'] = [0, 0, 0, 1]
    bones[side + 'UpperArm'] = upper.toArray()
    bones[side + 'LowerArm'] = lower.toArray()
    bones[side + 'Hand'] = new Quaternion()
      .slerp(wrist, Math.min(0.85, 0.95 / Math.max(0.01, wrist.angleTo(new Quaternion()))))
      .toArray()
    if (controller.grip !== undefined)
      for (const digit of ['Index', 'Middle', 'Ring', 'Little']) {
        for (const part of ['Proximal', 'Intermediate', 'Distal']) {
          const curl = 0.08 + clamp(controller.grip, 0, 1) * (part === 'Distal' ? 0.55 : 1.05)
          bones[side + digit + part] = new Quaternion()
            .setFromAxisAngle(new Vector3(0, 0, 1), -sign * curl)
            .toArray()
        }
      }
  }
  return { bones }
}
