import { unzipSync } from 'fflate'
import { imagePixels } from './imageBudget'

const MiB = 1024 ** 2
function safe(name: string) {
  const trimmed = name.replace(/^(\.\/)+/, '')
  if (
    !trimmed ||
    trimmed.length > 512 ||
    /[\\:\x00-\x1f?#]/.test(trimmed) ||
    trimmed.split('/').some(part => !part || part === '.' || part === '..')
  )
    throw Error('Live2D 角色包路径无效')
  return trimmed
}
export type PackedModel = { files: Map<string, Blob>; start: string; portrait: boolean }
export function readModel(buffer: ArrayBuffer): PackedModel {
  if (!buffer.byteLength || buffer.byteLength > 96 * MiB) throw Error('请选择 96 MiB 内的 Live2D ZIP')
  let entries = 0,
    total = 0
  const names = new Set<string>()
  const input = unzipSync(new Uint8Array(buffer), {
    filter: entry => {
      if (++entries > 1024) throw Error('角色包文件过多')
      if (
        entry.name.endsWith('/') ||
        entry.name.startsWith('__MACOSX/') ||
        !/\.(?:json|moc3|png|jpe?g|webp)$/i.test(entry.name)
      )
        return false
      const name = safe(entry.name)
      total += entry.originalSize
      if (
        names.has(name) ||
        entry.originalSize > 48 * MiB ||
        total > 128 * MiB ||
        (entry.compression === 0 && entry.size !== entry.originalSize)
      )
        throw Error('角色包过大或存在重复文件')
      names.add(name)
      return true
    },
  })
  const models = Object.keys(input).filter(name => /\.model3\.json$/i.test(name))
  if (models.length !== 1) throw Error('ZIP 中须有且仅有一个 .model3.json')
  const root = models[0].slice(0, models[0].lastIndexOf('/') + 1)
  const start = models[0].slice(root.length)
  const files = new Map<string, Blob>()
  let budget = 48 * 1024 * 1024
  for (const [key, data] of Object.entries(input)) {
    if (!key.startsWith(root)) continue
    const name = safe(key.slice(root.length))
    if (files.has(name)) throw Error('角色包路径重复')
    const image = /\.(?:png|jpe?g|webp)$/i.test(name)
    if (image && (budget -= imagePixels(data)) < 0) throw Error('纹理超过设备限制，请使用较小的贴图')
    if (name.endsWith('.json') && data.length > 4 * MiB) throw Error('角色配置文件过大')
    const type = image
      ? 'image/' + name.split('.').at(-1)!.toLowerCase().replace(/^jpg$/, 'jpeg')
      : 'application/octet-stream'
    files.set(name, new Blob([data as Uint8Array<ArrayBuffer>], { type }))
  }
  const model = JSON.parse(new TextDecoder().decode(input[models[0]]))
  const r = model?.FileReferences
  if (
    model?.Version !== 3 ||
    typeof r?.Moc !== 'string' ||
    !r.Moc.toLowerCase().endsWith('.moc3') ||
    !files.has(safe(r.Moc)) ||
    !Array.isArray(r.Textures) ||
    !r.Textures.length ||
    r.Textures.length > 16 ||
    new Set(r.Textures).size !== r.Textures.length ||
    r.Textures.some(
      (file: unknown) => typeof file !== 'string' || !files.get(safe(file))?.type.startsWith('image/'),
    )
  )
    throw Error('模型引用的 MOC3 或贴图无效')
  if ((r.Expressions?.length ?? 0) > 256 || Object.values(r.Motions ?? {}).flat().length > 512)
    throw Error('模型内置动作过多')
  const portrait = start === 'myoukin.model3.json' && model.AcrybitFaceFit === 'portrait-tilt-v1'
  return { files, start, portrait }
}

export function modelResource(files: Map<string, Blob>) {
  const urls = new Map<string, string>()
  return {
    resource(file: string) {
      const key = safe(file)
      const blob = files.get(key)
      if (!blob) throw Error('模型文件缺失 · ' + key)
      if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob))
      return urls.get(key)!
    },
    release() {
      for (const value of urls.values()) URL.revokeObjectURL(value)
    },
  }
}
