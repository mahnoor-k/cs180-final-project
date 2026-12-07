// Pixel avatars for faculty, drawn from a few traits (hair, glasses, outfit) read off each
// person's public photo. Frames match the crowd sprites: 42 x 71 px, feet on row 63.
// Facings follow drawLife: 0 away from camera, 1 toward it, 2 left, 3 right. Steps are -2..2.
const W = 42, H = 71, U = 3, STEPS = 5;

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
  return '#' + c.map(v => Math.max(0, Math.min(255, Math.round(f < 1 ? v * f : v + (255 - v) * (f - 1)))).toString(16).padStart(2, '0')).join('');
}

// Art pixels are U x U screen pixels; px() fills a rectangle in art-pixel units.
function painter(g) {
  const px = (color, x, y, w = 1, h = 1) => { g.fillStyle = color; g.fillRect(x * U, y * U, w * U, h * U); };
  const fine = (color, x, y, w, h) => { g.fillStyle = color; g.fillRect(x, y, w, h); };
  return { px, fine };
}

function hairFront(px, look) {
  const c = look.hair, d = shade(c, .78), s = look.hairStyle;
  if (s === 'bald') { if (look.fringe) { px(look.fringe, 3, 4, 1, 2); px(look.fringe, 10, 4, 1, 2); } return; }
  if (s === 'receding') { px(c, 3, 2, 1, 3); px(c, 10, 2, 1, 3); px(c, 4, 1); px(c, 9, 1); px(d, 3, 4); px(d, 10, 4); return; }
  if (s === 'long' || s === 'bob' || s === 'shoulder') {
    const end = s === 'long' ? 11 : s === 'shoulder' ? 9 : 7;
    px(c, 3, 0, 8, 2); px(c, 2, 1, 1, end); px(c, 11, 1, 1, end); px(c, 3, 2, 1, end - 2); px(c, 10, 2, 1, end - 2);
    px(d, 4, 2, 3); px(c, 7, 2, 3);
    if (s === 'long') { px(d, 2, 10, 1, 2); px(d, 11, 10, 1, 2); }
    return;
  }
  // Short cuts: a cap of hair with short sideburns; 'swept' adds volume and a side part.
  px(c, 3, 0, 8, 2); px(c, 3, 2, 1, 2); px(c, 10, 2, 1, 2);
  if (s === 'swept') { px(c, 4, 2, 3); px(d, 7, 2, 1); px(c, 2, 1, 1, 2); px(c, 11, 1, 1, 2); px(shade(c, 1.25), 5, 0, 3); }
  else px(d, 4, 2, 6);
  if (look.greySides) { px(look.greySides, 3, 2, 1, 2); px(look.greySides, 10, 2, 1, 2); }
}

function face(px, fine, look) {
  const skin = look.skin;
  px(skin, 3, 1, 8, 7); px(shade(skin, .86), 10, 2, 1, 5);
  px(skin, 2, 4); px(skin, 11, 4); // ears
  hairFront(px, look);
  px('#22262c', 5, 4); px('#22262c', 8, 4);
  fine(shade(skin, .7), 18, 19, 6, 1); // mouth
  fine(shade(skin, 1.12), 15, 19, 1, 1);
  if (look.glasses) {
    g_glasses(fine, look.glasses);
  }
}
function g_glasses(fine, c) {
  for (const x of [13, 22]) { fine(c, x, 11, 7, 1); fine(c, x, 16, 7, 1); fine(c, x, 11, 1, 6); fine(c, x + 6, 11, 1, 6); }
  fine(c, 20, 12, 2, 1); fine(c, 10, 12, 3, 1); fine(c, 29, 12, 3, 1);
}

// Torso and arms from the front; the outfit style decides collar, tie and fastenings.
function torsoFront(px, fine, look, step) {
  const t = look.top, dark = shade(t, .78), under = look.under ?? t, skin = look.skin;
  const sleeveEnd = look.outfit === 'tee' ? 10 : 14;
  px(t, 2, 8, 10, 7); px(dark, 11, 8, 1, 7);
  // Arms swing a little opposite the legs.
  const a = step > 0 ? 1 : 0, b = step < 0 ? 1 : 0;
  px(t, 1, 9 - a, 1, sleeveEnd - 9); px(t, 12, 9 - b, 1, sleeveEnd - 9);
  if (look.outfit === 'tee') { px(skin, 1, 10 - a, 1, 4); px(skin, 12, 10 - b, 1, 4); px(skin, 6, 8, 2); }
  else { px(skin, 1, 14 - a); px(skin, 12, 14 - b); }
  if (look.outfit === 'suit' || look.outfit === 'blazer') {
    px(under, 6, 8, 2, 4); fine(dark, 17, 24, 1, 12); fine(dark, 24, 24, 1, 12);
    if (look.tie) { fine(look.tie, 19, 25, 4, 3); fine(look.tie, 20, 28, 2, 9); fine(shade(look.tie, .75), 21, 28, 1, 9); }
  } else if (look.outfit === 'jacket' || look.outfit === 'fleece') {
    px(under, 6, 8, 2, 2); fine(shade(t, 1.35), 21, 28, 1, 17);
    if (look.stripes) for (let x = 18; x < 24; x += 2) fine(look.stripes, x, 24, 1, 6);
  } else if (look.outfit === 'shirt') {
    px(shade(t, 1.12), 5, 8, 4, 1); fine(shade(t, .7), 21, 27, 1, 18);
    if (look.stripes) for (let x = 7; x < 37; x += 3) fine(look.stripes, x, 27, 1, 18);
  }
  if (look.pendant) { fine(look.pendant, 20, 26, 1, 3); fine(look.pendant, 22, 26, 1, 3); fine(look.pendant, 20, 29, 3, 3); }
}

function legs(px, look, step, side) {
  const p = look.pants ?? '#2f343d', shoe = look.shoes ?? '#1c1d21';
  if (side) {
    // Side view: legs scissor forward and back.
    const f = Math.round(step * .8);
    for (const [o, c] of [[-f, shade(p, .8)], [f, p]]) { px(c, 6 + o, 15, 2, 5); px(shoe, 6 + o, 20, 3); }
    return;
  }
  const liftA = Math.max(0, step) > 1 ? 2 : Math.max(0, step), liftB = Math.max(0, -step) > 1 ? 2 : Math.max(0, -step);
  px(p, 3, 15, 8, 1);
  px(p, 3, 16, 3, 4 - liftA); px(shoe, 3, 20 - liftA, 3);
  px(p, 8, 16, 3, 4 - liftB); px(shade(p, .85), 10, 16, 1, 4 - liftB); px(shoe, 8, 20 - liftB, 3);
}

function drawFront(g, look, step) {
  const { px, fine } = painter(g);
  legs(px, look, step, false); torsoFront(px, fine, look, step); face(px, fine, look);
}

function drawBack(g, look, step) {
  const { px } = painter(g);
  legs(px, look, step, false);
  const t = look.top, a = step > 0 ? 1 : 0, b = step < 0 ? 1 : 0, tee = look.outfit === 'tee';
  px(t, 2, 8, 10, 7); px(shade(t, .8), 2, 8, 1, 7);
  px(t, 1, 9 - b, 1, tee ? 1 : 5); px(t, 12, 9 - a, 1, tee ? 1 : 5);
  if (tee) { px(look.skin, 1, 10 - b, 1, 4); px(look.skin, 12, 10 - a, 1, 4); }
  else { px(look.skin, 1, 14 - b); px(look.skin, 12, 14 - a); }
  const s = look.hairStyle, c = look.hair;
  px(look.skin, 3, 1, 8, 7); px(look.skin, 2, 4); px(look.skin, 11, 4);
  if (s === 'bald') { if (look.fringe) px(look.fringe, 3, 5, 8, 2); }
  else if (s === 'receding') { px(c, 3, 3, 8, 4); px(shade(c, .8), 3, 6, 8, 1); }
  else {
    const end = s === 'long' ? 12 : s === 'shoulder' ? 10 : s === 'bob' ? 8 : 6;
    px(c, 3, 0, 8, end); px(shade(c, .8), 3, end - 1, 8, 1);
    if (end > 7) { px(c, 2, 1, 1, end - 1); px(c, 11, 1, 1, end - 1); }
    if (s === 'swept') { px(c, 2, 1, 1, 2); px(c, 11, 1, 1, 2); }
  }
}

// Drawn facing right; facing left mirrors it.
function drawSide(g, look, step) {
  const { px, fine } = painter(g);
  legs(px, look, step, true);
  const t = look.top, tee = look.outfit === 'tee';
  px(t, 4, 8, 6, 7); px(shade(t, .8), 4, 8, 1, 7);
  if (look.outfit === 'suit' || look.outfit === 'blazer') { px(look.under ?? t, 9, 8, 1, 2); if (look.tie) fine(look.tie, 27, 26, 2, 9); }
  if (look.pendant) fine(look.pendant, 27, 28, 2, 2);
  const s = look.hairStyle, c = look.hair;
  px(look.skin, 4, 1, 7, 7); px(look.skin, 11, 4, 1, 2); // head and nose
  if (s === 'bald') { if (look.fringe) px(look.fringe, 4, 4, 2, 2); }
  else if (s === 'receding') { px(c, 4, 2, 3, 4); px(look.skin, 6, 5); }
  else {
    const end = s === 'long' ? 12 : s === 'shoulder' ? 10 : s === 'bob' ? 8 : 4;
    px(c, 4, 0, 6, 2); px(c, 3, 1, 3, end); px(c, 6, 2, 2, Math.min(2, end));
    if (s === 'swept') { px(c, 9, 0, 2, 2); px(shade(c, 1.25), 6, 0, 3); }
    if (look.greySides) px(look.greySides, 4, 3, 2, 2);
  }
  px('#22262c', 9, 4);
  fine(shade(look.skin, .7), 28, 19, 4, 1);
  if (look.glasses) { const c2 = look.glasses; fine(c2, 25, 11, 6, 1); fine(c2, 25, 16, 6, 1); fine(c2, 25, 11, 1, 6); fine(c2, 30, 11, 1, 6); fine(c2, 15, 12, 10, 1); }
  // Arm swings with the stride.
  const sw = Math.round(step * .6);
  px(shade(t, .88), 6 + sw, 9, 2, tee ? 2 : 5); px(look.skin, 6 + sw, tee ? 11 : 14, 2, tee ? 4 : 1);
}

// A 1 px dark outline keeps the figure readable on busy or night-time ground.
function outline(g, x0, y0) {
  const img = g.getImageData(x0, y0, W, H), a = img.data, out = new Uint8ClampedArray(a);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (a[i + 3]) continue;
    const solid = (xx, yy) => xx >= 0 && yy >= 0 && xx < W && yy < H && a[(yy * W + xx) * 4 + 3] > 0;
    if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) { out[i] = 22; out[i + 1] = 26; out[i + 2] = 30; out[i + 3] = 220; }
  }
  img.data.set(out); g.putImageData(img, x0, y0);
}

export function buildFacultySprites(profiles) {
  const atlas = document.createElement('canvas');
  atlas.width = W * 4 * STEPS; atlas.height = H * profiles.length;
  const g = atlas.getContext('2d', { willReadFrequently: true });
  profiles.forEach((profile, row) => {
    for (let facing = 0; facing < 4; facing++) for (let k = 0; k < STEPS; k++) {
      const step = k - 2, x = (facing * STEPS + k) * W, y = row * H;
      g.save(); g.beginPath(); g.rect(x, y, W, H); g.clip();
      if (facing === 2) { g.translate(x + W, y); g.scale(-1, 1); } else g.translate(x, y);
      // Stepping frames bob the body up one pixel, like the crowd's walk cycle.
      if (step) g.translate(0, -1);
      (facing === 0 ? drawBack : facing === 1 ? drawFront : drawSide)(g, profile.look, step);
      g.restore();
      outline(g, x, y);
    }
  });
  return {
    atlas,
    frame(index, facing, step) { return [(facing * STEPS + step + 2) * W, index * H, W, H]; },
    // Front-facing frame for cards; `bust` crops to head and shoulders for the talk box.
    portrait(index, canvas, { bust = false, locked = false } = {}) {
      const h = bust ? 46 : H, c = canvas.getContext('2d');
      canvas.width = W; canvas.height = h; c.imageSmoothingEnabled = false;
      c.drawImage(atlas, (STEPS + 2) * W, index * H, W, h, 0, 0, W, h);
      if (locked) { c.globalCompositeOperation = 'source-in'; c.fillStyle = '#07100d'; c.fillRect(0, 0, W, h); }
      return canvas;
    }
  };
}
