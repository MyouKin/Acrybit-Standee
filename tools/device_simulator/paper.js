import { panels, product, paint, prototypePanel } from './panels.js'
import kit from './waveshare.json' with { type: 'json' }

// Labels sit outside the printed apertures. All measurements below are in millimetres.
const sheets = [
  ['微雪 P4 · 3.5″ 调试原型', kit.part + '　' + kit.variant + '　/　SKU ' + kit.sku, []],
  [
    '立牌与小屏',
    '相同的全身构图，先比较眼睛和裙摆的大小。圆屏另用近景，方便判断头像是否清晰。',
    [
      ['p43', 13, 55],
      ['s35', 77, 74.7],
      ['p5', 135, 38],
      ['strip', 33, 176],
      ['watch', 86, 221.1],
      ['badge', 147, 229.2, 3.2],
    ],
  ],
  [
    '长条、镜像与透明屏',
    '长条屏的上下留白可放对白。圆屏用近景。透明屏用蓝色网点表示发光区域。',
    [
      ['hdmi', 13, 49],
      ['black', 93, 36],
      ['round', 95, 178, 3.2],
      ['glass', 178, 103],
    ],
  ],
  [
    '电子纸与像素灯',
    '两块屏竖放后都是 16 厘米高。电子纸看静态轮廓，点阵看暗部和发光点的疏密。',
    [
      ['paper', 12, 61],
      ['dots', 118, 61],
    ],
  ],
]
function prototypeSheet(page, source) {
  const p = prototypePanel
  const [w, h] = p.body
  const [sw, sh] = p.mm
  for (const [x, rear] of [
    [25, false],
    [185 - w, true],
  ]) {
    const shell = document.createElement('a')
    shell.href = product(p)
    shell.className = rear ? 'back' : 'front'
    Object.assign(shell.style, {
      left: x + 'mm',
      top: '59mm',
      width: w + 'mm',
      height: h + 'mm',
      borderRadius: p.radius + 'mm',
    })
    const label = document.createElement('div')
    if (rear) {
      shell.append(document.createElement('i'))
      label.innerHTML = '<strong>背面 · ' + kit.camera + '</strong><br>十字为标定初值，镜心待实测'
    } else {
      const canvas = document.createElement('canvas')
      paint(canvas, source, p, 1, false)
      canvas.style.width = sw + 'mm'
      canvas.style.height = sh + 'mm'
      shell.append(canvas)
      label.innerHTML =
        '<strong>正面 · ' + p.pixels.join(' × ') + '</strong><br>显示区 ' + p.mm.join(' × ') + ' mm'
    }
    shell.append(label)
    page.append(shell)
  }
  const info = document.createElement('section')
  info.innerHTML = `<strong>${p.board}　/　${kit.psram_mb} MB PSRAM　/　${kit.flash_mb} MB Flash</strong>
    <p>外框 ${p.body.join(' × ')} mm　·　圆角 R${p.radius.toFixed(2)}　·　壳厚 ${kit.case_depth_mm.toFixed(2)} mm</p>
    <p>${p.bus}　·　${kit.touch} 电容触摸　·　${kit.camera} MIPI CSI　·　${kit.pmic} 电源管理</p>
    <p>先用尺核对下方校验线，再剪下轮廓，检查手持大小、表情和字幕可读性。</p>`
  page.append(info)
}
export function printLayout(source) {
  const pages = document.createElement('div')
  pages.id = 'sheets'
  sheets.forEach(([name, note, placements], i) => {
    const page = document.createElement('article')
    page.innerHTML =
      '<div class="printHead"><strong>Acrybit / ' +
      name +
      '</strong><span>选屏纸样　0' +
      (i + 1) +
      ' / 0' +
      sheets.length +
      '</span></div><p>' +
      note +
      '</p><footer><div>按 A4 原尺寸 100% 打印，关闭适应纸张。<br>' +
      (i === 0
        ? '外框与显示区取自微雪尺寸图，开孔请量实物。'
        : '标注为估算显示区，不含外框。开孔请量实物。') +
      '</div><span>50 mm 校验线</span></footer>'
    if (i === 0) prototypeSheet(page, source)
    for (const [id, x, y, zoom = 1] of placements) {
      const p = panels.find(v => v.id === id)
      const a = document.createElement('a')
      a.href = product(p)
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.className = p.shape || ''
      a.style.left = x + 'mm'
      a.style.top = y + 'mm'
      a.style.width = p.mm[0] + 'mm'
      const canvas = document.createElement('canvas')
      paint(canvas, source, p, zoom, false)
      // Snapshot each actual pixel matrix before Chromium replays drawing operations for print.
      const ctx = canvas.getContext('2d')
      ctx.putImageData(ctx.getImageData(0, 0, canvas.width, canvas.height), 0, 0)
      canvas.style.height = p.mm[1] + 'mm'
      const label = document.createElement('div')
      label.innerHTML = '<strong>' + p.label + '</strong><br>' + p.mm.join(' × ') + ' mm · ' + p.sku
      a.append(canvas, label)
      page.append(a)
    }
    pages.append(page)
  })
  document.body.append(pages)
}
