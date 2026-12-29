export type CameraSettings = { id: string; width: number; height: number; fps: number }
export const camera = (): CameraSettings => ({ id: '', width: 1280, height: 720, fps: 30 })
export type CameraName = 'front' | 'rear'
type Shared = {
  video: HTMLVideoElement
  stream: MediaStream
  settings: CameraSettings
  users: Set<CameraName>
}

export async function devices() {
  const list = (await navigator.mediaDevices?.enumerateDevices()) ?? []
  return list.filter(d => d.kind === 'videoinput')
}
export class CameraProvider {
  private streams = new Set<Shared>()
  private next = Promise.resolve()
  private generations = { rear: 0, front: 0 }
  constructor(private disconnect: (roles: CameraName[]) => void) {}
  private releaseStream(item: Shared) {
    this.streams.delete(item)
    item.video.pause()
    item.video.srcObject = null
    item.stream.getTracks().forEach(t => t.stop())
  }
  release(role: CameraName) {
    this.generations[role]++
    for (const item of this.streams) {
      item.users.delete(role)
      if (!item.users.size) this.releaseStream(item)
    }
  }
  close() {
    this.release('front')
    this.release('rear')
  }
  acquire(role: CameraName, settings: CameraSettings) {
    this.release(role)
    const generation = this.generations[role]
    const request = this.next.then(async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('系统没有提供摄像头接口')
      const cameras = await devices()
      const defaultId = cameras[0]?.deviceId
      const facing = role === 'rear' ? 'environment' : 'user'
      const id = settings.id || defaultId
      const shared = [...this.streams].find(item => {
        const track = item.stream.getVideoTracks()[0].getSettings()
        if (settings.id) return track.deviceId === settings.id
        if (track.facingMode && cameras.length > 1) return track.facingMode === facing
        return track.deviceId === id || (!id && !item.settings.id)
      })
      if (generation !== this.generations[role]) throw new DOMException('已取消', 'AbortError')
      if (shared) {
        shared.users.add(role)
        return shared.video
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: settings.id ? undefined : { ideal: facing },
          deviceId: settings.id ? { exact: settings.id } : undefined,
          width: { ideal: settings.width },
          height: { ideal: settings.height },
          frameRate: { ideal: settings.fps, max: Math.max(10, settings.fps) },
        },
        audio: false,
      })
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      const item = { video, stream, settings: { ...settings }, users: new Set([role]) }
      try {
        if (generation !== this.generations[role]) throw new DOMException('已取消', 'AbortError')
        this.streams.add(item)
        stream.getVideoTracks()[0].addEventListener(
          'ended',
          () => {
            if (!this.streams.has(item)) return
            this.releaseStream(item)
            this.disconnect([...item.users])
          },
          { once: true },
        )
        await video.play()
        if (generation !== this.generations[role]) throw new DOMException('已取消', 'AbortError')
        return video
      } catch (e) {
        this.releaseStream(item)
        throw e
      }
    })
    this.next = request.then(
      () => {},
      () => {},
    )
    return request
  }
}

export function pattern(type: 'grid' | 'checker') {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 900
  const g = canvas.getContext('2d')!
  g.fillStyle = type === 'grid' ? '#273758' : '#fff'
  g.fillRect(0, 0, 1200, 900)
  if (type === 'checker') {
    // 10 x 7 squares = 9 x 6 inner corners with a clear white margin.
    g.fillStyle = 'black'
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 10; x++) if ((x + y) % 2 === 0) g.fillRect(100 + x * 100, 100 + y * 100, 100, 100)
  } else {
    for (let x = 0; x <= 1200; x += 50)
      for (let y = 0; y <= 900; y += 50) {
        g.strokeStyle = x === 600 || y === 450 ? '#80dcff' : '#8899c4'
        g.strokeRect(x, y, 50, 50)
        if (y % 200 === 0 && x % 200 === 0) {
          g.fillStyle = '#eaeaf4'
          g.font = '15px sans-serif'
          g.fillText(x + ' · ' + y, x + 9, y + 24)
        }
      }
    g.strokeStyle = '#ffc775'
    g.lineWidth = 4
    g.beginPath()
    g.arc(600, 450, 175, 0, Math.PI * 2)
    g.stroke()
  }
  return canvas
}
