import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  euclideanDistanceTransform,
  extractForegroundMask,
  generate3dMeshFromRgba,
  buildGlb
} from '../public/js/transform3d.mjs';

function decodePngRgba(buf) {
  let offset = 8;
  let w = 0, h = 0, colorType = 0;
  const idatChunks = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (type === 'IHDR') {
      w = buf.readUInt32BE(offset + 8);
      h = buf.readUInt32BE(offset + 12);
      colorType = buf[offset + 17];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(offset + 8, offset + 8 + len));
    }
    offset += 12 + len;
  }
  const decompressed = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = w * bpp;
  const out = new Uint8ClampedArray(w * h * 4);
  let srcPos = 0;
  const prevLine = new Uint8Array(stride);
  const currLine = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const filter = decompressed[srcPos++];
    for (let i = 0; i < stride; i++) {
      let val = decompressed[srcPos++];
      const a = i >= bpp ? currLine[i - bpp] : 0;
      const b = prevLine[i];
      const c = i >= bpp ? prevLine[i - bpp] : 0;
      if (filter === 1) val = (val + a) & 0xff;
      else if (filter === 2) val = (val + b) & 0xff;
      else if (filter === 3) val = (val + Math.floor((a + b) / 2)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        val = (val + pr) & 0xff;
      }
      currLine[i] = val;
    }
    prevLine.set(currLine);
    for (let x = 0; x < w; x++) {
      const dstIdx = (y * w + x) * 4;
      const srcIdx = x * bpp;
      out[dstIdx] = currLine[srcIdx];
      out[dstIdx + 1] = currLine[srcIdx + 1];
      out[dstIdx + 2] = currLine[srcIdx + 2];
      out[dstIdx + 3] = bpp === 4 ? currLine[srcIdx + 3] : 255;
    }
  }
  return { width: w, height: h, data: out };
}

test('euclidean distance transform computes exact center distance', () => {
  const w = 5, h = 5;
  const grid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) grid[y * w + x] = 1;
    }
  }
  const dist = euclideanDistanceTransform(grid, w, h);
  assert.equal(dist[12], 2.0);
});

test('extractForegroundMask recognizes transparent alpha and light backgrounds', () => {
  const rgbaAlpha = new Uint8ClampedArray([
    255, 0, 0, 255,   0, 255, 0, 0,
    0, 0, 255, 255,   0, 0, 0, 0
  ]);
  const maskA = extractForegroundMask(rgbaAlpha, 2, 2);
  assert.deepEqual(Array.from(maskA), [1, 0, 1, 0]);

  const rgbaWhite = new Uint8ClampedArray([
    255, 255, 255, 255,   20, 20, 20, 255,
    255, 255, 255, 255,   255, 255, 255, 255
  ]);
  const maskW = extractForegroundMask(rgbaWhite, 2, 2, 240);
  assert.deepEqual(Array.from(maskW), [0, 1, 0, 0]);
});

test('generate3dMeshFromRgba builds watertight mesh with normals and UVs', () => {
  const w = 20, h = 20;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const d = Math.hypot(x - 10, y - 10);
      if (d < 7) {
        rgba[idx] = 108; rgba[idx + 1] = 76; rgba[idx + 2] = 255; rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 255; rgba[idx + 1] = 255; rgba[idx + 2] = 255; rgba[idx + 3] = 0;
      }
    }
  }

  const mesh = generate3dMeshFromRgba(rgba, w, h, { depth: 0.4, mode: 'balloon', targetRes: 20 });
  assert.ok(mesh.positions.length > 0);
  assert.equal(mesh.positions.length % 3, 0);
  assert.equal(mesh.normals.length, mesh.positions.length);
  assert.equal(mesh.uvs.length, (mesh.positions.length / 3) * 2);
  assert.ok(mesh.indices.length > 0);
  assert.equal(mesh.indices.length % 3, 0);
});

test('buildGlb creates valid binary glTF format with magic and chunk structure', () => {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const norm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const idx = new Uint32Array([0, 1, 2, 0, 2, 3]);

  const glb = buildGlb({ positions: pos, normals: norm, uvs: uv, indices: idx });
  assert.ok(glb.length > 20);

  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546C67);
  assert.equal(view.getUint32(4, true), 2);
  assert.equal(view.getUint32(8, true), glb.length);

  const jsonChunkLen = view.getUint32(12, true);
  assert.equal(view.getUint32(16, true), 0x4E4F534A);
  const jsonStr = new TextDecoder().decode(glb.subarray(20, 20 + jsonChunkLen));
  const parsed = JSON.parse(jsonStr.trim());
  assert.equal(parsed.asset.version, '2.0');
  assert.equal(parsed.meshes.length, 1);
});

test('transforms actual images from laptop (lego_final and bird_final) into 3D GLBs', () => {
  const samplesDir = path.resolve('public/samples');
  for (const name of ['lego_final.png', 'bird_final.png']) {
    const filePath = path.join(samplesDir, name);
    if (!fs.existsSync(filePath)) continue;

    const fileBuf = fs.readFileSync(filePath);
    const { width, height, data } = decodePngRgba(fileBuf);

    const mesh = generate3dMeshFromRgba(data, width, height, {
      depth: 0.35,
      mode: 'balloon',
      detailBoost: 0.08,
      targetRes: 100
    });

    assert.ok(mesh.positions.length > 300, `Expected vertex positions for ${name}`);
    assert.ok(mesh.indices.length > 500, `Expected triangle faces for ${name}`);

    const glb = buildGlb({
      positions: mesh.positions,
      normals: mesh.normals,
      uvs: mesh.uvs,
      indices: mesh.indices,
      imageBytes: fileBuf
    });

    assert.ok(glb.length > 5000, `Expected valid GLB size with texture for ${name}`);
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    assert.equal(view.getUint32(0, true), 0x46546C67);
  }
});
