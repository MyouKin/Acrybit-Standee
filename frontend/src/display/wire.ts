import type { Display } from '../network/types'
export const HEADER = 28
export function pack(bytes: Uint8Array, display: Display, seq: number, timestamp: number) {
  const buffer = new ArrayBuffer(HEADER + bytes.byteLength)
  const view = new DataView(buffer)
  view.setUint32(0, 0x41435259)
  view.setUint8(4, 1)
  view.setUint8(5, { jpeg: 1, rgb565: 2, png: 3 }[display.format])
  view.setUint16(6, 0)
  view.setUint32(8, seq)
  view.setUint16(12, display.width)
  view.setUint16(14, display.height)
  view.setBigUint64(16, BigInt(timestamp))
  view.setUint32(24, bytes.byteLength)
  new Uint8Array(buffer, HEADER).set(bytes)
  return buffer
}
export function rgb565(pixels: Uint8ClampedArray) {
  const out = new Uint8Array(pixels.length / 2)
  for (let i = 0, j = 0; i < pixels.length; i += 4, j += 2) {
    out[j] = (pixels[i] & 248) | (pixels[i + 1] >> 5)
    out[j + 1] = ((pixels[i + 1] & 28) << 3) | (pixels[i + 2] >> 3)
  }
  return out
}
