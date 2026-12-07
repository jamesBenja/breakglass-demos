// Breakglass Tines: electric piano engine + arpeggiator.
// One file, three uses: the AudioWorklet of the web demo, the reference for the C++ port
// (Source/TinesEngine.h must stay sample-exact with this file, see tests/compare.sh), and node tests.
//
// Sound sources:
//   Model:    a modelled tine (placeholder until the real multisamples are loaded).
//   Recorded: multisamples, one file per note per velocity layer, crossfaded by velocity.
// Then: tone (tilt EQ), drive (preamp), vibrato (stereo pan or tremolo), volume, soft limiter.
//
// All knob parameters are 0..1 positions, mapped here, exactly like Spring and Echo.

'use strict';

const MAXV = 32, POLY = 20;
const ARP_BEATS = [1, 0.5, 1 / 3, 0.25, 1 / 6, 0.125]; // 1/4 1/8 1/8T 1/16 1/16T 1/32
const PHI = 0.55, SIN_PHI = Math.sin(PHI), COS_PHI = Math.cos(PHI);

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function noteHz(n) { return 440 * Math.pow(2, (n - 69) / 12); }

// Parameter mappings (shared with the C++ port and the UI read-outs)
const map = {
  volumeDb: v => -24 + 36 * v,
  toneDb: v => (v - 0.5) * 18,
  vibHz: v => 0.5 * Math.pow(2, v * 4.3),
  driveGain: v => 1 + 15 * v * v,
  feelExp: v => Math.pow(2, (0.5 - v) * 2),
  barkK: v => 1.0 + 3.2 * v,
};

function Voice() {
  this.on = false; this.note = 0; this.vel = 0; this.age = 0;
  this.released = false; this.held = true; this.sustained = false; this.arp = false;
  this.kill = 0; // >0: fading out after a steal, samples left
  this.c1 = 1; this.s1 = 0; this.cr1 = 1; this.sr1 = 0; this.af = 0; this.as = 0; this.df = 1; this.ds = 1;
  this.c2 = 1; this.s2 = 0; this.cr2 = 1; this.sr2 = 0; this.a2 = 0; this.d2 = 1;
  this.c3 = 1; this.s3 = 0; this.cr3 = 1; this.sr3 = 0; this.a3 = 0; this.d3 = 1;
  this.amp = 0; this.k = 1; this.an = 0; this.dn = 1; this.lp = 0; this.cn = 0;
  this.keyGain = 1; this.rel = 1; this.relMul = 1; this.relRate = 1;
  // recorded mode
  this.zA = null; this.zB = null; this.wA = 0; this.wB = 0; this.pos = 0; this.inc = 0; this.sGain = 1;
}

class TinesEngine {
  constructor(sr) {
    this.sr = sr;
    this.v = []; for (let i = 0; i < MAXV; i++) this.v.push(new Voice());
    this.p = { volume: 2 / 3, tone: 0.5, bark: 0.4, drive: 0.15, vibRate: 0.45, vibDepth: 0.35, vibMode: 0, feel: 0.5,
               arpOn: 0, arpMode: 0, arpRate: 3, arpOct: 0, arpGate: 0.5, arpSwing: 0, arpLatch: 0, tempo: 120, source: 0 };
    this.ageCounter = 0; this.rng = 22222;
    this.sustain = false;
    // smoothed
    this.sVol = 1; this.sTone = 0; this.sDrive = 1; this.sDepth = 0; this.sMode = 0;
    this.k1 = 0.0015;
    this.lpL = 0; this.lpR = 0; this.lpC = 1 - Math.exp(-2 * Math.PI * 700 / sr);
    this.lfo = 0;
    this.peak = 0;
    // arp
    this.down = []; this.held = [];  // down: physical keys; held: notes the arp plays [{n,v}]
    this.arpRunning = false; this.arpCount = 0; this.arpWait = 0; this.arpParity = 0;
    this.arpNotes = []; // [{n, left}] sounding arp notes with samples until note-off
    this.host = { playing: false, ppq: 0, bpm: 120 }; this.hostLastIdx = -1; this.hostNextIdx = 0;
    // recorded zones: zones[note] = sorted array of layers [{L, R, sr, root}]
    this.zones = null; this.zoneMap = null;
    this.snap();
  }

  snap() {
    const p = this.p;
    this.sVol = Math.pow(10, map.volumeDb(p.volume) / 20); this.sTone = map.toneDb(p.tone);
    this.sDrive = map.driveGain(p.drive); this.sDepth = p.vibDepth; this.sMode = p.vibMode > 0.5 ? 1 : 0;
  }

  setParam(k, val) {
    const p = this.p, old = p[k];
    p[k] = val;
    if (k === 'arpOn' && (old > 0.5) !== (val > 0.5)) {
      this.arpStop();
      if (val > 0.5) {
        // keys already sounding keep ringing; the arp takes over the keys that are down
        this.held = this.down.map(d => ({ n: d.n, v: d.v }));
        for (const vo of this.v) if (vo.on && !vo.released && !vo.arp) this.releaseVoice(vo);
        if (this.held.length) this.arpStart();
      } else this.held = [];
    }
    if (k === 'arpLatch' && old > 0.5 && val <= 0.5 && p.arpOn > 0.5) {
      this.held = this.held.filter(h => this.down.some(d => d.n === h.n));
      if (!this.held.length) this.arpStop();
    }
  }

  // ---------- notes ----------
  velCurve(vel127) { return Math.pow(clamp(vel127 / 127, 0, 1), map.feelExp(this.p.feel)); }

  noteOn(n, vel127) {
    if (vel127 <= 0) { this.noteOff(n); return; }
    const v = this.velCurve(vel127);
    if (this.p.arpOn > 0.5) {
      if (this.p.arpLatch > 0.5 && this.down.length === 0) this.held = [];
      this.down = this.down.filter(d => d.n !== n); this.down.push({ n, v });
      const h = this.held.find(x => x.n === n);
      if (h) h.v = v; else this.held.push({ n, v });
      if (!this.arpRunning) this.arpStart();
      return;
    }
    this.down = this.down.filter(d => d.n !== n); this.down.push({ n, v });
    this.startVoice(n, v, false);
  }

  noteOff(n) {
    this.down = this.down.filter(d => d.n !== n);
    if (this.p.arpOn > 0.5) {
      if (this.p.arpLatch <= 0.5) {
        this.held = this.held.filter(h => h.n !== n);
        if (!this.held.length) this.arpStop();
      }
      return;
    }
    for (const vo of this.v) if (vo.on && !vo.arp && vo.note === n && !vo.released && vo.held) {
      vo.held = false;
      if (this.sustain) vo.sustained = true; else this.releaseVoice(vo);
    }
  }

  setSustain(on) {
    this.sustain = on;
    if (!on) for (const vo of this.v) if (vo.on && vo.sustained) { vo.sustained = false; this.releaseVoice(vo); }
  }

  allNotesOff() {
    this.down = []; this.held = []; this.arpStop();
    this.sustain = false;
    for (const vo of this.v) if (vo.on && !vo.released) this.releaseVoice(vo);
  }

  releaseVoice(vo) { vo.released = true; vo.held = false; vo.sustained = false; vo.relMul = vo.relRate; }

  level(vo) { return (vo.af + vo.as + vo.a2) * vo.amp * vo.rel; }

  allocVoice() {
    let active = 0, free = null;
    for (const vo of this.v) { if (vo.on && vo.kill === 0) active++; else if (!vo.on && !free) free = vo; }
    if (active >= POLY || !free) {
      // steal: the quietest released voice, else the oldest
      let best = null, bestScore = Infinity;
      for (const vo of this.v) if (vo.on && vo.kill === 0) {
        const score = (vo.released ? 0 : 1e6) + (vo.released ? this.level(vo) : vo.age);
        if (score < bestScore) { bestScore = score; best = vo; }
      }
      if (best) best.kill = Math.max(1, Math.round(0.005 * this.sr));
    }
    if (!free) {
      // every slot busy: take the voice closest to finishing its fade
      let best = this.v[0];
      for (const vo of this.v) if (vo.kill > 0 && (best.kill === 0 || vo.kill < best.kill)) best = vo;
      free = best;
    }
    return free;
  }

  startVoice(n, v, isArp) {
    const sr = this.sr;
    // the same key struck again: quick fade on the old voice (a real tine is re-struck, not doubled)
    for (const vo of this.v) if (vo.on && vo.note === n && vo.kill === 0) vo.kill = Math.max(1, Math.round(0.004 * sr));
    const vo = this.allocVoice();
    vo.on = true; vo.note = n; vo.vel = v; vo.age = ++this.ageCounter;
    vo.released = false; vo.held = true; vo.sustained = false; vo.arp = isArp; vo.kill = 0;
    const kt = clamp((n - 28) / 72, 0, 1);
    const f = noteHz(n), w = 2 * Math.PI / sr;
    const T1 = 9 * Math.pow(2, -(n - 28) / 24);
    vo.c1 = 1; vo.s1 = 0; vo.cr1 = Math.cos(w * f); vo.sr1 = Math.sin(w * f);
    vo.as = 0.65; vo.af = 0.35;
    vo.ds = Math.exp(-1 / (T1 * sr)); vo.df = Math.exp(-1 / (T1 * 0.18 * sr));
    const f2 = 2 * f;
    vo.c2 = 1; vo.s2 = 0; vo.cr2 = Math.cos(w * f2); vo.sr2 = Math.sin(w * f2);
    vo.a2 = f2 < 0.45 * sr ? 0.10 + 0.15 * v : 0; vo.d2 = Math.exp(-1 / (T1 * 0.3 * sr));
    const f3 = 6.27 * f;
    vo.c3 = 1; vo.s3 = 0; vo.cr3 = Math.cos(w * f3); vo.sr3 = Math.sin(w * f3);
    vo.a3 = f3 < 0.45 * sr ? 0.35 * Math.pow(v, 1.5) * (n < 40 ? 0.5 : 1) : 0;
    vo.d3 = Math.exp(-1 / (0.25 * Math.pow(2, -(n - 28) / 36) * sr));
    vo.amp = 0.04 + 0.96 * Math.pow(v, 1.8);
    vo.k = map.barkK(this.p.bark);
    vo.an = 0.06 * v * v; vo.dn = Math.exp(-1 / (0.004 * sr)); vo.lp = 0; vo.cn = 1 - Math.exp(-2 * Math.PI * 2500 / sr);
    vo.keyGain = 1 - 0.35 * kt;
    vo.rel = 1; vo.relMul = 1;
    const Trel = n >= 94 ? 1.0 : 0.05 + 0.12 * (1 - kt); // the top keys have no dampers
    vo.relRate = Math.exp(-1 / (Trel * sr));
    vo.zA = null; vo.zB = null;
    if (this.p.source > 0.5 && this.zoneMap) this.setupSample(vo, n, v);
  }

  // ---------- recorded multisamples ----------
  // zones: array of {note, layer, sr, L: Float32Array, R: Float32Array|null}
  setZones(zones) {
    if (!zones || !zones.length) { for (const vo of this.v) if (vo.zA) { vo.on = false; vo.zA = vo.zB = null; } this.zones = null; this.zoneMap = null; return; }
    const byNote = new Map();
    for (const z of zones) { if (!byNote.has(z.note)) byNote.set(z.note, []); byNote.get(z.note).push(z); }
    const notes = [...byNote.keys()].sort((a, b) => a - b);
    const zoneMap = new Array(128);
    for (let n = 0; n < 128; n++) {
      let best = notes[0];
      for (const m of notes) if (Math.abs(m - n) < Math.abs(best - n) || (Math.abs(m - n) === Math.abs(best - n) && m > best)) best = m;
      zoneMap[n] = byNote.get(best).slice().sort((a, b) => a.layer - b.layer);
    }
    this.zones = zones; this.zoneMap = zoneMap;
    for (const vo of this.v) { if (vo.zA) vo.on = false; vo.zA = null; vo.zB = null; }
  }

  setupSample(vo, n, v) {
    const layers = this.zoneMap[n];
    const L = layers.length;
    // layer i sits at velocity (i+1)/L; crossfade between neighbours
    const x = clamp(v * L - 1, 0, L - 1);
    const i = Math.floor(x), fr = x - i;
    vo.zA = layers[i]; vo.wA = 1 - fr;
    vo.zB = i + 1 < L ? layers[i + 1] : null; vo.wB = vo.zB ? fr : 0;
    vo.pos = 0;
    vo.inc = Math.pow(2, (n - vo.zA.note) / 12) * vo.zA.sr / this.sr;
    vo.sGain = 0.75 + 0.25 * v;
  }

  // ---------- arpeggiator ----------
  arpStart() {
    this.arpRunning = true; this.arpCount = 0; this.arpParity = 0;
    // free-running: the first step plays at once. Host playing: wait for the grid (set by setTransport).
    this.arpWait = this.host.playing ? 1e12 : 0;
    this.hostLastIdx = -1;
  }

  arpStop() {
    this.arpRunning = false;
    for (const a of this.arpNotes) this.arpNoteOff(a.n);
    this.arpNotes = [];
  }

  arpNoteOff(n) {
    for (const vo of this.v) if (vo.on && vo.arp && vo.note === n && !vo.released) this.releaseVoice(vo);
  }

  stepSamples(parity) {
    const p = this.p, bpm = this.host.playing ? this.host.bpm : p.tempo;
    const beats = ARP_BEATS[p.arpRate | 0] || 0.25;
    const sw = p.arpSwing * 0.33;
    return beats * (parity ? 1 - sw : 1 + sw) * 60 / bpm * this.sr;
  }

  rand() { this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0; return this.rng / 4294967296; }

  arpStep() {
    const p = this.p;
    const len = this.stepSamples(this.arpParity);
    const gateLen = Math.max(Math.round(0.01 * this.sr), Math.round(len * (0.05 + 0.95 * p.arpGate)));
    const held = this.held;
    if (!held.length) return;
    const oct = (p.arpOct | 0) + 1, mode = p.arpMode | 0;
    const base = mode === 4 ? held.slice() : held.slice().sort((a, b) => a.n - b.n);
    const seq = [];
    for (let o = 0; o < oct; o++) for (const h of base) if (h.n + 12 * o <= 127) seq.push({ n: h.n + 12 * o, v: h.v });
    const i = this.arpCount++;
    let play = [];
    const L = seq.length;
    if (mode === 0 || mode === 4) play = [seq[i % L]];
    else if (mode === 1) play = [seq[L - 1 - (i % L)]];
    else if (mode === 2) { const L2 = Math.max(1, 2 * L - 2), j = i % L2; play = [seq[j < L ? j : L2 - j]]; }
    else if (mode === 3) play = [seq[Math.min(L - 1, Math.floor(this.rand() * L))]];
    else { const o = i % oct; for (const h of base) if (h.n + 12 * o <= 127) play.push({ n: h.n + 12 * o, v: h.v }); }
    for (const a of this.arpNotes) this.arpNoteOff(a.n);
    this.arpNotes = [];
    for (const x of play) { this.startVoice(x.n, x.v, true); this.arpNotes.push({ n: x.n, left: gateLen }); }
  }

  // Host transport, once per block before process(). ppq = beat position at the block's first sample.
  setTransport(playing, ppq, bpm) {
    this.host.playing = playing; this.host.ppq = ppq; this.host.bpm = bpm > 0 ? bpm : 120;
    if (!playing) { if (this.arpWait > 1e11) this.arpWait = 0; return; }
    if (!this.arpRunning) return;
    const b = ARP_BEATS[this.p.arpRate | 0] || 0.25, sw = this.p.arpSwing * 0.33;
    const P = 2 * b, k = Math.floor(ppq / P + 1e-9), f = ppq - k * P, mid = b * (1 + sw), eps = 1e-7;
    let next, idx;
    if (f < eps && this.hostLastIdx !== 2 * k) { next = ppq; idx = 2 * k; }
    else if (f < mid - eps) { next = k * P + mid; idx = 2 * k + 1; }
    else { next = (k + 1) * P; idx = 2 * k + 2; }
    if (idx === this.hostLastIdx) { next += idx % 2 ? P - mid : mid; idx++; }
    this.arpWait = Math.max(0, Math.round((next - ppq) * 60 / this.host.bpm * this.sr));
    this.hostNextIdx = idx;
  }

  // ---------- audio ----------
  process(outL, outR, n) {
    let i = 0;
    while (i < n) {
      let chunk = n - i;
      if (this.arpRunning && this.arpWait < chunk) chunk = this.arpWait;
      for (const a of this.arpNotes) if (a.left > 0 && a.left < chunk) chunk = a.left;
      if (chunk > 0) { this.render(outL, outR, i, chunk); i += chunk; }
      if (this.arpRunning) this.arpWait -= chunk;
      for (const a of this.arpNotes) if (a.left > 0) { a.left -= chunk; if (a.left <= 0) { a.left = 0; this.arpNoteOff(a.n); } }
      if (this.arpRunning && this.arpWait <= 0) {
        if (this.host.playing) { this.arpParity = this.hostNextIdx & 1; this.hostLastIdx = this.hostNextIdx; }
        this.arpStep();
        const len = this.stepSamples(this.arpParity);
        this.arpParity ^= 1;
        if (this.host.playing) this.hostNextIdx++;
        this.arpWait = Math.max(1, Math.round(len));
      }
    }
  }

  render(outL, outR, off, n) {
    const sr = this.sr, p = this.p;
    for (let j = 0; j < n; j++) { outL[off + j] = 0; outR[off + j] = 0; }
    for (const vo of this.v) if (vo.on) {
      if (vo.zA) this.renderSample(vo, outL, outR, off, n);
      else this.renderModel(vo, outL, outR, off, n);
    }
    // FX
    const tVol = Math.pow(10, map.volumeDb(p.volume) / 20), tTone = map.toneDb(p.tone), tDrive = map.driveGain(p.drive);
    const tDepth = p.vibDepth, tMode = p.vibMode > 0.5 ? 1 : 0, k1 = this.k1;
    const lfoInc = map.vibHz(p.vibRate) / sr;
    let peak = this.peak;
    const peakFall = Math.pow(10, -20 / 20 / sr);
    for (let j = 0; j < n; j++) {
      this.sVol += (tVol - this.sVol) * k1; this.sTone += (tTone - this.sTone) * k1;
      this.sDrive += (tDrive - this.sDrive) * k1; this.sDepth += (tDepth - this.sDepth) * k1; this.sMode += (tMode - this.sMode) * k1;
      const gH = Math.pow(10, this.sTone / 40), gL = 1 / gH;
      let l = outL[off + j], r = outR[off + j];
      this.lpL += (l - this.lpL) * this.lpC; this.lpR += (r - this.lpR) * this.lpC;
      l = this.lpL * gL + (l - this.lpL) * gH; r = this.lpR * gL + (r - this.lpR) * gH;
      const g = this.sDrive, norm = 1 / Math.pow(g, 0.75);
      l = Math.tanh(g * l) * norm; r = Math.tanh(g * r) * norm;
      this.lfo += lfoInc; if (this.lfo >= 1) this.lfo -= 1;
      const s = Math.sin(2 * Math.PI * this.lfo), d = this.sDepth;
      const th = Math.PI / 4 * (1 + d * s);
      const pl = Math.cos(th) * Math.SQRT2, pr = Math.sin(th) * Math.SQRT2, tr = 1 - d * (0.5 + 0.5 * s);
      const m = this.sMode;
      l *= (pl + (tr - pl) * m) * this.sVol; r *= (pr + (tr - pr) * m) * this.sVol;
      l = soft(l); r = soft(r);
      outL[off + j] = l; outR[off + j] = r;
      const a = Math.max(Math.abs(l), Math.abs(r));
      peak = a > peak ? a : peak * peakFall;
    }
    this.peak = peak;
  }

  renderModel(vo, outL, outR, off, n) {
    const invK = 1 / (vo.k * COS_PHI), g = 0.3 * vo.keyGain;
    for (let j = 0; j < n; j++) {
      let c = vo.c1, s = vo.s1;
      vo.c1 = c * vo.cr1 - s * vo.sr1; vo.s1 = s * vo.cr1 + c * vo.sr1;
      c = vo.c2; s = vo.s2;
      vo.c2 = c * vo.cr2 - s * vo.sr2; vo.s2 = s * vo.cr2 + c * vo.sr2;
      c = vo.c3; s = vo.s3;
      vo.c3 = c * vo.cr3 - s * vo.sr3; vo.s3 = s * vo.cr3 + c * vo.sr3;
      const x = vo.amp * ((vo.af + vo.as) * vo.s1 + vo.a2 * vo.s2 + vo.a3 * vo.s3);
      vo.af *= vo.df; vo.as *= vo.ds; vo.a2 *= vo.d2; vo.a3 *= vo.d3;
      const y = (Math.sin(vo.k * x + PHI) - SIN_PHI) * invK;
      this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
      const noise = this.rng / 2147483648 - 1;
      vo.lp += (noise - vo.lp) * vo.cn;
      const h = vo.lp * vo.an; vo.an *= vo.dn;
      let out = (y + h) * vo.rel * g;
      vo.rel *= vo.relMul;
      if (vo.kill > 0) { out *= vo.kill / (0.005 * this.sr); if (--vo.kill === 0) { vo.on = false; outL[off + j] += out; outR[off + j] += out; return; } }
      outL[off + j] += out; outR[off + j] += out;
    }
    if (vo.rel < 1e-4 || (vo.af + vo.as) * vo.amp < 1e-4) { if (vo.kill === 0) vo.on = false; }
  }

  renderSample(vo, outL, outR, off, n) {
    const A = vo.zA, B = vo.zB, g = vo.sGain;
    const lenA = A.L.length, lenB = B ? B.L.length : 0;
    for (let j = 0; j < n; j++) {
      const ip = Math.floor(vo.pos), fr = vo.pos - ip;
      if (ip + 1 >= lenA) { vo.on = false; return; }
      let l = (A.L[ip] + (A.L[ip + 1] - A.L[ip]) * fr) * vo.wA;
      let r = A.R ? (A.R[ip] + (A.R[ip + 1] - A.R[ip]) * fr) * vo.wA : l;
      if (B && ip + 1 < lenB) {
        const bl = (B.L[ip] + (B.L[ip + 1] - B.L[ip]) * fr) * vo.wB;
        l += bl; r += B.R ? (B.R[ip] + (B.R[ip + 1] - B.R[ip]) * fr) * vo.wB : bl;
      }
      vo.pos += vo.inc;
      let k = vo.rel * g;
      vo.rel *= vo.relMul;
      if (vo.kill > 0) { k *= vo.kill / (0.005 * this.sr); if (--vo.kill === 0) { vo.on = false; outL[off + j] += l * k; outR[off + j] += r * k; return; } }
      outL[off + j] += l * k; outR[off + j] += r * k;
    }
    if (vo.rel < 1e-4 && vo.kill === 0) vo.on = false;
  }

  // For the keyboard display: notes that are held or ringing, 0..1 brightness
  noteLevels(out) {
    for (let i = 0; i < 128; i++) out[i] = 0;
    for (const vo of this.v) if (vo.on && vo.kill === 0) {
      const lv = vo.released ? 0.25 * vo.rel : 1;
      if (lv > out[vo.note]) out[vo.note] = lv;
    }
    if (this.p.arpOn > 0.5) for (const h of this.held) out[h.n] = Math.max(out[h.n], 0.35);
    return out;
  }
}

function soft(x) {
  const a = Math.abs(x);
  if (a <= 0.9) return x;
  const y = 0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1);
  return x < 0 ? -y : y;
}

TinesEngine.ARP_BEATS = ARP_BEATS;
TinesEngine.map = map;

if (typeof registerProcessor === 'function') {
  class TinesProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.e = new TinesEngine(sampleRate);
      this.levels = new Float32Array(128); this.tick = 0;
      this.port.onmessage = ({ data: m }) => {
        const e = this.e;
        if (m.t === 'on') e.noteOn(m.n, m.v);
        else if (m.t === 'off') e.noteOff(m.n);
        else if (m.t === 'p') e.setParam(m.k, m.v);
        else if (m.t === 'ps') { for (const k in m.p) e.setParam(k, m.p[k]); if (m.snap) e.snap(); }
        else if (m.t === 'sus') e.setSustain(!!m.v);
        else if (m.t === 'panic') e.allNotesOff();
        else if (m.t === 'zones') e.setZones(m.zones);
      };
    }
    process(inputs, outputs) {
      const o = outputs[0];
      const L = o[0], R = o[1] || o[0];
      this.e.process(L, R, L.length);
      if (++this.tick >= 12) {
        this.tick = 0;
        this.e.noteLevels(this.levels);
        this.port.postMessage({ t: 'st', lv: this.levels.slice(), pk: this.e.peak, step: this.e.arpCount });
      }
      return true;
    }
  }
  registerProcessor('tines-processor', TinesProcessor);
}
if (typeof module !== 'undefined') module.exports = { TinesEngine };
