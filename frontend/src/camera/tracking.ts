import { CameraSampler } from './sampler'
import { Freshness } from './freshness'
import type { Calibration, Viewer } from '../calibration/geometry'
import { clamp, lerp } from '../motion/pose'

export type Observation = {
  present: boolean
  x: number
  y: number
  span: number
  aspect: number
  landmarks: number
  head: number[]
  expressions: Record<string, number>
}
export type Orientation = { angle: number; mirror: boolean; flip: boolean }
export class FaceTracker {
  private sampler = new CameraSampler(480, 50)
  private found = 0
  private age = new Freshness()
  target?: Observation
  present: boolean | null = null
  viewer?: Viewer
  gaze = { x: 0, y: 0 }
  start(onError: (message: string) => void, model?: ArrayBuffer) {
    this.stop()
    const worker = new Worker(new URL('./face.worker.ts', import.meta.url), { type: 'module' })
    this.sampler.start<Observation>(
      worker,
      model,
      (data, now) => {
        if (data.present) {
          this.target = data
          this.found = now
          this.age.observe(now)
          this.present = true
        } else if (now - this.found > 1200) this.present = false
      },
      reason => {
        console.warn(reason)
        this.stop()
        onError('追踪组件初始化失败，已释放前摄')
      },
    )
  }
  detect(video: HTMLVideoElement, time: number, orientation: Orientation) {
    if (this.present && time - this.found > 1200) this.present = false
    return this.sampler.detect(video, time, orientation)
  }
  recent(now: number) {
    return this.present && this.age.recent(now) ? this.target : undefined
  }
  align(c: Calibration) {
    const o = this.target
    if (!o || !this.present || o.span < 0.01) throw new Error('请先在前摄中正视屏幕')
    c.centerX = o.x
    c.centerY = o.y
    c.frontFov = clamp((360 / Math.PI) * Math.atan((0.5 * c.pupilMM) / (o.span * c.distance)), 25, 115)
    c.calibrated = true
  }
  update(c: Calibration, dt: number, simulation: Viewer | null) {
    let x = c.viewerX,
      y = c.viewerY,
      z = c.distance
    let gx = 0,
      gy = 0
    const o = this.target
    if (simulation) {
      x = simulation.x
      y = simulation.y
      z = simulation.distance
      gx = clamp((x - c.viewerX) / 160)
      gy = clamp((c.viewerY - y) / 160)
    } else if (this.present && o && o.span > 0.01) {
      const f = 0.5 / Math.tan((c.frontFov * Math.PI) / 360)
      gx = clamp((o.x - c.centerX) * 3)
      gy = clamp((c.centerY - o.y) * 3)
      // Only a known IPD and a reference observation allow a metric estimate.
      if (c.calibrated) {
        z = clamp((f * c.pupilMM) / o.span, 200, 1600)
        // The reference observation is at (viewerX, viewerY, distance).
        // Reconstruct the new eye position about the camera, preserving that anchor.
        x = c.frontOffsetX + ((c.viewerX - c.frontOffsetX) * z) / c.distance + ((o.x - c.centerX) * z) / f
        y =
          c.frontOffsetY +
          ((c.viewerY - c.frontOffsetY) * z) / c.distance +
          ((o.y - c.centerY) * z) / f / o.aspect
      }
    }
    this.gaze.x = lerp(this.gaze.x, gx, 1 - Math.exp(-dt * 7))
    this.gaze.y = lerp(this.gaze.y, gy, 1 - Math.exp(-dt * 7))
    const v = (this.viewer ??= { x: c.viewerX, y: c.viewerY, distance: c.distance })
    const a = 1 - Math.exp(-dt * (this.present || simulation ? 6 : 2))
    v.x = lerp(v.x, clamp(x, c.viewerX - 260, c.viewerX + 260), a)
    v.y = lerp(v.y, clamp(y, c.viewerY - 220, c.viewerY + 220), a)
    v.distance = lerp(v.distance, clamp(z, 150, 2000), a)
    return c.level === 3 ? v : { x: c.viewerX, y: c.viewerY, distance: c.distance }
  }
  stop() {
    this.sampler.stop()
    this.target = undefined
    this.present = null
    this.found = 0
    this.age.clear()
  }
}
