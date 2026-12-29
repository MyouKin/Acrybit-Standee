import { openDB, type DBSchema } from 'idb'
import type { Character, Profile } from '../network/types'
import behavior from '../../../characters/acry/behavior.json'
import { Picture } from '../avatar/picture'
import type { Avatar } from '../avatar/avatar'
import type { Stage } from '../app/stage'

export const mascot: Character = {
  id: 'acry',
  name: 'Acry',
  model: '',
  kind: 'procedural',
  alt: '',
  credit: 'Acrybit',
  greeting: '',
}
const profile: Profile = {
  name: 'Acry',
  behavior: behavior as Profile['behavior'],
  persona: '',
  memory: '',
  parameter_map: {},
  voice: { voice: '', speed: 1 },
}
export async function openLocal(stage: Stage, file?: File): Promise<Character> {
  if (!file) {
    await stage.load(mascot, profile)
    return mascot
  }
  if (/\.zip$/i.test(file.name)) {
    const { openZip } = await import('./openZip')
    return openZip(stage, file, profile)
  }
  const isVrm = /\.vrm$/i.test(file.name)
  if (!file.size || file.size > (isVrm ? 192 : 32) * 1024 ** 2)
    throw Error('VRM 需小于 192 MiB，立绘需小于 32 MiB')
  if (!isVrm && !/\.(jpe?g|png|webp)$/i.test(file.name))
    throw Error('请选择 VRM、Live2D ZIP 或 PNG、JPG、WebP 立绘')
  const ch: Character = {
    ...mascot,
    id: 'web-file',
    name: file.name.replace(/\.[^.]+$/, '').slice(0, 48) || '本地角色',
    kind: isVrm ? 'vrm' : 'portrait',
    credit: '',
  }
  let avatar: Avatar | undefined
  try {
    if (isVrm) {
      const { VrmAvatar } = await import('../avatar/vrm')
      const model = new VrmAvatar()
      avatar = model
      await model.loadBytes(await file.arrayBuffer())
    } else {
      const model = new Picture()
      avatar = model
      await model.load(ch, profile, file)
    }
  } catch (error) {
    avatar?.dispose()
    throw error
  }
  await stage.load(ch, profile, avatar)
  return ch
}
interface PinDB extends DBSchema {
  pin: { key: string; value: File }
}
export async function pinFile(file?: File | null) {
  const db = await openDB<PinDB>('acrybit-studio-character', 1, {
    upgrade: db => {
      db.createObjectStore('pin')
    },
  })
  try {
    if (file === null) await db.delete('pin', 'model')
    else if (file) await db.put('pin', file, 'model')
    else return await db.get('pin', 'model')
  } finally {
    db.close()
  }
}
