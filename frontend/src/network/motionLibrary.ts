import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { checkClip, duration, encodeClip, type PerformanceClip } from '../motion/performance'
import { api } from './api'

export type TakeInfo = { id: string; name: string; duration: number }
interface MotionDB extends DBSchema {
  takes: { key: string; value: string }
  catalog: { key: string; value: TakeInfo }
}
// A batch or immediate replay should only open the mobile database once.
// Release the handle on version changes and recover from a terminated WebView.
let connection: Promise<IDBPDatabase<MotionDB>> | undefined
function database() {
  if (connection) return connection
  const opening = openDB<MotionDB>('acrybit-performances', 1, {
    upgrade(db) {
      db.createObjectStore('takes')
      db.createObjectStore('catalog')
    },
    blocking() {
      if (connection === opening) connection = undefined
      void opening.then(db => db.close())
    },
    terminated() {
      if (connection === opening) connection = undefined
    },
  })
  connection = opening
  void opening.catch(() => {
    if (connection === opening) connection = undefined
  })
  return opening
}

export class MotionLibrary {
  constructor(private standalone: boolean) {}
  async list(): Promise<TakeInfo[]> {
    if (!this.standalone) return api('performances')
    const db = await database()
    return (await db.getAll('catalog')).reverse()
  }
  async read(id: string) {
    if (!this.standalone) return checkClip(await api('performances/' + encodeURIComponent(id)))
    const db = await database()
    const raw = await db.get('takes', id)
    if (!raw) throw Error('没有找到本地动作')
    return checkClip(JSON.parse(raw))
  }
  async save(clip: PerformanceClip): Promise<TakeInfo> {
    const body = encodeClip(clip)
    if (!this.standalone)
      return api('performances', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
    const db = await database()
    const id = Date.now() + '-' + crypto.randomUUID()
    const info = { id, name: clip.name, duration: duration(clip) }
    const tx = db.transaction(['catalog', 'takes'], 'readwrite')
    await Promise.all([
      tx.objectStore('catalog').add(info, id),
      tx.objectStore('takes').add(body, id),
      tx.done,
    ])
    return info
  }
  async remove(id: string) {
    if (!this.standalone) {
      await api('performances/' + encodeURIComponent(id), { method: 'DELETE' })
      return
    }
    const db = await database()
    const tx = db.transaction(['catalog', 'takes'], 'readwrite')
    await Promise.all([tx.objectStore('catalog').delete(id), tx.objectStore('takes').delete(id), tx.done])
  }
}

async function transform<Input, Output>(
  worker: Worker,
  input: Input,
  signal: AbortSignal,
  decode: (data: unknown) => Output,
) {
  let timer = 0
  let abort: () => void = () => {}
  try {
    signal.throwIfAborted()
    return await new Promise<Output>((resolve, reject) => {
      timer = window.setTimeout(() => reject(Error('动作文件处理超时')), 30000)
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }) => {
        if (data?.error) return reject(Error(data.error))
        try {
          resolve(decode(data))
        } catch (e) {
          reject(e)
        }
      }
      worker.onerror = () => reject(Error('动作文件处理失败'))
      worker.postMessage(input)
    })
  } finally {
    signal.removeEventListener('abort', abort)
    clearTimeout(timer)
    worker.terminate()
  }
}
export function readMotionFile(file: File, signal: AbortSignal): Promise<PerformanceClip> {
  const worker = new Worker(new URL('../motion/import.worker.ts', import.meta.url), { type: 'module' })
  return transform(worker, file, signal, data => {
    if (!data || typeof data !== 'object' || !('clip' in data) || typeof data.clip !== 'string')
      throw Error('动作格式错误')
    return checkClip(JSON.parse(data.clip))
  })
}
export function writeVrma(clip: PerformanceClip, signal: AbortSignal): Promise<ArrayBuffer> {
  const raw = encodeClip(clip)
  const worker = new Worker(new URL('../motion/export.worker.ts', import.meta.url), { type: 'module' })
  return transform(worker, raw, signal, data => {
    if (!(data instanceof ArrayBuffer)) throw Error('VRMA 格式错误')
    return data
  })
}
