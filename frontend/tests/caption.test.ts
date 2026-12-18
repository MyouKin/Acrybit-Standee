import test from 'node:test'
import assert from 'node:assert/strict'
import { restoreVisuals, visuals } from '../src/compositor/scene'
import { neutral, readPose } from '../src/motion/pose'
import { Captions, paginate, displayText } from '../src/compositor/subtitle'

test('captions paginate CJK, emoji and punctuation without dropping words', () => {
  const text = '第一页有一句很长很长的话，会自动换行。接着呢？\nもう一度、一緒に！你说呢？🌸🌱'.repeat(12)
  const pages = paginate(text, t => Array.from(t).length, 11)
  assert.ok(pages.length > 10)
  assert.equal(pages.flatMap(p => p.lines).join(''), text.replaceAll('\n', ''))
  for (const page of pages) {
    assert.ok(page.lines.length > 0 && page.lines.length <= 3)
    assert.ok(page.duration >= 1850 && page.duration <= 8500)
    for (const line of page.lines) assert.ok(Array.from(line).length <= 11)
  }
  assert.deepEqual(
    paginate(' \n\n', s => s.length, 20),
    [],
  )
})

test('two-line pages keep punctuation and joined emoji with their words', () => {
  const text = '“今天会不会下雨呢？”清晨的第一条小路。\r\n🌸天气晴朗，我们去公园散步吧！👨‍👩‍👧‍👦'
  const lines = paginate(text, t => Array.from(t).length, 9, 2)
  assert.ok(lines.length >= 3)
  assert.ok(lines.every(page => page.lines.length <= 2))
  const all = lines.flatMap(page => page.lines)
  assert.equal(all.join(''), text.replaceAll('\r\n', ''))
  assert.ok(all.every(line => !/^[，。！？”]/u.test(line)))
  assert.ok(all.some(line => line.includes('👨‍👩‍👧‍👦')))
  const pair = ['今天是个好天气我希望能与你分享', '秘密。']
  assert.deepEqual(paginate(pair.join('\n'), t => t.length, 17, 2)[0].lines, pair)
})

function captionCanvas() {
  const rects: { x: number; y: number; w: number; h: number }[] = []
  const lines: { text: string; x: number; y: number }[] = []
  const ctx = {
    save() {},
    restore() {},
    beginPath() {},
    fill() {},
    stroke() {},
    roundRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h })
    },
    measureText(text: string) {
      const size = Number(ctx.font.match(/(\d+)px/)?.[1])
      return { width: size * Array.from(text).length }
    },
    fillText(text: string, x: number, y: number) {
      lines.push({ text, x, y })
    },
  } as CanvasRenderingContext2D
  return { ctx, rects, lines }
}

test('the 320×480 panel renders legible captions below the portrait without reserving desktop controls', () => {
  const target = { width: 320, height: 480, standalone: true }
  const text = '星星在月亮的旁边，今晚的天空一定会很漂亮。'
  for (const scale of [1, 2]) {
    const { ctx, rects, lines } = captionCanvas()
    new Captions().draw(ctx, text, 320 * scale, 480 * scale, false, 1, 0, undefined, false, target)
    assert.ok(ctx.font.startsWith('600 ' + 16 * scale + 'px'))
    assert.equal(lines.length, 2)
    assert.equal(lines.map(l => l.text).join(''), text)
    assert.ok(lines[0].text.endsWith('，'))
    const { x, y, w, h } = rects[0]
    assert.ok(x >= 9 * scale && x + w <= 311 * scale)
    assert.ok(y >= 414 * scale && h <= 54 * scale)
    assert.equal(y + h, 468 * scale)
    for (const line of lines) {
      assert.equal(line.x, 160 * scale)
      assert.ok(line.y > y && line.y < y + h)
      assert.ok(ctx.measureText(line.text).width <= w - 24 * scale)
    }
  }
  const { ctx, rects } = captionCanvas()
  new Captions().draw(ctx, text, 320, 480, false, 1, 0)
  assert.ok(rects[0].y + rects[0].h <= 420)
})

test('a spoken cue paginates with the audio clock and falls back to text after failure', () => {
  const { ctx, lines } = captionCanvas()
  const captions = new Captions()
  const text = '开始' + '星'.repeat(65) + '结束'
  for (const fraction of [0, 0.99]) {
    lines.length = 0
    captions.draw(ctx, '文字回复', 320, 480, true, 1, 0, { text, fraction })
    assert.ok(lines.length <= 2)
    assert.ok(
      lines
        .map(line => line.text)
        .join('')
        .includes(fraction ? '结束' : '开始'),
    )
  }
  lines.length = 0
  captions.draw(ctx, '文字回复', 320, 480, true, 1, 0, undefined, true)
  assert.deepEqual(
    lines.map(line => line.text),
    ['文字回复'],
  )
})

test('very long streams have a bounded, UTF-16 safe preview', () => {
  const s = displayText('x'.repeat(979) + '🌱'.repeat(400))
  assert.ok(s.length < 1000)
  assert.ok(s.includes('对话记录'))
  assert.equal(s[979], '…')
})

test('settings restore without requesting devices or breaking the projection', () => {
  const s = visuals()
  s.mode = 'grid'
  s.orientation.angle = 90
  s.cal.level = 3
  s.cal.zoom = 1.45
  s.cal.intrinsics = {
    width: 1280,
    height: 720,
    fx: 800,
    fy: 810,
    cx: 640,
    cy: 360,
    distortion: [0, 1, 2, 3, 4],
    rms: 0.5,
  }
  assert.deepEqual(restoreVisuals(s), s)
  const corrupt = restoreVisuals({
    mode: 'camera',
    color: 'url(bogus)',
    cal: { level: 6, gamma: 0, corners: [1], distance: '', intrinsics: { fx: 0 } },
    orientation: null,
    front: { fps: -1 },
    rear: false,
  })
  assert.equal(corrupt.mode, 'sky')
  assert.equal(corrupt.cal.level, 3)
  assert.deepEqual(corrupt.cal.corners, visuals().cal.corners)
  assert.equal(corrupt.cal.gamma, 0.4)
  assert.equal(corrupt.front.fps, 1)
  assert.equal(corrupt.cal.distance, 480)
  assert.equal(corrupt.cal.intrinsics, null)
})

test('the normalized pose reflects the visible native yaw, wink, and averaged smiles', () => {
  const p = neutral()
  const param = (semantic: string, current: number, min = 0, max = 1) => ({
    min,
    max,
    semantic,
    id: semantic,
    default: 0,
    current,
    writable: true,
  })
  readPose(p, [
    param('head.yaw', 12, -10, 20),
    param('eyes.left_open', 0),
    param('eyes.left_smile', 0.4),
    param('eyes.right_smile', 0.8),
  ])
  assert.equal(p.head.yaw, 0.6)
  assert.equal(p.eyes.left_open, 0)
  assert.ok(Math.abs(p.eyes.smile - 0.6) < 1e-6)
})
