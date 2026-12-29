// Publish an explicit public application shell. Never cache a session URL, a character, /api, or a device stream.
import { notices } from './notices.mjs'
import { Resvg } from '@resvg/resvg-js'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
const standalone = process.argv.includes('--standalone')
const bundle = standalone && process.env.ACRYBIT_VISION_BUNDLE === '1'
const root = resolve(standalone ? 'dist-web' : 'dist')
const read = path => readFileSync(resolve(root, path))
const write = (path, data) => writeFileSync(resolve(root, path), data)
// Host permissions differ, but the two URLs must execute the same Studio code.
if (!standalone) {
  const modules = page =>
    Array.from(
      read(page)
        .toString()
        .matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g),
      match => match[1],
    )
  const host = modules('index.html')
  if (!host.length || JSON.stringify(host) !== JSON.stringify(modules('studio.html')))
    throw Error('Studio entries must share their application modules')
}
if (standalone) {
  let html = read('studio.html')
    .toString()
    .replace('name="acrybit-host" content="desktop"', 'name="acrybit-host" content="static"')
  if (!html.includes('content="static"')) throw Error('Missing standalone entry')
  if (bundle) html = html.replace('</head>', '<meta name="acrybit-vision" content="bundled" /></head>')
  write('studio.html', html)
  write('index.html', html)
}
for (const width of [192, 512]) {
  const icon = new Resvg(read('mark.svg'), { fitTo: { mode: 'width', value: width } })
  write('acrybit-' + width + '.png', icon.render().asPng())
}
write('licenses.txt', notices())
const files = [
  'licenses.txt',
  'studio.html',
  'manifest.webmanifest',
  'mark.svg',
  'acrybit-192.png',
  'acrybit-512.png',
]
if (standalone) files.push('index.html')
for (const dir of ['assets', 'wasm']) {
  for (const name of readdirSync(resolve(root, dir)).sort()) {
    if (!/^[\w.-]+\.(css|js|wasm)$/.test(name))
      throw Error('Unexpected file in web output ' + dir + '/' + name)
    files.push(dir + '/' + name)
  }
}
const allowed = new Set([...files, 'assets', 'wasm', 'index.html'])
if (!standalone) allowed.add('review.html')
for (const name of readdirSync(root)) {
  if (!allowed.has(name)) throw Error('Unexpected public asset ' + name)
}
if (bundle) {
  const weights = JSON.parse(readFileSync(resolve('../configs/vision.json'), 'utf8'))
  mkdirSync(resolve(root, 'vision'))
  for (const { file, sha256 } of Object.values(weights)) {
    if (!/^[a-z_]+\.task$/.test(file)) throw Error('Invalid tracker file')
    const data = readFileSync(resolve('../.local/downloads', file))
    if (createHash('sha256').update(data).digest('hex') !== sha256) throw Error('Tracker verification failed')
    write('vision/' + file, data)
    files.push('vision/' + file)
  }
}
const hash = createHash('sha256').update(readFileSync(new URL('./sw.mjs', import.meta.url)))
for (const path of files) hash.update(path).update(read(path))
const version = hash.digest('hex').slice(0, 18)
const config = JSON.stringify({ files, version, standalone })
write('sw.js', 'const shell=' + config + ';\n' + readFileSync(new URL('./sw.mjs', import.meta.url), 'utf8'))
console.log('Acrybit PWA · ' + version + ' · ' + files.length + ' public resources')
