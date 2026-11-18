import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSkeletonJoints,
  pointToSegmentDistSq,
  computeSkinningWeights,
  mapHandToPuppet,
  deformMesh,
  BONES
} from '../public/js/rigging.mjs';

test('extractSkeletonJoints creates anatomical joint hierarchy', () => {
  // A box figure from (-1, -1, 0) to (1, 1, 0.2)
  const pos = new Float32Array([
    -1, -1, 0,
     1, -1, 0,
    -1,  1, 0,
     1,  1, 0,
     0,  0, 0.2
  ]);

  const joints = extractSkeletonJoints(pos);
  assert.ok(joints.head.y > joints.chest.y, 'Head must be above chest');
  assert.ok(joints.chest.y > joints.root.y, 'Chest must be above root');
  assert.ok(joints.root.y > joints.leftLeg.y, 'Root must be above legs');
  assert.ok(joints.leftArm.x < joints.chest.x, 'Left arm must be to the left of chest');
  assert.ok(joints.rightArm.x > joints.chest.x, 'Right arm must be to the right of chest');
});

test('pointToSegmentDistSq computes accurate 3D distance', () => {
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: 0, y: 10, z: 0 };
  const p = { x: 3, y: 5, z: 4 };

  const dSq = pointToSegmentDistSq(p, a, b);
  // Distance to (0, 5, 0) is sqrt(3^2 + 0^2 + 4^2) = 5 -> dSq = 25
  assert.equal(Math.round(dSq), 25);
});

test('computeSkinningWeights produces normalized weights summing to 1.0', () => {
  const joints = {
    root: { x: 0, y: -0.2, z: 0 },
    chest: { x: 0, y: 0.1, z: 0 },
    head: { x: 0, y: 0.5, z: 0 },
    leftArm: { x: -0.5, y: 0.1, z: 0 },
    rightArm: { x: 0.5, y: 0.1, z: 0 },
    leftLeg: { x: -0.2, y: -0.6, z: 0 },
    rightLeg: { x: 0.2, y: -0.6, z: 0 }
  };

  // Vertex near the head (0, 0.5, 0) and vertex near left hand (-0.5, 0.1, 0)
  const pos = new Float32Array([
    0, 0.5, 0,
    -0.5, 0.1, 0
  ]);

  const weights = computeSkinningWeights(pos, joints);
  assert.equal(weights.length, 2);

  // Sum of weights must equal 1.0
  for (const skin of weights) {
    const sum = skin.weights.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-4, 'Weights must sum to 1.0');
  }

  // First vertex (at head) should have head bone as highest weight
  const headBoneIdx = BONES.indexOf('head');
  assert.equal(weights[0].boneIndices[0], headBoneIdx, 'Vertex near head should bind to head bone');
});

test('mapHandToPuppet drives joints based on MediaPipe hand landmarks', () => {
  const restJoints = {
    root: { x: 0, y: -0.2, z: 0 },
    chest: { x: 0, y: 0.1, z: 0 },
    head: { x: 0, y: 0.5, z: 0 },
    leftArm: { x: -0.5, y: 0.1, z: 0 },
    rightArm: { x: 0.5, y: 0.1, z: 0 },
    leftLeg: { x: -0.2, y: -0.6, z: 0 },
    rightLeg: { x: 0.2, y: -0.6, z: 0 }
  };

  // Synthetic 21 hand landmarks
  const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  // Move middle fingertip (12) upwards
  landmarks[12] = { x: 0.5, y: 0.2, z: 0 };
  // Move thumb tip (4) to the left
  landmarks[4] = { x: 0.2, y: 0.5, z: 0 };

  const target = mapHandToPuppet(landmarks, restJoints, { mirror: false });
  assert.ok(target.head.y > restJoints.head.y, 'Head joint should tilt upward with middle finger');
  assert.ok(target.leftArm.x < restJoints.leftArm.x, 'Left arm should stretch outward with thumb');
});

test('deformMesh applies real-time vertex displacement', () => {
  const restPos = new Float32Array([0, 0.5, 0]); // Vertex at head
  const outPos = new Float32Array(3);
  const restJoints = {
    head: { x: 0, y: 0.5, z: 0 }
  };
  const targetJoints = {
    head: { x: 0.2, y: 0.8, z: 0.1 } // Head moved by hand
  };
  const skinWeights = [{
    boneIndices: [BONES.indexOf('head')],
    weights: [1.0]
  }];

  deformMesh(restPos, outPos, skinWeights, restJoints, targetJoints);
  assert.ok(Math.abs(outPos[0] - 0.2) < 1e-4, 'Vertex X should match head displacement');
  assert.ok(Math.abs(outPos[1] - 0.8) < 1e-4, 'Vertex Y should match head displacement');
  assert.ok(Math.abs(outPos[2] - 0.1) < 1e-4, 'Vertex Z should match head displacement');
});
