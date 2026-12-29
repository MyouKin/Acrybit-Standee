import { headHands, xrPose, type Trackers } from '../motion/vr'
import { fingerBones } from '../motion/fingers'
import type { Skeleton } from '../motion/performance'

const joints: XRHandJoint[] = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
]
for (const finger of ['index', 'middle', 'ring', 'pinky'])
  for (const part of ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'])
    joints.push((finger + '-finger-' + part) as XRHandJoint)

export function xrSample(frame: XRFrame, space: XRReferenceSpace): Skeleton | undefined {
  const view = frame.getViewerPose(space)
  if (!view) return
  const devices: Trackers = { head: xrPose(view.transform) }
  const fingers: Skeleton['bones'] = {}
  for (const source of frame.session.inputSources) {
    const side = source.handedness
    if (side === 'none') continue
    if (source.hand && frame.getJointPose) {
      const points = []
      for (const name of joints) {
        const joint = source.hand.get(name)
        const pose = joint && frame.getJointPose(joint, space)
        if (!pose) break
        if (name === 'wrist') devices[side] = xrPose(pose.transform)
        points.push(pose.transform.position)
      }
      if (points.length === 21) {
        Object.assign(fingers, fingerBones({ side, points }))
        continue
      }
    }
    const tracked = source.gripSpace && frame.getPose(source.gripSpace, space)
    if (tracked) devices[side] = xrPose(tracked.transform, source.gamepad?.buttons[1]?.value ?? 0)
  }
  const pose = headHands(devices)
  Object.assign(pose.bones, fingers)
  return pose
}
