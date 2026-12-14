import assert from 'node:assert/strict'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { desktop, output } from '../scripts/desktop-session.mjs'
for (const [lang, asr, wait] of [
  ['zh', 'sensevoice', 3780],
  ['ja', 'small', 5030],
]) {
  const file = join(output, lang + '-input.wav')
  assert.ok(existsSync(file), 'run tests/voice_fixture.py first')
  const extra = [
    '--use-fake-device-for-media-stream',
    '--use-file-for-fake-audio-capture=' + file + '%noloop',
  ]
  await desktop(
    async ({ p, shot, get, errors }) => {
      await p.getByRole('button', { name: '工作室', exact: true }).click()
      await p.locator('nav').getByText('语音', { exact: true }).click()
      const opts = await get('state')
      assert.ok(opts.speech[asr])
      await p.getByLabel('语音语言').selectOption(lang)
      await p.getByLabel('本地识别引擎').selectOption(asr)
      await p.getByRole('button', { name: '保存语音设置' }).click()
      await p.getByText('语音设置已保存', { exact: true }).waitFor()
      const field = p.getByLabel('消息', { exact: true })
      const viaKey = lang === 'zh'
      if (viaKey) {
        await field.fill('原来的文字')
        await p.keyboard.down('F2')
        await p.getByText('松开 F2 转写').waitFor()
        await p.keyboard.down('F2') // repeated keydown must not stop the recording
      } else await p.getByTitle('语音输入', { exact: true }).click()
      await p.getByTitle('结束录音', { exact: true }).waitFor()
      await p.waitForTimeout(wait)
      if (viaKey) await p.keyboard.up('F2')
      else await p.getByTitle('结束录音', { exact: true }).click()
      await p.getByTitle('语音输入', { exact: true }).waitFor({ timeout: 32000 })
      const result = await p.getByLabel('消息', { exact: true }).inputValue()
      console.log(lang, asr, result, await p.locator('.toast').allTextContents())
      assert.ok(result.length >= 5)
      if (viaKey) assert.ok(result.startsWith('原来的文字 '))
      assert.ok(lang === 'zh' ? /今天|你好/.test(result) : /おはよう|天気/.test(result))
      const id = await p.locator('#stage').getAttribute('data-character')
      assert.equal((await get('characters/' + id)).history.length, 0)
      await shot('voice-in-' + lang)
      await p.getByTitle('语音输入', { exact: true }).click()
      await p.waitForTimeout(400)
      await p.keyboard.press('Escape')
      await p.getByTitle('语音输入', { exact: true }).waitFor()
      assert.equal(await field.inputValue(), result)
      // Release the key while device permission is pending and check that no track survives.
      await p.evaluate(() => {
        const media = navigator.mediaDevices
        const request = media.getUserMedia.bind(media)
        media.getUserMedia = async opts => {
          const stream = await request(opts)
          window.lastStream = stream
          await new Promise(ok => setTimeout(ok, 500))
          return stream
        }
      })
      await field.focus()
      await p.keyboard.press('F2')
      await p.waitForFunction(() =>
        window.lastStream?.getTracks().every(track => track.readyState === 'ended'),
      )
      await p.getByTitle('语音输入', { exact: true }).waitFor()
      assert.equal(await field.inputValue(), result)
      assert.equal(errors.length, 0)
    },
    { extra },
  )
}
console.log('MICROPHONE GUI PASS')
