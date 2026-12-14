// Optional CPU binding smoke test. The user supplies a matching portrait and raw See-through PSD.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { desktop, output } from '../scripts/desktop-session.mjs'

if (!process.argv[2] || !process.argv[3]) throw Error('提供原始立绘和对应的 See-through PSD 文件')
const image = resolve(process.argv[2]),
  psd = resolve(process.argv[3])
assert.ok(existsSync(image) && existsSync(psd))
mkdirSync(output, { recursive: true, mode: 0o700 })
const home = mkdtempSync(join(output, 'bind-'))
let success = false
try {
  await desktop(
    async ({ p, shot, get, errors }) => {
      const state = await get('state')
      assert.ok(state.binder && state.sdk, '请先准备绑定工具和通过许可的 Web SDK')
      await p.getByRole('button', { name: '工作室', exact: true }).click()
      const tab = label => p.locator('nav').getByRole('button', { name: label, exact: true }).click()
      await tab('角色')
      await p.locator('.studio input[accept*=".zip"]').setInputFiles(image)
      await p.locator('#stage[data-character^="local-"]').waitFor()
      const slug = await p.locator('#stage').getAttribute('data-character')
      const route = 'creator/' + slug
      const folder = join(home, 'creation', slug)
      const name = 'Acrybit 试装'
      await p.getByLabel('角色名字').fill(name)
      await p.getByText('规划 Live2D 模型').click()
      await p.locator('.creator input[accept=".psd"]').waitFor({ state: 'attached', timeout: 18000 })
      assert.equal((await get('characters/' + slug)).profile.name, name)
      await p.locator('.creator input[accept=".psd"]').setInputFiles(psd)
      await p.getByText('已选择分层 PSD').waitFor()
      await p.getByText('取消使用').click()
      await p.getByText('已有 See-through 分层 PSD？').waitFor()
      assert.equal((await get(route)).layers, false)
      await p.locator('.creator input[accept=".psd"]').setInputFiles(psd)
      await p.getByText('已选择分层 PSD').waitFor()
      await tab('场景')
      await tab('角色')
      await p.getByText('已选择分层 PSD').waitFor()
      assert.ok(readFileSync(join(folder, 'input.psd')).equals(readFileSync(psd)))
      await p.getByText('开始本地制作').click()
      await shot('creator-bind')
      let info
      for (let i = 0; i < 90; i++) {
        await p.waitForTimeout(1500)
        info = await get(route)
        if (info.step === 'failed') throw Error(info.message)
        if (!info.running && info.step === 'done') break
      }
      assert.equal(info.step, 'done')
      assert.ok(info.checked && info.layers && info.locked)
      assert.ok(!existsSync(join(folder, 'nf4-1024')))
      const review = JSON.parse(readFileSync(join(folder, 'package/review/parameters.json')))
      const layout = JSON.parse(readFileSync(join(folder, 'package/creation', info.id + '.layout.json')))
      assert.equal(layout.name, info.id)
      assert.ok(layout.layers.length > 0)
      for (const layer of layout.layers) {
        assert.equal(layer.image.path, 'parts/' + layer.name + '.png')
        assert.ok(existsSync(join(folder, 'package/creation', layer.image.path)))
      }
      assert.ok(review.poses.length >= 10)
      assert.ok(review.capabilities.parameters.length > 0)
      assert.ok(readFileSync(join(folder, 'package/creation/raw.psd')).equals(readFileSync(psd)))
      await p.getByText('使用新模型').waitFor()
      await p.locator('.creator').scrollIntoViewIfNeeded()
      await shot('creator-check')
      await p.getByText('使用新模型').click()
      await p.locator('#stage[data-character^="live-"]').waitFor()
      await p.waitForTimeout(800)
      await shot('creator-active')
      const project = (await get('characters/' + info.id)).project
      assert.deepEqual(project, { source: slug, poses: true })
      await p.getByText('查看姿态预览', { exact: true }).click()
      await p.getByAltText('角色姿态预览').evaluate(im => im.decode())
      const viewer = p.getByRole('dialog')
      assert.equal(await viewer.locator('.tiles button').count(), review.poses.length)
      await p.keyboard.press('ArrowRight')
      await viewer.locator('button[aria-pressed=true]').filter({ hasText: '闭眼' }).waitFor()
      await viewer.getByRole('button', { name: '查看原始尺寸' }).click()
      await viewer.getByRole('button', { name: '缩小至适应窗口' }).waitFor()
      await shot('creator-zoom')
      await p.keyboard.press('Escape')
      await viewer.waitFor({ state: 'hidden' })
      await p.locator('.studio').waitFor()
      assert.equal(
        await p.getByText('下载工程 ZIP', { exact: true }).getAttribute('href'),
        '/api/' + route + '/archive',
      )
      const archive = await p.evaluate(
        async route => (await (await fetch('/api/' + route + '/archive')).blob()).size,
        route,
      )
      assert.ok(archive > 1000)
      assert.equal((await get('characters/' + info.id)).profile.name, name)
      assert.deepEqual(errors, [])
      console.log('BINDER GUI PASS', {
        gpuSeparationInstalled: state.creator,
        poses: review.poses.length,
        parameters: review.capabilities.parameters.length,
        bytes: archive,
      })
    },
    { home },
  )
  success = true
} finally {
  if (success) rmSync(home, { recursive: true, force: true })
  else console.log('本地检查目录', home)
}
