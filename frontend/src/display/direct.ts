import { reactive } from 'vue'
import { android, AndroidP4 } from '../network/android'
import { BrowserP4, serialChooser, type ForegroundLink } from '../network/serial'
import { p4Grid } from '../calibration/p4'
import type { Calibration } from '../calibration/geometry'

// Select incremental updates only after firmware capability negotiation.
// A fresh image is sampled only when the previous CRC has been acknowledged.
export class DirectDisplay {
  readonly state = reactive({
    available: !!(android || serialChooser()) && typeof OffscreenCanvas !== 'undefined',
    status: 'off' as 'off' | 'waiting' | 'ready',
    frames: 0,
    fps: 0,
    tiles: false,
  })
  private link?: ForegroundLink
  private worker?: Worker
  private deadline = 0
  private pending = false
  private sample = 0
  private count = 0
  private next = 0
  private seq = 0
  constructor(private warn: (msg: string) => void) {}
  async connect() {
    if (this.link) return
    const link: ForegroundLink = android ? new AndroidP4() : new BrowserP4(serialChooser()!)
    this.link = link
    this.state.status = 'waiting'
    try {
      const tiles = await link.open()
      if (this.link !== link) return
      const worker = (this.worker = new Worker(new URL('./p4.worker.ts', import.meta.url), {
        type: 'module',
      }))
      const fail = (error: Error) => {
        if (this.link !== link) return
        this.close()
        this.warn(error.message || 'P4 送屏已断开')
      }
      worker.onerror = () => fail(Error('P4 编码器未能启动'))
      worker.onmessage = async ({ data }) => {
        if (this.link !== link) return
        if (data?.error) return fail(Error(data.error))
        try {
          await link.send(data)
          if (this.link !== link) return
          clearTimeout(this.deadline)
          this.pending = false
          this.state.frames++
          this.count++
          const now = performance.now()
          if (now - this.sample >= 1000) {
            this.state.fps = Math.round((this.count * 10000) / (now - this.sample)) / 10
            this.count = 0
            this.sample = now
          }
        } catch (e) {
          fail(e as Error)
        }
      }
      this.sample = performance.now()
      this.count = this.next = 0
      Object.assign(this.state, { status: 'ready', frames: 0, fps: 0, tiles })
    } catch (e) {
      if (this.link === link) {
        this.close()
        if ((e as Error).name !== 'NotFoundError') this.warn((e as Error).message || '无法连接 P4')
      }
    }
  }
  needsFrame(now: number) {
    return this.state.status === 'ready' && !this.pending && now + 0.5 >= this.next
  }
  present(ctx: CanvasRenderingContext2D, now: number, calibration: Calibration) {
    if (!this.worker || !this.needsFrame(now)) return
    const pixels = ctx.getImageData(0, 0, 320, 480)
    this.pending = true
    this.next = now + 1000 / 30
    this.deadline = window.setTimeout(() => {
      this.close()
      this.warn('P4 送屏超时，请检查数据线后重连')
    }, 4000)
    this.worker.postMessage({ pixels, grid: p4Grid(calibration), seq: this.seq++, tiles: this.state.tiles }, [
      pixels.data.buffer,
    ])
  }
  close() {
    clearTimeout(this.deadline)
    this.worker?.terminate()
    this.worker = undefined
    void this.link?.close().catch(() => {})
    this.link = undefined
    this.state.status = 'off'
    this.pending = false
  }
}
