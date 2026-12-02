import { roomOptions, planRoute } from './indoor.js';

const entranceIds = { dwinelle: 'dwinelle:D:exit', wheeler: 'wheeler:1:entry' };
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function walkingPath(campus, start, end, mode) {
  const { nodes, edges } = campus.walkGraph;
  const adjacent = Array.from({ length: nodes.length }, () => []);
  for (const [a, b, steps] of edges) {
    if (steps && mode === 'elevator') continue;
    const meters = distance(nodes[a], nodes[b]);
    adjacent[a].push([b, meters]); adjacent[b].push([a, meters]);
  }
  const best = new Float64Array(nodes.length).fill(Infinity);
  const previous = new Int32Array(nodes.length).fill(-1);
  const heap = [];
  function push(index, cost) {
    let at = heap.length; heap.push([index, cost]);
    while (at) {
      const parent = (at - 1) >> 1;
      if (heap[parent][1] <= cost) break;
      heap[at] = heap[parent]; at = parent;
    }
    heap[at] = [index, cost];
  }
  function pop() {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      let at = 0;
      while (true) {
        let child = at * 2 + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1][1] < heap[child][1]) child++;
        if (heap[child][1] >= last[1]) break;
        heap[at] = heap[child]; at = child;
      }
      heap[at] = last;
    }
    return top;
  }
  best[start] = 0; push(start, 0);
  while (heap.length) {
    const [at, cost] = pop();
    if (cost !== best[at]) continue;
    if (at === end) break;
    for (const [next, meters] of adjacent[at]) {
      const candidate = cost + meters;
      if (candidate < best[next]) { best[next] = candidate; previous[next] = at; push(next, candidate); }
    }
  }
  if (!Number.isFinite(best[end])) throw new Error(mode === 'elevator' ? 'No stair-free outdoor path is mapped for that destination' : 'No mapped outdoor path joins these buildings');
  const indexes = [end];
  while (indexes[0] !== start) indexes.unshift(previous[indexes[0]]);
  return indexes.map(index => nodes[index]);
}

export function planJourney(from, to, mode, campus) {
  const fromRoom = roomOptions.find(room => room.id === from);
  const toRoom = roomOptions.find(room => room.id === to);
  if (fromRoom && toRoom) return planRoute(from, to, mode, campus);
  const destinations = new Map(campus.destinations.map(item => [`building:${item.id}`, item]));
  const fromBuilding = fromRoom ? null : destinations.get(from);
  const toBuilding = toRoom ? null : destinations.get(to);
  if ((!fromRoom && !fromBuilding) || (!toRoom && !toBuilding)) throw new Error('Choose a mapped room or campus building');
  if (from === to) return { nodes: [], stages: [], meters: 0 };
  const stages = [], routeNodes = [];
  if (fromRoom) {
    const part = planRoute(from, entranceIds[fromRoom.building], mode, campus);
    stages.push(...part.stages); routeNodes.push(...part.nodes);
  }
  const graphNodes = campus.walkGraph.nodes;
  const fromPoint = fromRoom ? campus.entrances[fromRoom.building].point : fromBuilding.point;
  const toPoint = toRoom ? campus.entrances[toRoom.building].point : toBuilding.point;
  const start = fromRoom ? campus.entranceWalkNodes[fromRoom.building] : fromBuilding.node;
  const end = toRoom ? campus.entranceWalkNodes[toRoom.building] : toBuilding.node;
  if (start !== end || distance(fromPoint, toPoint) > 2) {
    const path = walkingPath(campus, start, end, mode);
    const points = [fromPoint, ...path, toPoint];
    const meters = points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0);
    stages.push({ type: 'outdoor', points, meters, approximate: Boolean(fromBuilding || toBuilding) });
  }
  if (toRoom) {
    const part = planRoute(entranceIds[toRoom.building], to, mode, campus);
    stages.push(...part.stages); routeNodes.push(...part.nodes);
  }
  return { nodes: routeNodes, stages, meters: Math.round(stages.reduce((sum, stage) => sum + stage.meters, 0)) };
}
