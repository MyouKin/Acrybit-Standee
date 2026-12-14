export type SpeechCue = { text: string; fraction: number }
export type CaptionPage = { lines: string[]; duration: number }

export function paginate(text: string, measure: (s: string) => number, maxWidth: number): CaptionPage[] {
  const result: CaptionPage[] = []
  let lines: string[] = [],
    line = ''
  function flush() {
    if (line.trim()) lines.push(line.trim())
    if (lines.length)
      result.push({
        lines,
        duration: Math.min(8500, Math.max(1850, Array.from(lines.join('')).length * 148)),
      })
    line = ''
    lines = []
  }
  function next() {
    if (line.trim()) lines.push(line.trim())
    line = ''
    if (lines.length === 3) flush()
  }
  // Prefer a full sentence to a hard break while fitting three comfortably sized lines.
  for (const sentence of text.match(/[^。！？!?\n]+[。！？!?\n]*|[。！？!?\n]+/gu) ?? []) {
    if ((line || lines.length) && measure(line + sentence) > (3 - lines.length) * maxWidth) flush()
    for (const ch of sentence) {
      if (ch === '\n') {
        next()
        continue
      }
      if (line && measure(line + ch) > maxWidth) next()
      if (line || ch.trim()) line += ch
    }
    if (lines.length >= 2) flush()
  }
  flush()
  return result
}

export function displayText(text: string) {
  if (text.length <= 1000) return text
  return text.slice(0, 980).replace(/[\uD800-\uDBFF]$/, '') + '…\n完整回复可在对话记录中查看。'
}
export class Captions {
  private key = ''
  private source = ''
  private pages: CaptionPage[] = []
  private page = 0
  private since = 0
  private spoken?: SpeechCue
  clear() {
    this.key = this.source = ''
    this.page = 0
    this.pages = []
    this.spoken = undefined
  }

  draw(
    ctx: CanvasRenderingContext2D,
    text: string,
    w: number,
    h: number,
    night: boolean,
    ratio: number,
    now: number,
    cue?: SpeechCue,
    failed = false,
  ) {
    text = displayText(text)
    if (failed && this.spoken) this.clear()
    if (!text && !cue) {
      this.clear()
      return
    }
    if (!text.startsWith(this.source)) {
      this.clear()
    }
    this.source = text
    if (cue && !failed) this.spoken = cue
    const body = this.spoken?.text ?? text
    const unit = Math.min(w / 480, h / 800)
    const size = Math.round(Math.max(ratio * 12, Math.min(ratio * 22, unit * 16)))
    ctx.save()
    ctx.font = '500 ' + size + 'px "Noto Sans CJK SC",sans-serif'
    const key = w + 'x' + size + ' ' + body
    if (this.key !== key) {
      this.pages = paginate(body, s => ctx.measureText(s).width, Math.max(size * 4, w * 0.91 - size * 2.2))
      if (!this.key) this.since = now
      this.key = key
    }
    if (!this.pages.length) {
      ctx.restore()
      return
    }
    this.page = Math.min(this.page, this.pages.length - 1)
    if (this.spoken) {
      const total = this.pages.reduce((n, p) => n + p.duration, 0)
      let time = this.spoken.fraction * total
      this.page = 0
      while (this.page < this.pages.length - 1 && time >= this.pages[this.page].duration) {
        time -= this.pages[this.page++].duration
      }
    } else if (this.page < this.pages.length - 1 && now - this.since >= this.pages[this.page].duration) {
      this.page++
      this.since = now
    }
    const visible = this.pages[this.page].lines
    const width = Math.min(w * 0.94, Math.max(...visible.map(l => ctx.measureText(l).width)) + size * 2.2)
    const height = size * (1.45 * visible.length + 1.25)
    const compact = w / ratio <= 360 || h / ratio <= 510
    const top = h - Math.max(h * 0.145, (compact ? 60 : 93) * ratio) - height
    ctx.fillStyle = night ? 'rgba(43,44,81,.90)' : 'rgba(255,255,255,.95)'
    ctx.shadowColor = '#62568a36'
    ctx.shadowBlur = 20 * unit
    ctx.shadowOffsetY = 6 * unit
    ctx.beginPath()
    ctx.roundRect((w - width) / 2, top, width, height, size * 1.15)
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = ratio
    ctx.strokeStyle = '#ffffffac'
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = night ? '#fff' : '#363451'
    visible.forEach((l, i) => ctx.fillText(l, w / 2, top + size * (1.34 + i * 1.45)))
    ctx.restore()
  }
}
