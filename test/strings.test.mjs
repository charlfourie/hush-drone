import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beating, size } from '../strings.mjs';

const params = { drive: 0.7, howl: 0.2, detune: 0.35, dark: 0.5, echo: 0.5, room: 0.5 };
const held = { notes: [33, 40, 45], age: 2, level: 0.8, t: 3, params };
const each = (s) => [0, 1, 2, 3, 4, 5].flatMap((row) => Array.from({ length: 16 }, (_, i) => size(row, (i + 0.5) / 16, s)));

test('every dot is between nothing and full, at any setting', () => {
  for (const v of [0, 1]) for (const level of [0, 1]) for (const x of each({ ...held, level, params: Object.fromEntries(Object.keys(params).map((k) => [k, v])) })) assert.ok(x >= 0 && x <= 1, x);
});
test('a string is still until it is struck, and shrinks as the sound dies', () => {
  const sum = (s) => each(s).reduce((a, b) => a + b, 0);
  assert.equal(sum({ ...held, age: -1 }), 0);
  assert.ok(sum({ ...held, level: 0.1 }) < sum(held) / 2);
});
test('distortion fills the row', () => {
  const sum = (drive) => each({ ...held, params: { ...params, drive } }).reduce((a, b) => a + b, 0);
  assert.ok(sum(1) > sum(0));
});
test('a pair beats faster the further apart it is tuned, and not at all in tune', () => {
  assert.equal(beating(33, 0), 0);
  assert.ok(Math.abs(beating(33, 1) - 0.7) < 0.02, String(beating(33, 1)));
  assert.ok(beating(33, 0.3) < beating(33, 0.9));
});
