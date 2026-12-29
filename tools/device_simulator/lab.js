import { printLayout } from './paper.js'
import { Receiver } from './receiver.js'
import { pack, rgb565 } from './wire.js'
import {
  prototypePanel,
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
let view = 'full',
  upperOnly = false
let code = '',
  running = false,
  restart,
  desired,
  actual,
  source,
  mapped,
  latest
function markView(next, locked = false) {
  if (next !== 'full' && next !== 'upper') return
  upperOnly = locked
  $('framing').hidden = upperOnly
  view = next
  for (const button of $('framing').children) button.ariaPressed = String(button.dataset.value === view)
}
function size() {
  const { clientWidth: w, clientHeight: h } = $('stage')
  const [sw, sh] = prototypePanel.mm
  const [bw, bh] = prototypePanel.body
  const scale = Math.max(20 / sw, Math.min((w - 104) / bw, (h - 44) / bh, 415 / sw))
  stand.style.setProperty('--side', ((bw - sw) * scale) / 2 + 'px')
  stand.style.setProperty('--end', ((bh - sh) * scale) / 2 + 'px')
  stand.style.setProperty('--corner', prototypePanel.radius * scale + 'px')
  screen.style.width = sw * scale + 'px'
  screen.style.aspectRatio = prototypePanel.pixels.join('/')
}
function render() {
  if (!source) return
  // For live frames the host already crops the portrait and lays out subtitles.
  const crop = still && view === 'upper' ? 2.01 : 1
  mapped = paint(screen, source, crop, $('mirror').checked, latest?.format)
  $('save').disabled = false
}
function setupPanel() {
  const p = prototypePanel
  $('panel-name').textContent = p.label
  $('height').textContent = p.mm[1] + ' mm'
  $('product').textContent = p.part
  $('controller').textContent = p.board + ' · ' + p.bus
  $('store').href = product()
  $('resolution').textContent = p.pixels.join(' × ')
  $('dims').textContent = 'SKU ' + p.sku + ' · 显示区 ' + p.mm.join(' × ') + ' mm'
  $('tip').textContent = p.tip
  $('hint').textContent = still ? '标线为显示区高度 · 本机静帧' : '切换视角同步到桌面 · 轻触人物互动'
  $('spi-time').textContent = spiTime().toFixed(2) + ' ms @ ' + p.spiMHz + ' MHz'
  size()
}
function update() {
  const next = request($('format').value, Number($('rate').value))
  const changed = JSON.stringify(next) !== JSON.stringify(desired)
  desired = next
  budget()
  if (changed && running) connect(160)
  else render()
}
function budget() {
  const fps = actual?.fps || desired.fps
  const b = frameBudget(fps)
  $('memory').textContent = b.doubleKiB.toFixed(0) + ' KiB / ' + prototypePanel.ram + ' MB PSRAM'
  $('band').textContent = b.mbit.toFixed(2) + ' Mbit/s @ ' + fps + ' FPS'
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
    $('save').disabled = true
    for (const id of ['fps', 'mbps', 'delay', 'dropped']) $(id).textContent = '—'
    $('negotiated').textContent = '等待画面'
    screen.getContext('2d', { willReadFrequently: true }).clearRect(0, 0, screen.width, screen.height)
    budget()
  },
  async onFrame(canvas, info, valid) {
    const wait = wireDelay(info.bytes, Number($('limit').value))
    if (wait) await new Promise(done => setTimeout(done, Math.min(wait, 6000)))
    if (!valid()) return
    latest = info
    source = canvas
    render()
    if (info.width !== actual.width || info.height !== actual.height || info.format !== actual.format) {
      actual = {
        ...actual,
        width: info.width,
        height: info.height,
        format: info.format,
      }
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
$('mirror').onchange = render
$('framing').onclick = e => {
  const button = e.target.closest('button')
  if (!button || upperOnly || button.dataset.value === view) return
  markView(button.dataset.value)
  if (still) render()
  else receiver.send({ type: 'framing', view })
}
screen.addEventListener('pointerdown', e => {
  if (!mapped || !running) return
  const r = screen.getBoundingClientRect()
  const event = touchPoint(mapped, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
  if (event) receiver.send(event)
})
$('save').onclick = () => {
  if (!source) return
  const [width, height] = prototypePanel.pixels
  const bytes = rgb565(screen.getContext('2d').getImageData(0, 0, width, height).data)
  const packet = pack(
    bytes,
    { width, height, format: 'rgb565' },
    latest?.seq || 0,
    latest?.timestamp || Date.now(),
  )
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([packet], { type: 'application/octet-stream' }))
  link.download = 'Acrybit-' + prototypePanel.id + '.acry'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
setupPanel()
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
    if (source) printLayout(screen)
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
      render()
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
