import type { ChatEvent, Settings } from './types'
export async function login() {
  const key = new URLSearchParams(location.hash.slice(1)).get('session')
  if (key) {
    history.replaceState(null, '', '/')
    const r = await fetch('/session', { method: 'POST', headers: { 'x-session': key } })
    if (!r.ok) throw new Error('本机会话无效，请重新启动 Acrybit')
  }
}
export async function request(route: string, init: RequestInit = {}) {
  const res = await fetch('/api/' + route, init)
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(
      body?.detail || (res.status === 401 ? '会话已过期，请重新启动 Acrybit' : '连接失败，请稍后重试'),
    )
  }
  return res
}
export function json(body: unknown, method = 'POST', signal?: AbortSignal): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }
}
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return (await request(path, init)).json()
}
export function configure(cfg: Settings, keys: { llm_key?: string; speech_key?: string } = {}) {
  return api<Settings>(
    'settings',
    json({ selected: cfg.selected, llm: cfg.llm, speech: cfg.speech, ...keys }, 'PUT'),
  )
}
export function assets(slug: string, name: string) {
  return '/api/characters/' + slug + '/asset/' + name.split('/').map(encodeURIComponent).join('/')
}
export async function* chat(slug: string, body: unknown, signal: AbortSignal) {
  const res = await request('characters/' + slug + '/chat', json(body, 'POST', signal))
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) if (line) yield JSON.parse(line) as ChatEvent
    }
  } finally {
    reader.releaseLock()
  }
}
export function saveBlob(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
