import { LAMP_HEAD } from './life.js';
import { toWorld, GATES } from './crowd.js';
// Sky state and screen-space weather rendering. The state is either derived from
// the live Open-Meteo hour for Berkeley or set by hand from the weather panel.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;

export const PRESETS = {
  clear: { rain: 0, fog: 0, cloud: 0.1, wind: 8 },
  fog: { rain: 0, fog: 0.85, cloud: 0.7, wind: 4 },
  rain: { rain: 0.55, fog: 0.15, cloud: 0.85, wind: 16 },
  storm: { rain: 1, fog: 0.1, cloud: 1, wind: 48, storm: true }
};

// WMO weather interpretation codes as documented by Open-Meteo.
const CODES = {
  0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers', 81: 'Rain showers',
  82: 'Violent rain showers', 85: 'Snow showers', 86: 'Snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail'
};
export const describeCode = code => CODES[code] ?? 'Unknown';

export function liveSky(weather) {
  if (!weather) return { ...PRESETS.clear, windDir: 270, label: 'Weather unavailable' };
  const code = Number(weather.weatherCode);
  const drizzle = code >= 51 && code <= 57, rainy = (code >= 61 && code <= 67) || (code >= 80 && code <= 82);
  const snowy = (code >= 71 && code <= 77) || code === 85 || code === 86, storm = code >= 95;
  let rain = clamp((Number(weather.precipitation) || 0) / 4, 0, 1);
  if (drizzle) rain = Math.max(rain, 0.12);
  if (rainy || storm) rain = Math.max(rain, code === 65 || code === 82 || storm ? 0.7 : code === 63 || code === 81 ? 0.4 : 0.22);
  const visibility = Number(weather.visibility);
  let fog = Number.isFinite(visibility) ? clamp((5000 - visibility) / 4000, 0, 1) : 0;
  if (code === 45 || code === 48) fog = Math.max(fog, 0.75);
  const cloud = clamp((Number(weather.cloudCover) || 0) / 100, 0, 1);
  return {
    rain: snowy ? 0 : rain, snow: snowy ? clamp(rain + 0.3, 0.3, 1) : 0, fog, cloud, storm,
    wind: Number(weather.wind) || 0, windDir: Number.isFinite(Number(weather.windDirection)) ? Number(weather.windDirection) : 270,
    label: describeCode(code)
  };
}

// Approximate solar elevation in degrees (NOAA low-precision formulas; ±1° is plenty here).
export function solarElevation(ms, lat = 37.872, lon = -122.26) {
  const rad = Math.PI / 180, d = ms / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = (gmst * 15 + lon) * rad - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
}
export function daylight(elevation) {
  const t = clamp((elevation + 6) / 12, 0, 1);
  return t * t * (3 - 2 * t);
}

// Precipitation/wind in the form the foot-traffic model expects.
export function demandWeather(sky, temperature) {
  return {
    precipitation: sky.rain * 4, precipitationProbability: sky.rain > 0.05 ? 100 : 0,
    snowfall: sky.snow ? sky.snow : 0, temperature, wind: sky.wind
  };
}

function sprite(size, stops) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  return c;
}
let glow, mist;
const hash = n => { n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };

// Lamp posts. Mapped OpenStreetMap lamps are used where they exist. Paths far
// from any mapped lamp get evenly spaced posts. Filler posts stay off gates,
// walls and doorways.
export async function loadStreetLamps(fetcher = fetch) {
  try {
    const response = await fetcher('data/street-lamps.json');
    return response.ok ? (await response.json()).lamps || [] : [];
  } catch { return []; }
}

export const gatePoints = life => [
  ...GATES.map(g => toWorld(g.lat, g.lon)),
  ...life.places.filter(p => /\bGate\b/.test(p.Name || '')).map(p => [p.X, p.Y])
];

export function lampPosts(life, { mapped = [], world = null, block = null, avoid = [] } = {}) {
  const W2 = world ? world.w * 2 : 0;
  const blocked = (x, y) => {
    if (!world || !block) return false;
    const a = Math.floor((x - world.west) * 2), b = Math.floor((y - world.south) * 2);
    if (a < 0 || b < 0 || a >= W2 || b >= world.h * 2) return true;
    const p = b * W2 + a; return !!(block[p >> 3] & (1 << (p & 7)));
  };
  const clear = (x, y, r) => {
    for (let dy = -r; dy <= r; dy += 0.5) for (let dx = -r; dx <= r; dx += 0.5) if (dx * dx + dy * dy <= r * r && blocked(x + dx, y + dy)) return false;
    return true;
  };
  const lamps = [], real = [];
  for (const [lat, lon] of mapped) {
    const [x, y] = toWorld(lat, lon);
    if (world && (x < world.west || y < world.south || x > world.west + world.w || y > world.south + world.h)) continue;
    // Survey and model can disagree by a metre or two; nudge posts out of walls.
    let spot = null;
    for (let r = 0; r <= 3 && !spot; r += 0.5) for (let k = 0; k < (r ? 16 : 1) && !spot; k++) {
      const px = x + r * Math.cos(k * Math.PI / 8), py = y + r * Math.sin(k * Math.PI / 8);
      if (!blocked(px, py)) spot = [px, py];
    }
    if (spot) { lamps.push(spot); real.push(spot); }
  }
  const near = (list, x, y, d) => list.some(([px, py]) => Math.hypot(px - x, py - y) < d);
  for (const route of life.routes) {
    if (route.Kind !== 0) continue;
    let carry = 13;
    for (let i = 1; i < route.Path.length; i++) {
      const [ax, ay] = route.Path[i - 1], [bx, by] = route.Path[i], len = Math.hypot(bx - ax, by - ay);
      for (; carry < len; carry += 26) {
        const x = ax + (bx - ax) * carry / len + (by - ay) / len * 2.2, y = ay + (by - ay) * carry / len - (bx - ax) / len * 2.2;
        if (near(real, x, y, 60) || near(avoid, x, y, 16) || near(lamps, x, y, 18) || !clear(x, y, 1.5)) continue;
        lamps.push([x, y]);
      }
      carry -= len;
    }
  }
  return lamps;
}

// view: {w,h,time,scale,ox,oy,r,s,S,px,py,x,y,lamps,project,visible,elevation,light}
export function drawSky(g, sky, view) {
  const { w, h, time, scale, r, s } = view;
  glow ??= sprite(128, [[0, 'rgba(255,214,140,0.9)'], [0.18, 'rgba(255,190,110,0.45)'], [1, 'rgba(255,170,90,0)']]);
  mist ??= sprite(256, [[0, 'rgba(226,232,236,0.55)'], [0.6, 'rgba(220,228,234,0.2)'], [1, 'rgba(220,228,234,0)']]);
  const light = view.light, night = 1 - light, twilight = clamp(1 - Math.abs(light - 0.5) * 2.2, 0, 1);
  // Screen direction the wind blows toward (wind_direction is where it comes from).
  const th = sky.windDir * Math.PI / 180, tx = -Math.sin(th), ty = -Math.cos(th);
  const su = tx * r + ty * s, sv = (tx * s - ty * r) * 0.49, wind = clamp(sky.wind / 40, 0, 1.4);

  // One multiply pass: overcast grey, rain darkening, warm twilight, blue night.
  let cr = 255, cg = 255, cb = 255;
  const tint = (rgb, t) => { cr = mix(cr, rgb[0], t); cg = mix(cg, rgb[1], t); cb = mix(cb, rgb[2], t); };
  tint([206, 210, 218], sky.cloud * 0.7);
  tint([168, 178, 192], sky.rain * 0.55);
  tint([255, 176, 132], twilight * 0.5);
  tint([46, 60, 104], night * 0.86);
  if (cr < 254 || cg < 254 || cb < 254) {
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = `rgb(${cr | 0},${cg | 0},${cb | 0})`; g.fillRect(0, 0, w, h);
  }
  // Wind streaks make speed and direction visible even when the sky is clear.
  if (sky.wind > 3) {
    const count = Math.min(72, Math.round(12 + sky.wind * 1.1));
    const travel = time * (24 + sky.wind * 5.5), length = 12 + sky.wind * 0.95;
    g.save();
    g.strokeStyle = night > 0.5 ? 'rgba(207,231,255,0.94)' : 'rgba(255,249,222,0.98)';
    g.lineWidth = Math.max(1.8, scale * 2.3); g.lineCap = 'round';
    g.globalAlpha = clamp(sky.wind / 24, 0.5, 1);
    g.beginPath();
    for (let i = 0; i < count; i++) {
      const seedX = hash(i * 17 + 3) * w, seedY = hash(i * 29 + 7) * h;
      const px = ((seedX + su * travel) % w + w) % w;
      const py = ((seedY + sv * travel) % h + h) % h;
      g.moveTo(px, py); g.lineTo(px - su * length, py - sv * length);
    }
    g.stroke();

    // A few curling gusts make the moving air legible at a glance.
    const swirls = Math.min(10, Math.max(4, Math.round(3 + sky.wind / 4.5)));
    g.strokeStyle = night > 0.5 ? 'rgba(126,198,255,1)' : 'rgba(255,209,91,1)';
    g.lineWidth = Math.max(2.8, scale * 3.2);
    g.globalAlpha = clamp(sky.wind / 22, 0.72, 1);
    for (let i = 0; i < swirls; i++) {
      const seedX = hash(i * 41 + 11) * w, seedY = hash(i * 53 + 13) * h;
      const px = ((seedX + su * travel * 0.58) % w + w) % w;
      const py = ((seedY + sv * travel * 0.58) % h + h) % h;
      const size = (17 + Math.min(30, sky.wind * 0.75)) * (0.88 + 0.12 * Math.sin(time * 2.1 + i));
      g.save(); g.translate(px, py); g.rotate(Math.atan2(sv, su)); g.beginPath();
      for (let step = 0; step <= 24; step++) {
        const t = step / 24, angle = t * Math.PI * 2.15;
        const radius = size * (0.12 + t * 0.88), x = radius * Math.cos(angle), y = radius * Math.sin(angle) * 0.62;
        if (step === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      g.beginPath(); g.moveTo(-size * 1.65, size * 0.18); g.quadraticCurveTo(-size * 0.9, 0, -size * 0.4, 0); g.stroke();
      g.restore();
    }
    g.restore();
  }
  // Lamp glows after dusk.
  if (night > 0.25 && view.lamps) {
    g.globalCompositeOperation = 'lighter';
    const a = clamp((night - 0.25) / 0.5, 0, 1), size = 120 * scale * (1 + sky.fog * 0.6);
    for (const [lx, ly] of view.lamps) {
      if (Math.abs(lx - view.x) + Math.abs(ly - view.y) > 150) continue;
      const base = view.project(lx, ly, view.floor(lx, ly)), hx = base.x, hy = base.y - LAMP_HEAD * scale;
      if (hx < -size || hy < -size || hx > w + size || base.y > h + size || !view.visible(base, 1.4)) continue;
      const flicker = 0.75 + 0.06 * Math.sin(time * 3 + lx);
      g.globalAlpha = a * flicker * 0.55;
      g.drawImage(glow, hx - size * 0.9, base.y - size * 0.22, size * 1.8, size * 0.44);
      g.globalAlpha = a * flicker;
      g.drawImage(glow, hx - size / 2, hy - size / 2, size, size);
      // Redraw the glass above the night tint so the lantern itself reads as lit.
      g.globalAlpha = a; g.fillStyle = '#ffe2a0'; g.fillRect(hx - 4.5 * scale, hy - 6 * scale, 9 * scale, 12 * scale);
      g.fillStyle = '#fffbe8'; g.fillRect(hx - 1.5 * scale, hy - 3 * scale, 3 * scale, 6 * scale);
    }
    g.globalAlpha = 1;
  }
  g.globalCompositeOperation = 'source-over';
  // Fog: an even veil plus soft banks anchored to the ground that drift with the wind.
  if (sky.fog > 0.02) {
    const veil = night > 0.5 ? '120,132,150' : '214,222,228';
    g.fillStyle = `rgba(${veil},${0.42 * sky.fog})`; g.fillRect(0, 0, w, h);
    const cell = 340, size = 620 * (0.7 + scale * 0.5), drift = time * (6 + sky.wind * 0.6);
    const baseX = view.ox + drift * su * 4, baseY = view.oy + drift * sv * 4;
    const i0 = Math.floor(-baseX / cell) - 1, j0 = Math.floor(-baseY / cell) - 1;
    g.globalAlpha = clamp(sky.fog * 0.95, 0, 0.9) * (night > 0.5 ? 0.45 : 1);
    for (let j = j0; j < j0 + Math.ceil(h / cell) + 3; j++) for (let i = i0; i < i0 + Math.ceil(w / cell) + 3; i++) {
      const k = hash(i * 7919 + j * 104729);
      const x = baseX + i * cell + k * cell * 0.8 + Math.sin(time * 0.13 + k * 9) * 30, y = baseY + j * cell + hash(k * 1e6 | 0) * cell * 0.6;
      g.drawImage(mist, x - size / 2, y - size * 0.3, size, size * 0.6);
    }
    g.globalAlpha = 1;
  }
  // Rain: streaks slanted by the projected wind, plus splashes and a wet sheen.
  if (sky.rain > 0.01) {
    g.fillStyle = `rgba(110,140,180,${0.1 * sky.rain})`; g.fillRect(0, 0, w, h);
    const drops = Math.round(sky.rain * w * h / 1400), slant = clamp(su * wind * 0.9, -0.9, 0.9), len = 16 + 18 * sky.rain;
    g.strokeStyle = night > 0.5 ? 'rgba(170,190,220,0.45)' : 'rgba(205,220,238,0.55)'; g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < drops; i++) {
      const a = hash(i * 2 + 1), b = hash(i * 2 + 2), speed = 900 + 500 * b;
      const y = ((a * (h + 200) + time * speed) % (h + 200)) - 100, x = ((b * (w + 300) + y * slant) % (w + 300) + w + 300) % (w + 300) - 150;
      g.moveTo(x, y); g.lineTo(x - slant * len, y - len);
    }
    g.stroke();
    g.fillStyle = 'rgba(220,232,245,0.5)';
    const splashes = Math.round(sky.rain * w * h / 9000);
    for (let i = 0; i < splashes; i++) {
      const life = (time * 2.6 + hash(i + 77)) % 1, k = Math.floor(time * 2.6 + hash(i + 77));
      const x = hash(i * 31 + k * 7) * w, y = hash(i * 17 + k * 13) * h, rr = (1 + life * 5) * Math.max(0.6, scale);
      g.globalAlpha = 1 - life; g.beginPath(); g.ellipse(x, y, rr, rr * 0.35, 0, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
  }
  if (sky.snow > 0.01) {
    g.fillStyle = 'rgba(245,248,255,0.85)'; g.font = `bold ${Math.max(6, 10 * scale)}px monospace`;
    const flakes = Math.round(sky.snow * w * h / 2500);
    for (let i = 0; i < flakes; i++) {
      const a = hash(i * 3 + 5), b = hash(i * 3 + 6), y = ((a * (h + 40) + time * (40 + 30 * b)) % (h + 40)) - 20;
      const x = ((b * w + Math.sin(time * 0.8 + i) * 14 + y * su * wind) % w + w) % w;
      g.fillText(b > 0.5 ? '*' : '.', x, y);
    }
  }
  // Lightning: a random strike every ~5-15 s with a double flicker.
  if (sky.storm) {
    const n = Math.floor(time / 10), at = n * 10 + hash(n) * 7, since = time - at;
    if (since > 0 && since < 0.6) {
      const flash = since < 0.08 ? 1 : since < 0.16 ? 0.25 : since < 0.24 ? 0.8 : Math.max(0, 0.6 - since) * 1.4;
      g.globalCompositeOperation = 'lighter'; g.fillStyle = `rgba(200,210,255,${0.55 * flash})`; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'source-over';
    }
  }
}
