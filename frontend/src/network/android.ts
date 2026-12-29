import { Capacitor, registerPlugin } from '@capacitor/core'

export const android = Capacitor.getPlatform() === 'android'
interface Exports {
  begin(options: { name: string; share: boolean }): Promise<void>
  append(options: { data: string }): Promise<void>
  finish(): Promise<void>
  cancel(): Promise<void>
}
const files = registerPlugin<Exports>('PerformanceFiles')
// Avoid FileReader I/O and per-frame Blob copies on the USB path.
function base64(bytes: Uint8Array) {
  const view = bytes as Uint8Array & { toBase64?: () => string }
  if (view.toBase64) return view.toBase64()
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(binary)
}
export async function exportAndroid(data: Blob | ArrayBuffer | string, name: string, share = false) {
  const bytes =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data)
  await files.begin({ name, share })
  try {
    for (let offset = 0; offset < bytes.length; offset += 262144)
      await files.append({ data: base64(bytes.subarray(offset, offset + 262144)) })
    await files.finish()
  } catch (error) {
    await files.cancel().catch(() => {})
    throw error
  }
}

const panel = registerPlugin<{
  connect(): Promise<{ tiles: boolean }>
  present(options: { data: string }): Promise<void>
  disconnect(): Promise<void>
}>('P4Display')

export class AndroidP4 {
  async open() {
    return (await panel.connect()).tiles
  }
  async send(packet: Uint8Array<ArrayBuffer>) {
    await panel.present({ data: base64(packet) })
  }
  close() {
    return panel.disconnect()
  }
}
