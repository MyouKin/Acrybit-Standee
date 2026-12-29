import type { Orientation } from './tracking'

/** One frame in flight per detector. Measure the whole round trip, including
 * bitmap conversion. Fast devices follow a 30 fps camera, while slower workers
 * yield time to the renderer instead of continuously queueing stale frames. */
export class CameraSampler {
  private worker?: Worker
  private busy = true
  private last = -Infinity
  private mediaTime = -1
  private started = 0
  private interval = 0
  constructor(
    private width: number,
    private initialInterval: number,
  ) {}
  start<T>(
    worker: Worker,
    model: ArrayBuffer | undefined,
    receive: (data: T, now: number) => void,
    fail: (error: string) => void,
    fingers = false,
  ) {
    this.stop()
    this.worker = worker
    this.interval = this.initialInterval
    const error = (reason: string) => {
      if (worker !== this.worker) return
      this.stop()
      fail(reason)
    }
    worker.onerror = e => error(e.message)
    worker.onmessage = ({ data }: MessageEvent<T & { ready?: boolean; error?: string }>) => {
      if (worker !== this.worker) return
      this.busy = false
      if (data.error) return error(data.error)
      if (data.ready) return
      const now = performance.now()
      const cost = Math.min(250, (now - this.started) * 1.65)
      this.interval = Math.max(cost, this.interval * 0.8 + cost * 0.2)
      receive(data, now)
    }
    worker.postMessage({ model, fingers }, model ? [model] : [])
  }
  async detect(video: HTMLVideoElement, t: number, orientation: Orientation) {
    const worker = this.worker
    if (
      this.busy ||
      !worker ||
      video.readyState < 2 ||
      !video.videoWidth ||
      !video.videoHeight ||
      t - this.last < Math.max(1000 / 30, this.interval) - 2 ||
      this.mediaTime === video.currentTime
    )
      return
    this.last = t
    this.mediaTime = video.currentTime
    this.started = performance.now()
    this.busy = true
    let image: ImageBitmap | undefined
    try {
      const width = Math.min(video.videoWidth, this.width)
      image = await createImageBitmap(video, {
        resizeWidth: width,
        resizeHeight: Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth)),
      })
      if (worker === this.worker) worker.postMessage({ image, t, ...orientation }, [image])
      else image.close()
    } catch {
      image?.close()
      if (worker === this.worker) this.busy = false
    }
  }
  stop() {
    this.worker?.terminate()
    this.worker = undefined
    this.busy = true
    this.mediaTime = -1
    this.last = -Infinity
  }
}
