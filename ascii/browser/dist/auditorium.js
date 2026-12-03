import { destinations, insideWing, drawWing, makeRouter} from './hallways.js';
// Coordinates use metres in the room's local frame. Only the outline comes
// from the drawing. Benches, platform and arrival are game scenery.
const arrival = {x: 16.2, y: 20.7};
const platform = {x: 9.4, y: 1.4, width: 13.6, height: 2.2};
const radius = 0.24;

function contains(outline, x, y) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [ax, ay] = outline[j], [bx, by] = outline[i];
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
  }
  return inside;
}

function createRoom(outline) {
  const benches = [];
  for (let row = 0; row < 8; row++) {
    const y = 6.4 + row * 1.55;
    const span = 6.5 + row * 0.22;
    for (const x of [arrival.x - 1.05 - span, arrival.x + 1.05]) {
      benches.push({x, y, width: span, height: 0.49});
    }
  }
  const obstacles = [platform, ...benches];
  return {
    outline, benches,
    width: 44,
    height: 44,
    clear(x, y) {
      const floor = (px, py) => contains(outline, px, py) || insideWing(px, py);
      if (!floor(x-radius,y) || !floor(x+radius,y) || !floor(x,y-radius) || !floor(x,y+radius)) return false;
      return obstacles.every(b => x + radius <= b.x || x - radius >= b.x + b.width ||
                                  y + radius <= b.y || y - radius >= b.y + b.height);
    }
  };
}

function paintRoom(g, room) {
  const path = new Path2D();
  room.outline.forEach(([x,y], i) => i ? path.lineTo(x,y) : path.moveTo(x,y));
  path.closePath();
  g.fillStyle = '#2b3833';
  g.fill(path);
  g.save();
  g.clip(path);
  g.font = '0.42px monospace';
  g.fillStyle = '#607064';
  for (let row = 0; row < room.height * 1.4; row++) {
    g.fillText((row % 4 ? '·   ' : '· : ').repeat(38), 0, row / 1.4);
  }
  g.fillStyle = '#676246';
  g.fillRect(arrival.x - .72, 5, 1.44, 16);
  g.fillStyle = '#866d4d';
  g.fillRect(platform.x, platform.y, platform.width, platform.height);
  g.strokeStyle = '#c5ad79';
  g.lineWidth = .09;
  g.strokeRect(platform.x, platform.y, platform.width, platform.height);
  g.textAlign = 'center';
  g.fillStyle = '#fae2ae';
  g.font = '0.64px monospace';
  g.fillText('S T A G E', arrival.x, 2.75);
  for (const b of room.benches) {
    g.fillStyle = '#513e32';
    g.fillRect(b.x, b.y + .1, b.width, b.height);
    g.fillStyle = '#977b59';
    g.fillRect(b.x, b.y, b.width, b.height - .08);
    g.fillStyle = '#e0bf83';
    for (let x = b.x + .36; x < b.x + b.width - .15; x += .64) g.fillText('u', x, b.y + .27);
  }
  g.restore();
  g.lineWidth = .18;
  g.strokeStyle = '#ccbc91';
  g.lineJoin = 'round';
  g.stroke(path);
}

export function makeAuditorium() {
  const dialog = document.querySelector('#auditorium');
  const canvas = dialog.querySelector('canvas'), g = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  let room, loading, walker, onLeave, view;
  let x, y, facing, travel, router;
  const select = dialog.querySelector('select');
  const info = dialog.querySelector('output');
  for (const destination of destinations) select.add(new Option(destination.name, destination.name));
  select.onchange = () => { router?.target(select.value); select.blur(); };

  function close() {
    if (!dialog.open) return;
    dialog.close();
    onLeave?.();
  }
  dialog.querySelector('#leave-wheeler').onclick = close;
  dialog.oncancel = event => { event.preventDefault(); close(); };

  function resize() {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * density));
    const height = Math.max(1, Math.round(canvas.clientHeight * density));
    if (view && canvas.width === width && canvas.height === height) return;
    canvas.width = backdrop.width = width;
    canvas.height = backdrop.height = height;
    const scale = Math.min(width / (room.width + 4), height / (room.height + 3));
    view = {scale, left: (width - room.width * scale) / 2, top: (height - room.height * scale) / 2};
    const bg = backdrop.getContext('2d');
    bg.fillStyle = '#172720';
    bg.fillRect(0, 0, width, height);
    bg.setTransform(scale, 0, 0, scale, view.left, view.top);
    paintRoom(bg, room);
    drawWing(bg);
  }

  return {
    get active() { return dialog.open; },
    close,
    async open(atlas, leave) {
      onLeave = leave;
      walker = atlas;
      x = 16; y = 41;
      select.value = "";
      router?.target("");
      facing = 0;
      travel = 0;
      dialog.showModal();
      if (!room) {
        try {
          loading ??= fetch('data/wheeler-150.json').then(response => {
            if (!response.ok) throw Error('Missing room outline');
            return response.json();
          }).then(plan => createRoom(plan.outline));
          room = await loading;
          router = makeRouter(room);
          router.target(select.value);
        } catch (error) {
          loading = null;
          close();
          throw error;
        }
      }
    },
    step(dt, keys) {
      if (!room) return;
      const dx = Number(keys.has('right')) - Number(keys.has('left'));
      const dy = Number(keys.has('down')) - Number(keys.has('up'));
      const magnitude = Math.hypot(dx, dy);
      let moved = 0;
      if (magnitude) {
        facing = dx ? (dx < 0 ? 2 : 3) : (dy > 0 ? 1 : 0);
        const delta = dt * (keys.has('shift') ? 5.4 : 3.1) / magnitude;
        const ox = x, oy = y;
        if (room.clear(x + dx * delta, y)) x += dx * delta;
        if (room.clear(x, y + dy * delta)) y += dy * delta;
        moved = Math.hypot(x - ox, y - oy);
        travel += moved;
      }
      resize();
      g.drawImage(backdrop, 0, 0);
      const {scale, left, top} = view;
      g.save();
      g.setTransform(scale, 0, 0, scale, left, top);
      const message = router.draw(g, x, y);
      if (info.textContent !== message) info.textContent = message;
      g.restore();
      const px = left + x * scale, py = top + y * scale;
      g.fillStyle = '#dfbd7480';
      g.beginPath();
      g.ellipse(px, py, scale * .59, scale * .32, 0, 0, Math.PI * 2);
      g.fill();
      const pose = moved ? Math.round(2 * Math.sin(travel * 4.3)) : 0;
      g.drawImage(walker, (2 + pose) * 58, facing * 116, 58, 116,
                  px - .61 * scale, py - 1.86 * scale, 1.22 * scale, 2.05 * scale);
      canvas.dataset.position = x.toFixed(2) + ',' + y.toFixed(2);
    }
  };
}
