// Optional offline test. Run from frontend with node --import tsx tests/native-mix.mjs.
// Only the installed Web Framework is used. No Core, WebGL, model files or network.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { Live2D } from '../src/avatar/cubism.ts'

const sdk = new URL('../../.local/sdk/Framework/src/motion/', import.meta.url)
const installed = existsSync(new URL('cubismexpressionmotionmanager.ts', sdk))
const noop = () => {}
const close = (v, expected, tolerance = 0.001) =>
  assert.ok(Math.abs(v - expected) < tolerance, `expected ${expected} ± ${tolerance}, got ${v}`)

const defaults = { ParamCheek: 0, ParamEyeBallX: 0, ParamEyeLOpen: 1, ParamMouthOpenY: 0 }
const ids = Object.keys(defaults)
const expressions = {
  blush: ['ParamCheek', 0.8, 'Additive'],
  glance: ['ParamEyeBallX', 0.8, 'Additive'],
  wink: ['ParamEyeLOpen', 0, 'Overwrite'],
  open: ['ParamMouthOpenY', 1, 'Overwrite'],
}

// Provide the same parameter storage for index-based adapter writes and SDK ID-based writes.
class Model {
  values = { ...defaults }
  getParameterCount = () => ids.length
  getParameterId = i => ({ getString: () => ids[i] })
  getParameterMinimumValue = i => (ids[i] === 'ParamEyeBallX' ? -1 : 0)
  getParameterMaximumValue = () => 1
  getParameterDefaultValue = i => defaults[ids[i]]
  getParameterValueByIndex = i => this.values[ids[i]]
  getParameterValueById = id => this.values[id]
  setParameterValueById(id, value, weight = 1) {
    this.values[id] += (value - this.values[id]) * weight
  }
  setParameterValueByIndex(i, value, weight) {
    this.setParameterValueById(ids[i], value, weight)
  }
  saveParameters = noop
  loadParameters = () => Object.assign(this.values, defaults)
  update = noop
  getPartCount = () => 0
  getDrawableCount = () => 1
  getDrawableOpacity = () => 1
  getDrawableDynamicFlagIsVisible = () => true
  getDrawableVertices = () => [-1, -1, 1, 1]
}

async function installFixture(t) {
  const [
    { CubismExpressionMotionManager },
    { CubismExpressionMotion, ExpressionBlendType },
    { CubismMotionManager },
    { ACubismMotion },
  ] = await Promise.all(
    ['cubismexpressionmotionmanager', 'cubismexpressionmotion', 'cubismmotionmanager', 'acubismmotion'].map(
      name => import(new URL(name + '.ts', sdk)),
    ),
  )
  // Exercise the normal load() path so the adapter allocates its own blend buffers.
  const renderer = {
    startUp: noop,
    setIsPremultipliedAlpha: noop,
    loadShaders: noop,
    setMvpMatrix: noop,
    setRenderState: noop,
    drawModel: noop,
  }
  const gl = {
    bindFramebuffer: noop,
    viewport: noop,
    clearColor: noop,
    clear: noop,
    getExtension: () => null,
  }
  const framework = {
    CubismFramework: { startUp: noop, initialize: noop },
    CubismModelSettingJson: class {
      release = noop
    },
    CubismMatrix44: class {
      scale = noop
      translate = noop
    },
    CubismUserModel: class {
      _expressionManager = new CubismExpressionMotionManager()
      _motionManager = new CubismMotionManager()
      model = new Model()
      loadModel = noop
      getModel = () => this.model
      // One constant eyelid key isolates the SDK envelope from the curve itself.
      loadMotion(_bytes, _length, name) {
        const clip = new ACubismMotion()
        clip.getDuration = () => 0.4
        clip.setEffectIds = noop
        const fade = name.startsWith('Authored') ? 0.3 : 1
        clip.setFadeInTime(fade)
        clip.setFadeOutTime(fade)
        clip.doUpdateParameters = (m, _time, weight) => m.setParameterValueById('ParamEyeLOpen', 0, weight)
        return clip
      }
      loadExpression(_bytes, _length, name) {
        const [parameterId, value, blend] = expressions[name]
        const clip = new CubismExpressionMotion()
        clip.setFadeInTime(0.35)
        clip.setFadeOutTime(0.35)
        clip.getExpressionParameters().push({ parameterId, value, blendType: ExpressionBlendType[blend] })
        return clip
      }
      createRenderer = noop
      getRenderer = () => renderer
      setRenderTargetSize = noop
      setInitialized = noop
      release = noop
    },
  }
  const manifest = {
    FileReferences: {
      Moc: 'stub',
      Textures: [],
      Motions: {
        Blink: [{ File: 'blink.motion3.json' }],
        Authored: [{ File: 'authored.motion3.json', FadeInTime: 0.3 }],
      },
      Expressions: Object.keys(expressions).map(Name => ({ Name, File: Name })),
    },
  }
  const globals = {
    location: { origin: 'http://fixture.invalid' },
    window: { AcrybitCubism: framework },
    document: { createElement: () => ({ getContext: () => gl }), head: { appendChild: tag => tag.onload() } },
    fetch: async path => {
      if (path.endsWith('model3.json')) return Response.json(manifest)
      if (path.endsWith('authored.motion3.json')) return Response.json({ Meta: { FadeOutTime: 0.3 } })
      return Response.json({})
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else delete globalThis[key]
    })
    Object.defineProperty(globalThis, key, { value, configurable: true })
  }
}

async function fixture(t) {
  const avatar = new Live2D()
  await avatar.load({ id: 'test', model: 'face.model3.json' }, { parameter_map: {} })
  t.after(() => avatar.dispose())
  const frame = { values: new Map(), weights: new Map(), physics: false }
  const step = (count = 1, options = {}) => {
    for (let i = 0; i < count; i++) avatar.render({ ...frame, ...options }, 1 / 60, true)
    return Object.fromEntries(avatar.capabilities.parameters.map(p => [p.id, p.current]))
  }
  return {
    play: group => avatar.action(group + ' · 1', false),
    apply: name => avatar.action(name, true),
    stop: () => avatar.stop(),
    step,
  }
}

await test(
  'Cubism motion and expression mixing',
  { skip: !installed && '未安装本机 Cubism Web SDK' },
  async t => {
    await installFixture(t)
    await t.test('a short blink can close fully without muting unkeyed controls', async t => {
      const { play, step } = await fixture(t)
      play('Blink')
      const mid = step(13, { values: new Map([['ParamCheek', 0.6]]), weights: new Map([['ParamCheek', 1]]) })
      close(mid.ParamEyeLOpen, 0)
      close(mid.ParamCheek, 0.6)
      close(step(16).ParamEyeLOpen, 1)
    })
    await t.test('explicit model3 fade-in and motion3 fade-out survive a short clip', async t => {
      const { play, step } = await fixture(t)
      play('Authored')
      close(step(7).ParamEyeLOpen, 0.75)
      close(step(12).ParamEyeLOpen, 0.75)
    })
    await t.test('switching during fade-out cannot flash the old expression', async t => {
      const { apply, step } = await fixture(t)
      apply('blush')
      close(step(60).ParamCheek, 0.8)
      const before = step(132).ParamCheek
      assert.ok(before < 0.12)
      apply('glance')
      close(step().ParamCheek, before, 0.06)
      close(step(35).ParamEyeBallX, 0.8)
    })
    await t.test('an overwritten eyelid eases back when another expression starts', async t => {
      const { apply, step } = await fixture(t)
      apply('wink')
      close(step(40).ParamEyeLOpen, 0)
      apply('blush')
      close(step().ParamEyeLOpen, 0, 0.12)
      close(step(35).ParamEyeLOpen, 1)
    })
    await t.test('stop during a crossfade leaves no old parameters on the next expression', async t => {
      const { apply, stop, step } = await fixture(t)
      apply('blush')
      step(30)
      apply('glance')
      assert.ok(step(9).ParamEyeBallX > 0.01)
      stop()
      close(step(24).ParamEyeBallX, 0)
      apply('wink')
      for (let i = 0; i < 30; i++) {
        const p = step()
        close(p.ParamCheek, 0)
        close(p.ParamEyeBallX, 0)
      }
      close(step().ParamEyeLOpen, 0)
    })
    await t.test('stop preserves the already attenuated gaze before release', async t => {
      const { apply, stop, step } = await fixture(t)
      const input = { tracking: 0.5 }
      apply('glance')
      close(step(40, input).ParamEyeBallX, 0.4)
      stop()
      close(step(1, input).ParamEyeBallX, 0.4, 0.04)
      close(step(24, input).ParamEyeBallX, 0)
    })
    await t.test('speech owns the jaw and gives it back gradually', async t => {
      const { apply, step } = await fixture(t)
      apply('open')
      const audio = {
        speaking: true,
        values: new Map([['ParamMouthOpenY', 0.37]]),
        weights: new Map([['ParamMouthOpenY', 1]]),
      }
      close(step(40, audio).ParamMouthOpenY, 0.37)
      audio.values.set('ParamMouthOpenY', 0)
      close(step(1, audio).ParamMouthOpenY, 0)
      close(step().ParamMouthOpenY, 0, 0.25)
      close(step(35).ParamMouthOpenY, 1, 0.02)
    })
  },
)
