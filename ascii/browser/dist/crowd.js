import { collegeSocialFlows } from './campus-events.js';

// A stochastic college-life flow model: class changes, daytime campus trips,
// light weekend/night traffic, and recurring Tuesday/Thursday social routes.
// Routes use the game's collision mask so walkers stay on mapped paths/grounds.
const LAT = 37.872, LON = -122.260, MX = 111320 * Math.cos(LAT * Math.PI / 180), MY = 110990;
const CELL = 2, SUB = 4;               // 2 m nav cells built from the 0.5 m collision bitmask
const PEOPLE_PER_WALKER = 10;
const MAX_WALKERS = 1800;
// Campus entrances (lat, lon) and the share of off-campus trips that use each.
export const GATES = [
  { name: 'Sather Gate · Telegraph', lat: 37.86902, lon: -122.25898, share: 0.3 },
  { name: 'Bancroft & Dana', lat: 37.8689, lon: -122.2617, share: 0.12 },
  { name: 'Bancroft & College', lat: 37.86905, lon: -122.25485, share: 0.13 },
  { name: 'West Crescent · BART', lat: 37.87043, lon: -122.26637, share: 0.17 },
  { name: 'Oxford & University', lat: 37.8728, lon: -122.2662, share: 0.05 },
  { name: 'North Gate', lat: 37.87525, lon: -122.25985, share: 0.15 },
  { name: 'Hearst & Le Roy', lat: 37.8758, lon: -122.2577, share: 0.05 },
  { name: 'Gayley Road', lat: 37.8717, lon: -122.2533, share: 0.03 }
];
// Non-class destinations for ambient trips; libraries dominate in RRR week.
const HUBS = [
  ['Doe Memorial Library', 3, 1], ['Moffitt Undergraduate Library', 3, 1], ['Martin Luther King Jr. Student Union', 2.5, 0],
  ['Recreational Sports Facility', 1.5, 0], ['Sproul Hall', 1, 0], ['C V Starr East Asian Library', 0.8, 1],
  ['Valley Life Sciences Building', 1, 0.5], ['Eshleman Hall', 1, 0], ['Evans Hall', 0.6, 0], ['Chou Hall (North Academic Building)', 0.6, 0.5]
];
// Southside nightlife destinations sit on or just beyond the walkable campus edge.
const SOCIAL_DESTINATIONS = [
  { name: 'Frat Row · Piedmont', lat: 37.8694, lon: -122.2527, weight: 0.56 },
  { name: 'Kip’s · Durant Avenue', lat: 37.8674, lon: -122.2584, weight: 0.25 },
  { name: 'Telegraph bar area', lat: 37.8676, lon: -122.2590, weight: 0.19 }
];
// Hourly shape of outdoor foot traffic (NCHRP Report 797, Fig. A-8), used for non-class trips.
const AMBIENT = [11, 5, 4, 3, 2, 2, 11, 75, 273, 461, 397, 490, 610, 468, 481, 490, 359, 441, 363, 188, 104, 70, 37, 20];
const AMBIENT_PEAK_PER_MIN = 260;
// Final exam blocks (registrar final exam groups): start, end minutes.
const EXAM_BLOCKS = [[480, 660], [690, 870], [900, 1080], [1140, 1320]];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let seed = 1868;
const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296;

export function toWorld(lat, lon) {
  return [(lon - LON) * MX, (lat - LAT) * MY];
}

function buildGrid(world, block, life) {
  const W2 = world.w * 2, H2 = world.h * 2, cw = Math.floor(W2 / SUB), ch = Math.floor(H2 / SUB);
  const walk = new Uint8Array(cw * ch), margin = 7;
  for (let cy = margin; cy < ch - margin; cy++) for (let cx = margin; cx < cw - margin; cx++) {
    let free = 0;
    for (let j = 0; j < SUB; j++) {
      const row = (cy * SUB + j) * W2 + cx * SUB;
      for (let i = 0; i < SUB; i++) { const p = row + i; if (!(block[p >> 3] & (1 << (p & 7)))) free++; }
    }
    walk[cy * cw + cx] = free >= 6 ? 1 : 0;
  }
  const cellOf = (x, y) => [Math.floor((x - world.west) / CELL), Math.floor((y - world.south) / CELL)];
  // Keep only the component connected to Sproul Plaza so every trip is routable.
  const [sx, sy] = cellOf(59, -277), queue = new Int32Array(cw * ch);
  const reach = new Uint8Array(cw * ch);
  let head = 0, tail = 0; queue[tail++] = sy * cw + sx; reach[sy * cw + sx] = 1;
  while (head < tail) {
    const p = queue[head++], x = p % cw;
    for (const q of [p - 1, p + 1, p - cw, p + cw]) {
      if (q < 0 || q >= walk.length || (q === p - 1 && x === 0) || (q === p + 1 && x === cw - 1)) continue;
      if (walk[q] && !reach[q]) { reach[q] = 1; queue[tail++] = q; }
    }
  }
  // Cost 1 on mapped footpaths, 2 elsewhere: trips follow paths but will cut a lawn when it is much shorter.
  const cost = new Uint8Array(cw * ch);
  for (let i = 0; i < cost.length; i++) cost[i] = reach[i] ? 2 : 0;
  for (const route of life.routes) {
    if (route.Kind !== 0) continue;
    for (let i = 1; i < route.Path.length; i++) {
      const [ax, ay] = route.Path[i - 1], [bx, by] = route.Path[i], n = Math.ceil(Math.hypot(bx - ax, by - ay));
      for (let k = 0; k <= n; k++) {
        const [cx, cy] = cellOf(ax + (bx - ax) * k / n, ay + (by - ay) * k / n), p = cy * cw + cx;
        if (p >= 0 && p < cost.length && cost[p]) cost[p] = 1;
      }
    }
  }
  return { cw, ch, cost, cellOf, center: p => [world.west + (p % cw + 0.5) * CELL, world.south + (Math.floor(p / cw) + 0.5) * CELL] };
}

function snap(grid, x, y, limit = 40) {
  const [cx, cy] = grid.cellOf(x, y);
  for (let r = 0; r <= limit; r++) {
    let best = -1, bestD = Infinity;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const X = cx + dx, Y = cy + dy;
      if (X < 0 || Y < 0 || X >= grid.cw || Y >= grid.ch || !grid.cost[Y * grid.cw + X]) continue;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = Y * grid.cw + X; }
    }
    if (best >= 0) return best;
  }
  return -1;
}

function makeSearch(grid) {
  const { cw, ch, cost } = grid, n = cw * ch;
  const g = new Float32Array(n), from = new Int32Array(n), stamp = new Uint32Array(n), closed = new Uint32Array(n);
  let run = 0, heap = new Int32Array(1 << 16), keys = new Float32Array(1 << 16);
  const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  const los = (a, b, pathOnly) => {
    let x0 = a % cw, y0 = Math.floor(a / cw);
    const x1 = b % cw, y1 = Math.floor(b / cw), dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    for (;;) {
      const c = cost[y0 * cw + x0];
      if (!c || (pathOnly && c !== 1)) return false;
      if (x0 === x1 && y0 === y1) return true;
      const e2 = 2 * err;
      if (e2 > -dy && e2 < dx) {  // diagonal step: both side cells must be open
        if (!cost[y0 * cw + x0 + sx] || !cost[(y0 + sy) * cw + x0]) return false;
      }
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
  };
  return function route(a, b) {
    run++;
    const bx = b % cw, by = Math.floor(b / cw);
    const h = p => { const dx = Math.abs(p % cw - bx), dy = Math.abs(Math.floor(p / cw) - by); return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy); };
    let size = 0;
    const push = (p, k) => {
      if (size >= heap.length) { const nh = new Int32Array(heap.length * 2), nk = new Float32Array(heap.length * 2); nh.set(heap); nk.set(keys); heap = nh; keys = nk; }
      let i = size++;
      while (i > 0) { const up = (i - 1) >> 1; if (keys[up] <= k) break; heap[i] = heap[up]; keys[i] = keys[up]; i = up; }
      heap[i] = p; keys[i] = k;
    };
    const pop = () => {
      const top = heap[0], lastP = heap[--size], lastK = keys[size];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= size) break;
        if (c + 1 < size && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= lastK) break;
        heap[i] = heap[c]; keys[i] = keys[c]; i = c;
      }
      heap[i] = lastP; keys[i] = lastK;
      return top;
    };
    g[a] = 0; stamp[a] = run; from[a] = -1; push(a, h(a));
    while (size) {
      const p = pop();
      if (closed[p] === run) continue;
      closed[p] = run;
      if (p === b) break;
      const x = p % cw, y = Math.floor(p / cw);
      for (const [dx, dy, len] of steps) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= cw || Y >= ch) continue;
        const q = Y * cw + X, c = cost[q];
        if (!c || closed[q] === run) continue;
        if (dx && dy && (!cost[y * cw + X] || !cost[Y * cw + x])) continue;
        const next = g[p] + len * (c + cost[p]) * 0.5;
        if (stamp[q] !== run || next < g[q]) { stamp[q] = run; g[q] = next; from[q] = p; push(q, next + h(q)); }
      }
    }
    if (closed[b] !== run) return null;
    const cells = [];
    for (let p = b; p >= 0; p = from[p]) cells.push(p);
    cells.reverse();
    // String-pull: keep a waypoint only where a straight line would leave open ground
    // (or leave the footpath when both ends are on one).
    const keep = [cells[0]];
    for (let i = 0; i < cells.length - 1;) {
      let j = Math.min(cells.length - 1, i + 60);
      const pathOnly = cost[cells[i]] === 1;
      while (j > i + 1 && !los(cells[i], cells[j], pathOnly && cost[cells[j]] === 1)) j--;
      keep.push(cells[j]); i = j;
    }
    const pts = new Float32Array(keep.length * 2), dist = new Float32Array(keep.length);
    keep.forEach((p, i) => {
      const [x, y] = grid.center(p);
      pts[2 * i] = x; pts[2 * i + 1] = y;
      if (i) dist[i] = dist[i - 1] + Math.hypot(x - pts[2 * i - 2], y - pts[2 * i - 1]);
    });
    return { pts, dist, length: dist[dist.length - 1] };
  };
}

function pick(weights, total) {
  let r = rand() * total;
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return i; }
  return weights.length - 1;
}

export function createCrowd({ world, block, life, flows }) {
  const grid = buildGrid(world, block, life), search = makeSearch(grid);
  const nodes = [];  // {name, cell, kind}
  const gateNodes = GATES.map(gate => {
    const [x, y] = toWorld(gate.lat, gate.lon);
    nodes.push({ name: gate.name, cell: snap(grid, x, y, 40), kind: 'gate' });
    return nodes.length - 1;
  });
  const byName = new Map(life.buildings.filter(b => b.name).map(b => [b.name, b]));
  const buildingNode = new Map();
  const addBuilding = name => {
    if (buildingNode.has(name)) return buildingNode.get(name);
    const b = byName.get(name);
    const cell = b ? snap(grid, b.center[0], b.center[1], 30) : -1;
    const id = cell >= 0 ? (nodes.push({ name, cell, kind: 'building' }), nodes.length - 1) : -1;
    buildingNode.set(name, id);
    return id;
  };
  const classNodes = (flows?.buildings || []).map(addBuilding);
  const hubNodes = HUBS.map(([name, weight, library]) => ({ node: addBuilding(name), weight, library })).filter(h => h.node >= 0);
  const socialNodes = SOCIAL_DESTINATIONS.map(place => {
    const [x, y] = toWorld(place.lat, place.lon), cell = snap(grid, x, y, 60);
    if (cell < 0) return null;
    nodes.push({ name: place.name, cell, kind: 'social' });
    return { node: nodes.length - 1, weight: place.weight };
  }).filter(Boolean);
  const socialOrigins = [...hubNodes.map(h => ({ node: h.node, weight: h.weight })), ...gateNodes.map(node => ({ node, weight: 0.35 }))];
  const socialOriginTotal = socialOrigins.reduce((sum, item) => sum + item.weight, 0);
  const socialDestinationTotal = socialNodes.reduce((sum, item) => sum + item.weight, 0);
  const socialOriginWeights = socialOrigins.map(item => item.weight), socialDestinationWeights = socialNodes.map(item => item.weight);
  const gateShares = GATES.map(g => g.share), gateTotal = gateShares.reduce((a, b) => a + b, 0);
  const lectureVolume = new Float32Array(classNodes.length);
  for (const [b, , start, end, people] of flows?.meetings || []) if (end - start >= 50) lectureVolume[b] += people;

  // Per-weekday per-building departures and arrivals per minute (people/minute).
  const tables = new Map();
  function table(weekday, phase) {
    const key = weekday + ':' + phase;
    if (tables.has(key)) return tables.get(key);
    const nb = classNodes.length, dep = new Float32Array(nb * 1440), arr = new Float32Array(nb * 1440);
    const add = (target, b, m, value) => { if (m >= 0 && m < 1440) target[b * 1440 + m] += value; };
    if (phase === 'finals') {
      if (weekday >= 1 && weekday <= 5) for (let b = 0; b < nb; b++) for (const [start, end] of EXAM_BLOCKS) {
        const n = lectureVolume[b] * 0.05;
        for (let k = -20; k < 5; k++) add(arr, b, start + k, n / 25);
        for (let k = 0; k < 30; k++) add(dep, b, end - 30 + k, n / 30);  // students trickle out of 3-hour exams
      }
    } else {
      for (const [b, mask, start, end, people] of flows?.meetings || []) {
        if (!(mask & (1 << weekday))) continue;
        // Berkeley time: listed starts are on the hour, classes begin ten minutes later.
        for (let k = -5; k < 10; k++) add(arr, b, start + k, people / 15);
        for (let k = 0; k < 6; k++) add(dep, b, end + k, people / 6);
      }
    }
    const totals = new Float32Array(1440 * 2);
    for (let b = 0; b < nb; b++) for (let m = 0; m < 1440; m++) { totals[m] += dep[b * 1440 + m]; totals[1440 + m] += arr[b * 1440 + m]; }
    const result = { dep, arr, totals };
    tables.set(key, result);
    return result;
  }

  const routes = new Map(), queue = [], walkers = [];
  const pending = new Map();  // route key -> [walker]
  let acc = new Float32Array(classNodes.length * 2), accBetween = 0, accAmbIn = 0, accAmbOut = 0;
  let accSocialOut = 0, accSocialHome = 0, noiseBucket = -1, activityNoise = 1;
  const stats = { inbound: 0, outbound: 0, between: 0, ambient: 0, next: null, phase: '', walkers: 0, nearIn: 0, nearOut: 0 };

  function routeFor(a, b) {
    const key = a < b ? a + '>' + b : b + '>' + a;
    return { key, route: routes.get(key), reverse: a > b };
  }
  function spawn(a, b, born, inward) {
    if (a < 0 || b < 0 || nodes[a].cell < 0 || nodes[b].cell < 0 || a === b || nodes[a].cell === nodes[b].cell || walkers.length + queue.length > MAX_WALKERS) return;
    const walker = { a, b, born, inward, speed: 1.15 + rand() * 0.45, off: (rand() - 0.5) * 1.6, color: 1 + Math.floor(rand() * 7), seg: 1, d: 0 };
    const { key, route, reverse } = routeFor(a, b);
    walker.reverse = reverse;
    if (route) activate(walker, route, born);
    else if (route === null) return;
    else {
      if (!pending.has(key)) { pending.set(key, []); queue.push(key); }
      pending.get(key).push(walker);
    }
  }
  let clockNow = 0;
  function activate(walker, route, born) {
    walker.route = route;
    walker.d = (clockNow - born) * walker.speed;
    if (walker.d < route.length) walkers.push(walker);
  }
  function solve(budgetMs) {
    const start = performance.now();
    while (queue.length && performance.now() - start < budgetMs) {
      const key = queue.shift(), [a, b] = key.split('>').map(Number);
      const route = search(nodes[a].cell, nodes[b].cell);
      routes.set(key, route);
      for (const walker of pending.get(key) || []) if (route) activate(walker, route, walker.born);
      pending.delete(key);
    }
  }

  // features.classScale comes from the academic calendar (0 on holidays/breaks, small in RRR week).
  function demand(minute, weekday, phase, settings, calendarScale = 1) {
    const { dep, arr, totals } = table(weekday, phase === 'finals' ? 'finals' : 'classes');
    const m = clamp(Math.floor(minute), 0, 1439), hour = minute / 60;
    const weekend = weekday === 0 || weekday === 6;
    const classScale = (phase === 'finals' ? 1 : calendarScale) * settings.classWeather * (weekend ? 0.08 : 1);
    const D = totals[m] * classScale, A = totals[1440 + m] * classScale;
    const friday = weekday === 5 && hour >= 12;
    const stay = (hour >= 15 ? 0.4 : 0.55) * (friday ? 0.55 : 1);
    const B = Math.min(D, A) * stay;
    const low = Math.floor(hour) % 24, frac = hour - Math.floor(hour);
    const shape = (AMBIENT[low] * (1 - frac) + AMBIENT[(low + 1) % 24] * frac) / 610;
    const nightScale = hour >= 22 || hour < 6 ? 0.22 : hour >= 18 ? 0.55 : 1;
    const ambient = AMBIENT_PEAK_PER_MIN * shape * (weekend ? 0.1 : nightScale) * settings.ambientScale * settings.weather;
    let inShare = weekend ? 0.5 : hour < 10 ? 0.82 : hour < 12 ? 0.62 : hour < 14 ? 0.5 : hour < 17 ? 0.36 : 0.26;
    if (friday) inShare *= 0.6;
    return { dep, arr, m, classScale, D, A, B, ambIn: ambient * inShare, ambOut: ambient * (1 - inShare), totals };
  }

  function step(features, dtMin, settings, born) {
    const { minute, weekday, phase } = features;
    const bucket = weekday * 288 + Math.floor(minute / 5);
    if (bucket !== noiseBucket) { noiseBucket = bucket; activityNoise = 0.78 + rand() * 0.44; }
    const s = demand(minute, weekday, phase, settings, features.classScale), nb = classNodes.length;
    const per = settings.scale * activityNoise * dtMin / PEOPLE_PER_WALKER;
    const fOut = s.D > 0 ? 1 - s.B / s.D : 1, fIn = s.A > 0 ? 1 - s.B / s.A : 1;
    const depW = new Float32Array(nb), arrW = new Float32Array(nb);
    const at = () => born - rand() * dtMin * 60;
    for (let b = 0; b < nb; b++) {
      if (classNodes[b] < 0) continue;
      const d = s.dep[b * 1440 + s.m] * s.classScale, a = s.arr[b * 1440 + s.m] * s.classScale;
      depW[b] = d; arrW[b] = a;
      acc[2 * b] += d * fOut * per; acc[2 * b + 1] += a * fIn * per;
      while (acc[2 * b] >= 1) { acc[2 * b]--; spawn(classNodes[b], gateNodes[pick(gateShares, gateTotal)], at(), false); }
      while (acc[2 * b + 1] >= 1) { acc[2 * b + 1]--; spawn(gateNodes[pick(gateShares, gateTotal)], classNodes[b], at(), true); }
    }
    accBetween += s.B * per;
    if (accBetween >= 1 && s.D > 0 && s.A > 0) {
      while (accBetween >= 1) { accBetween--; spawn(classNodes[pick(depW, s.D)], classNodes[pick(arrW, s.A)], at(), null); }
    }
    const libraryBoost = phase === 'rrr' || phase === 'finals' ? 4 : 1;
    const hubWeights = hubNodes.map(h => h.weight * (h.library ? libraryBoost : 1)), hubTotal = hubWeights.reduce((a, b) => a + b, 0);
    accAmbIn += s.ambIn * per; accAmbOut += s.ambOut * per;
    while (accAmbIn >= 1) { accAmbIn--; spawn(gateNodes[pick(gateShares, gateTotal)], hubNodes[pick(hubWeights, hubTotal)].node, at(), true); }
    while (accAmbOut >= 1) { accAmbOut--; spawn(hubNodes[pick(hubWeights, hubTotal)].node, gateNodes[pick(gateShares, gateTotal)], at(), false); }
    if (socialNodes.length && socialOriginTotal > 0) {
      const social = collegeSocialFlows(minute, weekday, phase);
      accSocialOut += social.outbound * per;
      accSocialHome += social.returning * per;
      while (accSocialOut >= 1) {
        accSocialOut--;
        const origin = socialOrigins[pick(socialOriginWeights, socialOriginTotal)].node;
        const destination = socialNodes[pick(socialDestinationWeights, socialDestinationTotal)].node;
        spawn(origin, destination, at(), false);
      }
      while (accSocialHome >= 1) {
        accSocialHome--;
        const origin = socialNodes[pick(socialDestinationWeights, socialDestinationTotal)].node;
        const destination = socialOrigins[pick(socialOriginWeights, socialOriginTotal)].node;
        spawn(origin, destination, at(), true);
      }
    }
    return s;
  }

  function nextPulse(features, settings) {
    const { minute, weekday, phase } = features;
    if (phase !== 'finals' && !(features.classScale > 0.5)) return null;
    const { totals } = table(weekday, phase === 'finals' ? 'finals' : 'classes');
    for (let m = Math.floor(minute) + 1; m < 1440; m++) {
      const window = (totals[m] + totals[m + 1] + totals[m + 2]) * 2;
      if (totals[m] > 40 && totals[m] > totals[m - 1] * 1.6 && window > 300) {
        let total = 0;
        for (let k = 0; k < 6 && m + k < 1440; k++) total += totals[m + k];
        return { minute: m, people: Math.round(total * settings.classWeather / 10) * 10 };
      }
    }
    return null;
  }

  let lastClock = null;
  return {
    nodes,
    get walkers() { return walkers; },
    stats,
    // features: {minute, weekday, phase, label}; clock: simulated seconds.
    update(features, clock, settings) {
      clockNow = clock;
      const jumped = lastClock === null || Math.abs(clock - lastClock) > 120 || settings.changed;
      if (jumped) {
        walkers.length = 0; queue.length = 0; pending.clear();
        acc.fill(0); accBetween = accAmbIn = accAmbOut = accSocialOut = accSocialHome = 0;
        // Warm start: replay the last 12 minutes so the scene is mid-flow, not empty.
        for (let k = 24; k > 0; k--) {
          const back = k * 0.5;
          step({ ...features, minute: (features.minute - back + 1440) % 1440 }, 0.5, settings, clock - back * 60);
        }
        settings.changed = false;
      } else {
        step(features, Math.max(0, clock - lastClock) / 60, settings, clock);
      }
      lastClock = clock;
      solve(jumped ? 400 : 6);
      for (let i = walkers.length - 1; i >= 0; i--) {
        const w = walkers[i];
        w.d = (clock - w.born) * w.speed;
        if (w.d >= w.route.length) { walkers[i] = walkers[walkers.length - 1]; walkers.pop(); }
      }
      const s = demand(features.minute, features.weekday, features.phase, settings, features.classScale);
      const per = settings.scale * activityNoise;
      const between = s.B * per, fromClassOut = (s.D - s.B) * per, toClassIn = (s.A - s.B) * per;
      const social = collegeSocialFlows(features.minute, features.weekday, features.phase);
      stats.inbound = Math.round(toClassIn + s.ambIn * per + social.returning * per);
      stats.outbound = Math.round(fromClassOut + s.ambOut * per + social.outbound * per);
      stats.between = Math.round(between);
      stats.next = nextPulse(features, settings);
      stats.walkers = walkers.length;
    },
    // Positions for drawing near the player; also counts nearby walkers heading in vs out.
    visible(px, py, radius = 190) {
      const out = [];
      let nearIn = 0, nearOut = 0;
      for (const w of walkers) {
        const { pts, dist } = w.route, n = dist.length;
        let d = w.reverse ? w.route.length - w.d : w.d;
        d = clamp(d, 0, w.route.length - 0.001);
        let k = clamp(w.seg, 1, n - 1);
        while (k < n - 1 && dist[k] < d) k++;
        while (k > 1 && dist[k - 1] > d) k--;
        w.seg = k;
        const ax = pts[2 * k - 2], ay = pts[2 * k - 1], bx = pts[2 * k], by = pts[2 * k + 1];
        const len = dist[k] - dist[k - 1] || 1, t = (d - dist[k - 1]) / len;
        let dx = (bx - ax) / len, dy = (by - ay) / len;
        if (w.reverse) { dx = -dx; dy = -dy; }
        const x = ax + (bx - ax) * t + w.off * dy, y = ay + (by - ay) * t - w.off * dx;
        if (Math.abs(x - px) + Math.abs(y - py) > radius) continue;
        if (Math.hypot(x - px, y - py) < 120) { if (w.inward === true) nearIn++; else if (w.inward === false) nearOut++; }
        out.push([x, y, dx, dy, w.color, w.d]);
      }
      stats.nearIn = nearIn; stats.nearOut = nearOut;
      return out;
    }
  };
}

export async function loadClassFlows(fetcher = fetch) {
  try {
    const response = await fetcher('data/class-flows.json');
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}
