// Breakglass Kashmir: stereo compressor/limiter (AudioWorklet).
// Inspired by the diode-bridge compressor/limiter modules of the 1968 "Kashmir" console Breakglass once owned.
// An original model, not a copy of any product.
//
// Signal path, per channel:
//   IN gain -> input transformer (the lows round off when driven) -> diode bridge gain cell
//   -> bridge colour (even harmonics that grow with gain reduction) -> make-up amp -> output stage (soft ceiling)
//   -> parallel MIX with the input -> OUT gain.
// Detection is feedback, like the hardware: the side chain listens AFTER the gain cell, so the ratio comes out of
// the loop and the knee is soft. Compressor and limiter share the one bridge; the deeper of the two wins.
// LINK makes both channels follow the louder side, so the stereo image holds.
//
// Messages in:  {type:'params', p:{inGain, outGain (linear), thresh (dBu -20..+10), ratio (1.5..6),
//                recovery (0..5: 100 ms, 400 ms, 800 ms, 1.5 s, A1, A2), attack (0 norm, 1 fast),
//                limit (dBu +4..+15), compOn, limOn, link (0/1), makeup (dB 0..20), mix (0..1), dry (0/1)}}
//               {type:'snap'} jumps the smoothed values to their targets.
// Messages out: {type:'meter', gr:[L,R] (dB, positive), inPeak, peak, inRms, outRms} about 30 times a second.
// Levels: 0 dBu = -18 dBFS.
//
// The C++ engine (Source/KashmirEngine.h) is a sample-exact port of this file: change both together and run
// tests/compare.sh.

const DBU = 18;
// recovery: [release in seconds, slow release in seconds (0 = none), slow attack in seconds]
const RECOVERY = [[0.1, 0, 0], [0.4, 0, 0], [0.8, 0, 0], [1.5, 0, 0], [0.04, 2.0, 0.3], [0.15, 5.0, 0.6]];
// attack in seconds: [compressor, limiter] for NORM and FAST
const ATTACK = [[0.005, 0.002], [0.001, 0.0005]];

function knee(over, slope, w) { // gain reduction (dB) for a level 'over' dB above threshold; soft knee of width w
  if (over <= -w / 2) return 0;
  if (over >= w / 2) return slope * over;
  const q = over + w / 2;
  return slope * q * q / (2 * w);
}

class KashmirProc extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = (this.sr = sampleRate);
    this.tgt = { inGain: 1, outGain: 1, thresh: -10, ratio: 3, recovery: 2, attack: 0, limit: 10, compOn: 1, limOn: 1, link: 1, makeup: 0, mix: 1, dry: 0 };
    this.cur = { ...this.tgt };
    this.st = [0, 1].map(() => ({ lo: 0, dcx: 0, dcy: 0, env: 0, cf: 0, cs: 0, lim: 0, gr: 0, g: 1 }));
    this.wLo = 1 - Math.exp(-2 * Math.PI * 90 / sr);   // input transformer low band
    this.rDc = 1 - 2 * Math.PI * 4 / sr;                 // DC blocker after the bridge
    this.detA = 1 - Math.exp(-1 / (0.00005 * sr));       // side-chain rectifier: 50 us charge
    this.detR = 1 - Math.exp(-1 / (0.015 * sr));         //                       15 ms ripple filter
    this.y = [0, 0];
    this.mLen = Math.round(sr / 30); this.mN = 0;
    this.mGr = [0, 0]; this.mIn = 0; this.mOut = 0; this.mInS = 0; this.mOutS = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'params') Object.assign(this.tgt, m.p);
      else if (m.type === 'snap') Object.assign(this.cur, this.tgt);
    };
  }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const oL = out[0], oR = out[1] || out[0], n = oL.length, sr = this.sr;
    const iL = inp && inp[0] ? inp[0] : null, iR = inp && inp[1] ? inp[1] : iL;
    const c = this.cur, t = this.tgt, S = this.st, Y = this.y;
    // switches act at once (they are switches); coefficients per block
    const rec = RECOVERY[Math.max(0, Math.min(5, Math.round(t.recovery)))];
    const att = ATTACK[t.attack > 0.5 ? 1 : 0];
    const co = s => 1 - Math.exp(-1 / (s * sr));
    const aC = co(att[0]), aL = co(att[1]), rF = co(rec[0]);
    const slow = rec[1] > 0, rS = slow ? co(rec[1]) : 0, aS = slow ? co(rec[2]) : 0;
    const k = 0.0015;
    for (let s = 0; s < n; s++) {
      c.inGain += (t.inGain - c.inGain) * k; c.outGain += (t.outGain - c.outGain) * k;
      c.thresh += (t.thresh - c.thresh) * k; c.ratio += (t.ratio - c.ratio) * k; c.limit += (t.limit - c.limit) * k;
      c.makeup += (t.makeup - c.makeup) * k; c.mix += (t.mix - c.mix) * k; c.link += (t.link - c.link) * k;
      c.compOn += (t.compOn - c.compOn) * 0.004; c.limOn += (t.limOn - c.limOn) * 0.004; c.dry += (t.dry - c.dry) * 0.004;
      const raw0 = iL ? iL[s] : 0, raw1 = iR ? iR[s] : 0;
      const x0 = raw0 * c.inGain, x1 = raw1 * c.inGain;
      { const ip = Math.max(Math.abs(x0), Math.abs(x1)); if (ip > this.mIn) this.mIn = ip; this.mInS += (x0 * x0 + x1 * x1) * 0.5; }
      // ---- audio: transformer -> bridge -> colour -> DC block; rectify for the side chain
      for (let ch = 0; ch < 2; ch++) {
        const q = S[ch], x = ch ? x1 : x0;
        q.lo += (x - q.lo) * this.wLo;
        const tx = x - q.lo + Math.tanh(q.lo * 0.6) / 0.6;
        let y = tx * q.g;
        y += 0.08 * Math.min(1, q.gr / 12) * y * y;
        q.dcy = y - q.dcx + this.rDc * q.dcy; q.dcx = y; y = q.dcy;
        const a = Math.abs(y);
        q.env += (a - q.env) * (a > q.env ? this.detA : this.detR);
        Y[ch] = y;
      }
      // ---- side chain (feedback): link, gain computers, ballistics; sets the bridge for the next sample
      const tc = c.thresh - DBU, tl = c.limit - DBU, mx = Math.max(S[0].env, S[1].env);
      const mu = Math.pow(10, c.makeup / 20), mix = c.mix, dry = c.dry;
      for (let ch = 0; ch < 2; ch++) {
        const q = S[ch];
        const lev = q.env + c.link * (mx - q.env);
        const ld = 20 * Math.log10(lev + 1e-12);
        const tC = c.compOn * knee(ld - tc, c.ratio - 1, 10);
        const tL = c.limOn * knee(ld - tl, 19, 2);
        q.cf += (tC - q.cf) * (tC > q.cf ? aC : rF);
        let comp = q.cf;
        if (slow) { q.cs += (tC - q.cs) * (tC > q.cs ? aS : rS); if (q.cs > comp) comp = q.cs; }
        q.lim += (tL - q.lim) * (tL > q.lim ? aL : rF);
        const gr = Math.min(40, Math.max(comp, q.lim));
        q.gr = gr; q.g = Math.pow(10, -gr / 20);
        if (gr > this.mGr[ch]) this.mGr[ch] = gr;
        // ---- make-up amp, output stage, mix, out
        const o = 2.5 * Math.tanh(Y[ch] * mu / 2.5);
        const x = ch ? x1 : x0, raw = ch ? raw1 : raw0;
        let v = (x + (o - x) * mix) * c.outGain;
        v += (raw - v) * dry;
        (ch ? oR : oL)[s] = v;
      }
      const pl = Math.abs(oL[s]), pr = Math.abs(oR[s]);
      if (pl > this.mOut) this.mOut = pl; if (pr > this.mOut) this.mOut = pr;
      this.mOutS += (oL[s] * oL[s] + oR[s] * oR[s]) * 0.5;
      if (++this.mN >= this.mLen) {
        this.port.postMessage({ type: 'meter', gr: [this.mGr[0], this.mGr[1]], inPeak: this.mIn, peak: this.mOut,
          inRms: Math.sqrt(this.mInS / this.mN), outRms: Math.sqrt(this.mOutS / this.mN) });
        this.mN = 0; this.mGr = [0, 0]; this.mIn = 0; this.mOut = 0; this.mInS = 0; this.mOutS = 0;
      }
    }
    return true;
  }
}
registerProcessor('kashmir', KashmirProc);
