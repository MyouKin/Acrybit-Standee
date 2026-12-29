import type { AvatarPose } from './pose'
import type { Skeleton } from './performance'

// Shared by the VRM renderer and VRMA writer. Local Euler components use YXZ order.
export function poseHumanoid(
  p: AvatarPose,
  t: number,
  set: (bone: string, x: number, y: number, z: number) => void,
  tracked?: Skeleton['bones'],
) {
  const h = p.head,
    b = p.body
  // The semantic pose mirrors tracked bone angles for 2D. Applying it again
  // to their parents would rotate the VRM (and exported VRMA) twice.
  if (!tracked?.hips && !tracked?.spine) {
    set('hips', 0, b.yaw * 0.18, b.roll * 0.06)
    set('spine', -b.pitch * 0.22 - 0.012 * p.breath, b.yaw * 0.23, b.roll * 0.17)
  }
  if (!tracked?.neck && !tracked?.head) {
    set('neck', -h.pitch * 0.13, h.yaw * 0.16, h.roll * 0.09)
    set('head', -h.pitch * 0.3, h.yaw * 0.42, h.roll * 0.35)
  }
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? -1 : 1
    const breathe = 0.015 * Math.sin(t * 1.6 + sign * 0.2)
    set(side + 'Shoulder', 0, 0, sign * 0.043)
    set(side + 'UpperArm', 0.04, sign * 0.12, sign * (1.24 + breathe))
    set(side + 'LowerArm', 0, sign * 0.25, sign * 0.09)
    set(side + 'Hand', 0.03, sign * 0.08, -sign * 0.07)
    set(side + 'Eye', -p.gaze.y * 0.12, p.gaze.x * 0.17, 0)
    for (const digit of ['Index', 'Middle', 'Ring', 'Little'])
      set(side + digit + 'Proximal', 0, sign * 0.15, 0)
  }
}
