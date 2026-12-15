// Live simulator round trip with an isolated profile. Optionally supply an owned character folder.
import assert from 'node:assert/strict'
import { mkdtempSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { desktop, output } from '../scripts/desktop-session.mjs'

mkdirSync(output, { recursive: true })
const home = mkdtempSync(join(output, 'panels-'))
const folder = process.argv[2] && resolve(process.argv[2])
try {
  if (folder) cpSync(folder, join(home, 'characters', 'example'), { recursive: true })
  await desktop(
    async ({ app, p, get, shot, errors }) => {
      const boot = await get('state')
      assert.equal(boot.settings.llm.provider, 'mock')
      await p.getByRole('button', { name: '工作室', exact: true }).click()
      if (folder) {
        const id = JSON.parse(readFileSync(join(folder, 'character.json'))).id
        await p.locator('.collection .character').last().click()
        await p.locator('#stage[data-character="' + id + '"]').waitFor()
      }
      await p.locator('nav').getByText('设备', { exact: true }).click()
      const initial = await get('display')
      assert.equal(initial.lan, false)
      const next = app.waitForEvent('window')
      await p.getByText('ESP32 选屏模拟器').click()
      const dev = await next
      dev.on('pageerror', e => {
        errors.push(e.message)
        console.log(e.message)
      })
      dev.setDefaultTimeout(10000)
      const ready = () =>
        dev.waitForFunction(
          () =>
            !document.querySelector('#save')?.disabled &&
            document.querySelector('#status')?.innerText === '已连接',
        )
      const click = selector => dev.locator(selector).click()
      const pick = async id => {
        await click('[data-panel=' + id + ']')
        await ready()
      }
      const receive = async text => {
        await dev.locator('#negotiated').filter({ hasText: text }).waitFor()
        await ready()
      }
      const size = () =>
        dev.evaluate(() => [
          document.querySelector('#screen').width,
          document.querySelector('#screen').height,
        ])
      try {
        await receive('480 × 800')
        await dev.waitForFunction(() => Number(document.querySelector('#fps').textContent) > 0)
        assert.equal(new URL(dev.url()).hash, '')
        assert.equal(await dev.evaluate(() => typeof window.require), 'undefined')
        assert.equal(await dev.evaluate(() => typeof window.stand), 'undefined')
        assert.equal((await get('display')).device_count, 1)
        console.log('P4', await size(), await dev.locator('#stats').innerText())
        await shot('lab-preview', dev)
        if (folder) {
          const data = await dev.locator('#screen').evaluate(el => el.toDataURL('image/png').split(',')[1])
          writeFileSync(join(output, 'lab-input.png'), Buffer.from(data, 'base64'))
        }
        await click('#screen')
        await p.locator('#touches').getByText('1', { exact: true }).waitFor()
        await click('#mode [data-value=all]')
        await ready()
        await dev.waitForFunction(() => Number(document.querySelector('#fps').textContent) > 0)
        assert.equal(await dev.locator('#row canvas').count(), 6)
        await shot('lab-compare', dev)
        await click('#family [data-value="1"]')
        await ready()
        await dev.waitForTimeout(350)
        await shot('lab-special', dev)
        await click('#mode [data-value=one]')
        await ready()
        for (const [id, w, h] of [
          ['hdmi', 400, 1280],
          ['black', 540, 960],
          ['round', 800, 800],
          ['paper', 480, 800],
          ['glass', 64, 128],
          ['dots', 32, 64],
        ]) {
          await pick(id)
          assert.deepEqual(await size(), [w, h])
        }
        await click('#family [data-value="0"]')
        await ready()
        for (const [id, w, h] of [
          ['strip', 172, 640],
          ['watch', 410, 502],
          ['p5', 720, 1280],
          ['badge', 240, 240],
          ['s35', 320, 480],
        ]) {
          await pick(id)
          assert.deepEqual(await size(), [w, h])
        }
        await dev.locator('#format').selectOption('rgb565')
        await receive('320 × 480 · RGB565')
        await dev.locator('#limit').selectOption('8')
        await dev.locator('#warning').filter({ hasText: '超过传输预算' }).waitFor()
        await dev.waitForFunction(() => Number(document.querySelector('#dropped').textContent) > 0)
        console.log('S3 @8M', await dev.locator('#stats').innerText())
        // The sandboxed display uses its own session, outside Playwright's default download context.
        const path = join(output, 'lab-frame.acry')
        await app.evaluate(({ session }, path) => {
          const isolated = session.fromPartition('simulator')
          isolated.once('will-download', (_, item) => {
            item.setSavePath(path)
            item.once('done', (_, state) => {
              globalThis.frameResult = [state, item.getFilename()]
            })
          })
        }, path)
        await click('#save')
        let result
        for (let attempt = 0; attempt < 80 && !result; attempt++) {
          await dev.waitForTimeout(80)
          result = await app.evaluate(() => globalThis.frameResult)
        }
        assert.deepEqual(result, ['completed', 'Acrybit-s35.acry'])
        const buf = readFileSync(path)
        assert.equal(buf.subarray(0, 6).toString('hex'), '414352590102')
        assert.equal(buf.length, 320 * 480 * 2 + 28)
        assert.equal(buf.readUInt16BE(12), 320)
        assert.equal(buf.readUInt16BE(14), 480)
        await dev.locator('#limit').selectOption('0')
        await dev.locator('#format').selectOption('png')
        await receive('320 × 480 · PNG')
        await click('#outage')
        await dev.waitForFunction(() => document.querySelector('#save').disabled)
        await ready()
        await click('#stop')
        await dev.locator('#status').filter({ hasText: '已断开' }).waitFor()
        await dev.waitForTimeout(260)
        assert.deepEqual((await get('display')).display, initial.display)
        await click('#stop')
        await ready()
        await p.getByText('手机与局域网接入', { exact: true }).click()
        await p.getByTitle('断开设备并更换配对码').click()
        await dev.locator('#pair').waitFor()
        assert.equal(await dev.locator('#save').isDisabled(), true)
        assert.equal((await get('display')).lan, false)
        // Reuse the isolated window in both directions after revoking its old code.
        await p.getByText('打开独立模拟终端', { exact: true }).click()
        await dev.locator('#state').getByText('已连接').waitFor()
        await p.getByText('ESP32 选屏模拟器', { exact: true }).click()
        await receive('480 × 800')
        assert.equal(new URL(dev.url()).hash, '')
        assert.equal((await get('display')).device_count, 1)
        await dev.close()
        assert.deepEqual(errors, [])
        console.log('LAB PASS 12 panels / live traffic / backpressure / touch / export / revocation')
      } catch (e) {
        await shot('lab-failed', dev)
        console.log((await dev.locator('body').innerText()).slice(0, 270))
        throw e
      }
    },
    { home, hidden: true },
  )
} finally {
  rmSync(home, { recursive: true, force: true })
}
