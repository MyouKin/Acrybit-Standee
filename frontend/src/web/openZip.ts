import { Live2D } from '../avatar/cubism'
import { modelResource, type PackedModel } from '../avatar/zipModel'
import type { Character, Profile } from '../network/types'
import type { Stage } from '../app/stage'
import { hosted } from './models'

async function extract(file: File) {
  if (!file.size || file.size > 96 * 1024 ** 2) throw Error('请选择 96 MiB 内的 Live2D ZIP')
  const data = await file.arrayBuffer()
  const worker = new Worker(new URL('../avatar/zip.worker.ts', import.meta.url), { type: 'module' })
  let timeout = 0
  try {
    return await new Promise<PackedModel>((ok, fail) => {
      timeout = window.setTimeout(() => fail(Error('角色 ZIP 读取超时')), 18000)
      worker.onerror = () => fail(Error('无法读取 Live2D ZIP'))
      worker.onmessage = ({ data }) => (data.error ? fail(Error(data.error)) : ok(data))
      worker.postMessage(data, [data])
    })
  } finally {
    clearTimeout(timeout)
    worker.terminate()
  }
}

export async function openZip(stage: Stage, file: File, profile: Profile) {
  const { files, start, portrait } = await extract(file)
  const refs = modelResource(files)
  const model = new Live2D()
  const character: Character = {
    id: portrait ? 'myoukin' : 'web-live2d',
    kind: 'live2d',
    model: start,
    name: portrait ? '明瑾' : start.slice(0, -'.model3.json'.length) || 'Live2D',
    upper_only: portrait,
    alt: '',
    credit: '',
    greeting: '',
  }
  try {
    await model.load(character, profile, { resource: refs.resource, personal: !hosted })
  } catch (error) {
    model.dispose()
    throw error
  } finally {
    refs.release()
  }
  await stage.load(character, profile, model)
  return character
}
