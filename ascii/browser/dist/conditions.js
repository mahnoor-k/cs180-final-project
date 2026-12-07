// Simulated clock, weather and calendar state behind the "Weather & crowds" panel.
import { campusTimeFeatures, estimateTraffic, loadCampusWeather, weatherAt, weatherDemand } from './traffic.js';
import { campusEventState } from './campus-events.js';
import { liveSky, PRESETS, solarElevation, daylight, demandWeather } from './sky.js';
import { berkeleyDay, academicDay } from './campus-calendar.js';

const TZ = 'America/Los_Angeles';
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = deg => COMPASS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
const wallFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
const labelFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
const clockFormat = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const satelliteFresh = satellite => {
    const time = Date.parse(satellite?.scan_start || satellite?.captured_at || '');
    return Number.isFinite(time) && Date.now() >= time && Date.now() - time <= 30 * 60_000;
  };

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
  const state = { mode: 'live', rain: 0, fog: 0, wind: 8, dir: 270, clock: 'live', day: berkeleyDay(), minute: 720, setAt: 0, classWeek: false };
  const settings = { scale: 1, classWeather: 1, weather: 1, ambientScale: 1, changed: true };
  let lastStats = null;
  let forecast = null, live = null, satellite = null, useSatellite = false, sky = liveSky(null), features = null, calendar = null, traffic = null, light = 1, stamp = 0;
  const now = () => state.clock === 'live' ? Date.now() : zonedTime(state.day, state.minute) + (performance.now() - state.setAt);

  function resolve() {
    const ms = now(), date = new Date(ms), time = campusTimeFeatures(date);
    calendar = academicDay(berkeleyDay(date));
    if (state.classWeek && calendar.phase !== 'classes') calendar = { ...calendar, phase: 'classes', classScale: 1, ambient: 1, label: calendar.label + ' (treated as a class day)' };
    live = weatherAt(forecast, ms);
    if (state.mode === 'live') {
      sky = liveSky(live);
      const prediction = satellite?.prediction;
      if (useSatellite && state.clock === 'live' && prediction?.scene_eligible && satelliteFresh(satellite) && Number.isFinite(prediction.cloud_cover)) {
        sky = { ...sky, cloud: clamp(sky.cloud * 0.75 + prediction.cloud_cover * 0.25, 0, 1) };
      }
    }
    else if (state.mode === 'custom') sky = { rain: state.rain, fog: state.fog, cloud: Math.max(0.15, state.rain * 0.95, state.fog * 0.8), wind: state.wind, windDir: state.dir, storm: state.rain >= 0.85 && state.wind >= 30, label: 'Custom' };
    else sky = { ...PRESETS[state.mode], windDir: state.dir, label: state.mode[0].toUpperCase() + state.mode.slice(1) };
    light = daylight(solarElevation(ms));
    const demand = state.mode === 'live' ? live : demandWeather(sky, live?.temperature);
    traffic = estimateTraffic({ ...time, weather: demand, ambient: calendar.ambient });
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
    $('conditions-default').setAttribute('aria-pressed', String(state.mode === 'live' && state.clock === 'live' && !state.classWeek));
    const when = live?.time ? (live.time * 1000 > Date.now() + 3600e3 ? 'forecast' : live.time * 1000 < Date.now() - 3600e3 ? 'recorded' : 'now') : '';
    const reading = live ? `${liveSky(live).label}, ${Math.round(live.temperature)}°C, wind ${Math.round(live.wind)} km/h from ${compass(live.windDirection ?? 0)}, visibility ${Math.round((live.visibility ?? 0) / 1000)} km` : 'Live weather unavailable';
    $('weather-reading').textContent = state.mode === 'live' ? `Berkeley ${when ? '(' + when + ')' : ''}: ${reading}` : `${sky.label} override · actual Berkeley: ${reading}`;
    const prediction = satellite?.prediction;
    const currentSatellite = Boolean(prediction?.scene_eligible && satelliteFresh(satellite));
    const cvReading = $('satellite-reading');
    const cvMeta = $('satellite-meta');
    const cvState = $('satellite-state');
    const motionReading = $('satellite-motion');
    const cvToggle = $('satellite-toggle');
    if (cvToggle) {
      cvToggle.checked = useSatellite;
      cvToggle.disabled = !(currentSatellite && state.mode === 'live' && state.clock === 'live');
    }
    const preview = $('satellite-preview');
    if (preview && satellite?.available) {
      preview.hidden = false;
      preview.src = `./data/weather-cv/latest.png?v=${encodeURIComponent(satellite.scan_start || satellite.captured_at || '')}`;
    } else if (preview) preview.hidden = true;
    if (cvReading && satellite?.available && prediction?.status === 'ready') {
      const label = (prediction.label || 'unknown').replaceAll('_', ' ');
      cvReading.textContent = `${label[0]?.toUpperCase()}${label.slice(1)} · ${Math.round(prediction.confidence * 100)}% confidence · ${Math.round(prediction.cloud_cover * 100)}% cloud estimate`;
      const scan = satellite.scan_start ? new Date(satellite.scan_start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'unknown time';
      const scanTime = Date.parse(satellite.scan_start || satellite.captured_at || '');
      const age = Number.isFinite(scanTime) ? Math.max(0, (Date.now() - scanTime) / 60_000) : prediction.age_minutes;
      cvMeta.textContent = `GOES-18 C13 · scanned ${scan} UTC · ${Math.round(age)} min old`;
      cvState.textContent = currentSatellite ? 'fresh estimate' : 'low confidence or stale';
    } else if (cvReading) {
      const status = prediction?.status || 'unavailable';
      cvReading.textContent = status === 'model_missing' ? 'Satellite crop available; CNN model is not installed.' : status === 'inference_error' ? 'The satellite model could not run.' : 'No recent satellite estimate is available.';
      cvMeta.textContent = satellite?.captured_at ? `Last crop ${new Date(satellite.captured_at).toLocaleString()}` : 'The local launcher starts the satellite refresh with the game.';
      cvState.textContent = status === 'model_missing' ? 'model missing' : 'waiting';
    }
    if (motionReading) {
      const motion = satellite?.motion;
      if (satellite?.available && satelliteFresh(satellite) && motion?.status === 'ready') {
        const arrows = { north: '↑', northeast: '↗', east: '→', southeast: '↘', south: '↓', southwest: '↙', west: '←', northwest: '↖' };
        const signal = motion.quality === 'low' ? ' · low-confidence estimate' : '';
        motionReading.textContent = `Cloud tops moving ${arrows[motion.direction] || '·'} ${motion.direction} · ${motion.speed_kmh} km/h over ${motion.interval_minutes} min${signal}`;
      } else if (!satelliteFresh(satellite)) {
        motionReading.textContent = 'Cloud motion unavailable · waiting for fresh scans';
      } else if (motion?.status === 'uncertain') {
        motionReading.textContent = 'Cloud motion unclear in these scans';
      } else {
        motionReading.textContent = 'Cloud motion needs two usable satellite scans';
      }
    }
    const minute = features.minute + (ms - features.at) / 60000;
    $('calendar-reading').textContent = `${labelFormat.format(ms)} · ${clockFormat.format(ms)} · ${calendar.label} · ${light > 0.7 ? 'daylight' : light > 0.15 ? 'twilight' : 'night'}`;
    const time = $('c-time');
    if (document.activeElement !== time) {
      const rounded = Math.floor(minute / 10) * 10;
      time.value = `${String(Math.floor(rounded / 60)).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
    }
    $('c-day').value = berkeleyDay(new Date(ms));
    $('c-scale').nextElementSibling.textContent = Math.round(settings.scale * 100) + '%';
    $('c-classweek').checked = state.classWeek;
    $('crowd-rhythm-reading').textContent = campusEventState(features.weekday, minute, calendar.phase).note;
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
    let days = [...new Set((forecast?.times || []).map(time => berkeleyDay(new Date(time * 1000))))].sort();
    if (!days.length) days = Array.from({ length: 15 }, (_, i) => berkeleyDay(new Date(base + (i - 7) * 86400e3)));
    for (const day of days) {
      const ms = zonedTime(day, 720);
      select.add(new Option(labelFormat.format(ms) + (day === today ? ' (today)' : ''), day));
    }
    const wanted = state.clock === 'live' ? today : state.day;
    select.value = days.includes(wanted) ? wanted : today;
  }

  function setClock(day, minute) {
    state.clock = 'pick'; state.day = day; state.minute = clamp(minute, 0, 1439); state.setAt = performance.now(); settings.changed = true; resolve();
  }
  function bind() {
    populateDays();
    const toggle = $('conditions-toggle'), panel = $('conditions');
    toggle.onclick = () => { panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden)); onPanel(!panel.hidden); };
    $('conditions-close').onclick = () => { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); onPanel(false); };
    $('conditions-default').onclick = () => {
      state.mode = 'live'; state.clock = 'live'; state.day = berkeleyDay();
      state.minute = campusTimeFeatures(new Date()).hour * 60; state.setAt = 0; state.classWeek = false;
      $('c-day').value = state.day;
      const rounded = Math.floor(state.minute / 10) * 10;
      $('c-time').value = `${String(Math.floor(rounded / 60)).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
      settings.changed = true; resolve(); show();
    };
    $('satellite-toggle').onchange = event => { useSatellite = event.target.checked; settings.changed = true; resolve(); show(); };
    document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { state.mode = b.dataset.mode; resolve(); show(); });
    const custom = () => { if (state.mode !== 'custom') Object.assign(state, { rain: sky.rain, fog: sky.fog, wind: sky.wind }); state.mode = 'custom'; };
    $('c-rain').oninput = e => { custom(); state.rain = e.target.value / 100; resolve(); show(); };
    $('c-fog').oninput = e => { custom(); state.fog = e.target.value / 100; resolve(); show(); };
    $('c-wind').oninput = e => { custom(); state.wind = +e.target.value; resolve(); show(); };
    $('c-dir').oninput = e => { if (state.mode === 'live') custom(); state.dir = +e.target.value; resolve(); show(); };
    $('c-day').onchange = e => { const current = features.minute + (now() - features.at) / 60000; setClock(e.target.value, current); show(); };
    $('c-time').oninput = e => {
      if (!e.target.value) return;
      const [hour, minute] = e.target.value.split(':').map(Number);
      setClock($('c-day').value, hour * 60 + minute); show();
    };
    $('c-classweek').onchange = e => { state.classWeek = e.target.checked; settings.changed = true; resolve(); show(); };
    $('c-scale').oninput = e => { settings.scale = e.target.value / 100; show(); };
  }

  async function refresh() {
    try { forecast = await loadCampusWeather(); }
    catch (error) { console.info('Weather forecast unavailable; using clear skies.', error); }
    if (document.getElementById('c-day')) populateDays();
    resolve();
  }

  async function refreshSatellite() {
    try {
      const response = await fetch(`./data/weather-cv/latest.json?v=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      satellite = await response.json();
    } catch (error) {
      satellite = null;
      console.info('Satellite CV estimate unavailable; live weather remains active.', error);
    }
    resolve();
    if (document.getElementById('satellite-reading')) show();
  }

  resolve();
  return {
    bind, refresh, show, settings,
    refreshSatellite,
    get traffic() { return traffic; },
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
