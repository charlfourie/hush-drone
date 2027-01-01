// The picture on the page: six strings of heavy dots, one for each string the guitar is holding.
// It is drawn from how the strings really ring. A power chord is a root, its fifth and its octave, whose
// waves fit 2, 3 and 4 times into the same length. Each is played twice, slightly out of tune, so the two
// strings of a pair beat against each other at the real speed. Distortion squares the wave off and fills it
// out; howl adds a higher harmonic that wanders, as it does in the amp.
const TAU = Math.PI * 2;
const clamp = (x) => Math.max(0, Math.min(1, x));
export const hertz = (note) => 440 * 2 ** ((note - 69) / 12);

/** How fast a pair of strings beats, in beats a second, for `detune` 0–1 (as guitar.js tunes them). */
export const beating = (note, detune) => hertz(note) * (2 ** (detune * 11 / 1200) - 2 ** (-detune * 11 / 1200));

/**
 * How far a string swings at one point, 0–1.
 *   row     0 (the lowest string) to 5; they come in pairs, left guitar then right
 *   x       where along the string, 0–1
 *   s       { notes, age, level, t, params }: what's held (MIDI), seconds since it was struck, loudness 0–1,
 *           seconds of movement, and the guitar's settings
 */
export function size(row, x, { notes, age, level, t, params }) {
  const pair = row >> 1, side = row & 1, note = notes[pair];
  const since = age - pair * 0.045 - side * 0.018;
  if (since < 0) return 0;
  const waves = 2 ** ((note - notes[0]) / 12) * 2;
  const drift = t * 0.3 * (side ? 1 : -1);
  let w = Math.sin(Math.PI * waves * x + drift);
  w += params.howl * 0.45 * Math.sin(Math.PI * waves * (4 + 2 * Math.sin(t * 0.071 + side)) * x + t * 0.9);
  const g = 0.6 + params.drive * 1.6;
  w = Math.tanh(Math.abs(w) * g) / Math.tanh(g);
  const beat = 1 - 0.3 * (0.5 - 0.5 * Math.cos(TAU * beating(note, params.detune) * t + side * Math.PI));
  const ring = clamp(since / 0.1) * (0.6 + 0.4 * Math.exp(-since / 5)) * (0.25 + 0.75 * level);
  return clamp(w * beat * ring);
}

/**
 * Draw all six, each three dots thick: the middle one is the string, and the two beside it open where it
 * swings widest. `lit` colours what's sounding; pass the same colour twice for a still picture.
 */
export function draw(g, w, h, s, ink, lit) {
  const p = h / 18, cols = Math.max(8, Math.round(w / p)), px = w / cols, unit = Math.min(px, p);
  g.clearRect(0, 0, w, h);
  const a = new Path2D(), b = new Path2D();
  for (let row = 0; row < 6; row++) for (let i = 0; i < cols; i++) {
    const v = size(row, (i + 0.5) / cols, s), x = (i + 0.5) * px;
    for (const k of [-1, 0, 1]) {
      const z = k ? clamp(v * 1.5 - 0.5) : v, r = unit * ((k ? 0.07 : 0.12) + (k ? 0.36 : 0.34) * z), y = h - (row * 3 + 1.5 + k) * p;
      const path = z > 0.22 ? b : a;
      path.moveTo(x + r, y); path.arc(x, y, r, 0, TAU);
    }
  }
  g.fillStyle = ink; g.fill(a); g.fillStyle = lit; g.fill(b);
}
