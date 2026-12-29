import type { VisionModels } from '../app/director'
import weights from '../../../configs/vision.json'

export const hosted =
  document.querySelector('meta[name="acrybit-host"]')?.getAttribute('content') === 'desktop'
export const bundled =
  document.querySelector('meta[name="acrybit-vision"]')?.getAttribute('content') === 'bundled'
async function readModel({ file, url, sha256 }: typeof weights.face, signal?: AbortSignal) {
  const cache = bundled
    ? undefined
    : await globalThis.caches?.open('acrybit-public-vision-v1').catch(() => undefined)
  const key = new URL('./vision/' + sha256, location.href)
  let response = await cache?.match(key)
  const hit = !!response
  if (!response) {
    if (bundled) response = await fetch('./vision/' + file, { signal })
    else if (hosted) response = await fetch('/api/sdk/' + file, { signal })
    else response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  }
  if (!response.ok)
    throw Error(
      hosted ? '请先在完整版工作室安装追踪组件并完成登录' : '识别组件读取失败，请检查网络或使用离线包',
    )
  const data = await response.arrayBuffer()
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), v =>
    v.toString(16).padStart(2, '0'),
  ).join('')
  if (hash !== sha256) {
    await cache?.delete(key)
    throw Error('识别组件校验失败，请重新加载')
  }
  if (!hit) await cache?.put(key, new Response(data)).catch(() => {})
  return data
}
export async function faceModel(signal?: AbortSignal) {
  if (!window.isSecureContext || !navigator.mediaDevices) throw Error('请在 HTTPS 或本机地址打开以使用摄像头')
  return readModel(weights.face, signal)
}
export async function visionModels(fingers = false, signal?: AbortSignal): Promise<VisionModels> {
  const [face, body, hands] = await Promise.all([
    faceModel(signal),
    readModel(weights.body, signal),
    fingers ? readModel(weights.hands, signal) : undefined,
  ])
  return { face, body, hands }
}
