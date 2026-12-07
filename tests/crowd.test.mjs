import test from 'node:test';
import assert from 'node:assert/strict';
import { createCrowd } from '../ascii/browser/dist/crowd.js';

function scheduledCrowd(mask = 2) {
  const world = { west: -400, south: -448, w: 800, h: 896, stairs: [], decks: [] };
  const block = new Uint8Array(world.w * 2 * world.h * 2 / 8);
  const life = {
    routes: [],
    buildings: [
      { name: 'Wheeler Hall', center: [0, -250] },
      { name: 'Dwinelle Hall', center: [80, -240] }
    ]
  };
  const flows = {
    buildings: ['Wheeler Hall', 'Dwinelle Hall'],
    meetings: [
      [0, mask, 600, 650, 900, 'Wheeler Hall'],
      [1, mask, 600, 650, 800, 'Dwinelle Hall']
    ]
  };
  return createCrowd({ world, block, life, flows });
}

function measure(minute, weekday = 1, mask = 2) {
  const crowd = scheduledCrowd(mask);
  const settings = { scale: 1, classWeather: 1, weather: 0, ambientScale: 0, changed: true };
  crowd.update({ minute, weekday, phase: 'classes', classScale: 1 }, minute * 60, settings);
  return { ...crowd.stats };
}

test('class schedule creates arrivals and departures at the listed meeting times', () => {
  const quiet = measure(540);
  const classArrival = measure(595);
  const classDeparture = measure(650);
  assert.equal(quiet.inbound, 0);
  assert.ok(classArrival.inbound > 0);
  assert.ok(classDeparture.outbound > 0);
});

test('scheduled class traffic is reduced on weekends', () => {
  const weekday = measure(595, 1, (1 << 1) | (1 << 6));
  const weekend = measure(595, 6, (1 << 1) | (1 << 6));
  assert.ok(weekday.inbound > weekend.inbound);
});
