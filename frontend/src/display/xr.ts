import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three'
import { xrSample } from '../network/xr'
import type { Skeleton } from '../motion/performance'

// A headset sees a live mirror of the same composition as Studio, including Live2D.
export async function mirror(
  session: XRSession,
  source: HTMLCanvasElement,
  render: (pose: Skeleton | undefined, now: number) => boolean,
) {
  const renderer = new WebGLRenderer({ alpha: false, antialias: false })
  const texture = new CanvasTexture(source)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  const scene = new Scene()
  const geometry = new PlaneGeometry(1, 1)
  const screen = new Mesh(geometry, new MeshBasicMaterial({ map: texture, toneMapped: false }))
  const border = new Mesh(geometry, new MeshBasicMaterial({ color: 0xd5daef }))
  screen.scale.set(1, 1.5, 1)
  border.scale.set(1.035, 1.535, 1)
  screen.position.set(0, -0.17, -1.57)
  border.position.set(0, -0.17, -1.58)
  scene.add(border, screen)
  const camera = new PerspectiveCamera(62, 1, 0.05, 8)
  renderer.setClearColor(0xf2f4fb)
  renderer.xr.enabled = true
  renderer.xr.setReferenceSpaceType('local')
  renderer.xr.setFramebufferScaleFactor(0.7)
  const clean = () => {
    renderer.setAnimationLoop(null)
    texture.dispose()
    geometry.dispose()
    screen.material.dispose()
    border.material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
  try {
    await renderer.xr.setSession(session)
    session.addEventListener('end', clean, { once: true })
    let prev = 0
    renderer.setAnimationLoop((now, frame) => {
      const space = renderer.xr.getReferenceSpace()
      if (!space || !frame) return
      if (now - prev >= 30) {
        prev = now
        border.material.color.set(render(xrSample(frame, space), now) ? 0xe44867 : 0xd5daef)
        texture.needsUpdate = true
      }
      renderer.render(scene, camera)
    })
  } catch (error) {
    clean()
    throw error
  }
}
