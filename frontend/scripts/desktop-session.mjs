import { _electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { existsSync, readFileSync, unlinkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
export const root = fileURLToPath(new URL('../..', import.meta.url))
export const output = join(root, '.local/checks')
const electron = createRequire(import.meta.url)('electron')
export async function desktop(run, { home, scale = 1, extra = [], hidden = false } = {}) {
  mkdirSync(output, { recursive: true, mode: 0o700 })
  const temporary = !home
  let passed = false
  home ??= mkdtempSync(join(output, 'run-'))
  const file = join(home, 'session-' + process.pid + '.json')
  const env = { ...process.env, ACRYBIT_PYTHON: join(root, '.venv/bin/python'), ACRYBIT_HOME: home }
  delete env.ELECTRON_RUN_AS_NODE
  const backend = spawn(env.ACRYBIT_PYTHON, ['-m', 'backend.launch', '--session-file', file], {
    env,
    cwd: root,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  let app
  const errors = []
  try {
    for (let i = 0; i < 220 && !existsSync(file); i++) {
      if (backend.exitCode !== null) throw Error('API exited')
      await delay(80)
    }
    const { origin, token } = JSON.parse(readFileSync(file, 'utf8'))
    unlinkSync(file)
    app = await _electron.launch({
      executablePath: electron,
      // Match ./start.sh. Playwright otherwise disables Chromium's OS sandbox.
      chromiumSandbox: true,
      cwd: root,
      timeout: 18000,
      args: [
        '--mute-audio',
        '--force-device-scale-factor=' + scale,
        ...extra,
        join(root, 'desktop/main/index.cjs'),
      ],
      env: { ...env, ACRYBIT_REVIEW: hidden ? 'yes' : 'no', ACRYBIT_SESSION: token, ACRYBIT_ORIGIN: origin },
    })
    const p = await app.firstWindow({ timeout: 12000 })
    p.setDefaultTimeout(8500)
    p.on('pageerror', e => {
      errors.push(e.message)
      console.log('page error', e.message.slice(0, 360))
    })
    p.on('console', m => {
      if (m.type() === 'error' || process.env.ACRYBIT_VERBOSE) console.log(m.type(), m.text().slice(0, 230))
    })
    p.on('response', r => {
      if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname)
    })
    const shot = async (name, page = p) =>
      page.screenshot({ path: join(output, name + '.png'), scale: 'css', timeout: 10000 })
    const get = async route => p.evaluate(async route => (await fetch('/api/' + route)).json(), route)
    await p.waitForSelector('#stage[data-character]', { timeout: 25000 }).catch(async err => {
      console.log((await p.locator('body').innerText()).slice(0, 300))
      await shot('failed')
      throw err
    })
    await run({ p, app, shot, get, home, errors })
    passed = true
  } finally {
    if (app) await app.close().catch(() => {})
    backend.kill('SIGTERM')
    if (backend.exitCode === null) await new Promise(resolve => backend.once('exit', resolve))
    if (passed && temporary) rmSync(home, { recursive: true, force: true })
  }
}
