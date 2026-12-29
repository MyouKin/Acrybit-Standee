import kit from './waveshare.json' with { type: 'json' }

// Measured dimensions from the vendor drawing, see docs/WAVESHARE_P4_35.md.
// The camera centre and refresh target are initial conditions for testing.
export const prototypePanel = {
  id: 'p35',
  label: '3.5″ 调试原型 · ' + kit.variant,
  part: kit.part,
  sku: kit.sku,
  board: kit.soc + ' + ' + kit.wireless,
  bus: kit.lcd + ' / ' + kit.bus,
  spiMHz: kit.spi_mhz,
  ram: kit.psram_mb,
  pixels: [kit.display.width, kit.display.height],
  mm: kit.active_mm,
  body: kit.body_mm,
  radius: kit.radius_mm,
  fps: kit.display.fps,
  quality: kit.display.quality,
  tip: `机身 ${kit.body_mm.join(' × ')} mm · ${kit.flash_mb} MB Flash。后摄 ${kit.camera} 按居中预览，${kit.touch} 触摸，${kit.pmic} 管理电池。`,
}

export function product() {
  return 'https://www.waveshare.net/shop/' + kit.part + '.htm'
}
export function request(format, fps) {
  return { ...kit.display, format, fps: fps || kit.display.fps }
}
export function frameBudget(fps) {
  const raw = kit.display.width * kit.display.height * 2
  return { doubleKiB: raw / 512, mbit: (raw * 8 * fps) / 1e6 }
}
// Single data line. Payload only, before address commands and inter-transfer gaps.
export function spiTime() {
  return (kit.display.width * kit.display.height * 16) / (kit.spi_mhz * 1000)
}
// Reduce the decoded preview to the panel's 5/6/5 levels, then expand for Canvas.
export function panelColors(px) {
  for (let i = 0; i < px.length; i += 4) {
    px[i] = (px[i] & 248) | (px[i] >> 5)
    px[i + 1] = (px[i + 1] & 252) | (px[i + 1] >> 6)
    px[i + 2] = (px[i + 2] & 248) | (px[i + 2] >> 5)
  }
}
// Simulate serialization after local receipt. Never exceed the protocol's 8 second ACK timeout.
export function wireDelay(bytes, mbps) {
  return mbps ? (bytes * 8) / (mbps * 1000) : 0
}
export function framing(w, h, zoom, mirror) {
  const [W, H] = prototypePanel.pixels
  const scale = Math.min(W / w, H / h) * zoom
  const width = w * scale,
    height = h * scale
  return {
    W,
    H,
    width,
    height,
    x: (W - width) / 2,
    y: Math.max(0, (H - height) / 2),
    mirror,
  }
}
export function touchPoint(r, x, y) {
  const u = ((r.mirror ? 1 - x : x) * r.W - r.x) / r.width,
    v = (y * r.H - r.y) / r.height
  if (u >= 0 && v >= 0 && u <= 1 && v <= 1) return { type: 'touch', x: u, y: v }
}
export function paint(canvas, source, zoom, mirror, sourceFormat = '') {
  const r = framing(source.width, source.height, zoom, mirror)
  if (canvas.width !== r.W) canvas.width = r.W
  if (canvas.height !== r.H) canvas.height = r.H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.save()
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = '#111323'
  ctx.fillRect(0, 0, r.W, r.H)
  if (mirror) {
    ctx.translate(r.W, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(source, r.x, r.y, r.width, r.height)
  ctx.restore()
  // Unscaled RGB565 was already expanded in receiver.js. Avoid a redundant
  // readback and full-screen quantization before acknowledging the frame.
  const native565 = sourceFormat === 'rgb565' && zoom === 1 && source.width === r.W && source.height === r.H
  if (!native565) {
    const image = ctx.getImageData(0, 0, r.W, r.H)
    panelColors(image.data)
    ctx.putImageData(image, 0, 0)
  }
  return r
}
