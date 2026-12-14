// Use only in a disposable source installation. No download without a component flag.
import assert from 'node:assert/strict'
import { desktop } from '../scripts/desktop-session.mjs'

const pack = process.argv.find(s => s.startsWith('--pack='))?.slice(7)
const demo = process.argv.includes('--demo')
const tracker = process.argv.includes('--tracker')
const binder = process.argv.includes('--binder')
const speech = process.argv.includes('--speech')
if (demo && !process.argv.includes('--accept-licenses'))
  throw Error('请先接受官方 SDK 和素材条款，并显式传入 --accept-licenses。')
await desktop(async ({ p, shot, get, errors }) => {
  await p.getByRole('button', { name: '工作室', exact: true }).click()
  const tab = name => p.locator('nav').getByRole('button', { name, exact: true }).click()
  await tab('组件')
  const entry = name => p.locator('article').filter({ has: p.locator('strong').filter({ hasText: name }) })
  const button = locator => locator.getByRole('button', { name: '安装', exact: true })
  const state = await get('state')
  if (!state.sdk) {
    assert.ok(await button(entry('Live2D 与两位')).isDisabled())
    assert.equal(await p.locator('.terms a').count(), 3)
  }
  await shot('components-before')
  let pending
  if (pack && demo && !state.sdk) {
    await tab('角色')
    await p.locator('.studio input[accept*=".zip"]').setInputFiles(pack)
    await entry('Live2D 与两位').getByRole('checkbox').waitFor()
    pending = (await get('state')).characters.find(c => c.kind === 'live2d')
    assert.ok(pending)
    assert.equal(await p.locator('#stage').getAttribute('data-character'), 'acry')
  }
  async function install(name) {
    const area = entry(name)
    await button(area).click()
    await area
      .locator('.ready')
      .or(area.getByText(/安装未完成/))
      .waitFor({ timeout: 240000 })
    assert.equal(await area.locator('.ready').count(), 1)
    assert.equal((await get('components')).status, 'done')
    console.log('installed', name)
  }
  if (binder && !state.binder) await install('仅绑定分层 PSD')
  if (tracker && !state.tracker) await install('人脸追踪')
  if (speech && !(state.speech.asr && state.speech.zh && state.speech.ja)) await install('中日文语音')
  if (demo && !state.sdk) {
    await entry('Live2D 与两位').getByRole('checkbox').check()
    await install('Live2D 与两位')
  }
  await shot('components-after')
  const ready = await get('state')
  if (binder) assert.ok(ready.binder)
  if (tracker) assert.ok(ready.tracker)
  if (speech) assert.ok(ready.speech.zh && ready.speech.ja && ready.speech.asr)
  if (demo) {
    assert.ok(ready.sdk)
    if (pending) {
      await p.locator('#stage[data-character="' + pending.id + '"]').waitFor({ timeout: 18000 })
      assert.equal((await get('state')).settings.selected, pending.id)
      console.log('AUTOMATIC IMPORT PASS')
    }
    await tab('角色')
    for (const id of ['mao-demo', 'hiyori-demo']) {
      const ch = ready.characters.find(c => c.id === id)
      await p.locator('button.character').filter({ hasText: ch.name }).click()
      await p.locator('#stage[data-character="' + id + '"]').waitFor()
      await p.waitForTimeout(500)
    }
  }
  assert.deepEqual(errors, [])
  console.log('COMPONENTS PASS')
})
