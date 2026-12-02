/**
 * WebGL2 compositor. Every animation frame:
 *   1. upload the camera frame (or the frame the latest masks belong to), masks, depth
 *   2. update the background model (masked running average / clean plate)
 *   3. composite all objects + effects into an offscreen texture (image space)
 *   4. draw it to the canvas (mirror, split view, tone mapping)
 */
import { GLOW_ID, METAL_F0, STYLE_ID, TRANSITION, type Effect, type Metal, type Style, type GlowStyle } from '../effects'
import { parseColor } from '../color'
import { isLocal, live, type ObjLive } from '../live'
import { metrics } from '../metrics'
import { runtime } from '../runtime'
import { sceneNow, useScene, WORLD_ID } from '../scene'
import { useSettings, type DevView } from '../settings'
import { vision } from '../vision'
import { fbo, Program, quad, tex2d, texArray, type GL } from './gl'
import { BG_FS, COMP_FS, FINAL_FS, MAX_OBJ, MAX_SCENE, SNAP_FS, VS } from './shaders'

const SNAP_W = 1280
const SNAP_H = 720
const SNAP_LAYERS = 8
const BG_MAX_W = 1280

const VIEW_ID: Record<DevView, number> = { final: 0, source: 1, masks: 2, depth: 3, normals: 4, background: 5, hands: 6, stages: 7 }
const FIRE_COLOR: Record<string, number> = { natural: 0, orange: 0, red: 0, blue: 1, green: 2, purple: 3 }

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const ease = (x: number) => { x = clamp01(x); return x * x * (3 - 2 * x) }
const easeOutBack = (x: number) => { x = clamp01(x); const c = 1.4; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2 }

interface ObjUniforms {
  n: number
  ids: string[]
  layer: Int32Array
  maskOff: Float32Array
  box: Float32Array
  geo: Float32Array
  hide: Float32Array
  surf: Float32Array
  surfC: Float32Array
  fire: Float32Array
  glow: Float32Array
  glowC: Float32Array
  mean: Float32Array
  snap: Float32Array
  warpA: Float32Array
  warpB: Float32Array
  extra: Float32Array
  inval: Float32Array
}

function newUniforms(): ObjUniforms {
  const v4 = () => new Float32Array(MAX_OBJ * 4)
  return {
    n: 0, ids: [], layer: new Int32Array(MAX_OBJ), maskOff: new Float32Array(MAX_OBJ * 2), box: v4(), geo: v4(), hide: v4(),
    surf: v4(), surfC: v4(), fire: v4(), glow: v4(), glowC: v4(), mean: v4(), snap: v4(), warpA: v4(), warpB: v4(),
    extra: v4(), inval: new Float32Array(MAX_OBJ),
  }
}

export class Renderer {
  readonly gl: GL
  private vao: WebGLVertexArrayObject
  private comp: Program
  private bgProg: Program
  private snapProg: Program
  private final: Program
  private frameTex: WebGLTexture | null = null
  private frameW = 0
  private frameH = 0
  private compTex: WebGLTexture | null = null
  private compFbo: WebGLFramebuffer | null = null
  private bgTex: WebGLTexture[] = []
  private bgFbo: WebGLFramebuffer[] = []
  private bgW = 0
  private bgH = 0
  private bgIdx = 0
  private bgMode = 0 // 1 capture clean plate next frame, 2 clear
  private calibrated = false
  private masksTex: WebGLTexture | null = null
  private masksW = 0
  private masksH = 0
  private masksVersion = -1
  private depthTex: WebGLTexture
  private depthW = 0
  private depthH = 0
  private depthVersion = -1
  private snapsTex: WebGLTexture
  private snapFbos: WebGLFramebuffer[] = []
  private snapSlots = new Map<string, number>() // effectId -> layer
  private dummyArray: WebGLTexture
  private personTex: WebGLTexture
  private personW = 0
  private personH = 0
  private personVersion = -1
  private sceneN = 0
  private sceneU = new Float32Array(MAX_SCENE * 4)
  private sceneXf = new Float32Array(MAX_SCENE * 4)
  private sceneReady = new Map<string, number>() // effectId -> sceneNow() when its layer first appeared
  private u = newUniforms()
  private inval = new Map<string, number>()
  private vel = new Map<string, { x: number; y: number; t: number; vx: number; vy: number }>()
  private lastFrameKey = -2
  private synced = false
  private effectWaiters: { t0: number; cb: (ms: number) => void }[] = []
  private lastGc = 0
  /** the image currently used as "the camera" (for recorder/screenshot "before" shots) */
  source: HTMLVideoElement | ImageBitmap | null = null
  gpuName = ''

  readonly canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance', desynchronized: true })
    if (!gl) throw new Error('WebGL2 is not available in this browser')
    this.gl = gl
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    this.gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER))
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    this.vao = quad(gl)
    this.comp = new Program(gl, VS, COMP_FS, 'composite')
    this.bgProg = new Program(gl, VS, BG_FS, 'background')
    this.snapProg = new Program(gl, VS, SNAP_FS, 'snapshot')
    this.final = new Program(gl, VS, FINAL_FS, 'final')
    this.depthTex = tex2d(gl, 4, 4, { internal: gl.R8 })
    this.snapsTex = texArray(gl, SNAP_W, SNAP_H, SNAP_LAYERS, gl.RGBA8, true)
    for (let i = 0; i < SNAP_LAYERS; i++) this.snapFbos.push(fbo(gl, this.snapsTex, i))
    this.dummyArray = texArray(gl, 4, 4, 1, gl.R8, false)
    this.personTex = tex2d(gl, 4, 4, { internal: gl.R8 })
    this.clearSnaps()
    this.installRuntime()
  }

  /* ------------------------------------------------------------------ resources */
  private ensureFrame(w: number, h: number) {
    const gl = this.gl
    if (w === this.frameW && h === this.frameH && this.frameTex) return
    if (this.frameTex) gl.deleteTexture(this.frameTex)
    if (this.compTex) gl.deleteTexture(this.compTex)
    if (this.compFbo) gl.deleteFramebuffer(this.compFbo)
    this.frameW = w
    this.frameH = h
    this.frameTex = tex2d(gl, w, h, { mips: true })
    this.compTex = tex2d(gl, w, h)
    this.compFbo = fbo(gl, this.compTex)
    this.canvas.width = w
    this.canvas.height = h
    const bw = Math.min(BG_MAX_W, w)
    const bh = Math.round((h / w) * bw)
    if (bw !== this.bgW || bh !== this.bgH) {
      this.bgTex.forEach((t) => gl.deleteTexture(t))
      this.bgFbo.forEach((f) => gl.deleteFramebuffer(f))
      this.bgTex = [tex2d(gl, bw, bh, { mips: true }), tex2d(gl, bw, bh, { mips: true })]
      this.bgFbo = this.bgTex.map((t) => fbo(gl, t))
      this.bgW = bw
      this.bgH = bh
      this.bgMode = 2
      this.calibrated = false
      live.backgroundReady = false
    }
  }

  private clearSnaps() {
    const gl = this.gl
    for (const f of this.snapFbos) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private uploadMasks() {
    const gl = this.gl
    if (live.masksVersion === this.masksVersion || !live.maskW) return
    this.masksVersion = live.masksVersion
    const W = live.maskW, H = live.maskH
    if (W !== this.masksW || H !== this.masksH || !this.masksTex) {
      if (this.masksTex) gl.deleteTexture(this.masksTex)
      this.masksTex = texArray(gl, W, H, MAX_OBJ, gl.R8, true)
      this.masksW = W
      this.masksH = H
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.masksTex)
    const now = performance.now()
    for (const [id, o] of live.objects) {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, o.layer, W, H, 1, gl.RED, gl.UNSIGNED_BYTE, o.mask)
      // velocity for latency compensation in live-video mode
      const c = o.info.centroid
      if (c) {
        const v = this.vel.get(id)
        if (v && now > v.t) {
          const dt = now - v.t
          const k = 0.5
          v.vx = v.vx * (1 - k) + ((c[0] - v.x) / dt) * k
          v.vy = v.vy * (1 - k) + ((c[1] - v.y) / dt) * k
          v.x = c[0]; v.y = c[1]; v.t = now
        } else this.vel.set(id, { x: c[0], y: c[1], t: now, vx: 0, vy: 0 })
      }
    }
    for (const id of [...this.vel.keys()]) if (!live.objects.has(id)) this.vel.delete(id)
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
  }

  private uploadDepth() {
    const gl = this.gl
    const d = live.depth
    if (!d || live.depthVersion === this.depthVersion) return
    this.depthVersion = live.depthVersion
    if (d.w !== this.depthW || d.h !== this.depthH) {
      gl.deleteTexture(this.depthTex)
      this.depthTex = tex2d(gl, d.w, d.h, { internal: gl.R8, mips: true })
      this.depthW = d.w
      this.depthH = d.h
    }
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, d.w, d.h, gl.RED, gl.UNSIGNED_BYTE, d.data)
    gl.generateMipmap(gl.TEXTURE_2D)
  }

  private uploadPerson() {
    const gl = this.gl
    const ps = live.person
    if (!ps || ps.version === this.personVersion) return
    this.personVersion = ps.version
    if (ps.w !== this.personW || ps.h !== this.personH) {
      gl.deleteTexture(this.personTex)
      this.personTex = tex2d(gl, ps.w, ps.h, { internal: gl.R8 })
      this.personW = ps.w
      this.personH = ps.h
    }
    gl.bindTexture(gl.TEXTURE_2D, this.personTex)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ps.w, ps.h, gl.RED, gl.UNSIGNED_BYTE, ps.mask)
  }

  /** Generated scene edits (owned by the `world` pseudo-object): newest MAX_SCENE ready layers, with a dissolve-in,
   * fade-out on undo, and a similarity transform that keeps "person" edits on the head as you move. */
  private buildScene() {
    const sc = useScene.getState()
    const t = sceneNow()
    const world = sc.objects[WORLD_ID]
    const active = (world?.paused ? [] : world?.effects ?? []).filter((e) => e.kind === 'scene' && e.params.status === 'ready' && this.snapSlots.has(e.id))
    const fading = (sc.fading[WORLD_ID] ?? []).filter((e) => e.kind === 'scene' && this.snapSlots.has(e.id) && t - (e.endingAt ?? 0) < 1)
    for (const e of active) if (!this.sceneReady.has(e.id)) this.sceneReady.set(e.id, t)
    for (const id of [...this.sceneReady.keys()]) if (!active.some((e) => e.id === id)) this.sceneReady.delete(id)
    const list = [...fading.map((e) => ({ e, amt: 1 - (t - (e.endingAt ?? 0)) / 0.8 })),
      ...active.map((e) => ({ e, amt: (t - this.sceneReady.get(e.id)!) / TRANSITION.scene }))].slice(-MAX_SCENE)
    const ps = live.person
    this.sceneN = list.length
    list.forEach(({ e, amt }, k) => {
      let xf = [1, 1, 0, 0]
      let vis = 1
      const ref = e.params.anchorBox
      if (e.params.anchor === 'person' && ref) {
        const cur = ps?.head
        if (!cur) vis = 0
        else {
          const s = Math.min(2.5, Math.max(0.4, (cur[3] - cur[1]) / Math.max(0.02, ref[3] - ref[1])))
          const c0 = [(ref[0] + ref[2]) / 2, (ref[1] + ref[3]) / 2], c1 = [(cur[0] + cur[2]) / 2, (cur[1] + cur[3]) / 2]
          xf = [1 / s, 1 / s, c0[0] - c1[0] / s, c0[1] - c1[1] / s]
        }
      }
      this.sceneU.set([this.snapSlots.get(e.id)!, clamp01(amt) * vis, e.params.anchor === 'person' ? 1 : 0, 0], k * 4)
      this.sceneXf.set(xf, k * 4)
    })
  }

  /** Un-mirrored JPEG of what is on screen right now (camera + all current effects), for generative scene edits. */
  async captureFrame(maxW: number): Promise<{ image: string; w: number; h: number } | null> {
    if (!this.canvas.width) return null
    const sc = Math.min(1, maxW / this.canvas.width)
    const w = Math.round(this.canvas.width * sc), h = Math.round(this.canvas.height * sc)
    const cv = new OffscreenCanvas(w, h)
    const ctx = cv.getContext('2d')!
    if (useSettings.getState().mirror) {
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(this.canvas, 0, 0, w, h)
    return { image: await blobToB64(await cv.convertToBlob({ type: 'image/jpeg', quality: 0.9 })), w, h }
  }

  /* ------------------------------------------------------------------ public API */
  calibrateBackground() {
    this.bgMode = 1
  }

  resetBackground() {
    this.bgMode = 2
    this.calibrated = false
    live.backgroundReady = false
  }

  markNewObject(id: string) {
    this.inval.set(id, 6)
  }

  /** Decide which image is "the camera" this frame. Masks belong to `live.tracksFrameId`; when the backend keeps up
   * we display exactly that frame so masks and pixels are perfectly aligned (adds ~1 RTT of latency). */
  private pickSource(video: HTMLVideoElement): HTMLVideoElement | ImageBitmap {
    const s = useSettings.getState()
    const enter = 8, leave = 5
    const fps = live.fps.tracks
    const want = !s.lowLatency && live.objects.size > 0 && (this.synced ? fps >= leave : fps >= enter)
    const bmp = want ? vision.frameFor(live.tracksFrameId) : null
    this.synced = !!bmp
    live.displayFrameId = bmp ? live.tracksFrameId : live.sentFrameId
    return bmp ?? video
  }

  render(video: HTMLVideoElement | null) {
    const t0 = performance.now()
    const gl = this.gl
    if (!video || video.readyState < 2 || !video.videoWidth) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.clearColor(0.04, 0.04, 0.05, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      return
    }
    const src = this.pickSource(video)
    this.source = src
    const w = src instanceof HTMLVideoElement ? src.videoWidth : src.width
    const h = src instanceof HTMLVideoElement ? src.videoHeight : src.height
    this.ensureFrame(w, h)
    const key = src instanceof HTMLVideoElement ? -1 : live.tracksFrameId
    gl.bindTexture(gl.TEXTURE_2D, this.frameTex)
    if (key === -1 || key !== this.lastFrameKey) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src)
      gl.generateMipmap(gl.TEXTURE_2D)
    }
    this.lastFrameKey = key
    this.uploadMasks()
    this.uploadDepth()
    this.uploadPerson()
    this.buildUniforms()
    this.buildScene()

    gl.bindVertexArray(this.vao)
    gl.disable(gl.BLEND)

    // ---- background model
    const prev = this.bgIdx, next = 1 - this.bgIdx
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bgFbo[next])
    gl.viewport(0, 0, this.bgW, this.bgH)
    const bp = this.bgProg.use()
    this.bindCommon(bp)
    bp.v2('uFlip', 0, 0)
    this.bindTex(0, gl.TEXTURE_2D, this.frameTex!)
    bp.i('uFrame', 0)
    this.bindTex(1, gl.TEXTURE_2D, this.bgTex[prev])
    bp.i('uPrev', 1)
    bp.f('uMode', this.bgMode)
    bp.f('uCalibrated', this.calibrated ? 1 : 0)
    gl.uniform1fv(bp.loc('uInval'), this.u.inval)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    this.bgIdx = next
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex[next])
    gl.generateMipmap(gl.TEXTURE_2D)
    if (this.bgMode === 1) {
      this.calibrated = true
      live.backgroundReady = true
      live.backgroundCalibratedAt = Date.now()
    }
    this.bgMode = 0

    // ---- composite
    const s = useSettings.getState()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.compFbo)
    gl.viewport(0, 0, w, h)
    const cp = this.comp.use()
    this.bindCommon(cp)
    cp.v2('uFlip', 0, 0)
    this.bindTex(0, gl.TEXTURE_2D, this.frameTex!)
    cp.i('uFrame', 0)
    this.bindTex(1, gl.TEXTURE_2D, this.bgTex[this.bgIdx])
    cp.i('uBg', 1)
    this.bindTex(2, gl.TEXTURE_2D, this.depthTex)
    cp.i('uDepth', 2)
    this.bindTex(4, gl.TEXTURE_2D_ARRAY, this.snapsTex)
    cp.i('uSnaps', 4)
    this.bindTex(5, gl.TEXTURE_2D, this.personTex)
    cp.i('uPerson', 5)
    cp.f('uHasPerson', live.person && this.personW ? 1 : 0)
    cp.i('uSceneN', this.sceneN)
    cp.v4a('uScene', this.sceneU)
    cp.v4a('uSceneXf', this.sceneXf)
    cp.v2('uRes', w, h)
    cp.f('uTime', (performance.now() / 1000) % 3600)
    cp.i('uView', s.devMode ? VIEW_ID[s.devView] : 0)
    const c = s.compare
    cp.v4('uCmp', +c.naiveColor, +c.flatMetal, +c.hardMask, +c.naiveRemoval)
    cp.v4('uFlags', +c.noDepth, live.depth ? 1 : 0, this.calibrated ? 1 : 0, 1)
    const u = this.u
    cp.v4a('uHide', u.hide); cp.v4a('uSurf', u.surf); cp.v4a('uSurfC', u.surfC); cp.v4a('uFire', u.fire)
    cp.v4a('uGlow', u.glow); cp.v4a('uGlowC', u.glowC); cp.v4a('uMean', u.mean); cp.v4a('uSnap', u.snap)
    cp.v4a('uWarpA', u.warpA); cp.v4a('uWarpB', u.warpB); cp.v4a('uExtra', u.extra)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    // ---- to screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    const fp = this.final.use()
    fp.v2('uFlip', s.mirror ? 1 : 0, 1)
    this.bindTex(0, gl.TEXTURE_2D, this.compTex!)
    fp.i('uComp', 0)
    this.bindTex(1, gl.TEXTURE_2D, this.frameTex!)
    fp.i('uFrame', 1)
    fp.f('uSplit', s.splitView ? 0.5 : 0)
    fp.f('uGrade', s.devMode && s.devView !== 'final' ? 0 : 1)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)

    const now = performance.now()
    metrics.renderMs = metrics.renderMs * 0.9 + (now - t0) * 0.1
    if (this.effectWaiters.length) {
      for (const wtr of this.effectWaiters) wtr.cb(now - wtr.t0)
      this.effectWaiters = []
    }
    if (now - this.lastGc > 2000) {
      this.lastGc = now
      this.gcSnaps()
    }
  }

  private bindTex(unit: number, target: number, t: WebGLTexture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit)
    this.gl.bindTexture(target, t)
  }

  /** Uniforms shared by the composite / background / snapshot programs (masks, geometry, hands). */
  private bindCommon(p: Program) {
    const gl = this.gl
    const u = this.u
    this.bindTex(3, gl.TEXTURE_2D_ARRAY, this.masksTex ?? this.dummyArray)
    p.i('uMasks', 3)
    p.i('uN', this.masksTex ? u.n : 0)
    p.v2('uMaskRes', this.masksW || 1, this.masksH || 1)
    p.ia('uLayer', u.layer)
    p.v2a('uMaskOff', u.maskOff)
    p.v4a('uBox', u.box)
    p.v4a('uGeo', u.geo)
    p.f('uAspect', this.frameW / Math.max(1, this.frameH))
    const hands = live.hands.hands
    const ha = new Float32Array(21 * 4)
    const hb = new Float32Array([1, 1, 0, 0, 1, 1, 0, 0])
    for (let h = 0; h < Math.min(2, hands.length); h++) {
      let x0 = 1, y0 = 1, x1 = 0, y1 = 0
      hands[h].forEach(([x, y], k) => {
        ha[k * 4 + h * 2] = x
        ha[k * 4 + h * 2 + 1] = y
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
      })
      hb.set([x0, y0, x1, y1], h * 4)
    }
    p.v4a('uHandA', ha)
    p.v4a('uHandBox', hb)
  }

  /* ------------------------------------------------------------------ scene -> uniforms */
  private buildUniforms() {
    const sc = useScene.getState()
    const t = sceneNow()
    const now = performance.now()
    const u = this.u
    const objs: [string, ObjLive][] = [...live.objects.entries()]
    objs.sort((a, b) => (a[1].info.depth ?? 0.5) - (b[1].info.depth ?? 0.5))
    u.n = Math.min(MAX_OBJ, objs.length)
    u.ids = []
    const pointedId = live.hands.targetId
    const flash = sc.selectFlash
    for (let i = 0; i < MAX_OBJ; i++) {
      const v4 = i * 4
      for (const arr of [u.box, u.geo, u.hide, u.surf, u.surfC, u.fire, u.glow, u.glowC, u.mean, u.warpA, u.warpB, u.extra]) arr.fill(0, v4, v4 + 4)
      u.snap.set([-1, 0, -1, 0], v4)
      u.geo[v4 + 3] = 1
      u.warpA.set([1, 0, 0, 0], v4)
      u.warpB.set([0, 1, 0, 0], v4)
      u.inval[i] = 0
      u.maskOff[i * 2] = u.maskOff[i * 2 + 1] = 0
      if (i >= u.n) continue
      const [id, o] = objs[i]
      u.ids.push(id)
      u.layer[i] = o.layer
      u.box.set(o.box, v4)
      const objH = Math.max(0.02, o.box[3] - o.box[1])
      u.geo.set([o.anchor[0], o.anchor[1], 0, 1], v4)
      const mc = o.info.meanColor ?? [0.5, 0.5, 0.5]
      const pose = o.info.pose
      const aspect = this.frameW / Math.max(1, this.frameH)
      const angle = pose ? Math.atan2(pose[1][0] / aspect, pose[0][0]) : 0
      u.mean.set([mc[0], mc[1], mc[2], angle], v4)
      u.extra[v4 + 3] = 1
      const iv = this.inval.get(id)
      if (iv) {
        u.inval[i] = 1
        if (iv <= 1) this.inval.delete(id)
        else this.inval.set(id, iv - 1)
      }
      if (!this.synced && !isLocal(id)) {
        const v = this.vel.get(id)
        if (v) {
          const dt = Math.min(160, now - v.t + live.rttMs * 0.5)
          const ox = Math.max(-0.08, Math.min(0.08, v.vx * dt)), oy = Math.max(-0.08, Math.min(0.08, v.vy * dt))
          u.maskOff[i * 2] = ox
          u.maskOff[i * 2 + 1] = oy
          u.box[v4] += ox; u.box[v4 + 2] += ox; u.box[v4 + 1] += oy; u.box[v4 + 3] += oy
          u.geo[v4] += ox; u.geo[v4 + 1] += oy
        }
      }

      // outline: selection flash / pointing target
      let outline = 0
      if (flash && flash.id === id) outline = Math.max(0, 1 - (t - flash.t) / 1.6) ** 0.7
      if (pointedId === id) outline = Math.max(outline, live.hands.dwell * 0.75)
      u.glow[v4 + 3] = outline

      const so = sc.objects[id]
      if (!so || so.paused) continue
      const active = so.effects
      const fading = (sc.fading[id] ?? []).filter((e) => t - (e.endingAt ?? 0) < 2)
      const pick = (pred: (e: Effect) => boolean) => active.find(pred) ?? null
      const pickFade = (pred: (e: Effect) => boolean) => fading.filter(pred).sort((a, b) => (b.endingAt ?? 0) - (a.endingAt ?? 0))[0] ?? null
      const st = (e: Effect, dur: number) => e.endingAt !== undefined
        ? { pr: 1, amt: 1 - clamp01((t - e.endingAt) / dur), fading: true }
        : { pr: clamp01((t - e.startedAt) / dur), amt: 1, fading: false }

      // --- surface
      const isSurf = (e: Effect) => ['color', 'material', 'stylize', 'glass', 'generate'].includes(e.kind)
      let surf = pick(isSurf)
      let surfState = surf ? st(surf, TRANSITION.surface) : null
      if (!surf) {
        surf = pickFade(isSurf)
        if (surf) surfState = st(surf, TRANSITION.surface * 0.7)
      }
      if (surf && surfState && surfState.amt > 0) {
        const p = surf.params
        u.surf[v4 + 1] = surfState.pr
        u.surfC[v4 + 3] = surfState.amt
        if (surf.kind === 'color') {
          const col = p.color === 'grayscale' || p.color === 'rainbow' ? [1, 1, 1] : parseColor(p.color) ?? [1, 0, 0]
          u.surf.set([1, surfState.pr, p.saturation ?? 1, p.color === 'grayscale' ? 1 : p.color === 'rainbow' ? 2 : 0], v4)
          u.surfC.set([col[0], col[1], col[2], surfState.amt], v4)
        } else if (surf.kind === 'material') {
          const m = (p.material ?? 'gold') as Metal
          const f0 = (p.tint ? parseColor(p.tint) : null) ?? METAL_F0[m] ?? METAL_F0.metal
          u.surf.set([2, surfState.pr, m === 'chrome' || m === 'silver' ? 1 : 0, 0], v4)
          u.surfC.set([f0[0], f0[1], f0[2], surfState.amt], v4)
        } else if (surf.kind === 'stylize') {
          u.surf.set([3, surfState.pr, STYLE_ID[(p.style as Style) ?? 'cartoon'] ?? 1, 0], v4)
        } else if (surf.kind === 'glass') {
          const tint = parseColor(p.tint ?? '#dfefff') ?? [0.88, 0.94, 1]
          u.surf.set([4, surfState.pr, p.amount ?? 0.85, 0], v4)
          u.surfC.set([tint[0], tint[1], tint[2], surfState.amt], v4)
        } else if (surf.kind === 'generate') {
          const layer = this.snapSlots.get(surf.id)
          if (p.status === 'ready' && layer !== undefined) {
            u.snap[v4 + 2] = layer
            u.snap[v4 + 3] = surfState.fading ? surfState.amt : ease(clamp01((t - surf.startedAt) / 1.4))
            u.hide[v4 + 2] = 1
            if (p.spritePose && pose) {
              const W = mul3(to3(p.spritePose), inv3(to3(pose)))
              u.warpA.set([W[0], W[1], W[2], 0], v4)
              u.warpB.set([W[3], W[4], W[5], 0], v4)
            }
          } else if (p.status === 'pending') {
            // gentle shimmer while the edit is being generated
            u.glow.set([0.5 + 0.2 * Math.sin(t * 4), GLOW_ID.aura, 0.7, outline], v4)
            u.glowC.set([0.75, 0.65, 1.0, 0], v4)
          }
        }
      }

      // --- removal
      const rem = pick((e) => e.kind === 'remove') ?? pickFade((e) => e.kind === 'remove')
      if (rem) {
        const s = st(rem, TRANSITION.remove)
        const d = s.fading ? s.amt : ease(s.pr)
        u.hide[v4] = d
        u.hide[v4 + 1] = d
      }

      // --- levitation
      const lev = pick((e) => e.kind === 'levitate') ?? pickFade((e) => e.kind === 'levitate')
      let lift = 0
      if (lev) {
        const s = st(lev, TRANSITION.move)
        const target = lev.params.height ?? 0.4
        const from = lev.params.amount ?? 0
        const hgt = s.fading ? target * ease(s.amt) : from + (target - from) * ease(s.pr)
        const bob = Math.sin(t * 1.7 + i * 1.3) * 0.05 * Math.min(1, hgt * 3)
        lift = Math.max(0, (hgt + bob) * objH)
        u.extra[v4] = Math.max(0, hgt + bob)
      }
      // --- resize
      const rs = pick((e) => e.kind === 'resize') ?? pickFade((e) => e.kind === 'resize')
      let scale = 1
      if (rs) {
        const s = st(rs, TRANSITION.move)
        const target = rs.params.scale ?? 1
        const from = rs.params.amount ?? 1
        scale = s.fading ? 1 + (target - 1) * ease(s.amt) : from + (target - from) * easeOutBack(s.pr)
        scale = Math.max(0.1, scale)
      }
      u.geo[v4 + 2] = lift
      u.geo[v4 + 3] = scale
      if (lift > 0.0005 || Math.abs(scale - 1) > 0.003) u.hide[v4 + 2] = 1

      // --- freeze
      const fz = pick((e) => e.kind === 'freeze') ?? pickFade((e) => e.kind === 'freeze')
      if (fz) {
        const layer = this.snapSlots.get(fz.id)
        const s = st(fz, TRANSITION.freeze)
        if (layer !== undefined) {
          u.snap[v4] = layer
          u.snap[v4 + 1] = s.fading ? s.amt : 1
          u.hide[v4 + 2] = s.fading ? s.amt : 1
        }
        if (!s.fading) u.glowC[v4 + 3] = Math.max(0, 1 - (t - fz.startedAt) / TRANSITION.freeze)
      }

      // --- fire
      const fire = pick((e) => e.kind === 'fire') ?? pickFade((e) => e.kind === 'fire')
      if (fire) {
        const s = st(fire, TRANSITION.fire)
        u.fire.set([s.fading ? s.amt * s.amt : ease(s.pr), fire.params.intensity ?? 1, FIRE_COLOR[fire.params.color ?? 'natural'] ?? 0, fire.params.smoke ? 1 : 0], v4)
      }

      // --- glow
      const glow = pick((e) => e.kind === 'glow') ?? pickFade((e) => e.kind === 'glow')
      if (glow) {
        const s = st(glow, TRANSITION.glow)
        const col = parseColor(glow.params.color ?? '#ffd27a') ?? [1, 0.82, 0.48]
        u.glow.set([s.fading ? s.amt : ease(s.pr), GLOW_ID[(glow.params.style as GlowStyle) ?? 'glow'] ?? 1, glow.params.intensity ?? 1, outline], v4)
        u.glowC.set([col[0], col[1], col[2], u.glowC[v4 + 3]], v4)
      }
    }
  }

  /* ------------------------------------------------------------------ snapshots (freeze / sprites) */
  private allocSnap(effectId: string): number {
    const used = new Set(this.snapSlots.values())
    for (let i = 0; i < SNAP_LAYERS; i++) if (!used.has(i)) {
      this.snapSlots.set(effectId, i)
      return i
    }
    // evict the oldest slot that is not on screen
    const visible = this.referencedEffects(false)
    for (const [eid, layer] of this.snapSlots) {
      if (!visible.has(eid)) {
        this.snapSlots.delete(eid)
        this.snapSlots.set(effectId, layer)
        return layer
      }
    }
    return -1
  }

  private referencedEffects(includeHistory: boolean): Set<string> {
    const sc = useScene.getState()
    const ids = new Set<string>()
    for (const o of Object.values(sc.objects)) o.effects.forEach((e) => ids.add(e.id))
    for (const list of Object.values(sc.fading)) list.forEach((e) => ids.add(e.id))
    if (includeHistory) for (const snap of [...sc.past, ...sc.future]) for (const o of Object.values(snap)) o.effects.forEach((e) => ids.add(e.id))
    return ids
  }

  private gcSnaps() {
    const keep = this.referencedEffects(true)
    for (const eid of [...this.snapSlots.keys()]) if (!keep.has(eid)) this.snapSlots.delete(eid)
  }

  private captureFreeze(objId: string, effectId: string): boolean {
    const gl = this.gl
    const idx = this.u.ids.indexOf(objId)
    if (idx < 0 || !this.compTex || !this.masksTex) return false
    const layer = this.allocSnap(effectId)
    if (layer < 0) return false
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.snapFbos[layer])
    gl.viewport(0, 0, SNAP_W, SNAP_H)
    gl.bindVertexArray(this.vao)
    const p = this.snapProg.use()
    this.bindCommon(p)
    p.v2('uFlip', 0, 0)
    this.bindTex(0, gl.TEXTURE_2D, this.compTex)
    p.i('uComp', 0)
    p.i('uObj', idx)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.snapsTex)
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    gl.bindVertexArray(null)
    return true
  }

  private async setSprite(effectId: string, png: string, box: [number, number, number, number]): Promise<boolean> {
    const img = new Image()
    img.src = `data:image/png;base64,${png}`
    await img.decode()
    const cv = new OffscreenCanvas(SNAP_W, SNAP_H)
    const ctx = cv.getContext('2d')!
    ctx.drawImage(img, box[0] * SNAP_W, box[1] * SNAP_H, (box[2] - box[0]) * SNAP_W, (box[3] - box[1]) * SNAP_H)
    const layer = this.allocSnap(effectId)
    if (layer < 0) return false
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.snapsTex)
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, SNAP_W, SNAP_H, 1, gl.RGBA, gl.UNSIGNED_BYTE, cv)
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    return true
  }

  /** RGBA crop of the physical object (raw camera pixels × matte) for generative editing. */
  async captureObject(objId: string): Promise<{ image: string; box: [number, number, number, number] } | null> {
    const o = live.objects.get(objId)
    const src = this.source
    if (!o || !src || !o.info.bbox) return null
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height
    const [x0, y0, x1, y1] = o.info.bbox
    const pad = 0.12
    const bx0 = clamp01(x0 - (x1 - x0) * pad), by0 = clamp01(y0 - (y1 - y0) * pad)
    const bx1 = clamp01(x1 + (x1 - x0) * pad), by1 = clamp01(y1 + (y1 - y0) * pad)
    const pw = (bx1 - bx0) * sw, ph = (by1 - by0) * sh
    const sc = Math.min(1, 512 / Math.max(pw, ph))
    const cw = Math.max(8, Math.round(pw * sc)), ch = Math.max(8, Math.round(ph * sc))
    const cv = new OffscreenCanvas(cw, ch)
    const ctx = cv.getContext('2d')!
    ctx.drawImage(src, bx0 * sw, by0 * sh, pw, ph, 0, 0, cw, ch)
    const img = ctx.getImageData(0, 0, cw, ch)
    const W = live.maskW, H = live.maskH
    for (let y = 0; y < ch; y++) {
      const my = Math.min(H - 1, Math.floor((by0 + (y / ch) * (by1 - by0)) * H))
      for (let x = 0; x < cw; x++) {
        const mx = Math.min(W - 1, Math.floor((bx0 + (x / cw) * (bx1 - bx0)) * W))
        img.data[(y * cw + x) * 4 + 3] = o.mask[my * W + mx]
      }
    }
    ctx.putImageData(img, 0, 0)
    const blob = await cv.convertToBlob({ type: 'image/png' })
    return { image: await blobToB64(blob), box: [bx0, by0, bx1, by1] }
  }

  /** small square-ish thumbnail of an object from the current camera image */
  thumbnail(objId: string): string | null {
    const o = live.objects.get(objId)
    const src = this.source
    if (!o || !src || !o.info.bbox) return null
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height
    const [x0, y0, x1, y1] = o.info.bbox
    const cx = ((x0 + x1) / 2) * sw, cy = ((y0 + y1) / 2) * sh
    const side = Math.max((x1 - x0) * sw, (y1 - y0) * sh) * 1.25
    const c = document.createElement('canvas')
    c.width = c.height = 96
    const ctx = c.getContext('2d')!
    ctx.drawImage(src, cx - side / 2, cy - side / 2, side, side, 0, 0, 96, 96)
    return c.toDataURL('image/jpeg', 0.8)
  }

  async snapshotJpeg(maxW: number): Promise<string | null> {
    if (!this.canvas.width) return null
    const sc = Math.min(1, maxW / this.canvas.width)
    const cv = new OffscreenCanvas(Math.round(this.canvas.width * sc), Math.round(this.canvas.height * sc))
    cv.getContext('2d')!.drawImage(this.canvas, 0, 0, cv.width, cv.height)
    return blobToB64(await cv.convertToBlob({ type: 'image/jpeg', quality: 0.7 }))
  }

  private installRuntime() {
    runtime.captureFreeze = (o, e) => this.captureFreeze(o, e)
    runtime.captureObject = (o) => this.captureObject(o)
    runtime.setSprite = (e, png, box) => this.setSprite(e, png, box)
    runtime.snapshotJpeg = (w) => this.snapshotJpeg(w)
    runtime.markEffect = (t0, cb) => this.effectWaiters.push({ t0, cb })
    runtime.captureFrame = (w) => this.captureFrame(w)
    runtime.source = () => this.source
  }

  get isSynced() {
    return this.synced
  }
}

function to3(p: [number[], number[]] | number[][]): number[] {
  return [p[0][0], p[0][1], p[0][2], p[1][0], p[1][1], p[1][2], 0, 0, 1]
}
function mul3(a: number[], b: number[]): number[] {
  const r = new Array(9).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
  return r
}
function inv3(m: number[]): number[] {
  // affine inverse
  const [a, b, c, d, e, f] = m
  const det = a * e - b * d || 1e-9
  const ia = e / det, ib = -b / det, id = -d / det, ie = a / det
  return [ia, ib, -(ia * c + ib * f), id, ie, -(id * c + ie * f), 0, 0, 1]
}

async function blobToB64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(s)
}
