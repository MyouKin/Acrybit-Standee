// Runs with a private session and no physical input devices.
import assert from 'node:assert/strict'
import { desktop } from '../scripts/desktop-session.mjs'

let scale = 1
await desktop(async ({ app, p, errors, shot }) => {
  scale = await app.evaluate(({ screen }) => Math.max(1, screen.getPrimaryDisplay().size.width / 1536))
  const tab = async (page, name) => page.locator('nav').getByRole('button', { name, exact: true }).click()
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const waitForWindow = async (page, check) =>
    page.waitForFunction(async flag => {
      const state = await window.stand.info()
      return Object.keys(flag).every(k => state[k] === flag[k])
    }, check)
  await p.keyboard.press('F11')
  await waitForWindow(p, { fullscreen: true })
  await p.keyboard.press('F11')
  await waitForWindow(p, { fullscreen: false })
  await button(p, '工作室').click()
  const info = await p.evaluate(() => window.stand.info())
  console.log('Window', info)
  if (info.composited) {
    await tab(p, '场景')
    await p.locator('.bg-clear').click()
    await p.locator('.bg-clear[aria-pressed=true]').waitFor()
    await p.waitForTimeout(350)
    const transparent = await p
      .locator('#stage')
      .evaluate(canvas => canvas.getContext('2d').getImageData(3, 3, 1, 1).data[3])
    assert.equal(transparent, 0)
    await p.getByTitle('收起工作室').click()
    await p.locator('main.clear').waitFor()
    await shot('window-clear')
    await button(p, '工作室').click()
  }
  async function toggleFrame(page, framed) {
    await tab(page, '设备')
    const resumed = app.waitForEvent('window', { timeout: 11000 })
    await button(page, framed ? '改为系统边框' : '改为无边框')
      .click()
      .catch(e => {
        if (!page.isClosed()) throw e
      })
    const next = await resumed
    next.setDefaultTimeout(12000)
    next.on('pageerror', e => errors.push(e.message))
    await next.locator('#stage[data-character]').waitFor()
    await waitForWindow(next, { framed, studio: true })
    assert.equal(await next.evaluate(() => typeof window.require), 'undefined')
    await next.waitForTimeout(400)
    await shot('window-' + (framed ? 'framed' : 'frameless'), next)
    return next
  }
  const second = await toggleFrame(p, true)
  const third = await toggleFrame(second, false)
  await tab(third, '设备')
  await third.getByLabel('窗口宽度').fill('309')
  await third.getByLabel('窗口高度').fill('527')
  await button(third, '调整尺寸').click()
  await third.getByTitle('收起工作室').click()
  await waitForWindow(third, { studio: false, width: 309, height: 527 })
  await third.waitForFunction(() => innerWidth === 309 && innerHeight === 527)
  await third.keyboard.press('Control+h')
  await third.locator('.stand.clean').waitFor()
  await third.locator('#stage').click({ button: 'right' })
  await third.locator('.stand:not(.clean)').waitFor()
  assert.deepEqual(errors, [])
  console.log('WINDOW PASS')
})

// Exercise the paired launch at laptop width, including scaled 4K desktops.
process.env.ACRYBIT_OPEN_P4 = '1'
await desktop(
  async ({ app, p, errors }) => {
    const dev = app.windows().find(w => w !== p) || (await app.waitForEvent('window', { timeout: 10000 }))
    await p.getByText('动作工坊', { exact: true }).waitFor()
    await dev.locator('#status.ok').waitFor()
    await dev.waitForFunction(() => !document.querySelector('#save').disabled)
    const { area, bounds } = await app.evaluate(({ screen, BrowserWindow }) => ({
      area: screen.getPrimaryDisplay().workArea,
      bounds: BrowserWindow.getAllWindows()
        .map(w => w.getBounds())
        .sort((a, b) => a.x - b.x),
    }))
    if (area.width >= 1280 && (await p.evaluate(() => window.stand.info())).wayland === false) {
      const [left, right] = bounds
      assert.ok(left.x + left.width <= right.x)
      assert.ok(right.x + right.width <= area.x + area.width + 3)
    }
    assert.ok(await dev.locator('#framing').isVisible())
    assert.deepEqual(errors, [])
    await dev.close()
    console.log('P4 STARTUP PASS', bounds)
  },
  { scale },
)
