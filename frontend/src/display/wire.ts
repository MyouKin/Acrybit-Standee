import type { Display } from '../network/types'
import * as wire from '../../../tools/device_simulator/wire.js'

export const HEADER = wire.HEADER
export const pack: (bytes: Uint8Array, display: Display, seq: number, timestamp: number) => ArrayBuffer =
  wire.pack
export const rgb565: (pixels: Uint8ClampedArray) => Uint8Array = wire.rgb565
