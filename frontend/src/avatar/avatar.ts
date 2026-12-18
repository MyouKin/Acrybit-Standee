import type { Capabilities, Character, Profile } from '../network/types'
import type { Frame } from '../motion/controller'
import { Picture } from './picture'
import { Live2D } from './cubism'

export interface Avatar {
  canvas: HTMLCanvasElement
  capabilities: Capabilities
  // Extra blank space when a wide asset is fitted to the portrait render target.
  readonly padding?: { top: number; bottom: number }
  readonly activeExpression?: string
  meshSnapshot?(id: string, values: Record<string, number>): unknown
  load(character: Character, profile: Profile): Promise<void>
  render(frame: Frame, dt: number, native: boolean): void
  action?(name: string, expression: boolean): void
  stop?(): void
  hit(x: number, y: number): string
  dispose(): void
}
export function renderer(kind: Character['kind']): Avatar {
  return kind === 'live2d' ? new Live2D() : new Picture()
}
