import type { Gesture } from '../network/types'
import { clamp, smooth, type AvatarPose } from './pose'
import { lidClosure } from './idle'
export const gestures: Record<Gesture, string> = {
  nod: '点头',
  shake: '摇头',
  head_tilt: '歪头',
  smile: '微笑',
  wink: '单眼眨眼',
  surprise: '惊讶',
  shy: '害羞',
  think: '思考',
  sleepy: '困倦',
  sigh: '叹气',
  happy_eyes: '笑眼',
  blink: '眨眼',
  look_left: '向左看',
  look_right: '向右看',
  look_up: '抬头',
  look_down: '低头',
  impatient: '不耐烦',
}
export type Action = {
  gesture: Gesture
  intensity: number
  duration_ms: number
  start: number
  priority: number
}
export function applyGesture(p: AvatarPose, a: Action, t: number, level: number) {
  const f = (t - a.start) / a.duration_ms
  const v = smooth(f * 4) * smooth((1 - f) * 3) * a.intensity * level
  const strength = a.intensity * level
  // A restrained gesture still closes the eyelids, without exaggerating the head tilt.
  const closure = clamp(a.intensity * 1.65, 0, 1) * clamp(level * 2, 0, 1)
  switch (a.gesture) {
    case 'nod': {
      const down = smooth((f - 0.09) / 0.22) * smooth((0.58 - f) / 0.27)
      const rebound = smooth((f - 0.4) / 0.23) * smooth((0.94 - f) / 0.31)
      p.head.pitch +=
        strength * (0.068 * smooth(f / 0.1) * smooth((0.22 - f) / 0.12) - 0.54 * down + 0.15 * rebound)
      p.gaze.y -= strength * down * 0.18
      p.body.pitch -= strength * 0.15 * smooth((f - 0.12) / 0.28) * smooth((0.79 - f) / 0.39)
      break
    }
    case 'shake':
      p.head.yaw += (0.62 - 0.34 * f) * v * Math.sin(f * Math.PI * 4)
      p.head.roll -= 0.075 * v * Math.sin(f * Math.PI * 4 - 0.55)
      break
    case 'head_tilt':
      p.head.roll -= 0.43 * v
      p.head.pitch += 0.09 * v
      break
    case 'smile':
      p.mouth.form += v
      p.eyes.smile += v * 0.55
      break
    case 'surprise':
      p.brows.left += v
      p.brows.right += v
      p.mouth.open += 0.52 * v
      p.head.pitch += 0.22 * v
      break
    case 'shy':
      p.cheek += v
      p.head.pitch -= 0.36 * v
      p.head.roll += 0.27 * v
      p.gaze.x -= 0.52 * v
      p.mouth.form += 0.5 * v
      break
    case 'think':
      p.head.roll += 0.31 * v
      p.gaze.y += 0.66 * v
      p.gaze.x += 0.39 * v
      p.brows.left += 0.34 * v
      break
    case 'sleepy':
      p.eyes.left_open *= 1 - 0.85 * v
      p.eyes.right_open *= 1 - 0.85 * v
      p.head.pitch -= 0.34 * v
      break
    case 'sigh':
      p.breath += 0.3 * v * Math.sin(f * Math.PI * 2)
      p.head.pitch += 0.27 * v * Math.cos(f * Math.PI)
      p.mouth.open += 0.28 * v
      break
    case 'happy_eyes':
      p.eyes.smile += v
      p.mouth.form += v
      p.eyes.left_open -= v
      p.eyes.right_open -= v
      break
    case 'wink':
      p.eyes.left_open *= 1 - closure * smooth((f - 0.1) / 0.12) * smooth((0.6 - f) / 0.22)
      p.head.roll -= 0.28 * v
      p.mouth.form += 0.7 * v
      break
    case 'blink':
      p.eyes.left_open *= 1 - closure * lidClosure(t - a.start, a.duration_ms)
      p.eyes.right_open = p.eyes.left_open
      break
    case 'look_left':
    case 'look_right': {
      const sign = a.gesture === 'look_left' ? -1 : 1
      p.gaze.x += v * 0.92 * sign
      p.head.yaw += v * 0.52 * sign
      break
    }
    case 'look_up':
    case 'look_down': {
      const sign = a.gesture === 'look_down' ? -1 : 1
      p.gaze.y += v * 0.8 * sign
      p.head.pitch += v * 0.5 * sign
      break
    }
    case 'impatient':
      p.head.yaw += v * Math.sin(f * Math.PI * 2) * 0.27
      p.gaze.x += 0.86 * v * Math.cos(f * Math.PI * 2)
      p.brows.left -= v * 0.38
      p.mouth.form -= v * 0.75
      break
  }
}
