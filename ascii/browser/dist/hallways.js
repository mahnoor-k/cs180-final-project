// The prototype wing uses a shared floor surface for drawing, walking and routing.
// Overlapping rectangles provide openings where rooms join the corridors.
const halls = [
  [15, 22, 2.5, 20], [3, 29, 37, 2.5], [8, 30, 2, 5],
  [27, 30, 2, 5], [36, 25, 2, 6], [12, 39, 8, 4]
];
const classrooms = [
  {name:'Seminar A', rect:[3, 34, 10, 4.5], point:[8, 36]},
  {name:'Seminar B', rect:[23, 34, 11, 6], point:[28, 37]},
  {name:'Reading room', rect:[33, 20, 10, 6], point:[38, 23]}
];
const surfaces = [...halls, ...classrooms.map(r => r.rect)];
export const destinations = [
  {name:'Room 150 · Auditorium', point:[16, 19]},
  ...classrooms, {name:'Entry lobby', point:[16, 41]}
];

export function insideWing(x, y) {
  return surfaces.some(([a,b,w,h]) => x >= a && x <= a+w && y >= b && y <= b+h);
}

export function drawWing(g) {
  g.lineWidth = .32;
  g.strokeStyle = '#bfad89';
  for (const rect of surfaces) g.strokeRect(...rect);
  g.fillStyle = '#38443c';
  for (const rect of surfaces) g.fillRect(...rect);
  g.fillStyle = '#ead8b3';
  g.font = '0.83px monospace';
  g.textAlign = 'center';
  for (const {name,point} of destinations) {
    const [x,y] = point;
    g.fillText(name.startsWith('Room 150') ? '150 · Auditorium' : name, x, y-1);
  }
}

// Build a half-metre navigation grid from the same collision predicate as the
// walker. A reverse breadth-first search lets a wandering player rejoin the
// shortest available route without recalculating the entire field every frame.
export function makeRouter(room) {
  const width = room.width*2+1, height = room.height*2+1;
  const cells = width*height;
  const walkable = Uint8Array.from({length:cells}, (_,i) =>
    room.clear((i%width)/2, Math.floor(i/width)/2));
  const next = new Int32Array(cells);
  const index = (x,y) => Math.round(y*2)*width+Math.round(x*2);
  function segmentClear(x,y,end) {
    const dx = (end%width)/2-x, dy = Math.floor(end/width)/2-y;
    for (let i=1;i<=10;i++) if (!room.clear(x+dx*i/10,y+dy*i/10)) return false;
    return true;
  }
  let destination, goal;
  return {
    target(name) {
      destination = destinations.find(r => r.name===name);
      if (!destination) return;
      goal = index(...destination.point);
      next.fill(-1);
      next[goal] = goal;
      const queue = [goal];
      for (let i=0; i<queue.length; i++) {
        const cell = queue[i];
        for (const neighbor of [cell-1,cell+1,cell-width,cell+width]) {
          if (!walkable[neighbor] || next[neighbor] !== -1) continue;
          if (!segmentClear(cell % width / 2, Math.floor(cell/width)/2, neighbor)) continue;
          next[neighbor] = cell;
          queue.push(neighbor);
        }
      }
    },
    draw(g,x,y) {
      if (!destination) return 'Choose a room for directions';
      if (Math.hypot(x-destination.point[0],y-destination.point[1]) < .8)
        return 'Arrived · '+destination.name;
      let cell = index(x,y);
      // Near a wall the rounded grid point can land just outside the floor.
      if (next[cell] < 0 || !segmentClear(x,y,cell)) {
        const near = [cell-1,cell+1,cell-width,cell+width];
        cell = near.find(i => next[i]>=0 && segmentClear(x,y,i));
        if (cell===undefined) return 'Move toward the middle of the walkway';
      }
      g.beginPath();
      g.moveTo(x,y);
      let steps = 0;
      while (true) {
        g.lineTo((cell%width)/2, Math.floor(cell/width)/2);
        if (cell===goal) break;
        cell = next[cell];
        steps++;
      }
      g.strokeStyle='#a2e5d7';
      g.lineWidth=.19;
      g.setLineDash([.48,.28]);
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.arc(...destination.point,.48,0,2*Math.PI);
      g.stroke();
      return destination.name+' · '+Math.ceil(steps/2)+' m';
    }
  };
}
