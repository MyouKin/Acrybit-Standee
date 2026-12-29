// Offline pose proofing. Use exactly the desktop SDK adapter and its discovered ranges.
import { api } from '../network/api'
import type { Data, Details } from '../network/types'
import { neutral, toNative } from '../motion/pose'
import { renderer } from './avatar'
import type { Frame } from '../motion/controller'

type Plan = { id: string; label: string; map: Record<string, number>; expression?: string; physics?: boolean }
const next = () => new Promise<void>(ok => window.setTimeout(ok, 18))
async function main() {
  const data = await api<Data>('state')
  const query = new URL(location.href).searchParams
  const slug = query.get('id')
  const ch = data.characters.find(c => c.id === slug && c.kind === 'live2d')
  if (!ch || !data.sdk) throw new Error('检查需要本机 SDK 和已导入的 Live2D 角色')
  const { profile } = await api<Details>('characters/' + ch.id)
  const a = await renderer(ch.kind)
  await a.load(ch, profile)
  const title = document.querySelector('h2')!
  title.textContent = ch.name + ' · 姿态检查'
  const cap = a.capabilities,
    params = cap.parameters
  const plans: Plan[] = [
    { id: 'neutral', label: '中立', map: {} },
    { id: 'blink', label: '闭眼', map: { 'eyes.left_open': 0, 'eyes.right_open': 0 } },
    { id: 'mouth', label: '张口', map: { 'mouth.open': 1 } },
    { id: 'left', label: '左转', map: { 'head.yaw': -0.67 } },
    { id: 'right', label: '右转', map: { 'head.yaw': 0.67 } },
    { id: 'up', label: '抬头', map: { 'head.pitch': 0.64 } },
    { id: 'down', label: '低头', map: { 'head.pitch': -0.64 } },
    { id: 'tilt', label: '歪头', map: { 'head.roll': 0.52 } },
    { id: 'gaze', label: '移开视线', map: { 'gaze.x': -0.67, 'gaze.y': 0.44 } },
    { id: 'physics', label: '头发摆动', map: { 'head.yaw': -0.43, 'head.roll': 0.32 }, physics: true },
    { id: 'edge', label: '转头上限', map: { 'head.yaw': 1 } },
    {
      id: 'smile',
      label: '表情',
      map: cap.expressions.length ? {} : { 'mouth.form': 1 },
      expression: cap.expressions.find(name => /^smile$/i.test(name)) ?? cap.expressions[0],
    },
  ]
  if (query.get('snapshots') === '1') {
    // Independent delta bases, needed by the embedded renderer without a persistent SDK.
    plans.splice(
      plans.length - 1,
      0,
      { id: 'rollneg', label: '反向歪头', map: { 'head.roll': -0.52 } },
      { id: 'eyel', label: '闭左眼', map: { 'eyes.left_open': 0 } },
      { id: 'eyer', label: '闭右眼', map: { 'eyes.right_open': 0 } },
      { id: 'gxneg', label: '左视', map: { 'gaze.x': -0.8 } },
      { id: 'gxpos', label: '右视', map: { 'gaze.x': 0.8 } },
      { id: 'gyneg', label: '下视', map: { 'gaze.y': -0.8 } },
      { id: 'gypos', label: '上视', map: { 'gaze.y': 0.8 } },
      { id: 'breath', label: '呼吸', map: { breath: 1 } },
      { id: 'happy', label: '口角上扬', map: { 'mouth.form': 1 } },
      { id: 'sad', label: '口角下沉', map: { 'mouth.form': -1 } },
      { id: 'eyes', label: '笑眼', map: { 'eyes.left_smile': 1, 'eyes.right_smile': 1 } },
      {
        id: 'grin',
        label: '微笑',
        map: {
          'mouth.form': 1,
          'eyes.left_smile': 0.7,
          'eyes.right_smile': 0.7,
          'eyes.left_open': 0.85,
          'eyes.right_open': 0.85,
          'brows.left': 0.13,
          'brows.right': 0.13,
        },
      },
    )
  }
  const [w, h] = [900, 1500]
  a.canvas.width = w
  a.canvas.height = h
  const rows = []
  const ranges = params.map(p => ({ ...p }))
  let baseline: Uint8ClampedArray | undefined
  const livePhysics = new Set<string>()
  const bad = new Set<string>()
  const draw = (plan: Plan, phase = 1) => {
    const frame: Frame = { values: new Map(), weights: new Map(), pose: neutral(), physics: !!plan.physics }
    for (const p of params) {
      const target = plan.map[p.semantic]
      const v = target !== undefined && p.writable ? toNative(p, target * phase) : p.default
      frame.values.set(p.id, v)
      frame.weights.set(p.id, 1)
    }
    a.render(frame, 1 / 60, true)
    for (const p of params) {
      if (!Number.isFinite(p.current) || p.current < p.min || p.current > p.max) bad.add(p.id)
      if (plan.physics && !p.semantic && Math.abs(p.current - p.default) > 0.0005) livePhysics.add(p.id)
    }
  }
  const fig = () => document.createElement('figure')
  try {
    for (const plan of plans) {
      const missing = Object.keys(plan.map).filter(key => !params.some(p => p.writable && p.semantic === key))
      const figure = fig(),
        canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.id = plan.id
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      if (plan.id === 'neutral') {
        for (let i = 0; i < 120; i++) {
          draw(plan)
          ctx.clearRect(0, 0, w, h)
          ctx.drawImage(a.canvas, 0, 0)
          if (ctx.getImageData(0, 0, w, h).data.some((v, k) => k % 4 === 3 && v > 90)) break
          await next()
        }
      }
      if (plan.expression) {
        a.action?.(plan.expression, true)
        for (let t = 0; t < 40; t++) {
          draw(plan)
          if (t % 6 === 0) await next()
        }
      }
      if (plan.physics) {
        for (let t = 0; t < 45; t++) {
          draw(plan, Math.sin(((t - 4) * Math.PI) / 23))
          if (t % 6 === 0) await next()
        }
      }
      draw(plan)
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(a.canvas, 0, 0)
      const px = ctx.getImageData(0, 0, w, h).data
      let active = 0,
        different = 0,
        clipped = 0
      for (let i = 3; i < px.length; i += 4) {
        if (px[i] > 50) {
          active++
          const n = (i - 3) / 4
          if (n % w === 0 || n % w === w - 1 || n < w || n >= w * (h - 1)) clipped++
        }
        if (
          baseline &&
          Math.max(
            Math.abs(px[i] - baseline[i]),
            Math.abs(px[i - 1] - baseline[i - 1]),
            Math.abs(px[i - 2] - baseline[i - 2]),
            Math.abs(px[i - 3] - baseline[i - 3]),
          ) > 8
        )
          different++
      }
      if (!active) throw new Error('未找到可见像素')
      baseline ??= px
      const record = {
        ...plan,
        missing,
        visible_pixels: active,
        changed_pixels: different,
        edge_pixels: clipped,
        actual: Object.fromEntries(
          params
            .filter(p => Math.abs(p.current - p.default) > 0.0001)
            .map(p => [p.id, +p.current.toFixed(4)]),
        ),
      }
      if (query.get('snapshots') === '1' && a.meshSnapshot) {
        // Isolated preview process reads each inert payload, never a live camera frame.
        const data = document.createElement('script')
        data.type = 'application/json'
        data.id = 'mesh-' + plan.id
        data.textContent = JSON.stringify(a.meshSnapshot(ch.id, record.actual))
        document.body.append(data)
      }
      rows.push(record)
      const caption = document.createElement('figcaption')
      caption.textContent = plan.label + ' · ' + (missing.length ? '缺少参数' : different + ' px')
      figure.append(canvas, caption)
      document.querySelector('main')!.append(figure)
      await next()
    }
    document.querySelector('pre')!.textContent = JSON.stringify({
      version: 1,
      model: ch.id,
      capabilities: { ...cap, parameters: ranges },
      resolution: [w, h],
      poses: rows,
      failed_bounds: [...bad],
      physics_changes: [...livePhysics],
    })
    document.body.dataset.ready = 'ok'
  } finally {
    a.dispose()
  }
}
main().catch(e => {
  document.querySelector('pre')!.textContent = String(e)
  document.body.dataset.ready = 'error'
})
