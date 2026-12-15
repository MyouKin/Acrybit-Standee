import {
  Box3, Color, DirectionalLight, HemisphereLight, LoadingManager,
  MeshBasicMaterial, OrthographicCamera, Scene, Vector3, WebGLRenderer,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

const template = `
<style>
  :host{display:block;position:relative;width:100%;height:100%;overflow:hidden;container-type:inline-size;
    color:#393450;background:radial-gradient(ellipse at 46% 32%,#fff 9%,#f3f2fb 68%,#e7e5f3);
    font:14px/1.45 system-ui,"Noto Sans CJK SC","Microsoft YaHei",sans-serif}
  .shell{height:100%;display:grid;grid-template-rows:minmax(0,1fr) auto}
  canvas{display:block;width:100%;height:100%;cursor:grab;touch-action:none;outline:none}
  canvas:active{cursor:grabbing}
  canvas:focus-visible{outline:2px solid #9c8ad4;outline-offset:-3px}
  nav,div{display:flex;align-items:center;gap:5px;justify-content:center}
  nav{position:relative;flex-wrap:wrap;padding:6px 10px 16px;gap:9px}
  div{padding:4px;background:#ffffffeb;border:1px solid #e0dfea;border-radius:15px;box-shadow:0 2px 15px #39345909}
  button{appearance:none;font:inherit;font-weight:550;color:inherit;cursor:pointer;
    border:0;background:none;border-radius:10px;padding:0 13px;min-height:36px;white-space:nowrap}
  button:hover{color:#6956ba;background:#f4f1ff}
  button:focus-visible{outline:2px solid #9886df}
  button[aria-pressed=true]{background:#6956ba;color:#fff}
  button[data-zoom]{font-size:19px;min-width:36px;padding:0}
  small{position:absolute;top:14px;left:18px;pointer-events:none;font-size:12px;color:#75728c}
  @container (max-width:600px) {
    nav{gap:5px;padding:4px 4px 10px}
    button{padding:0 9px;font-size:13px}
    div{padding:3px;gap:1px}
    small{left:10px;top:9px;font-size:11px}
  }
</style>
<section class="shell">
  <canvas tabindex="0" aria-label="三维立牌，拖动旋转，滚轮或双指缩放"></canvas>
  <small>拖动旋转 · 滚轮或双指缩放</small>
  <nav aria-label="视角与底座">
    <div>
      <button type="button" data-view="front">正面</button>
      <button type="button" data-view="rear">背面</button>
      <button type="button" data-view="bottom" title="隐藏底座，查看底部接口">底部</button>
      <button type="button" data-view="home">复位</button>
    </div>
    <div>
      <button type="button" data-dock>隐藏底座</button>
      <button type="button" data-zoom="0.8" aria-label="缩小">−</button>
      <button type="button" data-zoom="1.25" aria-label="放大">＋</button>
    </div>
  </nav>
</section>`

function bufferFromBase64(raw) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(raw).buffer
  const binary = atob(raw)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

async function parseModel(raw) {
  const manager = new LoadingManager()
  manager.setURLModifier(url => {
    if (!/^(blob|data):/i.test(url)) throw new Error('三维模型必须内嵌所有资源')
    return url
  })
  const bytes = bufferFromBase64(raw)
  if (new DataView(bytes).getUint32(0, true) !== 0x46546c67) throw new Error('无法识别三维模型')
  const gltf = await new GLTFLoader(manager).parseAsync(bytes, '')
  return gltf.scene
}

// Avoid the expensive transmission render pass on phones. Keep the artwork's own colors.
function previewMaterial(m) {
  if ('transmission' in m) m.transmission = 0
  if (/cover glass/i.test(m.name)) {
    return new MeshBasicMaterial({ name: m.name, color: 0xe8eeff, transparent: true, opacity: .065, depthWrite: false })
  }
  if (m.map && /oled|foil/i.test(m.name)) {
    return new MeshBasicMaterial({
      name: m.name, map: m.map, alphaTest: .08,
      transparent: /foil/i.test(m.name), polygonOffset: true,
      polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    })
  }
  // With a compact directional lighting rig, leave a diffuse component on the metal.
  if (m.metalness > .4) m.metalness = .4
  return m
}

function prepareModel(model, disposables) {
  const surfaces = new Map()
  const docks = []
  const body = new Box3()
  const foot = new Box3()
  const box = new Box3()

  function material(m) {
    if (!surfaces.has(m)) {
      const preview = previewMaterial(m)
      surfaces.set(m, preview)
      disposables.add(m).add(preview)
      for (const value of Object.values(m)) if (value?.isTexture) disposables.add(value)
    }
    return surfaces.get(m)
  }

  function visit(node, isDock = false) {
    if (!isDock && /^08[ _.-]*dock/i.test(node.userData.name || node.name)) {
      docks.push(node)
      isDock = true
    }
    if (node.isMesh) {
      const geometry = node.geometry
      disposables.add(geometry)
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      box.copy(geometry.boundingBox).applyMatrix4(node.matrixWorld)
      ;(isDock ? foot : body).union(box)
      node.material = Array.isArray(node.material) ? node.material.map(material) : material(node.material)
    }
    for (const child of node.children) visit(child, isDock)
  }

  model.updateMatrixWorld(true)
  visit(model)
  if (body.isEmpty() || foot.isEmpty()) throw new Error('未找到完整的立牌和底座')
  return { docks, body, foot }
}

function lightScene(scene) {
  scene.add(new HemisphereLight(0xfffdff, 0xd6cfef, 1.72))
  for (const [x, y, z, amount, tint] of [
    [3, 6, 5, 1.78, 0xfff9ef], [-5, 3, -4, 1.65, 0xfffaf8],
    [1, -4, -2, .8, 0xe4e5ff], [-2, 1, 4, .55, 0xd5e3ff],
  ]) {
    const light = new DirectionalLight(new Color(tint), amount)
    light.position.set(x, y, z)
    scene.add(light)
  }
}

const views = {
  home: [.52, .20, 1],
  front: [0, 0, 1],
  rear: [0, 0, -1],
  bottom: [0, -1, .001],
}

window.openAcrybit3d = async function openAcrybit3d(container, base64) {
  const host = document.createElement('acrybit-viewer')
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = template
  const canvas = root.querySelector('canvas')
  const toolbar = root.querySelector('nav')
  const dockButton = root.querySelector('[data-dock]')
  const disposables = new Set()
  let renderer, controls, observer, frame, disposed = false

  function cleanup() {
    if (disposed) return
    disposed = true
    if (frame) cancelAnimationFrame(frame)
    observer?.disconnect()
    controls?.dispose()
    for (const item of disposables) {
      item.dispose()
      if (item.isTexture) item.image?.close?.()
    }
    disposables.clear()
    renderer?.dispose()
    renderer?.forceContextLoss()
    host.remove()
  }

  try {
    const config = { antialias: true, alpha: true, powerPreference: 'low-power' }
    const context = canvas.getContext('webgl2', config)
    if (!context) throw new Error('浏览器未启用 WebGL 2')
    renderer = new WebGLRenderer({ canvas, context, ...config })
    const model = await parseModel(base64)
    const { body, foot, docks } = prepareModel(model, disposables)
    const scene = new Scene()
    scene.add(model)
    lightScene(scene)

    // Fit in world units, including either metre-scale or millimetre-scale GLBs.
    const size = body.clone().union(foot).getSize(new Vector3()).length()
    if (!(size > 0 && Number.isFinite(size))) throw new Error('模型尺寸无效')
    const camera = new OrthographicCamera(-size, size, size, -size, size * .1, size * 5)
    camera.position.set(0, 0, size * 2)
    controls = new OrbitControls(camera, canvas)
    controls.enableDamping = false
    controls.enablePan = false
    controls.rotateSpeed = .76
    controls.zoomSpeed = .9
    controls.minZoom = .12
    controls.maxZoom = 5
    container.append(host)

    function requestRender() {
      if (disposed || frame) return
      frame = requestAnimationFrame(() => {
        frame = null
        if (!disposed) renderer.render(scene, camera)
      })
    }

    let hasDock = true
    const bodyCenter = body.getCenter(new Vector3())
    const extent = new Box3()
    const point = new Vector3()

    function fit(direction) {
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!width || !height) return
      // Leave memory for other running applications even on high-density screens.
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8, Math.sqrt(2400000 / (width * height))))
      renderer.setSize(width, height, false)
      const offset = direction ? new Vector3(...direction) : camera.position.clone().sub(controls.target)
      controls.target.copy(bodyCenter)
      if (hasDock) controls.target.y = (body.max.y + foot.min.y) / 2
      camera.position.copy(offset).setLength(2 * size).add(controls.target)
      camera.lookAt(controls.target)
      camera.updateMatrixWorld(true)
      extent.makeEmpty()
      for (const box of hasDock ? [body, foot] : [body]) {
        for (const x of [box.min.x, box.max.x])
          for (const y of [box.min.y, box.max.y])
            for (const z of [box.min.z, box.max.z])
              extent.expandByPoint(point.set(x, y, z).applyMatrix4(camera.matrixWorldInverse))
      }
      const aspect = width / height
      const half = Math.max(extent.max.x / aspect, -extent.min.x / aspect, extent.max.y, -extent.min.y) * 1.12
      camera.left = -half * aspect
      camera.right = half * aspect
      camera.top = half
      camera.bottom = -half
      if (direction) camera.zoom = 1
      camera.updateProjectionMatrix()
      controls.update()
      requestRender()
    }

    function showDock(show) {
      hasDock = show
      for (const dock of docks) dock.visible = show
      dockButton.textContent = show ? '隐藏底座' : '显示底座'
    }

    function select(view) {
      for (const button of root.querySelectorAll('[data-view]')) {
        button.setAttribute('aria-pressed', String(button.dataset.view === view))
      }
    }

    toolbar.addEventListener('click', event => {
      const button = event.target.closest('button')
      if (!button) return
      if (button === dockButton) {
        showDock(!hasDock)
        fit()
      } else if (button.dataset.zoom) {
        camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * Number(button.dataset.zoom)))
        camera.updateProjectionMatrix()
        controls.update()
        requestRender()
      } else {
        const view = button.dataset.view
        if (view === 'bottom' || view === 'home') showDock(view === 'home')
        select(view)
        fit(views[view])
      }
    })

    controls.addEventListener('change', requestRender)
    controls.addEventListener('start', () => select(''))
    canvas.addEventListener('webglcontextrestored', requestRender)
    observer = new ResizeObserver(() => fit())
    observer.observe(canvas)
    select('home')
    fit(views.home)
    if (context.isContextLost()) throw new Error('三维绘图上下文不可用')
    // Draw the first frame inside the failure boundary before handing control to the UI.
    cancelAnimationFrame(frame)
    frame = null
    renderer.render(scene, camera)
    return cleanup
  } catch (error) {
    cleanup()
    throw error
  }
}
