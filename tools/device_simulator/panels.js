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
  shape: 'prototype',
  tip: `机身 ${kit.body_mm.join(' × ')} mm · ${kit.flash_mb} MB Flash。后摄 ${kit.camera} 按居中预览，${kit.touch} 触摸，${kit.pmic} 管理电池。`,
}

// Other optical sizes are approximations, see docs/HARDWARE_CN.md and docs/DISPLAY_IDEAS.md.
const boards = [
  prototypePanel,
  {
    id: 'p43',
    label: '4.3″ 全身像',
    part: 'ESP32-P4-WIFI6-Touch-LCD-4.3',
    sku: '33874',
    price: 196.95,
    board: 'P4 + C6',
    bus: 'MIPI DSI',
    ram: 32,
    pixels: [480, 800],
    mm: [56.2, 93.7],
    fps: 10,
    tip: '较大的 MIPI 屏，双麦和触摸已在板上。用来对比全身构图和文字大小。',
  },
  {
    id: 's35',
    label: '3.5″ S3 对照',
    part: 'ESP32-S3-Touch-LCD-3.5',
    sku: '30733',
    price: 149.48,
    board: 'S3',
    bus: 'SPI',
    ram: 8,
    pixels: [320, 480],
    mm: [49.3, 74],
    fps: 6,
    tip: '与调试原型分辨率相同，主控为 S3，按每秒 6 帧对比传输预算。',
  },
  {
    id: 'p5',
    label: '5″ 高清竖屏',
    part: 'ESP32-P4-WIFI6-Touch-LCD-5',
    sku: '33762',
    board: 'P4 + C6',
    bus: 'MIPI DSI',
    ram: 32,
    pixels: [720, 1280],
    mm: [62.3, 110.7],
    fps: 8,
    tip: '表情和小字更清楚。像素数是 4.3 英寸版的 2.4 倍，先核实供货和开发板版本。',
  },
  {
    id: 'strip',
    label: '3.49″ 书签',
    part: 'ESP32-S3-Touch-LCD-3.49-EN',
    sku: '32374',
    price: 169.68,
    board: 'S3',
    bus: 'QSPI',
    ram: 8,
    pixels: [172, 640],
    mm: [23, 85.6],
    fps: 10,
    tip: '贴在显示器侧边像一枚书签。等比保留整幅画会有上下留边，换近景可以放大人物。',
  },
  {
    id: 'watch',
    label: '2.06″ AMOLED',
    part: 'ESP32-S3-Touch-AMOLED-2.06-EN',
    sku: '31958',
    price: 169.68,
    board: 'S3',
    bus: 'QSPI',
    ram: 8,
    pixels: [410, 502],
    mm: [33.1, 40.5],
    fps: 10,
    shape: 'watch',
    tip: '适合头像和近景。可以试试黑底，减少反射时背景发光。常亮使用应定时调暗。',
  },
  {
    id: 'badge',
    label: '1.28″ 徽章',
    part: '1.28inch-Touch-LCD',
    sku: '24155',
    price: 99.99,
    board: '另配主控',
    bus: 'SPI',
    pixels: [240, 240],
    mm: [32.4, 32.4],
    fps: 10,
    shape: 'round',
    tip: '圆屏会裁掉四角，适合近景做表情徽章。需另配 ESP32 和连接线。',
  },
]
const creative = [
  {
    id: 'hdmi',
    label: '7.9″ 长条屏',
    part: '7.9inch-HDMI-LCD',
    sku: '17916',
    price: 379.76,
    board: '电脑',
    bus: 'HDMI',
    pixels: [400, 1280],
    mm: [59.9, 191.5],
    fps: 10,
    tip: '适合夹在两片透明板之间。电脑走 HDMI，触摸接 USB。留白可做铭牌，别直接连 ESP32。',
  },
  {
    id: 'black',
    label: '5.5″ 镜像',
    part: '5.5inch-HDMI-AMOLED',
    sku: '16103',
    price: 566.61,
    board: '电脑',
    bus: 'HDMI',
    pixels: [1080, 1920],
    mm: [68.5, 121.8],
    input: [540, 960],
    fps: 10,
    tip: '黑底加 45° 分光片可尝试悬浮反射。打开横向镜像检查字的方向。预览使用半宽半高。',
  },
  {
    id: 'glass',
    label: '1.51″ 透明屏',
    part: 'Fermion DFR0934',
    sku: 'DFR0934',
    price: 169,
    board: '另配主控',
    bus: 'SPI',
    pixels: [64, 128],
    mm: [17.2, 34.3],
    input: [160, 320],
    fps: 8,
    shape: 'glass',
    tip: '蓝色单色发光，仅 56 × 128 区域完全透明。这里用蓝色网点示意，建议用作名字或星光装饰。',
  },
  {
    id: 'round',
    label: '3.4″ 圆相框',
    part: '3.4inch-800x800-LCD',
    sku: '27478',
    price: 422.18,
    board: '电脑',
    bus: 'HDMI',
    pixels: [800, 800],
    mm: [87.6, 87.6],
    fps: 10,
    shape: 'round',
    tip: '适合做桌面圆相框。圆形以外不能点按。实物背面是方形驱动板，做外壳要留出空间。',
  },
  {
    id: 'paper',
    label: '7.3″ 电子纸',
    part: '7.3inch-e-Paper-HAT-E',
    sku: '27875',
    price: 432.28,
    board: '另配主控',
    bus: 'SPI',
    pixels: [480, 800],
    mm: [96, 160],
    fps: 1,
    shape: 'paper',
    tip: '六色静态插画，实物全刷约 25 秒。此处保留第一帧来模拟静物，切换构图可重新取样。',
  },
  {
    id: 'dots',
    label: 'P2.5 点阵',
    part: 'RGB-Matrix-P2.5-64x32',
    sku: '23707',
    price: 95.95,
    board: '另配控制板',
    bus: 'HUB75',
    pixels: [32, 64],
    mm: [80, 160],
    input: [128, 256],
    fps: 8,
    shape: 'dots',
    tip: '低像素全彩发光，适合底座的动态小人。需独立供电，预览只模拟灯点排列。',
  },
]

export const panelGroups = [boards, creative]
export const panels = panelGroups.flat()

export function product(p) {
  return p.id === 'glass'
    ? 'https://www.dfrobot.com.cn/goods-3443.html'
    : 'https://www.waveshare.net/shop/' + p.part + '.htm'
}
export function request(p, compare, format, fps) {
  const [width, height] = compare ? prototypePanel.pixels : p.input || p.pixels
  const quality = compare ? prototypePanel.quality : (p.quality ?? 0.75)
  return { width, height, format, quality, fps: fps || (compare ? 8 : p.fps) }
}
export function frameBudget(p, fps) {
  const raw = p.pixels[0] * p.pixels[1] * 2
  return { doubleKiB: raw / 512, mbit: (raw * 8 * fps) / 1e6 }
}
// Single data line. Payload only, before address commands and inter-transfer gaps.
export function spiTime(p) {
  return (p.pixels[0] * p.pixels[1] * 16) / (p.spiMHz * 1000)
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
export function framing(p, w, h, zoom, mirror) {
  const [W, H] = p.input && p.id === 'black' ? p.input : p.pixels
  const scale = Math.min(W / w, H / h) * zoom
  const width = w * scale,
    height = h * scale
  // Estimate the top of a centred 3:5 stage for the optional close-up. Keep the unmodified fit exact.
  const top = Math.max(0, (h - w / 0.6) / 2)
  const y =
    zoom === 1
      ? (H - height) / 2
      : p === prototypePanel
        ? 0
        : Math.max(H - height, Math.min(0, H * 0.08 - top * scale))
  return {
    W,
    H,
    width,
    height,
    x: (W - width) / 2,
    y: height <= H ? (H - height) / 2 : y,
    mirror,
    round: p.shape === 'round',
  }
}
export function touchPoint(r, x, y) {
  if (r.round && Math.hypot(x - 0.5, y - 0.5) > 0.5) return
  const u = ((r.mirror ? 1 - x : x) * r.W - r.x) / r.width,
    v = (y * r.H - r.y) / r.height
  if (u >= 0 && v >= 0 && u <= 1 && v <= 1) return { type: 'touch', x: u, y: v }
}
const paper = [
  [33, 32, 41],
  [249, 246, 228],
  [186, 47, 44],
  [248, 203, 53],
  [43, 77, 151],
  [52, 137, 83],
]
const threshold = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
function poster(ctx, w, h, mono) {
  const image = ctx.getImageData(0, 0, w, h),
    px = image.data
  for (let i = 0; i < w * h; i++) {
    const at = i * 4,
      x = i % w,
      y = Math.floor(i / w),
      t = threshold[(y % 4) * 4 + (x % 4)]
    const r = px[at],
      g = px[at + 1],
      b = px[at + 2]
    if (mono) {
      const lit = r * 0.21 + g * 0.72 + b * 0.07 > 25 + t * 14
      px[at] = 96
      px[at + 1] = 211
      px[at + 2] = 255
      px[at + 3] = lit ? 255 : 0
    } else {
      let best = Infinity,
        sample = paper[0]
      const d = (t - 7.5) * 8
      for (const color of paper) {
        const dist = (color[0] - r - d) ** 2 + (color[1] - g - d) ** 2 + (color[2] - b - d) ** 2
        if (dist < best) {
          best = dist
          sample = color
        }
      }
      px[at] = sample[0]
      px[at + 1] = sample[1]
      px[at + 2] = sample[2]
    }
  }
  ctx.putImageData(image, 0, 0)
}
export function paint(canvas, source, p, zoom, mirror) {
  const r = framing(p, source.width, source.height, zoom, mirror)
  if (canvas.width !== r.W) canvas.width = r.W
  if (canvas.height !== r.H) canvas.height = r.H
  const filtered = p.shape === 'paper' || p.shape === 'glass'
  const ctx = canvas.getContext('2d', { willReadFrequently: filtered || p === prototypePanel })
  ctx.save()
  if (p === prototypePanel) ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = '#111323'
  ctx.fillRect(0, 0, r.W, r.H)
  if (r.round) {
    ctx.beginPath()
    ctx.arc(r.W / 2, r.H / 2, r.W / 2, 0, Math.PI * 2)
    ctx.clip()
  }
  if (mirror) {
    ctx.translate(r.W, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(source, r.x, r.y, r.width, r.height)
  ctx.restore()
  if (filtered) poster(ctx, r.W, r.H, p.shape === 'glass')
  if (p === prototypePanel) {
    const image = ctx.getImageData(0, 0, r.W, r.H)
    panelColors(image.data)
    ctx.putImageData(image, 0, 0)
  }
  return r
}
