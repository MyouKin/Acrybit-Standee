/// <reference lib="webworker" />
import { bleed, foregroundPacket, packMask, maxJpeg } from './p4Wire'
import { TileEncoder, tilePacket } from './p4Tiles'

const scope = self as unknown as DedicatedWorkerGlobalScope
const canvas = new OffscreenCanvas(320, 480)
const ctx = canvas.getContext('2d', { alpha: false })!
const dist = new Uint8Array(320 * 480)
let encoder: TileEncoder | undefined

async function compress(pixels: ImageData) {
  if (canvas.height !== pixels.height) canvas.height = pixels.height
  ctx.putImageData(pixels, 0, 0)
  for (const quality of [0.79, 0.62, 0.46]) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    if (blob.type === 'image/jpeg' && blob.size <= maxJpeg) return new Uint8Array(await blob.arrayBuffer())
  }
  throw Error('无法压缩前景到设备允许的大小')
}

scope.onmessage = async ({
  data: { pixels, grid, seq, tiles },
}: {
  data: { pixels: ImageData; grid: Uint8Array; seq: number; tiles: boolean }
}) => {
  try {
    let packet: Uint8Array<ArrayBuffer>
    if (tiles) {
      encoder ??= new TileEncoder()
      const { flags, mask, rows, atlas } = encoder.encode(pixels.data, dist, performance.now())
      const jpeg = rows
        ? await compress(new ImageData(atlas as Uint8ClampedArray<ArrayBuffer>, 320, rows))
        : new Uint8Array()
      packet = tilePacket(jpeg, grid, mask, flags, seq)
    } else {
      const mask = packMask(pixels.data)
      bleed(pixels.data, dist)
      packet = foregroundPacket(await compress(pixels), grid, mask, seq, Date.now())
    }
    scope.postMessage(packet, [packet.buffer])
  } catch (e) {
    scope.postMessage({ error: (e as Error).message })
  }
}
