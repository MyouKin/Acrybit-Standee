import type { Character, Framing } from '../network/types'
import type { Calibration } from './geometry'

export type Offset = { x: number; y: number; zoom: number }
export type Crop = Offset & { character: string; view: Framing }
export type BoardSettings = { auto: boolean; exposure: number; crops: Crop[] }
export const boardSettings = (): BoardSettings => ({ auto: true, exposure: 80, crops: [] })
export const centered = (): Offset => ({ x: 0, y: 0, zoom: 100 })

export function cropFor(board: BoardSettings, character: string, view: Framing) {
  return board.crops.find(c => c.character === character && c.view === view)
}

export function editCrop(board: BoardSettings, character: string, view: Framing, patch: Partial<Offset>) {
  let crop = cropFor(board, character, view)
  if (!crop) {
    if (board.crops.length >= 64) throw Error('最多可保存 64 组画幅')
    crop = { character, view, ...centered(), ...patch }
    board.crops.push(crop)
  } else Object.assign(crop, patch)
}

export function parseBoard(input: unknown): BoardSettings {
  const value = input as BoardSettings
  const within = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max
  if (
    typeof value?.auto !== 'boolean' ||
    !within(value.exposure, 52, 104) ||
    !Array.isArray(value.crops) ||
    value.crops.length > 64
  )
    throw Error('校准文件的相机参数或画幅数量无效')
  const board = boardSettings()
  board.auto = value.auto
  board.exposure = value.exposure
  for (const c of value.crops) {
    if (
      typeof c?.character !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(c.character) ||
      !['full', 'upper'].includes(c.view) ||
      !within(c.x, -320, 320) ||
      !within(c.y, -480, 480) ||
      !within(c.zoom, 50, 200) ||
      cropFor(board, c.character, c.view)
    )
      throw Error('角色、视角或画幅参数无效，无法导入')
    editCrop(board, c.character, c.view, { x: c.x, y: c.y, zoom: c.zoom })
  }
  return board
}

export function availableCrops(board: BoardSettings, slots: string[], characters: Character[]) {
  return board.crops.filter(
    c =>
      slots.includes(c.character) &&
      (c.view === 'upper' || !characters.find(ch => ch.id === c.character)?.upper_only),
  )
}

// Omit desktop camera identities, front tracking preferences and unrelated scene settings.
export function rearCamera(c: Calibration) {
  const {
    level,
    screenW,
    screenH,
    depth,
    distance,
    viewerX,
    viewerY,
    offsetX,
    offsetY,
    offsetZ,
    zoom,
    panX,
    panY,
    rotation,
    mirror,
    flip,
    fov,
    cropX,
    cropY,
    corners,
    intrinsics,
  } = c
  return {
    level,
    screenW,
    screenH,
    depth,
    distance,
    viewerX,
    viewerY,
    offsetX,
    offsetY,
    offsetZ,
    zoom,
    panX,
    panY,
    rotation,
    mirror,
    flip,
    fov,
    cropX,
    cropY,
    corners,
    intrinsics,
  }
}

export function syncFile(board: BoardSettings, camera: Calibration) {
  return {
    format: 'acrybit-p4',
    version: 1,
    width: 320,
    height: 480,
    board: parseBoard(board),
    camera: rearCamera(camera),
  }
}
