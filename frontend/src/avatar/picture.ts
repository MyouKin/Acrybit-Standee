import type { Avatar } from './avatar'
import { imagePixels } from './imageBudget'
import type { Capabilities, Character, Parameter } from '../network/types'
import { assets } from '../network/api'
import type { Frame } from '../motion/controller'
import { standard } from '../motion/pose'

export function standardParameters(picture = false) {
  return Object.entries(standard)
    .filter(([key]) => !picture || ['body.roll', 'breath'].includes(key))
    .map(([semantic, [id]]): Parameter => {
      const angle = /^(body|head)/.test(semantic)
      const only = /^eyes|breath|cheek|mouth.open/.test(semantic)
      const d = semantic.endsWith('_open') ? 1 : 0
      return {
        id,
        semantic,
        min: only ? 0 : angle ? -30 : -1,
        max: angle ? 30 : 1,
        default: d,
        current: d,
        writable: true,
      }
    })
}

export class Picture implements Avatar {
  canvas = document.createElement('canvas')
  padding = { top: 0, bottom: 0 }
  capabilities: Capabilities = {
    parameters: [],
    parts: [],
    motions: [],
    expressions: [],
    hitAreas: [],
    pose: false,
    physics: false,
  }
  private image?: HTMLImageElement
  private ctx = this.canvas.getContext('2d')!
  async load(character: Character, _profile?: unknown, localFile?: File) {
    const picture = character.kind === 'portrait'
    if (picture) {
      if (localFile && imagePixels(new Uint8Array(await localFile.arrayBuffer())) > 32 * 1024 * 1024)
        throw Error('请使用 3200 万像素以内的立绘')
      this.image = new Image()
      const url = localFile ? URL.createObjectURL(localFile) : assets(character.id, character.model)
      try {
        this.image.src = url
        await this.image.decode()
        if (this.image.width * this.image.height > 32 * 1024 * 1024)
          throw Error('请使用 3200 万像素以内的立绘')
      } finally {
        if (localFile) URL.revokeObjectURL(url)
      }
      this.padding.top = Math.max(0, 0.97 - (2 * this.image.height) / (3 * this.image.width))
    }
    const caps = this.capabilities
    caps.parameters = standardParameters(picture)
    caps.hitAreas = ['Head', 'Body']
    caps.parts = picture ? ['Portrait'] : ['Head', 'EarL', 'EarR', 'Eyes', 'Body', 'Scarf']
  }
  render(frame: Frame, _dt?: number, _native?: boolean, draw = true) {
    const { width: w, height: h } = this.canvas
    const c = this.ctx,
      p = frame.pose
    for (const param of this.capabilities.parameters)
      param.current = frame.values.get(param.id) ?? param.default
    if (!draw) return
    c.clearRect(0, 0, w, h)
    c.save()
    c.translate(w / 2, h * 0.988 - h * 0.004 * p.breath)
    c.rotate(p.body.roll * 0.054)
    if (this.image) {
      const im = this.image,
        s = Math.min(w / im.width, (h * 0.97) / im.height)
      c.drawImage(im, (-im.width * s) / 2, -im.height * s, im.width * s, im.height * s)
    } else {
      const s = Math.min(w / 340, h / 508)
      c.scale(s, s)
      drawAcry(c, p)
    }
    c.restore()
  }
  hit(_x: number, y: number) {
    return y < this.padding.top + (1 - this.padding.top) * 0.46 ? 'Head' : 'Body'
  }
  dispose() {
    this.image = undefined
  }
}

function drawAcry(c: CanvasRenderingContext2D, p: Frame['pose']) {
  const ink = '#494978',
    lavender = '#bbb4fc'
  c.lineJoin = c.lineCap = 'round'
  function oval(x: number, y: number, rx: number, ry: number, fill: string, stroke = '', width = 3) {
    c.beginPath()
    c.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
    c.fillStyle = fill
    c.fill()
    if (stroke) {
      c.lineWidth = width
      c.strokeStyle = stroke
      c.stroke()
    }
  }
  function shape(path: string, fill: string, width = 4) {
    const curve = new Path2D(path)
    c.fillStyle = fill
    c.fill(curve)
    c.strokeStyle = ink
    c.lineWidth = width
    c.stroke(curve)
  }
  for (const d of [-1, 1]) {
    oval(48 * d, -34, 37, 34, lavender, ink, 4)
    oval(52 * d, -26, 35, 23, '#fff', ink, 4)
  }
  c.translate(p.body.yaw * 18, -p.breath * 5)
  shape('M-78 -205 Q-116 -127 -93 -67 Q0 -16 93 -67 Q116 -127 78 -205Z', '#fbfbff')
  shape(
    'M-77 -211 Q-126 -175 -130 -95 Q-99 -86 -88 -100 L-74 -152 Q0 -105 74 -152 L88 -100 Q99 -86 130 -95 Q126 -175 77 -211Z',
    lavender,
  )
  for (const d of [-1, 1]) oval(111 * d, -92, 21, 24, '#fff', ink, 4)
  c.translate(0, -211)
  c.rotate(0.26 * p.head.roll)
  c.translate(14 * p.head.yaw, -4 + 15 * p.head.pitch)
  for (const d of [1, -1]) {
    c.save()
    c.scale(d, 1)
    shape('M60 -186 Q105 -257 130 -260 Q152 -193 125 -136Z', '#fbfbff')
    shape('M89 -190 L121 -232 Q131 -202 119 -164Z', '#f7cce9', 2)
    c.restore()
  }
  oval(0, -108, 143, 121, '#fbfbff', ink, 4)
  shape('M-53 10 Q-64 32 -76 45 Q-30 88 2 29 Q40 85 76 46 L53 10Z', '#8585e3')
  oval(0, 22, 16, 16, '#ffe29c', ink)
  c.translate(25 * p.head.yaw, -19 * p.head.pitch)
  for (const d of [-1, 1]) {
    const x = 57 * d
    oval(x * 1.4, -64, 23, 10, 'rgba(255,158,202,' + (0.45 + 0.5 * p.cheek) + ')')
    const open = d === 1 ? p.eyes.left_open : p.eyes.right_open
    const height = Math.max(0.5, 31 * open)
    if (open < 0.15) {
      c.beginPath()
      c.moveTo(x - 20, -98)
      c.quadraticCurveTo(x, -100 - 18 * p.eyes.smile, x + 20, -98)
      c.lineWidth = 6
      c.strokeStyle = ink
      c.stroke()
    } else {
      const cx = x + 8 * p.gaze.x,
        cy = -100 - 6 * p.gaze.y
      oval(cx, cy, 20, height, ink)
      oval(cx, cy + height * 0.53, 14, height * 0.38, '#9c8eed')
      oval(cx - 6, cy - height * 0.48, 6, Math.min(height * 0.29, 8), '#fff')
    }
    c.save()
    c.translate(x, -152 - 8 * (d === 1 ? p.brows.left : p.brows.right))
    c.rotate(d * 0.28 * p.brows.angle)
    oval(0, 0, 13, 3, ink)
    c.restore()
  }
  c.strokeStyle = ink
  c.lineWidth = 4
  c.beginPath()
  c.moveTo(-16, -71)
  c.quadraticCurveTo(0, -68 + p.mouth.form * 12, 16, -71)
  c.stroke()
  if (p.mouth.open > 0.05) oval(0, -69 + p.mouth.open * 9, 13, Math.max(2, 13 * p.mouth.open), '#f28fa9', ink)
}
