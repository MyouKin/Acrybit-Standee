// Verify a private character in an isolated, temporary local profile. No source material leaves the PC.
import { desktop, root } from '../../frontend/scripts/desktop-session.mjs'
import { mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
const snapshots = process.argv.includes('--snapshots')
const folder = resolve(process.argv[2])
const dest = resolve(process.argv[3] || join(folder, 'review'))
const { id } = JSON.parse(readFileSync(join(folder, 'character.json'), 'utf8'))
if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id)) throw Error('检查角色标识')
const home = mkdtempSync(join(root, '.local', 'preview-'))
mkdirSync(join(home, 'characters'))
mkdirSync(dest, { recursive: true, mode: 0o700 })
symlinkSync(folder, join(home, 'characters', id), 'dir')
try {
  await desktop(
    async ({ p }) => {
      await p.goto(new URL('/review.html?id=' + id + (snapshots ? '&snapshots=1' : ''), p.url()).href)
      await p.waitForSelector('body[data-ready]', { state: 'attached', timeout: 45000 })
      const out = await p.locator('pre').textContent()
      if ((await p.locator('body').getAttribute('data-ready')) !== 'ok') throw Error(out)
      const report = JSON.parse(out)
      writeFileSync(join(dest, 'parameters.json'), JSON.stringify(report, null, 2))
      for (const row of report.poses) {
        if (snapshots) {
          const mesh = await p.locator('#mesh-' + row.id).textContent()
          writeFileSync(join(dest, row.id + '.drawables.json'), mesh)
        }
        const data = await p
          .locator('#' + row.id)
          .evaluate(canvas => canvas.toDataURL('image/png').split(',')[1])
        writeFileSync(join(dest, row.id + '.png'), Buffer.from(data, 'base64'))
      }
      console.log(
        '已检查',
        report.capabilities.parameters.length,
        '个模型参数 ·',
        report.poses.length,
        '种姿态',
      )
    },
    { home, scale: 1, hidden: true },
  )
} finally {
  rmSync(home, { recursive: true, force: true })
}
