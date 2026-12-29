/// <reference lib="webworker" />
import { readModel } from './zipModel'
const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = ({ data }: { data: ArrayBuffer }) => {
  try {
    scope.postMessage(readModel(data))
  } catch (e) {
    scope.postMessage({ error: (e as Error).message || '角色 ZIP 无效' })
  }
}
