import type { Behavior } from '../network/types'
import { clamp, smooth, type AvatarPose, type AvatarState } from './pose'

// A short closed interval keeps the lids together even after smoothing at 30 Hz.
// The descending lid moves faster than the opening lid.
export function lidClosure(ageMs: number, durationMs: number) {
  const t = ageMs / durationMs
  return smooth(t / 0.29) * smooth((1 - t) / 0.48)
}

export class Idle {
  private nextBlink = 0
  private blinkAt = -1000
  private blinkMs = 230
  private secondBlink = false
  private nextLook = 0
  private away = false
  private glanceX = 0
  private glanceY = 0
  private phase = Math.random() * 2 * Math.PI
  private posture = this.phase
  private cadence = 1

  private blink(now: number, b: Behavior, reserved: boolean) {
    if (!this.nextBlink) this.nextBlink = now + Math.min(1 + Math.random() * 2.3, b.blink_seconds) * 1000
    if (reserved) {
      this.nextBlink = Math.max(this.nextBlink, now + Math.min(900, b.blink_seconds * 420))
      this.blinkAt = -1000
      this.secondBlink = false
      return 0
    }
    if (now >= this.nextBlink) {
      this.blinkAt = now
      this.blinkMs = (this.secondBlink ? 205 : 224) + Math.random() * 48
      this.secondBlink = !this.secondBlink && Math.random() < 0.075
      this.nextBlink =
        now + (this.secondBlink ? 335 + Math.random() * 110 : b.blink_seconds * (690 + Math.random() * 630))
    }
    return lidClosure(now - this.blinkAt, this.blinkMs)
  }

  update(
    p: AvatarPose,
    now: number,
    dt: number,
    b: Behavior,
    amplitude: number,
    state: AvatarState,
    focused: boolean,
    eyeAction: boolean,
  ) {
    const quiet = state === 'user_absent' || state === 'sleeping'
    if (!this.nextLook || now >= this.nextLook) {
      // Short glances have a definite return fixation, not a random walk.
      this.away = !this.away && this.nextLook !== 0
      const radius = this.away ? 0.33 : 0.048
      this.glanceX = (Math.random() * 2 - 1) * radius
      this.glanceY = (Math.random() * 2 - 1) * radius * 0.62
      this.nextLook = now + (this.away ? 560 + Math.random() * 1150 : 1600 + Math.random() * 3650) / b.tempo
    }
    const focus = quiet ? 0.12 : focused || state === 'listening' ? 0.14 : state === 'idle' ? 1 : 0.36
    p.gaze.x = this.glanceX * amplitude * focus
    p.gaze.y = this.glanceY * amplitude * focus
    const blink = this.blink(now, b, eyeAction || state === 'sleeping')
    p.eyes.left_open = p.eyes.right_open = 1 - blink

    // Slightly shorter inhale, longer exhale. Only vary cadence between breaths.
    const tempo = clamp(b.tempo, 0.7, 1.4)
    this.phase += dt * 1.44 * tempo * this.cadence * (quiet ? 0.78 : 1)
    if (this.phase >= 2 * Math.PI) {
      this.phase -= 2 * Math.PI
      this.cadence = 0.89 + Math.random() * 0.22
    }
    this.posture += dt * 0.53 * tempo
    const wave = this.phase + (1 - Math.cos(this.phase)) * 0.25
    const rise = (1 - Math.cos(wave)) * 0.5
    p.breath = b.breath * (0.07 + 0.87 * rise)
    const shift = this.posture
    const a = amplitude * (quiet ? 0.4 : state === 'idle' ? 1 : 0.64)
    p.body.pitch = (rise - 0.48) * b.breath * 0.095
    p.body.roll = (Math.sin(shift) * 0.048 + Math.sin(shift * 1.73) * 0.022) * a
    p.body.yaw = (0.052 * Math.sin(shift * 0.83) + 0.029 * Math.cos(shift * 1.61)) * a
    p.head.yaw = p.gaze.x * 0.26 + 0.058 * Math.sin(shift * 1.6 - 0.6) * a
    p.head.pitch = p.gaze.y * 0.2 - blink * 0.018 * a - Math.cos(wave - 0.4) * 0.048 * a * b.breath
    p.head.roll = (0.06 * Math.sin(shift * 0.73) - 0.031 * Math.cos(shift * 1.31)) * a
  }
}
