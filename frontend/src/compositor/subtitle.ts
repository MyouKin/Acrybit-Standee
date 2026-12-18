export type SpeechCue = { text: string; fraction: number }
export type CaptionPage = { lines: string[]; duration: number }
export type CaptionTarget = { width: number; height: number; standalone?: boolean }

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const glyphs = new Intl.Segmenter('zh', { granularity: 'grapheme' })

// Keep short words, emoji sequences and their closing punctuation on the same line.
function wrapUnits(sentence: string, measure: (s: string) => number, maxWidth: number) {
  const units: string[] = []
  for (const { segment } of words.segment(sentence)) {
    const previous = units.at(-1)
    if (
      previous &&
      previous !== '\n' &&
      segment !== '\n' &&
      (/^[，。、；：！？,.!?;:…」』”’）】》]/u.test(segment) || /[「『“‘（【《]$/u.test(previous)) &&
      measure(previous + segment) <= maxWidth
    ) {
      units[units.length - 1] += segment
    } else if (segment.length > 1 && measure(segment) > maxWidth) {
      for (const part of glyphs.segment(segment)) units.push(part.segment)
    } else units.push(segment)
  }
  return units
}

// Keep a short final phrase from sitting alone under a screen-wide first line.
function balancePair(lines: string[], measure: (s: string) => number, maxWidth: number) {
  const [first, last] = lines
  if (
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(first) ||
    measure(last) >= maxWidth * 0.7
  )
    return
  const units = wrapUnits(first, measure, maxWidth)
  let remainder = last
  while (units.length > 1) {
    remainder = units.pop()! + remainder
    const left = units.join('').trimEnd()
    const pause = /[，。、；：！？」』”’]$/u.test(left)
    const width = measure(remainder)
    if (width > maxWidth || width > measure(left) * (pause ? 1.6 : 1.15)) break
    lines[0] = left
    lines[1] = remainder.trimStart()
    if (pause) break
  }
}

export function paginate(
  text: string,
  measure: (s: string) => number,
  maxWidth: number,
  maxLines: 2 | 3 = 3,
): CaptionPage[] {
  const result: CaptionPage[] = []
  let lines: string[] = [],
    line = '',
    manualBreak = false
  function flush() {
    if (line.trim()) lines.push(line.trim())
    if (maxLines === 2 && !manualBreak && lines.length === 2) balancePair(lines, measure, maxWidth)
    if (lines.length)
      result.push({
        lines,
        duration: Math.min(8500, Math.max(1850, Array.from(lines.join('')).length * 148)),
      })
    line = ''
    lines = []
    manualBreak = false
  }
  function next() {
    if (line.trim()) lines.push(line.trim())
    line = ''
    if (lines.length === maxLines) flush()
  }
  // Prefer a full sentence to a hard page break.
  const sentences = text
    .replace(/\r\n?/g, '\n')
    .match(/[^。！？!?\n]+[。！？!?]*[」』”’）】》]*\n*|[。！？!?\n]+/gu)
  for (const sentence of sentences ?? []) {
    if ((line || lines.length) && measure(line + sentence) > (maxLines - lines.length) * maxWidth) flush()
    for (const ch of wrapUnits(sentence, measure, maxWidth)) {
      if (ch === '\n') {
        if (!lines.length && line.trim()) manualBreak = true
        next()
        continue
      }
      if (line && measure(line + ch) > maxWidth) next()
      if (line || ch.trim()) line += ch
    }
    if (lines.length === maxLines - 1 && line) flush()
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
    target?: CaptionTarget,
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
    const pixel = target ? Math.max(w / target.width, h / target.height) : ratio
    const small = w / pixel <= 360 || h / pixel <= 510
    const size = small
      ? Math.max(1, Math.round(Math.min(16 * pixel, w / 15, h / 22)))
      : Math.round(Math.max(pixel * 12, Math.min(pixel * 22, unit * 16)))
    const padding = size * (small ? 1.5 : 2.2)
    const maxWidth = Math.max(size, w * (small ? 0.94 : 0.91) - padding)
    ctx.save()
    ctx.font = (small ? '600 ' : '500 ') + size + 'px "Noto Sans CJK SC",sans-serif'
    const key = maxWidth + 'x' + ctx.font + ' ' + body
    if (this.key !== key) {
      this.pages = paginate(body, s => ctx.measureText(s).width, maxWidth, small ? 2 : 3)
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
    const width = Math.min(w * 0.94, Math.max(...visible.map(l => ctx.measureText(l).width)) + padding)
    const leading = size * (small ? 1.32 : 1.45)
    const height = Math.round(leading * visible.length + size * (small ? 0.66 : 1.25))
    // The shared desktop canvas has a composer below the text. A dedicated device frame does not.
    const compact = w / ratio <= 360 || h / ratio <= 510
    const bottom = target?.standalone ? h * 0.025 : Math.max(h * 0.145, (compact ? 60 : 93) * ratio)
    const top = Math.round(h - bottom - height)
    ctx.fillStyle = night ? 'rgba(43,44,81,.90)' : 'rgba(255,255,255,.95)'
    ctx.shadowColor = '#62568a36'
    ctx.shadowBlur = (small ? 8 : 20) * unit
    ctx.shadowOffsetY = (small ? 3 : 6) * unit
    ctx.beginPath()
    ctx.roundRect((w - width) / 2, top, width, height, size * (small ? 0.7 : 1.15))
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = pixel
    ctx.strokeStyle = '#ffffffac'
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = night ? '#fff' : small ? '#24233d' : '#363451'
    const first = top + (height - leading * (visible.length - 1)) / 2
    visible.forEach((l, i) => ctx.fillText(l, w / 2, Math.round(first + i * leading), maxWidth))
    ctx.restore()
  }
}
