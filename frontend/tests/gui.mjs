import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { desktop, output } from '../scripts/desktop-session.mjs'

const face = join(output, 'face.y4m')
const extra = ['--use-fake-device-for-media-stream']
if (existsSync(face)) extra.push('--use-file-for-fake-video-capture=' + face)

await desktop(
  async ({ app, p, shot, get, errors }) => {
    const tab = async name => p.locator('nav').getByRole('button', { name, exact: true }).click()
    const button = (name, scope = p) => scope.getByRole('button', { name, exact: true })
    const text = async name => p.getByText(name, { exact: true }).click()
    const click = async name => button(name).click()
    const title = async name => p.getByTitle(name, { exact: true }).click()
    const wait = ms => p.waitForTimeout(ms)
    const boot = await get('state')
    const status = async () => p.locator('.status').innerText()
    const id = async () => p.locator('#stage').getAttribute('data-character')
    const screenshot = async name => {
      await wait(400)
      await shot('gui-' + name)
    }
    const clock = async duration =>
      p.evaluate(
        duration =>
          new Promise(resolve => {
            let count = 0,
              start = performance.now(),
              prev = start,
              worst = 0
            function frame(t) {
              worst = Math.max(worst, t - prev)
              prev = t
              if (++count && t - start < duration) requestAnimationFrame(frame)
              else
                resolve({ fps: Math.round((count * 10000) / (t - start)) / 10, worstMs: Math.round(worst) })
            }
            requestAnimationFrame(frame)
          }),
        duration,
      )
    async function select(slug) {
      await p.locator('.collection .character[data-id="' + slug + '"]').click()
      await p.locator('#stage[data-character="' + slug + '"]').waitFor()
      await wait(500)
    }
    try {
      console.log('boot', await id(), JSON.stringify(boot.speech), 'sdk', boot.sdk)
      assert.equal(await id(), boot.sdk ? 'mao-demo' : 'acry')
      assert.equal(await p.evaluate(() => typeof window.require), 'undefined')
      assert.equal(await p.evaluate(() => document.cookie.includes('acrybit_session')), false)
      assert.equal(await p.evaluate(() => !!window.stand), true)
      const permissions = await app.evaluate(({ BrowserWindow }) => {
        const pref = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
        return [pref.sandbox, pref.contextIsolation, pref.nodeIntegration]
      })
      assert.deepEqual(permissions, [true, true, false])
      assert.equal(await app.evaluate(({ app }) => app.commandLine.hasSwitch('no-sandbox')), false)
      if (process.platform === 'linux') {
        const pid = await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
        )
        const status = readFileSync(`/proc/${pid}/status`, 'utf8')
        assert.match(status, /^NoNewPrivs:\s+1$/m)
        assert.match(status, /^Seccomp:\s+2$/m)
      }
      await screenshot('stand')
      await title('窗口置顶')
      await p.waitForFunction(() => window.stand.info().then(s => s.pin))
      await title('窗口置顶')
      await p.waitForFunction(() => window.stand.info().then(s => !s.pin))
      await p.keyboard.press('Control+h')
      await p.locator('.stand.clean').waitFor()
      await p.keyboard.press('Escape')
      await p.locator('.stand:not(.clean)').waitFor()
      await click('工作室')
      await p.locator('.studio').waitFor()
      await tab('组件')
      assert.equal(await p.locator('article .entry').count(), 7)
      if (!boot.sdk) assert.ok(await p.locator('article').first().locator('button').isDisabled())
      await screenshot('components')
      await tab('角色')
      if (boot.sdk) {
        await select('hiyori-demo')
        await screenshot('hiyori')
        await select('mao-demo')
      }
      await p.getByLabel('角色名字').fill('小晴')
      await tab('设备')
      await tab('角色')
      assert.equal(await p.getByLabel('角色名字').inputValue(), '小晴')
      await p.getByLabel('角色设定').fill('你叫小晴，最爱听雨。')
      await click('保存角色')
      await p.locator('.name strong').getByText('小晴').waitFor()
      await click('记忆')
      await p.locator('.panel textarea').fill('喜欢看星星')
      await click('保存角色')
      await wait(220)
      const slug = await id()
      assert.equal((await get('characters/' + slug)).profile.memory, '喜欢看星星')
      console.log('profile OK', slug)
      await tab('调试')
      console.log(
        'parameters',
        await p.locator('.parameters button').count(),
        (await p.locator('.panel .note').allTextContents()).slice(0, 2),
      )
      await screenshot('inspect')
      await p.getByLabel('搜索参数').fill('ParamAngleX')
      await p.locator('.parameters button').first().click()
      await p.getByLabel('输入参数值').fill('7')
      await p.getByLabel('输入参数值').press('Enter')
      await wait(550)
      assert.ok(Number(await p.locator('.parameters .fixed').innerText()) > 6)
      await click('恢复全部')
      await tab('动作')
      await p.getByLabel('动作描述').fill('轻轻点头')
      await click('生成并预览')
      await p.locator('.scope').waitFor()
      const modify = async (label, value) =>
        p.getByLabel(label, { exact: true }).evaluate((input, value) => {
          input.value = String(value)
          for (const event of ['input', 'change']) input.dispatchEvent(new Event(event, { bubbles: true }))
        }, value)
      const duration = () =>
        p.locator('.scope').evaluate(svg => svg.previousElementSibling.querySelector('small').textContent)
      const original = parseInt(await duration())
      await modify('动作速度', 0.8)
      await p.getByText(Math.round(original / 0.8) + ' ms', { exact: true }).waitFor()
      await modify('动作速度', 1)
      await p.getByText(original + ' ms', { exact: true }).waitFor()
      await screenshot('workshop')
      await click('停止动作')
      await click('重播')
      await click('保存')
      await p.getByText('已保存', { exact: true }).waitFor()
      const m = (await get('characters/' + slug)).motions[0].motion
      console.log(
        'motion OK',
        m.name,
        m.curves.map(c => c.parameter),
      )
      if (boot.sdk) {
        console.log(
          'native',
          (await p.locator('select[aria-label=预制动作] option').count()) - 1,
          (await p.locator('select[aria-label=模型表情] option').count()) - 1,
        )
        await p.getByLabel('预制动作').selectOption({ index: 1 })
        await click('播放')
        await wait(550)
        if (await p.getByLabel('模型表情').count()) {
          await p.getByLabel('模型表情').selectOption({ index: 1 })
          await click('应用')
          await wait(400)
        }
      }
      await click('停止动作')
      await tab('对话')
      await screenshot('dialogue')
      await p.getByLabel('消息').fill('还记得吗？')
      const changes = p.evaluate(
        () =>
          new Promise(resolve => {
            const el = document.getElementById('reply')
            const partial = []
            const observer = new MutationObserver(() => {
              if (el.textContent && partial.at(-1) !== el.textContent) partial.push(el.textContent)
              if (el.ariaBusy === 'false' && partial.length) {
                observer.disconnect()
                resolve(partial)
              }
            })
            observer.observe(el, { attributes: true, subtree: true, characterData: true, childList: true })
            setTimeout(() => {
              observer.disconnect()
              resolve(partial)
            }, 5000)
          }),
      )
      await click('发送')
      const tokens = await changes
      assert.ok(tokens.length >= 2)
      const answer = (await get('characters/' + slug)).history.at(-1).content
      assert.ok(answer.includes('喜欢看星星'))
      console.log('chat', tokens.join(' '), answer)
      await screenshot('chat')
      await tab('语音')
      await screenshot('voice')
      if (boot.speech.zh) {
        await p.getByLabel('试听文字').fill('你好，今天想从哪件小事聊起？')
        await click('应用并试听')
        await p.waitForFunction(() => document.querySelector('meter').value > 0.08, null, { timeout: 20000 })
        console.log('audio RMS', await p.locator('meter').evaluate(e => e.value))
        await tab('调试')
        const mouth = p.locator('.parameters button').filter({ hasText: 'mouth.open' }).locator('b')
        await p.waitForFunction(() =>
          Array.from(document.querySelectorAll('.parameters button')).some(
            b => b.innerText.includes('mouth.open') && parseFloat(b.querySelector('b').textContent) > 0.07,
          ),
        )
        console.log('mouth value', await mouth.first().innerText())
        await title('打断')
        await wait(500)
      }
      await tab('场景')
      await p.locator('.bg-grid').click()
      await click('拖动四角校正')
      const box = await p.locator('#stage').boundingBox()
      await p.mouse.move(box.x + 10, box.y + 10)
      await p.mouse.down()
      await p.mouse.move(box.x + 65, box.y + 90, { steps: 7 })
      await p.mouse.up()
      await screenshot('grid')
      await click('完成四角校正')
      await click('保存设置')
      await wait(180)
      assert.ok((await get('state')).visuals.cal.corners[0][0] > 0.08)
      await click('重置四角')
      await click('镜头')
      await p
        .locator('.panel input[type=file][multiple]')
        .setInputFiles(Array.from({ length: 8 }, (_, i) => join(output, 'board-' + i + '.png')))
      await p.getByText(/RMS/).waitFor({ timeout: 18000 })
      await screenshot('lens')
      const k = (await get('state')).visuals.cal.intrinsics
      console.log('calibration', k.rms, k.fx, k.fy)
      assert.ok(k.rms < 1)
      await p.locator('.bg-video').click()
      await p.locator('.panel input[type=file]:not([multiple])').setInputFiles(join(output, 'video.webm'))
      await screenshot('video')
      assert.equal(await p.locator('.bg-video').getAttribute('aria-pressed'), 'true')
      await tab('追踪')
      await p.locator('.panel input[type=checkbox]').first().check()
      await p.getByLabel('水平位置', { exact: true }).fill('95')
      await wait(630)
      const visual = (await get('state')).visuals
      assert.equal(visual.cal.level, 3)
      assert.equal(visual.eye.x, 95)
      await screenshot('viewer')
      await p.locator('.panel input[type=checkbox]').first().uncheck()
      if (boot.tracker && existsSync(face)) {
        await click('开启前摄')
        await p.locator('.readings').getByText('478').waitFor({ timeout: 14000 })
        await click('标定当前观察点')
        await p.locator('.pause').click()
        await wait(750)
        assert.equal(await p.locator('.pause').count(), 0)
        assert.equal((await get('state')).visuals.cal.calibrated, true)
        console.log('tracker OK')
      }
      await tab('场景')
      await p.locator('.bg-dusk').click()
      await tab('设备')
      await screenshot('screen')
      assert.equal((await get('display')).lan, false)
      const next = app.waitForEvent('window')
      await click('打开独立模拟终端')
      const dev = await next
      dev.setDefaultTimeout(10000)
      await dev.locator('#state').getByText('已连接').waitFor()
      for (const [profile, format] of [
        ['s3', 'jpeg'],
        ['s3', 'rgb565'],
        ['p4', 'jpeg'],
        ['p4', 'rgb565'],
        ['p4', 'png'],
      ]) {
        if ((await dev.locator('#preset').inputValue()) !== profile) {
          await dev.locator('#preset').selectOption(profile)
          await wait(380)
        }
        await dev.locator('#format').selectOption(format)
        await wait(450)
        const performance = await clock(2200)
        const stats = await dev.evaluate(() =>
          [...document.querySelectorAll('output,#details')].map(e => e.textContent),
        )
        console.log('terminal', profile, format, stats, performance)
        assert.ok(+stats[0] > 0 && +stats[1] > 0 && stats[4].includes(format.toUpperCase()))
        await shot('gui-terminal-' + profile + '-' + format, dev)
      }
      await dev.locator('canvas').click()
      await wait(240)
      assert.equal(await p.locator('#touches').innerText(), '1')
      await dev.locator('#outage').click()
      await wait(520)
      assert.equal((await get('display')).device_count, 0)
      await dev.waitForFunction(() => document.getElementById('state').textContent === '已连接')
      await wait(1200)
      assert.equal((await get('display')).device_count, 1)
      const before = (await get('display')).code
      await p.getByText('手机与局域网接入', { exact: true }).click()
      await title('断开设备并更换配对码')
      await wait(390)
      const after = await get('display')
      assert.notEqual(after.code, before)
      assert.equal(after.device_count, 0)
      await click('打开独立模拟终端')
      await dev.waitForFunction(() => document.getElementById('state').textContent === '已连接')
      await wait(500)
      assert.equal((await get('display')).device_count, 1)
      await p.getByLabel('消息').fill('微笑')
      await click('发送')
      await p.locator('#stage[data-caption]').waitFor()
      await dev.locator('#stop').click()
      await p.locator('#stage:not([data-caption])').waitFor()
      console.log('re-pair, physical stop OK')
      await dev.close()
      await tab('角色')
      await p.locator('.panel input[type=file]:not([multiple])').setInputFiles(join(output, 'board-0.png'))
      await p.locator('#stage[data-character^=local-]').waitFor()
      assert.equal((await get('state')).characters.at(-1).kind, 'portrait')
      const imported = await id()
      await p.locator('.toast').filter({ hasText: '已导入 board-0' }).waitFor()
      await p.locator('.panel input[type=file]:not([multiple])').setInputFiles(join(output, 'board-0.png'))
      await p.locator('.toast').filter({ hasText: '已找到原立绘' }).waitFor()
      assert.equal(await id(), imported)
      assert.equal((await get('state')).characters.length, boot.characters.length + 1)
      await title('收起工作室')
      await p.getByText('制作 Live2D', { exact: true }).click()
      await p.getByText('规划 Live2D 模型', { exact: true }).waitFor()
      assert.equal(await id(), imported)
      if (!boot.speech.asr && !boot.speech.sensevoice && !boot.speech.small) {
        await title('语音输入')
        await p.locator('article').first().getByText('中日文语音', { exact: true }).waitFor()
        await click('返回语音')
        await p.getByText('语音与口型').waitFor()
        await tab('角色')
      }
      console.log('import + dedup + creation shortcut OK')
      await select('acry')
      await tab('设备')
      await click('240 × 320')
      await title('收起工作室')
      await screenshot('mini')
      assert.equal((await p.locator('#stage').boundingBox()).height, 320)
      console.log('desktop', await clock(1800))
      assert.deepEqual(errors, [])
      console.log('GUI PASS')
    } catch (err) {
      await shot('gui-error').catch(() => {})
      console.log((await p.locator('body').innerText()).slice(0, 640))
      throw err
    }
  },
  { scale: 1.5, extra },
)
