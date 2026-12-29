import { headHands } from '../motion/vr'
import type { Skeleton } from '../motion/performance'

export class VmcInput {
  private connection?: WebSocket
  private latest?: Skeleton
  private found = 0
  start(port: number, ready: () => void, error: (reason: string) => void) {
    this.stop()
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw Error('请输入 1024 到 65535 范围内的端口号')
    const url = new URL('/api/vmc/' + port, location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = (this.connection = new WebSocket(url))
    ws.onmessage = ({ data }) => {
      if (this.connection !== ws) return
      const frame = JSON.parse(data)
      if (frame.type === 'ready') return ready()
      if (frame.bones) {
        if (frame.trackers?.head) frame.bones = { ...headHands(frame.trackers).bones, ...frame.bones }
        this.latest = { bones: frame.bones, expressions: frame.expressions, hips: frame.hips }
        this.found = performance.now()
      }
    }
    ws.onclose = event => {
      if (this.connection !== ws) return
      this.stop()
      error(event.code === 4409 ? 'VMC 端口已被占用，请检查其他接收器' : 'VMC 连接已关闭')
    }
  }
  sample(t: number) {
    return t - this.found < 450 ? this.latest : undefined
  }
  stop() {
    const ws = this.connection
    this.connection = undefined
    this.latest = undefined
    ws?.close()
  }
}
