import type { Display, Framing, HostDisplayEvent } from '../network/types'
import type { AvatarPose, AvatarState } from '../motion/pose'
import { gestures, type Action } from '../motion/gestures'
import { p4Grid } from '../calibration/p4'
import type { Calibration, Viewer } from '../calibration/geometry'

export interface DisplaySink {
  present(
    canvas: HTMLCanvasElement,
    now: number,
    pose: AvatarPose,
    state: AvatarState,
    actions?: Action[],
    expression?: string,
  ): void
  close(): void
}
export class RemoteDisplay implements DisplaySink {
  private ws?: WebSocket
  private worker?: Worker
  private pending = false
  private seq = 0
  private nextFrame = 0
  private frameRect = [1, 1]
  private nextPose = 0
  private closed = false
  private retry = 0
  private frames = 0
  private poses = 0
  usb = false
  private usbNext = 0
  private usbSeq = 0
  private expressions: string[] = []
  config?: Display
  sent = 0
  get active() {
    return this.usb || this.frames > 0 || this.poses > 0
  }
  get writable() {
    return this.active && !this.pending && this.ws?.readyState === 1 && this.ws.bufferedAmount <= 512 * 1024
  }
  get showingFrames() {
    return this.frames > 0
  }
  needsFrame(now: number) {
    return this.showingFrames && this.writable && now + 0.6 >= this.nextFrame
  }
  needsUsb(now: number) {
    return this.usb && this.writable && now >= this.usbNext
  }
  foreground(ctx: CanvasRenderingContext2D, now: number, calibration: Calibration, eye?: Viewer) {
    if (!this.needsUsb(now)) return
    const grid = p4Grid(calibration, eye)
    const pixels = ctx.getImageData(0, 0, 320, 480).data
    const msg = new Uint8Array(8 + grid.length + pixels.length)
    msg.set([80, 52, 70, 71]) // P4FG, local host socket only
    new DataView(msg.buffer).setUint32(4, this.usbSeq++)
    msg.set(grid, 8)
    msg.set(pixels, 8 + grid.length)
    this.ws?.send(msg)
    this.usbNext = (now - this.usbNext >= 1000 / 12 ? now : this.usbNext) + 1000 / 12
    this.sent++
  }
  setView(view: Framing) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'framing', view }))
  }
  connect(
    touch: (x: number, y: number, usb?: boolean) => void,
    update: (view?: Framing) => void,
    stop: () => void,
  ) {
    if (this.closed) return
    const ws = (this.ws = new WebSocket('ws://' + location.host + '/api/host'))
    ws.onopen = () => this.capabilities(this.expressions)
    ws.onmessage = event => {
      const data: HostDisplayEvent = JSON.parse(event.data)
      if (data.type === 'demand') {
        if (!this.frames || this.config?.fps !== data.display.fps) this.nextFrame = 0
        this.config = data.display
        this.frames = data.frames
        this.poses = data.poses
        this.usb = !!data.p4
        update(data.view)
      } else if (data.type === 'button') {
        if (data.button === 'tap') touch(0.5, 0.5)
        if (data.button === 'stop') stop()
      } else if (data.type === 'p4touch') {
        touch(data.x, data.y, true)
      } else if (data.type === 'touch') {
        // Undo the exact letterbox used by the worker before hit testing the host.
        const x = 0.5 + (data.x - 0.5) / this.frameRect[0],
          y = 0.5 + (data.y - 0.5) / this.frameRect[1]
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) touch(x, y)
      }
    }
    ws.onclose = () => {
      this.frames = this.poses = 0
      this.usb = false
      if (!this.closed) update()
      if (!this.closed) this.retry = window.setTimeout(() => this.connect(touch, update, stop), 1800)
    }
  }
  capabilities(expressions: string[]) {
    this.expressions = expressions
    if (this.ws?.readyState === 1)
      this.ws.send(JSON.stringify({ type: 'capabilities', gestures: Object.keys(gestures), expressions }))
  }
  present(
    canvas: HTMLCanvasElement,
    now: number,
    pose: AvatarPose,
    state: AvatarState,
    actions: Action[] = [],
    expression?: string,
  ) {
    const ws = this.ws
    if (!this.config || ws?.readyState !== 1 || ws.bufferedAmount > 512 * 1024) return
    if (this.poses > 0 && now + 0.6 >= this.nextPose) {
      this.nextPose = (now - this.nextPose >= 50 ? now : this.nextPose) + 50
      ws.send(
        JSON.stringify({
          type: 'pose',
          timestamp: Date.now(),
          pose,
          state,
          gestures: actions.filter(a => a.start <= now).map(a => a.gesture),
          expressions: expression ? [expression] : [],
        }),
      )
    }
    if (!this.needsFrame(now)) return
    const interval = 1000 / this.config.fps
    // Carry fractional intervals at 60/24 Hz, but never repay a stalled encoder with a burst.
    this.nextFrame = (now - this.nextFrame >= interval ? now : this.nextFrame) + interval
    this.pending = true
    const display = this.config
    const fit = Math.min(display.width / canvas.width, display.height / canvas.height)
    this.frameRect = [(canvas.width * fit) / display.width, (canvas.height * fit) / display.height]
    if (!this.worker) {
      this.worker = new Worker(new URL('./encoder.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = e => {
        this.pending = false
        if (e.data && this.ws?.readyState === 1 && this.ws.bufferedAmount < 512 * 1024 && this.frames) {
          this.ws.send(e.data)
          this.sent++
        }
      }
      this.worker.onerror = () => {
        this.pending = false
        this.worker?.terminate()
        this.worker = undefined
      }
    }
    const timestamp = Date.now()
    createImageBitmap(canvas)
      .then(image => {
        if (this.closed || !this.worker) {
          image.close()
          return
        }
        this.worker.postMessage({ image, display, seq: this.seq++ >>> 0, timestamp }, [image])
      })
      .catch(() => {
        this.pending = false
      })
  }
  close() {
    this.closed = true
    clearTimeout(this.retry)
    this.ws?.close()
    this.worker?.terminate()
  }
}
