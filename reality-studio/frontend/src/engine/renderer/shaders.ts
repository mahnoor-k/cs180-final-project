/**
 * GLSL (ES 3.00) for the compositor. All passes work in *image space*: uv (0,0) is the top-left of the camera image
 * (un-mirrored); mirroring happens only when the final image is drawn to the screen.
 *
 * Coordinate conventions
 *  - p:  output pixel in normalized image coords
 *  - q:  where that pixel samples the *physical* object (differs from p when an object is lifted or scaled)
 *  - masks are soft (0..1) alpha mattes from the tracker, stored in a mipmapped texture array so that
 *    textureLod(mask, uv, L) is a cheap Gaussian-ish blur / dilation of radius ~2^L mask pixels.
 */

export const MAX_OBJ = 8
export const MAX_SCENE = 4

export const VS = /* glsl */ `#version 300 es
in vec2 aPos;
uniform vec2 uFlip; // x: mirror horizontally, y: 1 = drawing to the screen (y down)
out vec2 vUv;
out vec2 vScreen;
void main() {
  vec2 uv = aPos * 0.5 + 0.5;
  vScreen = vec2(uv.x, 1.0 - uv.y);
  if (uFlip.y > 0.5) uv.y = 1.0 - uv.y;
  if (uFlip.x > 0.5) uv.x = 1.0 - uv.x;
  vUv = uv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
`

const COMMON = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int k = 0; k < 4; k++) { s += a * vnoise(p); p = r * p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 oklab(vec3 srgb) {
  vec3 c = toLin(srgb);
  vec3 lms = mat3(0.4122214708, 0.2119034982, 0.0883024619, 0.5363325363, 0.6806995451, 0.2817188376,
                  0.0514459929, 0.1073969566, 0.6299787005) * c;
  lms = pow(max(lms, 0.0), vec3(1.0 / 3.0));
  return mat3(0.2104542553, 1.9779984951, 0.0259040371, 0.7936177850, -2.4285922050, 0.7827717662,
              -0.0040720468, 0.4505937099, -0.8086757660) * lms;
}
vec3 fromOklab(vec3 lab) {
  vec3 lms = mat3(1.0, 1.0, 1.0, 0.3963377774, -0.1055613458, -0.0894841775, 0.2158037573, -0.0638541728, -1.2914855480) * lab;
  lms = lms * lms * lms;
  vec3 c = mat3(4.0767416621, -1.2684380046, -0.0041960863, -3.3077115913, 2.6097574011, -0.7034186147,
                0.2309699292, -0.3413193965, 1.7076147010) * lms;
  return toSrgb(c);
}
`

/* ------------------------------------------------------------------------------------------------------------ */
/* Shared object/mask/hand uniforms                                                                             */
/* ------------------------------------------------------------------------------------------------------------ */
const OBJ = /* glsl */ `
#define MAXO ${MAX_OBJ}
#define MAX_SCENE ${MAX_SCENE}
uniform sampler2DArray uMasks;
uniform int uN;
uniform vec2 uMaskRes;
uniform int uLayer[MAXO];
uniform vec2 uMaskOff[MAXO];   // latency compensation offset (live-video mode)
uniform vec4 uBox[MAXO];       // smoothed bbox x0 y0 x1 y1
uniform vec4 uGeo[MAXO];       // anchor.x, anchor.y, lift (normalized), scale
uniform vec4 uHandA[21];       // landmark k: hand0.xy, hand1.xy
uniform vec4 uHandBox[2];      // bbox per hand (x0,y0,x1,y1), x0 > x1 when absent
uniform float uAspect;

float maskAt(int i, vec2 p, float lod) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) return 0.0;
  return textureLod(uMasks, vec3(p - uMaskOff[i], float(uLayer[i])), lod).r;
}
/* object point seen at output position p (inverse of: p = A + s (x - A) - (0, lift)) */
vec2 xq(int i, vec2 p) {
  vec2 A = uGeo[i].xy;
  return A + (p + vec2(0.0, uGeo[i].z) - A) / uGeo[i].w;
}
bool displaced(int i) { return uGeo[i].z > 0.0005 || abs(uGeo[i].w - 1.0) > 0.003; }

float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}
vec2 hl(int k, int h) { return h == 0 ? uHandA[k].xy : uHandA[k].zw; }
/* Soft hand matte from MediaPipe landmarks: capsules along the bones + a filled palm. */
float handMask(vec2 p, float grow) {
  float best = 0.0;
  for (int h = 0; h < 2; h++) {
    vec4 bb = uHandBox[h];
    if (bb.x > bb.z) continue;
    float pad = (bb.w - bb.y + bb.z - bb.x) * 0.2 + grow;
    if (p.x < bb.x - pad || p.x > bb.z + pad || p.y < bb.y - pad || p.y > bb.w + pad) continue;
    vec2 P = p * vec2(uAspect, 1.0);
    #define L(k) (hl(k, h) * vec2(uAspect, 1.0))
    float palm = length(L(0) - L(9));
    float rf = palm * 0.2 + grow, rp = palm * 0.42 + grow;
    float d = 1e3;
    d = min(d, segDist(P, L(1), L(2)) - rf); d = min(d, segDist(P, L(2), L(3)) - rf); d = min(d, segDist(P, L(3), L(4)) - rf * 0.95);
    d = min(d, segDist(P, L(5), L(6)) - rf); d = min(d, segDist(P, L(6), L(7)) - rf * 0.95); d = min(d, segDist(P, L(7), L(8)) - rf * 0.9);
    d = min(d, segDist(P, L(9), L(10)) - rf); d = min(d, segDist(P, L(10), L(11)) - rf * 0.95); d = min(d, segDist(P, L(11), L(12)) - rf * 0.9);
    d = min(d, segDist(P, L(13), L(14)) - rf); d = min(d, segDist(P, L(14), L(15)) - rf * 0.95); d = min(d, segDist(P, L(15), L(16)) - rf * 0.9);
    d = min(d, segDist(P, L(17), L(18)) - rf * 0.9); d = min(d, segDist(P, L(18), L(19)) - rf * 0.85); d = min(d, segDist(P, L(19), L(20)) - rf * 0.8);
    d = min(d, segDist(P, L(0), L(1)) - rp * 0.8);
    d = min(d, segDist(P, L(0), (L(5) + L(17)) * 0.5) - rp);
    d = min(d, segDist(P, L(5), L(17)) - rp * 0.55);
    d = min(d, segDist(P, L(0), L(13)) - rp * 0.8);
    d = min(d, segDist(P, L(2), L(5)) - rf * 1.1);
    #undef L
    best = max(best, 1.0 - smoothstep(-palm * 0.04, palm * 0.06, d));
  }
  return best;
}
`

/* ------------------------------------------------------------------------------------------------------------ */
/* Main compositor                                                                                              */
/* ------------------------------------------------------------------------------------------------------------ */
export const COMP_FS = HEADER + COMMON + OBJ + /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uFrame;   // camera frame (mipmapped)
uniform sampler2D uBg;      // background model, alpha = validity (mipmapped -> pull-push hole filling)
uniform sampler2D uDepth;   // relative inverse depth (bigger = nearer)
uniform sampler2DArray uSnaps; // frozen copies / generated sprites, full-frame layout, alpha = matte
uniform vec2 uRes;
uniform float uTime;
uniform int uView;
uniform vec4 uCmp;    // naiveColor, flatMetal, hardMask, naiveRemoval
uniform vec4 uFlags;  // noDepth, hasDepth, bgCalibrated, envFromScene
uniform vec4 uHide[MAXO];   // remove amount, dissolve progress, displaced (hide original), unused
uniform vec4 uSurf[MAXO];   // kind (1 color 2 metal 3 style 4 glass 5 sprite), sweep progress, p1, p2
uniform vec4 uSurfC[MAXO];  // rgb, amount
uniform vec4 uFire[MAXO];   // amount, intensity, colorMode, smoke
uniform vec4 uGlow[MAXO];   // amount, style, intensity, outline strength
uniform vec4 uGlowC[MAXO];  // rgb, freeze flash
uniform vec4 uMean[MAXO];   // mean rgb, pose angle
uniform vec4 uSnap[MAXO];   // freeze layer (-1), freeze amount, sprite layer (-1), sprite amount
uniform vec4 uWarpA[MAXO];  // sprite warp row 0
uniform vec4 uWarpB[MAXO];  // sprite warp row 1
uniform vec4 uExtra[MAXO];  // levitation amount (shadow), object height, depth, unused
uniform sampler2D uPerson;  // person matte (browser selfie segmenter), image space
uniform float uHasPerson;
uniform int uSceneN;
uniform vec4 uScene[MAX_SCENE];   // snap layer, reveal amount, anchor (0 room, 1 person), unused
uniform vec4 uSceneXf[MAX_SCENE]; // uv = (x*p.x + z, y*p.y + w): keeps person edits on the head

vec3 frameAt(vec2 p) { return texture(uFrame, p).rgb; }

/* pull-push: walk up the mip pyramid until enough valid background has been accumulated */
vec3 bgAt(vec2 p, vec3 fallback) {
  vec4 acc = vec4(0.0);
  for (int l = 0; l < 10; l++) {
    vec4 s = textureLod(uBg, p, float(l));
    if (s.a > 0.002) {
      float w = (1.0 - acc.a) * smoothstep(0.0, 0.6, s.a);
      acc.rgb += w * s.rgb / s.a;
      acc.a += w;
    }
    if (acc.a > 0.985) break;
  }
  return acc.a > 0.01 ? acc.rgb / acc.a : fallback;
}

/* Background behind object i at p. Where the background model never saw the desk, the pull-push fill is smooth;
   add high-frequency texture cloned from a desk patch beside the object (low frequencies stay from pull-push so
   the seam matches the surroundings). */
vec3 holeFill(int i, vec2 p, float lod) {
  vec4 s0 = textureLod(uBg, p, 0.0);
  vec3 base = bgAt(p, textureLod(uFrame, p, 6.0).rgb);
  float known = smoothstep(0.3, 0.8, s0.a);
  vec2 bs = max(uBox[i].zw - uBox[i].xy, vec2(0.01));
  float side = (uBox[i].x + uBox[i].z) * 0.5 > 0.5 ? -1.0 : 1.0;
  vec2 src = p + vec2(side * bs.x * 1.15, 0.0);
  vec3 detail = textureLod(uFrame, src, lod).rgb - textureLod(uFrame, src, 4.0).rgb;
  return base + detail * (1.0 - known);
}

/* Matte of what is *displayed* for object i at p (follows levitation/scale and frozen copies). */
float dispMask(int i, vec2 p, float lod) {
  if (uSnap[i].x >= 0.0 && uSnap[i].y > 0.01) {
    return textureLod(uSnaps, vec3(p, uSnap[i].x), lod).a * uSnap[i].y;
  }
  return maskAt(i, xq(i, p), lod);
}

float edgeMatte(int i, vec2 q) {
  float m = maskAt(i, q, 0.0);
  if (uCmp.z > 0.5) return step(0.5, m);
  float mb = maskAt(i, q, 1.0);
  return smoothstep(0.2, 0.8, mix(m, mb, 0.45));
}

vec2 boxSize(int i) { return max(uBox[i].zw - uBox[i].xy, vec2(0.01)); }

/* Surface normal estimate: inflated silhouette (dome prior) + depth gradient + luminance detail. */
vec3 objNormal(int i, vec2 q, float inflate) {
  vec2 bs = boxSize(i);
  float sizePx = min(bs.x * uAspect, bs.y) * uMaskRes.y;
  float lod = clamp(log2(sizePx / 9.0), 1.0, 4.5);
  vec2 e = exp2(lod) / uMaskRes;
  // clamp to the frame: an object cut off by the image border continues past it (no fake silhouette edge there)
  vec2 lo = vec2(0.001), hi = vec2(0.999);
  float mx = maskAt(i, clamp(q + vec2(e.x, 0), lo, hi), lod) - maskAt(i, clamp(q - vec2(e.x, 0), lo, hi), lod);
  float my = maskAt(i, clamp(q + vec2(0, e.y), lo, hi), lod) - maskAt(i, clamp(q - vec2(0, e.y), lo, hi), lod);
  vec2 g = vec2(mx, my) * inflate;
  if (uFlags.x < 0.5 && uFlags.y > 0.5) {
    vec2 de = vec2(3.0 / 256.0);
    float dx = textureLod(uDepth, q + vec2(de.x, 0), 1.0).r - textureLod(uDepth, q - vec2(de.x, 0), 1.0).r;
    float dy = textureLod(uDepth, q + vec2(0, de.y), 1.0).r - textureLod(uDepth, q - vec2(0, de.y), 1.0).r;
    g += vec2(dx, dy) * 9.0;
  }
  vec2 fe = 1.5 / uRes;
  float lx = luma(textureLod(uFrame, q + vec2(fe.x, 0), 1.0).rgb) - luma(textureLod(uFrame, q - vec2(fe.x, 0), 1.0).rgb);
  float ly = luma(textureLod(uFrame, q + vec2(0, fe.y), 1.0).rgb) - luma(textureLod(uFrame, q - vec2(0, fe.y), 1.0).rgb);
  g += vec2(lx, ly) * 1.6;
  return normalize(vec3(-g.x, -g.y, 1.0));
}

/* Procedural studio environment + a blurred reflection of the real scene. r is in view space (y down). */
vec3 envMap(vec3 r, vec2 p, float angle) {
  float ca = cos(angle), sa = sin(angle);
  r.xy = mat2(ca, sa, -sa, ca) * r.xy;
  float up = -r.y;
  vec3 c = mix(vec3(0.05, 0.05, 0.06), vec3(0.85, 0.87, 0.92), smoothstep(-0.35, 0.65, up));
  c *= 0.3 + 0.7 * smoothstep(-0.6, 0.05, up);
  vec3 rn = normalize(r);
  c += vec3(2.6) * smoothstep(0.86, 0.97, dot(rn, normalize(vec3(-0.55, -0.6, 0.55))));
  c += vec3(1.5) * smoothstep(0.90, 0.985, dot(rn, normalize(vec3(0.7, -0.35, 0.6))));
  c += vec3(1.1) * (1.0 - smoothstep(0.0, 0.07, abs(rn.x - 0.45 + 0.2 * rn.y))) * smoothstep(-0.1, 0.5, rn.z);
  c += vec3(0.6) * (1.0 - smoothstep(0.0, 0.05, abs(rn.y + 0.15 - 0.1 * rn.x))) * smoothstep(0.0, 0.6, rn.z);
  if (uFlags.w > 0.5) {
    vec3 scene = textureLod(uFrame, clamp(p + r.xy * 0.35, 0.0, 1.0), 6.0).rgb;
    c = mix(c, scene * 1.6, 0.3);
  }
  return c;
}

vec3 recolor(int i, vec3 src, vec2 q) {
  vec3 tgt = uSurfC[i].rgb;
  float sat = uSurf[i].z;
  float mode = uSurf[i].w;
  if (uCmp.x > 0.5) return mix(src, tgt, 0.6); // naive overlay (comparison)
  vec3 s = oklab(src);
  vec3 m = oklab(uMean[i].rgb);
  if (mode > 0.5 && mode < 1.5) return fromOklab(vec3(s.x, 0.0, 0.0)); // black & white
  vec2 ab;
  float L = s.x;
  if (mode > 1.5) {
    float h = (q.x * uAspect + q.y) * 7.0 - uTime * 1.2;
    ab = vec2(cos(h), sin(h)) * 0.15 * sat;
  } else {
    vec3 t = oklab(tgt);
    // shift brightness toward the target but keep the local shading/texture (L - meanL)
    L = clamp(s.x + (t.x - m.x) * 0.6, 0.02, 0.99);
    ab = t.yz * sat + (s.yz - m.yz) * 0.35;
  }
  return fromOklab(vec3(L, ab));
}

vec3 metal(int i, vec3 src, vec2 q, vec2 p) {
  vec3 F0 = uSurfC[i].rgb;
  float l = luma(src);
  if (uCmp.y > 0.5) return F0 * (0.25 + 1.1 * l); // flat metallic tint (comparison)
  vec3 n = objNormal(i, q, 3.2);
  vec3 r = vec3(2.0 * n.z * n.xy, 2.0 * n.z * n.z - 1.0);
  vec3 env = envMap(r, p, uMean[i].w);
  float cosT = clamp(n.z, 0.0, 1.0);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - cosT, 5.0);
  vec3 c = env * F;
  // keep the object's own structure (dark spots, texture, self-shadowing)
  // relative to the object's own albedo, so a dark red apple turns into bright gold rather than bronze
  float lr = l / max(luma(uMean[i].rgb), 0.04) * 0.45;
  c *= mix(0.6, 1.3, smoothstep(0.05, 0.8, lr));
  vec3 L1 = normalize(vec3(-0.45, -0.7, 0.6));
  float spec = pow(max(dot(normalize(r), L1), 0.0), 80.0);
  c += mix(F0, vec3(1.0), 0.6) * spec * 1.6;
  float chrome = uSurf[i].z;
  c = mix(c, smoothstep(0.05, 0.95, c), 0.25 + 0.35 * chrome);
  return c;
}

vec3 glassShade(int i, vec3 src, vec2 q, vec2 p, out float alphaOut) {
  vec3 n = objNormal(i, q, 4.5);
  float thick = maskAt(i, q, 3.5);
  vec2 off = n.xy * (0.035 + 0.05 * thick) * vec2(1.0 / uAspect, 1.0);
  vec3 behind = uCmp.w > 0.5 ? textureLod(uFrame, p + off, 4.0).rgb : holeFill(i, p + off, 0.6);
  float fres = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.5);
  vec3 r = vec3(2.0 * n.z * n.xy, 2.0 * n.z * n.z - 1.0);
  vec3 tint = uSurfC[i].rgb;
  vec3 c = behind * mix(vec3(1.0), tint, 0.3) * 1.08 + 0.04;
  c = mix(c, envMap(r, p, uMean[i].w) * 1.2 + 0.1, fres * 0.75);
  vec3 L = normalize(vec3(-0.45, -0.7, 0.6));
  float rd = max(dot(normalize(r), L), 0.0);
  c += vec3(1.5) * pow(rd, 140.0) + vec3(0.25) * pow(rd, 12.0);
  // thin bright rim where the surface turns away: the main cue that reads as glass
  c += vec3(0.35) * smoothstep(0.55, 0.95, 1.0 - n.z) * (1.0 - smoothstep(0.95, 1.0, thick));
  float clarity = uSurf[i].z;
  c = mix(c, src, (1.0 - clarity) * 0.25 + 0.04 * luma(src));
  alphaOut = 1.0;
  return c;
}

float sobel(vec2 q, float px) {
  vec2 e = px / uRes;
  float tl = luma(textureLod(uFrame, q + vec2(-e.x, -e.y), 0.8).rgb), t = luma(textureLod(uFrame, q + vec2(0, -e.y), 0.8).rgb);
  float tr = luma(textureLod(uFrame, q + vec2(e.x, -e.y), 0.8).rgb), l = luma(textureLod(uFrame, q + vec2(-e.x, 0), 0.8).rgb);
  float r = luma(textureLod(uFrame, q + vec2(e.x, 0), 0.8).rgb), bl = luma(textureLod(uFrame, q + vec2(-e.x, e.y), 0.8).rgb);
  float b = luma(textureLod(uFrame, q + vec2(0, e.y), 0.8).rgb), br = luma(textureLod(uFrame, q + vec2(e.x, e.y), 0.8).rgb);
  float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  float gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
  return length(vec2(gx, gy));
}

vec3 sat3(vec3 c, float s) { return mix(vec3(luma(c)), c, s); }

/* stylizations; may also change the matte (pixel art gets a blocky silhouette) */
vec3 stylize(int i, vec3 src, vec2 q, inout float m) {
  int st = int(uSurf[i].z + 0.5);
  float edgeBand = 1.0 - smoothstep(0.0, 0.22, abs(maskAt(i, q, 0.7) - 0.5));
  if (st == 3) { // pixel art
    vec2 bs = boxSize(i);
    float blk = max(bs.x * uAspect, bs.y) / 26.0;
    vec2 cell = vec2(blk / uAspect, blk);
    vec2 qs = (floor(q / cell) + 0.5) * cell;
    m = step(0.5, maskAt(i, qs, 0.0));
    vec3 c = textureLod(uFrame, qs, log2(blk * uRes.y) - 0.5).rgb;
    c = floor(sat3(c, 1.25) * 6.0 + 0.5) / 6.0;
    vec2 f = fract(q / cell);
    c *= 0.88 + 0.12 * step(0.08, min(f.x, f.y));
    return c;
  }
  if (st == 2) { // pencil sketch
    float g = luma(textureLod(uFrame, q, 1.0).rgb);
    float e = sobel(q, 1.5);
    float hatchA = step(0.5, fract((q.x * uAspect + q.y) * uRes.y / 5.0));
    float hatchB = step(0.5, fract((q.x * uAspect - q.y) * uRes.y / 6.5));
    float ink = smoothstep(0.08, 0.45, e) * 0.85;
    ink = max(ink, (1.0 - smoothstep(0.25, 0.55, g)) * hatchA * 0.45);
    ink = max(ink, (1.0 - smoothstep(0.1, 0.32, g)) * hatchB * 0.5);
    ink = max(ink, edgeBand * 0.8);
    vec3 paper = vec3(0.96, 0.95, 0.91) * (0.97 + 0.03 * vnoise(q * uRes.y * 0.5));
    return mix(paper, vec3(0.16, 0.16, 0.2), ink);
  }
  if (st == 4) { // halftone
    vec3 c = textureLod(uFrame, q, 1.5).rgb;
    float sc = uRes.y / 7.0;
    mat2 rot = mat2(0.7071, -0.7071, 0.7071, 0.7071);
    vec2 g = rot * (q * vec2(uAspect, 1.0)) * sc;
    vec2 f = fract(g) - 0.5;
    float rad = sqrt(1.0 - luma(c)) * 0.62;
    float dotm = 1.0 - smoothstep(rad - 0.08, rad + 0.08, length(f));
    vec3 ink = sat3(c, 1.6) * 0.75;
    return mix(vec3(0.97, 0.95, 0.9), ink, dotm);
  }
  vec3 c = textureLod(uFrame, q, 1.3).rgb;
  float e = sobel(q, 1.4);
  if (st == 6) return floor(sat3(c, 1.3) * 4.0 + 0.5) / 4.0; // posterize
  if (st == 5) { // comic
    vec3 pc = floor(sat3(c, 1.6) * 3.0 + 0.6) / 3.0;
    float sc = uRes.y / 6.0;
    vec2 f = fract(q * vec2(uAspect, 1.0) * sc) - 0.5;
    float shade = (1.0 - smoothstep(0.2, 0.5, luma(c))) * (1.0 - smoothstep(0.18, 0.28, length(f)));
    pc *= 1.0 - shade * 0.6;
    float line = max(smoothstep(0.15, 0.3, e), edgeBand);
    return mix(pc, vec3(0.03), line);
  }
  // cartoon (bilateral-ish smoothing via mip, quantized shading, ink lines)
  vec3 lab = oklab(c);
  lab.x = (floor(lab.x * 5.0) + 0.6) / 5.0;
  lab.yz *= 1.35;
  vec3 cc = fromOklab(lab);
  float line = max(smoothstep(0.2, 0.4, e), edgeBand * 0.9);
  return mix(cc, vec3(0.04, 0.04, 0.06), line);
}

/* diagonal sweep reveal used by surface transitions; returns (reveal, wave band) */
vec2 sweep(int i, vec2 q, float pr) {
  vec2 bs = boxSize(i);
  vec2 u = (q - uBox[i].xy) / bs;
  float d = (u.x * 0.35 + (1.0 - u.y) * 0.65);
  float front = pr * 1.5 - 0.25;
  float reveal = smoothstep(d - 0.12, d + 0.12, front);
  float band = exp(-pow((front - d) * 7.0, 2.0)) * (1.0 - smoothstep(0.85, 1.0, pr));
  return vec2(reveal, band);
}

vec3 fireColor(float f, float mode) {
  vec3 c = vec3(1.0, 0.32, 0.04) * smoothstep(0.0, 0.35, f) + vec3(0.55, 0.5, 0.12) * smoothstep(0.3, 0.75, f)
         + vec3(0.35, 0.4, 0.45) * smoothstep(0.7, 1.0, f);
  if (mode > 0.5 && mode < 1.5) c = c.bgr * vec3(0.6, 0.9, 1.4);      // blue
  else if (mode > 1.5 && mode < 2.5) c = c.grb * vec3(0.7, 1.2, 0.6); // green
  else if (mode > 2.5) c = c.rbg * vec3(1.0, 0.6, 1.4);              // purple
  return c;
}

/* ------------------------------------------------------------------------------------------------ */
vec3 composite(vec2 p) {
  // heat haze: refract the scene above burning objects
  vec2 haze = vec2(0.0);
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    if (uFire[i].x <= 0.01) continue;
    vec2 bs = boxSize(i);
    float H = max(bs.y * 0.9, 0.1) * uFire[i].y;
    float h = dispMask(i, p + vec2(0.0, H * 0.8), 3.5) * uFire[i].x;
    if (h > 0.01) haze += h * (vec2(vnoise(p * 60.0 + vec2(0.0, uTime * 6.0)), vnoise(p * 55.0 - vec2(uTime * 4.0, 0.0))) - 0.5) * 0.006;
  }
  vec2 pf = p + haze;
  vec3 live = frameAt(pf);
  vec3 col = live;
  float hand = -1.0; // lazily evaluated hand matte

  // 1) hide originals (removal, displaced copies, frozen copies, generated sprites)
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    float hideDisp = uHide[i].z;
    float rem = uHide[i].x;
    if (hideDisp < 0.01 && rem < 0.01) continue;
    vec4 b = uBox[i];
    vec2 pad = boxSize(i) * 0.35 + 0.02;
    if (p.x < b.x - pad.x || p.x > b.z + pad.x || p.y < b.y - pad.y || p.y > b.w + pad.y) continue;
    float m0 = maskAt(i, p, 0.0);
    float md = uCmp.z > 0.5 ? step(0.5, m0) : max(m0, clamp(maskAt(i, p, 2.0) * 2.4 - 0.1, 0.0, 1.0));
    float amt = hideDisp;
    if (rem > 0.01) {
      float n = fbm(p * vec2(uAspect, 1.0) * 28.0);
      float d = uHide[i].y;
      float dis = smoothstep(n - 0.04, n + 0.04, d * 1.15 - 0.05);
      amt = max(amt, dis);
      // glowing embers along the dissolve front
      float front = 1.0 - smoothstep(0.0, 0.05, abs(n - (d * 1.15 - 0.05)));
      col += vec3(1.0, 0.8, 0.45) * front * md * (1.0 - d) * 1.4;
    }
    float w = md * amt;
    if (w < 0.002) continue;
    vec3 bg = uCmp.w > 0.5 ? textureLod(uFrame, p, 5.5).rgb : holeFill(i, p, 0.0);
    // remove the object's cast shadow when we have a calibrated clean plate
    if (uFlags.z > 0.5) {
      float ring = smoothstep(0.02, 0.25, maskAt(i, p, 4.5)) * amt;
      vec3 bgc = bgAt(p, live);
      float dark = clamp((luma(bgc) - luma(live)) / max(luma(bgc), 0.05) * 3.0, 0.0, 1.0);
      float chroma = 1.0 - smoothstep(0.05, 0.15, length(normalize(bgc + 0.02) - normalize(live + 0.02)));
      col = mix(col, bgc, ring * dark * chroma * (1.0 - md));
    }
    if (hand < 0.0) hand = handMask(p, 0.0);
    col = mix(col, bg, w * (1.0 - hand));
  }

  // 2) levitation contact shadows
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    float lev = uExtra[i].x;
    if (lev < 0.005) continue;
    vec2 bs = boxSize(i) * uGeo[i].w;
    vec2 A = uGeo[i].xy;
    vec2 d = (p - A - vec2(0.0, -bs.y * 0.03)) * vec2(uAspect, 1.0);
    float rx = bs.x * uAspect * (0.55 + 0.25 * lev), ry = max(bs.x * uAspect * 0.11, 0.012) * (1.0 + lev);
    float e = length(d / vec2(rx, ry));
    float blur = 0.5 + lev * 1.2;
    float sh = (1.0 - smoothstep(1.0 - blur * 0.5, 1.0 + blur * 0.5, e)) * mix(0.55, 0.22, clamp(lev, 0.0, 1.0));
    col *= 1.0 - sh * uExtra[i].w;
  }

  // 2b) generated scene edits: room edits stay behind you and your hands, person edits follow your head
  for (int k = 0; k < MAX_SCENE; k++) {
    if (k >= uSceneN) break;
    vec4 sd = uScene[k];
    if (sd.y < 0.002) continue;
    vec2 uv = uSceneXf[k].xy * p + uSceneXf[k].zw;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
    vec4 s = texture(uSnaps, vec3(uv, sd.x));
    float a = s.a;
    if (a < 0.002) continue;
    // noisy dissolve-in with a warm front
    float n = fbm(p * vec2(uAspect, 1.0) * 5.0);
    float r = sd.y * 1.25 - 0.12;
    a *= smoothstep(n - 0.06, n + 0.06, r);
    float front = (1.0 - smoothstep(0.0, 0.06, abs(n - r))) * step(sd.y, 0.99);
    if (sd.z < 0.5 && uHasPerson > 0.5) a *= 1.0 - smoothstep(0.3, 0.7, texture(uPerson, p).r);
    if (hand < 0.0) hand = handMask(p, 0.0);
    a *= 1.0 - hand;
    col = mix(col, s.rgb, a);
    col += vec3(1.0, 0.85, 0.55) * front * s.a * 0.6 * (1.0 - hand);
  }

  // 3) objects, far to near (CPU sorts by depth)
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    float vis = 1.0 - uHide[i].x;
    if (vis < 0.002) continue;
    bool frozen = uSnap[i].x >= 0.0 && uSnap[i].y > 0.01;
    bool disp = displaced(i);
    int kind = int(uSurf[i].x + 0.5);
    float sprite = uSnap[i].z >= 0.0 ? uSnap[i].w : 0.0;
    if (!frozen && !disp && kind == 0 && sprite < 0.01) continue;
    vec2 q = xq(i, p);
    vec4 b = uBox[i];
    vec2 pad = boxSize(i) * 0.1 + 0.01;
    if (!frozen && (q.x < b.x - pad.x || q.x > b.z + pad.x || q.y < b.y - pad.y || q.y > b.w + pad.y)) continue;
    vec3 src;
    float m;
    if (frozen) {
      vec4 s = texture(uSnaps, vec3(p, uSnap[i].x));
      m = s.a * uSnap[i].y;
      src = s.rgb;
      if (m < 0.002) continue;
      col = mix(col, src, m);
      if (hand < 0.0) hand = handMask(p, 0.0);
      col = mix(col, live, hand * m);
      continue;
    }
    m = edgeMatte(i, q);
    src = frameAt(q);
    if (sprite > 0.01) {
      vec2 sq = vec2(dot(uWarpA[i].xyz, vec3(q, 1.0)), dot(uWarpB[i].xyz, vec3(q, 1.0)));
      vec4 s = texture(uSnaps, vec3(sq, uSnap[i].z));
      vec2 sw = sweep(i, q, sprite);
      float a = s.a * sw.x;
      src = mix(src, s.rgb, a);
      m = max(m * (1.0 - sw.x), s.a * sw.x);
      src += vec3(0.9, 0.8, 1.0) * sw.y * 0.5 * s.a;
    }
    if (m < 0.002) continue;
    vec3 shaded = src;
    float amt = uSurfC[i].a;
    if (kind > 0 && amt > 0.001) {
      float mm = m;
      if (kind == 1) shaded = recolor(i, src, q);
      else if (kind == 2) shaded = metal(i, src, q, p);
      else if (kind == 3) shaded = stylize(i, src, q, mm);
      else if (kind == 4) { float a; shaded = glassShade(i, src, q, p, a); }
      vec2 sw = sweep(i, q, uSurf[i].y);
      shaded = mix(src, shaded, sw.x * amt);
      // the transition wave: a bright band in the target color sweeping over the object
      vec3 waveC = kind == 2 ? uSurfC[i].rgb * 1.6 : kind == 4 ? vec3(0.8, 0.95, 1.2) : kind == 1 ? uSurfC[i].rgb * 1.3 + 0.2 : vec3(1.0);
      shaded += waveC * sw.y * 0.55 * amt;
      if (kind == 3) m = mix(m, mm, sw.x * amt);
    }
    col = mix(col, shaded, m * vis);
    // fingers in front of displaced copies
    if (disp) {
      if (hand < 0.0) hand = handMask(p, 0.0);
      col = mix(col, live, hand * m);
    }
  }

  // 4) additive / atmospheric effects
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    float vis = 1.0 - uHide[i].x * 0.85;
    vec2 bs = boxSize(i) * uGeo[i].w;
    vec4 b = uBox[i];
    vec2 c0 = uGeo[i].xy + (vec2((b.x + b.z) * 0.5, (b.y + b.w) * 0.5) - uGeo[i].xy) * uGeo[i].w - vec2(0.0, uGeo[i].z);
    vec2 rel = (p - c0) / bs;

    // --- fire
    float fa = uFire[i].x * vis;
    if (fa > 0.005 && abs(rel.x) < 1.4 && rel.y > -2.6 && rel.y < 1.2) {
      float inten = uFire[i].y;
      float H = max(bs.y * 0.85, 0.09) * inten;
      vec2 pp = p;
      pp.x += (fbm(vec2(p.x * 9.0 * uAspect, p.y * 7.0 + uTime * 2.2)) - 0.5) * 0.035 * (1.0 - smoothstep(-1.0, 0.0, rel.y));
      float d = 0.0;
      for (int k = 0; k < 7; k++) {
        float fk = float(k) / 6.0;
        float mk = dispMask(i, pp + vec2(0.0, fk * H), 1.0 + fk * 2.5);
        d = max(d, mk * (1.0 - fk));
      }
      float own = dispMask(i, p, 0.5);
      vec2 np = vec2(pp.x * uAspect, pp.y) / max(bs.y, 0.08);
      float n1 = fbm(np * 3.2 + vec2(0.0, uTime * 3.1));
      float n2 = fbm(np * 7.5 + vec2(3.7, uTime * 5.3));
      float f = d * (0.55 + 0.95 * n1) - 0.42 + 0.28 * n2;
      f = clamp(f * 2.1, 0.0, 1.0);
      f *= 1.0 - 0.6 * own;
      float flick = 0.88 + 0.12 * vnoise(vec2(uTime * 9.0, float(i)));
      vec3 fc = fireColor(f, uFire[i].z);
      col += fc * f * 1.35 * fa * flick;
      // embers
      vec2 eg = vec2(p.x * uAspect, p.y + uTime * 0.11) * 42.0 / max(bs.y * 2.5, 0.3);
      vec2 cell = floor(eg);
      vec2 jit = hash22(cell);
      float ember = 0.0;
      if (jit.x > 0.83) {
        vec2 ep = fract(eg) - (0.2 + 0.6 * jit);
        ember = (1.0 - smoothstep(0.0, 0.09, length(ep))) * (0.6 + 0.4 * sin(uTime * 13.0 + jit.y * 40.0));
        ember *= smoothstep(0.02, 0.2, dispMask(i, p + vec2(0.0, H * 0.9), 3.5)) * (1.0 - own);
      }
      col += fireColor(0.6, uFire[i].z) * ember * 1.6 * fa;
      // smoke
      if (uFire[i].w > 0.5) {
        float sm = dispMask(i, p + vec2(0.0, H * 1.6), 4.0) * fbm(np * 2.0 + vec2(0.0, uTime * 0.9));
        col = mix(col, vec3(0.22, 0.21, 0.2), clamp(sm * 0.55, 0.0, 0.5) * fa * (1.0 - own));
      }
      // warm light spill on the surroundings
      float spill = dispMask(i, p, 6.0) * 1.5 + dispMask(i, p + vec2(0.0, -H * 0.3), 4.5);
      col += col * fireColor(0.55, uFire[i].z) * clamp(spill, 0.0, 1.2) * 0.6 * fa * flick;
    }

    // --- glow family
    float ga = uGlow[i].x * vis;
    if (ga > 0.005 && abs(rel.x) < 1.6 && abs(rel.y) < 1.6) {
      int st = int(uGlow[i].y + 0.5);
      vec3 gc = uGlowC[i].rgb;
      float gi = uGlow[i].z;
      float inner = dispMask(i, p, 0.0);
      float pulse = 0.82 + 0.18 * sin(uTime * 3.0 + float(i));
      if (st == 1) { // bloom glow
        float outer = dispMask(i, p, 3.5) * 0.6 + dispMask(i, p, 5.0) * 0.7;
        float halo = max(outer * 1.4 - inner * 0.8, 0.0);
        col += gc * halo * pulse * gi * ga;
        col = mix(col, col * (1.0 + gc * 0.6) + gc * 0.08, inner * ga * 0.7);
      } else if (st == 2) { // neon outline
        float e = dispMask(i, p, 1.2);
        float line = 1.0 - smoothstep(0.0, 0.2, abs(e - 0.5));
        float halo = dispMask(i, p, 4.0);
        halo = max(halo * (1.0 - inner) * 1.6, 0.0);
        float fl = step(0.04, hash12(vec2(floor(uTime * 18.0), float(i)))) * 0.15 + 0.85;
        col += (mix(gc, vec3(1.0), 0.55) * line * 1.4 + gc * halo * 0.9) * ga * gi * fl;
      } else if (st == 3) { // electric arcs
        float arcs = 0.0;
        for (int k = 0; k < 3; k++) {
          float fk = float(k);
          float slot = floor(uTime * (10.0 + fk * 3.0));
          vec2 o = (vec2(fbm(p * 9.0 + fk * 13.1 + slot * 0.37), fbm(p * 9.0 + 7.3 + fk * 5.7 - slot * 0.21)) - 0.5) * 0.07;
          float v = dispMask(i, p + o, 1.8 + fk * 0.7);
          float on = step(0.3, hash12(vec2(slot, fk + float(i) * 3.0)));
          arcs += exp(-abs(v - 0.45) * 70.0) * on;
        }
        float halo = dispMask(i, p, 4.5) * (1.0 - inner);
        vec3 ec = mix(gc, vec3(0.75, 0.88, 1.0), 0.5);
        col += (vec3(1.0) * arcs * 1.2 + ec * arcs * 1.4 + ec * halo * 0.5 * pulse) * ga * gi;
        col += ec * inner * ga * 0.12 * step(0.6, hash12(vec2(floor(uTime * 20.0), 1.0)));
      } else if (st == 4) { // aura (rising soft energy)
        vec2 np = vec2(p.x * uAspect, p.y) / max(bs.y, 0.08);
        float d = 0.0;
        for (int k = 0; k < 4; k++) {
          float fk = float(k) / 3.0;
          d = max(d, dispMask(i, p + vec2(0.0, fk * bs.y * 0.6), 3.5 + fk) * (1.0 - fk * 0.7));
        }
        float n = fbm(np * 2.6 + vec2(0.0, uTime * 1.4));
        float a = clamp(d * (0.4 + n) - 0.25, 0.0, 1.0) * (1.0 - inner * 0.7);
        col += gc * a * 1.3 * pulse * ga * gi;
        col += gc * max(dispMask(i, p, 5.5) - inner, 0.0) * 0.4 * ga;
      } else { // energy particles orbiting the object
        float halo = max(dispMask(i, p, 5.0) * 1.3 - inner, 0.0);
        vec2 rp = (p - c0) * vec2(uAspect, 1.0) / max(bs.y, 0.08);
        float ang = atan(rp.y, rp.x), rad = length(rp);
        vec2 pg = vec2(ang * 4.0 + uTime * 1.3, rad * 9.0 - uTime * 0.6);
        vec2 cell = floor(pg);
        vec2 j = hash22(cell);
        float part = 0.0;
        if (j.x > 0.55) part = (1.0 - smoothstep(0.0, 0.16, length(fract(pg) - (0.2 + 0.6 * j)))) * (0.5 + 0.5 * sin(uTime * 8.0 + j.y * 30.0));
        col += gc * (halo * 0.6 * pulse + part * halo * 3.0) * ga * gi;
      }
    }

    // --- freeze flash + selection / pointing outline
    float flash = uGlowC[i].w;
    float outl = uGlow[i].w;
    if ((flash > 0.002 || outl > 0.002) && abs(rel.x) < 1.2 && abs(rel.y) < 1.2) {
      float mm = dispMask(i, p, 0.0);
      if (flash > 0.002) {
        float ring = 1.0 - smoothstep(0.0, 0.15, abs(dispMask(i, p, 3.0) - (1.0 - flash) * 0.5));
        col = mix(col, vec3(0.92, 0.97, 1.0), clamp(mm * flash * 0.85 + ring * flash * 0.4, 0.0, 1.0));
      }
      if (outl > 0.002) {
        float e = dispMask(i, p, 0.6);
        float line = 1.0 - smoothstep(0.0, 0.16, abs(e - 0.5));
        float dash = 0.55 + 0.45 * step(0.5, fract((p.x * uAspect + p.y) * 70.0 - uTime * 2.5));
        col = mix(col, vec3(1.0, 0.9, 0.68), line * outl * dash);
        col += vec3(1.0, 0.85, 0.55) * mm * outl * 0.06;
      }
    }
  }
  return col;
}

vec3 turbo(float x) {
  x = clamp(x, 0.0, 1.0);
  vec4 kr = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234);
  vec4 kg = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333);
  vec4 kb = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771);
  vec2 kr2 = vec2(-152.94239396, 59.28637943), kg2 = vec2(4.27729857, 2.82956604), kb2 = vec2(-89.90310912, 27.34824973);
  vec4 v4 = vec4(1.0, x, x * x, x * x * x);
  vec2 v2 = v4.zw * v4.z;
  return vec3(dot(v4, kr) + dot(v2, kr2), dot(v4, kg) + dot(v2, kg2), dot(v4, kb) + dot(v2, kb2));
}

vec3 layerColor(int k) {
  vec3 c[8] = vec3[8](vec3(1.0, 0.78, 0.35), vec3(0.45, 0.75, 1.0), vec3(1.0, 0.4, 0.45), vec3(0.5, 1.0, 0.6),
                      vec3(0.8, 0.55, 1.0), vec3(1.0, 0.6, 0.2), vec3(0.3, 1.0, 0.95), vec3(1.0, 0.5, 0.85));
  return c[k];
}

vec3 viewMasks(vec2 p) {
  vec3 c = frameAt(p) * 0.35;
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    float m = uCmp.z > 0.5 ? step(0.5, maskAt(i, p, 0.0)) : edgeMatte(i, p);
    c = mix(c, layerColor(uLayer[i]), m * 0.65);
    float e = 1.0 - smoothstep(0.0, 0.12, abs(maskAt(i, p, 0.0) - 0.5));
    c = mix(c, vec3(1.0), e);
  }
  return c;
}

vec3 viewNormals(vec2 p) {
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    if (maskAt(i, p, 0.0) > 0.5) return objNormal(i, p, 3.2) * 0.5 + 0.5;
  }
  if (uFlags.y < 0.5) return frameAt(p) * 0.2;
  vec2 e = vec2(2.0 / 256.0);
  float dx = textureLod(uDepth, p + vec2(e.x, 0), 1.0).r - textureLod(uDepth, p - vec2(e.x, 0), 1.0).r;
  float dy = textureLod(uDepth, p + vec2(0, e.y), 1.0).r - textureLod(uDepth, p - vec2(0, e.y), 1.0).r;
  return normalize(vec3(-dx * 12.0, -dy * 12.0, 1.0)) * 0.5 + 0.5;
}

vec3 viewOf(int v, vec2 p) {
  if (v == 1) return frameAt(p);
  if (v == 2) return viewMasks(p);
  if (v == 3) return uFlags.y > 0.5 ? turbo(texture(uDepth, p).r) : frameAt(p) * 0.2;
  if (v == 4) return viewNormals(p);
  if (v == 5) {
    vec4 s = textureLod(uBg, p, 0.0);
    vec3 filled = bgAt(p, vec3(0.0));
    return s.a > 0.5 ? s.rgb : filled * 0.6 + vec3(0.12, 0.0, 0.12);
  }
  if (v == 6) {
    float h = handMask(p, 0.0);
    return mix(frameAt(p) * 0.5, vec3(1.0, 0.3, 0.8), h * 0.7) + viewMasks(p) * 0.3;
  }
  return composite(p);
}

void main() {
  vec2 p = vUv;
  vec3 c;
  if (uView == 7) {
    vec2 g = floor(p * 2.0);
    vec2 sp = fract(p * 2.0);
    int v = g.y < 0.5 ? (g.x < 0.5 ? 1 : 2) : (g.x < 0.5 ? 5 : 0);
    c = viewOf(v, sp);
    vec2 border = min(fract(p * 2.0), 1.0 - fract(p * 2.0)) * uRes;
    c = mix(vec3(0.0), c, step(1.5, min(border.x, border.y)));
  } else {
    c = viewOf(uView, p);
  }
  outColor = vec4(c, 1.0);
}`

/* ------------------------------------------------------------------------------------------------------------ */
/* Background model update                                                                                      */
/* ------------------------------------------------------------------------------------------------------------ */
export const BG_FS = HEADER + OBJ + /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uFrame;
uniform sampler2D uPrev;
uniform float uMode;        // 0 update, 1 capture clean plate, 2 clear
uniform float uCalibrated;
uniform float uInval[MAXO]; // per-object flag: invalidate the model under this mask (just selected)
void main() {
  vec2 p = vUv;
  vec3 f = texture(uFrame, p).rgb;
  if (uMode > 1.5) { outColor = vec4(0.0); return; }
  if (uMode > 0.5) { outColor = vec4(f, 1.0); return; }
  vec4 prev = texture(uPrev, p);
  float occ = 0.0;
  for (int i = 0; i < MAXO; i++) {
    if (i >= uN) break;
    float lod = uCalibrated > 0.5 ? 4.0 : 2.5;
    float m = clamp(max(maskAt(i, p, 0.0), maskAt(i, p, lod) * 3.5), 0.0, 1.0);
    occ = max(occ, m);
    if (uInval[i] > 0.5 && uCalibrated < 0.5 && m > 0.05) prev = vec4(0.0);
  }
  occ = max(occ, handMask(p, 0.02));
  float diff = length(f - prev.rgb);
  float rate;
  if (prev.a < 0.5) rate = occ < 0.5 ? 1.0 : 0.0;
  else if (uCalibrated > 0.5) rate = diff < 0.1 ? 0.04 : 0.0;   // only follow slow lighting drift
  else rate = 0.25;
  rate *= 1.0 - occ;
  outColor = rate >= 1.0 ? vec4(f, 1.0) : mix(prev, vec4(f, 1.0), rate);
  outColor.a = prev.a < 0.5 ? step(0.5, rate) : 1.0;
}`

/* ------------------------------------------------------------------------------------------------------------ */
/* Freeze capture: copy the composited object (as currently displayed) into a snapshot layer                     */
/* ------------------------------------------------------------------------------------------------------------ */
export const SNAP_FS = HEADER + OBJ + /* glsl */ `
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uComp;
uniform int uObj;
void main() {
  vec2 p = vUv;
  vec2 q = xq(uObj, p);
  float m = maskAt(uObj, q, 0.0);
  m = smoothstep(0.2, 0.8, mix(m, maskAt(uObj, q, 1.0), 0.45));
  outColor = vec4(texture(uComp, p).rgb, m);
}`

/* ------------------------------------------------------------------------------------------------------------ */
/* Final output (mirroring, split comparison, gentle tone mapping)                                               */
/* ------------------------------------------------------------------------------------------------------------ */
export const FINAL_FS = HEADER + /* glsl */ `
in vec2 vUv;
in vec2 vScreen;
out vec4 outColor;
uniform sampler2D uComp;
uniform sampler2D uFrame;
uniform float uSplit;    // >0: left half shows the unmodified camera
uniform float uGrade;
void main() {
  vec3 c = texture(uComp, vUv).rgb;
  if (uSplit > 0.0 && vScreen.x < uSplit) c = texture(uFrame, vUv).rgb;
  vec3 x = max(c - 0.82, 0.0);
  c = c - x + x / (1.0 + x * 2.2);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.1 * uGrade);
  if (uSplit > 0.0) c = mix(c, vec3(1.0), (1.0 - smoothstep(0.0, 0.0015, abs(vScreen.x - uSplit))) * 0.85);
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`
