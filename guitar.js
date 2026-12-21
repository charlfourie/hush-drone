/* Hush Drone: the sound. A physically modelled guitar, the first Hush Engine plug-in (drone.mjs plugs it in).
   Each string is a delay loop. Six ring at once: a power chord, played twice, slightly detuned
   (left and right). They share two saturating amp stages, a speaker cabinet, tape echo and a room.
   "Howl" feeds the amp back into the strings, the way standing near a loud amp does.
   Runs as an AudioWorklet, as a ScriptProcessor fallback, or in Node. No dependencies. */
(function (root) {
  const TAU = Math.PI * 2;
  const DEFAULTS = { drive: 0.7, howl: 0.22, detune: 0.35, dark: 0.55, echo: 0.5, room: 0.5, level: 1 };

  class Str {
    constructor(sr) { this.sr = sr; this.buf = new Float32Array(16384); this.w = 0; this.on = false; this.env = 0; this.lp = 0; this.hx = 0; this.hy = 0; }
    pluck(freq, vel, delay, rnd) {
      const { sr } = this;
      this.buf.fill(0); this.lp = this.hx = this.hy = this.env = 0;
      this.f = freq; this.on = true; this.held = true; this.wait = Math.round(delay * sr); this.vel = vel;
      this.b = 0.32;                                   // loss at the bridge: higher is duller
      this.hp = Math.exp(-TAU * 1.5 / sr);               // keeps the loop free of DC
      const w = TAU * freq / sr;
      const lead = Math.atan2(1.5, freq);                // phase the DC blocker adds, tuned out here
      const lag = Math.atan2(this.b * Math.sin(w), 1 - this.b * Math.cos(w));
      this.p = (TAU + lead - lag) / w - 1;
      this.per = sr / freq;
      this.n = 0; this.len = Math.round(this.per);
      this.pick = Math.round(this.per * 0.17); this.ex = new Float32Array(this.len);
      let s = 0, mean = 0;
      for (let i = 0; i < this.len; i++) { s += 0.35 * ((rnd() * 2 - 1) - s); this.ex[i] = s; mean += s; }
      mean /= this.len; for (let i = 0; i < this.len; i++) this.ex[i] -= mean;
      this.setDecay(14);
    }
    setDecay(t60) { this.g = Math.pow(10, -3 * this.per / (this.sr * t60)); }
    release() { this.held = false; this.setDecay(1.4); }
    tick(fb, detune) {
      if (this.wait > 0) { this.wait--; return 0; }
      let r = this.w - this.p * detune; while (r < 0) r += 16384;
      const i = r | 0, k = r - i, B = this.buf;
      let x = B[i & 16383] * (1 - k) + B[(i + 1) & 16383] * k;
      this.lp = x = (1 - this.b) * x + this.b * this.lp;
      const y = this.hp * (this.hy + x - this.hx); this.hx = x; this.hy = y;
      this.env += 0.0002 * (Math.abs(y) - this.env);
      let g = this.g;
      if (this.held) { g += (0.11 - this.env) * 0.12; if (g > 1.008) g = 1.008; if (g < 0.97) g = 0.97; }
      let e = 0;
      if (this.n < this.len + this.pick) {
        if (this.n < this.len) e += this.ex[this.n];
        if (this.n >= this.pick) e -= 0.8 * this.ex[this.n - this.pick];
        this.n++; e *= this.vel;
      }
      let o = y * g + e + (this.held ? fb : 0);
      if (o > 0.6 || o < -0.6) o = 0.6 * Math.tanh(o / 0.6);
      B[this.w] = o; this.w = (this.w + 1) & 16383;
      if (!this.held && this.env < 1e-5) this.on = false;
      return y;
    }
  }

  class Biquad {
    constructor() { this.a = this.b = 0; this.c = [1, 0, 0, 0, 0]; }
    set(type, f, q, db, sr) {
      const w = TAU * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), A = Math.pow(10, (db || 0) / 40);
      let b0, b1, b2, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
      if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; }
      else if (type === 'hp') { b1 = -(1 + c); b0 = b2 = -b1 / 2; }
      else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; }
      else { b0 = 1 + al * A; b1 = a1; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
      this.c = [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]; return this;
    }
    run(x) { const c = this.c, y = c[0] * x + this.a; this.a = c[1] * x - c[3] * y + this.b; this.b = c[2] * x - c[4] * y; return y; }
  }

  class Amp {
    constructor(sr) {
      this.sr = sr; this.x0 = 0; this.tight = new Biquad().set('hp', 45, 0.7, 0, sr);
      this.d1 = new Biquad().set('lp', 9000, 0.54, 0, sr * 4); this.d2 = new Biquad().set('lp', 9000, 1.31, 0, sr * 4);
      this.mid = 0; this.midk = 1 - Math.exp(-TAU * 4500 / (sr * 4));
      this.body = new Biquad().set('pk', 105, 0.9, 5, sr); this.scoop = new Biquad().set('pk', 480, 0.8, -4, sr);
      this.c1 = new Biquad(); this.c2 = new Biquad(); this.rum = new Biquad().set('hp', 32, 0.7, 0, sr); this.sub = new Biquad().set('lp', 110, 0.7, 0, sr);
    }
    tone(dark) { const f = 5200 * Math.pow(0.16, dark); this.c1.set('lp', f, 0.54, 0, this.sr); this.c2.set('lp', f * 1.15, 1.1, 0, this.sr); }
    run(s, gain) {
      const x = this.tight.run(s) * gain, bias = 0.22, off = Math.tanh(bias); let y = 0;
      for (let i = 1; i <= 4; i++) {                   // 4x oversampled, so the fizz stays harmonic
        const u = this.x0 + (x - this.x0) * i / 4;
        const a = Math.tanh(u + bias) - off;
        this.mid += this.midk * (a - this.mid);
        y = this.d2.run(this.d1.run(Math.tanh(this.mid * 2.6)));
      }
      this.x0 = x;
      return this.rum.run(this.c2.run(this.c1.run(this.scoop.run(this.body.run(y)))) + this.sub.run(s) * 3.4);
    }
  }

  class Guitar {
    constructor(sr, seed = 7) {
      this.sr = sr; this.q = []; this.p = { ...DEFAULTS }; this.t = { ...DEFAULTS };
      let a = seed >>> 0; this.rnd = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      this.banks = [0, 1].map(() => Array.from({ length: 6 }, () => new Str(sr))); this.cur = 0;
      this.amps = [new Amp(sr), new Amp(sr)]; this.bp = [new Biquad(), new Biquad()]; this.fb = [0, 0];
      const n = 1 << Math.ceil(Math.log2(sr * 3)); this.mask = n - 1; this.dl = [new Float32Array(n), new Float32Array(n)]; this.dw = 0;
      this.dlp = [0, 0]; this.dhp = [0, 0];
      this.air = [new Float32Array(4096), new Float32Array(4096)];
      this.fd = [47.3, 53.9, 61.1, 68.7, 76.3, 85.9, 97.1, 109.7].map((ms) => ({ b: new Float32Array(Math.round(ms * sr / 1000)), i: 0, l: 0 }));
      this.rl = 0; this.clock = 0; this.freq = 40; this.fade = 1; this.gate = 1; this.ctl = 0;
    }
    /** notes: MIDI numbers for one power chord, low to high (up to three). time: audio seconds. */
    play(notes, time = 0, vel = 1) { this.q.push({ notes, time, vel }); this.q.sort((a, b) => a.time - b.time); }
    set(p) { Object.assign(this.t, p); }
    stop() { this.q.length = 0; for (const b of this.banks) for (const s of b) if (s.on) s.release(); }
    strike({ notes, vel }) {
      for (const s of this.banks[this.cur]) if (s.on) s.release();
      this.cur ^= 1; const B = this.banks[this.cur];
      notes.slice(0, 3).forEach((m, i) => {
        const f = 440 * Math.pow(2, (m - 69) / 12); if (!i) this.freq = f;
        for (let side = 0; side < 2; side++) B[i * 2 + side].pluck(f, vel * (0.75 + this.rnd() * 0.25), i * 0.045 + side * 0.018 + this.rnd() * 0.012, this.rnd);
      });
    }
    control(now) {                                     // every 64 samples
      const { p, t, sr } = this; for (const k in p) p[k] += (t[k] - p[k]) * 0.004;
      for (const a of this.amps) a.tone(p.dark);
      // the harmonic that howls wanders slowly between the 2nd and 6th
      for (let c = 0; c < 2; c++) this.bp[c].set('bp', this.freq * (4 + 2 * Math.sin(now * (0.071 + c * 0.013) + c)), 2.5, 0, sr);
      this.gain = Math.pow(2, 1 + p.drive * 7); this.trim = 0.34 - p.drive * 0.12;
      const c = p.detune * 11 / 1200;
      this.det = [Math.pow(2, c), Math.pow(2, -c)];
      const T = 1.5 + p.room * 13;
      this.fd.forEach((d) => { d.g = Math.pow(10, -3 * d.b.length / (sr * T)); });
    }
    process(L, R, now) {
      const { sr, p, mask, dl, air, fd, fb } = this, dt = 1 / sr;
      for (let n = 0; n < L.length; n++, now += dt) {
        if (this.ctl-- <= 0) { this.ctl = 63; this.control(now); }
        while (this.q.length && this.q[0].time <= now) this.strike(this.q.shift());
        const out = [0, 0], ai = this.dw & 4095;
        for (let c = 0; c < 2; c++) {
          let s = 0; const inj = fb[c] * p.howl * p.howl * 0.022;
          for (const B of this.banks) for (let i = c; i < 6; i += 2) if (B[i].on) s += B[i].tick(i < 2 ? inj * 0.4 : inj, this.det[c]) * (i < 2 ? 1.25 : i < 4 ? 0.6 : 0.45);
          const a = this.amps[c].run(s, this.gain);
          fb[c] = this.bp[c].run(air[c][(ai - ((0.0061 + c * 0.0023) * sr | 0)) & 4095]); air[c][ai] = a;
          out[c] = a * this.trim;
        }
        // tape echo: two long heads that cross-feed, darker each time round
        const wow = Math.sin(now * 2.9) * 0.0011 + Math.sin(now * 0.63) * 0.0024, e = [0, 0];
        for (let c = 0; c < 2; c++) {
          let r = this.dw - ((c ? 1.713 : 1.131) + wow * (c ? 1 : -1)) * sr; const i = Math.floor(r), k = r - i;
          const x = dl[c][i & mask] * (1 - k) + dl[c][(i + 1) & mask] * k;
          this.dlp[c] += 0.2 * (48000 / sr) * (x - this.dlp[c]); this.dhp[c] += 0.012 * (48000 / sr) * (this.dlp[c] - this.dhp[c]);
          e[c] = this.dlp[c] - this.dhp[c];
        }
        const fbk = p.echo * 0.82;
        dl[0][this.dw & mask] = Math.tanh(out[0] * p.echo + e[1] * fbk); dl[1][this.dw & mask] = Math.tanh(out[1] * p.echo + e[0] * fbk);
        this.dw++;
        // room: eight cross-coupled delays
        const inp = ((out[0] + e[0]) - this.rl) * 0.3; this.rl += 0.012 * ((out[0] + e[0]) - this.rl);
        const in2 = (out[1] + e[1]) * 0.25; let sum = 0;
        for (const d of fd) { const x = d.b[d.i]; d.l += 0.28 * (x - d.l); d.o = d.l * d.g; sum += d.o; }
        sum *= 0.25; let rl = 0, rr = 0;
        fd.forEach((d, i) => { d.b[d.i] = d.o - sum + (i & 1 ? in2 : inp); if (++d.i >= d.b.length) d.i = 0; if (i & 1) rr += d.o; else rl += d.o; });
        const wet = p.room * 0.55;
        L[n] = Math.tanh((out[0] + e[0] * 0.8 + rl * wet) * p.level); R[n] = Math.tanh((out[1] + e[1] * 0.8 + rr * wet) * p.level);
      }
    }
  }

  root.DroneGuitar = { Guitar, DEFAULTS };

  if (typeof registerProcessor === 'function') {
    registerProcessor('drone-guitar', class extends AudioWorkletProcessor {
      constructor(o) { super(); this.g = new Guitar(sampleRate, o?.processorOptions?.seed ?? 7); this.port.onmessage = ({ data: m }) => { if (m.play) this.g.play(m.play, m.time, m.vel); if (m.set) this.g.set(m.set); if (m.stop) this.g.stop(); }; }
      process(_, [o]) { this.g.process(o[0], o[1], currentTime); return true; }
    });
  }
})(globalThis);
