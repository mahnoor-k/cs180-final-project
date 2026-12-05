// Simulated clock, weather and calendar state behind the "Weather & crowds" panel.
import { campusTimeFeatures, estimateTraffic, loadCampusWeather, weatherAt, weatherDemand } from './traffic.js';
import { campusEventState } from './campus-events.js';
import { createCrowdVisionBridge } from './crowd-vision.js';
import { setupCrowdCamera } from './crowd-camera.js';
import { liveSky, PRESETS, solarElevation, daylight, demandWeather } from './sky.js';
import { berkeleyDay, academicDay } from './campus-calendar.js';

const TZ = 'America/Los_Angeles';
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = deg => COMPASS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
const wallFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
const labelFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
const clockFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });

// Berkeley wall-clock day (YYYY-MM-DD) + minutes after midnight → epoch ms (DST aware).
export function zonedTime(day, minutes) {
  const [y, m, d] = day.split('-').map(Number), target = Date.UTC(y, m - 1, d) + minutes * 60000;
  let t = target;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(wallFormat.formatToParts(t).map(({ type, value }) => [type, Number(value)]));
    t += target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return t;
}
export const minuteLabel = minute => {
  const h = Math.floor(minute / 60) % 24, m = Math.floor(minute % 60);
  return `${(h + 11) % 12 + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

export function createConditions(onPanel = () => {}) {
  const $ = id => document.getElementById(id);
  const state = { mode: 'live', rain: 0, fog: 0, wind: 8, dir: 270, clock: 'live', day: berkeleyDay(), minute: 720, setAt: 0, classWeek: false, eventMode: 'auto' };
  const settings = { scale: 1, classWeather: 1, weather: 1, ambientScale: 1, eventScale: 1, visionScale: 1, changed: true };
  let lastStats = null;
  const vision = createCrowdVisionBridge(() => {
    settings.changed = true;
    if (features) { resolve(); show(lastStats); }
  });
  const crowdCamera = setupCrowdCamera();
  let forecast = null, live = null, sky = liveSky(null), features = null, calendar = null, traffic = null, light = 1, stamp = 0;
  const now = () => state.clock === 'live' ? Date.now() : zonedTime(state.day, state.minute) + (performance.now() - state.setAt);

  function resolve() {
    const ms = now(), date = new Date(ms), time = campusTimeFeatures(date);
    calendar = academicDay(berkeleyDay(date));
    if (state.classWeek && calendar.phase !== 'classes') calendar = { ...calendar, phase: 'classes', classScale: 1, ambient: 1, label: calendar.label + ' (treated as a class day)' };
    live = weatherAt(forecast, ms);
    if (state.mode === 'live') sky = liveSky(live);
    else if (state.mode === 'custom') sky = { rain: state.rain, fog: state.fog, cloud: Math.max(0.15, state.rain * 0.95, state.fog * 0.8), wind: state.wind, windDir: state.dir, storm: state.rain >= 0.85 && state.wind >= 30, label: 'Custom' };
    else sky = { ...PRESETS[state.mode], windDir: state.dir, label: state.mode[0].toUpperCase() + state.mode.slice(1) };
    light = daylight(solarElevation(ms));
    const demand = state.mode === 'live' ? live : demandWeather(sky, live?.temperature);
    traffic = estimateTraffic({ ...time, weather: demand, ambient: calendar.ambient });
    settings.eventScale = campusEventState(state.eventMode).crowdScale;
    settings.visionScale = vision.multiplier;
    settings.zoneScales = vision.zoneScales;
    settings.weather = weatherDemand(demand).multiplier;
    settings.classWeather = sky.rain > 0.5 ? 0.94 : 1;
    settings.ambientScale = calendar.ambient;
    features = { minute: time.hour * 60, weekday: time.weekday, phase: calendar.phase, classScale: calendar.classScale, label: calendar.label, at: ms };
    stamp = performance.now();
  }

  function show(stats) {
    if (stats) lastStats = stats;
    const ms = now(), sliders = state.mode === 'live' ? { rain: sky.rain, fog: sky.fog, wind: sky.wind, dir: sky.windDir } : state.mode === 'custom' ? state : { ...sky, dir: state.dir };
    for (const [id, value, text] of [['c-rain', sliders.rain * 100, `${Math.round(sliders.rain * 100)}%`], ['c-fog', sliders.fog * 100, `${Math.round(sliders.fog * 100)}%`], ['c-wind', sliders.wind, `${Math.round(sliders.wind)} km/h`], ['c-dir', sliders.dir ?? sliders.windDir, compass(sliders.dir ?? sliders.windDir)]]) {
      const input = $(id);
      if (document.activeElement !== input) input.value = value;
      input.nextElementSibling.textContent = text;
    }
    document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode)));
    document.querySelectorAll('[data-clock]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.clock === state.clock)));
    const when = live?.time ? (live.time * 1000 > Date.now() + 3600e3 ? 'forecast' : live.time * 1000 < Date.now() - 3600e3 ? 'recorded' : 'now') : '';
    const reading = live ? `${liveSky(live).label}, ${Math.round(live.temperature)}°C, wind ${Math.round(live.wind)} km/h from ${compass(live.windDirection ?? 0)}, visibility ${Math.round((live.visibility ?? 0) / 1000)} km` : 'Live weather unavailable';
    $('weather-reading').textContent = state.mode === 'live' ? `Berkeley ${when ? '(' + when + ')' : ''}: ${reading}` : `${sky.label} override · actual Berkeley: ${reading}`;
    const minute = features.minute + (ms - features.at) / 60000;
    $('calendar-reading').textContent = `${labelFormat.format(ms)} · ${clockFormat.format(ms)} · ${calendar.label} · ${light > 0.7 ? 'daylight' : light > 0.15 ? 'twilight' : 'night'}`;
    const time = $('c-time');
    if (document.activeElement !== time) time.value = Math.floor(minute / 10) * 10;
    time.nextElementSibling.textContent = minuteLabel(minute);
    $('c-day').value = berkeleyDay(new Date(ms));
    $('c-scale').nextElementSibling.textContent = Math.round(settings.scale * 100) + '%';
    $('c-classweek').checked = state.classWeek;
    const event = campusEventState(state.eventMode);
    $('event-reading').textContent = event.note;
    $('vision-reading').textContent = vision.status;
    $('c-event').value = state.eventMode;
    if (stats) {
      $('flow-in').textContent = stats.inbound.toLocaleString();
      $('flow-out').textContent = stats.outbound.toLocaleString();
      $('flow-between').textContent = stats.between.toLocaleString();
      $('flow-next').textContent = stats.next ? `Next class change ${minuteLabel(stats.next.minute)} · ~${stats.next.people.toLocaleString()} students leave rooms` : calendar.classScale > 0.5 || calendar.phase === 'finals' ? 'No more class changes today' : `No scheduled classes (${calendar.phase === 'unknown' ? 'outside the calendar' : calendar.label})`;
      const net = stats.outbound - stats.inbound;
      $('flow-near').textContent = `Around you: ${stats.nearIn} heading onto campus, ${stats.nearOut} heading off · campus is ${Math.abs(net) < 20 ? 'balanced' : net > 0 ? 'emptying out' : 'filling up'}`;
    }
  }

  function populateDays() {
    const select = $('c-day'), today = berkeleyDay(), base = zonedTime(today, 720), weekday = campusTimeFeatures(new Date(base)).weekday;
    select.replaceChildren();
    for (let k = -weekday; k < 7 - weekday; k++) {
      const ms = base + k * 86400e3, day = berkeleyDay(new Date(ms));
      select.add(new Option(labelFormat.format(ms) + (day === today ? ' (today)' : ''), day));
    }
  }

  function setClock(day, minute) {
    state.clock = 'pick'; state.day = day; state.minute = minute; state.setAt = performance.now(); settings.changed = true; resolve();
  }
  function bind() {
    populateDays();
    const toggle = $('conditions-toggle'), panel = $('conditions');
    toggle.onclick = () => { panel.hidden = !panel.hidden; if (panel.hidden) crowdCamera.stop(); toggle.setAttribute('aria-expanded', String(!panel.hidden)); onPanel(!panel.hidden); };
    document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { state.mode = b.dataset.mode; resolve(); show(); });
    const custom = () => { if (state.mode !== 'custom') Object.assign(state, { rain: sky.rain, fog: sky.fog, wind: sky.wind }); state.mode = 'custom'; };
    $('c-rain').oninput = e => { custom(); state.rain = e.target.value / 100; resolve(); show(); };
    $('c-fog').oninput = e => { custom(); state.fog = e.target.value / 100; resolve(); show(); };
    $('c-wind').oninput = e => { custom(); state.wind = +e.target.value; resolve(); show(); };
    $('c-dir').oninput = e => { if (state.mode === 'live') custom(); state.dir = +e.target.value; resolve(); show(); };
    document.querySelector('[data-clock=live]').onclick = () => { state.clock = 'live'; settings.changed = true; resolve(); show(); };
    document.querySelector('[data-clock=pick]').onclick = () => { const f = features; setClock(berkeleyDay(new Date(now())), Math.floor((f.minute + (now() - f.at) / 60000) / 10) * 10); show(); };
    $('c-day').onchange = e => { const f = features; setClock(e.target.value, Math.floor(f.minute + (now() - f.at) / 60000)); show(); };
    $('c-time').oninput = e => { setClock(berkeleyDay(new Date(now())), +e.target.value); show(); };
    $('c-classweek').onchange = e => { state.classWeek = e.target.checked; settings.changed = true; resolve(); show(); };
    $('c-scale').oninput = e => { settings.scale = e.target.value / 100; show(); };
    $('c-event').onchange = e => { state.eventMode = e.target.value; settings.changed = true; resolve(); show(lastStats); };
  }

  async function refresh() {
    try { forecast = await loadCampusWeather(); }
    catch (error) { console.info('Weather forecast unavailable; using clear skies.', error); }
    resolve();
  }

  resolve();
  return {
    bind, refresh, show, settings,
    get traffic() { return traffic; },
    get vision() { return vision; },
    get crowdCamera() { return crowdCamera; },
    get sky() { return sky; },
    get calendar() { return calendar; },
    // Called every frame; re-resolves weather/calendar at most once a second.
    frame(r, s) {
      if (performance.now() - stamp > 1000) resolve();
      const ms = now(), th = sky.windDir * Math.PI / 180, tx = -Math.sin(th), ty = -Math.cos(th);
      const su = tx * r + ty * s, sv = (tx * s - ty * r), len = Math.hypot(su, sv) || 1;
      return {
        ms, sky, light, settings,
        features: { ...features, minute: (features.minute + (ms - features.at) / 60000) % 1440 },
        wind: { speed: Math.round(sky.wind), su: Math.round(su / len * 10) / 10, sv: Math.round(sv / len * 10) / 10 }
      };
    },
    summary(stats) {
      const t = traffic, w = state.mode === 'live' ? (live ? `${liveSky(live).label} ${Math.round(live.temperature)}°C` : 'weather unavailable') : sky.label;
      const flow = stats ? ` · ${stats.inbound} arriving / ${stats.outbound} leaving per min` : '';
      return `Foot traffic · ${t.label} · ${w} · ${calendar.label}${flow}${state.clock === 'live' ? '' : ' · simulated ' + labelFormat.format(now()) + ' ' + clockFormat.format(now())}`;
    }
  };
}
