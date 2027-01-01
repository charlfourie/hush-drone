# Hush Drone

A heavy, physically modelled drone guitar that plays along with [Hush Engine](https://github.com/charlfourie/hush-engine). It's the first Hush plug-in.

Hush writes the chords. Drone plays each one as a slow power chord on six modelled strings, which go through two overdriven amps, long tape echoes and a big room. It uses no samples: every sound is made as it plays. Drone listens to the engine's `harmony` event, so it always stays in key, and the engine knows nothing about it.

**Play it:** open `index.html` from a local server (for example `npx serve`). Start with your volume low, and use headphones or real speakers. The lowest strings sit between 35 and 65 Hz, which laptops and phones can't play.

## In your own project

```js
import { create } from 'hush-engine';            // 1.3 or later
import { drone } from 'hush-drone';               // or './drone.mjs'

const hush = create({
  places: {
    hold: { root: 'A', mode: 'aeolian', tempo: 34, plugins: { guitar: { drive: 0.9, howl: 0.5 } } },
    deck: { root: 'D', mode: 'dorian', plugins: { guitar: false } },   // no guitar here
  },
  plugins: [drone()],
});
button.onclick = () => hush.start();

hush.setParams('guitar', { echo: 0.8 });   // by hand; null hands it back to the place
hush.setMix({ guitar: 0.8 });               // its level, like any Hush layer
```

Its id in the engine is `guitar`, because `drone` is already the name of Hush's own drone layer.

| Parameter | 0 → 1 |
|---|---|
| `drive` | From a dirty amp to a wall of fuzz |
| `howl` | The amp feeds back into the strings |
| `detune` | Two guitars pulled slightly apart, so they beat |
| `dark` | Rolls the top off the speakers |
| `echo` | Long tape delays that smear together |
| `room` | From a garage to a dead ship's hold |

`drone(options)`:

- `gain`: how loud it sits against Hush. The default is 0.15, a little in front of Hush's own layers; the page uses 0.5.
- `low`: the lowest root, as a MIDI note. The default is 25 (C♯1).
- `onPlay({ notes, time, reason })`: called for every chord it strikes.
- `worklet: false`: use the main-thread fallback instead of the AudioWorklet.
- `params`: starting values.

The instance, from `await hush.use('guitar')`, also has `strike(velocity)` and `held`.

## How it plays

- On each chord it strikes the chord's root between C♯1 and C2, adds the fifth if the fifth is in key (otherwise the octave), and puts the octave on top.
- When a key step takes one of its notes out of key, it strikes again, softer, on what's left.
- When the music starts, or when it loads into music that's already playing, it comes in on the chord that's sounding.

The sound (`guitar.js`) runs on the audio thread as an AudioWorklet. Each string is a delay loop with a tuned loss filter, plucked by a filtered noise burst. Held strings sustain at a steady level, the way feedback keeps a real guitar ringing. Six strings ring at once: the power chord played twice, slightly detuned left and right. They share two 4× oversampled saturating amp stages, a speaker cabinet, a cross-fed tape echo with wow, and an eight-line feedback-delay room. `howl` sends the amp's output back into the strings through a band-pass that wanders between the 2nd and 6th harmonics.

## Development

The page is `index.html`; `strings.mjs` draws its six strings in dots from the notes held and the guitar's settings. The look is the Hush family's: near black, dots, [Jost](fonts/LICENSE.txt), and yellow only for what's ringing.

`npm test` checks the tuning (A2 within 15 cents), that the output never clips at full settings, and how the plug-in follows chords and key steps.

Part of the Hush family, alongside [Hush Engine](https://github.com/charlfourie/hush-engine) and [Hush Studio](https://studio.charl.space). Free and MIT licensed. It's an instrument for musicians, not a replacement for them.
