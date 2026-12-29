/// <reference lib="webworker" />
import { exportVrma } from './exportVrma'
const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = async ({ data }) => {
  try {
    const bytes = await exportVrma(JSON.parse(data))
    scope.postMessage(bytes, [bytes])
  } catch (e) {
    scope.postMessage({ error: (e as Error).message })
  }
}
