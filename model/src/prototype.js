// Millimetres from the 33360 outline. Keep this page usable directly from file://.
const bodyWidth = 63.67
const bodyHeight = 95.11
const activeWidth = 48.96
const edgeDepth = 14.10
const $ = id => document.getElementById(id)
const display = $('display')
const device = $('device')
const viewport = $('viewport')
const storageKey = 'acrybit-33360-ruler-' + devicePixelRatio
const defaultScale = 96 / 25.4
const descriptions = {
  front: ['有效画面占正面约 59%', '竖放时左右各留约 7.36 mm，上下各约 10.84 mm。按居中绘制，画面为静态示意。'],
  back: ['OV5647 · 近中置后摄', '镜头按照片示意，官方未标光心坐标。背标与排针已简化，不能按此接线。'],
  bottom: ['双 USB-C · 直连与串口', '前框厚 5.40 mm，壳体深 13.50 mm，图纸另标 14.10 mm。脚垫突出量未标，此视图省略脚垫，接口位置为估计值。']
}
let face = 'front'
let mode = 'fit'
let calibrated = false
let localOnly = false
$('scale').value = defaultScale
try {
  const saved = Number(localStorage.getItem(storageKey))
  if (saved >= 1 && saved <= 16) {
    $('scale').value = saved
    calibrated = true
  }
} catch { localOnly = true }

function layout() {
  const guides = $('guides').checked
  const height = face === 'bottom' ? edgeDepth : bodyHeight
  const margin = guides ? 98 : 26
  const fit = Math.min((viewport.clientWidth - margin) / bodyWidth, (viewport.clientHeight - margin) / bodyHeight)
  const scale = mode === 'fit' ? fit : mode === 'pixel' ? display.width / activeWidth : Number($('scale').value)
  device.style.width = bodyWidth * scale + 'px'
  device.style.height = height * scale + 'px'
  device.classList.toggle('bottom', face === 'bottom')
  device.classList.toggle('pixel', mode === 'pixel')
  $('sheet').classList.toggle('hide-guides', !guides)
  $('height').textContent = height.toFixed(2)
  $('calibration').hidden = mode !== 'actual'
  if (mode === 'actual') {
    const length = scale * 40 > $('calibration').clientWidth ? 20 : 40
    $('reference').style.width = length * scale + 'px'
    $('distance').textContent = length + ' mm'
    $('scaleNote').textContent = calibrated
      ? '已校准' + (localOnly ? '，仅本次有效。' : '。') + '切换显示器或更改页面缩放后请重新校准。'
      : '未校准。将直尺贴在屏幕上，拖动滑块使下方线段与标注长度一致。'
  } else {
    $('scaleNote').textContent = mode === 'fit' ? '按窗口缩放。切到「实物 1:1」可用直尺校准。' : '正面每个屏幕像素对应 1 个 CSS 像素。机身超出窗口时可滚动查看。'
  }
  $('hint').textContent = device.offsetWidth + margin > viewport.clientWidth || device.offsetHeight + margin > viewport.clientHeight
    ? '滑动查看完整机身' : '点击机身翻面'
}

function setFace(next) {
  face = next
  for (const button of document.querySelectorAll('[data-face]')) {
    const selected = button.dataset.face === face
    button.setAttribute('aria-pressed', String(selected))
    $(button.dataset.face).toggleAttribute('hidden', !selected)
  }
  device.setAttribute('aria-label', face === 'front' ? '点击切换至背面' : '点击切换至正面')
  $('label').textContent = descriptions[face][0]
  $('detail').textContent = descriptions[face][1]
  layout()
}

for (const button of document.querySelectorAll('[data-face]')) {
  button.onclick = () => setFace(button.dataset.face)
}
for (const button of document.querySelectorAll('[data-mode]')) {
  button.onclick = () => {
    mode = button.dataset.mode
    for (const item of document.querySelectorAll('[data-mode]')) {
      item.setAttribute('aria-pressed', String(item === button))
    }
    layout()
  }
}
device.onclick = () => setFace(face === 'front' ? 'back' : 'front')
$('guides').onchange = layout
$('scale').oninput = () => {
  calibrated = false
  layout()
}
$('save').onclick = () => {
  try { localStorage.setItem(storageKey, $('scale').value) } catch { localOnly = true }
  calibrated = true
  layout()
}
$('reset').onclick = () => {
  try { localStorage.removeItem(storageKey) } catch { localOnly = true }
  $('scale').value = defaultScale
  calibrated = false
  layout()
}
new ResizeObserver(layout).observe(viewport)
setFace(face)

// Render one static frame at the panel resolution. The local artwork is optional.
const ctx = display.getContext('2d')
const background = ctx.createLinearGradient(0, 0, 320, 480)
background.addColorStop(0, '#f2edff')
background.addColorStop(1, '#c4c4e7')
ctx.fillStyle = background
ctx.fillRect(0, 0, 320, 480)
const art = new Image()
art.onload = () => {
  $('mini').hidden = false
  const factor = Math.min(display.width / art.width, display.height / art.height)
  const w = Math.round(art.width * factor)
  const h = Math.round(art.height * factor)
  const x = Math.floor((display.width - w) / 2)
  const y = Math.floor((display.height - h) / 2)
  ctx.imageSmoothingQuality = 'high'
  if (x) {
    ctx.drawImage(art, 0, 0, 1, art.height, 0, y, x, h)
    ctx.drawImage(art, art.width - 1, 0, 1, art.height, x + w, y, display.width - x - w, h)
  }
  ctx.drawImage(art, x, y, w, h)
}
art.onerror = () => {
  $('fallback').hidden = false
  ctx.fillStyle = '#5d538a'
  ctx.textAlign = 'center'
  ctx.font = 'bold 36px Arial'
  ctx.fillText('Acrybit', 160, 278)
  ctx.font = '16px monospace'
  ctx.fillText('320 × 480', 160, 316)
  const logo = document.querySelector('.brand img')
  logo.decode().then(() => ctx.drawImage(logo, 115, 140, 90, 90)).catch(() => {})
}
art.src = './assets/panel.png'
