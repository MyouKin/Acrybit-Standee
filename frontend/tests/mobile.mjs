// Phone dimensions and QR handoff in an isolated terminal. Never bind the LAN listener.
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { desktop, root } from '../scripts/desktop-session.mjs'
import { join } from 'node:path'
await desktop(async ({ p, app, get, shot, errors }) => {
  const show = text => p.getByText(text, { exact: true }).click()
  await p.getByRole('button', { name: '工作室', exact: true }).click()
  await p.locator('nav').getByText('设备', { exact: true }).click()
  await show('手机与局域网接入')
  const initial = await get('display')
  const terminal = new URL('/terminal/', p.url()).href
  assert.equal(initial.lan, false)
  // Exercise the app's QR generator and scanner, while substituting the test's loopback URL.
  const other = 'http://192.0.2.54:31004/'
  const fakeLan = { ...initial, lan: true, urls: [other, terminal] }
  await p.route('**/api/lan?enabled=true', route => route.fulfill({ json: fakeLan }))
  // Refreshing the status must not replace the test addresses during the scan.
  await p.route('**/api/display', route => route.fulfill({ json: fakeLan }))
  await show('开启局域网')
  const qr = p.getByAltText('本机配对二维码')
  const scan = async expected => {
    await qr.evaluate(img => img.decode())
    // Decode visible pixels at the actual display size, including CSS and the quiet zone.
    const png = await qr.screenshot({ scale: 'css' })
    const read = spawnSync(
      join(root, '.venv/bin/python'),
      [
        '-c',
        `import cv2,sys,numpy as np
cv2.setNumThreads(1)
a=cv2.imdecode(np.frombuffer(sys.stdin.buffer.read(),np.uint8),1)
# OpenCV's default finder misses some valid module patterns. ArUco localizes independently.
for detector in [cv2.QRCodeDetector(),cv2.QRCodeDetectorAruco()]:
    text,_,_=detector.detectAndDecode(a)
    if text:
        print(text)
        break`,
      ],
      { input: png, encoding: 'utf8' },
    )
    assert.equal(read.status, 0, read.stderr)
    const url = read.stdout.trim()
    assert.ok(url, 'No QR payload detected at displayed size')
    assert.ok(url === expected + '#' + initial.code, 'QR must match the selected address and code')
    return new URL(url)
  }
  await scan(other)
  await p.getByLabel('选择网卡').selectOption(terminal)
  const normal = await qr.boundingBox()
  await p.getByRole('button', { name: '放大二维码' }).click()
  assert.ok((await qr.boundingBox()).width > normal.width)
  const scanned = await scan(terminal)
  await p.getByRole('button', { name: '缩小二维码' }).click()
  await p.unroute('**/api/display')
  assert.equal((await get('display')).lan, false)
  const next = app.waitForEvent('window')
  await p.evaluate(code => window.stand.simulator(code), scanned.hash.slice(1))
  const dev = await next
  dev.setDefaultTimeout(10000)
  await dev.locator('#state').getByText('已连接').waitFor()
  assert.equal(new URL(dev.url()).hash, '')
  const client = await dev.context().newCDPSession(dev)
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const sizes = [
    [320, 568],
    [390, 844],
    [844, 390],
  ]
  for (const [width, height] of sizes) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: true,
    })
    await dev.waitForTimeout(200)
    const info = await dev.evaluate(() => [
      innerWidth,
      innerHeight,
      document.body.scrollWidth,
      document.body.scrollHeight,
      document.querySelector('canvas').clientHeight,
    ])
    assert.equal(info[0], width)
    assert.ok(info[2] <= width && info[3] <= height + 1 && info[4] > 115, JSON.stringify(info))
    await shot('phone-' + width, dev)
  }
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  })
  await dev.locator('#preset').selectOption('p43')
  await dev.waitForFunction(() => document.querySelector('canvas').width === 480)
  await dev.locator('#preset').selectOption('p4')
  await dev.waitForFunction(
    () => document.querySelector('canvas').width === 320 && document.querySelector('canvas').height === 480,
  )
  await dev.locator('#preset').selectOption('s3')
  await dev.waitForFunction(() => document.querySelector('canvas').width === 240)
  await dev.locator('#preset').selectOption('auto')
  await dev.waitForFunction(w => document.querySelector('canvas').width === w, initial.display.width)
  await dev.locator('#expand').click()
  await dev.locator('body.wide').waitFor()
  await dev.waitForTimeout(440)
  await shot('phone-wide', dev)
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 190, y: 390 }] })
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await p.locator('#touches').getByText('1', { exact: true }).waitFor()
  await p.getByTitle('断开设备并更换配对码').click()
  await dev.locator('#pair').waitFor()
  assert.ok(!(await dev.locator('body.wide').count()))
  const pixel = await dev.evaluate(() => [
    ...document.querySelector('canvas').getContext('2d').getImageData(160, 240, 1, 1).data,
  ])
  assert.deepEqual(pixel.slice(0, 3), [0, 0, 0])
  const after = await get('display')
  assert.ok(!after.lan && !after.device_count)
  await dev.locator('#pass').fill(after.code)
  await dev.locator('#pair button').click()
  await dev.locator('#state').getByText('已连接').waitFor()
  assert.deepEqual(errors, [])
  await client.detach()
  await dev.close()
  console.log(
    'MOBILE PASS',
    JSON.stringify(sizes),
    'QR decode, preset restore, touch, revocation, manual pairing',
  )
})
