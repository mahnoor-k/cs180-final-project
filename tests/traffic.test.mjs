import test from 'node:test';
import assert from 'node:assert/strict';
import { campusTimeFeatures, estimateTraffic } from '../ascii/browser/dist/traffic.js';

test('campus time features use Berkeley local time', () => {
  assert.deepEqual(campusTimeFeatures(new Date('2025-01-06T17:00:00Z')), {
    weekday: 1,
    hour: 9
  });
});

test('weekday class hours predict more outdoor traffic than overnight hours', () => {
  const classHours = estimateTraffic({ hour: 10, weekday: 2 });
  const overnight = estimateTraffic({ hour: 3, weekday: 2 });
  assert.ok(classHours.score > overnight.score);
  assert.ok(classHours.peopleFraction > overnight.peopleFraction);
});

test('weekends and rainy weather reduce the relative traffic estimate', () => {
  const weekday = estimateTraffic({ hour: 10, weekday: 2 });
  const weekend = estimateTraffic({ hour: 10, weekday: 6 });
  const rainy = estimateTraffic({
    hour: 10,
    weekday: 2,
    weather: { precipitation: 3, temperature: 16, snowfall: 0, wind: 8 }
  });
  assert.ok(weekday.score > weekend.score);
  assert.ok(weekday.score > rainy.score);
  assert.equal(rainy.weatherNote, 'heavy rain');
});

test('traffic output stays bounded for crowd rendering', () => {
  const estimate = estimateTraffic({
    hour: 10,
    weekday: 2,
    weather: { precipitation: 100, temperature: -20, snowfall: 4, wind: 100 }
  });
  assert.ok(estimate.score >= 0 && estimate.score <= 100);
  assert.ok(estimate.peopleFraction >= 0.12 && estimate.peopleFraction <= 1);
});
