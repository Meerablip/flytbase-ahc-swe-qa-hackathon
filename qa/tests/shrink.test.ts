import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeAt } from '../src/geo.js';
import { Shrinker } from '../src/shrink.js';

test('cuts a failing run down to the steps that matter', () => {
  const needed = [3, 7];
  const s = new Shrinker([1, 2, 3, 4, 5, 6, 7, 8], 20);
  for (let c = s.candidate(); c; c = s.candidate()) s.result(needed.every((n) => c.includes(n)), c);
  assert.deepEqual(s.best, needed);
});

test('stops when the budget is spent', () => {
  const s = new Shrinker([1, 2, 3, 4], 1);
  s.result(false, s.candidate()!);
  assert.equal(s.candidate(), null);
});

test('reads a point on the map back into a place', () => {
  const map = { center: [18.5613, 73.6944] as [number, number], zoom: 17, width: 800, height: 600 };
  const middle = placeAt(map, 400, 300);
  assert.ok(Math.abs(middle.latitude - 18.5613) < 1e-6 && Math.abs(middle.longitude - 73.6944) < 1e-6);
  // About 1.13 m per pixel at this zoom and latitude.
  const east = placeAt(map, 500, 300);
  assert.ok(Math.abs((east.longitude - middle.longitude) * 111_320 * Math.cos((18.5613 * Math.PI) / 180) - 113) < 3);
});
