// Acrybit v1. Resolve beside this module for both /terminal/ws and the LAN gateway's /ws.
const url = new URL('ws', import.meta.url)
url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
const formats = ['', 'jpeg', 'rgb565', 'png']

async function decode(conn, buffer, valid) {
  const view = new DataView(buffer)
  const format = formats[view.getUint8(5)]
  const width = view.getUint16(12)
  const height = view.getUint16(14)
  const length = view.getUint32(24)
  if (
    view.getUint32(0) !== 0x41435259 ||
    view.getUint8(4) !== 1 ||
    view.getUint16(6) !== 0 ||
    length !== buffer.byteLength - 28 ||
    length < 1 ||
    length > 10 * 1024 ** 2 ||
    width < 1 ||
    width > 1280 ||
    height < 1 ||
    height > 1920 ||
    !format
  )
    throw Error('无效帧头')

  const { canvas } = conn
  function context() {
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    return canvas.getContext('2d', { alpha: false })
  }
  const pixels = new Uint8Array(buffer, 28)
  if (format === 'rgb565') {
    if (length !== width * height * 2) throw Error('RGB565 长度不符')
    const ctx = context()
    if (conn.rgba?.width !== width || conn.rgba.height !== height)
      conn.rgba = ctx.createImageData(width, height)
    const image = conn.rgba
    const out = image.data
    for (let i = 0, j = 0; i < pixels.length; i += 2, j += 4) {
      const word = (pixels[i] << 8) | pixels[i + 1]
      const r = word >> 11,
        g = (word >> 5) & 63,
        b = word & 31
      out[j] = (r << 3) | (r >> 2)
      out[j + 1] = (g << 2) | (g >> 4)
      out[j + 2] = (b << 3) | (b >> 2)
      out[j + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
  } else {
    conn.rgba = undefined
    if (
      format === 'jpeg'
        ? view.getUint16(28) !== 0xffd8
        : view.getUint32(28) !== 0x89504e47 || view.getUint32(32) !== 0x0d0a1a0a
    )
      throw Error('图像格式不符')
    const bitmap = await createImageBitmap(new Blob([pixels], { type: 'image/' + format }))
    try {
      if (bitmap.width !== width || bitmap.height !== height) throw Error('图像尺寸不符')
      // A retired connection must never resize or overwrite the phone's live canvas.
      if (valid()) context().drawImage(bitmap, 0, 0)
    } finally {
      bitmap.close()
    }
  }
  return {
    seq: view.getUint32(8),
    width,
    height,
    format,
    timestamp: Number(view.getBigUint64(16)),
    bytes: buffer.byteLength,
  }
}

function metrics() {
  let start = performance.now(),
    count = 0,
    bytes = 0,
    delay = 0
  let lastSeq,
    dropped = 0,
    offset = 0,
    best = Infinity
  return {
    pong({ at, server }) {
      const rtt = Date.now() - at
      if (Number.isFinite(server) && rtt >= 0 && rtt < best) {
        offset = server - at - rtt / 2
        best = rtt
      }
    },
    record(info) {
      if (lastSeq !== undefined) {
        const skipped = (info.seq - lastSeq - 1) >>> 0
        if (skipped < 0x80000000) dropped += skipped
      }
      lastSeq = info.seq
      count++
      bytes += info.bytes
      delay += Math.max(0, Date.now() + offset - info.timestamp)
    },
    sample() {
      const now = performance.now()
      const elapsed = Math.max(1, now - start)
      const stats = {
        fps: (1000 * count) / elapsed,
        mbps: (8 * bytes) / 1000 / elapsed,
        delay: count ? delay / count : 0,
        dropped,
      }
      start = now
      count = bytes = delay = 0
      return stats
    },
  }
}

export class Receiver {
  #session
  #connection
  #retry

  constructor({ onState, onFrame, onStats, onReset, onWelcome, onFraming, target }) {
    this.target = target
    this.onState = onState
    this.onFrame = onFrame
    this.onStats = onStats
    this.onReset = onReset
    this.onWelcome = onWelcome
    this.onFraming = onFraming
  }

  start(code, display) {
    this.#reset()
    code = code.trim().toUpperCase()
    if (!/^[A-F0-9]{12}$/.test(code)) {
      this.#session = null
      this.onState('请输入 12 位十六进制配对码', false, true)
      return
    }
    this.#session = { code, display: display ? { ...display } : undefined }
    this.#connect()
  }

  stop() {
    this.#session = null
    this.#reset()
    this.onState('已断开', false, false)
  }

  outage() {
    if (this.#session) this.#reconnect('3 秒后重连', 3000)
  }

  send(event) {
    const conn = this.#connection
    if (conn?.ready && conn.ws.readyState === WebSocket.OPEN) conn.ws.send(JSON.stringify(event))
  }

  #reset() {
    clearTimeout(this.#retry)
    const conn = this.#connection
    this.#connection = null
    if (conn) {
      clearTimeout(conn.handshake)
      clearInterval(conn.heartbeat)
      clearInterval(conn.stats)
      conn.ws.close()
    }
    this.onReset()
  }

  #reconnect(text, ms = 1500) {
    const session = this.#session
    this.#reset()
    this.#retry = setTimeout(() => {
      if (this.#session === session) this.#connect()
    }, ms)
    this.onState(text, false, false)
  }

  #connect() {
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    // Phones can decode directly into their display. The panel lab still needs
    // a separate source for zoom, simulated latency, and side-by-side views.
    const canvas = this.target ?? document.createElement('canvas')
    const conn = (this.#connection = { ws, ready: false, canvas })
    const current = () => this.#connection === conn
    const valid = () => current() && ws.readyState === WebSocket.OPEN
    let busy = false,
      host,
      meter,
      lastPong
    const ping = () => {
      if (!valid()) return
      if (performance.now() - lastPong > 25000) return this.#reconnect('正在重连')
      this.send({ type: 'ping', at: Date.now() })
    }
    conn.handshake = setTimeout(() => {
      if (current() && !conn.ready) this.#reconnect('连接超时，正在重连')
    }, 5000)
    ws.onopen = () => {
      if (valid()) ws.send(JSON.stringify({ type: 'hello', version: 1, mode: 'frames', ...this.#session }))
    }
    ws.onmessage = async ({ data }) => {
      if (!valid()) return
      try {
        if (typeof data === 'string') {
          const event = JSON.parse(data)
          if (event.type === 'welcome') {
            if (conn.ready || event.version !== 1 || !event.display) throw Error('握手错误')
            clearTimeout(conn.handshake)
            conn.ready = true
            meter = metrics()
            lastPong = performance.now()
            ping()
            conn.heartbeat = setInterval(ping, 1700)
            conn.stats = setInterval(() => {
              if (valid()) this.onStats(meter.sample())
            }, 1000)
            this.onWelcome(event.display)
            this.onFraming?.(event.view || 'full', event.upper_only === true)
            if (!valid()) return
            host = Boolean(event.host)
            this.onState(host ? '已连接' : '等待渲染', host, false)
          } else if (event.type === 'framing' && conn.ready) {
            this.onFraming?.(event.view, event.upper_only === true)
          } else if (event.type === 'pong' && conn.ready) {
            lastPong = performance.now()
            meter.pong(event)
            if (host !== event.host) {
              host = Boolean(event.host)
              this.onState(host ? '已连接' : '主机暂停', host, false)
            }
          }
          return
        }
        if (!conn.ready || busy) throw Error('意外的图像帧')
        busy = true
        const info = await decode(conn, data, valid)
        if (!valid()) return
        await this.onFrame(canvas, info, valid)
        if (!valid()) return
        meter.record(info)
        busy = false
        this.send({ type: 'ack', seq: info.seq })
      } catch {
        if (valid()) this.#reconnect('数据错误，正在重连')
      }
    }
    ws.onclose = ({ code }) => {
      if (!current()) return
      if (code === 4403 || code === 4001) {
        this.#session = null
        this.#reset()
        this.onState(
          code === 4001 ? '配对码已更新，请重新输入' : '配对失败，请检查配对码和连接数',
          false,
          true,
        )
      } else this.#reconnect('正在重连')
    }
    this.onState('连接中', false, false)
  }
}
