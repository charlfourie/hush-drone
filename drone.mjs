/**
 * Hush Drone: a heavy, physically modelled drone guitar that plays along with Hush Engine.
 *
 *   import { create } from 'hush-engine';
 *   import { drone } from './drone.mjs';
 *   const hush = create({ plugins: [drone()] });
 *   button.onclick = () => hush.start();
 *
 * Hush writes the chords; Drone plays each one as a slow power chord on six modelled strings,
 * through two overdriven amps, long tape echoes and a big room. It listens to the engine's
 * 'harmony' event (Hush Engine 1.3+), so it is always in key and the engine knows nothing about it.
 *
 * Its parameters (all 0–1) can be set per place, { plugins: { guitar: { drive: 0.9 } } }, or by
 * hand, hush.setParams('guitar', { howl: 0.5 }). Its level is hush.setMix({ guitar: 0.8 }).
 */
export const PARAMS = {
  drive:  { value: 0.7,  min: 0, max: 1, label: 'Distortion', hint: 'From a dirty amp to a wall of fuzz' },
  howl:   { value: 0.22, min: 0, max: 1, label: 'Howl', hint: 'The amp feeds back into the strings' },
  detune: { value: 0.35, min: 0, max: 1, label: 'Beating', hint: 'Two guitars pulled slightly apart' },
  dark:   { value: 0.55, min: 0, max: 1, label: 'Darkness', hint: 'Rolls the top off the speakers' },
  echo:   { value: 0.5,  min: 0, max: 1, label: 'Echo', hint: 'Long tape delays that smear together' },
  room:   { value: 0.5,  min: 0, max: 1, label: 'Room', hint: 'From a garage to a dead ship’s hold' },
};

const GUITAR_URL = new URL('./guitar.js', import.meta.url);

/**
 * A power chord on a chord root (pitch class), low enough to feel: the root between C♯1 and C2,
 * its fifth if the fifth is in key, otherwise the octave, and the octave on top.
 */
export function powerChord(root, scale, low = 25) {
  const r = low + (((root - low) % 12) + 12) % 12;
  return [r, scale.includes((r + 7) % 12) ? r + 7 : r + 12, r + 12];
}

/**
 * The plug-in. options:
 *   id       its name in the engine (default 'guitar'; 'drone' is taken by Hush's own drone layer)
 *   gain     how loud it sits against Hush, before the engine's mix (default 0.15: a little in front of Hush's own layers)
 *   low      the lowest root, as a MIDI note (default 25, C♯1)
 *   onPlay   called with { notes, time, reason } for every chord it strikes
 *   worklet  false to skip the AudioWorklet and use the main-thread fallback
 *   params   starting parameters, as PARAMS
 */
export function drone(options = {}) {
  const params = {};
  for (const [k, d] of Object.entries(PARAMS)) params[k] = { ...d, value: options.params?.[k] ?? d.value };
  return {
    id: options.id ?? 'guitar',
    name: 'Hush Drone',
    params,
    async setup(host) {
      const ctx = host.context;
      const voice = await makeVoice(ctx, Math.floor(host.random() * 2 ** 32), options.worklet !== false);
      const trim = ctx.createGain(); trim.gain.value = options.gain ?? 0.15;
      voice.node.connect(trim); trim.connect(host.output);
      voice.set(host.params);
      const low = options.low ?? 25;
      let held = null;
      const strike = (h, time, vel, reason) => {
        held = powerChord(h.chord.root, h.key.scale, low);
        voice.play(held, time, vel);
        options.onPlay?.({ notes: held.slice(), time, reason });
      };
      host.on('harmony', (h) => {
        if (!host.playing) return;
        if (h.reason === 'chord') strike(h, h.time, 1, 'chord');
        // a key step can take a note of the chord out of key: strike again, softer, on what's left
        else if (h.reason === 'key' && held && held.some((m) => !h.key.scale.includes(m % 12))) strike(h, h.time, 0.8, 'key');
      });
      return {
        set: (changes) => voice.set(changes),
        // on start, and when it loads into music already playing, it comes in on the chord sounding
        start: (time) => { if (host.harmony) strike(host.harmony, time + 0.05, 1, 'start'); },
        stop: () => { voice.stop(); held = null; },
        dispose: () => { voice.stop(); try { voice.node.disconnect(); trim.disconnect(); } catch (e) { /* gone */ } },
        /** Strike the current chord again, e.g. from a button. */
        strike: (vel = 1) => { if (host.harmony) strike(host.harmony, ctx.currentTime + 0.02, vel, 'manual'); },
        get held() { return held && held.slice(); },
      };
    },
  };
}

// The sound runs on the audio thread as an AudioWorklet where it can, from the file or, if a page
// refuses that, from a blob of it; otherwise on the main thread through a ScriptProcessor.
async function makeVoice(ctx, seed, worklet) {
  if (worklet && ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
    const node = () => {
      const n = new AudioWorkletNode(ctx, 'drone-guitar', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { seed } });
      return { node: n, set: (p) => n.port.postMessage({ set: p }), play: (play, time, vel) => n.port.postMessage({ play, time, vel }), stop: () => n.port.postMessage({ stop: 1 }) };
    };
    try { await ctx.audioWorklet.addModule(GUITAR_URL); return node(); } catch (e) { /* try a blob */ }
    try {
      const src = await (await fetch(GUITAR_URL)).text();
      const u = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(u); return node();
    } catch (e) { /* fall back */ }
  }
  if (!globalThis.DroneGuitar) await import(GUITAR_URL.href);
  const g = new globalThis.DroneGuitar.Guitar(ctx.sampleRate, seed);
  if (typeof ctx.createScriptProcessor !== 'function') throw new Error('Hush Drone needs AudioWorklet or ScriptProcessor.');
  const n = ctx.createScriptProcessor(4096, 0, 2);
  n.onaudioprocess = (e) => g.process(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1), e.playbackTime);
  return { node: n, set: (p) => g.set(p), play: (a, b, c) => g.play(a, b, c), stop: () => g.stop() };
}

export default drone;
