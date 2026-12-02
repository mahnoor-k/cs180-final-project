import * as THREE from './vendor/three.module.js';
import { buildings } from './data/indoor.js';

const ink = 0x244b46;
const coral = 0xf47b5e;
const routeMaterial = new THREE.MeshStandardMaterial({ color: coral, emissive: 0xd64b31, emissiveIntensity: 0.65, roughness: 0.38 });
const wallMaterial = new THREE.MeshStandardMaterial({ color: 0xeee9dc, roughness: 0.88 });
const darkWall = new THREE.MeshStandardMaterial({ color: 0x57766f, roughness: 0.84 });
const glassMaterial = new THREE.MeshStandardMaterial({ color: 0x7da6af, metalness: 0.2, roughness: 0.2 });

function block(w, h, d, material, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return mesh;
}
function segment(a, b, width, height, material, y = height / 2) {
  const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
  if (length < 0.001) return null;
  const mesh = block(length, height, width, material, (a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  return mesh;
}
function addLine(group, points, width, material, y = 0.06) {
  for (let i = 1; i < points.length; i++) {
    const mesh = segment(points[i - 1], points[i], width, 0.08, material, y);
    if (mesh) group.add(mesh);
  }
}
function addTerrainLine(group, points, width, material, heightAt) {
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i];
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < 0.001) continue;
    const px = -dz * width / (2 * length), pz = dx * width / (2 * length);
    const ay = heightAt(ax, az) + 0.2, by = heightAt(bx, bz) + 0.2;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      ax + px, ay, az + pz, ax - px, ay, az - pz,
      bx + px, by, bz + pz, bx - px, by, bz - pz,
    ], 3));
    geometry.setIndex([0, 2, 1, 1, 2, 3]);
    geometry.computeVertexNormals();
    group.add(new THREE.Mesh(geometry, material));
  }
}
function polygon(points, height, material, holes = []) {
  const shape = new THREE.Shape();
  points.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
  shape.closePath();
  for (const ring of holes) {
    const hole = new THREE.Path();
    ring.forEach(([x,z], i) => i ? hole.lineTo(x,-z) : hole.moveTo(x,-z));
    hole.closePath(); shape.holes.push(hole);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  return new THREE.Mesh(geo, material);
}
function projectAerialUv(geometry, bounds) {
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  for (const group of geometry.groups) {
    if (group.materialIndex !== 0) continue;
    for (let i = group.start; i < group.start + group.count; i++) {
      uv.setXY(i, (position.getX(i) - bounds.minX) / width, (bounds.maxZ - position.getZ(i)) / depth);
    }
  }
  uv.needsUpdate = true;
}
function facadeTexture(style) {
  const canvas=document.createElement('canvas'); canvas.width=256; canvas.height=160;
  const ctx=canvas.getContext('2d');
  const schemes={
    dwinelle:['#d8d3c4','#b7b3a7','#455d5c','#ede8d9'],
    wheeler:['#d6c9ad','#b4a585','#46565a','#eee2c9'],
    stone:['#c8bea9','#a99b80','#506364','#e4d8c1'],
    brick:['#af8f7e','#8f7163','#405858','#ceb1a0'],
    concrete:['#b8b8ae','#929a96','#475e60','#d7d8ca'],
    modern:['#9caaa9','#6e8586','#3e6067','#bec9c2'],
  };
  const [base,seam,glass,frame]=schemes[style];
  ctx.fillStyle=base;ctx.fillRect(0,0,256,160);
  for(let i=0;i<950;i++) {
    const x=(i*97+37)%256,y=(i*61+19)%160;
    ctx.fillStyle=i%3?'#ffffff':'#4b413a'; ctx.globalAlpha=i%3?.035:.025;
    ctx.fillRect(x,y,2+(i%4),1+(i%2));
  }
  ctx.globalAlpha=1;
  ctx.fillStyle=seam;ctx.fillRect(0,0,256,3);ctx.fillRect(0,156,256,3);
  if(style==='brick') for(let y=20;y<160;y+=21){ctx.globalAlpha=.28;ctx.fillRect(0,y,256,2);for(let x=(y%42?12:0);x<256;x+=48)ctx.fillRect(x,y-19,2,20);ctx.globalAlpha=1;}
  if(style==='modern') {
    for(const x of [10,134]) {ctx.fillStyle=frame;ctx.fillRect(x,18,109,120);ctx.fillStyle=glass;ctx.fillRect(x+6,24,97,107);ctx.fillStyle='#d1dbd1';ctx.globalAlpha=.18;ctx.fillRect(x+8,26,35,104);ctx.globalAlpha=1;}
  } else {
    for(const x of [29,151]) {
      ctx.fillStyle=seam;ctx.fillRect(x-8,27,88,103);
      ctx.fillStyle=frame;ctx.fillRect(x-4,24,80,102);
      ctx.fillStyle=glass;ctx.fillRect(x+2,32,68,87);
      ctx.fillStyle='#d7e2dc';ctx.globalAlpha=.22;ctx.fillRect(x+5,35,18,82);ctx.globalAlpha=1;
      ctx.fillStyle=frame;ctx.fillRect(x+35,32,5,87);ctx.fillRect(x-10,124,92,6);
      if(style==='wheeler'){ctx.fillStyle=frame;ctx.fillRect(x-12,17,95,7);ctx.fillRect(x-13,131,97,8);}
    }
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.repeat.set(1/8,1/4.2);
  texture.colorSpace=THREE.SRGBColorSpace;
  return texture;
}
function textSign(text, color = '#274b46', bg = '#fff6e8', width = 4.5) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#55796c'; ctx.lineWidth = 7; ctx.strokeRect(4, 4, 504, 120);
  ctx.fillStyle = color; ctx.font = 'bold 61px Segoe UI, Arial';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 256, 65, 455);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false }));
  sprite.scale.set(width, width / 4, 1);
  return sprite;
}
function floorTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d8d7c9'; ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#c3c3b3'; ctx.lineWidth = 2;
  for (let n = 0; n <= 256; n += 64) { ctx.beginPath(); ctx.moveTo(n, 0); ctx.lineTo(n, 256); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, n); ctx.lineTo(256, n); ctx.stroke(); }
  for (let i = 0; i < 210; i++) {
    const x = (i * 91) % 256, y = (i * 67) % 256;
    ctx.fillStyle = i % 3 ? '#c7c6b7' : '#e6e4d7'; ctx.fillRect(x, y, i % 4 ? 2 : 3, 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.repeat.set(8, 5);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
function routeExit(room, node) {
  const [x, z, w, d] = room.rect;
  const [px, pz] = room.pin, [nx, nz] = node;
  const dx = nx - px, dz = nz - pz, hits = [];
  for (const [side, coord] of [['left', x], ['right', x + w]]) {
    if (Math.abs(dx) < 0.001) continue;
    const t = (coord - px) / dx, cross = pz + t * dz;
    if (t > 0 && t <= 1 && cross >= z - 0.01 && cross <= z + d + 0.01) hits.push({ side, at: cross, t });
  }
  for (const [side, coord] of [['top', z], ['bottom', z + d]]) {
    if (Math.abs(dz) < 0.001) continue;
    const t = (coord - pz) / dz, cross = px + t * dx;
    if (t > 0 && t <= 1 && cross >= x - 0.01 && cross <= x + w + 0.01) hits.push({ side, at: cross, t });
  }
  return hits.sort((a, b) => a.t - b.t)[0] || { side: 'bottom', at: x + w / 2 };
}
function wallWithDoor(group, a, b, gap, alongX) {
  const length = alongX ? b[0] - a[0] : b[1] - a[1];
  const start = alongX ? a[0] : a[1];
  const gapStart = Math.max(start + 0.3, Math.min(start + length - 2.7, gap - 1.2));
  const gapEnd = gapStart + 2.4;
  const firstEnd = alongX ? [gapStart, a[1]] : [a[0], gapStart];
  const lastStart = alongX ? [gapEnd, a[1]] : [a[0], gapEnd];
  const first = segment(a, firstEnd, 0.22, 4.55, wallMaterial);
  const last = segment(lastStart, b, 0.22, 4.55, wallMaterial);
  if (first) group.add(first); if (last) group.add(last);
  const lintel = segment(firstEnd, lastStart, 0.24, 1.85, wallMaterial, 3.63);
  if (lintel) group.add(lintel);
  const frame = new THREE.MeshStandardMaterial({ color: 0x856e57, roughness: 0.7 });
  for (const point of [firstEnd, lastStart]) group.add(block(0.16, 2.7, 0.16, frame, point[0], 1.35, point[1]));
}
function roomWalls(group, room, node, highlighted) {
  const [x, z, w, d] = room.rect;
  const door = routeExit(room, node);
  const sides = [
    ['top', [x, z], [x + w, z], true],
    ['bottom', [x, z + d], [x + w, z + d], true],
    ['left', [x, z], [x, z + d], false],
    ['right', [x + w, z], [x + w, z + d], false],
  ];
  for (const [side, a, b, alongX] of sides) {
    if (side === door.side) wallWithDoor(group, a, b, door.at, alongX);
    else { const wall = segment(a, b, 0.22, 4.55, wallMaterial); if (wall) group.add(wall); }
  }
  const sign = textSign(room.number, highlighted ? '#bd523d' : '#28524c', highlighted ? '#fff1dc' : '#f9f3e7', 3.1);
  sign.position.set(door.side === 'left' ? x - 0.08 : door.side === 'right' ? x + w + 0.08 : door.at,
    3.15,
    door.side === 'top' ? z - 0.08 : door.side === 'bottom' ? z + d + 0.08 : door.at);
  group.add(sign);
}
function lengthOf(points) {
  return points.slice(1).reduce((total, p, i) => total + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
}
function atDistance(points, progress) {
  if (!points?.length) return [0, 0];
  if (points.length === 1) return points[0];
  let remaining = Math.max(0, Math.min(1, progress)) * lengthOf(points);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (remaining <= length || i === points.length - 1) {
      const t = length ? Math.min(1, remaining / length) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    remaining -= length;
  }
  return points.at(-1);
}

export class WalkScene {
  constructor(container, { onFrame, onManualProgress, terrain }) {
    this.container = container; this.onFrame = onFrame; this.onManualProgress = onManualProgress;
    this.terrain = terrain;
    this.mode = 'map'; this.outdoorEyeLevel = false; this.keys = new Set(); this.dragging = null; this.progress = 0;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(1.7, devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    container.append(this.renderer.domElement);
    const aerial = new THREE.TextureLoader().load('./data/campus-aerial.jpg');
    aerial.colorSpace = THREE.SRGBColorSpace;
    aerial.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.aerialMaterial = new THREE.MeshBasicMaterial({ map: aerial, toneMapped: false });
    this.roofMaterial = new THREE.MeshBasicMaterial({ map: aerial, toneMapped: false });
    this.facadeMaterials=Object.fromEntries(['dwinelle','wheeler','stone','brick','concrete','modern'].map(style=>[style,new THREE.MeshStandardMaterial({map:facadeTexture(style),roughness:0.87})]));
    this.scene = new THREE.Scene();
    this.walkCamera = new THREE.PerspectiveCamera(72, 1, 0.5, 2500);
    this.mapCamera = new THREE.OrthographicCamera(-600, 600, 600, -600, 1, 5000);
    this.camera = this.mapCamera;
    this.scene.add(new THREE.HemisphereLight(0xd9efff, 0x8b7b66, 2.15));
    const sun = new THREE.DirectionalLight(0xffe0aa, 2.25); sun.position.set(-75, 115, 40); this.scene.add(sun);
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.ceiling = null; this.mapMarker = new THREE.Group();
    this.mapMarker.add(new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.16, 22), routeMaterial));
    this.mapMarker.add(new THREE.Mesh(new THREE.ConeGeometry(0.8, 2.2, 16), new THREE.MeshStandardMaterial({ color: 0xffd49f, emissive: coral, emissiveIntensity: 0.25 })));
    this.mapMarker.children[1].position.y = 1.4;
    this.world.add(this.mapMarker);
    this.yawOffset = 0; this.pitch = -0.04; this.mapYaw = 0.72; this.mapPitch = 0.68; this.mapRadius = 120;
    new ResizeObserver(() => this.resize()).observe(container); this.resize();
    const canvas = this.renderer.domElement; canvas.tabIndex = 0;
    canvas.addEventListener('pointerdown', event => { this.dragging = [event.clientX, event.clientY, event.shiftKey || event.button === 2]; canvas.setPointerCapture(event.pointerId); canvas.focus(); });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('pointermove', event => {
      if (!this.dragging) return;
      const dx = event.clientX - this.dragging[0], dy = event.clientY - this.dragging[1];
      const orbit = this.dragging[2]; this.dragging = [event.clientX, event.clientY, orbit];
      if (this.mode === 'walk') { this.yawOffset -= dx * 0.005; this.pitch = Math.max(-0.85, Math.min(0.85, this.pitch - dy * 0.004)); }
      else if (orbit) { this.mapYaw -= dx * 0.006; this.mapPitch = Math.max(0.35, Math.min(1.2, this.mapPitch + dy * 0.006)); }
      else {
        const scale = this.mapRadius / Math.max(1, this.container.clientHeight);
        this.mapTarget.x += (-dx * Math.cos(this.mapYaw) - dy * Math.sin(this.mapYaw)) * scale;
        this.mapTarget.z += (dx * Math.sin(this.mapYaw) - dy * Math.cos(this.mapYaw)) * scale;
      }
      this.updateCamera();
    });
    canvas.addEventListener('pointerup', () => this.dragging = null);
    canvas.addEventListener('pointercancel', () => this.dragging = null);
    canvas.addEventListener('wheel', event => { if (this.mode !== 'map') return; event.preventDefault(); this.mapRadius = Math.max(24, Math.min(2600, this.mapRadius * (event.deltaY > 0 ? 1.13 : 0.87))); this.updateCamera(); }, { passive: false });
    window.addEventListener('keydown', event => {
      if (['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright'].includes(event.key.toLowerCase())) { this.keys.add(event.key.toLowerCase()); event.preventDefault(); }
    });
    window.addEventListener('keyup', event => this.keys.delete(event.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    this.lastTime = 0; requestAnimationFrame(time => this.frame(time));
  }
  resize() {
    const rect = this.container.getBoundingClientRect(); if (!rect.width || !rect.height) return;
    this.walkCamera.aspect = rect.width / rect.height; this.walkCamera.updateProjectionMatrix();
    this.updateCamera();
    this.renderer.setSize(rect.width, rect.height, false);
  }
  terrainHeight(x, z) {
    const data = this.terrain, bounds = this.campus?.bounds;
    if (!data || !bounds) return 0;
    const gx = Math.max(0, Math.min(data.width - 1, (x - bounds.minX) / (bounds.maxX - bounds.minX) * (data.width - 1)));
    const gz = Math.max(0, Math.min(data.height - 1, (z - bounds.minZ) / (bounds.maxZ - bounds.minZ) * (data.height - 1)));
    const x0 = Math.floor(gx), z0 = Math.floor(gz), x1 = Math.min(data.width - 1, x0 + 1), z1 = Math.min(data.height - 1, z0 + 1);
    const sample = (col, row) => data.heights[row * data.width + col];
    const top = THREE.MathUtils.lerp(sample(x0, z0), sample(x1, z0), gx - x0);
    const bottom = THREE.MathUtils.lerp(sample(x0, z1), sample(x1, z1), gx - x0);
    return THREE.MathUtils.lerp(top, bottom, gz - z0) * data.stepMeters;
  }
  clearWorld() {
    const retained = new Set([routeMaterial, wallMaterial, darkWall, glassMaterial, this.aerialMaterial, this.roofMaterial, ...Object.values(this.facadeMaterials)]);
    const disposed = new Set();
    for (const child of [...this.world.children]) {
      if (child === this.mapMarker) continue;
      child.traverse(object => {
        if (object.geometry && !disposed.has(object.geometry)) { object.geometry.dispose(); disposed.add(object.geometry); }
        const materials = object.material ? Array.isArray(object.material) ? object.material : [object.material] : [];
        for (const material of materials) {
          if (retained.has(material) || disposed.has(material)) continue;
          if (material.map && material.map !== this.aerialMaterial.map) material.map.dispose();
          material.dispose(); disposed.add(material);
        }
      });
      this.world.remove(child);
    }
  }
  show(stage, route, campus) {
    this.stage = stage; this.route = route; this.campus = campus; this.progress = 0;
    this.clearWorld(); this.ceiling = null; this.elevatorPlatform = null; this.landmarkAnchors = []; this.featuredRoofs = []; this.outdoorEyeLevel = false; this.yawOffset = 0; this.pitch = -0.04;
    if (stage.type === 'outdoor' || stage.type === 'overview') this.buildOutdoor(stage);
    else if (stage.type === 'interior') this.buildInterior(stage);
    else this.buildVertical(stage);
    if (stage.type === 'vertical' && stage.connector === 'stairs') this.pitch = 0.19;
    this.walkCamera.fov = stage.type === 'outdoor' ? 62 : 72;
    this.walkCamera.updateProjectionMatrix();
    if (stage.type === 'outdoor' || stage.type === 'overview') { this.scene.background = new THREE.Color(0xa3c6cf); this.scene.fog = this.mode === 'map' ? null : new THREE.Fog(0xa3c6cf, 180, 900); }
    else { this.scene.background = new THREE.Color(0xb8c5b6); this.scene.fog = new THREE.Fog(0xb8c5b6, 120, 500); }
    this.mapMarker.visible = this.mode === 'map' || (stage.type === 'outdoor' && !this.outdoorEyeLevel);
    this.mapMarker.scale.setScalar(stage.type === 'outdoor' ? 3 : 1);
    if (this.ceiling) this.ceiling.visible = this.mode === 'walk';
    this.defaultMapTarget = this.mapTarget.clone();
    this.defaultMapRadius = this.mapRadius;
    this.setProgress(0);
  }
  showCampus(campus, route) {
    const outdoor = route?.stages.find(stage => stage.type === 'outdoor');
    this.setView('map');
    this.show({ type: 'overview', points: outdoor?.points || [campus.entrances.dwinelle.point], meters: outdoor?.meters || 0 }, route, campus);
  }
  buildInterior(stage) {
    const plan = buildings[stage.building].floors[stage.floor], [w, d] = plan.size;
    const tile = new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.9 });
    this.world.add(block(w + 6, 0.35, d + 6, tile, w / 2, -0.22, d / 2));
    const hall = new THREE.MeshStandardMaterial({ color: 0x8ea9a0, roughness: 0.84 });
    for (const [x,z,rw,rd] of plan.corridors) this.world.add(block(rw, 0.025, rd, hall, x + rw / 2, 0.015, z + rd / 2));
    const selected = new Set(this.route.nodes.filter(n => n.building === stage.building && n.floor === String(stage.floor) && n.number).map(n => n.number));
    for (const room of plan.rooms) {
      const [x,z,rw,rd] = room.rect;
      this.world.add(block(rw, 0.035, rd, new THREE.MeshStandardMaterial({ color: selected.has(room.number) ? 0xb88f79 : 0xb4bcae, roughness: 0.95 }), x + rw / 2, 0.03, z + rd / 2));
      roomWalls(this.world, room, plan.nodes[room.connect], selected.has(room.number));
    }
    const outer = [[[-2,-2],[w+2,-2]],[[w+2,-2],[w+2,d+2]],[[w+2,d+2],[-2,d+2]],[[-2,d+2],[-2,-2]]];
    for (const [a,b] of outer) this.world.add(segment(a,b,0.35,4.8,darkWall));
    this.ceiling = new THREE.Group();
    this.ceiling.add(block(w + 5, 0.2, d + 5, new THREE.MeshStandardMaterial({ color: 0xf3efde, roughness: 0.96, side: THREE.DoubleSide }), w / 2, 4.72, d / 2));
    for (const [x,z,rw,rd] of plan.corridors) {
      const count = Math.max(1, Math.floor(Math.max(rw,rd) / 13));
      for (let i=0;i<count;i++) {
        const lx = rw >= rd ? x + (i + .5) * rw / count : x + rw / 2;
        const lz = rw >= rd ? z + rd / 2 : z + (i + .5) * rd / count;
        this.ceiling.add(block(2.7,0.06,0.62,new THREE.MeshBasicMaterial({color:0xfff6dd}),lx,4.55,lz));
        const light = new THREE.PointLight(0xfff1cb, 2.4, 18); light.position.set(lx,4.2,lz); this.ceiling.add(light);
      }
    }
    this.world.add(this.ceiling);
    const activeConnector = this.route.stages.find(item => item.type === 'vertical')?.connector;
    for (const marker of plan.markers) {
      if (marker.kind === 'stairs' && activeConnector === 'elevator') continue;
      if (marker.kind === 'elevator' && activeConnector === 'stairs') continue;
      const [x,z]=marker.at;
      const color = marker.kind === 'entrance' ? 0xdf805d : marker.kind === 'elevator' ? 0x6f9daf : 0x9a7fae;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.4, .13, 7, 28), new THREE.MeshBasicMaterial({ color }));
      ring.rotation.x = Math.PI / 2; ring.position.set(x, .16, z); this.world.add(ring);
      const sign = textSign(marker.kind.toUpperCase(), '#fff8eb', '#31524c', 6);
      sign.position.set(x, 3.8, z); this.world.add(sign);
    }
    this.path = stage.points;
    addLine(this.world, this.path, 0.88, routeMaterial, 0.12);
    for (const p of [this.path[0], this.path.at(-1)]) {
      const marker = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.14, 7, 30), routeMaterial);
      marker.rotation.x = Math.PI/2; marker.position.set(p[0],0.16,p[1]); this.world.add(marker);
    }
    this.mapTarget = new THREE.Vector3(w/2,0,d/2); this.mapRadius = Math.max(w,d)*1.7;
  }
  buildOutdoor(stage) {
    const b = this.campus.bounds, width=b.maxX-b.minX, depth=b.maxZ-b.minZ;
    const heightAt = (x,z) => this.terrainHeight(x,z);
    this.world.add(block(width+60, 0.5, depth+60, new THREE.MeshStandardMaterial({color:0x789b7d,roughness:1}), (b.minX+b.maxX)/2,-24.5,(b.minZ+b.maxZ)/2));
    const groundGeometry = new THREE.PlaneGeometry(width, depth, this.terrain.width-1, this.terrain.height-1);
    groundGeometry.rotateX(-Math.PI / 2);
    const vertices = groundGeometry.attributes.position;
    for (let i=0;i<vertices.count;i++) vertices.setY(i,heightAt(vertices.getX(i)+(b.minX+b.maxX)/2,vertices.getZ(i)+(b.minZ+b.maxZ)/2));
    vertices.needsUpdate=true; groundGeometry.computeVertexNormals();
    const image = new THREE.Mesh(groundGeometry, this.aerialMaterial);
    image.position.set((b.minX+b.maxX)/2, 0, (b.minZ+b.maxZ)/2);
    this.world.add(image);
    for (const structure of this.campus.buildings) {
      if (structure.points.length < 3) continue;
      const featured=/Dwinelle|Wheeler/i.test(structure.name||'');
      const landmark=featured || /Campanile|Sather Tower|Doe Memorial|Sproul Hall|Moffitt|Valley Life|Soda Hall|Zellerbach|Campbell Hall|Hearst Mining|Bancroft Library|South Hall/i.test(structure.name||'');
      const height=Math.min(95,Math.max(7,structure.height || (structure.levels||3)*3.3));
      const base=Math.min(...structure.points.map(([x,z])=>heightAt(x,z)));
      const buildingGroup=new THREE.Group(); buildingGroup.position.y=base; this.world.add(buildingGroup);
      const styles=['stone','brick','concrete','modern'];
      const facade=this.facadeMaterials[/Dwinelle/i.test(structure.name||'')?'dwinelle':/Wheeler/i.test(structure.name||'')?'wheeler':landmark?'stone':styles[Number(structure.id)%styles.length]];
      const roof=featured ? new THREE.MeshBasicMaterial({map:this.aerialMaterial.map,toneMapped:false,transparent:true,opacity:1}) : this.roofMaterial;
      if (featured) this.featuredRoofs.push(roof);
      const mesh=polygon(structure.points,height,[roof,facade],structure.holes||[]);
      projectAerialUv(mesh.geometry,b); mesh.position.y=0.05; buildingGroup.add(mesh);
      if (structure.name && /^(Dwinelle Hall|Wheeler Hall|The Campanile \(Sather Tower\)|Doe Memorial Library|Sproul Hall|Soda Hall|Moffitt Undergraduate Library|Valley Life Sciences Building|Zellerbach Hall)$/.test(structure.name)) {
        const center=structure.points.reduce((p,q)=>[p[0]+q[0],p[1]+q[1]],[0,0]).map(v=>v/structure.points.length);
        if (!this.landmarkAnchors.some(anchor => anchor.name === structure.name)) this.landmarkAnchors.push({name:structure.name.replace('The Campanile (Sather Tower)','Sather Tower').replace('Moffitt Undergraduate Library','Moffitt Library').replace('Valley Life Sciences Building','Valley Life Sciences'),point:center,height:base+height+6,featured});
      }
      if (!landmark) continue;
      if (featured) continue;
      const trim=new THREE.MeshStandardMaterial({color:0xf1ddc1,roughness:0.75});
      for (let i=1;i<structure.points.length;i++) {
        const a=structure.points[i-1],b=structure.points[i],len=Math.hypot(b[0]-a[0],b[1]-a[1]);
        if (len<7) continue;
        const n=Math.min(9,Math.floor(len/7));
        for (let k=0;k<n;k++) {
          const t=(k+.5)/n, x=a[0]+(b[0]-a[0])*t,z=a[1]+(b[1]-a[1])*t;
          for (let y=4;y<height-1.5;y+=4.2) {
            const window=block(2.5,1.6,0.09,glassMaterial,x,y,z);
            window.rotation.y=-Math.atan2(b[1]-a[1],b[0]-a[0]); buildingGroup.add(window);
          }
        }
        buildingGroup.add(segment(a,b,0.35,0.45,trim,height-0.2));
      }
      if (/Campanile/.test(structure.name||'')) {
        const center=structure.points.reduce((p,q)=>[p[0]+q[0],p[1]+q[1]],[0,0]).map(v=>v/structure.points.length);
        buildingGroup.add(block(12,3,12,new THREE.MeshStandardMaterial({color:0xf4e8cf,roughness:.7}),center[0],height+1.4,center[1]));
        for(const y of [height-18,height-9]) for(let i=1;i<structure.points.length;i++) buildingGroup.add(segment(structure.points[i-1],structure.points[i],.45,.75,trim,y));
      }
    }
    const bark=new THREE.MeshStandardMaterial({color:0x655143,roughness:1});
    const leaves=[0x435f49,0x56745a,0x607c54,0x385d51].map(color=>new THREE.MeshStandardMaterial({color,roughness:1}));
    const trunkGeometry=new THREE.CylinderGeometry(0.22,0.34,3.4,7);
    const crownGeometry=new THREE.IcosahedronGeometry(1,2);
    const coniferGeometry=new THREE.ConeGeometry(1,1,8);
    for (const [x,z] of this.campus.trees) {
      const ground=heightAt(x,z);
      const seed=Math.abs(Math.sin(x*12.9898+z*78.233));
      const scale=.75+seed*.65;
      const trunk=new THREE.Mesh(trunkGeometry,bark); trunk.position.set(x,ground+1.7*scale,z);trunk.scale.y=scale;this.world.add(trunk);
      if(seed>.83) {
        const crown=new THREE.Mesh(coniferGeometry,leaves[Math.floor(seed*4)%4]);
        crown.scale.set(2.1*scale,6.7*scale,2.1*scale);
        crown.position.set(x,ground+5.5*scale,z);this.world.add(crown);
      } else {
        const leaf=leaves[Math.floor(seed*4)%4];
        for (const [dx,dy,dz,sx,sy,sz] of [[0,5.2,0,2.15,1.75,2.05],[-1.1,4.8,.4,1.5,1.35,1.55],[1.1,5,-.4,1.4,1.3,1.45]]) {
          const crown=new THREE.Mesh(crownGeometry,leaf);
          crown.scale.set(sx*scale,sy*scale,sz*scale);
          crown.position.set(x+dx*scale,ground+dy*scale,z+dz*scale);this.world.add(crown);
        }
      }
    }
    this.path=stage.points;
    if (this.path.length>1) addTerrainLine(this.world,this.path,1.2,routeMaterial,heightAt);
    const beaconMat=new THREE.MeshBasicMaterial({color:0xffa085,transparent:true,opacity:.65});
    let distance=0;
    for (let i=1;i<this.path.length;i++) {
      distance+=Math.hypot(this.path[i][0]-this.path[i-1][0],this.path[i][1]-this.path[i-1][1]);
      if (distance<22 && i!==this.path.length-1) continue;
      distance=0; const [x,z]=this.path[i];
      const elevation=heightAt(x,z);
      const pillar=new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.09,3.2,8),beaconMat);pillar.position.set(x,elevation+1.6,z);this.world.add(pillar);
      const top=new THREE.Mesh(new THREE.OctahedronGeometry(.48,0),new THREE.MeshBasicMaterial({color:0xffc7a1}));top.position.set(x,elevation+3.3,z);this.world.add(top);
    }
    for (const [key,entrance] of Object.entries(this.campus.entrances)) {
      const [x,z]=entrance.point;
      const elevation=heightAt(x,z);
      const gateMat=new THREE.MeshStandardMaterial({color:0x304b49,metalness:.2});
      this.world.add(block(.4,4.2,.4,gateMat,x-2,elevation+2.1,z));
      this.world.add(block(.4,4.2,.4,gateMat,x+2,elevation+2.1,z));
      this.world.add(block(4.4,.4,.4,gateMat,x,elevation+4.1,z));
      const sign=textSign(key==='dwinelle'?'DWINELLE':'WHEELER','#fff4df','#345b54',6);
      sign.position.set(x,elevation+5.3,z);this.world.add(sign);
    }
    for (const place of this.campus.landmarks || []) this.landmarkAnchors.push({name:place.name,point:place.point,height:heightAt(...place.point)+4,place:true});
    if (this.path.length > 1) {
      const end=this.path.at(-1), start=this.path[0];
      for (const [point,label,color] of [[start,'START',0x1d564c],[end,'DESTINATION',0xf47b5e]]) {
        const [x,z]=point;
        const elevation=heightAt(x,z);
        const base=new THREE.Mesh(new THREE.CylinderGeometry(2.4,2.4,.28,32),new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.25}));
        base.position.set(x,elevation+.25,z);this.world.add(base);
        const stem=new THREE.Mesh(new THREE.CylinderGeometry(.18,.18,8,8),new THREE.MeshBasicMaterial({color}));
        stem.position.set(x,elevation+4,z);this.world.add(stem);
        const flag=textSign(label,'#fffaf0',label==='START'?'#1d564c':'#bc5b42',8);
        flag.position.set(x,elevation+9,z);this.world.add(flag);
      }
    }
    if (stage.type==='overview') {
      this.mapTarget=new THREE.Vector3((b.minX+b.maxX)/2,heightAt((b.minX+b.maxX)/2,(b.minZ+b.maxZ)/2),(b.minZ+b.maxZ)/2);
      const aspect=Math.max(1,this.container.clientWidth/Math.max(1,this.container.clientHeight));
      this.mapRadius=Math.max(depth*1.5,width/aspect*1.8);
    } else {
      const xs=this.path.map(p=>p[0]),zs=this.path.map(p=>p[1]);
      const centerX=(Math.min(...xs)+Math.max(...xs))/2, centerZ=(Math.min(...zs)+Math.max(...zs))/2;
      this.mapTarget=new THREE.Vector3(centerX,heightAt(centerX,centerZ),centerZ);
      const aspect=Math.max(1,this.container.clientWidth/Math.max(1,this.container.clientHeight));
      this.mapRadius=Math.max(220,(Math.max(...zs)-Math.min(...zs))*1.5,(Math.max(...xs)-Math.min(...xs))/aspect*1.8);
    }
    this.syncRoofOpacity();
  }
  buildVertical(stage) {
    const [x,z]=stage.point, elevator=stage.connector==='elevator';
    const ground=new THREE.MeshStandardMaterial({color:0x877f75,roughness:.9});
    this.world.add(block(32,.3,34,ground,x,-.15,z+5));
    const walls=new THREE.MeshStandardMaterial({color:0xc2b6a7,roughness:.85});
    if (elevator) {
      this.world.add(block(9,15,.3,walls,x,7.5,z-4.5));
      this.world.add(block(.3,15,9,walls,x-4.5,7.5,z));
      this.world.add(block(.3,15,9,walls,x+4.5,7.5,z));
      this.world.add(block(9,15,.3,walls,x,7.5,z+9));
      const doorMat=new THREE.MeshStandardMaterial({color:0x789ba2,metalness:.45,roughness:.32});
      this.world.add(block(2.8,4.5,.25,doorMat,x-3.1,2.25,z+4.5));
      this.world.add(block(2.8,4.5,.25,doorMat,x+3.1,2.25,z+4.5));
      this.world.add(block(9,10.5,.25,walls,x,9.75,z+4.5));
      this.elevatorPlatform=block(7,.35,7,new THREE.MeshStandardMaterial({color:0x3c514f,metalness:.35}),x,.2,z);
      this.world.add(this.elevatorPlatform);
      const indicator=textSign(`FLOOR ${stage.toFloor}`,'#fff1d2','#345b52',6);
      indicator.position.set(x,3.2,z+8.7);this.world.add(indicator);
      const buttonPanel=block(.12,2,1.3,new THREE.MeshStandardMaterial({color:0xc5b384,metalness:.6,roughness:.3}),x+4.25,1.8,z+1.2);this.world.add(buttonPanel);
      for (let n=0;n<4;n++) {
        const button=new THREE.Mesh(new THREE.SphereGeometry(.13,8,6),new THREE.MeshBasicMaterial({color:n===2?0xffa06d:0xffe8bf}));
        button.position.set(x+4.16,2.35-n*.34,z+1.2);this.world.add(button);
      }
      const light=new THREE.PointLight(0xffecca,3,30);light.position.set(x,5,z);this.world.add(light);
      this.path=[[x,z],[x,z]];
    } else {
      for (let i=0;i<15;i++) {
        const stair=block(7,.55,1.45,new THREE.MeshStandardMaterial({color:i%2?0x9e9485:0xb0a796,roughness:.92}),x,(i+.5)*.63,z+i*1.35);
        this.world.add(stair);
      }
      for (const side of [-4.1,4.1]) {
        this.world.add(block(.18,4.7,21,darkWall,x+side,3.1,z+9));
      }
      this.path=[[x,z-3],[x,z+19]];
      addLine(this.world,[[x,z-3],[x,z]],.55,routeMaterial,.13);
      for (let i=0;i<15;i++) {
        const from=[x,z+i*1.35-.45], to=[x,z+i*1.35+.45];
        const ribbon=segment(from,to,.55,.07,routeMaterial,(i+.5)*.63+.31);
        if (ribbon) this.world.add(ribbon);
      }
      const topSign=textSign(`FLOOR ${stage.toFloor}`,'#fff5e2','#345b52',7);
      topSign.position.set(x,11,z+20);this.world.add(topSign);
    }
    this.mapTarget=new THREE.Vector3(x,4,z+5);this.mapRadius=45;
  }
  setProgress(value) {
    this.progress=Math.max(0,Math.min(1,value));
    const [x,z]=atDistance(this.path,this.progress);
    const elevation=this.stage?.type==='outdoor'||this.stage?.type==='overview' ? this.terrainHeight(x,z) : 0;
    this.mapMarker.position.set(x,elevation+0.1,z);
    if (this.elevatorPlatform && this.stage?.connector==='elevator') this.elevatorPlatform.position.y=.2+this.progress*9.4;
    this.updateCamera();
  }
  getPosition() { return atDistance(this.path, this.progress); }
  setOutdoorEyeLevel(enabled) { this.outdoorEyeLevel = Boolean(enabled); this.mapMarker.visible=!enabled; this.syncRoofOpacity(); this.updateCamera(); }
  syncRoofOpacity() {
    const cutaway=this.stage?.type==='outdoor' && this.mode==='walk' && !this.outdoorEyeLevel;
    for (const material of this.featuredRoofs || []) { material.opacity=cutaway ? 0 : 1; material.depthWrite=!cutaway; }
  }
  shouldShowLabels() { return this.mode === 'map' || (this.mode === 'walk' && this.stage?.type === 'outdoor'); }
  getHeading() {
    const before=atDistance(this.path,Math.max(0,this.progress-.01));
    const after=atDistance(this.path,Math.min(1,this.progress+.01));
    const dx=after[0]-before[0], dz=after[1]-before[1];
    return Math.hypot(dx,dz)<.01?null:(Math.atan2(dx,-dz)*180/Math.PI+360)%360;
  }
  getMapLabels() {
    if (!this.shouldShowLabels() || !this.landmarkAnchors?.length) return [];
    const w=this.container.clientWidth,h=this.container.clientHeight;
    return this.landmarkAnchors.filter(anchor => !this.outdoorEyeLevel || anchor.featured).map(anchor => {
      const projected=new THREE.Vector3(anchor.point[0],anchor.height,anchor.point[1]).project(this.camera);
      return {name:anchor.name,x:(projected.x+1)*w/2,y:(1-projected.y)*h/2,visible:projected.z>-1&&projected.z<1&&projected.x>-.98&&projected.x<.98&&projected.y>-.82&&projected.y<.83,featured:anchor.featured,place:anchor.place};
    }).filter(anchor=>anchor.visible);
  }
  updateCamera() {
    if (!this.stage) return;
    if (this.mode==='map') {
      const t=this.mapTarget, r=this.mapRadius;
      const aspect=Math.max(.5,this.container.clientWidth/Math.max(1,this.container.clientHeight));
      this.mapCamera.left=-r*aspect/2;this.mapCamera.right=r*aspect/2;this.mapCamera.top=r/2;this.mapCamera.bottom=-r/2;
      this.mapCamera.updateProjectionMatrix();
      const shift=this.stage.type==='overview' && this.container.clientWidth>700 ? r*.2 : 0;
      const focus=new THREE.Vector3(t.x-shift*Math.cos(this.mapYaw),t.y,t.z+shift*Math.sin(this.mapYaw));
      this.camera.position.set(focus.x+r*2*Math.sin(this.mapYaw)*Math.sin(this.mapPitch),focus.y+r*2*Math.cos(this.mapPitch),focus.z+r*2*Math.cos(this.mapYaw)*Math.sin(this.mapPitch));
      this.camera.lookAt(focus); return;
    }
    const [x,z]=atDistance(this.path,this.progress);
    const before=atDistance(this.path,Math.max(0,this.progress-.015)),after=atDistance(this.path,Math.min(1,this.progress+.015));
    let dx=after[0]-before[0],dz=after[1]-before[1];
    if (Math.hypot(dx,dz)<.01) {dx=0;dz=1;}
    const yaw=Math.atan2(dx,dz)+this.yawOffset;
    if (this.stage.type==='outdoor' && !this.outdoorEyeLevel) {
      const offsetX=-55, offsetZ=55, turn=this.yawOffset;
      const next=atDistance(this.path,Math.min(1,this.progress+.09));
      const cameraX=x+offsetX*Math.cos(turn)-offsetZ*Math.sin(turn), cameraZ=z+offsetX*Math.sin(turn)+offsetZ*Math.cos(turn);
      this.camera.position.set(cameraX,Math.max(this.terrainHeight(cameraX,cameraZ)+42,this.terrainHeight(x,z)+75)+this.pitch*18,cameraZ);
      this.camera.lookAt(next[0],this.terrainHeight(...next)+3,next[1]);
      return;
    }
    const climb=this.stage.type==='vertical' ? this.stage.connector==='stairs' ? Math.max(0,(this.progress-3/22)/(1-3/22))*9.4 : this.progress*9.4 : 0;
    const y=1.72+climb+(this.stage.type==='outdoor'?this.terrainHeight(x,z):0);
    this.camera.position.set(x,y,z);
    this.camera.lookAt(x+Math.sin(yaw)*12,y+Math.tan(this.pitch)*12,z+Math.cos(yaw)*12);
  }
  setView(mode) {
    this.mode=mode;
    this.camera=mode==='map'?this.mapCamera:this.walkCamera;
    this.syncRoofOpacity();
    this.mapMarker.visible=mode==='map'||(mode==='walk'&&this.stage?.type==='outdoor'&&!this.outdoorEyeLevel); if (this.ceiling) this.ceiling.visible=mode==='walk';
    if (this.stage?.type==='outdoor' || this.stage?.type==='overview') this.scene.fog=mode==='map'?null:new THREE.Fog(0xa3c6cf,180,900);
    this.updateCamera();
  }
  resetView() {this.yawOffset=0;this.pitch=-.04;this.mapYaw=.72;this.mapPitch=.68;if(this.defaultMapTarget)this.mapTarget.copy(this.defaultMapTarget);if(this.defaultMapRadius)this.mapRadius=this.defaultMapRadius;this.updateCamera();}
  frame(time) {
    const dt=this.lastTime?Math.min(.07,(time-this.lastTime)/1000):0;this.lastTime=time;
    if (this.stage && this.mode==='walk') {
      const advance=(this.keys.has('w')||this.keys.has('arrowup')?1:0)-(this.keys.has('s')||this.keys.has('arrowdown')?1:0);
      if (advance) this.onManualProgress(advance*dt*(this.stage.type==='outdoor'?8:4.8)/Math.max(8,lengthOf(this.path)));
      const turn=(this.keys.has('d')||this.keys.has('arrowright')?1:0)-(this.keys.has('a')||this.keys.has('arrowleft')?1:0);
      if (turn) {this.yawOffset+=turn*dt*1.8;this.updateCamera();}
    }
    this.onFrame(dt);
    this.renderer.render(this.scene,this.camera);
    requestAnimationFrame(t=>this.frame(t));
  }
}
