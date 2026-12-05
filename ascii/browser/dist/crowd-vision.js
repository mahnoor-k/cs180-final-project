const EVENT = 'berkeley-campus:crowd-estimate';
const STALE_MS = 30_000;
const BASELINE_PEOPLE_PER_100M2 = 8;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Feed zones are calibrated in the camera adapter with ground-plane masks.
// Their anchors associate modeled paths/buildings with camera-count regions.
export const CAMPUS_CROWD_ZONES = [
  { id: 'sproul', name: 'Sproul Plaza', lat: 37.86975, lon: -122.2594, radiusM: 85, baselinePeoplePer100m2: 8 },
  { id: 'telegraph', name: 'Telegraph / Sather Gate', lat: 37.8683, lon: -122.2588, radiusM: 90, baselinePeoplePer100m2: 8 },
  { id: 'west-crescent', name: 'West Crescent', lat: 37.8704, lon: -122.2663, radiusM: 100, baselinePeoplePer100m2: 8 },
  { id: 'north-gate', name: 'North Gate', lat: 37.8752, lon: -122.2598, radiusM: 100, baselinePeoplePer100m2: 8 }
];
const ZONE_BY_ID = new Map(CAMPUS_CROWD_ZONES.map(zone => [zone.id, zone]));

// Adapter contract for an optional local CNN / imagery provider. Providers
// publish counts and confidence; this module handles freshness and scaling.
// No image is accepted here or sent anywhere by the game.
export function normalizeCrowdEstimate(value, now = Date.now()) {
  if (!value || typeof value !== 'object') return null;
  const capturedAt = Number(value.capturedAt ?? now);
  if (!Number.isFinite(capturedAt) || now - capturedAt > STALE_MS || capturedAt - now > 5_000) return null;
  const confidence = Number(value.confidence);
  const people = Number(value.people), areaM2 = Number(value.areaM2);
  const hasAggregate = Number.isFinite(people) && people >= 0 && people <= 100_000
    && Number.isFinite(areaM2) && areaM2 >= 1 && areaM2 <= 1_000_000
    && Number.isFinite(confidence) && confidence >= 0 && confidence <= 1;
  const zones = [];
  for (const sample of Array.isArray(value.zones) ? value.zones : []) {
    const definition = ZONE_BY_ID.get(sample?.id);
    const count = Number(sample?.people), area = Number(sample?.areaM2), certainty = Number(sample?.confidence ?? confidence);
    if (!definition || !Number.isFinite(count) || count < 0 || count > 100_000 || !Number.isFinite(area) || area < 1 || area > 1_000_000 || !Number.isFinite(certainty) || certainty < 0 || certainty > 1) continue;
    if (Number.isFinite(sample.capturedAt) && (now - sample.capturedAt > STALE_MS || sample.capturedAt - now > 5_000)) continue;
    const density = count / area * 100, ratio = density / definition.baselinePeoplePer100m2;
    zones.push({ id: definition.id, people: count, areaM2: area, peoplePer100m2: density, confidence: certainty, scale: clamp(1 + (ratio - 1) * certainty, 0.35, 2.5) });
  }
  if (!hasAggregate && zones.length === 0) return null;
  return {
    people: hasAggregate ? people : null,
    areaM2: hasAggregate ? areaM2 : null,
    peoplePer100m2: hasAggregate ? people / areaM2 * 100 : null,
    confidence: hasAggregate ? confidence : null,
    capturedAt,
    source: String(value.source || 'vision adapter').slice(0, 80),
    zones
  };
}

export function publishCrowdEstimate(estimate) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: estimate }));
}

export function createCrowdVisionBridge(onChange = () => {}) {
  let estimate = null;
  const receive = event => {
    estimate = normalizeCrowdEstimate(event.detail);
    onChange(estimate);
  };
  window.addEventListener(EVENT, receive);
  return {
    get estimate() {
      if (estimate && Date.now() - estimate.capturedAt > STALE_MS) {
        estimate = null;
        onChange(null);
      }
      return estimate;
    },
    get multiplier() {
      const current = this.estimate;
      if (current?.zones?.length || current?.peoplePer100m2 === null || !Number.isFinite(current?.peoplePer100m2)) return 1;
      const ratio = current.peoplePer100m2 / BASELINE_PEOPLE_PER_100M2;
      return clamp(1 + (ratio - 1) * current.confidence, 0.35, 2.5);
    },
    get zoneScales() {
      return Object.fromEntries((this.estimate?.zones || []).map(zone => [zone.id, zone.scale]));
    },
    get status() {
      const current = this.estimate;
      return current
        ? `Vision active: ${current.zones.length} zone(s)${current.peoplePer100m2 === null ? '' : ` · ${current.peoplePer100m2.toFixed(1)} people / 100 m²`} · ${current.source}`
        : 'Vision hook ready · no imagery/CNN provider connected; schedule model is active.';
    },
    dispose() { window.removeEventListener(EVENT, receive); }
  };
}
