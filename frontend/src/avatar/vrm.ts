import { poseHumanoid } from '../motion/humanoid'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm'
import type { Avatar } from './avatar'
import type { Frame } from '../motion/controller'
import type { Skeleton } from '../motion/performance'
import { clamp } from '../motion/pose'
import { assets } from '../network/api'
import type { Capabilities, Character } from '../network/types'
import { standardParameters } from './picture'
import { FacialRig } from '../motion/expressions'
import { glbDocument } from './glb'

export async function parseVrm(data: ArrayBuffer) {
  glbDocument(data)
  const manager = new T.LoadingManager()
  manager.setURLModifier(url => {
    if (!url.startsWith('blob:')) throw new Error('VRM 不允许加载外部文件')
    return url
  })
  const loader = new GLTFLoader(manager)
  loader.register(parser => new VRMLoaderPlugin(parser))
  const gltf = await loader.parseAsync(data, '')
  const vrm = gltf.userData.vrm as VRM | undefined
  if (!vrm?.humanoid) {
    VRMUtils.deepDispose(gltf.scene)
    throw new Error('模型缺少 VRM 人形骨架')
  }
  // Discard unused vertices and expressions before Three uploads the morph textures.
  // This matters for Perfect Sync files that carry hundreds of unused authoring shapes.
  VRMUtils.removeUnnecessaryVertices(vrm.scene)
  VRMUtils.combineSkeletons(vrm.scene)
  VRMUtils.combineMorphs(vrm)
  VRMUtils.rotateVRM0(vrm)
  // Skinned bounds can be stale during live input and cause limbs to disappear.
  vrm.scene.traverse(obj => {
    if (obj instanceof T.Mesh) obj.frustumCulled = false
  })
  vrm.scene.updateMatrixWorld(true)
  return vrm
}

const zero = new T.Vector3()
export class VrmAvatar implements Avatar {
  canvas = document.createElement('canvas')
  capabilities: Capabilities = {
    parameters: standardParameters(),
    parts: [],
    motions: [],
    expressions: [],
    hitAreas: ['Head', 'Body'],
    physics: false,
    pose: true,
  }
  private view?: T.WebGLRenderer
  private model?: VRM
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 50)
  private height = 1.6
  private floor = 0
  private center = 0
  private elapsed = 0
  private expression = ''
  private expressionUntil = 0
  private angle = new T.Euler(0, 0, 0, 'YXZ')
  private nodes = new Map<string, T.Object3D>()
  private hips = new T.Vector3()
  private flipped = false
  private face = new FacialRig([])
  private resetPhysics = true
  private drawWidth = 0
  private drawHeight = 0
  get activeExpression() {
    return this.expressionUntil > this.elapsed ? this.expression : ''
  }
  async load(ch: Character) {
    const res = await fetch(assets(ch.id, ch.model))
    if (!res.ok) throw new Error('读取 VRM 失败')
    await this.loadBytes(await res.arrayBuffer())
  }
  async loadBytes(data: ArrayBuffer) {
    const m = (this.model = await parseVrm(data))
    this.flipped = m.meta.metaVersion === '0'
    for (const name of Object.keys(m.humanoid.normalizedHumanBones)) {
      const node = m.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName)
      if (node) this.nodes.set(name, node)
    }
    const hip = this.nodes.get('hips'),
      head = this.nodes.get('head')
    if (!hip || !head) throw new Error('无法定位 VRM 头部和髋部')
    this.hips.copy(hip.position)
    this.center = hip.getWorldPosition(zero).x
    const headY = head.getWorldPosition(zero).y
    const foot = this.nodes.get('leftFoot')?.getWorldPosition(zero).y ?? 0
    const size = Math.max(0.1, headY - foot)
    this.floor = foot - size * 0.077
    this.height = headY + size * 0.22 - this.floor
    this.capabilities.parts = [...this.nodes.keys()]
    this.capabilities.expressions = (m.expressionManager?.expressions ?? []).map(e => e.expressionName)
    this.face = new FacialRig(this.capabilities.expressions)
    this.capabilities.physics = !!m.springBoneManager
    const sun = new T.DirectionalLight(0xfff8f3, 1.18)
    sun.position.set(-1, 1.8, 2.7)
    const rim = new T.DirectionalLight(0xd6e2ff, 0.34)
    rim.position.set(2, 1, -2)
    this.scene.add(m.scene, new T.HemisphereLight(0xfffbff, 0xe3ddff, 1.47), sun, rim)
    this.view = new T.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    })
    this.view.setClearColor(0xffffff, 0)
    this.view.outputColorSpace = T.SRGBColorSpace
  }
  private set = (name: string, x: number, y: number, z: number) => {
    const sign = this.flipped ? -1 : 1
    this.nodes.get(name)?.quaternion.setFromEuler(this.angle.set(x * sign, y, z * sign, 'YXZ'))
  }
  render(frame: Frame, dt: number, _native: boolean, draw = true) {
    const m = this.model,
      view = this.view
    if (!m || !view) return
    this.elapsed += dt
    const t = this.elapsed,
      p = frame.pose
    const skeleton = frame.skeleton
    for (const param of this.capabilities.parameters)
      param.current = frame.values.get(param.id) ?? param.default
    m.humanoid.resetNormalizedPose()
    poseHumanoid(p, t, this.set, skeleton?.bones)
    const sign = this.flipped ? -1 : 1
    if (skeleton) {
      for (const [bone, q] of Object.entries(skeleton.bones))
        this.nodes
          .get(bone)
          ?.quaternion.set(sign * q[0], q[1], sign * q[2], q[3])
          .normalize()
      if (skeleton.hips) {
        const [x, y, z] = skeleton.hips
        this.nodes
          .get('hips')!
          .position.copy(this.hips)
          .add(zero.set(sign * x, y, sign * z))
      }
    }
    const manager = m.expressionManager
    if (manager) {
      manager.resetValues()
      const values = this.face.map(p, frame.blendshapes, skeleton?.expressions)
      for (const [name, v] of Object.entries(values)) if (v > 0) manager.setValue(name, v)
      if (!frame.playback && this.activeExpression)
        manager.setValue(this.expression, clamp((this.expressionUntil - t) * 3, 0, 1))
    }
    // Spring tails are stored in world coordinates. Seed them after VRM0's rotation
    // and the first pose, and reset at cuts so garments cannot fly across the model.
    if (this.resetPhysics || frame.resetPhysics || !frame.physics) {
      m.update(0)
      if (this.resetPhysics || frame.resetPhysics) {
        m.scene.updateMatrixWorld(true)
        m.springBoneManager?.reset()
      }
      this.resetPhysics = false
    } else {
      const time = Math.min(dt, 0.05)
      const steps = Math.max(1, Math.ceil(time * 60))
      m.update(time / steps)
      for (let i = 1; i < steps; i++) m.springBoneManager?.update(time / steps)
    }
    if (!draw) return
    const { width, height } = this.canvas
    if (width !== this.drawWidth || height !== this.drawHeight) {
      view.setSize(width, height, false)
      this.drawWidth = width
      this.drawHeight = height
    }
    // Reserve the same space above the head in both cameras. Margin added
    // later by the compositor cannot restore ears cropped in this pass.
    const upper = frame.framing === 'upper'
    const crown = this.height * 0.04
    const y = this.floor + this.height + crown
    const span = upper ? this.height * 0.539 : this.height * 1.036 + crown
    this.camera.position.set(this.center, y - span / 2, 5)
    this.camera.left = (-span * width) / height / 2
    this.camera.right = -this.camera.left
    this.camera.top = span / 2
    this.camera.bottom = -span / 2
    this.camera.updateProjectionMatrix()
    view.render(this.scene, this.camera)
  }
  readSkeleton(): Skeleton {
    const bones: Skeleton['bones'] = {},
      sign = this.flipped ? -1 : 1,
      expressions: Record<string, number> = {}
    for (const [name, node] of this.nodes) {
      const { x, y, z, w } = node.quaternion
      // Keep neutral keys too, so returning to the rest pose interpolates smoothly.
      bones[name] = [sign * x, y, sign * z, w]
    }
    const hip = this.nodes.get('hips')!.position
    for (const e of this.model?.expressionManager?.expressions ?? []) expressions[e.expressionName] = e.weight
    return {
      bones,
      hips: [sign * (hip.x - this.hips.x), hip.y - this.hips.y, sign * (hip.z - this.hips.z)],
      expressions,
    }
  }
  action(name: string, expression: boolean) {
    if (!expression || !this.capabilities.expressions.includes(name)) return
    this.expression = name
    this.expressionUntil = this.elapsed + 2
  }
  stop() {
    this.expressionUntil = 0
  }
  hit(x: number, y: number) {
    return x >= 0 && x <= 1 && y < 0.4 ? 'Head' : 'Body'
  }
  dispose() {
    if (this.model) VRMUtils.deepDispose(this.model.scene)
    this.model = undefined
    this.nodes.clear()
    this.view?.dispose()
    this.view?.forceContextLoss()
    this.view = undefined
  }
}
