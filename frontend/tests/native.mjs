// Test an exported nod.motion3.json using the official motion manager, in a private copy.
import { desktop, output } from '../scripts/desktop-session.mjs'
import { mkdtempSync, cpSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import assert from 'node:assert/strict'
const home = mkdtempSync(join(output, 'motion-'))
const src = resolve(process.argv[2])
const clip = resolve(process.argv[3])
const folder = join(home, 'characters', 'sample')
const meta = JSON.parse(readFileSync(join(src, 'character.json')))
assert.equal(meta.kind, 'live2d')
cpSync(src, folder, { recursive: true })
const entry = resolve(folder, meta.model)
assert.ok(entry.startsWith(folder + '/'))
const doc = JSON.parse(readFileSync(entry))
doc.FileReferences.Motions ??= {}
doc.FileReferences.Motions.AcrybitNod = [{ File: 'AcrybitNod.motion3.json' }]
writeFileSync(entry, JSON.stringify(doc))
copyFileSync(clip, join(dirname(entry), 'AcrybitNod.motion3.json'))
const behavior = JSON.parse(readFileSync(join(folder, 'behavior.json')))
writeFileSync(join(folder, 'behavior.json'), JSON.stringify({ ...behavior, idle: false }))
await desktop(
  async ({ p, errors }) => {
    const tab = async label => p.locator('nav').getByText(label, { exact: true }).click()
    await p.getByRole('button', { name: '工作室', exact: true }).click()
    await p.locator('.collection .character').last().click()
    await p.locator('#stage[data-character="' + meta.id + '"]').waitFor()
    await tab('调试')
    await p.getByRole('checkbox', { name: '跟随', exact: true }).uncheck()
    await tab('动作')
    await p.getByLabel('预制动作').selectOption({ label: 'AcrybitNod · 1' })
    await p.getByRole('button', { name: '播放', exact: true }).click()
    await tab('调试')
    await p.locator('.parameters button').first().waitFor()
    const values = await p.evaluate(
      () =>
        new Promise(resolve => {
          const out = []
          const e = [...document.querySelectorAll('.parameters button')].find(
            n => n.querySelector('code').textContent === 'ParamAngleY',
          )
          const timer = setInterval(() => {
            out.push(Number(e.querySelector('b').innerText))
            if (out.length >= 37) {
              clearInterval(timer)
              resolve(out)
            }
          }, 50)
        }),
    )
    console.log('ParamAngleY', Math.min(...values), Math.max(...values), values.at(-1))
    assert.ok(Math.min(...values) < -1)
    assert.ok(Math.max(...values) > 0.2)
    assert.ok(Math.abs(values.at(-1)) < 0.1)
    assert.deepEqual(errors, [])
    console.log('NATIVE ROUNDTRIP PASS')
  },
  { home },
)
