import { camera, CameraProvider, pattern } from '../camera/provider'
import { FaceTracker } from '../camera/tracking'
import { calibration, inverseQuad, type Viewer, type Intrinsics, type Point } from '../calibration/geometry'
import { Warp, type Source } from '../calibration/warp'
import { defaultLook, restoreLook } from './looks'
import { Sky } from './sky'
import { clamp, lerp } from '../motion/pose'
import { boardSettings, parseBoard, rearCamera } from '../calibration/placement'

export type Background =
  'sky' | 'dusk' | 'clear' | 'color' | 'picture' | 'video' | 'camera' | 'grid' | 'checker'
export function visuals() {
  return {
    mode: 'sky' as Background,
    p4Local: true,
    board: boardSettings(),
    look: defaultLook(),
    color: '#e1dcfd',
    base: true,
    subtitles: true,
    match: false,
    shadow: true,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    cal: calibration(),
    rear: camera(),
    front: camera(),
    orientation: { angle: 0, mirror: true, flip: false },
    simulation: false,
    eye: { x: 0, y: 0, distance: 480 } as Viewer,
  }
}
export type Visuals = ReturnType<typeof visuals>

// Treat persisted preferences as input. A previous camera or file is never reopened on boot.
type Saved = Record<string, unknown>
function record(v: unknown): Saved {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Saved) : {}
}
function fields(out: Saved, input: Saved, ranges: Record<string, [number, number]>) {
  for (const [key, current] of Object.entries(out)) {
    const value = input[key]
    if (typeof current === 'boolean' && typeof value === 'boolean') out[key] = value
    if (typeof current === 'number' && typeof value === 'number' && Number.isFinite(value) && ranges[key]) {
      out[key] = clamp(value, ...ranges[key])
    }
  }
}
function lens(input: unknown): Intrinsics | null {
  const r = record(input)
  const finite = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e6
  if (
    !['fx', 'fy', 'cx', 'cy', 'width', 'height'].every(k => finite(r[k])) ||
    !['fx', 'fy', 'width', 'height'].every(k => Number(r[k]) > 1) ||
    !Array.isArray(r.distortion) ||
    r.distortion.length !== 5 ||
    !r.distortion.every(finite)
  )
    return null
  const result: Intrinsics = {
    fx: Number(r.fx),
    fy: Number(r.fy),
    cx: Number(r.cx),
    cy: Number(r.cy),
    width: Number(r.width),
    height: Number(r.height),
    distortion: r.distortion,
  }
  if (finite(r.rms)) result.rms = Number(r.rms)
  return result
}
export function restoreVisuals(raw: unknown): Visuals {
  const v = visuals(),
    s = record(raw),
    c = record(s.cal),
    o = record(s.orientation)
  if (typeof s.mode === 'string' && ['sky', 'dusk', 'clear', 'color', 'grid', 'checker'].includes(s.mode))
    v.mode = s.mode as Background
  if (typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color)) v.color = s.color
  v.look = restoreLook(record(s.look))
  if (s.board) {
    try {
      v.board = parseBoard(s.board)
    } catch {
      /* Keep defaults for a damaged local draft. */
    }
  }
  fields(v, s, { scale: [0.45, 2.5], offsetX: [-0.45, 0.45], offsetY: [-0.45, 1] })
  for (const role of ['front', 'rear'] as const) {
    const cfg = record(s[role])
    fields(v[role], cfg, { width: [160, 4096], height: [120, 2160], fps: [1, 60] })
    if (typeof cfg.id === 'string' && cfg.id.length < 512) v[role].id = cfg.id
  }
  fields(v.orientation, o, {})
  if (typeof o.angle === 'number' && [0, 90, 180, 270].includes(o.angle)) v.orientation.angle = o.angle
  fields(v.eye, record(s.eye), { x: [-240, 240], y: [-210, 210], distance: [200, 1500] })
  fields(v.cal, c, {
    level: [1, 3],
    screenW: [10, 2000],
    screenH: [10, 2000],
    depth: [100, 5000],
    offsetX: [-250, 250],
    offsetY: [-250, 250],
    offsetZ: [-100, 90],
    distance: [150, 2000],
    viewerX: [-250, 250],
    viewerY: [-250, 250],
    zoom: [0.35, 4],
    panX: [-0.5, 0.5],
    panY: [-0.5, 0.5],
    rotation: [-180, 180],
    fov: [25, 115],
    cropX: [0, 0.85],
    cropY: [0, 0.85],
    brightness: [0.25, 2],
    gamma: [0.4, 2.4],
    contrast: [0.2, 2.2],
    warmth: [-1, 1],
    frontFov: [10, 160],
    pupilMM: [35, 90],
    centerX: [0, 1],
    centerY: [0, 1],
    frontOffsetX: [-200, 200],
    frontOffsetY: [-200, 200],
  })
  v.cal.level = Math.round(v.cal.level)
  if (Array.isArray(c.corners) && inverseQuad(c.corners) && c.corners.flat().every(n => Math.abs(n) <= 2)) {
    v.cal.corners = c.corners as Point[]
  }
  v.cal.intrinsics = lens(c.intrinsics)
  return v
}

export function importSync(raw: unknown) {
  const s = record(raw)
  if (s.format !== 'acrybit-p4' || s.version !== 1 || s.width !== 320 || s.height !== 480)
    throw Error('请选择 320 × 480 的 Acrybit P4 同步文件')
  const board = parseBoard(s.board)
  const input = record(s.camera)
  const camera = rearCamera(restoreVisuals({ cal: input }).cal)
  for (const [key, value] of Object.entries(camera)) {
    if (key === 'intrinsics' && value && typeof value === 'object') {
      if (
        Object.entries(value).every(([k, v]) => JSON.stringify(v) === JSON.stringify(record(input[key])[k]))
      )
        continue
    }
    if (JSON.stringify(input[key]) !== JSON.stringify(value)) throw Error('同步文件的取景或镜头参数无效')
  }
  return { board, camera }
}

export class Scene {
  private sky = new Sky()
  private warp?: Warp
  private cameras: CameraProvider
  private source?: Source
  private front?: HTMLVideoElement
  get frontVideo() {
    return this.front
  }
  private url = ''
  private generation = 0
  private sample = document.createElement('canvas')
  private recent = 0
  private luminance = 1
  private warmth = 0
  tracker = new FaceTracker()
  tracking = false
  constructor(
    public settings: Visuals,
    private warn: (s: string) => void,
    private changed: () => void,
  ) {
    this.sample.width = this.sample.height = 8
    this.cameras = new CameraProvider(roles => {
      if (roles.includes('rear')) void this.background('sky')
      if (roles.includes('front')) this.stopFront()
      this.warn('摄像头已断开，已释放采集资源')
    })
  }
  async background(mode: Background, file?: File) {
    const id = ++this.generation
    this.clearSource()
    const cfg = this.settings
    cfg.mode = mode
    try {
      if (mode === 'camera') {
        this.source = await this.cameras.acquire('rear', cfg.rear)
      } else if (mode === 'grid' || mode === 'checker') {
        this.source = pattern(mode)
      } else if (mode === 'picture' || mode === 'video') {
        if (!file) throw new Error('请选择本机文件')
        this.url = URL.createObjectURL(file)
        if (mode === 'picture') {
          const im = new Image()
          im.src = this.url
          await im.decode()
          if (id === this.generation) this.source = im
        } else {
          const clip = document.createElement('video')
          clip.loop = clip.muted = clip.playsInline = true
          clip.src = this.url
          this.source = clip
          await clip.play()
        }
      }
      if (this.source && !this.warp) this.warp = new Warp()
    } catch (e) {
      if (id !== this.generation) return
      this.clearSource()
      cfg.mode = 'sky'
      this.warn(
        mode === 'camera' ? '无法打开后摄，请检查设备或权限。' : (e as Error).message || '无法读取背景',
      )
    }
    this.changed()
  }
  private clearSource() {
    this.cameras.release('rear')
    if (this.url) {
      if (this.source instanceof HTMLVideoElement) {
        this.source.pause()
        this.source.removeAttribute('src')
        this.source.load()
      }
      URL.revokeObjectURL(this.url)
      this.url = ''
    }
    this.source = undefined
  }
  get rearVideo() {
    if (
      (this.settings.mode === 'video' || this.settings.mode === 'camera') &&
      this.source instanceof HTMLVideoElement
    ) {
      return this.source
    }
  }
  async startFront(model?: ArrayBuffer) {
    this.stopFront()
    this.tracking = true
    this.changed()
    try {
      this.front = await this.cameras.acquire('front', this.settings.front)
      if (!this.tracking) return
      this.tracker.start(e => {
        this.stopFront()
        this.warn(e)
      }, model)
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
      this.stopFront()
      this.warn('无法打开前摄，请检查设备权限或使用模拟观察点')
    }
    this.changed()
  }
  stopFront() {
    this.front = undefined
    this.tracking = false
    this.tracker.stop()
    this.cameras.release('front')
    this.changed()
  }
  pause() {
    this.stopFront()
    if (this.settings.mode === 'camera') void this.background('sky')
    this.cameras.close()
  }
  dispose() {
    this.generation++
    this.clearSource()
    this.pause()
    this.warp?.dispose()
  }
  private matchLight(frame: HTMLCanvasElement, now: number) {
    if (now - this.recent < 280) return
    this.recent = now
    const ctx = this.sample.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(frame, 0, 0, 8, 8)
    const pixels = ctx.getImageData(0, 0, 8, 8).data
    let brightness = 0,
      warm = 0
    for (let i = 0; i < pixels.length; i += 4) {
      brightness += 0.21 * pixels[i] + 0.72 * pixels[i + 1] + 0.07 * pixels[i + 2]
      warm += pixels[i] - pixels[i + 2]
    }
    this.warmth = lerp(this.warmth, clamp(warm / (64 * 110)), 0.4)
    this.luminance = lerp(this.luminance, clamp(0.77 + (0.33 * brightness) / (255 * 64), 0.77, 1.12), 0.4)
  }
  track(now: number, dt: number): Viewer {
    const s = this.settings
    if (this.front) void this.tracker.detect(this.front, now, s.orientation)
    return this.tracker.update(s.cal, dt, s.simulation ? s.eye : null)
  }
  paint(ctx: CanvasRenderingContext2D, w: number, h: number, now: number, viewer: Viewer) {
    const s = this.settings
    if (s.mode === 'sky' || s.mode === 'dusk') {
      this.sky.draw(ctx, w, h, now, s.mode === 'dusk')
    } else if (s.mode === 'clear') {
      ctx.clearRect(0, 0, w, h)
    } else if (this.source && this.warp) {
      try {
        const frame = this.warp.render(this.source, w, h, s.cal, viewer)
        if (frame) {
          ctx.drawImage(frame, 0, 0)
          if (s.match) this.matchLight(frame, now)
        } else ctx.clearRect(0, 0, w, h)
      } catch {
        ctx.clearRect(0, 0, w, h)
        this.warn('背景变换失败，已恢复默认场景')
        void this.background('sky')
      }
    } else {
      ctx.fillStyle = s.color
      ctx.fillRect(0, 0, w, h)
    }
  }
  tone() {
    if (!this.settings.match || !this.source) return 'none'
    return (
      'brightness(' +
      this.luminance +
      ') sepia(' +
      Math.abs(this.warmth) * 0.24 +
      ') hue-rotate(' +
      (this.warmth < 0 ? 175 : 0) +
      'deg)'
    )
  }
}
