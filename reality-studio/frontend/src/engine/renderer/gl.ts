/** Minimal WebGL2 helpers. */
export type GL = WebGL2RenderingContext

export class Program {
  readonly prog: WebGLProgram
  private locs = new Map<string, WebGLUniformLocation | null>()
  private gl: GL
  constructor(gl: GL, vs: string, fs: string, name: string) {
    this.gl = gl
    const p = gl.createProgram()!
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs, name))
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs, name))
    gl.bindAttribLocation(p, 0, 'aPos')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name} link: ${gl.getProgramInfoLog(p)}`)
    this.prog = p
  }
  use() {
    this.gl.useProgram(this.prog)
    return this
  }
  loc(n: string) {
    if (!this.locs.has(n)) this.locs.set(n, this.gl.getUniformLocation(this.prog, n))
    return this.locs.get(n)!
  }
  i(n: string, v: number) { this.gl.uniform1i(this.loc(n), v) }
  f(n: string, v: number) { this.gl.uniform1f(this.loc(n), v) }
  v2(n: string, a: number, b: number) { this.gl.uniform2f(this.loc(n), a, b) }
  v4(n: string, a: number, b: number, c: number, d: number) { this.gl.uniform4f(this.loc(n), a, b, c, d) }
  v2a(n: string, a: Float32Array) { this.gl.uniform2fv(this.loc(n), a) }
  v4a(n: string, a: Float32Array) { this.gl.uniform4fv(this.loc(n), a) }
  ia(n: string, a: Int32Array) { this.gl.uniform1iv(this.loc(n), a) }
}

function compile(gl: GL, type: number, src: string, name: string) {
  const s = gl.createShader(type)!
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) ?? ''
    const lines = src.split('\n')
    const m = /ERROR: \d+:(\d+)/.exec(log)
    const ctx = m ? lines.slice(Math.max(0, +m[1] - 3), +m[1] + 2).join('\n') : ''
    throw new Error(`${name} ${type === gl.VERTEX_SHADER ? 'VS' : 'FS'}: ${log}\n${ctx}`)
  }
  return s
}

export function tex2d(gl: GL, w: number, h: number, opts: { internal?: number; format?: number; type?: number; mips?: boolean; filter?: number } = {}) {
  const t = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, t)
  const internal = opts.internal ?? gl.RGBA8
  if (opts.mips) {
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1
    gl.texStorage2D(gl.TEXTURE_2D, levels, internal, w, h)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  } else {
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, opts.filter ?? gl.LINEAR)
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, opts.filter ?? gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return t
}

export function texArray(gl: GL, w: number, h: number, layers: number, internal: number, mips: boolean) {
  const t = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, t)
  const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, internal, w, h, layers)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return t
}

export function fbo(gl: GL, tex: WebGLTexture, layer = -1) {
  const f = gl.createFramebuffer()!
  gl.bindFramebuffer(gl.FRAMEBUFFER, f)
  if (layer >= 0) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, layer)
  else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  return f
}

export function quad(gl: GL) {
  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const b = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, b)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(null)
  return vao
}
