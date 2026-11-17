// Euclidean Distance Transform (Felzenszwalb & Huttenlocher linear-time algorithm)
const INF = 1e9;

function dt1d(f, n) {
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
  return d;
}

/**
 * 2D Euclidean Distance Transform
 * Returns distance from each cell to nearest boundary seed (where seed = 0)
 * @param {Uint8Array|boolean[]} boundaryGrid - 1 if boundary/outside, 0 if interior
 */
export function euclideanDistanceTransform(boundaryGrid, width, height) {
  const d = new Float64Array(width * height);
  const f = new Float64Array(Math.max(width, height));

  // Transform columns
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      f[y] = boundaryGrid[y * width + x] ? 0 : INF;
    }
    const col = dt1d(f, height);
    for (let y = 0; y < height; y++) {
      d[y * width + x] = col[y];
    }
  }

  // Transform rows
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      f[x] = d[y * width + x];
    }
    const row = dt1d(f, width);
    for (let x = 0; x < width; x++) {
      d[y * width + x] = Math.sqrt(row[x]);
    }
  }
  return d;
}

/**
 * Detect foreground mask from RGBA data
 */
export function extractForegroundMask(rgba, width, height, threshold = 240) {
  const mask = new Uint8Array(width * height);
  let hasAlpha = false;

  // Check if non-opaque alpha exists
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 250) {
      hasAlpha = true;
      break;
    }
  }

  if (hasAlpha) {
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      // Foreground if alpha > 30
      mask[p] = rgba[i + 3] > 30 ? 1 : 0;
    }
  } else {
    // Detect background by sampling corners
    const corners = [0, (width - 1) * 4, (height - 1) * width * 4, (height * width - 1) * 4];
    let avgCornerLum = 0;
    for (const c of corners) {
      avgCornerLum += (rgba[c] * 0.299 + rgba[c + 1] * 0.587 + rgba[c + 2] * 0.114) / 4;
    }
    const lightBg = avgCornerLum > 128;

    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      const lum = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
      if (lightBg) {
        mask[p] = lum < threshold ? 1 : 0;
      } else {
        mask[p] = lum > (255 - threshold) ? 1 : 0;
      }
    }
  }

  return mask;
}

/**
 * Generate 3D Mesh vertices, normals, uvs, and indices from RGBA image
 */
export function generate3dMeshFromRgba(rgba, width, height, options = {}) {
  const {
    depth = 0.35,
    mode = 'balloon', // 'balloon' | 'relief' | 'extrude'
    detailBoost = 0.08,
    targetRes = 140
  } = options;

  // Compute step size to downsample grid cleanly
  const step = Math.max(1, Math.round(Math.max(width, height) / targetRes));
  const gw = Math.floor(width / step);
  const gh = Math.floor(height / step);

  // Extract full-resolution mask and downsample
  const fullMask = extractForegroundMask(rgba, width, height);
  const gridMask = new Uint8Array(gw * gh);
  const boundaryGrid = new Uint8Array(gw * gh);
  const luminance = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const srcX = Math.min(width - 1, gx * step);
      const srcY = Math.min(height - 1, gy * step);
      const srcIdx = srcY * width + srcX;
      gridMask[gy * gw + gx] = fullMask[srcIdx];
      boundaryGrid[gy * gw + gx] = fullMask[srcIdx] ? 0 : 1; // 1 for boundary/outside
      const r = rgba[srcIdx * 4];
      const g = rgba[srcIdx * 4 + 1];
      const b = rgba[srcIdx * 4 + 2];
      luminance[gy * gw + gx] = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
    }
  }

  // Check if anything was detected in foreground
  let fgCount = 0;
  for (let i = 0; i < gridMask.length; i++) {
    if (gridMask[i]) fgCount++;
  }
  if (fgCount === 0) {
    // Treat entire canvas as surface
    gridMask.fill(1);
    boundaryGrid.fill(0);
    // Add artificial border as boundary
    for (let x = 0; x < gw; x++) { boundaryGrid[x] = 1; boundaryGrid[(gh - 1) * gw + x] = 1; }
    for (let y = 0; y < gh; y++) { boundaryGrid[y * gw] = 1; boundaryGrid[y * gw + gw - 1] = 1; }
  }

  // 2D Euclidean Distance Transform on boundary
  const dist = euclideanDistanceTransform(boundaryGrid, gw, gh);
  let maxDist = 0;
  for (let i = 0; i < dist.length; i++) {
    if (gridMask[i] && dist[i] > maxDist) maxDist = dist[i];
  }
  if (maxDist <= 0) maxDist = 1;

  // Compute Height field Z
  const zFront = new Float32Array(gw * gh);
  const zBack = new Float32Array(gw * gh);
  const aspect = width / height;

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const idx = gy * gw + gx;
      if (!gridMask[idx]) continue;

      const normDist = Math.min(1, dist[idx] / maxDist);
      const lum = luminance[idx];
      const detail = (0.5 - lum) * detailBoost;

      let baseZ = 0;
      if (mode === 'balloon') {
        // Monster Mash / Teddy smooth inflation profile: sqrt(1 - (1 - d)^2)
        baseZ = depth * Math.sqrt(Math.max(0, 1 - Math.pow(1 - normDist, 2)));
        zFront[idx] = baseZ + detail * normDist;
        zBack[idx] = -baseZ - detail * normDist;
      } else if (mode === 'relief') {
        // Bas-relief: smooth sinusoidal rise with flat back
        baseZ = depth * Math.sin(normDist * (Math.PI / 2));
        zFront[idx] = baseZ + detail * normDist;
        zBack[idx] = 0;
      } else {
        // Extruded prism
        baseZ = depth * (normDist > 0.1 ? 1 : normDist * 10);
        zFront[idx] = baseZ;
        zBack[idx] = -baseZ;
      }
    }
  }

  // Triangulation: build vertex and index buffers
  const frontVertMap = new Int32Array(gw * gh).fill(-1);
  const backVertMap = new Int32Array(gw * gh).fill(-1);

  const posList = [];
  const normList = [];
  const uvList = [];
  const indexList = [];

  const addVertex = (x, y, z, u, v, nx, ny, nz) => {
    const vId = posList.length / 3;
    posList.push(x, y, z);
    normList.push(nx, ny, nz);
    uvList.push(u, v);
    return vId;
  };

  // Helper for normal approximation
  const getNormal = (gx, gy, zField, isBack = false) => {
    const zL = gx > 0 && gridMask[gy * gw + (gx - 1)] ? zField[gy * gw + (gx - 1)] : zField[gy * gw + gx];
    const zR = gx < gw - 1 && gridMask[gy * gw + (gx + 1)] ? zField[gy * gw + (gx + 1)] : zField[gy * gw + gx];
    const zD = gy > 0 && gridMask[(gy - 1) * gw + gx] ? zField[(gy - 1) * gw + gx] : zField[gy * gw + gx];
    const zU = gy < gh - 1 && gridMask[(gy + 1) * gw + gx] ? zField[(gy + 1) * gw + gx] : zField[gy * gw + gx];

    const dx = 2 / gw;
    const dy = 2 / gh;
    let nx = -(zR - zL) / dx;
    let ny = (zU - zD) / dy;
    let nz = isBack ? -1 : 1;

    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  };

  // 1. Generate Front and Back Vertices
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const idx = gy * gw + gx;
      if (!gridMask[idx]) continue;

      // Coordinate normalization to [-1, 1] centered
      const vx = ((gx / (gw - 1)) * 2 - 1) * (aspect >= 1 ? 1 : aspect);
      const vy = (1 - (gy / (gh - 1)) * 2) * (aspect >= 1 ? 1 / aspect : 1);
      const u = gx / (gw - 1);
      const v = 1 - (gy / (gh - 1));

      // Front vertex
      const [fnx, fny, fnz] = getNormal(gx, gy, zFront, false);
      frontVertMap[idx] = addVertex(vx, vy, zFront[idx], u, v, fnx, fny, fnz);

      // Back vertex
      const [bnx, bny, bnz] = getNormal(gx, gy, zBack, true);
      backVertMap[idx] = addVertex(vx, vy, zBack[idx], u, v, bnx, bny, bnz);
    }
  }

  // 2. Generate Triangles for Grid Quads
  for (let gy = 0; gy < gh - 1; gy++) {
    for (let gx = 0; gx < gw - 1; gx++) {
      const idxTL = gy * gw + gx;
      const idxTR = gy * gw + (gx + 1);
      const idxBL = (gy + 1) * gw + gx;
      const idxBR = (gy + 1) * gw + (gx + 1);

      const fTL = frontVertMap[idxTL];
      const fTR = frontVertMap[idxTR];
      const fBL = frontVertMap[idxBL];
      const fBR = frontVertMap[idxBR];

      // Front faces
      if (fTL !== -1 && fTR !== -1 && fBL !== -1 && fBR !== -1) {
        indexList.push(fTL, fBL, fTR);
        indexList.push(fTR, fBL, fBR);
      } else if (fTL !== -1 && fTR !== -1 && fBL !== -1) {
        indexList.push(fTL, fBL, fTR);
      } else if (fTR !== -1 && fBR !== -1 && fBL !== -1) {
        indexList.push(fTR, fBL, fBR);
      } else if (fTL !== -1 && fTR !== -1 && fBR !== -1) {
        indexList.push(fTL, fBR, fTR);
      } else if (fTL !== -1 && fBL !== -1 && fBR !== -1) {
        indexList.push(fTL, fBL, fBR);
      }

      // Back faces (reverse winding order)
      const bTL = backVertMap[idxTL];
      const bTR = backVertMap[idxTR];
      const bBL = backVertMap[idxBL];
      const bBR = backVertMap[idxBR];

      if (bTL !== -1 && bTR !== -1 && bBL !== -1 && bBR !== -1) {
        indexList.push(bTL, bTR, bBL);
        indexList.push(bTR, bBR, bBL);
      } else if (bTL !== -1 && bTR !== -1 && bBL !== -1) {
        indexList.push(bTL, bTR, bBL);
      } else if (bTR !== -1 && bBR !== -1 && bBL !== -1) {
        indexList.push(bTR, bBR, bBL);
      } else if (bTL !== -1 && bTR !== -1 && bBR !== -1) {
        indexList.push(bTL, bTR, bBR);
      } else if (bTL !== -1 && bBL !== -1 && bBR !== -1) {
        indexList.push(bTL, bBR, bBL);
      }

      // Side Seams: bridge front to back along borders
      // Horizontal seam
      if (gridMask[idxTL] !== gridMask[idxBL]) {
        if (gridMask[idxTL] && fTL !== -1 && fTR !== -1 && bTL !== -1 && bTR !== -1) {
          indexList.push(fTL, fTR, bTL);
          indexList.push(fTR, bTR, bTL);
        } else if (gridMask[idxBL] && fBL !== -1 && fBR !== -1 && bBL !== -1 && bBR !== -1) {
          indexList.push(fBL, bBL, fBR);
          indexList.push(fBR, bBL, bBR);
        }
      }
      // Vertical seam
      if (gridMask[idxTL] !== gridMask[idxTR]) {
        if (gridMask[idxTL] && fTL !== -1 && fBL !== -1 && bTL !== -1 && bBL !== -1) {
          indexList.push(fTL, bTL, fBL);
          indexList.push(fBL, bTL, bBL);
        } else if (gridMask[idxTR] && fTR !== -1 && fBR !== -1 && bTR !== -1 && bBR !== -1) {
          indexList.push(fTR, fBR, bTR);
          indexList.push(fBR, bBR, bTR);
        }
      }
    }
  }

  return {
    positions: new Float32Array(posList),
    normals: new Float32Array(normList),
    uvs: new Float32Array(uvList),
    indices: new Uint32Array(indexList)
  };
}

/**
 * Assemble binary glTF 2.0 (.glb) from geometry and optional embedded image
 */
export function buildGlb({ positions, normals, uvs, indices, imageBytes, mimeType = 'image/png' }) {
  const numVertices = positions.length / 3;
  const numIndices = indices.length;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  const pad4 = (len) => (4 - (len % 4)) % 4;

  const posBytes = new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength);
  const normBytes = new Uint8Array(normals.buffer, normals.byteOffset, normals.byteLength);
  const uvBytes = new Uint8Array(uvs.buffer, uvs.byteOffset, uvs.byteLength);
  const idxBytes = new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength);
  const imgBytes = imageBytes ? new Uint8Array(imageBytes.buffer, imageBytes.byteOffset, imageBytes.byteLength) : new Uint8Array(0);

  let offset = 0;
  const posOffset = offset; offset += posBytes.byteLength;
  const normOffset = offset; offset += normBytes.byteLength;
  const uvOffset = offset; offset += uvBytes.byteLength;
  const idxOffset = offset; offset += idxBytes.byteLength;
  const padIdx = pad4(offset); offset += padIdx;
  const imgOffset = offset; offset += imgBytes.byteLength;
  const padImg = pad4(offset); offset += padImg;
  const totalBinLength = offset;

  const binBuffer = new Uint8Array(totalBinLength);
  binBuffer.set(posBytes, posOffset);
  binBuffer.set(normBytes, normOffset);
  binBuffer.set(uvBytes, uvOffset);
  binBuffer.set(idxBytes, idxOffset);
  if (imgBytes.length) binBuffer.set(imgBytes, imgOffset);

  const bufferViews = [
    { buffer: 0, byteOffset: posOffset, byteLength: posBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: normOffset, byteLength: normBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: idxOffset, byteLength: idxBytes.byteLength, target: 34963 }
  ];

  const accessors = [
    { bufferView: 0, byteOffset: 0, componentType: 5126, count: numVertices, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
    { bufferView: 1, byteOffset: 0, componentType: 5126, count: numVertices, type: 'VEC3' },
    { bufferView: 2, byteOffset: 0, componentType: 5126, count: numVertices, type: 'VEC2' },
    { bufferView: 3, byteOffset: 0, componentType: 5125, count: numIndices, type: 'SCALAR' }
  ];

  const gltf = {
    asset: { version: '2.0', generator: 'AirPen-OnDevice-3D' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
        indices: 3,
        material: 0
      }]
    }],
    materials: [{
      pbrMetallicRoughness: {
        metallicFactor: 0.15,
        roughnessFactor: 0.55,
        ...(imgBytes.length ? { baseColorTexture: { index: 0 } } : {})
      },
      doubleSided: true
    }],
    buffers: [{ byteLength: totalBinLength }]
  };

  if (imgBytes.length) {
    bufferViews.push({ buffer: 0, byteOffset: imgOffset, byteLength: imgBytes.byteLength });
    gltf.images = [{ bufferView: 4, mimeType }];
    gltf.textures = [{ sampler: 0, source: 0 }];
    gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
  }

  gltf.bufferViews = bufferViews;
  gltf.accessors = accessors;

  const jsonText = JSON.stringify(gltf);
  const jsonBytes = new TextEncoder().encode(jsonText);
  const jsonPad = pad4(jsonBytes.byteLength);
  const jsonChunkLength = jsonBytes.byteLength + jsonPad;

  const totalLength = 12 + 8 + jsonChunkLength + 8 + totalBinLength;
  const glb = new Uint8Array(totalLength);
  const view = new DataView(glb.buffer);

  // Header
  view.setUint32(0, 0x46546C67, true); // 'glTF'
  view.setUint32(4, 2, true);          // version 2
  view.setUint32(8, totalLength, true);

  // JSON Chunk
  view.setUint32(12, jsonChunkLength, true);
  view.setUint32(16, 0x4E4F534A, true); // 'JSON'
  glb.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i++) glb[20 + jsonBytes.byteLength + i] = 0x20;

  // BIN Chunk
  const binHeaderOffset = 20 + jsonChunkLength;
  view.setUint32(binHeaderOffset, totalBinLength, true);
  view.setUint32(binHeaderOffset + 4, 0x004E4942, true); // 'BIN\0'
  glb.set(binBuffer, binHeaderOffset + 8);

  return glb;
}
