// Only this exact personal build can run. The character reader does not accept scripts.
import spec from '../../../configs/cubism.json'
import { openDB, type DBSchema } from 'idb'

interface Components extends DBSchema {
  runtime: { key: string; value: ArrayBuffer }
}

async function database() {
  return openDB<Components>('acrybit-private-cubism', 1, { upgrade: db => db.createObjectStore('runtime') })
}

async function verified(bytes: ArrayBuffer) {
  if (!crypto.subtle) throw Error('请在安全的本机地址或 HTTPS 页面导入组件')
  if (!bytes.byteLength || bytes.byteLength > 2 * 1024 ** 2) throw Error('无效的 Live2D 组件')
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const value = Array.from(new Uint8Array(hash), v => v.toString(16).padStart(2, '0')).join('')
  if (value !== spec.personal) throw Error('组件校验失败，请使用本版本从官方 Web 5 R5 构建的 Studio.acrysdk')
  return JSON.parse(new TextDecoder().decode(bytes)).scripts as [string, string]
}

export async function installSdk(file: File | null) {
  let bytes: ArrayBuffer | undefined
  if (file) {
    if (file.size > 2 * 1024 ** 2) throw Error('请选择 Studio.acrysdk，角色 ZIP 请从表演页导入')
    bytes = await file.arrayBuffer()
    await verified(bytes)
  }
  const db = await database()
  try {
    if (bytes) await db.put('runtime', bytes, spec.personal)
    else await db.clear('runtime')
  } finally {
    db.close()
  }
}

export async function sdkInstalled() {
  const db = await database()
  try {
    return !!(await db.count('runtime', spec.personal))
  } finally {
    db.close()
  }
}

export async function personalScripts() {
  const db = await database()
  try {
    const bytes = await db.get('runtime', spec.personal)
    if (!bytes) throw Error('请先在「角色」页导入本机的 Live2D 组件')
    return verified(bytes)
  } finally {
    db.close()
  }
}
