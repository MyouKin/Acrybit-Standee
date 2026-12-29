import { loadPeaceRig } from './peaceRig'
import type { Avatar } from './avatar'
import { proxyFace } from './face'
import type { Character, Profile, Capabilities } from '../network/types'
import { assets } from '../network/api'
import { retarget, clamp, lerp, smooth } from '../motion/pose'
import type { Frame } from '../motion/controller'

// The optional official SDK is built out-of-tree. Only this adapter sees SDK objects.
type SDKObject = any
type FileEntry = { File: string; Name?: string; FadeInTime?: number; FadeOutTime?: number }
type ModelFile = {
  AcrybitFace?: string
  AcrybitFaceFit?: string
  AcrybitPeace?: string
  FileReferences: {
    Moc: string
    Textures: string[]
    Motions?: Record<string, FileEntry[]>
    Expressions?: FileEntry[]
    Physics?: string
    Pose?: string
    UserData?: string
  }
  Groups?: { Name: string; Ids: string[] }[]
  HitAreas?: { Name: string; Id: string }[]
}
let ready: Promise<SDKObject> | undefined
function sdkScript(file: string, code?: string) {
  return new Promise<void>((ok, fail) => {
    const tag = document.createElement('script')
    const url = code ? URL.createObjectURL(new Blob([code], { type: 'text/javascript' })) : undefined
    tag.src = url ?? '/api/sdk/' + file
    const release = () => {
      if (url) URL.revokeObjectURL(url)
      tag.remove()
    }
    tag.onload = () => {
      release()
      ok()
    }
    tag.onerror = () => {
      release()
      fail(new Error('未找到官方 Web SDK，请先安装许可包'))
    }
    document.head.appendChild(tag)
  })
}
async function initialize(personal: boolean) {
  const scripts = personal ? await (await import('./localSdk')).personalScripts() : undefined
  await sdkScript('core.js', scripts?.[0])
  await sdkScript('runtime.js', scripts?.[1])
  const sdk = (window as unknown as { AcrybitCubism: SDKObject }).AcrybitCubism
  sdk.CubismFramework.startUp()
  sdk.CubismFramework.initialize(64 * 1024 * 1024)
  return sdk
}
async function binary(url: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('模型文件缺失 · ' + url.split('/').pop())
  return res.arrayBuffer()
}

export class Live2D implements Avatar {
  peacePortrait?: Avatar['peacePortrait']
  canvas = document.createElement('canvas')
  capabilities: Capabilities = {
    parameters: [],
    motions: [],
    expressions: [],
    parts: [],
    hitAreas: [],
    physics: false,
    pose: false,
  }
  private gl!: WebGL2RenderingContext
  private user: SDKObject
  private sdk: SDKObject
  private matrix: SDKObject
  private motion = new Map<string, SDKObject>()
  private expression = new Map<string, SDKObject>()
  private textures: WebGLTexture[] = []
  private areas: { Id: string; Name: string }[] = []
  private view = { x: 0, y: 0, w: 1, h: 1 }
  padding = { top: 0, bottom: 0 }
  private size = ''
  private expressionTime = 0
  private foundation = new Float32Array(0)
  private beforeExpression = new Float32Array(0)
  private expressionOffset = new Float32Array(0)
  private previousExpression?: Float32Array
  private speechMix = 0
  private nativeOffset = new Float32Array(0)
  private carried?: Float32Array
  private decay = 0
  private dead = false
  private setting: SDKObject
  private face?: ReturnType<typeof proxyFace>

  async load(
    character: Character,
    profile: Profile,
    local?: { resource: (name: string) => string; personal: boolean },
  ) {
    const sdk = (this.sdk = await (ready ??= initialize(local?.personal ?? false).catch(error => {
      ready = undefined
      throw error
    })))
    const start = local ? local.resource(character.model) : assets(character.id, character.model)
    const root = start.slice(0, start.lastIndexOf('/') + 1)
    const resource =
      local?.resource ??
      ((file: string) => {
        const url = new URL(file, location.origin + root)
        if (url.origin !== location.origin || !url.pathname.startsWith(root))
          throw new Error('模型资源路径无效')
        return url.pathname
      })
    const raw = await binary(start)
    const manifest: ModelFile = JSON.parse(new TextDecoder().decode(raw))
    const files = manifest.FileReferences
    this.setting = new sdk.CubismModelSettingJson(raw, raw.byteLength)
    this.canvas.width = 600
    this.canvas.height = 1000
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
    })
    if (!gl) throw new Error('无法初始化 WebGL 2，请检查显卡支持')
    this.gl = gl
    this.user = new sdk.CubismUserModel()
    const u = this.user
    const data = await binary(resource(files.Moc))
    u.loadModel(data, true)
    const m = u.getModel()
    if (!m) throw new Error('无法加载 MOC3，请检查模型完整性与 SDK 版本')
    const cap = this.capabilities
    const identifiers = (name: string) => manifest.Groups?.find(g => g.Name === name)?.Ids || []
    const ids = (name: string) => identifiers(name).map(p => sdk.CubismFramework.getIdManager().getId(p))
    for (let i = 0; i < m.getParameterCount(); i++) {
      const id = m.getParameterId(i).getString()
      const min = m.getParameterMinimumValue(i),
        max = m.getParameterMaximumValue(i)
      cap.parameters.push({
        id,
        min,
        max,
        default: m.getParameterDefaultValue(i),
        current: clamp(m.getParameterValueByIndex(i), min, max),
        semantic: '',
        writable:
          max > min &&
          !/opacity|visible|toggle|switch|costume|outfit|part[s_]|cloth|hide|display|mask|button|透明度|切替|非表示|换装/i.test(
            id,
          ),
      })
    }
    this.foundation = new Float32Array(cap.parameters.length)
    this.beforeExpression = new Float32Array(cap.parameters.length)
    this.expressionOffset = new Float32Array(cap.parameters.length)
    this.nativeOffset = new Float32Array(cap.parameters.length)
    retarget(cap.parameters, profile.parameter_map, identifiers('LipSync'), identifiers('EyeBlink'))
    for (let i = 0; i < m.getPartCount(); i++) cap.parts.push(m.getPartId(i).getString())
    this.areas = manifest.HitAreas || []
    cap.hitAreas = this.areas.map(a => a.Name)
    await Promise.all(
      (['Physics', 'Pose', 'UserData'] as const).map(async name => {
        if (!files[name]) return
        const buf = await binary(resource(files[name]))
        u['load' + name](buf, buf.byteLength)
      }),
    )
    cap.physics = !!u._physics
    cap.pose = !!u._pose
    const jobs: Promise<void>[] = []
    const loadNative = async (entry: FileEntry, name: string, group?: string, index?: number) => {
      const buf = await binary(resource(entry.File))
      if (group === undefined) {
        this.expression.set(name, u.loadExpression(buf, buf.byteLength, name))
      } else {
        const clip = u.loadMotion(buf, buf.byteLength, name, undefined, undefined, this.setting, group, index)
        if (!clip) throw new Error('无法读取 ' + entry.File)
        clip.setLoop(false)
        // The SDK defaults to a second on both ends. That can swallow an entire
        // short blink. Respect explicit fades in either model3 or motion3.
        const duration = clip.getDuration()
        if (duration > 0 && duration < 3) {
          const { Meta } = JSON.parse(new TextDecoder().decode(buf))
          const fade = Math.min(0.24, duration * 0.17)
          if (entry.FadeInTime == null && Meta?.FadeInTime == null) clip.setFadeInTime(fade)
          if (entry.FadeOutTime == null && Meta?.FadeOutTime == null) clip.setFadeOutTime(fade)
        }
        clip.setEffectIds(ids('EyeBlink'), ids('LipSync'))
        this.motion.set(name, clip)
      }
    }
    for (const [group, entries] of Object.entries(files.Motions || {})) {
      entries.forEach((entry, i) => {
        const name = group + ' · ' + (i + 1)
        cap.motions.push(name)
        jobs.push(loadNative(entry, name, group, i))
      })
    }
    for (const entry of files.Expressions || []) {
      const name = entry.Name || entry.File
      cap.expressions.push(name)
      jobs.push(loadNative(entry, name))
    }
    const results = await Promise.allSettled(jobs)
    if (results.some(r => r.status === 'rejected')) console.warn('部分预制动作无法读取')
    cap.motions = cap.motions.filter(n => this.motion.has(n))
    cap.expressions = cap.expressions.filter(n => this.expression.has(n))
    m.saveParameters()
    u.createRenderer(this.canvas.width, this.canvas.height)
    const renderer = u.getRenderer()
    renderer.startUp(gl)
    renderer.setIsPremultipliedAlpha(true)
    this.matrix = new sdk.CubismMatrix44()
    await Promise.all(
      files.Textures.map(async (file, i) => {
        const image = new Image()
        image.src = resource(file)
        await image.decode()
        if (this.dead) return
        const texture = gl.createTexture()!
        this.textures.push(texture)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.bindTexture(gl.TEXTURE_2D, null)
        renderer.bindTexture(i, texture)
      }),
    )
    m.update()
    this.measure(m)
    if (character.id === 'myoukin' && character.upper_only && manifest.AcrybitPeace === 'peace/parts.json') {
      this.peacePortrait = await loadPeaceRig(resource, this.padding.top).catch(() => {
        console.warn('明瑾的比耶立绘无法载入')
        return undefined
      })
    }
    if (manifest.AcrybitFace === 'psd2live-proxy-v1')
      this.face = proxyFace(m, cap.parameters, manifest.AcrybitFaceFit === 'portrait-tilt-v1')
    u.setInitialized(true)
    renderer.loadShaders('/api/shaders/')
  }
  private measure(model: SDKObject) {
    // Fit visible geometry, ignoring blank margins in a large authoring canvas.
    let xmin = Infinity,
      xmax = -Infinity,
      ymin = Infinity,
      ymax = -Infinity
    for (let i = 0; i < model.getDrawableCount(); i++) {
      if (model.getDrawableOpacity(i) < 0.06 || !model.getDrawableDynamicFlagIsVisible(i)) continue
      const xy: Float32Array = model.getDrawableVertices(i)
      for (let j = 0; j < xy.length; j += 2) {
        xmin = Math.min(xmin, xy[j])
        xmax = Math.max(xmax, xy[j])
        ymin = Math.min(ymin, xy[j + 1])
        ymax = Math.max(ymax, xy[j + 1])
      }
    }
    if (!Number.isFinite(xmin) || xmax <= xmin || ymax <= ymin) {
      const info = model.getModel().canvasinfo
      xmin = -info.CanvasOriginX / info.PixelsPerUnit
      xmax = xmin + model.getCanvasWidth()
      ymax = info.CanvasOriginY / info.PixelsPerUnit
      ymin = ymax - model.getCanvasHeight()
    }
    this.view = { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2, w: xmax - xmin, h: ymax - ymin }
    const margin = (0.975 * Math.max(0, 1 - (2 * this.view.h) / (3 * this.view.w))) / 2
    this.padding = { top: margin, bottom: margin }
  }
  hit(x: number, y: number) {
    const px = (x * 2 - 1 - this.matrix.getArray()[12]) / this.matrix.getArray()[0]
    const py = (1 - y * 2 - this.matrix.getArray()[13]) / this.matrix.getArray()[5]
    const m = this.user.getModel()
    for (const area of this.areas) {
      const index = m.getDrawableIndex(this.sdk.CubismFramework.getIdManager().getId(area.Id))
      if (index < 0) continue
      const data: Float32Array = m.getDrawableVertices(index)
      let x0 = Infinity,
        x1 = -Infinity,
        y0 = Infinity,
        y1 = -Infinity
      for (let i = 0; i < data.length; i += 2) {
        x0 = Math.min(x0, data[i])
        x1 = Math.max(x1, data[i])
        y0 = Math.min(y0, data[i + 1])
        y1 = Math.max(y1, data[i + 1])
      }
      if (x0 <= px && px <= x1 && y0 <= py && py <= y1) return area.Name
    }
    return y < 0.34 ? 'Head' : 'Body'
  }
  // Offline only. Capture evaluated drawable values via public Web Framework methods.
  // The desktop render loop and device protocol never export geometry.
  meshSnapshot(id: string, values: Record<string, number>) {
    const capture = () => this.captureMesh(id, values)
    return this.face ? this.face(capture) : capture()
  }
  private captureMesh(id: string, values: Record<string, number>) {
    const model = this.user.getModel()
    const order = model.getRenderOrders(),
      masks = model.getDrawableMasks(),
      counts = model.getDrawableMaskCounts()
    const array = (values: Float32Array) => Array.from(values, x => Math.round(x * 1e6) / 1e6)
    const drawables = []
    for (let i = 0; i < model.getDrawableCount(); i++) {
      drawables.push({
        id: model.getDrawableId(i).getString(),
        index: i,
        texture_index: model.getDrawableTextureIndex(i),
        render_order: order[i],
        opacity: model.getDrawableOpacity(i),
        visible: model.getDrawableDynamicFlagIsVisible(i),
        culling: model.getDrawableCulling(i),
        inverted: model.getDrawableInvertedMaskBit(i),
        color_blend: model.getDrawableColorBlend(i),
        alpha_blend: model.getDrawableAlphaBlend(i),
        vertex_count: model.getDrawableVertexCount(i),
        index_count: model.getDrawableVertexIndexCount(i),
        positions: array(model.getDrawableVertexPositions(i)),
        uvs: array(model.getDrawableVertexUvs(i)),
        indices: Array.from(model.getDrawableVertexIndices(i)),
        masks: Array.from(masks[i] || []).slice(0, counts[i]),
      })
    }
    return {
      format: 'el2d-lite.drawable-snapshot',
      format_version: 1,
      coordinate_space: 'cubism_normalized',
      backend: 'acrybit_web',
      model_name: id,
      parameter_overrides: values,
      drawable_count: drawables.length,
      drawables,
    }
  }
  activeExpression?: string
  action(name: string, expression: boolean) {
    const u = this.user
    if (expression && this.expression.has(name)) {
      // Keep one SDK expression at a time. Crossfade the visible difference
      // from the last frame, including a partially faded-out expression.
      if (this.expressionTime > 0) {
        this.previousExpression = this.expressionOffset.slice()
        u._expressionManager.stopAllMotions()
      }
      u._expressionManager.startMotion(this.expression.get(name), false)
      this.expressionTime = 3.25
      this.activeExpression = name
    } else if (this.motion.has(name)) {
      u._motionManager.startMotionPriority(this.motion.get(name), false, 3)
    }
  }
  stop() {
    if (!this.user || (this.user._motionManager.isFinished() && this.expressionTime <= 0)) return
    // Only native offsets need handing back. Controller springs and hair physics
    // already carry their own velocity across an interruption.
    this.carried = this.nativeOffset.slice()
    this.decay = 0.26
    this.expressionTime = 0
    this.previousExpression = undefined
    this.expressionOffset.fill(0)
    this.activeExpression = undefined
    this.user._motionManager.stopAllMotions()
    this.user._expressionManager.stopAllMotions()
  }
  render(frame: Frame, dt: number, native: boolean, draw = true) {
    const gl = this.gl,
      u = this.user,
      m = u.getModel(),
      renderer = u.getRenderer()
    const { width: w, height: h } = this.canvas
    if (this.size !== w + '/' + h) {
      this.size = w + '/' + h
      u.setRenderTargetSize(w, h)
      const v = this.view,
        scale = Math.min((w / v.w) * 0.975, (h / v.h) * 0.975)
      this.matrix.scale((2 * scale) / w, (2 * scale) / h)
      this.matrix.translate((-v.x * 2 * scale) / w, (-v.y * 2 * scale) / h)
    }
    // Cubism mixes its keyed curves against the *current* input parameters.
    // Seed the procedural pose first so unkeyed joints keep moving normally.
    m.loadParameters()
    if (!native) this.stop()
    const playing = native && !u._motionManager.isFinished()
    const expressing = native && this.expressionTime > 0
    const mixing = playing || expressing || this.decay > 0
    this.speechMix = frame.speaking ? 1 : Math.max(0, this.speechMix - dt / 0.18)
    const params = this.capabilities.parameters
    for (let i = 0; i < params.length; i++) {
      const p = params[i]
      const weight = frame.weights.get(p.id)
      if (weight) m.setParameterValueByIndex(i, frame.values.get(p.id) ?? p.default, weight)
      if (mixing) this.foundation[i] = m.getParameterValueByIndex(i)
    }
    if (playing) u._motionManager.updateMotion(m, dt)
    if (expressing) {
      // Fade the expression onto the moving face without stopping a longer motion.
      this.expressionTime = Math.max(0, this.expressionTime - dt)
      const fadeOut = smooth(this.expressionTime / 0.38)
      for (let i = 0; i < params.length; i++) this.beforeExpression[i] = m.getParameterValueByIndex(i)
      u._expressionManager.updateMotion(m, dt)
      const tail = this.previousExpression ? 1 - u._expressionManager.getFadeWeight(0) : 0
      for (let i = 0; i < params.length; i++) {
        const start = this.beforeExpression[i]
        const incoming = m.getParameterValueByIndex(i) - start
        const outgoing = (this.previousExpression?.[i] ?? 0) * tail
        this.expressionOffset[i] = (incoming + outgoing) * fadeOut
        m.setParameterValueByIndex(i, start + this.expressionOffset[i])
      }
      if (tail <= 0 || !this.expressionTime) this.previousExpression = undefined
      if (!this.expressionTime) {
        u._expressionManager.stopAllMotions()
        this.activeExpression = undefined
      }
    }
    if (mixing) {
      for (let i = 0; i < params.length; i++) {
        const p = params[i]
        const base = this.foundation[i]
        let offset = m.getParameterValueByIndex(i) - base
        if (p.semantic.startsWith('gaze.')) offset *= 1 - (frame.tracking ?? 0)
        if (p.semantic === 'mouth.open') offset *= 1 - smooth(this.speechMix)
        const previous = this.carried?.[i]
        if (previous) {
          const release = p.semantic.endsWith('_open') ? 0.12 : 0.26
          offset = lerp(offset, previous, smooth(1 - (0.26 - this.decay) / release))
        }
        if ((p.semantic === 'mouth.open' && frame.speaking) || frame.pinned?.has(p.id)) offset = 0
        this.nativeOffset[i] = offset
        m.setParameterValueByIndex(i, base + offset)
      }
      this.decay = Math.max(0, this.decay - dt)
      if (!this.decay) this.carried = undefined
    }
    if (frame.physics && u._physics) u._physics.evaluate(m, dt)
    if (u._pose) u._pose.updateParameters(m, dt)
    // A recorded native channel already includes Cubism physics and expression offsets.
    if (frame.restored)
      for (let i = 0; i < params.length; i++) {
        const p = params[i]
        if (p.writable && Object.hasOwn(frame.restored, p.id))
          m.setParameterValueByIndex(i, clamp(frame.restored[p.id], p.min, p.max))
      }
    if (draw) m.update()
    for (let i = 0; i < params.length; i++) {
      const p = params[i]
      p.current = clamp(m.getParameterValueByIndex(i), p.min, p.max)
    }
    if (!draw) return
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    renderer.setMvpMatrix(this.matrix)
    renderer.setRenderState(null, [0, 0, w, h])
    if (this.face) this.face(() => renderer.drawModel('/api/shaders/'))
    else renderer.drawModel('/api/shaders/')
  }
  dispose() {
    this.dead = true
    this.peacePortrait = undefined
    if (this.user) {
      this.user.release()
      this.user = null
    }
    for (const clip of [...this.motion.values(), ...this.expression.values()]) clip?.release()
    this.setting?.release()
    for (const texture of this.textures) this.gl.deleteTexture(texture)
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
