// Generate transparent P4 poses locally with the same renderer as Studio.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [out, ...ids] = process.argv.slice(2)
if (!out || out === '--help' || !ids.length) {
  console.log('node tools/embedded_export/poses.mjs .local/p4/poses acry [已安装角色 ID ...]')
  process.exit(out === '--help' ? 0 : 1)
}
if (ids.some(id => !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id))) throw Error('请检查角色 ID')
const destination = resolve(out)
const root = fileURLToPath(new URL('../../', import.meta.url))
const python = join(root, '.venv/bin/python')
process.env.ELECTRON_OVERRIDE_DIST_PATH ??= execFileSync(python, ['-m', 'backend.electron'], {
  cwd: root,
  encoding: 'utf8',
}).trim()
const { desktop } = await import('../../frontend/scripts/desktop-session.mjs')
const { buildSync } = createRequire(join(root, 'frontend/package.json'))('esbuild')
const { outputFiles } = buildSync({
  entryPoints: [join(root, 'tools/embedded_export/poses.ts')],
  bundle: true,
  format: 'esm',
  write: false,
})
process.umask(0o077)
process.env.CUDA_VISIBLE_DEVICES = ''
process.env.LIBGL_ALWAYS_SOFTWARE = '1'
const source = resolve(process.env.ACRYBIT_HOME || join(root, '.local/user'), 'characters')
// Match the original portrait proofs. Measure only the neutral alpha mask
// so that opening the mouth or blinking cannot move the entire portrait.
const resizePortraits = `
from pathlib import Path
import sys
from PIL import Image
source, dest = map(Path, sys.argv[1:])
with Image.open(source / "0.png") as neutral:
    bounds = neutral.getchannel("A").point(lambda a: int(a > 128)).getbbox()
    if not bounds or bounds[3] - bounds[1] < 64:
        raise ValueError("找不到半身角色轮廓")
    left, top, right, bottom = bounds
    scale = 486 / (bottom - top)
    size = (round(neutral.width * scale), round(neutral.height * scale))
    xy = (round(160 - (left + right) * scale / 2), round(4 - top * scale))
for path in source.glob("*.png"):
    with Image.open(path) as image:
        frame = Image.new("RGBA", (320, 480))
        frame.paste(image.resize(size, Image.Resampling.LANCZOS), xy)
        frame.save(dest / path.name)
`
const home = mkdtempSync(join(root, '.local/poses-'))
try {
  // Never open the live profile's settings, database or keys in the preview process.
  for (const id of new Set(ids)) {
    const pack = join(source, id)
    if (!existsSync(join(pack, 'character.json'))) continue
    cpSync(pack, join(home, 'characters', id), {
      recursive: true,
      filter(path) {
        if (lstatSync(path).isSymbolicLink()) throw Error('角色包不能包含符号链接 ' + id)
        return true
      },
    })
  }
  await desktop(
    async ({ p }) => {
      await p.route('**/poses.html?*', route =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><body><script type="module" src="/poses.js"></script>',
        }),
      )
      await p.route('**/poses.js', route =>
        route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text }),
      )
      for (const id of ids) {
        await p.goto(new URL('/poses.html?id=' + id, p.url()).href)
        const body = p.locator('body[data-ready]')
        await body.waitFor({ state: 'attached', timeout: 90000 })
        if ((await body.getAttribute('data-ready')) !== 'ok') throw Error(await body.textContent())
        const upperOnly = (await body.getAttribute('data-upper-only')) === 'true'
        for (const view of upperOnly ? [0] : [0, 1]) {
          const folder = join(destination, id, String(view))
          const raw = upperOnly ? join(home, 'proofs', id) : folder
          mkdirSync(folder, { recursive: true })
          if (upperOnly) mkdirSync(raw, { recursive: true })
          for (let i = 0; i < 15; ++i) {
            const png = await p
              .locator('#pose-' + view + '-' + i)
              .evaluate(canvas => canvas.toDataURL('image/png').split(',')[1])
            writeFileSync(join(raw, i + '.png'), Buffer.from(png, 'base64'))
          }
          if (upperOnly) execFileSync(python, ['-c', resizePortraits, raw, folder])
        }
        console.log(id, upperOnly ? '单视角上半身 15 种姿态' : '全身和上半身各 15 种姿态')
      }
    },
    { home, extra: ['--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-compositing'] },
  )
} finally {
  rmSync(home, { recursive: true, force: true })
}
