import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proxyFace } from '../src/avatar/face'

function rig(portraitTilt = false) {
  const ids = ['Mouth', 'Mouth_lip_0', 'Mouth_lip_1', 'IridesL', 'IridesR', 'Eyewear']
  const meshes = ids.map(() => new Float32Array([-1, 0, 0, 0, 1, 0, 0, -0.25]))
  const model = {
    getDrawableCount: () => ids.length,
    getDrawableId: (i: number) => ({ getString: () => 'ArtMesh' + ids[i] }),
    getDrawableVertices: (i: number) => meshes[i],
  }
  const params = ['mouth.form', 'mouth.open', 'gaze.x', 'gaze.y'].map((semantic, i) => ({
    id: semantic,
    semantic,
    min: i === 1 ? 0 : -1,
    max: 1,
    default: 0,
    current: 0,
    writable: true,
  }))
  const face = proxyFace(model, params, portraitTilt)!
  const capture = () => meshes.map(vertices => vertices.slice())
  return { face, model, params, meshes, capture }
}

test('portrait fit preserves the short, tilted lip seam from rest to smiling speech', () => {
  const { face, params, capture } = rig(true)
  const baseline = capture()
  const [mouth, upper, lower] = face(capture)
  assert.ok(mouth[5] > mouth[1])
  assert.ok(mouth[4] - mouth[0] < 2)
  assert.deepEqual(mouth, upper)
  assert.deepEqual(upper, lower)
  params[0].current = 1
  params[1].current = 0.7
  const [speech, top, bottom] = face(capture)
  assert.ok(speech[5] > speech[1])
  assert.ok(speech[4] - speech[0] < 2.3)
  assert.deepEqual(speech, top)
  assert.deepEqual(top, bottom)
  assert.deepEqual(capture(), baseline)
})

test('speech and gaze stay independent and SDK arrays are restored even when drawing throws', () => {
  const { face, params, capture } = rig()
  const original = capture()
  params[1].current = 0.75
  params[2].current = -0.8
  const [mouth, , , left, right, glasses] = face(capture)
  assert.ok(mouth[7] < original[0][7] && mouth[1] === 0)
  assert.ok(left[0] < original[3][0] && right[0] < original[4][0])
  assert.deepEqual(glasses, original[5])
  assert.throws(
    () =>
      face(() => {
        throw new Error('draw failed')
      }),
    /draw failed/,
  )
  assert.deepEqual(capture(), original)
})
