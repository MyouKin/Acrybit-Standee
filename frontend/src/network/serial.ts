// User-initiated, one-device transport. Only the WCH UART in the prototype is offered.
export interface ForegroundLink {
  open(): Promise<boolean>
  send(packet: Uint8Array<ArrayBuffer>): Promise<void>
  close(): Promise<void>
}

export interface BrowserPort {
  open(options: { baudRate: number; bufferSize: number; flowControl: 'none' }): Promise<void>
  close(): Promise<void>
  readonly writable: WritableStream<Uint8Array<ArrayBuffer>> | null
  readonly readable: ReadableStream<Uint8Array<ArrayBuffer>> | null
}
export interface SerialChooser {
  requestPort(options: { filters: { usbVendorId: number }[] }): Promise<BrowserPort>
}
export function serialChooser() {
  return (navigator as Navigator & { serial?: SerialChooser }).serial
}

export class BrowserP4 implements ForegroundLink {
  private port?: BrowserPort
  private reader?: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>
  private writer?: WritableStreamDefaultWriter<Uint8Array<ArrayBuffer>>
  private closed = false
  private partial = ''
  private decoder = new TextDecoder()
  constructor(private chooser: SerialChooser) {}
  private async receive(until: RegExp, ms: number) {
    const reader = this.reader!
    const deadline = performance.now() + ms
    while (!this.closed) {
      const rest = deadline - performance.now()
      if (rest <= 0) break
      let timer = 0
      try {
        const timeout = new Promise<never>((_, fail) => {
          timer = window.setTimeout(() => fail(Error('等待 P4 响应超时')), rest)
        })
        const { value, done } = await Promise.race([reader.read(), timeout])
        if (done || !value) break
        const lines = (this.partial + this.decoder.decode(value, { stream: true })).split('\n')
        this.partial = lines.pop()!.slice(-320)
        for (const line of lines) {
          if (until.test(line)) return line
          if (line === 'P4 ERR' || line === 'P4 BOOT') throw Error('P4 已重启或拒绝画面')
        }
      } finally {
        clearTimeout(timer)
      }
    }
    throw Error('没有收到 P4 回应，请连接立牌 UART 口')
  }
  async open() {
    const port = await this.chooser.requestPort({ filters: [{ usbVendorId: 0x1a86 }] })
    if (this.closed) throw Error('连接已取消')
    await port.open({ baudRate: 6000000, bufferSize: 65536, flowControl: 'none' })
    if (this.closed) {
      await port.close()
      throw Error('连接已取消')
    }
    this.port = port
    if (!port.readable || !port.writable) throw Error('无法读写此串口')
    this.reader = port.readable.getReader()
    this.writer = port.writable.getWriter()
    // No data goes to the port until the firmware announces the correct protocol and panel.
    const ready = /^P4 READY 2 [a-f0-9]{12} 320 480 [01]$/
    await this.receive(ready, 3600)
    await this.writer.write(new TextEncoder().encode('ACRPCAP\n'))
    const result = await this.receive(
      /^P4 (?:TILES 1|LOCAL [a-zA-Z0-9_-]{1,64}|READY 2 [a-f0-9]{12} 320 480 [01])$/,
      1800,
    )
    return !ready.test(result)
  }
  async send(packet: Uint8Array<ArrayBuffer>) {
    if (this.closed || !this.writer) throw Error('串口已关闭')
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength)
    const seq = view.getUint32(view.getUint32(0) === 0x41435254 ? 4 : 8)
    const crc = view
      .getUint32(packet.length - 4)
      .toString(16)
      .padStart(8, '0')
    await this.writer.write(packet)
    await this.receive(new RegExp('^P4 OK ' + seq + ' ' + crc + ' [0-9]+ [0-2][01][01] [0-9]+ [0-9]+$'), 1600)
  }
  async close() {
    if (this.closed) return
    this.closed = true
    const { reader, writer, port } = this
    await Promise.allSettled([reader?.cancel(), writer?.abort()])
    reader?.releaseLock()
    writer?.releaseLock()
    await port?.close().catch(() => {})
  }
}
