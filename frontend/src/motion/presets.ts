import { rotation, type Keyframe, type PerformanceClip } from './performance'
import { smooth } from './pose'

export const presets = ['挥手问好', '点头微笑', '鞠躬致意', '左右摇摆'] as const
export type Preset = (typeof presets)[number]
export function preset(name: Preset): PerformanceClip {
  const frames: Keyframe[] = []
  const length = name === '左右摇摆' ? 4 : 3
  for (let i = 0; i <= length * 30; i++) {
    const s = i / 30,
      envelope = smooth(s / 0.6) * smooth((length - s) / 0.65)
    const wave = envelope * Math.sin(s * 2 * Math.PI)
    const frame: Keyframe = {
      t: Math.round(s * 1000),
      pose: { 'mouth.form': 0.86 * envelope, 'eyes.smile': 0.7 * envelope },
    }
    if (name === '挥手问好') {
      Object.assign(frame.pose!, {
        'head.roll': -0.33 * envelope,
        'head.yaw': wave * 0.15,
        'mouth.open': (0.18 + 0.13 * wave) * envelope,
      })
      // Bring the elbow forward before raising the forearm so the palm stays
      // beside the face in the 320 × 480 upper-body view.
      const reach = smooth(s / 0.305) * smooth((length - s) / 0.335)
      const lift = 4 * envelope * (1 - envelope)
      const wrist = wave * smooth((envelope - 0.4) / 0.6)
      frame.bones = {
        rightUpperArm: rotation(
          0.04 + 0.08 * envelope,
          0.12 + 1.05 * reach + 0.16 * lift,
          1.24 - 0.72 * envelope,
        ),
        rightLowerArm: rotation(0, 0.25 - 0.16 * envelope, 0.09 - 2.17 * envelope + 0.055 * wrist),
        rightHand: rotation(
          0.03 - 0.51 * envelope,
          0.08 - 0.035 * envelope + 0.43 * wrist,
          -0.07 + 0.085 * wrist,
        ),
      }
    } else if (name === '鞠躬致意') {
      const bow = smooth(s / 1.05) * smooth((length - s) / 1.05)
      Object.assign(frame.pose!, {
        'head.pitch': -0.62 * bow,
        'body.pitch': -bow,
        'eyes.left_open': 1 - bow,
        'eyes.right_open': 1 - bow,
      })
      frame.bones = { spine: rotation(0.45 * bow, 0, 0), chest: rotation(0.22 * bow, 0, 0) }
    } else if (name === '点头微笑') {
      const nod = envelope * (0.37 - 0.55 * Math.cos(s * 2 * Math.PI))
      Object.assign(frame.pose!, {
        'head.pitch': -nod,
        'head.roll': 0.21 * envelope,
        'body.pitch': -0.32 * nod,
      })
    } else {
      Object.assign(frame.pose!, {
        'body.roll': 0.85 * wave,
        'head.roll': -0.46 * wave,
        'head.yaw': 0.3 * wave,
      })
      frame.hips = [0.065 * wave, -0.016 * Math.abs(wave), 0]
      frame.bones = {
        leftUpperArm: rotation(-0.05, -0.12, -1.24 + 0.36 * (envelope + wave)),
        rightUpperArm: rotation(0.05, 0.12, 1.24 - 0.36 * (envelope - wave)),
      }
    }
    frames.push(frame)
  }
  return { format: 'acrybit.motion/1', name, source: 'preset', frames }
}
