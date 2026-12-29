import type { Orientation } from './tracking'

// Both workers see the same crop and orientation, without sharing any DOM surfaces.
export function orientedCanvas() {
  const canvas = new OffscreenCanvas(1, 1)
  const ctx = canvas.getContext('2d')!
  return (image: ImageBitmap, { angle, mirror, flip }: Orientation) => {
    const turned = angle % 180 !== 0
    const w = turned ? image.height : image.width,
      h = turned ? image.width : image.height
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    ctx.resetTransform()
    ctx.translate(w / 2, h / 2)
    ctx.scale(mirror ? -1 : 1, flip ? -1 : 1)
    ctx.rotate((angle * Math.PI) / 180)
    ctx.drawImage(image, -image.width / 2, -image.height / 2)
    return canvas
  }
}
export function visionOptions(task: string, buffer?: ArrayBuffer) {
  const delegate = 'CPU' as const
  return buffer
    ? { delegate, modelAssetBuffer: new Uint8Array(buffer) }
    : { delegate, modelAssetPath: location.origin + '/api/sdk/' + task }
}
