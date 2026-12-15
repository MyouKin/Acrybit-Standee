import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from '../../../frontend/node_modules/esbuild/lib/main.js'

const dir = fileURLToPath(new URL('.', import.meta.url))
const license = await readFile(new URL('three-LICENSE.txt', import.meta.url), 'utf8')
await build({
  absWorkingDir: dir,
  entryPoints: ['viewer.js'],
  outfile: 'dist/viewer.js',
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  bundle: true,
  minify: true,
  legalComments: 'inline',
  supported: { 'inline-script': false },
  banner: { js: '/*! Three.js and addons\n' + license + '*/' },
  logLevel: 'info'
})
