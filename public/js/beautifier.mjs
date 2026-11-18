// Stroke Beautification, Anomaly Removal & Geometric Regularization Engine
// Implements:
// 1. Hook / tremor anomaly removal (entry & exit jerk trimming)
// 2. Straight line detection & orthogonal snapping (walls, roofs, floors)
// 3. Corner & junction snapping (closing shapes so polygons seal)
// 4. Circular / elliptical loop regularization
// 5. Curvature-preserving Laplacian stroke smoothing

/**
 * Remove entry and exit hook anomalies caused by pinch initiation and release
 */
export function removeHooks(points, maxHookLen = 30, minAngleRad = 1.0) {
  if (points.length < 5) return points.map(p => ({ ...p }));
  let pts = points.map(p => ({ ...p }));

  // Check start hook
  const vEntry = { x: pts[1].x - pts[0].x, y: pts[1].y - pts[0].y };
  const entryLen = Math.hypot(vEntry.x, vEntry.y);
  if (entryLen > 0 && entryLen < maxHookLen) {
    const refIdx = Math.min(5, pts.length - 1);
    const vMain = { x: pts[refIdx].x - pts[1].x, y: pts[refIdx].y - pts[1].y };
    const mainLen = Math.hypot(vMain.x, vMain.y);
    if (mainLen > 0) {
      const cosA = (vEntry.x * vMain.x + vEntry.y * vMain.y) / (entryLen * mainLen);
      const angle = Math.acos(Math.max(-1, Math.min(1, cosA)));
      if (angle > minAngleRad) {
        pts = pts.slice(1);
      }
    }
  }

  // Check end hook
  const n = pts.length;
  if (n >= 5) {
    const vExit = { x: pts[n - 1].x - pts[n - 2].x, y: pts[n - 1].y - pts[n - 2].y };
    const exitLen = Math.hypot(vExit.x, vExit.y);
    if (exitLen > 0 && exitLen < maxHookLen) {
      const refIdx = Math.max(0, n - 6);
      const vMain = { x: pts[n - 2].x - pts[refIdx].x, y: pts[n - 2].y - pts[refIdx].y };
      const mainLen = Math.hypot(vMain.x, vMain.y);
      if (mainLen > 0) {
        const cosA = (vExit.x * vMain.x + vExit.y * vMain.y) / (exitLen * mainLen);
        const angle = Math.acos(Math.max(-1, Math.min(1, cosA)));
        if (angle > minAngleRad) {
          pts = pts.slice(0, n - 1);
        }
      }
    }
  }

  return pts;
}

/**
 * Smooth polyline using weighted Laplacian smoothing
 */
export function smoothPolyline(points, iterations = 2, weight = 0.35) {
  if (points.length < 3) return points.map(p => ({ ...p }));
  let current = points.map(p => ({ ...p }));

  for (let iter = 0; iter < iterations; iter++) {
    const next = [ { ...current[0] } ];
    for (let i = 1; i < current.length - 1; i++) {
      const prev = current[i - 1];
      const curr = current[i];
      const fwd = current[i + 1];
      next.push({
        x: curr.x * (1 - weight) + (prev.x + fwd.x) * 0.5 * weight,
        y: curr.y * (1 - weight) + (prev.y + fwd.y) * 0.5 * weight
      });
    }
    next.push({ ...current[current.length - 1] });
    current = next;
  }
  return current;
}

/**
 * Measure max perpendicular deviation of points from the chord connecting start to end
 */
export function getChordDeviation(points) {
  if (points.length < 3) return { maxDev: 0, chordLen: 0, arcLen: 0 };
  const start = points[0], end = points[points.length - 1];
  const chordLen = Math.hypot(end.x - start.x, end.y - start.y);
  if (chordLen < 1e-4) return { maxDev: 0, chordLen: 0, arcLen: 0 };

  let maxDev = 0;
  let arcLen = 0;
  for (let i = 1; i < points.length; i++) {
    arcLen += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    if (i < points.length - 1) {
      const p = points[i];
      const num = Math.abs((end.y - start.y) * p.x - (end.x - start.x) * p.y + end.x * start.y - end.y * start.x);
      const dev = num / chordLen;
      if (dev > maxDev) maxDev = dev;
    }
  }

  return { maxDev, chordLen, arcLen };
}

/**
 * Check if stroke is an intended straight line
 */
export function isStraightLine(points, maxDevThreshold = 22, minStraightnessRatio = 0.88) {
  if (points.length < 2) return false;
  if (points.length === 2) return true;

  const { maxDev, chordLen, arcLen } = getChordDeviation(points);
  if (chordLen < 20) return false;

  const straightnessRatio = arcLen > 0 ? (chordLen / arcLen) : 1;
  return maxDev <= maxDevThreshold && straightnessRatio >= minStraightnessRatio;
}

/**
 * Check if stroke is a closed circular or elliptical shape
 */
export function isCircleOrEllipse(points, closureDist = 45, maxRadiusVariance = 0.28) {
  if (points.length < 12) return null;
  const start = points[0], end = points[points.length - 1];
  if (Math.hypot(end.x - start.x, end.y - start.y) > closureDist) return null;

  // Calculate centroid
  let cx = 0, cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= points.length;
  cy /= points.length;

  // Measure radii
  const radii = points.map(p => Math.hypot(p.x - cx, p.y - cy));
  const avgR = radii.reduce((a, b) => a + b, 0) / radii.length;
  if (avgR < 15) return null;

  let variance = 0;
  for (const r of radii) variance += Math.pow(r - avgR, 2);
  const stdDev = Math.sqrt(variance / radii.length);

  if (stdDev / avgR <= maxRadiusVariance) {
    return { cx, cy, r: avgR };
  }
  return null;
}

/**
 * Snap coordinate to horizontal or vertical if close to axis (within tolerance angle)
 */
export function snapToOrthogonal(start, end, angleThresholdRad = 0.16) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const angle = Math.abs(Math.atan2(dy, dx));

  // Near Horizontal (0 or PI)
  if (angle < angleThresholdRad || Math.abs(angle - Math.PI) < angleThresholdRad) {
    return { x: end.x, y: start.y };
  }
  // Near Vertical (PI / 2)
  if (Math.abs(angle - Math.PI / 2) < angleThresholdRad) {
    return { x: start.x, y: end.y };
  }
  return { ...end };
}

/**
 * Snap endpoint to existing stroke endpoints or vertices within threshold
 */
export function snapToExisting(point, existingStrokes, snapRadius = 24) {
  let closest = null;
  let minDist = snapRadius;

  for (const s of existingStrokes) {
    if (!s.points || s.points.length === 0) continue;
    // Check start and end of other stroke first
    const candidates = [s.points[0], s.points[s.points.length - 1]];
    for (const c of candidates) {
      const d = Math.hypot(point.x - c.x, point.y - c.y);
      if (d < minDist) {
        minDist = d;
        closest = { x: c.x, y: c.y };
      }
    }
  }

  return closest || { ...point };
}

/**
 * Regularize and beautify a newly completed stroke
 */
export function beautifyStroke(stroke, existingStrokes = [], options = {}) {
  const {
    enableStraightening = true,
    enableOrthogonalSnap = true,
    enableCornerSnap = true,
    enableCircleFit = true,
    enableSmoothing = true
  } = options;

  if (!stroke || !stroke.points || stroke.points.length < 2) return stroke;

  // 1. Remove hook anomalies
  let pts = removeHooks(stroke.points);
  if (pts.length < 2) pts = stroke.points.map(p => ({ ...p }));

  // 2. Check for Circle / Ellipse primitive
  if (enableCircleFit) {
    const circle = isCircleOrEllipse(pts);
    if (circle) {
      const refinedCircle = [];
      const steps = 48;
      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        refinedCircle.push({
          x: circle.cx + circle.r * Math.cos(theta),
          y: circle.cy + circle.r * Math.sin(theta)
        });
      }
      return { ...stroke, points: refinedCircle, regularizedType: 'circle' };
    }
  }

  // 3. Check for Straight Line (e.g. wall, roof, floor of a house)
  if (enableStraightening && isStraightLine(pts)) {
    let start = { ...pts[0] };
    let end = { ...pts[pts.length - 1] };

    // Snap to existing junctions first
    if (enableCornerSnap && existingStrokes.length > 0) {
      start = snapToExisting(start, existingStrokes);
      end = snapToExisting(end, existingStrokes);
    }

    // Snap orthogonal if almost straight H/V
    if (enableOrthogonalSnap) {
      end = snapToOrthogonal(start, end);
    }

    // Generate crisp equidistant points along the line
    const numPoints = Math.max(10, Math.round(Math.hypot(end.x - start.x, end.y - start.y) / 12));
    const straightPoints = [];
    for (let i = 0; i <= numPoints; i++) {
      const t = i / numPoints;
      straightPoints.push({
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t
      });
    }

    return { ...stroke, points: straightPoints, regularizedType: 'line' };
  }

  // 4. Organic Curve Smoothing (for freehand curved shapes)
  if (enableSmoothing) {
    pts = smoothPolyline(pts, 3, 0.4);
  }

  // Corner snap freehand endpoints if close to other strokes
  if (enableCornerSnap && existingStrokes.length > 0) {
    pts[0] = snapToExisting(pts[0], existingStrokes);
    pts[pts.length - 1] = snapToExisting(pts[pts.length - 1], existingStrokes);
  }

  return { ...stroke, points: pts, regularizedType: 'smooth-curve' };
}

/**
 * Beautify all strokes in a drawing globally, connecting corners and cleaning polylines
 */
export function beautifyAllStrokes(strokes, options = {}) {
  const result = [];
  for (let i = 0; i < strokes.length; i++) {
    const otherStrokes = [...result, ...strokes.slice(i + 1)];
    result.push(beautifyStroke(strokes[i], otherStrokes, options));
  }
  return result;
}
