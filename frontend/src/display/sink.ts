import { payloadCRC } from './p4Wire'
import type { Display, Framing, HostDisplayEvent, PanelEvent, Parameter } from '../network/types'
import type { AvatarPose, AvatarState } from '../motion/pose'
import { toNormal } from '../motion/pose'
import { gestures, type Action } from '../motion/gestures'
import { p4Grid } from '../calibration/p4'
import type { Calibration, Viewer } from '../calibration/geometry'
import { lookCode, type LookId } from '../compositor/looks'
import kit from '../../../tools/device_simulator/waveshare.json'

const usbInterval = 1000 / kit.display.fps
const poseInterval = 1000 / 30

// The wire carries values *after* motion mixing and Cubism physics. Collapse
// oscillator chains to the tips supported by the resident renderer.
const physics = new Map([
  ['ParamHairBack1C3', 17],
  ['ParamHairBack1L3', 18],
  ['ParamHairBack1R3', 19],
  ['ParamHairFront2C2', 20],
  ['ParamArmLSwing', 21],
  ['ParamArmRSwing', 22],
  ['ParamMouthSpring', 23],
])
export function motionPacket(p: AvatarPose, params: Parameter[]) {
  const msg = new Uint8Array(28)
  msg.set([80, 52, 80, 83])
  const values = [
    p.head.yaw,
    p.head.pitch,
    p.head.roll,
    p.body.yaw,
    p.body.pitch,
    p.body.roll,
    p.gaze.x,
    p.gaze.y,
    p.eyes.left_open,
    p.eyes.right_open,
    p.eyes.smile,
    p.brows.left,
    p.brows.right,
    p.brows.angle,
    p.mouth.form,
    p.mouth.open,
    p.breath,
  ]
  const quantize = (x: number) => Math.round(Math.max(-1, Math.min(1, x)) * 127)
  values.forEach((x, i) => (msg[4 + i] = quantize(x)))
  for (const param of params) {
    const index = physics.get(param.id)
    if (index !== undefined) msg[4 + index] = quantize(toNormal(param, param.current))
  }
  return msg
}
const usbBytes = 8 + 9 * 13 * 4 + 320 * 480 * 4
// Allow small control messages, but don't pile up frame-sized writes on the host socket.
const controlBytes = 4096
const advance = (now: number, next: number, interval: number) =>
  (!next || now - next >= interval ? now : next) + interval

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
  localCharacter = ''
  private pendingCharacter = ''
  panel?: PanelEvent
  private saving?: { crc: number; finish: (error?: string) => void }
  get canAdjust() {
    return !this.closed && this.ws?.readyState === 1 && this.usb && this.panel?.placement === true
  }
  get writableControl() {
    return this.canAdjust && !this.pendingCharacter && this.ws!.bufferedAmount <= controlBytes
  }
  get canPeace() {
    return (
      this.canAdjust &&
      this.panel?.peace === true &&
      typeof this.panel.peace_active === 'boolean' &&
      this.panel.characters?.[0] === 'myoukin' &&
      this.panel.character_index === 0 &&
      this.localCharacter === 'myoukin' &&
      !this.pendingCharacter
    )
  }
  private pendingPeace?: { active: boolean; until: number }
  get peaceActive() {
    if (!this.canPeace) return false
    const request = this.pendingPeace
    if (request && performance.now() < request.until) return request.active
    return !!this.panel?.peace_active
  }
  get canPreview() {
    return this.canAdjust && this.localPlayback && this.panel?.preview === true && !this.pendingCharacter
  }
  private previewReply?: (jpeg?: Blob) => void
  async previewFrame(rear = false) {
    const ws = this.ws
    if (!ws || !this.canPreview || this.previewReply || ws.bufferedAmount > controlBytes) return
    return new Promise<Blob | undefined>(resolve => {
      const finish = (jpeg?: Blob) => {
        clearTimeout(timeout)
        this.previewReply = undefined
        resolve(jpeg)
      }
      const timeout = setTimeout(finish, 1000)
      this.previewReply = finish
      ws.send(new TextEncoder().encode(rear && this.panel?.rear_preview ? 'P4BG' : 'P4PV'))
    })
  }
  async adjust(
    character: string,
    view: Framing,
    x: number,
    y: number,
    zoom: number,
    auto: boolean,
    exposure: number,
    grid: Uint8Array,
    save: boolean,
  ): Promise<void> {
    const ws = this.ws
    if (!ws || !this.canAdjust) throw new Error('设备离线或固件不支持校准同步')
    const slot = this.panel?.characters?.indexOf(character) ?? -1
    if (slot < 0 || slot > 3) throw new Error('设备中没有这个角色')
    if (
      ![x, y, zoom, exposure].every(Number.isInteger) ||
      Math.abs(x) > 320 ||
      Math.abs(y) > 480 ||
      zoom < 50 ||
      zoom > 200 ||
      exposure < 52 ||
      exposure > 104 ||
      grid.byteLength !== 468 ||
      (view !== 'upper' && view !== 'full')
    )
      throw new Error('校准参数超出范围')
    if (save && this.saving) throw new Error('正在保存上一次校准')
    if (ws.bufferedAmount > 1024 * 1024) {
      if (save) throw new Error('设备连接繁忙，请稍后保存')
      return
    }
    const msg = new Uint8Array(484)
    msg.set([80, 52, 67, 70, 1, slot, +(view === 'upper'), +save])
    const data = new DataView(msg.buffer)
    data.setInt16(8, x)
    data.setInt16(10, y)
    data.setUint16(12, zoom)
    msg[14] = +auto
    msg[15] = exposure
    msg.set(grid, 16)
    if (!save) return ws.send(msg)
    return new Promise<void>((resolve, reject) => {
      const finish = (error?: string) => {
        clearTimeout(timeout)
        this.saving = undefined
        if (error) reject(new Error(error))
        else resolve()
      }
      const timeout = setTimeout(() => finish('等待设备确认保存超时'), 6500)
      this.saving = { crc: payloadCRC(msg.subarray(4)), finish }
      try {
        ws.send(msg)
      } catch {
        finish('无法发送设备校准')
      }
    })
  }
  private motionNext = 0
  motionSent = 0
  private lastMotion?: Uint8Array
  private motionAt = 0
  panelControl(flags: number) {
    if (!Number.isInteger(flags) || flags < 0 || flags > 255 || (flags & 3) === 3) return
    if (flags & 64) {
      if (!this.canPeace) return
      this.pendingPeace = { active: !!(flags & 128), until: performance.now() + 1500 }
    } else if (flags & 128) return
    if (this.panel && this.ws?.readyState === 1) this.ws.send(new Uint8Array([80, 52, 85, 73, flags]))
  }
  motion(now: number, character: string, pose: AvatarPose, params: Parameter[]) {
    if (
      !this.driving(character) ||
      this.ws?.readyState !== 1 ||
      this.ws.bufferedAmount > controlBytes ||
      now + 0.6 < this.motionNext
    )
      return
    this.motionNext = advance(now, this.motionNext, poseInterval)
    const msg = motionPacket(pose, params)
    if (now - this.motionAt < 300 && this.lastMotion?.every((b, i) => b === msg[i])) return
    this.ws.send(msg)
    this.motionSent++
    this.motionAt = now
    this.lastMotion = msg
  }
  private preferLocal = true
  private lastControl?: Uint8Array
  private usbNext = 0
  private usbSeq = 0
  private usbSentAt = -1
  private usbBuffer?: Uint8Array
  private expressions: string[] = []
  config?: Display
  sent = 0
  get missingCharacter() {
    const id = this.framing?.character
    // Older boards may only advertise the active character, without a roster.
    return (
      !!id && !!this.localCharacter && id !== this.localCharacter && !this.panel?.characters?.includes(id)
    )
  }
  get localPlayback() {
    return this.preferLocal && !!this.localCharacter && !this.missingCharacter
  }
  get supportsLookMotion() {
    return typeof this.panel?.look_motion === 'boolean'
  }
  get streamingUsb() {
    return this.usb && !this.localPlayback
  }
  get active() {
    return this.streamingUsb || this.frames > 0 || this.poses > 0
  }
  driving(character: string) {
    return (
      this.localPlayback &&
      !this.pendingCharacter &&
      character === this.localCharacter &&
      !!this.panel &&
      !this.panel.asleep
    )
  }
  get writable() {
    return (
      (this.streamingUsb || this.poses > 0 || (this.frames > 0 && !this.pending)) &&
      this.ws?.readyState === 1 &&
      this.ws.bufferedAmount <= controlBytes
    )
  }
  get showingFrames() {
    return this.frames > 0
  }
  needsFrame(now: number) {
    return (
      this.showingFrames &&
      !this.pending &&
      (this.usbSentAt === now || this.writable) &&
      now + 0.6 >= this.nextFrame
    )
  }
  needsUsb(now: number) {
    return this.streamingUsb && this.writable && now + 0.6 >= this.usbNext
  }
  setLocalPlayback(on: boolean) {
    if (on === this.preferLocal) return
    this.preferLocal = on
    this.lastControl = undefined
    this.pendingCharacter = ''
    this.usbNext = 0
  }
  localControl(
    view: Framing,
    look: LookId,
    strength: number,
    speaking: boolean,
    calibration: Calibration,
    eye?: Viewer,
    lookMotion = true,
    character = '',
  ) {
    const ws = this.ws
    if (
      !this.localPlayback ||
      this.pendingCharacter ||
      ws?.readyState !== 1 ||
      ws.bufferedAmount > controlBytes
    )
      return
    const roster = this.panel?.characters
    const choice = roster?.indexOf(character) ?? -1
    const index = choice >= 0 ? choice : (this.panel?.character_index ?? 0)
    if (roster && (index < 0 || index > 3 || !roster[index])) return
    const target = roster?.[index] ?? this.localCharacter
    const grid = p4Grid(calibration, eye)
    const msg = new Uint8Array(8 + grid.length)
    msg.set([
      80,
      52,
      76,
      67,
      +(view === 'upper'),
      lookCode[look],
      Math.round(Math.min(100, Math.max(0, strength))),
      +(speaking && (!character || character === target)) |
        (index << 1) |
        (this.supportsLookMotion && !lookMotion ? 0x80 : 0),
    ])
    msg.set(grid, 8)
    if (this.lastControl?.every((byte, index) => byte === msg[index])) return
    ws.send(msg)
    this.lastControl = msg
    if (target !== this.localCharacter) this.pendingCharacter = target
  }
  foreground(ctx: CanvasRenderingContext2D, now: number, calibration: Calibration, eye?: Viewer) {
    if (!this.needsUsb(now)) return
    const grid = p4Grid(calibration, eye)
    const pixels = ctx.getImageData(0, 0, 320, 480).data
    // WebSocket.send snapshots the typed array before returning.
    const msg = (this.usbBuffer ??= new Uint8Array(usbBytes))
    msg.set([80, 52, 70, 71]) // P4FG, local host socket only
    new DataView(msg.buffer).setUint32(4, this.usbSeq++)
    msg.set(grid, 8)
    msg.set(pixels, 8 + grid.length)
    this.ws?.send(msg)
    this.usbSentAt = now
    this.usbNext = advance(now, this.usbNext, usbInterval)
    this.sent++
  }
  private framing?: { type: 'framing'; view: Framing; upper_only: boolean; character?: string }
  setView(view: Framing, upperOnly = false, character?: string) {
    if (character !== this.framing?.character) {
      // Returning from foreground streaming must explicitly wake the resident renderer,
      // even when its last SET used exactly the same filter, framing and slot.
      this.lastControl = undefined
      this.pendingCharacter = ''
      this.lastMotion = undefined
    }
    this.framing = {
      type: 'framing',
      view: upperOnly ? 'upper' : view,
      upper_only: upperOnly,
      character: character || undefined,
    }
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(this.framing))
  }
  connect(
    touch: (x: number, y: number, usb?: boolean) => void,
    update: (view?: Framing) => void,
    stop: () => void,
    panel?: (event: PanelEvent) => void,
  ) {
    if (this.closed) return
    const ws = (this.ws = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/host',
    ))
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => {
      if (this.framing) ws.send(JSON.stringify(this.framing))
      this.capabilities(this.expressions)
    }
    ws.onmessage = event => {
      if (event.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event.data)
        if (bytes[0] === 80 && bytes[1] === 52 && bytes[2] === 80 && bytes[3] === 86)
          this.previewReply?.(
            this.canPreview && bytes.length <= 256 * 1024 && bytes[4] === 255 && bytes[5] === 216
              ? new Blob([bytes.subarray(4)], { type: 'image/jpeg' })
              : undefined,
          )
        return
      }
      const data: HostDisplayEvent = JSON.parse(event.data)
      if (data.type === 'demand') {
        if (!this.frames || this.config?.fps !== data.display.fps) this.nextFrame = 0
        if (!this.poses) this.nextPose = 0
        if (!this.usb) this.usbNext = 0
        if (!data.frames) this.resetEncoder()
        this.config = data.display
        this.frames = data.frames
        this.poses = data.poses
        this.usb = !!data.p4
        if (!this.usb || !data.p4_panel?.placement) this.saving?.finish('校准中断，设备已断开')
        const character = this.usb && data.p4_local ? data.p4_local : ''
        if (character !== this.localCharacter) {
          this.pendingPeace = undefined
          this.previewReply?.()
          if (character !== this.pendingCharacter) this.lastControl = undefined
          this.lastMotion = undefined
          this.pendingCharacter = ''
          this.localCharacter = character
          this.panel = data.p4_panel ?? undefined
          if (this.panel) panel?.(this.panel)
        }
        const stale = this.framing && !!data.upper_only !== this.framing.upper_only
        if (this.framing && data.view && !stale) this.framing.view = data.view
        update(stale ? undefined : data.view)
      } else if (data.type === 'p4cfg') {
        if (this.saving && this.saving.crc === data.crc)
          this.saving.finish(data.ok ? undefined : '设备未确认保存校准')
      } else if (data.type === 'p4panel') {
        this.panel = data
        const active = data.characters?.[data.character_index ?? -1]
        const last = this.lastControl
        // A physical button can change the board without a matching SET from Studio.
        if (
          last &&
          (last[4] !== +data.upper ||
            last[5] !== data.look ||
            last[6] !== data.strength ||
            (data.character_index != null && ((last[7] >> 1) & 3) !== data.character_index))
        )
          this.lastControl = undefined
        if (active && active !== this.localCharacter) {
          this.pendingPeace = undefined
          this.previewReply?.()
          this.localCharacter = active
          this.pendingCharacter = ''
          this.lastMotion = undefined
          update()
        }
        if (this.pendingPeace?.active === data.peace_active) this.pendingPeace = undefined
        panel?.(data)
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
      this.pendingPeace = undefined
      this.previewReply?.()
      this.saving?.finish('校准中断，本地连接已断开')
      this.frames = this.poses = 0
      this.usb = false
      this.localCharacter = ''
      this.pendingCharacter = ''
      this.panel = undefined
      this.lastControl = undefined
      this.resetEncoder()
      if (!this.closed) update()
      if (!this.closed) this.retry = window.setTimeout(() => this.connect(touch, update, stop, panel), 1800)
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
    // Stage submits the transparent USB foreground first, then fills its background
    // for the network. Don't count that same tick's 614876-byte write as congestion.
    if (!this.config || ws?.readyState !== 1 || (this.usbSentAt !== now && !this.writable)) return
    const encode = this.needsFrame(now)
    if (this.poses > 0 && now + 0.6 >= this.nextPose) {
      this.nextPose = advance(now, this.nextPose, poseInterval)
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
    if (!encode) return
    const interval = 1000 / this.config.fps
    // Carry fractional intervals at 60/24 Hz, but never repay a stalled encoder with a burst.
    this.nextFrame = advance(now, this.nextFrame, interval)
    this.pending = true
    const display = this.config
    const fit = Math.min(display.width / canvas.width, display.height / canvas.height)
    this.frameRect = [(canvas.width * fit) / display.width, (canvas.height * fit) / display.height]
    if (!this.worker) {
      const worker = (this.worker = new Worker(new URL('./encoder.worker.ts', import.meta.url), {
        type: 'module',
      }))
      worker.onmessage = e => {
        if (this.worker !== worker) return
        this.pending = false
        const budget = controlBytes + (this.streamingUsb ? usbBytes : 0)
        if (e.data && ws.readyState === 1 && ws.bufferedAmount <= budget && this.frames) {
          ws.send(e.data)
          this.sent++
        }
      }
      worker.onerror = () => {
        if (this.worker === worker) this.resetEncoder()
      }
    }
    const timestamp = Date.now()
    const worker = this.worker
    createImageBitmap(canvas)
      .then(image => {
        if (this.closed || this.worker !== worker) {
          image.close()
          return
        }
        worker.postMessage({ image, display, seq: this.seq++ >>> 0, timestamp }, [image])
      })
      .catch(() => {
        if (this.worker === worker) this.pending = false
      })
  }
  private resetEncoder() {
    this.worker?.terminate()
    this.worker = undefined
    this.pending = false
  }
  close() {
    this.closed = true
    this.previewReply?.()
    this.saving?.finish('校准中断，工作室已关闭')
    clearTimeout(this.retry)
    // A normal desktop exit can happen mid-sentence. Leave the standalone portrait at rest.
    if (this.lastControl && this.lastControl[7] & 1 && this.ws?.readyState === 1) {
      const rest = this.lastControl.slice()
      rest[7] &= ~1
      this.ws.send(rest)
      this.lastControl = rest
    }
    this.ws?.close()
    this.resetEncoder()
  }
}
