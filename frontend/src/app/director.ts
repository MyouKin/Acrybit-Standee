import { reactive } from 'vue'
import type { Avatar } from '../avatar/avatar'
import type { Character, Parameter } from '../network/types'
import type { Scene } from '../compositor/scene'
import { VmcInput } from '../network/vmc'
import type { Frame } from '../motion/controller'
import { BodyTracker } from '../camera/body'
import { clamp } from '../motion/pose'
import { cameraBones } from '../motion/tracking'
import {
  captureFrame,
  checkClip,
  drive,
  duration,
  facePose,
  maxBytes,
  maxDuration,
  sampleClip,
  storedFrameBytes,
  type Keyframe,
  type PerformanceClip,
  type Channels,
  type Skeleton,
} from '../motion/performance'

type Input = 'idle' | 'camera' | 'vmc' | 'xr'
export type VisionModels = { face: ArrayBuffer; body: ArrayBuffer; hands?: ArrayBuffer }

export class PerformanceDirector {
  // Only the control surface is reactive. Do not proxy motion samples or GL objects.
  readonly state = reactive({
    ready: false,
    source: 'idle' as Input,
    port: 39539,
    signal: '',
    body: false,
    fingers: false,
    armed: false,
    recording: false,
    recordTime: 0,
    takes: 0,
    playing: false,
    active: false,
    position: 0,
    duration: 0,
    pendingFiles: 0,
    speed: 1,
    loop: false,
    name: '',
    dirty: false,
    format: '',
    channelCount: 0,
  })
  private imports: File[] = []
  queueFiles(files: File[]) {
    if (!files.length || !files.every(file => /\.(acrymotion|vrma|bvh)$/i.test(file.name))) return false
    if (this.capturing) throw Error('请先结束录制再导入动作')
    if (files.length + this.imports.length > 40) throw Error('每批最多导入 40 个动作')
    this.imports.push(...files)
    this.state.pendingFiles = this.imports.length
    return true
  }
  nextFiles() {
    this.state.pendingFiles = 0
    return this.imports.splice(0)
  }
  private xr?: XRSession
  private xrPose?: Skeleton
  private kind: Character['kind'] = 'procedural'
  private clip?: PerformanceClip
  private take: Keyframe[] = []
  private takeStart = 0
  private bytes = 0
  private previous?: number
  private drivenPose?: Channels
  private resetPhysics = true
  private ownsCamera = false
  private disconnectAfterTake = false
  private cameraGeneration = 0
  private tracker = new BodyTracker()
  private vmc = new VmcInput()
  private face: Channels = {}
  private hasPeace = false
  private hasNative = false
  constructor(
    private scene: Scene,
    private warn: (message: string) => void,
    private onDemand: () => void,
    private canvas?: HTMLCanvasElement,
    private renderXr?: (now: number) => void,
  ) {}
  character(kind: Character['kind']) {
    if (this.capturing) this.end()
    this.kind = kind
    this.resetPhysics = true
    this.state.ready = true
    this.onDemand()
  }
  get cameraStream() {
    return this.scene.frontVideo?.srcObject ?? null
  }
  get capturing() {
    return this.state.recording || this.state.armed
  }
  get cameraOrientation() {
    return this.scene.settings.orientation
  }
  get hostOnly() {
    return (
      this.kind === 'vrm' ||
      (this.state.active && ((this.kind === 'live2d' && this.hasNative) || this.hasPeace))
    )
  }
  idle() {
    this.disconnectAfterTake = false
    this.end()
    this.disconnect()
  }
  private disconnect() {
    const session = this.xr
    this.xr = undefined
    this.xrPose = undefined
    if (session) void session.end().catch(() => {})
    this.resetPhysics = true
    this.cameraGeneration++
    this.tracker.stop()
    if (this.ownsCamera) this.scene.stopFront()
    this.ownsCamera = false
    this.vmc.stop()
    this.state.source = 'idle'
    this.state.signal = ''
    this.state.body = false
    this.face = {}
  }
  async camera(models?: VisionModels, body = true) {
    this.idle()
    this.stop()
    const id = this.cameraGeneration
    this.state.source = 'camera'
    this.state.signal = '正在打开前摄'
    this.ownsCamera = !this.scene.tracking
    try {
      if (this.ownsCamera) await this.scene.startFront(models?.face)
      if (id !== this.cameraGeneration) return
      if (!this.scene.tracking) return this.idle()
      if (body) {
        this.state.body = true
        this.tracker.start(
          handOnly => {
            if (handOnly) {
              this.state.fingers = false
              this.warn('手部追踪未就绪，保留面部与身体追踪')
              return
            }
            this.state.body = false
            this.warn('身体追踪未就绪，仍可使用面部追踪')
          },
          this.state.fingers,
          models?.body,
          models?.hands,
        )
      }
    } catch (e) {
      if (id !== this.cameraGeneration) return
      this.idle()
      throw e
    }
  }
  async headset() {
    const canvas = this.canvas
    if (!navigator.xr || !canvas) throw Error('此浏览器没有可用的 WebXR 设备')
    this.idle()
    this.stop()
    const generation = this.cameraGeneration
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['hand-tracking'] })
    if (generation !== this.cameraGeneration) {
      await session.end()
      return
    }
    this.xr = session
    this.state.source = 'xr'
    this.state.signal = '头显已连接'
    session.addEventListener(
      'end',
      () => {
        if (this.xr !== session) return
        this.xr = undefined
        this.idle()
      },
      { once: true },
    )
    session.addEventListener('select', () => {
      if (this.xr !== session) return
      if (this.capturing) this.end()
      else this.recordLive()
    })
    try {
      const { mirror } = await import('../display/xr')
      if (this.xr !== session) return
      await mirror(session, canvas, (pose, now) => {
        if (this.xr !== session) return false
        this.xrPose = pose
        this.renderXr?.(now)
        return this.state.recording
      })
    } catch (error) {
      if (this.xr === session) this.idle()
      throw error
    }
  }
  listen() {
    this.idle()
    this.stop()
    this.vmc.start(
      this.state.port,
      () => {
        this.state.signal = '等待 VMC 姿态'
      },
      msg => {
        this.idle()
        this.warn(msg)
      },
    )
    this.state.source = 'vmc'
    this.state.signal = '正在连接'
  }
  load(clip: PerformanceClip, dirty = false) {
    if (this.capturing) throw Error('请先结束录制')
    this.clip = checkClip(clip)
    this.hasPeace = clip.frames.some(f => f.peace)
    this.hasNative = clip.frames.some(f => f.parameters)
    const sample = clip.frames[Math.floor(clip.frames.length / 2)]
    const channelCount = [sample.parameters, sample.bones, sample.expressions, sample.pose].reduce(
      (sum, c) => sum + Object.keys(c ?? {}).length,
      0,
    )
    Object.assign(this.state, {
      dirty,
      channelCount,
      format: clip.source,
      name: clip.name,
      duration: duration(clip),
      playing: false,
      active: false,
      position: 0,
    })
    this.onDemand()
  }
  current() {
    if (!this.clip) throw Error('请先录制或载入动作')
    const name = this.state.name.trim()
    if (!name || name.length > 64) throw Error('请输入 1 到 64 个字符的动作名称')
    return { ...this.clip, name }
  }
  markSaved(clip: PerformanceClip) {
    if (this.clip?.frames !== clip.frames || this.state.name.trim() !== clip.name) return false
    this.state.dirty = false
    return true
  }
  play() {
    if (!this.clip) return
    const s = this.state
    if (s.position >= s.duration) s.position = 0
    this.resetPhysics = !s.active
    s.playing = s.active = true
    this.previous = undefined
    this.onDemand()
  }
  pause() {
    this.state.playing = false
  }
  seek(t: number) {
    if (!this.clip) return
    this.pause()
    this.resetPhysics = true
    this.state.active = true
    this.state.position = clamp(t, 0, this.state.duration)
    this.onDemand()
  }
  stop() {
    this.resetPhysics = true
    this.state.active = this.state.playing = false
    this.state.position = 0
    this.onDemand()
  }
  // Do not include permission prompts, detector warm-up or an empty room in a take.
  // A quick take owns the connection it opens. Recording from live retains it.
  recordLive(disconnectAfterTake = false) {
    if (!this.state.ready || this.capturing || this.state.source === 'idle') return
    this.stop()
    this.disconnectAfterTake = disconnectAfterTake
    this.state.recordTime = 0
    this.state.armed = true
  }
  start() {
    if (!this.state.ready || this.state.recording) return
    this.state.armed = false
    if (this.state.active && !this.state.playing) this.stop()
    this.take = []
    // Envelope and a subsequent rename (64 escaped UTF-16 code units).
    this.bytes = 512
    this.state.recordTime = 0
    this.state.recording = true
  }
  end() {
    this.state.armed = false
    if (this.disconnectAfterTake) {
      this.disconnectAfterTake = false
      this.disconnect()
    }
    if (!this.state.recording) return
    this.state.recording = false
    const frames = this.take
    this.take = []
    if (frames.length < 2) {
      this.warn('录制过短，请再试一次')
      return
    }
    const name = '表演 ' + new Date().toLocaleString('zh-CN', { hour12: false })
    try {
      this.load({ format: 'acrybit.motion/1', name, frames, source: this.kind }, true)
      this.state.takes++
    } catch (e) {
      this.warn((e as Error).message)
    }
  }
  before(now: number, frame: Frame, params: Parameter[]): boolean | undefined {
    const s = this.state
    this.drivenPose = undefined
    frame.skeleton = undefined
    frame.blendshapes = undefined
    frame.playback = undefined
    frame.restored = undefined
    if (this.resetPhysics) {
      frame.resetPhysics = true
      this.resetPhysics = false
    }
    if (s.source === 'xr' && this.xrPose && !s.active)
      this.drivenPose = drive(frame, params, { t: 0, ...this.xrPose })
    if (s.source === 'camera') {
      const video = this.scene.frontVideo
      if (!this.scene.tracking) this.idle()
      else if (video) {
        if (s.body || s.fingers) this.tracker.detect(video, now, this.scene.settings.orientation)
        const face = this.scene.tracker.recent(now),
          body = this.tracker.sample(now)
        const found = []
        if (face) found.push('面部')
        if (body?.bones.spine) found.push('身体')
        if (body?.bones.leftIndexProximal || body?.bones.rightIndexProximal) found.push('手部')
        s.signal = found.length
          ? found.join('与') + '已识别'
          : s.recording
            ? '目标丢失，请重新入镜'
            : '等待入镜'
        if (!s.active && (face || body)) {
          let pose: Channels | undefined
          if (face) {
            pose = facePose(face)
            for (const [key, value] of Object.entries(pose)) {
              const last = this.face[key] ?? value
              this.face[key] = pose[key] = last + (value - last) * (key.startsWith('eyes.') ? 0.85 : 0.53)
            }
          }
          this.drivenPose = drive(frame, params, {
            t: 0,
            ...cameraBones(body, pose),
            pose,
            expressions: face?.expressions,
          })
        }
      }
    }
    if (s.source === 'vmc' && s.signal !== '正在连接') {
      const received = this.vmc.sample(now)
      s.signal = received ? 'VMC 姿态已连接' : '等待 VMC 姿态'
      if (!s.active && received) this.drivenPose = drive(frame, params, { t: 0, ...received })
    }
    if (s.armed && this.drivenPose) this.start()
    if (!s.active || !this.clip) return
    if (s.playing) {
      const next = s.position + Math.max(0, now - (this.previous ?? now)) * s.speed
      this.previous = now
      if (next >= s.duration) frame.resetPhysics = true
      if (next >= s.duration && !s.loop) {
        s.position = s.duration
        s.active = s.playing = false
        this.resetPhysics = true
        this.onDemand()
      } else s.position = next % s.duration
    }
    const sample = sampleClip(this.clip, s.position)
    const native = this.kind === 'live2d' && this.clip.source === 'live2d'
    this.drivenPose = drive(frame, params, sample, native)
    frame.playback = true
    if (native) frame.restored = sample.parameters
    return !!sample.peace
  }
  after(now: number, frame: Frame, params: Parameter[], avatar: Avatar, peace: boolean) {
    if (!this.state.recording) return
    const last = this.take.at(-1)
    if (!last) this.takeStart = now
    const t = clamp(Math.round(now - this.takeStart), 0, maxDuration)
    // One sample per 30 Hz interval, allowing a few ms of render jitter.
    const slot = (ms: number) => Math.floor(((ms + 6) * 30) / 1000)
    if (last && (t <= last.t || (t < maxDuration && slot(t) === slot(last.t)))) return
    const key = captureFrame(
      t,
      frame,
      params,
      avatar.readSkeleton?.(),
      this.kind === 'live2d',
      peace,
      this.drivenPose,
    )
    this.bytes += storedFrameBytes(key)
    if (this.bytes > maxBytes) {
      this.end()
      this.warn('已达到文件大小上限，当前录制已保留')
      return
    }
    this.take.push(key)
    this.state.recordTime = t
    if (t >= maxDuration) this.end()
  }
  dispose() {
    this.idle()
    this.take = []
    this.imports = []
    this.clip = undefined
  }
}
