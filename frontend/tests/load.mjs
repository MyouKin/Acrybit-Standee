// Optional load check. No credentials or existing conversation database are used.
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { desktop, output } from '../scripts/desktop-session.mjs'

const local = process.argv.includes('--local')
const home = mkdtempSync(join(output, 'load-'))
const path = process.argv.find(arg => arg.startsWith('--pack='))?.slice(7)
if (path) cpSync(resolve(path), join(home, 'characters', 'test-pack'), { recursive: true })
await desktop(
  async ({ app, p, get, errors }) => {
    const boot = await get('state')
    const go = async name => p.getByRole('button', { name, exact: true }).click()
    const panel = name => p.locator('nav').getByRole('button', { name, exact: true }).click()
    const pause = ms => p.waitForTimeout(ms)
    await go('工作室')
    if (path) {
      const chosen = boot.characters.at(-1)
      assert.equal(chosen.kind, 'live2d')
      await p.locator('.character').last().click()
      await p.locator('#stage[data-character="' + chosen.id + '"]').waitFor()
    }
    if (local) {
      assert.ok(boot.local_models.length)
      await panel('对话')
      await p.getByText('本机模型', { exact: true }).click()
      await p.getByLabel('上下文长度').fill('4096')
      await go('应用对话设置')
      await pause(350)
      assert.equal((await get('state')).settings.llm.provider, 'local')
    }
    if (boot.speech.zh) await p.getByTitle('开启语音').click()
    await panel('设备')
    const next = app.waitForEvent('window')
    await go('打开独立模拟终端')
    const dev = await next
    await dev.locator('#state').getByText('已连接').waitFor()
    await pause(1100)
    await p.evaluate(() => {
      window.obs = {
        frames: [],
        long: [],
        timerDelays: [],
        visibility: [],
        issues: [],
        steps: [],
        delta: 0,
        t0: performance.now(),
      }
      const t0 = window.obs.t0
      let last = t0
      setInterval(() => {
        const now = performance.now(),
          elapsed = now - last
        if (elapsed > 85) window.obs.timerDelays.push([Math.round(now - t0), Math.round(elapsed)])
        last = now
      }, 35)
      document.addEventListener('visibilitychange', () =>
        window.obs.visibility.push([Math.round(performance.now() - t0), document.visibilityState]),
      )
      function frame(t) {
        window.obs.frames.push(t - t0)
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
      new PerformanceObserver(list => {
        window.obs.long.push(
          ...list.getEntries().map(e => [Math.round(e.startTime - t0), Math.round(e.duration)]),
        )
      }).observe({ entryTypes: ['longtask'] })
      new MutationObserver(() => {
        const n = document.querySelector('.toast')?.innerText
        if (n && !window.obs.issues.includes(n)) window.obs.issues.push(n)
      }).observe(document.querySelector('.stand'), { childList: true, subtree: true })
      new MutationObserver(() => window.obs.delta++).observe(document.querySelector('#reply'), {
        characterData: true,
        subtree: true,
        childList: true,
      })
    })
    const mark = async label =>
      p.evaluate(
        label => window.obs.steps.push([Math.round(performance.now() - window.obs.t0), label]),
        label,
      )
    const send = async text => {
      await p.getByLabel('消息', { exact: true }).fill(text)
      await p.getByTitle('发送').click()
    }
    async function report() {
      console.log(
        'device',
        await dev.evaluate(() => [...document.querySelectorAll('output,#details')].map(e => e.textContent)),
      )
    }
    await pause(1200)
    await mark('S3')
    await dev.locator('#preset').selectOption('s3')
    await pause(2600)
    await report()
    await mark('P4')
    await dev.locator('#preset').selectOption('p4')
    await pause(2500)
    await report()
    await mark('first prompt')
    await send('你好，能讲一个关于小猫和闪闪星空的小故事吗？三句就好。')
    await p.waitForFunction(
      () =>
        document.querySelector('#reply').ariaBusy === 'false' && document.querySelector('#reply').textContent,
      null,
      { timeout: 91000 },
    )
    await mark('first text done')
    await pause(4000)
    await report()
    await mark('interrupt')
    await send('先停一下，向左边看看，告诉我你在想什么。')
    await p.waitForFunction(
      () =>
        document.querySelector('#reply').ariaBusy === 'false' && document.querySelector('#reply').textContent,
      null,
      { timeout: 61000 },
    )
    await mark('second text done')
    await pause(3500)
    await report()
    for (const format of ['rgb565', 'jpeg', 'png', 'jpeg']) {
      await mark(format)
      await dev.locator('#format').selectOption(format)
      await pause(3050)
      await report()
    }
    await mark('end')
    const data = await p.evaluate(() => {
      const { frames, long, issues, steps, delta, timerDelays, visibility } = window.obs
      function stats(dt) {
        if (!dt.length) return
        const duration = dt.reduce((a, b) => a + b, 0)
        const sorted = dt.toSorted((a, b) => a - b)
        return {
          fps: +((dt.length * 1000) / duration).toFixed(1),
          p99: +sorted[Math.min(dt.length - 1, Math.floor(dt.length * 0.99))].toFixed(1),
          worst: +sorted.at(-1).toFixed(1),
          over50: dt.filter(v => v > 50.1).length,
        }
      }
      const times = frames.slice(1).map((t, i) => [t, t - frames[i]])
      return {
        average: stats(times.map(x => x[1])),
        long,
        issues,
        delta,
        timerDelays,
        visibility,
        stalls: times.filter(([t, dt]) => dt > 50.1).map(([t, dt]) => [Math.round(t), Math.round(dt)]),
        segments: steps
          .slice(0, -1)
          .map(([at, name], i) => [
            at,
            name,
            stats(times.filter(([t]) => at <= t && t < steps[i + 1][0]).map(x => x[1])),
          ]),
      }
    })
    console.log('summary', JSON.stringify(data))
    assert.equal(errors.length, 0)
    if (local) assert.ok(!data.issues.some(m => m.includes('演示')))
    assert.ok(data.delta > 2)
    await dev.close()
  },
  { home, scale: Number(process.env.STAND_TEST_SCALE || 1.5) },
)
