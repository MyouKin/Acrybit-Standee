// Framework and Core remain in the ignored SDK tree, outside distributable frontend assets.
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const sdk = resolve('../.local/sdk')
const personal = process.argv.includes('--personal')
const read = path => readFileSync(resolve(sdk, path), 'utf8')
const spec = JSON.parse(readFileSync('../configs/cubism.json', 'utf8'))
const config = {
  stdin: {
    contents: spec.entry.join('\n'),
    loader: 'ts',
    resolveDir: sdk + '/Framework/src',
  },
  format: 'iife',
  globalName: 'AcrybitCubism',
  target: 'es2022',
  bundle: true,
  legalComments: 'inline',
}

if (personal) {
  // Only on explicit local request, never invoked by an APK, PWA or desktop package build.
  if (!process.argv.includes('--accept-licenses') || !existsSync(sdk + '/source.json'))
    throw Error('请先阅读并接受许可，在本机安装官方 Web SDK')
  if (JSON.parse(read('source.json')).sha256 !== spec.archive) throw Error('只支持已验证的官方 Web 5 R5')
  const dir = 'Framework/Shaders/WebGL/'
  const shaders = Object.fromEntries(
    readdirSync(sdk + '/' + dir)
      .filter(name => /^[\w-]+\.(vert|frag)$/.test(name))
      .sort()
      .map(name => ['/api/shaders/' + name, read(dir + name)]),
  )
  const result = await build({
    ...config,
    write: false,
    minify: true,
    // Local to the bundled Framework. No page-wide request interception.
    define: { fetch: 'readAcrybitShader' },
    banner: { js: 'var readAcrybitShader=async url=>new Response((' + JSON.stringify(shaders) + ')[url]);' },
  })
  const scripts = [read('Core/live2dcubismcore.min.js'), result.outputFiles[0].text]
  const notices = ['LICENSE.md', 'NOTICE.md', 'Core/LICENSE.md', 'Framework/LICENSE.md'].map(read)
  const payload = JSON.stringify({ scripts, notices })
  const digest = createHash('sha256').update(payload).digest('hex')
  if (digest !== spec.personal) throw Error('组件不匹配，未写出。SHA-256 ' + digest)
  const path = resolve(sdk, 'Studio.acrysdk')
  writeFileSync(path, payload, { mode: 0o600 })
  console.log('本机自用组件，禁止随应用、角色或动作分享 · ' + path)
} else if (
  existsSync(sdk + '/Framework/src/live2dcubismframework.ts') &&
  existsSync(sdk + '/Core/live2dcubismcore.min.js')
) {
  await build({ ...config, outfile: sdk + '/runtime.js' })
} else {
  console.log('未安装官方 SDK，使用本机立绘或程序化测试角色。')
}
