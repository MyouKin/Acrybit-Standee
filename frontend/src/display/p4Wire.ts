// Binary layout shared with serial_p4.packet and the Waveshare firmware's receive_foreground.
import { pack } from './wire'
import kit from '../../../tools/device_simulator/waveshare.json'

const { width, height } = kit.display
const pixels = width * height
const gridSize = 9 * 13 * 4
export const maxJpeg = 96 * 1024
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let v = index
  for (let n = 0; n < 8; n++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0)
  return v
})
export function payloadCRC(payload: Uint8Array) {
  let crc = -1
  for (let i = 0; i < payload.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ payload[i]) & 255]
  return ~crc >>> 0
}

// A run uses 4 bits of alpha and a 12-bit count-minus-one. A full buffer means packed nibbles.
export function packMask(rgba: Uint8ClampedArray) {
  if (rgba.length !== pixels * 4) throw Error('画幅必须为 320 × 480')
  return encodeMask(rgba, 4, 3)
}
export function encodeMask(rgba: Uint8Array | Uint8ClampedArray, stride = 1, offset = 0) {
  const mask = new Uint8Array(rgba.length / (stride * 2))
  if (!mask.length) return mask
  let head = 0,
    run = 0,
    previous = -1
  const flush = () => {
    const value = (previous << 12) | (run - 1)
    mask[head++] = value >>> 8
    mask[head++] = value & 255
  }
  for (let i = offset; i < rgba.length; i += stride) {
    const alpha = Math.floor((rgba[i] + 8) / 17)
    if (alpha !== previous || run === 4096) {
      if (run) flush()
      if (head >= mask.length) break
      previous = alpha
      run = 0
    }
    run++
  }
  if (head < mask.length) flush()
  if (head < mask.length) return mask.subarray(0, head)
  for (let i = 0; i < mask.length; i++)
    mask[i] =
      (Math.floor((rgba[stride * 2 * i + offset] + 8) / 17) << 4) |
      Math.floor((rgba[stride * (2 * i + 1) + offset] + 8) / 17)
  return mask
}

// Extend neighbouring colour into a narrow transparent margin before JPEG chroma subsampling.
// The mask has already been captured. Only the encoder's disposable copy is made opaque.
export function bleed(rgba: Uint8ClampedArray, dist: Uint8Array) {
  if (rgba.length !== 4 * pixels || dist.length !== pixels) throw Error('画幅错误')
  function propagate(i: number, from: number) {
    if (dist[from] + 1 >= dist[i]) return
    dist[i] = dist[from] + 1
    const d = i * 4,
      s = from * 4
    rgba[d] = rgba[s]
    rgba[d + 1] = rgba[s + 1]
    rgba[d + 2] = rgba[s + 2]
  }
  for (let i = 0; i < pixels; i++) {
    dist[i] = rgba[4 * i + 3] > 8 ? 0 : 10
    rgba[4 * i + 3] = 255
    if (!dist[i]) continue
    if (i % width) propagate(i, i - 1)
    if (i >= width) propagate(i, i - width)
  }
  for (let i = pixels - 1; i >= 0; i--) {
    if (!dist[i]) continue
    if ((i + 1) % width) propagate(i, i + 1)
    if (i + width < pixels) propagate(i, i + width)
  }
}
export function foregroundPacket(
  jpeg: Uint8Array,
  grid: Uint8Array,
  mask: Uint8Array,
  seq: number,
  timestamp: number,
) {
  if (
    !jpeg.length ||
    jpeg.length > maxJpeg ||
    grid.length !== gridSize ||
    !mask.length ||
    mask.length > pixels / 2 ||
    mask.length % 2
  )
    throw Error('P4 前景数据超限')
  const image = new Uint8Array(
    pack(jpeg, { width, height, format: 'jpeg', fps: 30, quality: 0.8 }, seq, timestamp),
  )
  const data = new Uint8Array(image.length + grid.length + mask.length + 8)
  const fields = new DataView(data.buffer)
  data.set(image)
  data.set(grid, image.length)
  fields.setUint32(image.length + grid.length, mask.length)
  data.set(mask, image.length + grid.length + 4)
  fields.setUint32(data.length - 4, payloadCRC(data.subarray(0, -4)))
  return data
}
