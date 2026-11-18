// Auto-Rigging & Kinematic Skinning Engine for 3D Drawings
// Features:
// 1. Anatomical / Extremity Skeleton Extraction from 3D vertices
// 2. Smooth Linear Blend Skinning (LBS) weight computation with distance decay
// 3. Real-time Kinematic Hand Landmark Mapping (MediaPipe 21 landmarks -> 3D bones)
// 4. Real-time vertex position & normal deformation

export const BONES = [
  'root',       // Pelvis / base center
  'chest',      // Torso / spine center
  'head',       // Head & neck
  'leftArm',    // Left shoulder -> elbow -> hand
  'rightArm',   // Right shoulder -> elbow -> hand
  'leftLeg',    // Left hip -> foot
  'rightLeg'    // Right hip -> foot
];

/**
 * Detect anatomical skeleton joints from 3D mesh vertex positions
 * @param {Float32Array} positions - [x0, y0, z0, x1, y1, z1, ...]
 * @returns {Object} joints dictionary { [name]: { x, y, z } }
 */
export function extractSkeletonJoints(positions) {
  if (!positions || positions.length < 9) {
    return {
      root: { x: 0, y: -0.2, z: 0 },
      chest: { x: 0, y: 0.1, z: 0 },
      head: { x: 0, y: 0.5, z: 0 },
      leftArm: { x: -0.4, y: 0.1, z: 0 },
      rightArm: { x: 0.4, y: 0.1, z: 0 },
      leftLeg: { x: -0.2, y: -0.6, z: 0 },
      rightLeg: { x: 0.2, y: -0.6, z: 0 }
    };
  }

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const height = Math.max(0.1, maxY - minY);
  const width = Math.max(0.1, maxX - minX);

  return {
    root: { x: cx, y: minY + height * 0.35, z: 0 },
    chest: { x: cx, y: minY + height * 0.65, z: 0 },
    head: { x: cx, y: minY + height * 0.90, z: 0 },
    leftArm: { x: minX + width * 0.08, y: minY + height * 0.65, z: 0 },
    rightArm: { x: maxX - width * 0.08, y: minY + height * 0.65, z: 0 },
    leftLeg: { x: cx - width * 0.22, y: minY + height * 0.08, z: 0 },
    rightLeg: { x: cx + width * 0.22, y: minY + height * 0.08, z: 0 }
  };
}

/**
 * Distance from point P to line segment AB in 3D
 */
export function pointToSegmentDistSq(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq < 1e-8) return apx * apx + apy * apy + apz * apz;

  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLenSq));
  const projX = a.x + t * abx;
  const projY = a.y + t * aby;
  const projZ = a.z + t * abz;

  const dx = p.x - projX, dy = p.y - projY, dz = p.z - projZ;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Compute Linear Blend Skinning (LBS) weights for each vertex to the bone segments
 * @param {Float32Array} positions - [x0, y0, z0, ...]
 * @param {Object} joints - Joint positions from extractSkeletonJoints
 * @returns {Array<{ boneIndices: number[], weights: number[] }>} per-vertex weights
 */
export function computeSkinningWeights(positions, joints) {
  // Define unique bone segments
  const boneDefs = [
    { name: 'root', a: { x: joints.root.x, y: joints.root.y - 0.15, z: joints.root.z }, b: joints.root },
    { name: 'chest', a: joints.root, b: joints.chest },
    { name: 'head', a: joints.chest, b: joints.head },
    { name: 'leftArm', a: joints.chest, b: joints.leftArm },
    { name: 'rightArm', a: joints.chest, b: joints.rightArm },
    { name: 'leftLeg', a: joints.root, b: joints.leftLeg },
    { name: 'rightLeg', a: joints.root, b: joints.rightLeg }
  ];

  const numVertices = positions.length / 3;
  const skinData = new Array(numVertices);

  for (let i = 0; i < numVertices; i++) {
    const vx = positions[i * 3];
    const vy = positions[i * 3 + 1];
    const vz = positions[i * 3 + 2];
    const p = { x: vx, y: vy, z: vz };

    const dists = [];
    let sumWeight = 0;

    for (let b = 0; b < boneDefs.length; b++) {
      const dSq = pointToSegmentDistSq(p, boneDefs[b].a, boneDefs[b].b);
      // Inverse distance squared with smoothing epsilon
      const weight = 1 / Math.pow(dSq + 0.008, 1.8);
      dists.push({ boneIndex: b, weight });
      sumWeight += weight;
    }

    // Sort to keep top 3 bone influences
    dists.sort((a, b) => b.weight - a.weight);
    const top = dists.slice(0, 3);
    const topSum = top.reduce((acc, val) => acc + val.weight, 0) || 1;

    skinData[i] = {
      boneIndices: top.map(t => t.boneIndex),
      weights: top.map(t => t.weight / topSum)
    };
  }

  return skinData;
}

/**
 * Map MediaPipe 21 Hand Landmarks into 3D Puppet Joint Targets
 * @param {Array<{x: number, y: number, z: number}>} landmarks - MediaPipe 21 landmarks
 * @param {Object} baseJoints - Rest pose joints from extractSkeletonJoints
 * @returns {Object} Target joint positions { [name]: { x, y, z } }
 */
export function mapHandToPuppet(landmarks, baseJoints, options = {}) {
  const { scale = 1.0, mirror = true } = options;
  if (!landmarks || landmarks.length < 21) {
    return { ...baseJoints };
  }

  // MediaPipe landmarks:
  // 0: Wrist, 4: Thumb tip, 8: Index tip, 9: Middle MCP, 12: Middle tip, 20: Pinky tip
  const wrist = landmarks[0];
  const middleMcp = landmarks[9];
  const middleTip = landmarks[12];
  const thumbTip = landmarks[4];
  const pinkyTip = landmarks[20];
  const indexTip = landmarks[8];

  // Invert X if mirrored for intuitive puppet reflection
  const getX = p => (mirror ? (0.5 - p.x) : (p.x - 0.5)) * 2.2 * scale;
  const getY = p => (0.5 - p.y) * 2.2 * scale;
  const getZ = p => -(p.z || 0) * 2.5 * scale;

  // Hand translation & tilt
  const palmCenter = {
    x: (getX(wrist) + getX(middleMcp)) * 0.5,
    y: (getY(wrist) + getY(middleMcp)) * 0.5,
    z: (getZ(wrist) + getZ(middleMcp)) * 0.5
  };

  // Middle finger vector (controls spine & head angle)
  const headVector = {
    x: getX(middleTip) - getX(middleMcp),
    y: getY(middleTip) - getY(middleMcp),
    z: getZ(middleTip) - getZ(middleMcp)
  };

  // Thumb vector (controls Left Arm)
  const leftArmVector = {
    x: getX(thumbTip) - getX(middleMcp),
    y: getY(thumbTip) - getY(middleMcp),
    z: getZ(thumbTip) - getZ(middleMcp)
  };

  // Pinky / Index vector (controls Right Arm)
  const rightArmVector = {
    x: getX(pinkyTip) - getX(middleMcp),
    y: getY(pinkyTip) - getY(middleMcp),
    z: getZ(pinkyTip) - getZ(middleMcp)
  };

  // Puppet root translates with palm position
  const currentRoot = {
    x: baseJoints.root.x + palmCenter.x * 0.8,
    y: baseJoints.root.y + palmCenter.y * 0.8,
    z: baseJoints.root.z + palmCenter.z * 0.8
  };

  const currentChest = {
    x: baseJoints.chest.x + palmCenter.x * 0.9,
    y: baseJoints.chest.y + palmCenter.y * 0.9,
    z: baseJoints.chest.z + palmCenter.z * 0.9
  };

  const currentHead = {
    x: currentChest.x + (baseJoints.head.x - baseJoints.chest.x) + headVector.x * 1.2,
    y: currentChest.y + (baseJoints.head.y - baseJoints.chest.y) + headVector.y * 1.2,
    z: currentChest.z + (baseJoints.head.z - baseJoints.chest.z) + headVector.z * 1.2
  };

  const currentLeftArm = {
    x: currentChest.x + (baseJoints.leftArm.x - baseJoints.chest.x) + leftArmVector.x * 1.5,
    y: currentChest.y + (baseJoints.leftArm.y - baseJoints.chest.y) + leftArmVector.y * 1.5,
    z: currentChest.z + (baseJoints.leftArm.z - baseJoints.chest.z) + leftArmVector.z * 1.5
  };

  const currentRightArm = {
    x: currentChest.x + (baseJoints.rightArm.x - baseJoints.chest.x) + rightArmVector.x * 1.5,
    y: currentChest.y + (baseJoints.rightArm.y - baseJoints.chest.y) + rightArmVector.y * 1.5,
    z: currentChest.z + (baseJoints.rightArm.z - baseJoints.chest.z) + rightArmVector.z * 1.5
  };

  // Legs react with natural bounce / stance based on root movement
  const currentLeftLeg = {
    x: currentRoot.x + (baseJoints.leftLeg.x - baseJoints.root.x) - palmCenter.x * 0.2,
    y: baseJoints.leftLeg.y,
    z: baseJoints.leftLeg.z
  };

  const currentRightLeg = {
    x: currentRoot.x + (baseJoints.rightLeg.x - baseJoints.root.x) - palmCenter.x * 0.2,
    y: baseJoints.rightLeg.y,
    z: baseJoints.rightLeg.z
  };

  return {
    root: currentRoot,
    chest: currentChest,
    head: currentHead,
    leftArm: currentLeftArm,
    rightArm: currentRightArm,
    leftLeg: currentLeftLeg,
    rightLeg: currentRightLeg
  };
}

/**
 * Deform 3D vertex positions using Linear Blend Skinning given base and target joints
 * @param {Float32Array} restPositions - original mesh vertices
 * @param {Float32Array} outputPositions - target array to write deformed vertices
 * @param {Array<{ boneIndices: number[], weights: number[] }>} skinWeights
 * @param {Object} restJoints
 * @param {Object} targetJoints
 */
export function deformMesh(restPositions, outputPositions, skinWeights, restJoints, targetJoints) {
  const boneNames = BONES;
  const boneDisplacements = boneNames.map(name => {
    const r = restJoints[name] || { x: 0, y: 0, z: 0 };
    const t = targetJoints[name] || r;
    return {
      dx: t.x - r.x,
      dy: t.y - r.y,
      dz: t.z - r.z
    };
  });

  const numVertices = restPositions.length / 3;
  for (let i = 0; i < numVertices; i++) {
    const idx3 = i * 3;
    const rx = restPositions[idx3];
    const ry = restPositions[idx3 + 1];
    const rz = restPositions[idx3 + 2];

    const skin = skinWeights[i];
    let totalDx = 0, totalDy = 0, totalDz = 0;

    for (let k = 0; k < skin.boneIndices.length; k++) {
      const bIdx = skin.boneIndices[k];
      const w = skin.weights[k];
      const disp = boneDisplacements[bIdx];
      totalDx += disp.dx * w;
      totalDy += disp.dy * w;
      totalDz += disp.dz * w;
    }

    outputPositions[idx3] = rx + totalDx;
    outputPositions[idx3 + 1] = ry + totalDy;
    outputPositions[idx3 + 2] = rz + totalDz;
  }
}
