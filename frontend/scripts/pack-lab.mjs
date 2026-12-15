// Explicit offline export only. The resulting HTML embeds a private image, never a session or pairing code.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../..', import.meta.url))
const lab = join(root, 'tools/device_simulator')
const dest = join(root, '.local/exports', 'Acrybit-screen-lab.html')
if (!process.argv[2]) throw Error('请指定一张竖版 PNG 截图')
const [input, html, css, script] = await Promise.all([
  readFile(resolve(process.argv[2])),
  readFile(join(lab, 'lab.html'), 'utf8'),
  readFile(join(lab, 'lab.css'), 'utf8'),
  build({ entryPoints: [join(lab, 'lab.js')], bundle: true, format: 'esm', minify: true, write: false }),
])
if (input.length > 20 * 1024 ** 2 || input.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
  throw Error('需要 20 MB 以内的 PNG 文件')
const page = html
  .replace(
    '<head>',
    `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob: data:; base-uri 'none'">`,
  )
  .replace('<link rel="stylesheet" href="lab.css" />', () => '<style>' + css + '</style>')
  .replace(
    '<script type="module" src="lab.js"></script>',
    () => '<script type="module">' + script.outputFiles[0].text + '</script>',
  )
  .replace(
    '<body>',
    () => '<body><img id="still" hidden alt="" src="data:image/png;base64,' + input.toString('base64') + '">',
  )
if (!page.includes('<style>') || !page.includes('<script type="module">')) throw Error('未能内嵌网页资源')
await mkdir(join(root, '.local/exports'), { recursive: true })
await writeFile(dest, page, { mode: 0o600 })
console.log(dest)
