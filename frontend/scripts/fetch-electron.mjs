// Use the Electron version and SHA-256 hashes pinned in the project's npm lock.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(createRequire(import.meta.url).resolve('electron/package.json'))
const { version } = require('./package.json')
const checksums = require('./checksums.json')
const { downloadArtifact } = require('@electron/get')
const [platform, arch, directory] = process.argv.slice(2)
const filename = `electron-v${version}-${platform}-${arch}.zip`
if (!checksums[filename]) throw new Error(`Electron 未提供 ${filename}`)
const zip = await downloadArtifact({
  version,
  artifactName: 'electron',
  platform,
  arch,
  checksums,
  cacheRoot: process.env.electron_config_cache || process.env.ELECTRON_CACHE,
})
const sha = createHash('sha256')
for await (const chunk of createReadStream(zip)) sha.update(chunk)
if (sha.digest('hex') !== checksums[filename]) throw new Error(`Electron 校验失败 ${filename}`)
if (directory) {
  const { extract } = require('@electron-internal/extract-zip')
  await extract(zip, { dir: resolve(directory) })
}
console.log(`${filename} · 校验通过`)
