// Breakglass Spring: stand-in spring reverb (AudioWorklet), modelled loosely on Breakglass's BX20.
// Two channels like the real unit: A = LONG (up to about 9 s, dirty), B = SHORT (1 to 4 s).
// Stereo mode: left in -> Long -> left out, right in -> Short -> right out.
// Dual mono mode: the mono input feeds both, balanced Long <-> Short, both out in the centre.
// Each channel = two springs; each spring = a chain of first-order allpasses (dispersion, the "boing")
// inside a delay loop with damping, a saturating feedback path (grit) and a little rattle noise.
// The captured BX20 impulse responses replace the tanks later; controls and UI stay.

const N_AP = 44;
// Three springs per channel at unrelated lengths: denser, smoother tails with less flutter.
const TANKS = [
  [{ d: 0.0417, a: 0.55, mod: 0.0025 }, { d: 0.0473, a: 0.52, mod: 0.002 }, { d: 0.0529, a: 0.57, mod: 0.0022 }], // A: LONG
  [{ d: 0.0331, a: 0.55, mod: 0.002 }, { d: 0.0363, a: 0.58, mod: 0.0018 }, { d: 0.0397, a: 0.53, mod: 0.002 }],  // B: SHORT
];
const NS = 3;

class SpringProc extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = (this.sr = sampleRate);
    this.tgt = { inGain: 1, outGain: 1, amount: 0.55, decayA: 5, decayB: 2, tone: 0.5, push: 0.3, dry: 0, dual: 0, bal: 0.5 };
    this.cur = { ...this.tgt };
    this.tanks = TANKS.map((t, ti) => t.map((s, si) => ({
      a: s.a, d: s.d * sr, mod: s.mod, x1: new Float32Array(N_AP), y1: new Float32Array(N_AP),
      buf: new Float32Array(Math.ceil(sr * 0.1)), w: 0, lp: 0, lp2: 0, fb: 0, ph: ti * 1.7 + si * 0.9,
    })));
    this.hp = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
    this.warm = [{ a: 0, b: 0, lo: 0 }, { a: 0, b: 0, lo: 0 }]; // output tone: 2-pole low-pass + low-mid body
    this.kick = 0; this.kickT = 0; this.seed = 9;
    this.lim = 0; this.snap = [new Float32Array(1024), new Float32Array(1024)]; this.si = 0;
    this.en = [0, 0]; this.frames = 0; this.peak = 0; this.inPeak = 0; this.outE = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'params') Object.assign(this.tgt, m.p);
      else if (m.type === 'kick') { this.kick = Math.min(1.5, 0.6 + (m.v || 1)); this.kickT = 0; }
    };
  }
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647 * 2 - 1; }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const oL = out[0], oR = out[1] || out[0], n = oL.length, sr = this.sr;
    const iL = inp && inp[0] ? inp[0] : null, iR = inp && inp[1] ? inp[1] : iL;
    const c = this.cur, t = this.tgt, rel = Math.exp(-1 / (0.12 * sr));
    for (let s = 0; s < n; s++) {
      c.amount += (t.amount - c.amount) * 0.0015; c.tone += (t.tone - c.tone) * 0.0015;
      c.push += (t.push - c.push) * 0.0015; c.bal += (t.bal - c.bal) * 0.0015;
      c.decayA += (t.decayA - c.decayA) * 0.0008; c.decayB += (t.decayB - c.decayB) * 0.0008;
      c.inGain += (t.inGain - c.inGain) * 0.0015; c.outGain += (t.outGain - c.outGain) * 0.0015;
      c.dry += (t.dry - c.dry) * 0.004; c.dual += (t.dual - c.dual) * 0.002;
      const dl = (iL ? iL[s] : 0) * c.inGain, dr = (iR ? iR[s] : 0) * c.inGain, mono = (dl + dr) * 0.5;
      { const ip = Math.max(Math.abs(dl), Math.abs(dr)); if (ip > this.inPeak) this.inPeak = ip; } // input meter: after IN gain
      let k = 0;
      if (this.kick > 0.001) {
        const tt = this.kickT++ / sr;
        k = (Math.sin(2 * Math.PI * 55 * tt) * Math.exp(-tt * 18) + this.rnd() * Math.exp(-tt * 60)) * this.kick * 2;
        if (tt > 0.4) this.kick = 0;
      }
      // routing: stereo (L->A, R->B) crossfades to dual mono (mono -> A and B, balanced)
      const ga = Math.cos(c.bal * Math.PI / 2) * 1.41, gb = Math.sin(c.bal * Math.PI / 2) * 1.41;
      const in0 = dl * (1 - c.dual) + mono * ga * c.dual, in1 = dr * (1 - c.dual) + mono * gb * c.dual;
      const g = 1 + c.push * 9, gn = Math.pow(g, 0.7);
      const damp = 0.2 + 0.35 * c.tone;                                  // in-loop damping: highs fade first, like a real tank
      const wc = 1 - Math.exp(-2 * Math.PI * (1800 + 4700 * c.tone) / sr); // output roll-off 1.8 to 6.5 kHz
      let w0 = 0, w1 = 0;
      for (let ch = 0; ch < 2; ch++) {
        let x = (ch ? in1 : in0) + k * (ch ? 0.8 : 1);
        x = Math.tanh(x * g) / gn;
        const h = this.hp[ch]; const y = 0.993 * (h.y + x - h.x); h.x = x; h.y = y;
        const tank = this.tanks[ch], dec = ch ? c.decayB : c.decayA;
        const gr = ch ? 0.1 + c.push * 0.5 : 0.2 + c.push * 1.2;        // gentle saturation, a bit more on the long channel
        let wsum = 0;
        for (let q = 0; q < NS; q++) {
          const sp = tank[q];
          let v = y * 0.6 + sp.fb;
          const a = sp.a, x1 = sp.x1, y1 = sp.y1;
          for (let i = 0; i < N_AP; i++) { const o = a * v + x1[i] - a * y1[i]; x1[i] = v; y1[i] = o; v = o; }
          const len = sp.buf.length;
          sp.buf[sp.w] = v;
          sp.ph += (0.5 + q * 0.23) / sr;
          const dly = sp.d * (1 + sp.mod * Math.sin(2 * Math.PI * sp.ph));
          let rp = sp.w - dly; while (rp < 0) rp += len;
          const i0 = rp | 0, fr = rp - i0, r = sp.buf[i0] * (1 - fr) + sp.buf[(i0 + 1) % len] * fr;
          sp.w = (sp.w + 1) % len;
          const dmp = Math.min(0.92, damp + 0.3 * Math.min(1, dec / 24)); // long settings lose less per trip, so they really ring
          sp.lp += dmp * (r - sp.lp); sp.lp2 += (dmp + 0.05) * (sp.lp - sp.lp2);
          const fbg = Math.pow(10, -3 * (sp.d / sr) / dec);
          sp.fb = Math.tanh(sp.lp2 * fbg * (1 + gr)) / (1 + gr);          // soft saturation in the loop, no noise
          wsum += sp.lp2;
        }
        const wm = this.warm[ch]; wsum *= 0.75;
        wm.a += wc * (wsum - wm.a); wm.b += wc * (wm.a - wm.b);               // rounded highs
        wm.lo += 0.012 * (wm.b - wm.lo);                                       // extra body around 100 to 300 Hz
        const o = wm.b * 0.9 + wm.lo * 0.6;
        if (ch) w1 = o; else w0 = o;
      }
      const wg = c.amount * 1.1, dg = 1 - c.amount * 0.45;
      // stereo: Long left, Short right. Dual mono: both centred.
      const wl = w0 * (1 - c.dual * 0.5) + w1 * c.dual * 0.5, wr = w1 * (1 - c.dual * 0.5) + w0 * c.dual * 0.5;
      let L = dl * dg + wl * wg, R = dr * dg + wr * wg;
      L = L * (1 - c.dry) + dl * c.dry; R = R * (1 - c.dry) + dr * c.dry;
      const pk = Math.max(Math.abs(L), Math.abs(R));
      this.lim = pk > this.lim ? pk : this.lim * rel + pk * (1 - rel);
      const gl = this.lim > 0.8 ? 0.8 / this.lim : 1;
      L = Math.tanh(L * gl * 1.1) / 1.1; R = Math.tanh(R * gl * 1.1) / 1.1;
      L *= c.outGain; R *= c.outGain;
      oL[s] = L; if (oR !== oL) oR[s] = R; this.outE += (L * L + R * R) * 0.5;
      const v0 = w0 * (1 - c.dry), v1 = w1 * (1 - c.dry);
      this.snap[0][this.si] = v0; this.snap[1][this.si] = v1; this.en[0] += v0 * v0; this.en[1] += v1 * v1;
      this.si = (this.si + 1) & 1023;
      const op = Math.max(Math.abs(L), Math.abs(R)); if (op > this.peak) this.peak = op;
    }
    this.frames += n;
    if (this.frames >= 1024) {
      const pts = [new Float32Array(128), new Float32Array(128)];
      for (let ch = 0; ch < 2; ch++) for (let i = 0; i < 128; i++) pts[ch][i] = this.snap[ch][(this.si + i * 8) & 1023];
      this.port.postMessage({ type: 'meter', pts, energy: this.en.map((e) => Math.sqrt(e / this.frames)), peak: this.peak, inPeak: this.inPeak, rms: Math.sqrt(this.outE / this.frames) });
      this.frames = 0; this.en = [0, 0]; this.peak = 0; this.inPeak = 0; this.outE = 0;
    }
    return true;
  }
}
registerProcessor('spring', SpringProc);
