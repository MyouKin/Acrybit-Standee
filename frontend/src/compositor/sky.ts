// Original, resolution-independent sky; the static paint is cached between frames.
type Ctx = CanvasRenderingContext2D
function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
function glow(g: Ctx, x: number, y: number, r: number, color: string) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r)
  grad.addColorStop(0, color)
  grad.addColorStop(1, color.slice(0, 7) + '00')
  g.fillStyle = grad
  g.fillRect(x - r, y - r, r * 2, r * 2)
}
function star(g: Ctx, x: number, y: number, r: number, a: number) {
  g.save()
  g.translate(x, y)
  g.scale(r * 0.72, r)
  g.globalAlpha = a
  g.fillStyle = 'white'
  g.fill(new Path2D('M0 -1 Q.1 -.12 1 0 Q.1 .12 0 1 Q-.1 .12 -1 0 Q-.1 -.12 0 -1'))
  g.restore()
}
export class Sky {
  private paint = document.createElement('canvas')
  private key = ''
  private particles = Array.from({ length: 23 }, (_, i) => {
    const rand = random(i * 16133 + 2606)
    return [rand(), rand(), 1 + rand() * 6, rand() * 6]
  })
  private prepare(w: number, h: number, night: boolean) {
    this.key = w + 'x' + h + night
    const canvas = this.paint
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')!
    const rand = random(519)
    g.scale(w / 480, h / 800)
    const grad = g.createLinearGradient(0, 0, 0, 800)
    const colors = night
      ? ['#222652', '#535697', '#a694c8', '#ecafb8', '#7773b4', '#252952']
      : ['#c6d7fb', '#c5d3fa', '#e6e1fb', '#ffe7e9', '#c4d5f8', '#f3efff']
    ;[0, 0.19, 0.46, 0.685, 0.75, 1].forEach((pos, i) => grad.addColorStop(pos, colors[i]))
    g.fillStyle = grad
    g.fillRect(0, 0, 480, 800)
    glow(g, 414, 264, 352, night ? '#a06ced52' : '#fff0fdbe')
    glow(g, 90, 493, 250, night ? '#ffc4a65e' : '#fff5e9e4')
    glow(g, 243, 315, 290, night ? '#dfe4ff42' : '#ffffffb0')
    // Crescent. Its cutout is painted in a temporary layer.
    const moon = document.createElement('canvas')
    moon.width = moon.height = 180
    const m = moon.getContext('2d')!
    m.fillStyle = '#fffefb'
    m.beginPath()
    m.arc(90, 90, 78, 0, Math.PI * 2)
    m.fill()
    m.globalCompositeOperation = 'destination-out'
    m.beginPath()
    m.arc(119, 56, 78, 0, Math.PI * 2)
    m.fill()
    glow(g, 366, 146, 92, '#fffbefa6')
    g.globalAlpha = 0.94
    g.drawImage(moon, 331, 110, 68, 68)
    g.globalAlpha = 1
    for (let i = 0; i < 270; i++) {
      g.fillStyle = 'rgba(255,255,255,' + (0.18 + rand() * 0.8) + ')'
      g.beginPath()
      g.arc(rand() * 480, rand() * 525, 0.2 + rand() * 0.88, 0, Math.PI * 2)
      g.fill()
    }
    for (const [x, y, sz] of [
      [74, 138, 7],
      [98, 159, 4],
      [411, 267, 8],
      [371, 215, 4],
      [58, 358, 5],
      [315, 88, 3],
      [111, 270, 5],
      [437, 126, 4],
      [84, 508, 4],
    ]) {
      star(g, x, y, sz, 0.96)
    }
    // Wisps lit along their upper edges. Multiple scales keep the clouds irregular.
    for (let i = 0; i < 33; i++) {
      const side = i % 2 ? 1 : -1
      const x = side > 0 ? 480 - rand() * 125 : rand() * 145
      const y = 260 + rand() * 298
      g.save()
      g.translate(x, y)
      g.rotate(-0.1 + rand() * 0.11)
      g.scale(1, 0.08 + rand() * 0.26)
      const width = 25 + rand() * 136
      for (let j = 0; j < 20; j++) {
        const t = j / 20
        const r = Math.sin(t * Math.PI) * width * (0.3 + rand() * 0.25)
        if (r < 1) continue
        const px = (t - 0.5) * width * 1.5,
          py = (rand() - 0.5) * width * 0.19
        glow(g, px, py, r, night ? '#f8dcfc17' : '#ffffff47')
      }
      g.restore()
    }
    // Far shore, atmospheric haze and broken reflections.
    for (let i = 0; i < 3; i++) {
      g.beginPath()
      g.moveTo(0, 558)
      for (let x = 0; x <= 485; x += 3) {
        const edge = Math.pow(Math.abs(x - 240) / 240, 1.45)
        const y =
          549 +
          i * 6 -
          (56 - 12 * i) * edge +
          6 * Math.sin(x * 0.051 + i) +
          4 * Math.cos(x * 0.093 + i * 0.55) +
          rand() * 3
        g.lineTo(x, y)
      }
      g.lineTo(480, 564)
      g.lineTo(0, 564)
      g.fillStyle = night ? ['#a794c4', '#877fbc', '#6667a0'][i] : ['#d7cff253', '#bebfec5e', '#b5bde867'][i]
      g.fill()
    }
    g.fillStyle = night ? '#fce6e3a3' : '#fffaf3'
    g.fillRect(0, 563, 480, 1.3)
    const water = g.createLinearGradient(0, 564, 0, 800)
    water.addColorStop(0, night ? '#867fbc' : '#c4d2f4')
    water.addColorStop(0.54, night ? '#53548d' : '#e4e3ff')
    water.addColorStop(1, night ? '#343865' : '#d8dffb')
    g.fillStyle = water
    g.fillRect(0, 564, 480, 236)
    glow(g, 320, 545, 145, night ? '#f8d1eb9f' : '#fff7f1f2')
    for (let i = 0; i < 690; i++) {
      const y = rand(),
        x = rand() * 480
      g.fillStyle = (i % 4 === 0 ? 'rgba(140,146,207,' : 'rgba(255,255,255,') + (0.04 + rand() * 0.38) + ')'
      g.fillRect(x, 564 + y * y * 235, (rand() * 45 + 2) * (y + 0.32), rand() + 0.32)
    }
    // Elliptical orbit at an oblique angle, behind the figure.
    g.save()
    g.translate(231, 390)
    g.rotate(-0.44)
    g.strokeStyle = night ? '#ebe6ff7a' : '#ffffffb0'
    g.lineWidth = 0.8
    g.beginPath()
    g.ellipse(0, 0, 328, 95, 0, 0, Math.PI * 2)
    g.stroke()
    g.restore()
  }
  draw(ctx: Ctx, w: number, h: number, now: number, night = false) {
    if (this.key !== w + 'x' + h + night) this.prepare(w, h, night)
    ctx.drawImage(this.paint, 0, 0)
    for (const [x, y, r, t] of this.particles) {
      const a = (Math.sin(t + now / 1320) + 1) * 0.36 + 0.14
      star(ctx, w * x, h * (0.9 * y + 0.04) + Math.sin(t + now / 2600) * 8, (r * w) / 480, a)
    }
  }
}
export function acrylic(g: Ctx, x: number, y: number, r: number) {
  g.save()
  g.translate(x, y)
  g.scale(r / 148, r / 148)
  function oval(
    h: number,
    rx: number,
    ry: number,
    color: string | CanvasGradient,
    outline: string,
    width = 1,
  ) {
    g.fillStyle = color
    g.strokeStyle = outline
    g.lineWidth = width
    g.beginPath()
    g.ellipse(0, h, rx, ry, 0, 0, 2 * Math.PI)
    g.fill()
    g.stroke()
  }
  g.shadowColor = '#555baf60'
  g.shadowBlur = 17
  g.shadowOffsetY = 10
  oval(8, 146, 21, '#8389c876', '#d4e7ff', 2)
  g.shadowBlur = 0
  g.shadowOffsetY = 0
  const edge = g.createLinearGradient(-148, 0, 148, 0)
  ;['#fff', '#b4b6e1', '#f0feff', '#afb6df', '#dcd6ff', '#fff', '#9ea1d8', '#fff'].forEach((color, i) =>
    edge.addColorStop(i / 7, color),
  )
  oval(5, 148, 21, edge, '#ffffffc9', 1)
  const face = g.createLinearGradient(0, -21, 0, 23)
  face.addColorStop(0, '#c6cbf1')
  face.addColorStop(0.57, '#e6e6fc')
  face.addColorStop(1, '#e4f8ff')
  oval(-1, 148, 21, face, '#fff', 2.2)
  oval(-2, 139, 17, '#ffffff23', '#bcb9e47a', 1)
  oval(0, 62, 6, '#7574ad30', '#ffffffcc', 1)
  g.restore()
}
