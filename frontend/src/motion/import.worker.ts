/// <reference lib="webworker" />
import { importMotion } from './importMotion'
import { encodeClip } from './performance'
const worker = self as unknown as DedicatedWorkerGlobalScope
worker.onmessage = async ({ data }) => {
  try {
    // Bound both raw upload and expanded motion size before returning data to the UI.
    const clip = await importMotion(data)
    worker.postMessage({ clip: encodeClip(clip) })
  } catch (e) {
    worker.postMessage({ error: e instanceof Error ? e.message : '读取失败' })
  }
}
