import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  removeHooks,
  smoothPolyline,
  isStraightLine,
  isCircleOrEllipse,
  snapToOrthogonal,
  snapToExisting,
  beautifyStroke,
  beautifyAllStrokes
} from '../public/js/beautifier.mjs';

test('removeHooks trims sharp jerk points at stroke start and end', () => {
  const hooked = [
    { x: 0, y: 15 },
    { x: 2, y: 0 },
    { x: 20, y: 0 },
    { x: 40, y: 0 },
    { x: 60, y: 0 }
  ];
  const cleaned = removeHooks(hooked);
  assert.ok(cleaned.length < hooked.length, 'Entry hook should be trimmed');
  assert.equal(cleaned[0].y, 0, 'Cleaned stroke should start on horizontal trajectory');
});

test('isStraightLine recognizes wobbly house walls and roofs', () => {
  // Wobbly horizontal wall with hand tremors: (0, 100) -> (250, 100)
  const wobblyWall = [
    { x: 0, y: 100 },
    { x: 40, y: 105 },
    { x: 80, y: 94 },
    { x: 130, y: 106 },
    { x: 190, y: 96 },
    { x: 250, y: 102 }
  ];
  assert.equal(isStraightLine(wobblyWall), true, 'Wobbly wall should be classified as straight');

  // Wobbly diagonal roof: (0, 100) -> (100, 0)
  const wobblyRoof = [
    { x: 0, y: 100 },
    { x: 25, y: 78 },
    { x: 50, y: 48 },
    { x: 75, y: 22 },
    { x: 100, y: 0 }
  ];
  assert.equal(isStraightLine(wobblyRoof), true, 'Diagonal roof should be classified as straight');

  // Clear curve (semicircle arch): should NOT be classified as straight
  const curvedArch = [];
  for (let a = 0; a <= Math.PI; a += 0.3) {
    curvedArch.push({ x: 100 + 80 * Math.cos(a), y: 100 - 80 * Math.sin(a) });
  }
  assert.equal(isStraightLine(curvedArch), false, 'Curved arch should not be straight');
});

test('snapToOrthogonal aligns nearly horizontal and vertical lines', () => {
  // Line with small slope angle (nearly horizontal)
  const start = { x: 50, y: 100 };
  const nearHoriz = { x: 300, y: 104 };
  const snappedH = snapToOrthogonal(start, nearHoriz);
  assert.equal(snappedH.y, 100, 'Horizontal line should snap y to start.y');

  // Line with small slope angle (nearly vertical)
  const nearVert = { x: 53, y: 400 };
  const snappedV = snapToOrthogonal(start, nearVert);
  assert.equal(snappedV.x, 50, 'Vertical line should snap x to start.x');
});

test('snapToExisting snaps new stroke endpoint to nearby corner junction', () => {
  // Existing left wall: (50, 50) to (50, 300)
  const existingWall = {
    points: [{ x: 50, y: 50 }, { x: 50, y: 300 }],
    color: '#000',
    size: 4
  };

  // User starts drawing a floor starting at (56, 296) - within 15px of (50, 300)
  const snapped = snapToExisting({ x: 56, y: 296 }, [existingWall], 20);
  assert.deepEqual(snapped, { x: 50, y: 300 }, 'Junction should snap exactly to the wall corner');
});

test('beautifyStroke transforms a wobbly house wall into a crisp straight line', () => {
  const wobblyStroke = {
    points: [
      { x: 100, y: 200 },
      { x: 150, y: 208 },
      { x: 200, y: 194 },
      { x: 250, y: 206 },
      { x: 300, y: 201 }
    ],
    color: '#6c4cff',
    size: 10,
    brush: 'ink'
  };

  const refined = beautifyStroke(wobblyStroke);
  assert.equal(refined.regularizedType, 'line');
  // All points should now lie on a horizontal line (y = 200)
  for (const pt of refined.points) {
    assert.equal(pt.y, 200, `Point (${pt.x}, ${pt.y}) should be regularized to y = 200`);
  }
});

test('isCircleOrEllipse recognizes closed hand-drawn loops and beautifies them', () => {
  // Hand-drawn wobbly circle with radius ~60 around (150, 150)
  const wobblyCircle = [];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const th = (i / steps) * Math.PI * 2;
    const jitter = (i % 2 === 0 ? 3 : -3);
    wobblyCircle.push({
      x: 150 + (60 + jitter) * Math.cos(th),
      y: 150 + (60 + jitter) * Math.sin(th)
    });
  }

  const stroke = { points: wobblyCircle, color: '#ff5678', size: 6, brush: 'ink' };
  const refined = beautifyStroke(stroke);
  assert.equal(refined.regularizedType, 'circle', 'Should regularize loop into circle');
  assert.ok(refined.points.length >= 40);
});

test('smoothPolyline reduces high-frequency jitter on curved strokes', () => {
  const noisy = [
    { x: 0, y: 0 },
    { x: 10, y: 10 },
    { x: 20, y: 2 },
    { x: 30, y: 14 },
    { x: 40, y: 5 },
    { x: 50, y: 20 }
  ];
  const smoothed = smoothPolyline(noisy, 3, 0.4);
  assert.equal(smoothed.length, noisy.length);
  // Intermediate points should be smoothed
  assert.ok(smoothed[2].y > noisy[2].y, 'Valley should be smoothed upward');
  assert.ok(smoothed[3].y < noisy[3].y, 'Peak should be smoothed downward');
});
