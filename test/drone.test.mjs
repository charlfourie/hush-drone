import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drone, powerChord, PARAMS } from '../drone.mjs';
import '../guitar.js';

const { Guitar } = globalThis.DroneGuitar;

// The strongest frequency between lo and hi Hz, by autocorrelation.
function pitch(x, sr, lo = 30, hi = 400) {
  let best = 0, lag = 0;
  for (let l = Math.floor(sr / hi); l <= Math.ceil(sr / lo); l++) {
    let s = 0; for (let i = 0; i + l < x.length; i++) s += x[i] * x[i + l];
    if (s > best) { best = s; lag = l; }
  }
  return sr / lag;
}

test('power chords: root low enough to feel, fifth only when it is in key', () => {
  const aMinor = [9, 11, 0, 2, 4, 5, 7];
  assert.deepEqual(powerChord(9, aMinor), [33, 40, 45]);           // A1, E2, A2
  assert.deepEqual(powerChord(11, aMinor), [35, 47, 47]);          // B: F♯ isn't in A minor, so octaves
  for (let r = 0; r < 12; r++) { const [a] = powerChord(r, aMinor); assert.ok(a >= 25 && a <= 36 && a % 12 === r); }
});

test('the modelled strings play in tune', () => {
  const sr = 24000, g = new Guitar(sr, 3);
  g.set({ drive: 0, howl: 0, detune: 0, echo: 0, room: 0 }); g.p = { ...g.t };
  g.play([45], 0, 1);
  const L = new Float32Array(sr), R = new Float32Array(sr);
  g.process(L, R, 0);
  const f = pitch(L.subarray(sr / 2), sr, 60, 300);
  const cents = 1200 * Math.log2(f / 110);
  assert.ok(Math.abs(cents) < 15, `A2 came out ${f.toFixed(1)} Hz (${cents.toFixed(1)} cents)`);
});

test('the guitar never clips and rings on while held', () => {
  const sr = 16000, g = new Guitar(sr, 1);
  g.set({ drive: 1, howl: 1, echo: 1, room: 1 });
  g.play([28, 35, 40], 0, 1);
  const L = new Float32Array(sr * 4), R = new Float32Array(sr * 4);
  g.process(L, R, 0);
  let pk = 0, late = 0; for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  for (let i = sr * 3; i < L.length; i++) late += L[i] * L[i];
  assert.ok(pk <= 1, `peak ${pk}`);
  assert.ok(Math.sqrt(late / sr) > 0.01, 'still sounding after three seconds');
});

// A stand-in for Hush Engine's plug-in host, with the main-thread voice.
function fakeHost() {
  const ls = {}, played = [];
  const node = { connect() {}, disconnect() {} };
  const ctx = { sampleRate: 16000, currentTime: 0, createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }), createScriptProcessor: () => node };
  const host = {
    id: 'guitar', context: ctx, output: {}, seed: 1, random: () => 0.5, playing: true, harmony: null,
    params: Object.fromEntries(Object.entries(PARAMS).map(([k, d]) => [k, d.value])),
    on(ev, fn) { (ls[ev] ||= []).push(fn); return () => {}; },
  };
  const emit = (h) => { host.harmony = h; (ls.harmony || []).forEach((f) => f(h)); };
  return { host, emit, played };
}
const H = (reason, root, scale, chordRoot, time = 1) => ({ time, reason, key: { root, scale }, chord: { root: chordRoot, tones: [chordRoot] } });

test('the plug-in strikes each chord in key, and again when a key step leaves it out of key', async () => {
  const played = [];
  const def = drone({ worklet: false, onPlay: (p) => played.push(p) });
  assert.equal(def.id, 'guitar');
  assert.deepEqual(Object.keys(def.params), Object.keys(PARAMS));
  const { host, emit } = fakeHost();
  const inst = await def.setup(host);
  const aMinor = [0, 2, 4, 5, 7, 9, 11];
  emit(H('chord', 9, aMinor, 5, 2));
  assert.deepEqual(played.at(-1), { notes: [29, 36, 41], time: 2, reason: 'chord' });
  emit(H('key', 9, aMinor, 5, 3));
  assert.equal(played.length, 1, 'a key step that keeps every note changes nothing');
  emit(H('key', 4, [4, 6, 7, 9, 11, 0, 2], 4, 4)); // E minor: F is gone
  assert.equal(played.at(-1).reason, 'key');
  assert.deepEqual(played.at(-1).notes, [28, 35, 40]);
  inst.start(5);
  assert.equal(played.at(-1).reason, 'start');
  host.playing = false; emit(H('chord', 4, [4, 6, 7, 9, 11, 0, 2], 7, 6));
  assert.equal(played.at(-1).reason, 'start', 'silent while the engine is stopped');
  inst.stop(); inst.dispose();
});
