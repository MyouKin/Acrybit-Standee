import assert from 'node:assert/strict'
import { desktop } from '../scripts/desktop-session.mjs'

await desktop(async ({ app, p, get, shot, errors }) => {
  const watch = async () =>
    app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find(win => new URL(win.webContents.getURL()).pathname === '/')
      return { throttle: w.webContents.backgroundThrottling, minimized: w.isMinimized() }
    })
  assert.equal((await watch()).throttle, true)
  const connected = app.waitForEvent('window')
  const { code } = await get('display')
  await p.evaluate(code => window.stand.simulator(code), code)
  const dev = await connected
  dev.setDefaultTimeout(12000)
  await dev.locator('#state').getByText('已连接').waitFor()
  await dev.locator('#preset').selectOption('s3')
  await dev.waitForFunction(() => Number(document.querySelector('#fps').textContent) > 0)
  const seq = () =>
    dev.evaluate(() => Number(document.querySelector('#details').textContent.split('#').at(-1)))
  assert.equal((await watch()).throttle, false)
  const a = await seq()
  // Deliberately withhold window animation callbacks. Keep compositor and timers alive.
  await p.evaluate(() => {
    const raf = window.requestAnimationFrame.bind(window)
    const stop = performance.now() + 3200
    window.requestAnimationFrame = fn => {
      const wait = stop - performance.now()
      if (wait <= 0) {
        window.requestAnimationFrame = raf
        return raf(fn)
      }
      return window.setTimeout(() => raf(fn), wait)
    }
  })
  await dev.waitForTimeout(2780)
  const b = await seq()
  console.log('withheld rAF', a, b)
  assert.ok(b > a + 8)
  await p.waitForTimeout(680)
  await p.evaluate(() => window.stand.minimize())
  await dev.waitForTimeout(350)
  assert.equal((await watch()).minimized, true)
  const before = await seq()
  await dev.waitForTimeout(3000)
  const after = await seq()
  console.log('minimized', before, after)
  assert.ok(after > before + 9)
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find(win => win.isMinimized())
    w.restore()
    w.focus()
  })
  await dev.close()
  await p.waitForTimeout(720)
  assert.equal((await watch()).throttle, true)
  assert.equal((await get('display')).device_count, 0)
  await p.getByRole('button', { name: '工作室', exact: true }).click()
  await p.locator('nav').getByText('调试', { exact: true }).click()
  await p.getByText(/已为外接终端补画/).waitFor()
  await shot('continuity')
  assert.deepEqual(errors, [])
  console.log('CONTINUITY PASS')
})
