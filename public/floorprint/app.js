import * as THREE from './vendor/three.module.js';
import { buildings, roomOptions, planRoute } from './data/indoor.js';

const $ = (id) => document.getElementById(id);
const ui = Object.fromEntries(['fromRoom','toRoom','findRoute','swapRooms','routeDistance','routeSummary','scene','sceneError','viewName','resetCamera','stageKicker','stageTitle','stageDescription','playRoute','playIcon','playText','stageProgress','stageCounter','routeSteps','miniMapTitle','miniMap','stepsSubtitle'].map(id => [id, $(id)]));
const colors = { floor: 0xe2e8d9, corridor: 0xc4d8c9, room: 0xe6d4b9, roomAccent: 0x7b9b89, wall: 0x5b7a70, route: 0xe87355, tree: 0x6e9a7e };
let campus, route, activeStage = 0, progress = 0, playing = false, lastFrame = 0;
let renderer, scene, camera, world, avatar, currentPath = [], look = new THREE.Vector3(), orbit = { radius: 140, yaw: 0.22, pitch: 0.85 }, dragging = null;

function optionMenus() {
  for (const select of [ui.fromRoom, ui.toRoom]) {
    for (const [buildingId, building] of Object.entries(buildings)) {
      const group = document.createElement('optgroup');
      group.label = building.name;
      for (const room of roomOptions.filter(item => item.building === buildingId)) {
        const option = document.createElement('option');
        option.value = room.id;
        option.textContent = `${building.short} ${room.number} · Floor ${room.floor}`;
        group.append(option);
      }
      select.append(group);
    }
  }
  ui.fromRoom.value = 'dwinelle:E:room-234';
  ui.toRoom.value = 'wheeler:2:room-202';
}

function flatDistance(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
function polyline(points, color, width = 0.6, y = 0.4) {
  const group = new THREE.Group();
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = flatDistance(a, b);
    if (length < 0.01) continue;
    const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(width, width, length, 6), new THREE.MeshBasicMaterial({ color }));
    cylinder.position.set((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2);
    cylinder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(b[0] - a[0], 0, b[1] - a[1]).normalize());
    group.add(cylinder);
  }
  return group;
}
function box(w, h, d, color, x, y, z, material = 'standard') {
  const mat = material === 'basic' ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshStandardMaterial({ color, roughness: 0.88 });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  return mesh;
}
function polygon(points, height, color) {
  const shape = new THREE.Shape();
  points.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  return new THREE.Mesh(geo, [new THREE.MeshStandardMaterial({ color, roughness: 0.95 }), new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.72), roughness: 0.95 })]);
}
function label(text, x, y, z, tint = '#e8f6df', scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 96;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff9e9ef';
  context.beginPath(); context.roundRect(5, 8, 502, 80, 17); context.fill();
  context.strokeStyle = '#698879'; context.lineWidth = 3; context.stroke();
  context.fillStyle = tint; context.font = 'bold 37px Segoe UI, Arial';
  context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillText(text, 256, 48, 460);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false }));
  sprite.position.set(x, y, z); sprite.scale.set(32 * scale, 6 * scale, 1);
  return sprite;
}
function makeAvatar() {
  const figure = new THREE.Group();
  figure.add(box(1.15, 2, 0.7, 0xf5aa83, 0, 1.8, 0));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.68, 12, 10), new THREE.MeshStandardMaterial({ color: 0xffd5ab, roughness: 0.75 }));
  head.position.y = 3.3; figure.add(head);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.13, 6, 28), new THREE.MeshBasicMaterial({ color: colors.route }));
  halo.rotation.x = Math.PI / 2; halo.position.y = 0.14; figure.add(halo);
  return figure;
}
function buildOutdoor(stage) {
  world.add(box(560, 0.6, 500, 0xdee5d6, 0, -0.36, 0));
  for (const green of campus.greens) {
    if (green.points.length < 3) continue;
    const mesh = polygon(green.points, 0.09, green.kind === 'wood' ? 0x97b49b : 0xb8d0ad);
    mesh.position.y = 0.015; world.add(mesh);
  }
  for (const path of campus.paths) {
    if (path.points.length < 2) continue;
    world.add(polyline(path.points, path.kind === 'steps' ? 0xddd6c4 : 0xf5f0dd, path.kind === 'steps' ? 0.35 : 0.65, 0.12));
  }
  for (const structure of campus.buildings) {
    if (structure.points.length < 3) continue;
    const highlighted = /Dwinelle|Wheeler/i.test(structure.name || '');
    const mesh = polygon(structure.points, Math.min(24, Math.max(5, (structure.levels || 3) * 3.1)), highlighted ? 0xf4bd96 : 0xc2d3bf);
    mesh.position.y = 0.08; world.add(mesh);
    if (highlighted) {
      const center = structure.points.reduce((sum, p) => [sum[0] + p[0] / structure.points.length, sum[1] + p[1] / structure.points.length], [0, 0]);
      world.add(label(structure.name, center[0], 27, center[1], '#31584b', 1.25));
    }
  }
  for (const [x, z] of campus.trees) {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 2.2, 5), new THREE.MeshStandardMaterial({ color: 0x765c43 }));
    trunk.position.set(x, 1.15, z); world.add(trunk);
    const crown = new THREE.Mesh(new THREE.ConeGeometry(1.4, 4, 7), new THREE.MeshStandardMaterial({ color: colors.tree, roughness: 1 }));
    crown.position.set(x, 4, z); world.add(crown);
  }
  for (const entrance of Object.values(campus.entrances)) {
    const [x, z] = entrance.point;
    const glow = new THREE.Mesh(new THREE.SphereGeometry(1.45, 12, 10), new THREE.MeshBasicMaterial({ color: 0xe87355 }));
    glow.position.set(x, 1.5, z); world.add(glow);
  }
  currentPath = stage.points;
  world.add(polyline(stage.points, colors.route, 1.03, 0.72));
  const pathCenter = stage.points.reduce((sum, p) => [sum[0] + p[0] / stage.points.length, sum[1] + p[1] / stage.points.length], [0, 0]);
  look.set(pathCenter[0], 0, pathCenter[1]); orbit = { radius: 225, yaw: 0.25, pitch: 0.95 };
}
function buildIndoor(stage) {
  const plan = buildings[stage.building].floors[stage.floor];
  const [w, d] = plan.size;
  world.add(box(w + 9, 1.3, d + 9, 0xe5ebdc, w / 2, -0.65, d / 2));
  for (const [x, z, rw, rd] of plan.corridors) world.add(box(rw, 0.18, rd, colors.corridor, x + rw / 2, 0.13, z + rd / 2));
  for (const room of plan.rooms) {
    const [x, z, rw, rd] = room.rect;
    const selected = route?.nodes?.some(node => node.building === stage.building && node.floor === String(stage.floor) && node.number === room.number);
    world.add(box(rw, 0.2, rd, selected ? 0xf4b59c : colors.room, x + rw / 2, 0.1, z + rd / 2));
    const edge = new THREE.EdgesGeometry(new THREE.BoxGeometry(rw, 2.9, rd));
    const frame = new THREE.LineSegments(edge, new THREE.LineBasicMaterial({ color: selected ? 0xd85d43 : 0x658779, transparent: true, opacity: 0.8 }));
    frame.position.set(x + rw / 2, 1.45, z + rd / 2); world.add(frame);
    world.add(label(room.number, x + rw / 2, 3.8, z + rd / 2, selected ? '#b9523c' : '#31584b', 0.56));
  }
  for (const marker of plan.markers) {
    const [x, z] = marker.at;
    const color = marker.kind === 'entrance' ? 0xf49b7c : marker.kind === 'elevator' ? 0x9dc6f0 : 0xd7b7e9;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 2.9, 12), new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.84 }));
    column.position.set(x, 1.5, z); world.add(column);
    world.add(label(marker.kind.toUpperCase(), x, 6.7, z, '#31584b', 0.49));
  }
  currentPath = stage.points;
  world.add(polyline(stage.points, colors.route, 0.72, 0.5));
  look.set(w / 2, 0, d / 2); orbit = { radius: Math.max(w, d) * 1.45, yaw: 0.05, pitch: 0.9 };
}
function buildVertical(stage) {
  const plan = buildings[stage.building].floors[stage.fromFloor];
  const [w, d] = plan.size, [x, z] = stage.point;
  world.add(box(w + 9, 0.8, d + 9, 0xe5ebdc, w / 2, -0.45, d / 2));
  for (const [cx, cz, cw, cd] of plan.corridors) world.add(box(cw, 0.13, cd, colors.corridor, cx + cw / 2, 0.12, cz + cd / 2));
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.3, 14, 16, 1, true), new THREE.MeshStandardMaterial({ color: stage.connector === 'elevator' ? 0x8bbbe5 : 0xb19dcd, transparent: true, opacity: 0.32, side: THREE.DoubleSide }));
  shaft.position.set(x, 7, z); world.add(shaft);
  for (const y of [0.25, 6.8, 13.5]) world.add(box(8, 0.3, 8, 0x93b29f, x, y, z));
  world.add(label(stage.connector === 'elevator' ? 'ELEVATOR' : 'STAIRS', x, 18.5, z, '#b9523c', 0.9));
  currentPath = [[x, z], [x, z]];
  look.set(x, 6, z); orbit = { radius: 52, yaw: 0.33, pitch: 0.63 };
}
function resetCamera() {
  camera.position.set(look.x + orbit.radius * Math.sin(orbit.yaw) * Math.sin(orbit.pitch), look.y + orbit.radius * Math.cos(orbit.pitch), look.z + orbit.radius * Math.cos(orbit.yaw) * Math.sin(orbit.pitch));
  camera.lookAt(look);
}
function init3D() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  ui.scene.append(renderer.domElement);
  scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0xe8e9dc, 0.0026);
  camera = new THREE.PerspectiveCamera(43, 1, 0.1, 1200);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x93b7a1, 2.25));
  const sun = new THREE.DirectionalLight(0xffecd4, 2.1); sun.position.set(-65, 130, -45); scene.add(sun);
  world = new THREE.Group(); scene.add(world);
  const resize = () => {
    const { width, height } = ui.scene.getBoundingClientRect();
    if (!width || !height) return;
    camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height, false);
  };
  new ResizeObserver(resize).observe(ui.scene); resize();
  renderer.domElement.addEventListener('pointerdown', event => { dragging = { x: event.clientX, y: event.clientY }; renderer.domElement.setPointerCapture(event.pointerId); });
  renderer.domElement.addEventListener('pointermove', event => {
    if (!dragging) return;
    orbit.yaw -= (event.clientX - dragging.x) * 0.006;
    orbit.pitch = Math.max(0.22, Math.min(1.45, orbit.pitch + (event.clientY - dragging.y) * 0.006));
    dragging = { x: event.clientX, y: event.clientY }; resetCamera();
  });
  renderer.domElement.addEventListener('pointerup', () => dragging = null);
  renderer.domElement.addEventListener('wheel', event => { event.preventDefault(); orbit.radius = Math.max(22, Math.min(450, orbit.radius * (event.deltaY > 0 ? 1.09 : 0.91))); resetCamera(); }, { passive: false });
  ui.resetCamera.addEventListener('click', () => selectStage(activeStage));
  requestAnimationFrame(animate);
}
function interpolate(points, t) {
  if (!points?.length) return [0, 0];
  if (points.length === 1) return points[0];
  const lengths = points.slice(1).map((point, i) => flatDistance(points[i], point));
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!total) return points[0];
  let distance = t * total;
  for (let i = 0; i < lengths.length; i++) {
    if (distance <= lengths[i] || i === lengths.length - 1) {
      const ratio = lengths[i] ? distance / lengths[i] : 0;
      return [points[i][0] + (points[i + 1][0] - points[i][0]) * ratio, points[i][1] + (points[i + 1][1] - points[i][1]) * ratio];
    }
    distance -= lengths[i];
  }
  return points.at(-1);
}
function updateAvatar() {
  if (!avatar) return;
  const [x, z] = interpolate(currentPath, progress);
  avatar.position.set(x, route.stages[activeStage].type === 'vertical' ? 11 * progress : 0.45, z);
  ui.stageProgress.value = Math.round(progress * 100);
  ui.stageProgress.style.setProperty('--progress', `${progress * 100}%`);
}
function animate(timestamp) {
  const delta = lastFrame ? Math.min(0.1, (timestamp - lastFrame) / 1000) : 0;
  lastFrame = timestamp;
  if (playing && route?.stages.length) {
    const stage = route.stages[activeStage];
    const duration = stage.type === 'vertical' ? 1.9 : stage.type === 'outdoor' ? 8 : Math.max(3.5, Math.min(7, stage.meters / 9));
    progress = Math.min(1, progress + delta / duration);
    updateAvatar();
    if (progress >= 1) {
      if (activeStage < route.stages.length - 1) selectStage(activeStage + 1, true);
      else { playing = false; updatePlayButton(); }
    }
  }
  if (renderer) renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
function describe(stage, index) {
  if (stage.type === 'outdoor') return { title: 'Cross Dwinelle Plaza', detail: 'Follow the mapped campus path between Dwinelle and Wheeler.', kicker: 'OUTDOOR CONNECTION', short: 'Campus path · about 175 m', icon: '↗' };
  const building = buildings[stage.building].name;
  if (stage.type === 'vertical') return { title: `${stage.connector === 'elevator' ? 'Take the elevator' : 'Take the stairs'} to floor ${stage.toFloor}`, detail: `Change floors inside ${building}. Follow the highlighted connector.`, kicker: `${building.toUpperCase()} / FLOOR CHANGE`, short: `${stage.fromFloor} → ${stage.toFloor} · ${stage.connector}`, icon: stage.connector === 'elevator' ? '▣' : '⌁' };
  const first = index === 0, last = index === route.stages.length - 1;
  return { title: last ? `You have reached ${building}` : first ? `Start inside ${building}` : `Walk through ${building}`, detail: last ? `The route ends at your selected room on floor ${stage.floor}.` : `Follow the coral path across the floor ${stage.floor} schematic.`, kicker: `${building.toUpperCase()} / FLOOR ${stage.floor}`, short: `Floor ${stage.floor} · ${Math.round(stage.meters)} m`, icon: last ? '✓' : '⌁' };
}
function updatePlayButton() {
  ui.playIcon.textContent = playing ? 'Ⅱ' : '▶';
  ui.playText.textContent = playing ? 'Pause route' : progress >= 1 && activeStage === route?.stages.length - 1 ? 'Replay route' : 'Play route';
  ui.playRoute.setAttribute('aria-label', ui.playText.textContent);
}
function minMap(stage) {
  if (stage.type === 'outdoor') {
    const points = stage.points;
    const xs = points.map(p => p[0]), zs = points.map(p => p[1]);
    const minX = Math.min(...xs) - 15, minZ = Math.min(...zs) - 15, w = Math.max(...xs) - minX + 15, h = Math.max(...zs) - minZ + 15;
    const polygonSvg = campus.buildings.filter(b => /Dwinelle|Wheeler/i.test(b.name || '')).map(b => `<polygon points="${b.points.map(([x,z]) => `${x},${z}`).join(' ')}" fill="#e8c2a6" stroke="#587c6f" stroke-width="1.2"/>`).join('');
    ui.miniMapTitle.textContent = 'Campus view';
    return `<svg viewBox="${minX} ${minZ} ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Campus path from Dwinelle to Wheeler"><rect x="${minX}" y="${minZ}" width="${w}" height="${h}" fill="#e5ebdc"/>${polygonSvg}<polyline points="${points.map(([x,z]) => `${x},${z}`).join(' ')}" fill="none" stroke="#e87355" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${points[0][0]}" cy="${points[0][1]}" r="2.9" fill="#244c45"/><circle cx="${points.at(-1)[0]}" cy="${points.at(-1)[1]}" r="2.9" fill="#e87355"/></svg>`;
  }
  const floor = stage.type === 'vertical' ? stage.fromFloor : stage.floor;
  const plan = buildings[stage.building].floors[floor], [w,d] = plan.size;
  ui.miniMapTitle.textContent = `${buildings[stage.building].short} · floor ${floor}`;
  const rectangles = (items, fill, stroke) => items.map(rect => `<rect x="${rect[0]}" y="${rect[1]}" width="${rect[2]}" height="${rect[3]}" fill="${fill}" stroke="${stroke}" stroke-width=".4"/>`).join('');
  const rooms = plan.rooms.map(r => r.rect);
  const path = stage.type === 'interior' ? `<polyline points="${stage.points.map(([x,z]) => `${x},${z}`).join(' ')}" fill="none" stroke="#e87355" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` : `<circle cx="${stage.point[0]}" cy="${stage.point[1]}" r="3" fill="#e87355"/>`;
  return `<svg viewBox="-4 -4 ${w+8} ${d+8}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Schematic floor ${floor} map"><rect x="0" y="0" width="${w}" height="${d}" fill="#e5ebdc"/>${rectangles(plan.corridors,'#c4d8c9','#65887a')}${rectangles(rooms,'#e6d4b9','#80a196')}${path}</svg>`;
}
function selectStage(index, keepPlaying = false) {
  if (!route?.stages.length || !world) return;
  activeStage = index; progress = 0; if (!keepPlaying) playing = false;
  const stage = route.stages[index], info = describe(stage, index);
  world.clear(); avatar = null;
  if (stage.type === 'outdoor') buildOutdoor(stage);
  else if (stage.type === 'interior') buildIndoor(stage);
  else buildVertical(stage);
  avatar = makeAvatar(); world.add(avatar); updateAvatar(); resetCamera();
  ui.viewName.textContent = stage.type === 'outdoor' ? 'CAMPUS CONNECTION' : `${buildings[stage.building].name.toUpperCase()} · ${stage.type === 'vertical' ? 'FLOOR CHANGE' : `FLOOR ${stage.floor}`}`;
  ui.stageKicker.textContent = info.kicker; ui.stageTitle.textContent = info.title; ui.stageDescription.textContent = info.detail;
  ui.stageCounter.textContent = `${index + 1} / ${route.stages.length}`;
  ui.miniMap.innerHTML = minMap(stage);
  for (const [i, button] of [...ui.routeSteps.children].entries()) {
    button.classList.toggle('active', i === index);
    button.setAttribute('aria-current', i === index ? 'step' : 'false');
  }
  updatePlayButton();
}
function showRoute() {
  const mode = document.querySelector('input[name="travelMode"]:checked').value;
  try { route = planRoute(ui.fromRoom.value, ui.toRoom.value, mode, campus); }
  catch (error) { ui.routeSummary.textContent = error.message; return; }
  ui.routeDistance.textContent = route.meters ? `~${route.meters} m` : 'Same room';
  ui.routeSummary.textContent = route.stages.length ? `${route.stages.length} guided steps · ${mode} route` : 'You are already at your destination';
  ui.stepsSubtitle.textContent = `${roomOptions.find(r => r.id === ui.fromRoom.value).label} → ${roomOptions.find(r => r.id === ui.toRoom.value).label}`;
  ui.routeSteps.replaceChildren();
  if (!route.stages.length) { ui.playRoute.disabled = true; ui.miniMap.innerHTML = '<div class="mini-map-empty">Choose two different rooms to see the journey.</div>'; return; }
  ui.playRoute.disabled = false;
  route.stages.forEach((stage, i) => {
    const info = describe(stage, i), button = document.createElement('button');
    button.type = 'button'; button.className = 'step';
    const indexSpan = document.createElement('span'); indexSpan.className = 'step-index'; indexSpan.textContent = info.icon;
    const copy = document.createElement('span'); copy.className = 'step-copy';
    const strong = document.createElement('strong'); strong.textContent = info.title;
    const small = document.createElement('small'); small.textContent = info.short;
    copy.append(strong, small); button.append(indexSpan, copy);
    button.addEventListener('click', () => selectStage(i)); ui.routeSteps.append(button);
  });
  selectStage(0);
}

async function main() {
  optionMenus();
  campus = await (await fetch('./data/campus.json')).json();
  try { init3D(); } catch (error) { console.error(error); ui.sceneError.hidden = false; }
  ui.findRoute.addEventListener('click', showRoute);
  ui.swapRooms.addEventListener('click', () => { [ui.fromRoom.value, ui.toRoom.value] = [ui.toRoom.value, ui.fromRoom.value]; showRoute(); });
  document.querySelectorAll('input[name="travelMode"]').forEach(input => input.addEventListener('change', showRoute));
  ui.playRoute.addEventListener('click', () => { if (progress >= 1 && activeStage === route.stages.length - 1) selectStage(0); playing = !playing; updatePlayButton(); });
  ui.stageProgress.addEventListener('input', () => { playing = false; progress = Number(ui.stageProgress.value) / 100; updateAvatar(); updatePlayButton(); });
  showRoute();
}
main().catch(error => { console.error(error); ui.sceneError.hidden = false; ui.routeSummary.textContent = 'Map data could not load'; });
