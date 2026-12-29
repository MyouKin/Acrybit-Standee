// Inspect compressed input before the browser or WebGL allocates decoded pixels.
import { View } from 'image-size/types/view'
import { PNG } from 'image-size/types/png'
import { JPG } from 'image-size/types/jpg'
import { WEBP } from 'image-size/types/webp'

const formats = { 'image/png': PNG, 'image/jpeg': JPG, 'image/webp': WEBP }
export function imagePixels(data: Uint8Array, mime?: string) {
  const view = View.from(data)
  try {
    for (const [format, parser] of Object.entries(formats)) {
      if ((mime && mime !== format) || !parser.validate(view)) continue
      const { width, height } = parser.calculate(view)
      if (width > 0 && height > 0 && width <= 8192 && height <= 8192) return width * height
    }
  } catch {
    // Truncated image or unsupported metadata.
  }
  throw Error('请选择边长不超过 8192 像素的有效 PNG、JPG 或 WebP')
}
