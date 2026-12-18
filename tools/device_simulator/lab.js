import { printLayout } from './paper.js'
import { Receiver } from './receiver.js'
import { pack, rgb565 } from './wire.js'
import {
  prototypePanel,
  panelGroups,
  product,
  request,
  frameBudget,
  spiTime,
  wireDelay,
  paint,
  touchPoint,
} from './panels.js'

const $ = id => document.getElementById(id)
const screen = $('screen'),
  stand = document.querySelector('.stand')
const still = $('still')
let selected = prototypePanel,
  family = 0,
  compare = false,
  view = 'full',
  zoom = 1
let code = '',
  running = false,
  restart,
  desired,
  actual,
  source,
  mapped,
  latest,
  frozen = false
const group = () => panelGroups[family]
const prototypeMode = () => selected === prototypePanel && !compare
function markView(next) {
  if (next !== 'full' && next !== 'upper') return
  view = next
  for (const button of $('framing').children) button.ariaPressed = String(button.dataset.value === view)
}
const cards = new Map()
function selectSwitch(id, change) {
  $(id).onclick = e => {
    const button = e.target.closest('button')
    if (!button || button.ariaPressed === 'true') return
    for (const b of $(id).children) b.ariaPressed = String(b === button)
    change(button.dataset.value)
  }
}
function choose(p) {
  if (p === selected) return
  selected = p
  update()
}
function populate() {
  $('catalog').replaceChildren()
  $('row').replaceChildren()
  cards.clear()
  for (const p of group()) {
    const pick = document.createElement('button'),
      item = document.createElement('button')
    pick.className = item.className = p.shape || ''
    pick.dataset.panel = p.id
    pick.style.setProperty('--icon', Math.round((p.mm[0] / p.mm[1]) * 25) + 'px')
    pick.innerHTML =
      '<i></i><div><b>' + p.label + '</b><span>' + p.board + ' · ' + p.pixels.join('×') + '</span></div>'
    item.title = p.label + ' · ' + p.mm.join(' × ') + ' mm'
    item.innerHTML = '<div class="frame"><canvas></canvas></div><span>' + p.mm[1] + ' mm</span>'
    pick.onclick = item.onclick = () => choose(p)
    $('catalog').append(pick)
    $('row').append(item)
    cards.set(p, { pick, item, canvas: item.querySelector('canvas') })
  }
  selected = group()[0]
}
function size() {
  const { clientWidth: w, clientHeight: h } = $('stage')
  if (compare) {
    const total = group().reduce((n, p) => n + p.mm[0], 0)
    const maxH = Math.max(...group().map(p => p.mm[1]))
    const row = getComputedStyle($('row'))
    const margin = 2 * parseFloat(row.paddingLeft) + (cards.size - 1) * parseFloat(row.columnGap)
    const borders =
      2 * cards.size * parseFloat(getComputedStyle($('row').querySelector('.frame')).paddingLeft)
    const scale = Math.min((h - 110) / maxH, (w - margin - borders - 16) / total)
    $('row').style.bottom = Math.max(0, (h - maxH * scale - 110) / 2) + 'px'
    for (const [p, { canvas }] of cards) {
      canvas.style.width = Math.max(4, p.mm[0] * scale) + 'px'
      canvas.style.aspectRatio = p.mm.join('/')
    }
  } else {
    const [sw, sh] = selected.mm
    const [bw, bh] = selected.body || selected.mm
    const scale = Math.max(20 / sw, Math.min((w - 104) / bw, (h - (selected.body ? 44 : 84)) / bh, 415 / sw))
    if (selected.body) {
      stand.style.setProperty('--side', ((bw - sw) * scale) / 2 + 'px')
      stand.style.setProperty('--end', ((bh - sh) * scale) / 2 + 'px')
      stand.style.setProperty('--corner', selected.radius * scale + 'px')
    }
    const width = sw * scale
    screen.style.width = width + 'px'
    screen.style.aspectRatio = selected.mm.join('/')
  }
}
function render(force = false) {
  if (!source || (frozen && !force)) return
  const mirror = $('mirror').checked
  // Live frames have already been composed by the host, including subtitles.
  const crop = prototypeMode() ? (still && view === 'upper' ? 2.01 : 1) : zoom
  mapped = paint(screen, source, selected, crop, mirror)
  if (compare) {
    for (const [p, { canvas }] of cards) {
      if (p.shape === 'paper' && !force && canvas.dataset.ready) continue
      paint(canvas, source, p, zoom, mirror)
      canvas.dataset.ready = '1'
    }
  }
  if (selected.shape === 'paper' && !compare) frozen = true
  $('save').disabled = false
}
function update() {
  const p = selected
  frozen = false
  for (const [other, { pick, item }] of cards) {
    pick.ariaPressed = item.ariaPressed = String(other === p)
  }
  $('row').hidden = !compare
  $('single').hidden = compare
  $('framing').hidden = !prototypeMode()
  $('zoom').hidden = prototypeMode()
  $('height').textContent = p.mm[1] + ' mm'
  $('product').textContent = p.part
  $('store').href = product(p)
  $('price').textContent = p === prototypePanel ? '原型机' : p.price ? '¥' + p.price.toFixed(2) : '询价'
  $('dims').textContent =
    p.sku +
    ' · ' +
    p.bus +
    ' · ' +
    p.pixels.join(' × ') +
    ' px · ' +
    (p.body ? '' : '约 ') +
    p.mm.join(' × ') +
    ' mm'
  $('tip').textContent = p.tip
  $('hint').textContent = compare
    ? '同一比例 · 数值为屏高，点击屏幕选型'
    : p.body
      ? still
        ? '标线为显示区高度 · 本机静帧'
        : '切换视角同步到桌面 · 轻触人物互动'
      : still
        ? '预览已放大 · 按标注估算尺寸'
        : p.shape === 'paper'
          ? '静帧示意 · 不回传触摸'
          : '点击画面回传触摸 · 尺寸为估算'
  stand.className = 'stand ' + (p.shape || '')
  size()
  const next = request(p, compare, $('format').value, Number($('rate').value))
  const changed = JSON.stringify(next) !== JSON.stringify(desired)
  desired = next
  budget()
  if (changed && running) connect(160)
  else render(true)
}
function budget() {
  const fps = actual?.fps || desired.fps
  const b = frameBudget(selected, fps)
  $('memory').textContent =
    b.doubleKiB.toFixed(0) + ' KiB' + (selected.ram ? ' / ' + selected.ram + ' MB PSRAM' : '')
  $('band').textContent = b.mbit.toFixed(2) + ' Mbit/s @ ' + fps + ' FPS'
  $('spi').hidden = !selected.spiMHz
  if (selected.spiMHz)
    $('spi-time').textContent = spiTime(selected).toFixed(2) + ' ms @ ' + selected.spiMHz + ' MHz'
  const warning = []
  if (actual) {
    $('negotiated').textContent =
      actual.width + ' × ' + actual.height + ' · ' + actual.format.toUpperCase() + ' · ' + fps + ' FPS'
    if (['width', 'height', 'format', 'fps'].some(k => desired[k] !== actual[k]))
      warning.push('正在共用其他档位，单独连接可切换。')
  }
  const limit = Number($('limit').value)
  if (latest && limit) {
    const ms = wireDelay(latest.bytes, limit)
    if (ms > 1000 / fps) warning.push(ms > 6000 ? '单帧等待已封顶 6 秒。' : '当前帧超过传输预算，可能跳帧。')
  }
  if (['glass', 'dots', 'paper'].includes(selected.shape))
    warning.push('仅按 RGB565 折算，不含面板专用编码。')
  if ($('warning').textContent !== warning.join('')) $('warning').textContent = warning.join('')
}
function state(text, online, invalid) {
  if (invalid) {
    code = ''
    running = false
    $('pair').hidden = false
  }
  $('status').classList.toggle('ok', online)
  $('status').textContent = text
  $('outage').disabled = !online
  for (const button of $('framing').children) button.disabled = !still && !online
  $('stop').textContent = running ? '断开' : '重连'
  $('stop').disabled = !code
}
const receiver = new Receiver({
  onState: state,
  onFraming: markView,
  onWelcome(d) {
    actual = d
    budget()
  },
  onReset() {
    source = mapped = latest = actual = undefined
    frozen = false
    $('save').disabled = true
    for (const id of ['fps', 'mbps', 'delay', 'dropped']) $(id).textContent = '—'
    $('negotiated').textContent = '等待画面'
    for (const canvas of document.querySelectorAll('canvas')) {
      delete canvas.dataset.ready
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
    }
    budget()
  },
  async onFrame(canvas, info, valid) {
    const wait = wireDelay(info.bytes, Number($('limit').value))
    if (wait) await new Promise(done => setTimeout(done, Math.min(wait, 6000)))
    if (!valid()) return
    if (!frozen) {
      latest = info
      source = canvas
      render()
    }
    if (info.width !== actual.width || info.height !== actual.height || info.format !== actual.format) {
      actual = { ...actual, width: info.width, height: info.height, format: info.format }
      budget()
    }
  },
  onStats({ fps, mbps, delay, dropped }) {
    $('fps').textContent = fps.toFixed(1)
    $('mbps').textContent = mbps.toFixed(2)
    $('delay').textContent = fps ? delay.toFixed(0) : '—'
    $('dropped').textContent = dropped
    budget()
  },
})
function connect(ms = 0) {
  clearTimeout(restart)
  receiver.stop()
  running = true
  $('pair').hidden = true
  state('连接中', false, false)
  restart = setTimeout(() => receiver.start(code, desired), ms)
}
function disconnect() {
  clearTimeout(restart)
  running = false
  receiver.stop()
}
function pair() {
  const fragment = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  if (/^[a-f0-9]{12}$/i.test(fragment)) {
    code = fragment
    connect()
  } else if (!code) $('pair').hidden = false
}
$('pair').onsubmit = e => {
  e.preventDefault()
  code = $('pass').value
  $('pass').value = ''
  connect()
}
$('stop').onclick = () => (running ? disconnect() : connect())
$('outage').onclick = () => receiver.outage()
$('format').onchange = $('rate').onchange = update
$('limit').onchange = budget
$('mirror').onchange = () => render(true)
selectSwitch('mode', v => {
  compare = v === 'all'
  update()
})
selectSwitch('zoom', v => {
  zoom = Number(v)
  render(true)
})
selectSwitch('framing', v => {
  markView(v)
  if (still) render(true)
  else receiver.send({ type: 'framing', view: v })
})
selectSwitch('family', v => {
  family = Number(v)
  populate()
  update()
})
screen.addEventListener('pointerdown', e => {
  if (!mapped || !running || frozen) return
  const r = screen.getBoundingClientRect()
  const event = touchPoint(mapped, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
  if (event) receiver.send(event)
})
$('save').onclick = () => {
  if (!source) return
  const out = document.createElement('canvas')
  const [width, height] = prototypePanel.pixels
  out.width = width
  out.height = height
  const ctx = out.getContext('2d', { alpha: false })
  const ratio = Math.min(width / screen.width, height / screen.height)
  const w = screen.width * ratio,
    h = screen.height * ratio
  ctx.drawImage(screen, (width - w) / 2, (height - h) / 2, w, h)
  const bytes = rgb565(ctx.getImageData(0, 0, width, height).data)
  const packet = pack(
    bytes,
    { width, height, format: 'rgb565' },
    latest?.seq || 0,
    latest?.timestamp || Date.now(),
  )
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([packet], { type: 'application/octet-stream' }))
  link.download = 'Acrybit-' + selected.id + '.acry'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
populate()
update()
new ResizeObserver(size).observe($('stage'))
if (!still) {
  window.addEventListener('pagehide', () => {
    clearTimeout(restart)
    receiver.stop()
  })
  window.addEventListener('pageshow', e => {
    if (e.persisted && running && code) connect()
  })
  window.addEventListener('hashchange', pair)
  pair()
} else {
  for (const el of document.querySelectorAll('.live')) el.hidden = true
  for (const el of document.querySelectorAll('.still')) el.hidden = false
  $('print').onclick = () => window.print()
  window.addEventListener('beforeprint', () => {
    $('sheets')?.remove()
    if (source) printLayout(source)
  })
  window.addEventListener('afterprint', () => $('sheets')?.remove())
  async function show(file) {
    try {
      if (file && (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 20 * 1024 ** 2)) throw Error()
      const img = new Image()
      img.src = file ? URL.createObjectURL(file) : still.src
      try {
        await img.decode()
      } finally {
        if (file) URL.revokeObjectURL(img.src)
      }
      const k = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(k * img.naturalWidth)
      c.height = Math.round(k * img.naturalHeight)
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#e1dffa'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      source = c
      $('print').disabled = false
      render(true)
      state('离线预览', true, false)
    } catch {
      state('请选择 20 MB 以内的 PNG、JPEG 或 WebP', false, false)
    }
  }
  $('upload').onchange = e => {
    if (e.target.files.length) void show(e.target.files[0])
  }
  void show()
}
