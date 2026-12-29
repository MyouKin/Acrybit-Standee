import { clamp, type AvatarPose } from './pose'
import type { Channels } from './performance'

const normalized = (key: string) => key.replace(/[_ -]/g, '').toLowerCase()
const blinkShapes = ['eyeblinkleft', 'eyeblinkright']
const alternatives = new Map([
  ['happy', ['mouthsmileleft', 'mouthsmileright']],
  ['sad', ['mouthfrownleft', 'mouthfrownright']],
  ['surprised', ['browinnerup']],
  ['aa', ['jawopen']],
  ['blink', blinkShapes],
  ['blinkleft', blinkShapes],
  ['blinkright', blinkShapes],
])
/** Prefer the model's own ARKit / Perfect Sync controls. Avoid applying the same movement twice. */
export class FacialRig {
  private names = new Map<string, string>()
  constructor(names: string[]) {
    for (const name of names) this.names.set(normalized(name), name)
  }
  map(p: AvatarPose, tracked?: Channels, authored?: Channels) {
    const weights: Channels = Object.create(null)
    const observed = new Set<string>()
    for (const [key, value] of Object.entries(tracked ?? {})) {
      if (!/^(brow|nose|eye|jaw|mouth|cheek|tongue)/i.test(key) || !Number.isFinite(value)) continue
      const shape = normalized(key)
      observed.add(shape)
      const name = this.names.get(shape)
      if (name) weights[name] = clamp(value, 0, 1)
    }
    const set = (key: string, value: number) => {
      const id = this.names.get(key)
      if (!id) return false
      weights[id] = clamp(value, 0, 1)
      return true
    }
    const direct = (key: string) => Object.hasOwn(weights, this.names.get(key) ?? '')
    if (!direct('mouthsmileleft') && !direct('mouthsmileright'))
      set('happy', Math.max(p.mouth.form, p.eyes.smile) * 0.8)
    if (!direct('mouthfrownleft') && !direct('mouthfrownright')) set('sad', -p.mouth.form * 0.58)
    if (!direct('browinnerup')) set('surprised', (p.brows.left + p.brows.right) * 0.23)
    if (!direct('jawopen')) set('aa', p.mouth.open)
    if (!direct('eyeblinkleft') && !direct('eyeblinkright')) {
      const l = 1 - p.eyes.left_open,
        r = 1 - p.eyes.right_open
      if (this.names.has('blinkleft') && this.names.has('blinkright')) {
        set('blinkleft', l)
        set('blinkright', r)
      } else if (this.names.has('eyeblinkleft') && this.names.has('eyeblinkright')) {
        set('eyeblinkleft', l)
        set('eyeblinkright', r)
      } else set('blink', (l + r) * 0.5)
    }
    // Recorded takes include raw tracker shapes AND the source avatar's resolved
    // presets. Do not double a smile or erase a wink with its averaged blink.
    for (const [key, v] of Object.entries(authored ?? {})) {
      const id = normalized(key)
      const shapes = alternatives.get(id)
      if (shapes?.some(shape => observed.has(shape))) {
        if (!v || shapes.some(direct)) continue
        if (id === 'blink' && this.names.has('blinkleft') && this.names.has('blinkright')) continue
      }
      set(id, v)
    }
    if ((weights[this.names.get('blink') ?? ''] ?? 0) > 0) {
      set('blinkleft', 0)
      set('blinkright', 0)
      set('eyeblinkleft', 0)
      set('eyeblinkright', 0)
    }
    return weights
  }
}
