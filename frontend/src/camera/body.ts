import { CameraSampler } from './sampler'
import { Freshness } from './freshness'
import type { Orientation } from './tracking'
import { fingerBones, type HandSample } from '../motion/fingers'
import { solveBody } from '../motion/tracking'
import type { Skeleton } from '../motion/performance'

type Wrist = { x: number; y: number; visibility: number }
type Detected = {
  points?: Parameters<typeof solveBody>[0]
  wrists?: Wrist[]
  hands?: (HandSample & { wrist: Wrist })[]
}
class Detector {
  private sampler: CameraSampler
  private age = new Freshness()
  private latest?: Skeleton
  constructor(private fingers: boolean) {
    this.sampler = fingers ? new CameraSampler(544, 100) : new CameraSampler(384, 66)
  }
  start(
    model: ArrayBuffer | undefined,
    error: (handOnly: boolean) => void,
    resolve: (data: Detected, previous?: Skeleton) => Skeleton | undefined,
  ) {
    this.stop()
    const worker = new Worker(new URL('./body.worker.ts', import.meta.url), { type: 'module' })
    this.sampler.start<Detected>(
      worker,
      model,
      (data, now) => {
        const next = resolve(data, this.sample(now))
        if (next) {
          this.latest = next
          this.age.observe(now)
        }
      },
      reason => {
        console.warn(reason)
        this.stop()
        error(this.fingers)
      },
      this.fingers,
    )
  }
  detect(video: HTMLVideoElement, t: number, orientation: Orientation) {
    return this.sampler.detect(video, t, orientation)
  }
  sample(t: number) {
    return this.age.recent(t) ? this.latest : undefined
  }
  stop() {
    this.sampler.stop()
    this.latest = undefined
    this.age.clear()
  }
}
export class BodyTracker {
  private body = new Detector(false)
  private hands = new Detector(true)
  private wrists?: Wrist[]
  start(error: (handOnly: boolean) => void, fingers = false, model?: ArrayBuffer, handModel?: ArrayBuffer) {
    this.stop()
    this.body.start(model, error, ({ points, wrists }, previous) => {
      this.wrists = wrists
      if (points) return solveBody(points, previous)
    })
    if (fingers)
      this.hands.start(handModel, error, ({ hands }, previous) => {
        if (!hands?.length) return
        const result: Skeleton = { bones: {} }
        const wrists = this.body.sample(performance.now()) && this.wrists
        for (const hand of hands) {
          if (wrists?.length === 2 && wrists.every(v => v.visibility > 0.45)) {
            const distance = (w: Wrist) => Math.hypot(w.x - hand.wrist.x, w.y - hand.wrist.y)
            hand.side = distance(wrists[0]) < distance(wrists[1]) ? 'left' : 'right'
          }
          Object.assign(result.bones, fingerBones(hand, previous))
        }
        return result
      })
  }
  detect(video: HTMLVideoElement, t: number, orientation: Orientation) {
    void this.body.detect(video, t, orientation)
    void this.hands.detect(video, t, orientation)
  }
  sample(t: number) {
    const body = this.body.sample(t),
      hands = this.hands.sample(t)
    if (body && hands) return { bones: { ...body.bones, ...hands.bones } }
    return body ?? hands
  }
  stop() {
    this.body.stop()
    this.hands.stop()
    this.wrists = undefined
  }
}
