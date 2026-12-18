// Standalone Acrybit v1 client. Its only link to the host is this WebSocket.
import { Receiver } from './receiver.js'
import kit from './waveshare.json' with { type: 'json' }

const $ = id => document.getElementById(id)
const canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d', { alpha: false })
const native = kit.display
const preset = { s3: [240, 320, 10], p4: [native.width, native.height, native.fps], p43: [480, 800, 24] }
const autoCode = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
let code = '',
  active = false,
  desired,
  display,
  lastFrame,
  restart

function state(text, connected = false, invalid = false) {
  if (invalid) {
    code = ''
    active = false
    leaveExpanded()
    $('details').textContent = '等待配对'
    $('error').textContent = text
    $('pair').hidden = false
    text = '等待配对'
  }
  $('state').textContent = text
  document.body.classList.toggle('on', connected)
  $('stop').disabled = $('outage').disabled = !connected
  $('disconnect').textContent = active ? '断开' : '重连'
  $('disconnect').disabled = !code
}
function showFrame() {
  if (!lastFrame) return
  const { width, height, format, seq } = lastFrame
  $('details').textContent = width + ' × ' + height + ' · ' + format.toUpperCase() + ' · #' + seq
}
const receiver = new Receiver({
  onState: state,
  onReset() {
    lastFrame = undefined
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    $('details').textContent = '等待主机画面'
    $('fps').value = $('band').value = $('delay').value = '—'
    $('loss').value = '0'
  },
  onWelcome(actual) {
    display = actual
    $('format').value = display.format
  },
  onFrame(source, info) {
    const { width, height, format } = info
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    ctx.drawImage(source, 0, 0)
    const changed =
      !lastFrame || width !== display.width || height !== display.height || format !== display.format
    lastFrame = info
    if (changed) {
      display = { ...display, width, height, format }
      $('format').value = format
      showFrame()
    }
  },
  onStats({ fps, mbps, delay, dropped }) {
    $('fps').value = fps.toFixed(1)
    $('band').value = mbps.toFixed(2)
    $('delay').value = delay.toFixed(1)
    $('loss').value = dropped
    showFrame()
  },
})

function start() {
  clearTimeout(restart)
  active = true
  $('pair').hidden = true
  $('error').textContent = ''
  receiver.start(code, desired)
}
function update(event) {
  const config = preset[$('preset').value]
  const current = display || native
  const [width, height, fps] = config || [current.width, current.height, current.fps]
  desired =
    !config && event.currentTarget === $('preset')
      ? undefined
      : { width, height, fps, format: $('format').value, quality: display?.quality ?? 0.84 }
  if (active) {
    // Give the host time to release the previous display before negotiating a new one.
    clearTimeout(restart)
    receiver.stop()
    state('连接中')
    restart = setTimeout(start, 150)
  }
}
$('preset').onchange = update
$('format').onchange = update
$('pair').onsubmit = e => {
  e.preventDefault()
  code = $('pass').value.toUpperCase()
  $('pass').value = ''
  start()
}
$('stop').onclick = () => receiver.send({ type: 'button', button: 'stop' })
$('outage').onclick = () => receiver.outage()
$('disconnect').onclick = () => {
  if (!active) return start()
  clearTimeout(restart)
  active = false
  receiver.stop()
}
canvas.addEventListener('pointerdown', e => {
  const b = canvas.getBoundingClientRect()
  const scale = Math.min(b.width / canvas.width, b.height / canvas.height)
  const x = 0.5 + (e.clientX - b.left - b.width / 2) / (canvas.width * scale)
  const y = 0.5 + (e.clientY - b.top - b.height / 2) / (canvas.height * scale)
  if (x >= 0 && y >= 0 && x <= 1 && y <= 1) receiver.send({ type: 'touch', x, y })
})
function leaveExpanded() {
  document.body.classList.remove('wide')
  $('expand').setAttribute('aria-label', '全屏')
  $('expand').title = '全屏查看，双击画面恢复'
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
}
$('expand').onclick = () => {
  if (document.body.classList.contains('wide')) return leaveExpanded()
  document.body.classList.add('wide')
  $('expand').setAttribute('aria-label', '退出全屏')
  $('expand').title = '退出全屏'
  if (matchMedia('(pointer: coarse)').matches && document.fullscreenEnabled)
    void document.documentElement.requestFullscreen().catch(() => {})
}
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) leaveExpanded()
})
canvas.ondblclick = leaveExpanded
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') leaveExpanded()
})
window.addEventListener('pagehide', () => {
  clearTimeout(restart)
  receiver.stop()
})
window.addEventListener('pageshow', e => {
  if (e.persisted && active && code) start()
})
window.addEventListener('hashchange', () => {
  const next = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  if (/^[A-F0-9]{12}$/i.test(next) && (!active || code !== next)) {
    code = next
    start()
  }
})
if (/^[A-F0-9]{12}$/i.test(autoCode)) {
  code = autoCode
  start()
} else state('等待配对')
