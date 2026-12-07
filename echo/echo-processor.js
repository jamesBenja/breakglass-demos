// Breakglass Echo: a modelled tape echo (AudioWorklet).
// The tape is a real loop of "cells" (one cell per sample at normal speed). The tape moves past three heads:
// ERASE, RECORD (slides on a rail: that is the delay time) and PLAY. Because the model moves tape, not a delay
// index, anything that changes tape speed (wow, flutter, a finger on the tape) bends the pitch the way real tape does,
// and material recorded while the tape was slowed plays back faster later.
// Echo mode: erase on, playback fed back to the record head (Repeats). Above about 9 the loop runs away and the
// record saturation holds it. Sound on sound: erase off, the loop keeps what is on it and new sound is added on top.

const LOOP_SEC = 4.5, NB = 512;

function biquad() { return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, z1: 0, z2: 0 }; }
function setLP(f, fc, q, sr) {
  const w = 2 * Math.PI * fc / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
  f.b0 = (1 - c) / 2 / a0; f.b1 = (1 - c) / a0; f.b2 = f.b0; f.a1 = -2 * c / a0; f.a2 = (1 - al) / a0;
}
function setPeak(f, fc, q, db, sr) {
  const A = Math.pow(10, db / 40), w = 2 * Math.PI * fc / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al / A;
  f.b0 = (1 + al * A) / a0; f.b1 = -2 * c / a0; f.b2 = (1 - al * A) / a0; f.a1 = -2 * c / a0; f.a2 = (1 - al / A) / a0;
}
function run(f, x) { const y = f.b0 * x + f.z1; f.z1 = f.b1 * x - f.a1 * y + f.z2; f.z2 = f.b2 * x - f.a2 * y; return y; }

class EchoProc extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = (this.sr = sampleRate);
    this.N = Math.round(sr * LOOP_SEC);
    this.tape = new Float32Array(this.N);
    this.bins = new Float32Array(NB); this.bs = this.N / NB; this.curBin = -1; this.curMax = 0;
    this.tgt = { time: 0.3, repeats: 0.45, rec: 0.5, echo: 0.5, wear: 0.3, sos: 0, dry: 0, inGain: 1, outGain: 1 };
    this.cur = { ...this.tgt };
    this.D = this.tgt.time * sr;                 // record head distance from play head, in cells
    this.pos = 0; this.prevRec = this.D; this.xPrev = 0;
    this.spd = 1; this.grip = 0; this.gripT = 0; this.ratio = 1; this.ratioT = 1;
    this.t = 0; this.seed = 11; this.wowN = 0; this.wowN2 = 0; this.jit = 0; this.jit2 = 0;
    this.drop = 1; this.dropT = 1; this.dropLeft = 0;
    this.emph = 0; this.gap = 0; this.fb = 0; this.hp = { x: 0, y: 0 }; this.dc = { x: 0, y: 0 };
    this.bump = biquad(); this.lp = biquad(); this.lp2 = biquad(); this.wearSet = -1;
    this.inPk = 0; this.outPk = 0; this.lim = 0; this.frames = 0; this.recE = 0; this.outE = 0; this.peak = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'params') Object.assign(this.tgt, m.p);
      else if (m.type === 'touch') { this.gripT = m.g; this.ratioT = m.r; }
      else if (m.type === 'clear') { this.tape.fill(0); this.bins.fill(0); }
    };
  }
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647 * 2 - 1; }
  cell(i) { const N = this.N; i %= N; if (i < 0) i += N; return this.tape[i]; }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const oL = out[0], oR = out[1] || out[0], n = oL.length, sr = this.sr, N = this.N, tape = this.tape;
    const iL = inp && inp[0] ? inp[0] : null, iR = inp && inp[1] ? inp[1] : iL;
    const c = this.cur, t = this.tgt, rel = Math.exp(-1 / (0.12 * sr));
    // per block: smooth slow params and set the playback tone (tone loss grows with wear)
    c.wear += (t.wear - c.wear) * 0.08;
    if (Math.abs(c.wear - this.wearSet) > 0.002) {
      this.wearSet = c.wear;
      setPeak(this.bump, 105, 0.9, 2.5 + c.wear * 1.5, sr);        // playback head bump
      const fc = 9000 - 5600 * c.wear;                              // worn tape and heads lose the top
      setLP(this.lp, fc, 0.62, sr); setLP(this.lp2, fc * 1.35, 0.55, sr);
    }
    const w = c.wear, TAU = 2 * Math.PI;
    for (let s = 0; s < n; s++) {
      c.repeats += (t.repeats - c.repeats) * 0.002; c.rec += (t.rec - c.rec) * 0.002;
      c.echo += (t.echo - c.echo) * 0.002; c.sos += (t.sos - c.sos) * 0.002; c.dry += (t.dry - c.dry) * 0.004;
      c.inGain += (t.inGain - c.inGain) * 0.002; c.outGain += (t.outGain - c.outGain) * 0.002;
      const dl = (iL ? iL[s] : 0) * c.inGain, dr = (iR ? iR[s] : 0) * c.inGain, mono = (dl + dr) * 0.5;
      const ia = Math.max(Math.abs(dl), Math.abs(dr)); if (ia > this.inPk) this.inPk = ia;   // IN meter: after input gain

      // ---- tape speed: wow, flutter, and the finger ----
      this.t += 1 / sr; const tt = this.t;
      this.wowN += 0.00012 * (this.rnd() - this.wowN); this.wowN2 += 0.00012 * (this.wowN - this.wowN2);
      this.jit += 0.0025 * (this.rnd() - this.jit); this.jit2 += 0.0025 * (this.jit - this.jit2);
      const wow = 0.0045 * Math.sin(TAU * 0.55 * tt) + 0.0022 * Math.sin(TAU * 1.27 * tt + 1.3) + 0.09 * this.wowN2;
      const flut = 0.0013 * Math.sin(TAU * 9.3 * tt) + 0.0007 * Math.sin(TAU * 4.15 * tt + 0.4);
      const free = 1 + (w * 0.25 + w * w * 0.9) * wow + (0.15 + w) * flut;
      this.grip += (this.gripT - this.grip) * (this.gripT > this.grip ? 0.0015 : 0.0004); // finger lands fast, tape recovers slower
      this.ratio += (this.ratioT - this.ratio) * 0.002;
      const g = this.grip;
      let spd = free * (1 - g) + g * this.ratio + g * 1.4 * this.jit2;               // finger friction + skin chatter
      spd = Math.max(0.25, Math.min(1.8, spd)); this.spd = spd;

      // ---- record head slides on its rail (mechanical, so moving it bends pitch like the real thing) ----
      const tD = t.time * sr;
      let dD = (tD - this.D) * 0.0004; const mx = 0.3 * spd; dD = Math.max(-mx, Math.min(mx, dD));
      this.D += dD;

      // ---- playback: read at the play head, then the head and tape colour ----
      const pp = this.pos, i0 = Math.floor(pp), fr = pp - i0;
      const y0 = this.cell(i0 - 1), y1 = this.cell(i0), y2 = this.cell(i0 + 1), y3 = this.cell(i0 + 2);
      const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
      let r = ((c3 * fr + c2) * fr + c1) * fr + y1;
      r *= spd > 1 ? 1 : 0.6 + 0.4 * spd;                                 // slower tape, a little less flux at the head
      r = run(this.lp2, run(this.lp, run(this.bump, r)));
      const hx = r; this.hp.y = 0.996 * (this.hp.y + hx - this.hp.x); this.hp.x = hx; r = this.hp.y;
      // dropouts on worn tape: short soft dips, never noise
      if (this.dropLeft > 0) { if (--this.dropLeft === 0) this.dropT = 1; }
      else if (w > 0.05 && Math.random() < w * w * 1.2 / sr) { this.dropT = 1 - (0.25 + Math.random() * 0.45) * w; this.dropLeft = (0.03 + Math.random() * 0.09) * sr; }
      this.drop += (this.dropT - this.drop) * 0.003; r *= this.drop;

      // ---- record: preamp gain, feedback, tape saturation ----
      const recG = Math.pow(10, (-12 + 26 * c.rec) / 20);
      const fbG = (1 - c.sos) * c.repeats * 0.92;
      const x = mono * recG + this.fb * fbG;
      this.recE += x * x;
      this.emph += 0.25 * (x - this.emph);
      const xe = x + 0.5 * (x - this.emph);                                 // record pre-emphasis
      let sat = Math.tanh(xe * 1.15 + 0.06) - 0.0599;                       // slightly asymmetric, like tape
      sat = sat / 1.15;
      this.dc.y = 0.9995 * (this.dc.y + sat - this.dc.x); this.dc.x = sat; sat = this.dc.y;
      const gc = 1 - Math.exp(-TAU * Math.min(17000, 15000 * spd) / sr);  // head gap loss scales with tape speed
      this.gap += gc * (sat - this.gap); const xNow = this.gap;
      this.fb = r;

      // ---- write: every cell the record head passes gets magnetised ----
      const curRec = this.pos + this.D, keep = c.sos * (0.55 + 0.43 * c.repeats);
      let a = this.prevRec; if (curRec - a > 6) a = curRec - 6;
      if (curRec > a) {
        const k0 = Math.floor(a) + 1, k1 = Math.floor(curRec), span = curRec - a;
        for (let k = k0; k <= k1; k++) {
          const f = (k - a) / span, v = this.xPrev + (xNow - this.xPrev) * f;
          let idx = k % N; if (idx < 0) idx += N;
          let nv = keep > 0.001 ? tape[idx] * keep + v : v;
          if (nv > 1.2 || nv < -1.2) nv = Math.tanh(nv / 1.2) * 1.2;
          tape[idx] = nv;
          const b = (idx / this.bs) | 0;
          if (b !== this.curBin) {
            if (this.curBin >= 0) this.bins[this.curBin] = keep > 0.001 ? Math.max(this.bins[this.curBin] * keep, this.curMax) : this.curMax;
            this.curBin = b; this.curMax = 0;
          }
          const av = nv < 0 ? -nv : nv; if (av > this.curMax) this.curMax = av;
        }
      }
      this.prevRec = curRec; this.xPrev = xNow;
      this.pos += spd;
      if (this.pos >= N) { this.pos -= N; this.prevRec -= N; }

      // ---- mix: dry passes through, the echo is added ----
      const e = r * c.echo * 1.5;
      let L = dl + e, R = dr + e;
      L = L * (1 - c.dry) + dl * c.dry; R = R * (1 - c.dry) + dr * c.dry;
      const pk = Math.max(Math.abs(L), Math.abs(R));
      this.lim = pk > this.lim ? pk : this.lim * rel + pk * (1 - rel);
      const gl = this.lim > 0.85 ? 0.85 / this.lim : 1;
      L = Math.tanh(L * gl * 1.1) / 1.1 * c.outGain; R = Math.tanh(R * gl * 1.1) / 1.1 * c.outGain;  // output gain is the very last step
      oL[s] = L; if (oR !== oL) oR[s] = R;
      const oa = Math.max(Math.abs(L), Math.abs(R)); if (oa > this.outPk) this.outPk = oa;  // OUT meter: the final output
      this.outE += (L * L + R * R) * 0.5; if (pk > this.peak) this.peak = pk;
    }
    this.frames += n;
    if (this.frames >= 1024) {
      this.port.postMessage({ type: 'm', pos: this.pos, N, D: this.D, spd: this.spd, sr, bins: this.bins.slice(),
        rec: Math.sqrt(this.recE / this.frames), rms: Math.sqrt(this.outE / this.frames), peak: this.peak, inPeak: this.inPk, outPeak: this.outPk });
      this.inPk = 0; this.outPk = 0;
      this.frames = 0; this.recE = 0; this.outE = 0; this.peak = 0;
    }
    return true;
  }
}
registerProcessor('tape-echo', EchoProc);
