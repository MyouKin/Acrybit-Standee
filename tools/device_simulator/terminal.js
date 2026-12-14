// Standalone Acrybit v1 client. Its only link to the host is this WebSocket.
const $ = id => document.getElementById(id)
const canvas = document.querySelector('canvas')
const ctx = canvas.getContext('2d', { alpha: false })
const preset = { s3: [240, 320, 10], p4: [480, 800, 24] }
const formats = ['', 'jpeg', 'rgb565', 'png']
const url = new URL('ws', location.href)
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
const autoCode = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
let code = '',
  conn,
  retry,
  active = false,
  desired,
  interval,
  display,
  serverOffset = 0,
  best = Infinity
let n = 0,
  bytes = 0,
  delay = 0,
  ts = performance.now(),
  received = 0,
  dropped = 0,
  seq
function send(data) {
  if (conn?.readyState === WebSocket.OPEN) conn.send(JSON.stringify(data))
}
function state(text, connected = false) {
  $('state').textContent = text
  document.body.classList.toggle('on', connected)
  $('stop').disabled = $('outage').disabled = !connected
  $('disconnect').textContent = active ? '断开' : '重连'
  $('disconnect').disabled = !code
}
function resetMetrics() {
  ts = performance.now()
  n = bytes = delay = received = dropped = 0
  seq = undefined
  $('fps').value = $('band').value = $('delay').value = '—'
  $('loss').value = '0'
}
function close() {
  clearTimeout(retry)
  clearInterval(interval)
  const prev = conn
  conn = null
  prev?.close()
}
function start() {
  close()
  resetMetrics()
  active = true
  $('pair').hidden = true
  state('连接中')
  const ws = (conn = new WebSocket(url))
  ws.binaryType = 'arraybuffer'
  ws.onopen = () => {
    if (conn !== ws) return
    send({ type: 'hello', version: 1, code, mode: 'frames', display: desired })
  }
  ws.onmessage = async ({ data }) => {
    if (conn !== ws) return
    try {
      if (typeof data === 'string') {
        const e = JSON.parse(data)
        if (e.type === 'welcome') {
          display = e.display
          $('format').value = display.format
          const ping = () => send({ type: 'ping', at: Date.now() })
          best = Infinity
          ping()
          interval = setInterval(ping, 1700)
          state(e.host ? '已连接' : '等待渲染', e.host)
        }
        if (e.type === 'pong') {
          const rtt = Date.now() - e.at
          if (rtt < best) {
            serverOffset = e.server - e.at - rtt / 2
            best = rtt
          }
          if (!e.host) state('主机暂停')
          else if (!document.body.classList.contains('on')) state('已连接', true)
        }
      } else {
        await frame(ws, data)
      }
    } catch {
      state('数据错误')
      ws.close(4002)
    }
  }
  ws.onclose = e => {
    if (conn !== ws) return
    close()
    if (e.code === 4403 || e.code === 4001) {
      active = false
      code = ''
      leaveExpanded()
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      resetMetrics()
      $('details').textContent = '等待配对'
      $('error').textContent = e.code === 4001 ? '配对码已更新，请重新输入' : '配对失败，请检查配对码和连接数'
      $('pair').hidden = false
      state('等待配对')
      return
    }
    if (active) {
      state('正在重连')
      retry = setTimeout(start, 1500)
    }
  }
}
async function frame(ws, buffer) {
  const v = new DataView(buffer)
  const f = v.getUint8(5),
    s = v.getUint32(8),
    w = v.getUint16(12),
    h = v.getUint16(14)
  const stamp = Number(v.getBigUint64(16)),
    len = v.getUint32(24)
  if (
    v.getUint32(0) !== 0x41435259 ||
    v.getUint8(4) !== 1 ||
    v.getUint16(6) !== 0 ||
    len !== buffer.byteLength - 28 ||
    len > 10485760 ||
    w < 1 ||
    h < 1 ||
    w > 1280 ||
    h > 1920 ||
    !formats[f]
  )
    throw Error()
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const pixels = new Uint8Array(buffer, 28)
  if (f === 2) {
    if (pixels.length !== w * h * 2) throw Error()
    const image = ctx.createImageData(w, h),
      out = image.data
    for (let i = 0, j = 0; i < pixels.length; i += 2, j += 4) {
      const word = (pixels[i] << 8) | pixels[i + 1]
      const r = word >> 11,
        g = (word >> 5) & 63,
        b = word & 31
      out[j] = (r << 3) | (r >> 2)
      out[j + 1] = (g << 2) | (g >> 4)
      out[j + 2] = (b << 3) | (b >> 2)
      out[j + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
  } else {
    const bitmap = await createImageBitmap(new Blob([pixels], { type: 'image/' + formats[f] }))
    try {
      if (conn !== ws) return
      if (bitmap.width !== w || bitmap.height !== h) throw Error()
      ctx.drawImage(bitmap, 0, 0)
    } finally {
      bitmap.close()
    }
  }
  if (conn !== ws) return
  send({ type: 'ack', seq: s })
  // Clock estimate uses minimum RTT and includes decode + submission to the canvas.
  const elapsed = performance.now() - ts
  delay += Math.max(0, Date.now() + serverOffset - stamp)
  bytes += buffer.byteLength
  if (seq !== undefined) {
    const skipped = (s - seq - 1) >>> 0
    if (skipped < 0x80000000) dropped += skipped
  }
  seq = s
  n++
  received++
  if (received === 1 || elapsed >= 1000) {
    if (elapsed >= 1000) {
      $('fps').value = ((1000 * n) / elapsed).toFixed(1)
      $('band').value = ((8 * bytes) / 1000 / elapsed).toFixed(2)
      $('delay').value = (delay / n).toFixed(1)
      $('loss').value = dropped
      ts = performance.now()
      n = bytes = delay = 0
    }
    $('details').textContent = w + ' × ' + h + ' · ' + formats[f].toUpperCase() + ' · #' + s
    $('format').value = formats[f]
    display = { ...display, width: w, height: h, format: formats[f] }
  }
}
function update(event) {
  const config = preset[$('preset').value]
  const [width, height, fps] = config || [display?.width || 320, display?.height || 480, display?.fps || 12]
  desired =
    !config && event.currentTarget === $('preset')
      ? undefined
      : { width, height, fps, format: $('format').value, quality: display?.quality ?? 0.84 }
  if (active) {
    close()
    retry = setTimeout(start, 150)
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
$('stop').onclick = () => send({ type: 'button', button: 'stop' })
$('outage').onclick = () => {
  close()
  state('3 秒后重连')
  retry = setTimeout(start, 3000)
}
$('disconnect').onclick = () => {
  if (!active) {
    start()
    return
  }
  active = false
  close()
  state('已断开')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  resetMetrics()
}
canvas.addEventListener('pointerdown', e => {
  const b = canvas.getBoundingClientRect()
  const scale = Math.min(b.width / canvas.width, b.height / canvas.height)
  const x = 0.5 + (e.clientX - b.left - b.width / 2) / (canvas.width * scale)
  const y = 0.5 + (e.clientY - b.top - b.height / 2) / (canvas.height * scale)
  if (x >= 0 && y >= 0 && x <= 1 && y <= 1) send({ type: 'touch', x, y })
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
  close()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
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
