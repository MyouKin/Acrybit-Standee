// A private loopback server stands in for remote providers. No credentials or media required.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { desktop } from '../scripts/desktop-session.mjs'

const calls = []
let pauseReply = false,
  resumeReply
const server = createServer((req, res) => {
  calls.push([req.method, req.url, req.headers.authorization])
  if (req.url.endsWith('/models') || req.url.endsWith('/tags')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify(
        req.url.endsWith('/models')
          ? { data: [{ id: 'sample-1' }, { id: 'sample-2' }] }
          : { models: [{ name: 'local:demo' }] },
      ),
    )
  } else if (req.url === '/v1/chat/completions') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = text =>
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + '\n\n')
    if (pauseReply) {
      send('这一句应该触发朗读。')
      resumeReply = () => {
        send('接下来只显示文字。')
        res.end('data: [DONE]\n\n')
      }
      return
    }
    send('你好，')
    setTimeout(() => {
      send('这是本地接口测试。')
      res.end('data: [DONE]\n\n')
    }, 160)
  } else {
    res.writeHead(404)
    res.end()
  }
})
await new Promise(ok => server.listen(0, '127.0.0.1', ok))
const address = 'http://127.0.0.1:' + server.address().port
try {
  await desktop(async ({ p, get, shot, errors }) => {
    const btn = text => p.getByRole('button', { name: text, exact: true })
    const field = text => p.getByLabel(text, { exact: true })
    const choose = text => p.locator('.providers').getByText(text, { exact: true }).click()
    await btn('工作室').click()
    await p.locator('nav').getByText('对话', { exact: true }).click()
    await choose('本机模型')
    await btn('重新查找本机模型').click()
    await choose('Ollama')
    await field('服务地址').fill(address)
    assert.equal(calls.length, 0)
    await btn('读取模型列表').click()
    await field('可选模型').waitFor()
    assert.equal(await field('可选模型').inputValue(), 'local:demo')
    assert.deepEqual(calls, [['GET', '/api/tags', undefined]])
    await choose('OpenAI 兼容')
    await btn('填入本机 LM Studio 地址').click()
    assert.equal(await field('服务地址').inputValue(), 'http://127.0.0.1:1234/v1')
    await field('API Key').fill('must-not-follow-edits')
    await field('服务地址').fill(address + '/v1')
    assert.equal(await field('API Key').inputValue(), '')
    await field('API Key').fill('fixture-key')
    await btn('读取模型列表').click()
    await field('可选模型').selectOption('sample-2')
    assert.equal((await get('state')).settings.llm.provider, 'mock')
    assert.deepEqual(calls.at(-1), ['GET', '/v1/models', 'Bearer fixture-key'])
    await shot('gui-catalog')
    await btn('应用对话设置').click()
    await p.locator('.toast').filter({ hasText: '已切换至' }).waitFor()
    const cfg = (await get('state')).settings
    assert.equal(cfg.llm.model, 'sample-2')
    assert.ok(cfg.llm_key_set && !JSON.stringify(cfg).includes('fixture-key'))
    await btn('收起工作室').click()
    await p.locator('.stand input[type=text],.stand input[placeholder*="聊聊"]').first().fill('你好')
    await p.getByTitle('发送', { exact: true }).click()
    await p.waitForFunction(async () => {
      const cfg = (await (await fetch('/api/state')).json()).settings
      const role = await (await fetch('/api/characters/' + cfg.selected)).json()
      return role.history.some(x => x.content === '你好，这是本地接口测试。')
    })
    assert.deepEqual(calls.at(-1), ['POST', '/v1/chat/completions', 'Bearer fixture-key'])
    // Keep the upstream open while muting. Later sentences should still render with no synthesis.
    await btn('工作室').click()
    await p.locator('nav').getByText('语音', { exact: true }).click()
    await p.getByLabel('语音合成').selectOption('mock')
    await p.getByLabel('自动朗读回复').check()
    await btn('保存语音设置').click()
    await p.getByText('语音设置已保存', { exact: true }).waitFor()
    const speech = []
    p.on('request', req => {
      if (req.url().endsWith('/speech')) speech.push(req.postDataJSON().text)
    })
    pauseReply = true
    await field('消息').fill('请说两句话')
    const first = p.waitForRequest(req => req.url().endsWith('/speech'))
    await p.getByTitle('发送', { exact: true }).click()
    await first
    await p.getByTitle('关闭语音', { exact: true }).click()
    await p.getByTitle('开启语音', { exact: true }).waitFor()
    assert.equal(await p.getByLabel('自动朗读回复').isChecked(), false)
    assert.equal((await get('state')).settings.speech.enabled, false)
    resumeReply()
    await p.locator('#reply[aria-busy="false"]').filter({ hasText: '接下来只显示文字。' }).waitFor()
    await p.waitForTimeout(260)
    assert.deepEqual(speech, ['这一句应该触发朗读。'])
    assert.deepEqual(errors, [])
    console.log('CATALOG PASS')
  })
} finally {
  server.closeAllConnections()
  server.close()
}
