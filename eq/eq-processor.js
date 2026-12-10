// Breakglass Spectral Sonic EQ (AudioWorklet). Inspired by the channel EQ of Breakglass's Herzog-refurbished
// console: three stepped bands (LOW shelf, MID bell, HIGH shelf), +/-12 dB in 2 dB clicks, five frequencies each,
// a low cut, and the colour of a discrete class-A line amp (DRIVE). True stereo: both channels, same settings.
// The C++ engine (Source/EqEngine.h) is a sample-exact port of this file: change both together (tests/compare.sh).
//
// Messages in:  {type:'params', p:{...}, snap?}  keys: inGain, outGain (linear), lowG, midG, highG (dB),
//               lowF, midF, highF (index 0..4), lowOn, midOn, highOn (0/1), hpf (0 off, 1..3), drive (0..1), bypass (0/1),
//               lowShelf, highShelf (1 shelf, 0 peak; default 1)
// Messages out: {type:'meter', inPeak, peak, rms} about every 1024 samples.

// frequencies as engraved on the Breakglass console's EQ strips
const LOW_F = [50, 100, 200, 300, 400], MID_F = [500, 800, 1200, 1600, 2000], HIGH_F = [2500, 3500, 5000, 7500, 10000];
const HPF_F = [40, 40, 80, 160];
const SHELF_S = 0.7;

function shelf(c, sr, f, db, high) {
  const A = Math.pow(10, db / 40), w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, cs = Math.cos(w), sn = Math.sin(w);
  const al = sn / 2 * Math.sqrt((A + 1 / A) * (1 / SHELF_S - 1) + 2), sq = 2 * Math.sqrt(A) * al;
  let b0, b1, b2, a0, a1, a2;
  if (high) {
    b0 = A * ((A + 1) + (A - 1) * cs + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - sq);
    a0 = (A + 1) - (A - 1) * cs + sq; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - sq;
  } else {
    b0 = A * ((A + 1) - (A - 1) * cs + sq); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - sq);
    a0 = (A + 1) + (A - 1) * cs + sq; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - sq;
  }
  c[0] = b0 / a0; c[1] = b1 / a0; c[2] = b2 / a0; c[3] = a1 / a0; c[4] = a2 / a0;
}
// passive-style bell: broad when gentle, a little narrower as it is pushed
function bell(c, sr, f, db) {
  const A = Math.pow(10, db / 40), w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, cs = Math.cos(w), sn = Math.sin(w);
  const q = 0.45 + 0.025 * Math.abs(db), al = sn / (2 * q);
  const a0 = 1 + al / A;
  c[0] = (1 + al * A) / a0; c[1] = -2 * cs / a0; c[2] = (1 - al * A) / a0; c[3] = -2 * cs / a0; c[4] = (1 - al / A) / a0;
}
function highpass(c, sr, f) {
  const w = 2 * Math.PI * f / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
  c[0] = (1 + cs) / 2 / a0; c[1] = -(1 + cs) / a0; c[2] = (1 + cs) / 2 / a0; c[3] = -2 * cs / a0; c[4] = (1 - al) / a0;
}

class EqProc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sr = sampleRate;
    this.tgt = { inGain: 1, outGain: 1, lowG: 0, midG: 0, highG: 0, lowF: 2, midF: 2, highF: 3, lowOn: 1, midOn: 1, highOn: 1, hpf: 0, drive: 0.2, bypass: 0, lowShelf: 1, highShelf: 1 };
    this.t = {}; this.cur = {};
    this.applyTargets(); this.snap();
    this.co = [0, 1, 2, 3, 4, 5].map(() => new Float64Array(5));     // hpf, low shelf, low peak, mid, high shelf, high peak
    this.z = [0, 1].map(() => [0, 1, 2, 3, 4, 5].map(() => new Float64Array(2))); // [ch][filter][z1,z2]
    this.n = 0; this.frames = 0; this.peak = 0; this.inPeak = 0; this.e = 0;
    this.port.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'params') { Object.assign(this.tgt, m.p); this.applyTargets(); if (m.snap) this.snap(); }
    };
  }
  // targets in the units the smoothing runs in: dB, log2(Hz) and 0..1 amounts
  applyTargets() {
    const p = this.tgt, t = this.t, ix = (v) => Math.max(0, Math.min(4, Math.round(v)));
    t.inGain = p.inGain; t.outGain = p.outGain; t.drive = p.drive;
    t.lowG = p.lowG * (p.lowOn > 0.5 ? 1 : 0); t.midG = p.midG * (p.midOn > 0.5 ? 1 : 0); t.highG = p.highG * (p.highOn > 0.5 ? 1 : 0);
    t.lowF = Math.log2(LOW_F[ix(p.lowF)]); t.midF = Math.log2(MID_F[ix(p.midF)]); t.highF = Math.log2(HIGH_F[ix(p.highF)]);
    const h = Math.max(0, Math.min(3, Math.round(p.hpf)));
    t.hpOn = h > 0 ? 1 : 0; t.hpF = Math.log2(HPF_F[h]);
    t.byp = p.bypass > 0.5 ? 1 : 0;
    t.lowS = p.lowShelf > 0.5 ? 1 : 0; t.highS = p.highShelf > 0.5 ? 1 : 0;
  }
  snap() { Object.assign(this.cur, this.t); this.n = 0; }
  coefs() {
    const c = this.cur, sr = this.sr;
    highpass(this.co[0], sr, Math.pow(2, c.hpF));
    const lf = Math.pow(2, c.lowF), hf = Math.pow(2, c.highF);
    shelf(this.co[1], sr, lf, c.lowG, false); bell(this.co[2], sr, lf, c.lowG);
    bell(this.co[3], sr, Math.pow(2, c.midF), c.midG);
    shelf(this.co[4], sr, hf, c.highG, true); bell(this.co[5], sr, hf, c.highG);
  }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const oL = out[0], oR = out[1] || out[0], n = oL.length;
    const iL = inp && inp[0] ? inp[0] : null, iR = inp && inp[1] ? inp[1] : iL;
    const c = this.cur, t = this.t, co = this.co;
    for (let s = 0; s < n; s++) {
      c.inGain += (t.inGain - c.inGain) * 0.0015; c.outGain += (t.outGain - c.outGain) * 0.0015;
      c.lowG += (t.lowG - c.lowG) * 0.0015; c.midG += (t.midG - c.midG) * 0.0015; c.highG += (t.highG - c.highG) * 0.0015;
      c.lowF += (t.lowF - c.lowF) * 0.002; c.midF += (t.midF - c.midF) * 0.002; c.highF += (t.highF - c.highF) * 0.002;
      c.hpF += (t.hpF - c.hpF) * 0.002; c.hpOn += (t.hpOn - c.hpOn) * 0.004; c.byp += (t.byp - c.byp) * 0.004;
      c.drive += (t.drive - c.drive) * 0.0015;
      c.lowS += (t.lowS - c.lowS) * 0.004; c.highS += (t.highS - c.highS) * 0.004;
      if ((this.n++ & 15) === 0) this.coefs();
      const k = 1 + c.drive * 4, b = 0.12 * c.drive, tb = Math.tanh(b), nrm = 1 / (k * (1 - tb * tb));
      let op = 0, ip = 0, e = 0;
      for (let ch = 0; ch < 2; ch++) {
        const x = ((ch ? (iR ? iR[s] : 0) : (iL ? iL[s] : 0))) * c.inGain;
        const ax = Math.abs(x); if (ax > ip) ip = ax;
        const zz = this.z[ch];
        const bq = (f, u) => { const q = co[f], z = zz[f], y = q[0] * u + z[0]; z[0] = q[1] * u - q[3] * y + z[1]; z[1] = q[2] * u - q[4] * y; return y; };
        let v = x;
        v = v + c.hpOn * (bq(0, v) - v);
        { const a = bq(1, v), b = bq(2, v); v = b + c.lowS * (a - b); }     // LOW: shelf or peak, crossfaded
        v = bq(3, v);
        { const a = bq(4, v), b = bq(5, v); v = b + c.highS * (a - b); }    // HIGH: shelf or peak
        v = v + c.byp * (x - v);
        // the line amp: unity for small signals, rounder and a touch asymmetric (2nd harmonic) as DRIVE goes up
        const sat = (Math.tanh(k * v + b) - tb) * nrm;
        let o = (v + c.drive * (sat - v)) * c.outGain;
        if (ch) oR[s] = o; else oL[s] = o;
        const ao = Math.abs(o); if (ao > op) op = ao;
        e += o * o;
      }
      if (ip > this.inPeak) this.inPeak = ip;
      if (op > this.peak) this.peak = op;
      this.e += e * 0.5;
    }
    this.frames += n;
    if (this.frames >= 1024) {
      this.port.postMessage({ type: 'meter', inPeak: this.inPeak, peak: this.peak, rms: Math.sqrt(this.e / this.frames) });
      this.frames = 0; this.peak = 0; this.inPeak = 0; this.e = 0;
    }
    return true;
  }
}
registerProcessor('bg-eq', EqProc);
