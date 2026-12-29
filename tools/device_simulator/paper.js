import { product, prototypePanel } from './panels.js'
import kit from './waveshare.json' with { type: 'json' }

// Labels sit outside the printed apertures. All measurements below are in millimetres.
function prototypeSheet(page, source) {
  const p = prototypePanel
  const [w, h] = p.body
  const [sw, sh] = p.mm
  for (const [x, rear] of [
    [25, false],
    [185 - w, true],
  ]) {
    const shell = document.createElement('a')
    shell.href = product()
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
      canvas.width = source.width
      canvas.height = source.height
      canvas.getContext('2d').drawImage(source, 0, 0)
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
  const page = document.createElement('article')
  page.innerHTML = `<div class="printHead"><strong>Acrybit / 微雪 P4 · 3.5″ 调试原型</strong><span>尺寸纸样</span></div>
    <p>${kit.part}　${kit.variant}　/　SKU ${kit.sku}</p>
    <footer><div>按 A4 原尺寸 100% 打印，关闭适应纸张。<br>
    外框与显示区取自微雪尺寸图，开孔请量实物。</div><span>50 mm 校验线</span></footer>`
  prototypeSheet(page, source)
  pages.append(page)
  document.body.append(pages)
}
