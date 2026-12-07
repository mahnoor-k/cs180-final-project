// Approximate hourly two-way pedestrian counts from one UC Berkeley campus
// entrance, charted in NCHRP Report 797 (Appendix A, Figure A-8). These are
// an observed weekday/semester shape, not campus-wide counts.
const HISTORIC_HOURLY_COUNTS = [
  11, 5, 4, 3, 2, 2, 11, 75, 273, 461, 397, 490,
  610, 468, 481, 490, 359, 441, 363, 188, 104, 70, 37, 20
];
const MAX_HISTORIC_COUNT = Math.max(...HISTORIC_HOURLY_COUNTS);
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const WEATHER_CACHE_KEY = 'berkeley-weather-hourly-v2';
const WEATHER_CACHE_AGE = 60 * 60 * 1000;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function historicHourlyDemand(hour) {
  const value = clamp(Number(hour) || 0, 0, 24);
  const low = Math.floor(value) % 24;
  const high = (low + 1) % 24;
  const portion = value - Math.floor(value);
  return (HISTORIC_HOURLY_COUNTS[low] * (1 - portion) + HISTORIC_HOURLY_COUNTS[high] * portion) / MAX_HISTORIC_COUNT;
}

export function campusTimeFeatures(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    weekday: WEEKDAYS[values.weekday],
    hour: Number(values.hour) + Number(values.minute) / 60
  };
}

export function weatherDemand(weather) {
  if (!weather) return { multiplier: 1, note: 'weather unavailable' };

  const precipitation = Number(weather.precipitation) || 0;
  const rainProbability = clamp((Number(weather.precipitationProbability) || 0) / 100, 0, 1);
  const temperature = Number(weather.temperature);
  const wind = Number(weather.wind);
  const notes = [];
  let rainMultiplier = precipitation >= 2 ? 0.68 : precipitation >= 0.1 ? 0.84 : 1;
  if (rainProbability > 0) rainMultiplier = 1 - rainProbability * (1 - rainMultiplier);
  let multiplier = rainMultiplier;

  if (precipitation >= 2) notes.push('heavy rain');
  else if (rainProbability >= 0.75) notes.push('rain likely');
  else if (precipitation >= 0.1 || rainProbability >= 0.35) notes.push('showers possible');
  if (Number(weather.snowfall) > 0) {
    multiplier *= 0.62;
    notes.push('snow');
  }
  if (Number.isFinite(temperature) && temperature < 5) {
    multiplier *= 0.9;
    notes.push('cold');
  } else if (Number.isFinite(temperature) && temperature > 30) {
    multiplier *= 0.91;
    notes.push('heat');
  }
  if (Number.isFinite(wind) && wind > 35) {
    multiplier *= 0.92;
    notes.push('wind');
  }

  return { multiplier: clamp(multiplier, 0.45, 1), note: notes.join(', ') || 'clear conditions' };
}

// Weekend scaling and weather response are explicit provisional adjustments;
// the cited historic entrance chart describes typical weekdays in term.
// `ambient` is an optional academic-calendar scale (e.g. 0.35 on holidays).
export function estimateTraffic({ hour, weekday, weather = null, ambient = 1 }) {
  const historicDemand = historicHourlyDemand(hour);
  const day = Number(weekday);
  const calendar = (day === 0 || day === 6 ? 0.42 : 1) * clamp(Number(ambient) || 0, 0, 1);
  const conditions = weatherDemand(weather);
  const score = Math.round(clamp(historicDemand * calendar * conditions.multiplier, 0, 1) * 100);

  return {
    score,
    peopleFraction: 0.12 + 0.88 * score / 100,
    label: score >= 68 ? 'Busy' : score >= 36 ? 'Moderate' : 'Quiet',
    weatherNote: conditions.note
  };
}

export function weatherAt(forecast, timestamp = Date.now()) {
  if (!forecast?.times?.length) return null;
  const target = timestamp / 1000;
  const times = forecast.times;
  let right = times.findIndex(time => time >= target);
  if (right < 0) right = times.length - 1;
  const left = Math.max(0, right - 1);
  const span = times[right] - times[left];
  const portion = span > 0 ? clamp((target - times[left]) / span, 0, 1) : 0;
  const interpolate = key => {
    const a = forecast[key]?.[left];
    const b = forecast[key]?.[right];
    if (!Number.isFinite(a)) return Number.isFinite(b) ? b : null;
    if (!Number.isFinite(b)) return a;
    return a + (b - a) * portion;
  };
  // Categorical and circular values are taken from the nearest hour.
  const nearest = key => forecast[key]?.[portion < 0.5 ? left : right] ?? null;
  return {
    temperature: interpolate('temperature'),
    precipitation: interpolate('precipitation'),
    precipitationProbability: interpolate('precipitationProbability'),
    snowfall: interpolate('snowfall'),
    wind: interpolate('wind'),
    windDirection: nearest('windDirection'),
    weatherCode: nearest('weatherCode'),
    cloudCover: interpolate('cloudCover'),
    visibility: interpolate('visibility'),
    time: times[portion < 0.5 ? left : right]
  };
}

function normalizeForecast(data) {
  const hourly = data.hourly;
  if (!hourly?.time?.length) throw new Error('Hourly forecast is unavailable');
  return {
    times: hourly.time,
    temperature: hourly.temperature_2m,
    precipitation: hourly.precipitation,
    precipitationProbability: hourly.precipitation_probability,
    snowfall: hourly.snowfall,
    wind: hourly.wind_speed_10m,
    windDirection: hourly.wind_direction_10m,
    weatherCode: hourly.weather_code,
    cloudCover: hourly.cloud_cover,
    visibility: hourly.visibility
  };
}

async function fetchForecast(fetcher) {
  const params = new URLSearchParams({
    latitude: '37.8715',
    longitude: '-122.2730',
    hourly: 'temperature_2m,precipitation,precipitation_probability,snowfall,wind_speed_10m,wind_direction_10m,weather_code,cloud_cover,visibility',
    past_days: '7',
    forecast_days: '7',
    timeformat: 'unixtime',
    timezone: 'America/Los_Angeles'
  });
  const response = await fetcher(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (!response.ok) throw new Error(`Weather service returned ${response.status}`);
  return normalizeForecast(await response.json());
}

// At most one network request per browser per hour. The hourly data (past week
// plus forecast) is interpolated locally, so any time in that window resolves offline.
export async function loadCampusWeather({ fetcher = fetch, storage = localStorage, now = Date.now() } = {}) {
  let cached = null;
  try {
    cached = JSON.parse(storage.getItem(WEATHER_CACHE_KEY));
  } catch {}
  const forecastCoversNow = cached?.forecast?.times?.some(time => time >= now / 1000);
  if (cached && forecastCoversNow && now - cached.fetchedAt < WEATHER_CACHE_AGE) return cached.forecast;

  try {
    const forecast = await fetchForecast(fetcher);
    try {
      storage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ fetchedAt: now, forecast }));
    } catch {}
    return forecast;
  } catch (error) {
    if (cached && forecastCoversNow) return cached.forecast;
    throw error;
  }
}
