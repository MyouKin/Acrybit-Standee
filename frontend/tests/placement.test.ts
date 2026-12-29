import assert from 'node:assert/strict'
import test from 'node:test'
import { calibration } from '../src/calibration/geometry'
import { availableCrops, boardSettings, cropFor, editCrop, syncFile } from '../src/calibration/placement'
import { importSync, restoreVisuals } from '../src/compositor/scene'
import { panFigure } from '../src/compositor/framing'
import type { Character } from '../src/network/types'

test('P4 placements are per character and view, including disabled full-body slots', () => {
  const board = boardSettings()
  editCrop(board, 'acry', 'full', { x: 22, y: -41 })
  editCrop(board, 'acry', 'upper', { x: -320, y: 480 })
  editCrop(board, 'acry', 'full', { zoom: 193 })
  editCrop(board, 'bust', 'upper', { zoom: 50 })
  editCrop(board, 'bust', 'full', { zoom: 100 })
  editCrop(board, 'offline', 'upper', { y: -12 })
  assert.equal(cropFor(board, 'acry', 'full')?.x, 22)
  assert.equal(cropFor(board, 'acry', 'full')?.zoom, 193)
  assert.equal(cropFor(board, 'acry', 'upper')?.zoom, 100)
  const bust = { id: 'bust', upper_only: true } as Character
  assert.deepEqual(availableCrops(board, ['acry', 'bust'], [bust]), board.crops.slice(0, 3))
  assert.deepEqual(restoreVisuals({ board }).board, board)
})

test('P4 zoom precedes signed offsets and keeps out-of-frame content unclamped', () => {
  const base = { bounds: { x: 20, y: 10, w: 280, h: 460 }, x: 160, baseY: 470, radius: 44 }
  const moved = panFigure(base, { x: -320, y: 480, zoom: 200 })
  assert.deepEqual(moved.bounds, { x: -440, y: 260, w: 560, h: 920 })
  assert.equal(moved.x, -160)
  assert.equal(moved.radius, 88)
  assert.equal(panFigure(base), base)
})

test('P4 profile round trips camera geometry and manual exposure without desktop preferences', () => {
  const board = boardSettings()
  board.auto = false
  board.exposure = 94
  editCrop(board, 'mao-demo', 'upper', { x: -320, y: 480, zoom: 200 })
  const cal = { ...calibration(), zoom: 1.15, panX: -0.3, mirror: true, rotation: -4.5 }
  const file = syncFile(board, cal)
  assert.ok(!('frontFov' in file.camera))
  assert.deepEqual(importSync(JSON.parse(JSON.stringify(file))), { board, camera: file.camera })
  assert.throws(() => importSync({ ...file, width: 480 }))
  assert.throws(() => importSync({ ...file, camera: { ...file.camera, panX: 0.6 } }))
  assert.throws(() => importSync({ ...file, board: { ...board, exposure: 105 } }))
  const [first] = board.crops
  for (const crops of [
    [first, first],
    [{ ...first, zoom: 201 }],
    [{ ...first, x: 1.5 }],
    [{ ...first, y: -481 }],
  ]) {
    const malformed = { ...board, crops }
    assert.throws(() => importSync({ ...file, board: malformed }))
    assert.deepEqual(restoreVisuals({ board: malformed }).board, boardSettings())
  }
})
