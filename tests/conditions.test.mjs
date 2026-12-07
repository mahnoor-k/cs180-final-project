import test from 'node:test';
import assert from 'node:assert/strict';
import { academicDay } from '../ascii/browser/dist/campus-calendar.js';
import { liveSky, solarElevation } from '../ascii/browser/dist/sky.js';
import { weatherAt } from '../ascii/browser/dist/traffic.js';

test('academic calendar separates class days, RRR week, finals and breaks', () => {
  assert.equal(academicDay('2026-12-04').phase, 'classes');
  assert.equal(academicDay('2026-12-08').phase, 'rrr');
  assert.equal(academicDay('2026-12-15').phase, 'finals');
  assert.equal(academicDay('2026-11-26').phase, 'holiday');
  assert.equal(academicDay('2026-12-25').classScale, 0);
  assert.equal(academicDay('2026-12-06').label, 'Fall 2026 · weekend before RRR week');
  assert.equal(academicDay('2026-12-13').label, 'Fall 2026 · weekend before finals');
  assert.equal(academicDay('2026-12-20').phase, 'break');
});

test('live weather codes drive visible rain, fog and lightning', () => {
  assert.ok(liveSky({ weatherCode: 63, precipitation: 0.3, cloudCover: 100, visibility: 20000 }).rain >= 0.4);
  assert.ok(liveSky({ weatherCode: 45, precipitation: 0, cloudCover: 100, visibility: 300 }).fog > 0.9);
  assert.equal(liveSky({ weatherCode: 95, precipitation: 3 }).storm, true);
  assert.equal(liveSky({ weatherCode: 0, precipitation: 0, cloudCover: 0, visibility: 30000 }).rain, 0);
});

test('weather code and wind direction come from the nearest hour, not an average', () => {
  const forecast = { times: [0, 3600], weatherCode: [0, 63], windDirection: [350, 10], temperature: [10, 12] };
  const early = weatherAt(forecast, 1000 * 1000), late = weatherAt(forecast, 3000 * 1000);
  assert.deepEqual([early.weatherCode, early.windDirection], [0, 350]);
  assert.deepEqual([late.weatherCode, late.windDirection], [63, 10]);
});

test('solar elevation puts Berkeley noon in daylight and midnight in darkness', () => {
  assert.ok(solarElevation(Date.parse('2026-12-04T20:00:00Z')) > 20);
  assert.ok(solarElevation(Date.parse('2026-12-05T08:00:00Z')) < -30);
});
