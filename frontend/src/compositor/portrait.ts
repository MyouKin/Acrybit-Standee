import fragment from './portrait.frag?raw'
import { lookCode, looks, type Look } from './looks'

const vertex = `#version 300 es
out vec2 uv;
uniform vec4 crop;
void main(){
  vec2 v=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
  uv=crop.xy+vec2(v.x,1.-v.y)*crop.zw;
  gl_Position=vec4(v*2.-1.,0.,1.);
}`

function pipeline() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    premultipliedAlpha: true,
    depth: false,
    stencil: false,
  })
  if (!gl) throw new Error('WebGL 2')
  const program = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) || 'shader')
  gl.useProgram(program)
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const [style, strength, time, crop] = ['style', 'strength', 'time', 'crop'].map(n =>
    gl.getUniformLocation(program, n),
  )
  let w = 0,
    h = 0
  return {
    lost: () => gl.isContextLost(),
    upload(source: HTMLCanvasElement, blur: boolean) {
      if (gl.isContextLost()) throw new Error('context lost')
      const target = gl.TEXTURE_2D
      if (w !== source.width || h !== source.height) {
        w = source.width
        h = source.height
        gl.texImage2D(target, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
      } else gl.texSubImage2D(target, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source)
      gl.texParameteri(
        target,
        gl.TEXTURE_MAX_LEVEL,
        blur ? Math.min(6, Math.floor(Math.log2(Math.max(w, h)))) : 0,
      )
      if (blur) gl.generateMipmap(target)
    },
    draw(id: number, amount: number, seconds: number, thumbSpan = 0) {
      const width = thumbSpan ? 160 : w,
        height = thumbSpan ? 160 : h
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      gl.viewport(0, 0, width, height)
      if (thumbSpan) gl.uniform4f(crop, (1 - thumbSpan) / 2, 0.005, thumbSpan, (thumbSpan * w) / h)
      else gl.uniform4f(crop, 0, 0, 1, 1)
      gl.uniform1i(style, id)
      gl.uniform1f(strength, amount)
      gl.uniform1f(time, seconds)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return canvas
    },
    dispose() {
      gl.deleteProgram(program)
      gl.deleteTexture(texture)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
export class PortraitPass {
  private gpu?: ReturnType<typeof pipeline>
  private retryAt = 0
  private previews?: HTMLCanvasElement[]
  private sampled?: { source: HTMLCanvasElement; bust: boolean }
  constructor(private warn: (message: string) => void) {}
  subscribe(targets: HTMLCanvasElement[]) {
    this.previews = targets
    this.sampled = undefined
    return () => {
      if (this.previews === targets) this.previews = this.sampled = undefined
    }
  }
  apply(source: HTMLCanvasElement, look: Look, now: number, compare: boolean, bust = false) {
    const id = compare || !look.strength ? 0 : lookCode[look.id]
    // VRM changes cameras in-place. A bust and a full-length portrait can share a canvas.
    const sample = this.previews && (source !== this.sampled?.source || bust !== this.sampled.bust)
    if (now < this.retryAt || (!sample && !id)) return source
    try {
      const gpu = (this.gpu ??= pipeline())
      gpu.upload(source, !!sample || (id !== lookCode.crt && id !== lookCode.noir))
      if (sample) {
        this.previews!.forEach((canvas, i) => {
          const code = lookCode[looks[i].id]
          const g = canvas.getContext('2d')!
          g.clearRect(0, 0, canvas.width, canvas.height)
          g.drawImage(gpu.draw(code, code ? 1 : 0, 0, bust ? 0.94 : 0.51), 0, 0)
        })
        this.sampled = { source, bust }
      }
      this.retryAt = 0
      return id > 0 ? gpu.draw(id, look.strength * 0.01, look.motion ? now * 0.001 : 0) : source
    } catch (error) {
      // Android can reclaim WebGL contexts while the WebView is backgrounded.
      // Keep the picker subscribed, but avoid creating a context on every frame.
      const lost = this.gpu?.lost()
      this.retryAt = lost ? now + 1500 : Infinity
      this.gpu?.dispose()
      this.gpu = this.sampled = undefined
      if (!lost) {
        console.warn('Portrait filter unavailable', error)
        this.warn('滤镜需要 WebGL 2，已保留原画')
      }
      return source
    }
  }
  dispose() {
    this.gpu?.dispose()
    this.gpu = undefined
    this.previews = this.sampled = undefined
  }
}
