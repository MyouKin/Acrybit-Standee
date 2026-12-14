import { inverseQuad, unit, type Calibration, type Viewer } from './geometry'

const vertex = `#version 300 es
out vec2 uv;
void main(){
  vec2 pos=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(pos*2.-1.,0.,1.);
  uv=vec2(pos.x,1.-pos.y);
}`
const fragment = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform mat3 quad;
uniform vec2 scale,pan,flip,screenSize;
uniform vec3 eye,offset;
uniform vec4 lens,color,distortion;
uniform float level,depth,k3,angle;
in vec2 uv;
out vec4 pixel;
void main(){
  vec3 q=quad*vec3(uv,1.);
  vec2 p=q.xy/q.z-.5;
  p=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*p;
  p=p*scale*flip-pan;
  vec2 ray=p/lens.xy;
  if(level>1.5){
    vec2 s=p*screenSize;
    ray=(s+(s-eye.xy)*depth/eye.z-offset.xy)/max(10.,depth-offset.z);
  }
  float r2=dot(ray,ray);
  vec2 radial=ray*(1.+r2*(distortion.x+r2*(distortion.y+r2*k3)));
  vec2 t=vec2(2.*distortion.z*ray.x*ray.y+distortion.w*(r2+2.*ray.x*ray.x),
             distortion.z*(r2+2.*ray.y*ray.y)+2.*distortion.w*ray.x*ray.y);
  vec2 src=clamp((radial+t)*lens.xy+lens.zw,vec2(.001),vec2(.999));
  vec3 rgb=texture(image,src).rgb;
  rgb=pow(max(vec3(0.),(rgb-.5)*color.y+.5),vec3(1./color.z))*color.x;
  pixel=vec4(rgb*vec3(1.+color.w*.2,1.,1.-color.w*.2),1.);
}`

export type Source = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
export class Warp {
  canvas = document.createElement('canvas')
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private locals: Record<string, WebGLUniformLocation> = {}
  private texture: WebGLTexture
  private last?: Source
  private time = -1
  constructor() {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false })
    if (!gl) throw new Error('背景校正需要 WebGL 2')
    this.gl = gl
    const program = (this.program = gl.createProgram()!)
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, src)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)!)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program)!)
    gl.useProgram(program)
    this.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (const k of [
      'quad',
      'scale',
      'flip',
      'pan',
      'level',
      'depth',
      'eye',
      'offset',
      'screenSize',
      'lens',
      'color',
      'distortion',
      'k3',
      'angle',
    ]) {
      this.locals[k] = gl.getUniformLocation(program, k)!
    }
  }
  render(source: Source, w: number, h: number, c: Calibration, v: Viewer) {
    const gl = this.gl,
      u = this.locals
    const video = source instanceof HTMLVideoElement
    const a = video ? source.videoWidth : source.width,
      b = video ? source.videoHeight : source.height
    if (!a || !b || (video && source.readyState < 2)) return
    if (w !== this.canvas.width || h !== this.canvas.height) {
      this.canvas.width = w
      this.canvas.height = h
      gl.viewport(0, 0, w, h)
    }
    if (source !== this.last || (video && source.currentTime !== this.time)) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
      this.last = source
      this.time = video ? source.currentTime : -1
    }
    const m = inverseQuad(c.corners) || unit
    gl.uniformMatrix3fv(u.quad, false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])
    const aspect = a / b,
      rad = (c.rotation * Math.PI) / 180
    const rotated = Math.abs(Math.sin(rad)) > 0.705
    const r = (rotated ? h / w : w / h) / aspect
    const sx = c.level === 1 ? Math.min(r, 1) : 1,
      sy = c.level === 1 ? Math.min(1 / r, 1) : 1
    gl.uniform2f(u.scale, ((1 - c.cropX) * sx) / c.zoom, ((1 - c.cropY) * sy) / c.zoom)
    gl.uniform2f(u.flip, c.mirror ? -1 : 1, c.flip ? -1 : 1)
    gl.uniform2f(u.pan, c.panX, c.panY)
    gl.uniform1f(u.level, c.level)
    gl.uniform1f(u.angle, rad)
    gl.uniform1f(u.depth, c.depth)
    gl.uniform2f(u.screenSize, c.screenW, c.screenH)
    gl.uniform3f(u.eye, v.x, v.y, v.distance)
    gl.uniform3f(u.offset, c.offsetX, c.offsetY, c.offsetZ)
    const k = c.intrinsics,
      f = 0.5 / Math.tan((c.fov * Math.PI) / 360)
    if (k) gl.uniform4f(u.lens, k.fx / k.width, k.fy / k.height, k.cx / k.width, k.cy / k.height)
    else gl.uniform4f(u.lens, f, f * aspect, 0.5, 0.5)
    const [k1, k2, p1, p2, k3] = k?.distortion || [0, 0, 0, 0, 0]
    gl.uniform4f(u.distortion, k1, k2, p1, p2)
    gl.uniform1f(u.k3, k3)
    gl.uniform4f(u.color, c.brightness, c.contrast, c.gamma, c.warmth)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    return this.canvas
  }
  dispose() {
    this.gl.deleteTexture(this.texture)
    this.gl.deleteProgram(this.program)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
