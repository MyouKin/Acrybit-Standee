import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { chromium } from '../../frontend/node_modules/playwright-core/index.mjs'

const local = path => new URL('../' + path, import.meta.url)
const exists = path => access(local(path)).then(() => true, () => false)
const [spec, built, art] = await Promise.all([
  readFile(local('../tools/device_simulator/waveshare.json'), 'utf8').then(JSON.parse),
  exists('index.html'), exists('assets/panel.png')
])
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--disable-gpu', '--disable-background-networking', '--disable-extensions']
})
try {
  const p = await browser.newPage({offline:true, viewport:{width:1280,height:850}})
  p.setDefaultTimeout(4000)
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  if (built) {
    await p.goto(local('index.html').href)
    await p.click('.prototype')
  } else await p.goto(local('prototype.html').href)
  assert.equal(p.url(), local('prototype.html').href)
  const box = selector => p.locator(selector).boundingBox()
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < .06, actual + ' vs ' + expected)
  assert.ok((await p.innerText('.spec')).includes(spec.sku))
  assert.equal(await p.isVisible('#fallback'), !art)
  await p.click('[data-mode=pixel]')
  const display = await box('#display')
  assert.equal(display.width, spec.display.width)
  assert.equal(display.height, spec.display.height)
  await p.click('[data-mode=actual]')
  await p.locator('#scale').fill('5')
  await p.click('#save')
  const body = await box('#device')
  const area = await box('#display')
  near(body.width, spec.body_mm[0] * 5)
  near(body.height, spec.body_mm[1] * 5)
  near(area.width, spec.active_mm[0] * 5)
  near(area.height, spec.active_mm[1] * 5)
  near(area.x + area.width/2, body.x + body.width/2)
  near(area.y + area.height/2, body.y + body.height/2)
  near((await box('#reference')).width, 200)
  await p.click('#device')
  assert.ok(await p.isVisible('#back'))
  await p.click('[data-face=bottom]')
  near((await box('#bottom')).height, 14.1 * 5)
  await p.click('#guides')
  assert.equal(await p.isVisible('.guide'), false)
  await p.route('**/assets/panel.png', route => route.abort())
  await p.setViewportSize({width:390,height:844})
  await p.reload()
  await p.waitForSelector('#fallback')
  assert.equal(await p.inputValue('#scale'), '5')
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390)
  await p.click('[data-mode=pixel]')
  assert.equal((await box('#display')).width, spec.display.width)
  assert.ok(await p.locator('#viewport').evaluate(v => v.scrollWidth > v.clientWidth && v.scrollHeight > v.clientHeight))
  await p.click('[data-mode=fit]')
  assert.ok(await p.locator('#viewport').evaluate(v => v.scrollWidth === v.clientWidth && v.scrollHeight === v.clientHeight))
  assert.deepEqual(errors, [])
  console.log('33360 preview passed offline checks for dimensions, calibration, front, back, ports, mobile and missing art.')
} finally {
  await browser.close()
}
