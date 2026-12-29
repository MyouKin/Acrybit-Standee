import { imagePixels } from './imageBudget'

// Reject external resources, oversized textures and invalid views before parsing or allocating GPU memory.
export function glbDocument(buffer: ArrayBuffer, motion = false) {
  const invalid = (): never => {
    throw new Error(motion ? '请选择自包含的人形 VRMA 动作' : '请选择自包含的 VRM 0.x 或 1.0 模型')
  }
  if (buffer.byteLength < 36 || buffer.byteLength > (motion ? 32 : 192) * 1024 ** 2) invalid()
  const view = new DataView(buffer)
  const size = view.getUint32(12, true)
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== buffer.byteLength ||
    view.getUint32(16, true) !== 0x4e4f534a ||
    size > 8 * 1024 ** 2 ||
    size + 28 > buffer.byteLength ||
    view.getUint32(24 + size, true) !== 0x004e4942 ||
    view.getUint32(20 + size, true) + 28 + size !== buffer.byteLength
  )
    invalid()
  const length = buffer.byteLength - 28 - size
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, size)))
  const ext = doc?.extensions
  const bytes = doc?.buffers?.[0]?.byteLength
  if (
    !ext ||
    !(motion ? ext.VRMC_vrm_animation : ext.VRM || ext.VRMC_vrm) ||
    doc.asset?.version !== '2.0' ||
    !Array.isArray(doc.buffers) ||
    doc.buffers.length !== 1 ||
    !Number.isInteger(bytes) ||
    bytes > length ||
    bytes < length - 3 ||
    'uri' in doc.buffers[0] ||
    !Array.isArray(doc.nodes) ||
    doc.nodes.length > 8192 ||
    !Array.isArray(doc.accessors) ||
    doc.accessors.length > 32768 ||
    !Array.isArray(doc.bufferViews) ||
    (doc.images?.length || 0) > (motion ? 0 : 256) ||
    (motion ? doc.meshes?.length : !doc.meshes?.length || doc.meshes.length > 1024)
  )
    invalid()
  for (const v of doc.bufferViews) {
    const start = v.byteOffset ?? 0
    if (
      v.buffer !== 0 ||
      !Number.isInteger(start) ||
      start < 0 ||
      !Number.isInteger(v.byteLength) ||
      v.byteLength <= 0 ||
      start + v.byteLength > bytes
    )
      invalid()
  }
  let pixels = 0
  for (const img of doc.images ?? []) {
    if (
      'uri' in img ||
      !Number.isInteger(img.bufferView) ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(img.mimeType)
    )
      invalid()
    const part = doc.bufferViews[img.bufferView]
    if (!part) invalid()
    const data = new Uint8Array(buffer, 28 + size + (part.byteOffset ?? 0), part.byteLength)
    pixels += imagePixels(data, img.mimeType)
    if (pixels > 96 * 1024 ** 2) throw Error('VRM 纹理超出预算，请压缩后再导入')
  }
  let count = 0
  for (const acc of doc.accessors) {
    if (!Number.isInteger(acc.count) || acc.count <= 0 || acc.count > 4_000_000) invalid()
    count += acc.count
    if (count > 32_000_000) invalid()
  }
  return doc
}
