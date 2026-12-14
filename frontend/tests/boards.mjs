import assert from 'node:assert/strict'
import { join } from 'node:path'
import { desktop, output } from '../scripts/desktop-session.mjs'

await desktop(async ({ p, shot, get, errors }) => {
  const click = name => p.getByRole('button', { name, exact: true }).click()
  await click('工作室')
  await p.locator('nav').getByText('场景', { exact: true }).click()
  await p.locator('.bg-video').click()
  await p.locator('.panel input[type=file]:not([multiple])').setInputFiles(join(output, 'checkerboards.webm'))
  await click('镜头')
  const label = p.locator('.panel summary').filter({ hasText: '直接取样' })
  await label.click()
  await p.locator('.camera-preview').waitFor()
  await p.waitForTimeout(320)
  await click('采集这一帧')
  await click('撤回一帧')
  assert.match(await label.innerText(), /0 \/ 24/)
  const t0 = Date.now()
  for (let i = 0; i < 8; i++) {
    await p.waitForTimeout(Math.max(0, t0 + 500 * i - Date.now()))
    await click('采集这一帧')
    await p
      .locator('.panel summary')
      .filter({ hasText: '取样 · ' + (i + 1) + ' / 24' })
      .waitFor()
  }
  assert.match(await label.innerText(), /8 \/ 24/)
  await shot('boards-taken')
  await click('计算标定')
  await p.getByText(/RMS/).waitFor({ timeout: 25000 })
  await p.waitForTimeout(660)
  const k = (await get('state')).visuals.cal.intrinsics
  console.log('video', k.accepted?.length, k.rms, k.fx, k.fy)
  assert.ok(k.rms < 1 && Math.abs(k.fx - 850) < 12 && Math.abs(k.fy - 840) < 12)
  assert.match(await label.innerText(), /0 \/ 24/)
  await click('采集这一帧')
  await p.locator('.panel summary').filter({ hasText: '取样 · 1 / 24' }).waitFor()
  await click('几何')
  await click('镜头')
  assert.match(await label.innerText(), /0 \/ 24/)
  assert.deepEqual(errors, [])
  console.log('BOARD PASS')
})
