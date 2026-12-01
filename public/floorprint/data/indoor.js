// Schematic floor geometry derived from the public 2026 Berkeley Math
// Tournament Dwinelle and Wheeler diagrams, with manual route verification.
// These shapes are an interactive prototype, not measured building drawings.

export const buildings = {
  dwinelle: {
    name: "Dwinelle Hall",
    short: "Dwinelle",
    floors: {
      E: {
        size: [96, 54],
        corridors: [[5, 25, 84, 7], [4, 5, 9, 45], [82, 25, 7, 23]],
        nodes: {
          west: [8, 28], midwest: [22, 28], middle: [52, 28], mideast: [74, 28],
          lift: [86, 28], stair: [8, 28], northhall: [8, 12], southhall: [8, 43],
        },
        links: [["west", "midwest"], ["midwest", "middle"], ["middle", "mideast"], ["mideast", "lift"], ["west", "northhall"], ["west", "southhall"]],
        rooms: [
          { number: "234", rect: [15, 5, 13, 15], connect: "midwest", pin: [22, 13] },
          { number: "228", rect: [15, 34, 13, 14], connect: "midwest", pin: [22, 41] },
          { number: "223", rect: [0, 31, 7, 11], connect: "southhall", pin: [3, 36] },
          { number: "219", rect: [0, 43, 7, 10], connect: "southhall", pin: [3, 48] },
          { number: "247", rect: [35, 13, 12, 10], connect: "middle", pin: [41, 19] },
          { number: "251", rect: [49, 13, 12, 10], connect: "middle", pin: [55, 19] },
        ],
        markers: [{ kind: "elevator", at: [86, 28] }, { kind: "stairs", at: [8, 28] }],
      },
      D: {
        size: [96, 54],
        corridors: [[6, 29, 83, 7], [58, 30, 7, 22], [6, 10, 7, 34]],
        nodes: {
          west: [9, 32], westmid: [26, 32], middle: [51, 32], eastmid: [62, 32],
          lift: [86, 32], stair: [9, 32], exit: [62, 49],
        },
        links: [["west", "westmid"], ["westmid", "middle"], ["middle", "eastmid"], ["eastmid", "lift"], ["eastmid", "exit"]],
        rooms: [
          { number: "155", rect: [40, 5, 22, 19], connect: "middle", pin: [51, 15], kind: "auditorium" },
          { number: "145", rect: [17, 7, 18, 17], connect: "westmid", pin: [26, 15], kind: "auditorium" },
          { number: "130", rect: [2, 9, 10, 12], connect: "west", pin: [7, 15] },
          { number: "179", rect: [72, 38, 11, 11], connect: "lift", pin: [77, 43] },
        ],
        markers: [{ kind: "elevator", at: [86, 32] }, { kind: "stairs", at: [9, 32] }, { kind: "entrance", at: [62, 49] }],
      },
      C: {
        size: [96, 54],
        corridors: [[5, 26, 84, 7], [6, 8, 8, 40], [81, 26, 8, 20]],
        nodes: {
          west: [9, 29], middle: [48, 29], lift: [85, 29], stair: [9, 29],
        },
        links: [["west", "middle"], ["middle", "lift"]],
        rooms: [
          { number: "79", rect: [73, 5, 12, 15], connect: "lift", pin: [79, 13] },
          { number: "83", rect: [73, 34, 12, 14], connect: "lift", pin: [79, 41] },
          { number: "88", rect: [22, 8, 20, 15], connect: "middle", pin: [32, 15] },
        ],
        markers: [{ kind: "elevator", at: [85, 29] }, { kind: "stairs", at: [9, 29] }],
      },
    },
  },
  wheeler: {
    name: "Wheeler Hall",
    short: "Wheeler",
    floors: {
      B: {
        size: [64, 64],
        corridors: [[8, 10, 8, 48], [8, 47, 50, 9], [48, 10, 9, 46]],
        nodes: { west: [12, 30], south: [33, 51], east: [53, 30], lift: [12, 30], stair: [53, 30] },
        links: [["west", "south"], ["south", "east"]],
        rooms: [
          { number: "20", rect: [10, 56, 14, 8], connect: "south", pin: [17, 59] },
          { number: "30", rect: [41, 56, 14, 8], connect: "south", pin: [48, 59] },
        ],
        markers: [{ kind: "elevator", at: [12, 30] }, { kind: "stairs", at: [53, 30] }],
      },
      1: {
        size: [64, 64],
        corridors: [[8, 8, 48, 7], [8, 8, 8, 48], [48, 8, 8, 48], [8, 48, 48, 8], [55, 27, 8, 8]],
        nodes: { north: [32, 11], west: [12, 31], east: [52, 31], south: [32, 52], lift: [12, 31], stair: [52, 31], entry: [61, 31] },
        links: [["north", "west"], ["north", "east"], ["west", "south"], ["east", "south"], ["east", "entry"]],
        rooms: [
          { number: "150", rect: [18, 17, 29, 29], connect: "east", pin: [42, 31], kind: "auditorium" },
          { number: "104", rect: [17, 0, 13, 8], connect: "north", pin: [23, 5] },
          { number: "102", rect: [33, 0, 13, 8], connect: "north", pin: [39, 5] },
          { number: "120", rect: [17, 56, 13, 8], connect: "south", pin: [23, 59] },
        ],
        markers: [{ kind: "elevator", at: [12, 31] }, { kind: "stairs", at: [52, 31] }, { kind: "entrance", at: [61, 31] }],
      },
      2: {
        size: [64, 64],
        corridors: [[8, 8, 48, 7], [8, 8, 8, 48], [48, 8, 8, 48], [8, 48, 48, 8]],
        nodes: { north: [32, 11], west: [12, 31], east: [52, 31], south: [32, 52], lift: [12, 31], stair: [52, 31] },
        links: [["north", "west"], ["north", "east"], ["west", "south"], ["east", "south"]],
        rooms: [
          { number: "204", rect: [17, 0, 13, 8], connect: "north", pin: [23, 5] },
          { number: "202", rect: [33, 0, 13, 8], connect: "north", pin: [39, 5] },
          { number: "200", rect: [49, 0, 12, 8], connect: "east", pin: [54, 5] },
          { number: "220", rect: [1, 56, 14, 8], connect: "south", pin: [8, 59] },
        ],
        markers: [{ kind: "elevator", at: [12, 31] }, { kind: "stairs", at: [52, 31] }],
      },
    },
  },
};

export const roomOptions = Object.entries(buildings).flatMap(([building, data]) =>
  Object.entries(data.floors).flatMap(([floor, plan]) =>
    plan.rooms.map((room) => ({
      id: `${building}:${floor}:room-${room.number}`,
      building,
      floor,
      number: room.number,
      label: `${data.short} ${room.number}`,
    })),
  ),
);

function addBidirectionalEdge(graph, a, b, type, meters) {
  graph.get(a).push({ to: b, type, meters });
  graph.get(b).push({ to: a, type, meters });
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function buildGraph(outdoorMeters = 175) {
  const nodes = new Map();
  const graph = new Map();
  const addNode = (id, building, floor, point, kind = "hall", number = null) => {
    nodes.set(id, { id, building, floor: String(floor), point, kind, number });
    graph.set(id, []);
  };
  for (const [building, data] of Object.entries(buildings)) {
    for (const [floor, plan] of Object.entries(data.floors)) {
      const prefix = `${building}:${floor}:`;
      for (const [key, point] of Object.entries(plan.nodes)) {
        addNode(prefix + key, building, floor, point, key);
      }
      for (const room of plan.rooms) {
        const id = prefix + `room-${room.number}`;
        addNode(id, building, floor, room.pin, "room", room.number);
      }
    }
  }
  for (const [building, data] of Object.entries(buildings)) {
    for (const [floor, plan] of Object.entries(data.floors)) {
      const prefix = `${building}:${floor}:`;
      for (const [a, b] of plan.links) {
        addBidirectionalEdge(graph, prefix + a, prefix + b, "walk", distance(plan.nodes[a], plan.nodes[b]));
      }
      for (const connector of ["lift", "stair"]) {
        const point = plan.nodes[connector];
        const candidates = Object.entries(plan.nodes).filter(([key]) => !["lift", "stair", "exit", "entry"].includes(key));
        const [nearest, nearestPoint] = candidates.reduce((best, candidate) =>
          distance(point, candidate[1]) < distance(point, best[1]) ? candidate : best,
        );
        addBidirectionalEdge(graph, prefix + connector, prefix + nearest, "walk", distance(point, nearestPoint));
      }
      for (const room of plan.rooms) {
        const id = prefix + `room-${room.number}`;
        addBidirectionalEdge(graph, id, prefix + room.connect, "walk", distance(room.pin, plan.nodes[room.connect]));
      }
    }
  }
  for (const [building, floorPairs] of Object.entries({ dwinelle: [["C", "D"], ["D", "E"]], wheeler: [["B", "1"], ["1", "2"]] })) {
    for (const [a, b] of floorPairs) {
      addBidirectionalEdge(graph, `${building}:${a}:lift`, `${building}:${b}:lift`, "elevator", 12);
      addBidirectionalEdge(graph, `${building}:${a}:stair`, `${building}:${b}:stair`, "stairs", 16);
    }
  }
  addBidirectionalEdge(graph, "dwinelle:D:exit", "wheeler:1:entry", "outdoor", outdoorMeters);
  return { nodes, graph };
}

export function planRoute(from, to, mode, campus) {
  const outdoor = campus.outdoorRoutes[mode];
  const { nodes, graph } = buildGraph(outdoor.meters);
  if (!nodes.has(from) || !nodes.has(to)) throw new Error("Unknown room");
  if (from === to) return { nodes: [nodes.get(from)], stages: [], meters: 0 };
  const costs = new Map([[from, 0]]);
  const previous = new Map();
  const pending = new Set(nodes.keys());
  while (pending.size) {
    let current = null;
    for (const id of pending) {
      if (current === null || (costs.get(id) ?? Infinity) < (costs.get(current) ?? Infinity)) current = id;
    }
    if (current === to || !Number.isFinite(costs.get(current))) break;
    pending.delete(current);
    for (const edge of graph.get(current)) {
      if (!pending.has(edge.to)) continue;
      if (edge.type === "stairs" && mode === "elevator") continue;
      if (edge.type === "elevator" && mode === "stairs") continue;
      const cost = costs.get(current) + edge.meters;
      if (cost < (costs.get(edge.to) ?? Infinity)) {
        costs.set(edge.to, cost);
        previous.set(edge.to, { from: current, edge });
      }
    }
  }
  if (!previous.has(to)) throw new Error("No route found");
  const ids = [to];
  const edges = [];
  while (ids[0] !== from) {
    const step = previous.get(ids[0]);
    if (!step) throw new Error("Route reconstruction failed");
    edges.unshift({ ...step.edge, from: step.from });
    ids.unshift(step.from);
  }
  const stages = [];
  for (const edge of edges) {
    const a = nodes.get(edge.from);
    const b = nodes.get(edge.to);
    if (edge.type === "walk") {
      const last = stages.at(-1);
      if (last?.type === "interior" && last.building === a.building && last.floor === a.floor) {
        last.points.push(b.point);
        last.meters += edge.meters;
      } else {
        stages.push({ type: "interior", building: a.building, floor: a.floor, points: [a.point, b.point], meters: edge.meters });
      }
    } else if (edge.type === "outdoor") {
      const forwards = a.building === "dwinelle";
      stages.push({ type: "outdoor", points: forwards ? outdoor.points : [...outdoor.points].reverse(), meters: edge.meters });
    } else {
      stages.push({ type: "vertical", building: a.building, fromFloor: a.floor, toFloor: b.floor, connector: edge.type, point: a.point, meters: edge.meters });
    }
  }
  return { nodes: ids.map((id) => nodes.get(id)), stages, meters: Math.round(costs.get(to)) };
}
