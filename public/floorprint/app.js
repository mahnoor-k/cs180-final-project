import { buildings, roomOptions } from './data/indoor.js';
import { planJourney } from './data/outdoor.js';
import { WalkScene } from './walkthrough.js';

const ids = ['fromRoom','toRoom','findRoute','swapRooms','routeDistance','routeSummary','scene','sceneError','mapLabels','locationHud','locationName','locationDetail','headingValue','viewName','viewToggle','cameraToggle','resetCamera','campusOverview','exploreDwinelle','exploreWheeler','sceneInstruction','walkHudText','walkDistance','stageKicker','stageTitle','stageDescription','playRoute','playIcon','playText','stageProgress','stageCounter','routeSteps','miniMapTitle','miniMap','stepsSubtitle'];
const ui = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
let campus, route, viewer, activeStage = -1, progress = 0, playing = false, labelClock = 0;

function populateRooms() {
  for (const select of [ui.fromRoom, ui.toRoom]) {
    for (const [id, building] of Object.entries(buildings)) {
      const group = document.createElement('optgroup'); group.label = building.name;
      for (const room of roomOptions.filter(room => room.building === id)) {
        const option = document.createElement('option'); option.value = room.id;
        option.textContent = `${building.short} ${room.number} · Floor ${room.floor}`;
        group.append(option);
      }
      select.append(group);
    }
  }
  ui.fromRoom.value = 'dwinelle:E:room-234';
  ui.toRoom.value = 'wheeler:2:room-202';
}
function populateCampusDestinations() {
  for (const select of [ui.fromRoom, ui.toRoom]) {
    const group = document.createElement('optgroup');
    group.label = 'Campus & nearby buildings · exterior only';
    for (const destination of campus.destinations) {
      const option = document.createElement('option');
      option.value = `building:${destination.id}`;
      option.textContent = destination.name;
      group.append(option);
    }
    select.append(group);
  }
}
function choiceLabel(id) {
  return roomOptions.find(room => room.id === id)?.label || campus.destinations.find(building => `building:${building.id}` === id)?.name || 'Destination';
}

function describe(stage, index) {
  const next = route.stages[index + 1];
  if (stage.type === 'outdoor') {
    const destination = next?.building ? buildings[next.building].name : choiceLabel(ui.toRoom.value);
    const detail = stage.approximate ? 'Follow the mapped paths to the building footprint. Its entrance has not been verified.' : 'Follow the coral line across campus, then enter the highlighted doorway.';
    return { title: `Walk to ${destination}`, detail, kicker: 'OUTSIDE · CAMPUS PATH', short: `Campus path · ${Math.round(stage.meters)} m`, icon: '↗', hud: `Head toward ${destination}` };
  }
  const building = buildings[stage.building].name;
  if (stage.type === 'vertical') {
    const word = stage.connector === 'elevator' ? 'elevator' : 'stairs';
    return { title: `Take the ${word} to floor ${stage.toFloor}`, detail: `Ride or climb inside ${building}. The next floor loads when you reach the top.`, kicker: `${building.toUpperCase()} · FLOOR CHANGE`, short: `${stage.fromFloor} → ${stage.toFloor} · ${word}`, icon: word === 'elevator' ? '▣' : '⌁', hud: `Go to floor ${stage.toFloor}` };
  }
  const first = index === 0, last = index === route.stages.length - 1;
  const destination = roomOptions.find(room => room.id === ui.toRoom.value);
  const arriving = last && Boolean(destination);
  const hud = arriving ? `Find room ${destination.number}` : next?.type === 'vertical' ? `Find the ${next.connector}` : next?.type === 'outdoor' ? 'Find the building exit' : 'Follow the coral line';
  return { title: arriving ? `Find room ${destination.number}` : first ? `Leave your room in ${building}` : `Walk through ${building}`, detail: arriving ? `Walk along the hall to room ${destination.number}.` : `Move through the modeled rooms and hall on floor ${stage.floor}.`, kicker: `${building.toUpperCase()} · FLOOR ${stage.floor}`, short: `Floor ${stage.floor} · ${Math.round(stage.meters)} m`, icon: arriving ? '✓' : '⌁', hud };
}

function makeMiniMap(stage) {
  if (stage.type === 'outdoor') {
    const points = stage.points, xs = points.map(p => p[0]), zs = points.map(p => p[1]);
    const minX = Math.min(...xs) - 18, minZ = Math.min(...zs) - 18;
    const w = Math.max(...xs) - minX + 18, h = Math.max(...zs) - minZ + 18;
    const buildingsSvg = campus.buildings.filter(b => /Dwinelle|Wheeler/i.test(b.name || '')).map(b => `<polygon points="${b.points.map(([x,z]) => `${x},${z}`).join(' ')}" fill="#b89778" stroke="#395a50" stroke-width="1.2"/>`).join('');
    ui.miniMapTitle.textContent = 'Campus path';
    const radius = Math.max(3, Math.max(w,h) * .018);
    return `<svg viewBox="${minX} ${minZ} ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Campus walking route"><rect x="${minX}" y="${minZ}" width="${w}" height="${h}" fill="#cbd8c6"/>${buildingsSvg}<polyline points="${points.map(([x,z])=>`${x},${z}`).join(' ')}" fill="none" stroke="#e87355" stroke-width="${Math.max(2.3,radius*.45)}" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${points.at(-1)[0]}" cy="${points.at(-1)[1]}" r="${radius}" fill="#e87355"/><circle id="miniMapPosition" cx="${points[0][0]}" cy="${points[0][1]}" r="${radius}" fill="#143c36" stroke="#fff5e7" stroke-width="${Math.max(1,radius*.35)}"/></svg>`;
  }
  const floor = stage.type === 'vertical' ? stage.fromFloor : stage.floor;
  const plan = buildings[stage.building].floors[floor], [w,d] = plan.size;
  ui.miniMapTitle.textContent = `${buildings[stage.building].short} · floor ${floor}`;
  const rects = (items, fill, stroke) => items.map(([x,z,rw,rd]) => `<rect x="${x}" y="${z}" width="${rw}" height="${rd}" fill="${fill}" stroke="${stroke}" stroke-width=".5"/>`).join('');
  const path = stage.type === 'interior' ? `<polyline points="${stage.points.map(([x,z])=>`${x},${z}`).join(' ')}" fill="none" stroke="#e87355" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>` : `<circle cx="${stage.point[0]}" cy="${stage.point[1]}" r="3" fill="#e87355"/>`;
  const first = stage.type === 'interior' ? stage.points[0] : stage.point;
  return `<svg viewBox="-4 -4 ${w+8} ${d+8}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Schematic floor ${floor} map"><rect width="${w}" height="${d}" fill="#e3e5d5"/>${rects(plan.corridors,'#b4cabe','#65877b')}${rects(plan.rooms.map(r=>r.rect),'#ddc7ac','#719087')}${path}<circle id="miniMapPosition" cx="${first[0]}" cy="${first[1]}" r="2.5" fill="#153e37" stroke="#fff5e7" stroke-width="1"/></svg>`;
}

function updateLocation() {
  if (!viewer || activeStage < 0 || !route?.stages.length) return;
  const stage = route.stages[activeStage], point = viewer.getPosition();
  if (stage.type === 'outdoor') {
    const candidates = [...campus.landmarks, ...campus.destinations];
    const nearest = candidates.reduce((best, place) => {
      const meters = Math.hypot(point[0] - place.point[0], point[1] - place.point[1]);
      return meters < best.meters ? { name: place.name, meters } : best;
    }, { name: 'Berkeley campus', meters: Infinity });
    ui.locationName.textContent = nearest.meters < 15 ? nearest.name : nearest.meters < 100 ? `Near ${nearest.name}` : 'Berkeley campus';
    ui.locationDetail.textContent = nearest.meters < 100 ? `About ${Math.round(nearest.meters)} m from ${nearest.name}` : 'Following the highlighted path';
  } else {
    ui.locationName.textContent = buildings[stage.building].name;
    ui.locationDetail.textContent = stage.type === 'vertical' ? `Floor ${stage.fromFloor} → ${stage.toFloor} · ${stage.connector}` : `Floor ${stage.floor} · modeled interior`;
  }
  const heading = viewer.getHeading();
  const directions = ['N','NE','E','SE','S','SW','W','NW'];
  ui.headingValue.textContent = heading === null ? 'Route heading —' : `Route heading ${directions[Math.round(heading / 45) % 8]} · ${Math.round(heading)}°`;
  const dot = ui.miniMap.querySelector('#miniMapPosition');
  if (dot) { dot.setAttribute('cx', point[0]); dot.setAttribute('cy', point[1]); }
}

function updateMapLabels() {
  if (!viewer?.shouldShowLabels()) { ui.mapLabels.replaceChildren(); return; }
  const labels = viewer.getMapLabels().sort((a,b) => Number(b.featured) - Number(a.featured) || Number(a.place) - Number(b.place));
  const placed = [];
  ui.mapLabels.replaceChildren();
  for (const label of labels) {
    const edge = window.innerWidth <= 700 ? 0 : window.innerWidth <= 1050 ? 285 : 315;
    if (label.x < edge && label.y < window.innerHeight - 210) continue;
    if (label.y < 147 || label.y > window.innerHeight - 175) continue;
    let y=label.y;
    if (placed.some(p => Math.abs(p.x - label.x) < 110 && Math.abs(p.y - y) < 33)) {
      if (!label.featured) continue;
      y = label.y + (label.y < window.innerHeight / 2 ? 40 : -40);
      if (placed.some(p => Math.abs(p.x - label.x) < 110 && Math.abs(p.y - y) < 33)) continue;
    }
    placed.push({x:label.x,y});
    const chip = document.createElement('div');
    chip.className = `map-label${label.featured ? ' featured' : ''}${label.place ? ' place' : ''}`;
    chip.textContent = label.name;
    chip.style.left = `${label.x}px`; chip.style.top = `${y}px`;
    ui.mapLabels.append(chip);
  }
}

function updatePlayButton() {
  ui.playIcon.textContent = playing ? 'Ⅱ' : '▶';
  ui.playText.textContent = playing ? 'Pause walk' : progress >= 1 && activeStage === route?.stages.length - 1 ? 'Walk again' : 'Auto walk';
  ui.playRoute.setAttribute('aria-label', ui.playText.textContent);
}
function setProgress(next, manual = false) {
  if (!route?.stages.length || activeStage < 0) return;
  progress = Math.max(0, Math.min(1, next));
  viewer?.setProgress(progress);
  updateLocation();
  ui.stageProgress.value = Math.round(progress * 100);
  ui.stageProgress.style.setProperty('--progress', `${progress * 100}%`);
  ui.walkDistance.textContent = `${Math.max(0, Math.ceil((1 - progress) * route.stages[activeStage].meters))} m`;
  if (progress >= 1 && activeStage < route.stages.length - 1 && (playing || manual)) {
    selectStage(activeStage + 1, playing);
  } else if (progress >= 1 && activeStage === route.stages.length - 1) {
    playing = false; ui.walkHudText.textContent = 'You arrived'; updatePlayButton();
  }
}
function selectStage(index, keepPlaying = false) {
  if (!route?.stages.length) return;
  activeStage = index; progress = 0; if (!keepPlaying) playing = false;
  const stage = route.stages[index], info = describe(stage, index);
  viewer?.setView('walk');
  viewer?.show(stage, route, campus);
  syncView();
  ui.stageProgress.disabled = false;
  ui.viewName.textContent = stage.type === 'outdoor' ? 'BERKELEY CAMPUS · OUTSIDE' : `${buildings[stage.building].name.toUpperCase()} · ${stage.type === 'vertical' ? 'FLOOR CHANGE' : `FLOOR ${stage.floor}`}`;
  ui.stageKicker.textContent = info.kicker; ui.stageTitle.textContent = info.title; ui.stageDescription.textContent = info.detail;
  ui.walkHudText.textContent = info.hud; ui.stageCounter.textContent = `${index + 1} / ${route.stages.length}`;
  ui.miniMap.innerHTML = makeMiniMap(stage);
  for (const [i, button] of [...ui.routeSteps.children].entries()) {
    button.classList.toggle('active', i === index);
    button.setAttribute('aria-current', i === index ? 'step' : 'false');
  }
  setProgress(0); updatePlayButton(); updateMapLabels();
}
function syncView() {
  const map = viewer?.mode === 'map';
  ui.viewToggle.textContent = map ? 'Walk view' : 'Map view';
  ui.viewToggle.setAttribute('aria-label', `Switch to ${map ? 'walk' : 'map'} view`);
  ui.scene.parentElement.classList.toggle('map-mode', map);
  const follow = !map && viewer?.stage?.type === 'outdoor' && !viewer.outdoorEyeLevel;
  ui.sceneInstruction.textContent = map ? 'Drag to pan · scroll to zoom · Shift + drag to rotate' : follow ? 'W / S follow route · drag to look · Eye level for street view' : 'W / S walk · A / D or drag to look · choose a step';
  ui.cameraToggle.hidden = map || viewer?.stage?.type !== 'outdoor';
  ui.cameraToggle.textContent = viewer?.outdoorEyeLevel ? 'Follow view' : 'Eye level';
  if (!viewer?.shouldShowLabels()) ui.mapLabels.replaceChildren();
}
function showCampusOverview() {
  activeStage = -1; progress = 0; playing = false;
  viewer?.showCampus(campus, route);
  syncView();
  ui.viewName.textContent = 'UC BERKELEY · CAMPUS OVERVIEW';
  ui.stageKicker.textContent = 'ISOMETRIC CAMPUS';
  ui.stageTitle.textContent = 'The campus is yours to explore.';
  ui.stageDescription.textContent = 'Plot a route, then enter Dwinelle or Wheeler to follow it inside.';
  ui.stageCounter.textContent = route?.stages.length ? `${route.stages.length} ${route.stages.length === 1 ? 'STEP' : 'STEPS'}` : '—';
  ui.walkHudText.textContent = 'Choose a route step';
  ui.walkDistance.textContent = '';
  ui.stageProgress.value = 0;
  ui.stageProgress.disabled = true;
  ui.stageProgress.style.setProperty('--progress', '0%');
  for (const button of ui.routeSteps.children) { button.classList.remove('active'); button.setAttribute('aria-current', 'false'); }
  updatePlayButton();
}
function showRoute() {
  const mode = document.querySelector('input[name="travelMode"]:checked').value;
  try { route = planJourney(ui.fromRoom.value, ui.toRoom.value, mode, campus); }
  catch (error) { ui.routeSummary.textContent = error.message; return; }
  ui.routeDistance.textContent = route.meters ? `~${route.meters} m` : 'Same room';
  ui.routeSummary.textContent = route.stages.length ? `${route.stages.length} guided ${route.stages.length === 1 ? 'step' : 'steps'} · ${mode} route` : 'You are already at your destination';
  ui.stepsSubtitle.textContent = `${choiceLabel(ui.fromRoom.value)} → ${choiceLabel(ui.toRoom.value)}`;
  ui.routeSteps.replaceChildren();
  if (!route.stages.length) { playing = false; ui.playRoute.disabled = true; ui.miniMap.innerHTML = '<div class="mini-map-empty">Choose two different rooms to walk the route.</div>'; showCampusOverview(); return; }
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
  const outdoor = route.stages.find(stage => stage.type === 'outdoor');
  if (outdoor) ui.miniMap.innerHTML = makeMiniMap(outdoor);
  showCampusOverview();
}
function onFrame(delta) {
  labelClock += delta;
  if (labelClock > .12) { updateMapLabels(); labelClock = 0; }
  if (!playing || !route?.stages.length || activeStage < 0) return;
  const stage = route.stages[activeStage];
  const duration = stage.type === 'vertical' ? 3.6 : stage.type === 'outdoor' ? Math.max(15, Math.min(55, stage.meters / 12)) : Math.max(6, Math.min(13, stage.meters / 6));
  setProgress(progress + delta / duration);
}
function onManualProgress(delta) {
  if (!route?.stages.length || activeStage < 0) return;
  if (playing) { playing = false; updatePlayButton(); }
  setProgress(progress + delta, true);
}
function toggleView() {
  if (activeStage < 0) {
    const index = route?.stages.findIndex(stage => stage.type === 'outdoor') ?? -1;
    if (index >= 0) selectStage(index);
    else if (route?.stages.length) selectStage(0);
    return;
  }
  const map = viewer.mode === 'walk';
  viewer.setView(map ? 'map' : 'walk');
  syncView();
  updateMapLabels(); updateLocation();
}
function exploreBuilding(key) {
  let index = route?.stages.findIndex(stage => stage.type === 'interior' && stage.building === key) ?? -1;
  if (index < 0) {
    if (key === 'dwinelle') ui.fromRoom.value = 'dwinelle:E:room-234';
    else ui.toRoom.value = 'wheeler:2:room-202';
    if (ui.fromRoom.value === ui.toRoom.value) ui.fromRoom.value = key === 'wheeler' ? 'dwinelle:E:room-234' : 'wheeler:1:room-104';
    showRoute();
    index = route?.stages.findIndex(stage => stage.type === 'interior' && stage.building === key) ?? -1;
  }
  if (index >= 0) selectStage(index);
}
async function main() {
  populateRooms();
  const [response, terrainResponse] = await Promise.all([fetch('./data/campus.json'), fetch('./data/campus-terrain.json')]);
  if (!response.ok) throw new Error('Campus data could not load');
  if (!terrainResponse.ok) throw new Error('Campus elevation data could not load');
  const [campusData, terrain] = await Promise.all([response.json(), terrainResponse.json()]);
  campus = campusData;
  populateCampusDestinations();
  try { viewer = new WalkScene(ui.scene, { onFrame, onManualProgress, terrain }); }
  catch (error) { console.error(error); ui.sceneError.hidden = false; }
  ui.findRoute.addEventListener('click', showRoute);
  ui.swapRooms.addEventListener('click', () => { [ui.fromRoom.value, ui.toRoom.value] = [ui.toRoom.value, ui.fromRoom.value]; showRoute(); });
  document.querySelectorAll('input[name="travelMode"]').forEach(input => input.addEventListener('change', showRoute));
  ui.playRoute.addEventListener('click', () => { if (activeStage < 0 || (progress >= 1 && activeStage === route.stages.length - 1)) selectStage(0); playing = !playing; updatePlayButton(); });
  ui.stageProgress.addEventListener('input', () => { playing = false; setProgress(Number(ui.stageProgress.value) / 100); updatePlayButton(); });
  ui.viewToggle.addEventListener('click', toggleView);
  ui.cameraToggle.addEventListener('click', () => { viewer?.setOutdoorEyeLevel(!viewer.outdoorEyeLevel); syncView(); updateMapLabels(); });
  ui.campusOverview.addEventListener('click', showCampusOverview);
  ui.exploreDwinelle.addEventListener('click', () => exploreBuilding('dwinelle'));
  ui.exploreWheeler.addEventListener('click', () => exploreBuilding('wheeler'));
  ui.resetCamera.addEventListener('click', () => viewer?.resetView());
  showRoute();
}
main().catch(error => { console.error(error); ui.sceneError.hidden = false; ui.routeSummary.textContent = error.message; });
