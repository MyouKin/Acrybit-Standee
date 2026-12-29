// Firmware ACRT layout. The worker lives for one ordered, single-flight connection.
// Its history is discarded on any missing ACK or CRC mismatch.
import { bleed, encodeMask, maxJpeg, payloadCRC } from './p4Wire'

const width = 320,
  height = 480,
  side = 16,
  cols = width / side
const size = width * height,
  tiles = size / (side * side)
const origin = (tile: number) => Math.floor(tile / cols) * side * width + (tile % cols) * side

export class TileEncoder {
  private previous = new Uint32Array(size)
  private alpha = new Uint8Array(size)
  private work = new Uint32Array(size)
  private selected = new Uint16Array(tiles)
  private refresh = -Infinity

  private changed(now: Uint32Array, first: number) {
    let sum = 0
    for (let y = 0; y < side; y++) {
      let i = first + width * y
      for (const end = i + side; i < end; i++) {
        const a = now[i],
          b = this.previous[i]
        if (a === b) continue
        const opacity = Math.floor(((a >>> 24) + 8) / 17)
        if (opacity !== Math.floor(((b >>> 24) + 8) / 17)) return true
        if (!opacity) continue
        const difference =
          opacity *
          Math.max(
            Math.abs((a & 255) - (b & 255)),
            Math.abs(((a >>> 8) & 255) - ((b >>> 8) & 255)),
            Math.abs(((a >>> 16) & 255) - ((b >>> 16) & 255)),
          )
        if (difference >= 16 * 15) return true
        sum += difference
      }
    }
    return sum >= side * side * 2 * 15
  }

  encode(rgba: Uint8ClampedArray, dist: Uint8Array, time: number) {
    if (rgba.length !== 4 * size) throw Error('P4 画幅错误')
    // RGBA8, the high byte is alpha on the supported little-endian hosts.
    const now = new Uint32Array(rgba.buffer, rgba.byteOffset, size)
    const flags = new Uint8Array(tiles / 8)
    let count = 0
    const full = time >= this.refresh
    for (let i = 0; i < tiles; i++) {
      if (!full && !this.changed(now, origin(i))) continue
      flags[i >> 3] |= 1 << (i & 7)
      this.selected[count++] = i
    }
    if (count === tiles) this.refresh = time + 5000
    // Alpha is tile-major, unlike the 320-wide JPEG atlas. There is no alpha padding.
    let head = 0
    for (let i = 0; i < count; i++) {
      const first = origin(this.selected[i])
      for (let y = 0; y < side; y++) {
        let p = first + y * width
        for (const end = p + side; p < end; p++) {
          this.previous[p] = now[p]
          this.alpha[head++] = rgba[4 * p + 3]
        }
      }
    }
    const mask = encodeMask(this.alpha.subarray(0, head))
    const rows = Math.ceil(count / cols) * side
    // Bleed in source space so unrelated edges never bleed into adjacent tiles.
    if (count) bleed(rgba, dist)
    if (count === tiles) return { flags, mask, rows, atlas: rgba }
    if (count % cols) this.work.fill(0, Math.floor(count / cols) * side * width, rows * width)
    for (let i = 0; i < count; i++) {
      let src = origin(this.selected[i]),
        dest = origin(i)
      for (let y = 0; y < side; y++, src += width, dest += width) {
        for (let x = 0; x < side; x++) this.work[dest + x] = now[src + x]
      }
    }
    return { flags, mask, rows, atlas: new Uint8ClampedArray(this.work.buffer, 0, width * rows * 4) }
  }
}

export function tilePacket(
  jpeg: Uint8Array,
  grid: Uint8Array,
  mask: Uint8Array,
  flags: Uint8Array,
  seq: number,
) {
  if (
    grid.length !== 468 ||
    flags.length !== 75 ||
    jpeg.length > maxJpeg ||
    mask.length > size / 2 ||
    mask.length % 2 ||
    Boolean(mask.length) !== Boolean(jpeg.length)
  )
    throw Error('P4 分块数据超限')
  const data = new Uint8Array(564 + jpeg.length + mask.length)
  const fields = new DataView(data.buffer)
  fields.setUint32(0, 0x41435254)
  fields.setUint32(4, seq)
  fields.setUint32(8, jpeg.length)
  fields.setUint32(12, mask.length)
  data.set(grid, 16)
  data.set(flags, 484)
  data.set(jpeg, 560)
  data.set(mask, 560 + jpeg.length)
  fields.setUint32(data.length - 4, payloadCRC(data.subarray(0, -4)))
  return data
}
