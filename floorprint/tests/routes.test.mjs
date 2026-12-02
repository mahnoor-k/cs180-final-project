import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomOptions, planRoute } from '../../public/floorprint/data/indoor.js';
import { planJourney } from '../../public/floorprint/data/outdoor.js';

const campus = JSON.parse(readFileSync(new URL('../../public/floorprint/data/campus.json', import.meta.url)));

test('all listed rooms have routes to another listed room', () => {
  for (const room of roomOptions) {
    const destination = room.building === 'dwinelle' ? 'wheeler:2:room-202' : 'dwinelle:E:room-234';
    const route = planRoute(room.id, destination, 'elevator', campus);
    assert.ok(route.stages.length > 0, room.id);
    assert.ok(route.meters > 0, room.id);
    assert.ok(route.stages.some(stage => stage.type === 'outdoor'), room.id);
    assert.ok(route.stages.every(stage => stage.connector !== 'stairs'), room.id);
  }
});

test('stairs route uses stairs and traverses both buildings', () => {
  const route = planRoute('dwinelle:E:room-234', 'wheeler:2:room-202', 'stairs', campus);
  assert.ok(route.stages.some(stage => stage.type === 'vertical' && stage.connector === 'stairs'));
  assert.ok(route.stages.every(stage => stage.connector !== 'elevator'));
  assert.equal(route.stages[0].building, 'dwinelle');
  assert.equal(route.stages.at(-1).building, 'wheeler');
  assert.equal(route.stages.filter(stage => stage.type === 'outdoor').length, 1);
});

test('reverse route reverses the campus path', () => {
  const forward = planRoute('dwinelle:E:room-234', 'wheeler:2:room-202', 'elevator', campus);
  const backward = planRoute('wheeler:2:room-202', 'dwinelle:E:room-234', 'elevator', campus);
  const forwardPath = forward.stages.find(stage => stage.type === 'outdoor').points;
  const backwardPath = backward.stages.find(stage => stage.type === 'outdoor').points;
  assert.deepEqual(backwardPath, [...forwardPath].reverse());
});

test('same building avoids campus and same room is stationary', () => {
  const route = planRoute('wheeler:1:room-104', 'wheeler:2:room-202', 'elevator', campus);
  assert.ok(route.stages.every(stage => stage.type !== 'outdoor'));
  assert.ok(route.stages.some(stage => stage.type === 'vertical'));
  const stationary = planRoute('wheeler:1:room-104', 'wheeler:1:room-104', 'stairs', campus);
  assert.equal(stationary.meters, 0);
  assert.equal(stationary.stages.length, 0);
});

test('every listed campus building has a stair-free outdoor route', () => {
  for (const building of campus.destinations) {
    const route = planJourney('dwinelle:E:room-234', `building:${building.id}`, 'elevator', campus);
    assert.ok(route.stages.some(stage => stage.type === 'outdoor'), building.name);
    assert.ok(route.stages.every(stage => stage.connector !== 'stairs'), building.name);
  }
});

test('campus building to Wheeler room enters the indoor graph', () => {
  const soda = campus.destinations.find(building => building.name === 'Soda Hall');
  const route = planJourney(`building:${soda.id}`, 'wheeler:2:room-202', 'elevator', campus);
  assert.equal(route.stages[0].type, 'outdoor');
  assert.equal(route.stages.at(-1).building, 'wheeler');
  assert.equal(route.stages.at(-1).type, 'interior');
});
