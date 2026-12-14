/// <reference lib="webworker" />
import { pack, rgb565 } from './wire'
import type { Display } from '../network/types'
const scope = self as unknown as DedicatedWorkerGlobalScope
let canvas: OffscreenCanvas
scope.onmessage = async e => {
  const {
    image,
    display: d,
    seq,
    timestamp,
  }: { image: ImageBitmap; display: Display; seq: number; timestamp: number } = e.data
  try {
    const { width: w, height: h } = d
    if (!canvas || canvas.width !== w || canvas.height !== h) canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const s = Math.min(w / image.width, h / image.height)
    ctx.fillStyle = '#1e2034'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(
      image,
      (w - s * image.width) / 2,
      (h - s * image.height) / 2,
      s * image.width,
      s * image.height,
    )
    const bytes =
      d.format === 'rgb565'
        ? rgb565(ctx.getImageData(0, 0, w, h).data)
        : new Uint8Array(
            await (
              await canvas.convertToBlob({ type: 'image/' + d.format, quality: d.quality })
            ).arrayBuffer(),
          )
    const buffer = pack(bytes, d, seq, timestamp)
    scope.postMessage(buffer, [buffer])
  } catch {
    scope.postMessage(null)
  } finally {
    image.close()
  }
}
