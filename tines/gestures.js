/* Breakglass hand gestures: one camera vocabulary for every Breakglass instrument.
 *
 * Each move drives a fixed, named control (FILTER, ECHO, SPRING, SPACE...). A page says which of those
 * it can play itself; the rest still go out as MIDI, so the same hands drive the plugins in Ableton.
 *
 * Two modes share one vocabulary, in layers:
 *   EVERYWHERE  fist (hold) = mute, quick fist = tap tempo, clap = start/stop, tilt the right hand = bend
 *   THEREMIN    right hand plays (left-right pitch, up brighter, closer harder), left hand height = volume
 *   CONTROL     pinch a finger + move up/down = grab a knob (index, middle, ring, pinky each have one),
 *               pinch with both hands + pull apart = SPACE, right hand closer = EXPRESSION,
 *               swipe the right hand = next/previous preset, left hand open = sustain,
 *               left hand 1 to 4 fingers (held still) = pattern
 *
 * Usage: BGGestures.create({ el, button, modelPath, page, notes, controls, actions, ... })
 * Everything in process() is pure enough to be driven by tests with synthetic landmarks.
 */
(function (root) {
'use strict';

const MP_VER = '1.2.3';
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

// ---------- the vocabulary: named controls, the same on every page and in MIDI ----------
// kind: knob = 0..1, bend = -1..1, act = one-shot or held action
const CONTROLS = {
  filter:     { label: 'FILTER',      kind: 'knob', cc: 74 },
  reso:       { label: 'RESONANCE',   kind: 'knob', cc: 71 },
  echo:       { label: 'ECHO',        kind: 'knob', cc: 12 },
  spring:     { label: 'SPRING',      kind: 'knob', cc: 13 },
  space:      { label: 'SPACE',       kind: 'knob', cc: 91 },
  drive:      { label: 'DRIVE',       kind: 'knob', cc: 16 },
  vibrato:    { label: 'VIBRATO',     kind: 'knob', cc: 1 },
  expression: { label: 'EXPRESSION',  kind: 'knob', cc: 11 },
  bend:       { label: 'BEND',        kind: 'bend', midi: 'pitch bend' },
  sustain:    { label: 'SUSTAIN',     kind: 'act',  cc: 64 },
  mute:       { label: 'MUTE',        kind: 'act',  cc: 20 },
  play:       { label: 'START/STOP',  kind: 'act',  cc: 21 },
  tap:        { label: 'TAP TEMPO',   kind: 'act',  cc: 22 },
  preset:     { label: 'PRESET',      kind: 'act',  midi: 'program change' },
  pattern:    { label: 'PATTERN',     kind: 'act',  cc: 14 },
  chords:     { label: 'CHORD SIZE',  kind: 'act',  midi: 'notes' },
  none:       { label: 'NOTHING',     kind: 'none' },
};
const KNOBS = ['filter', 'reso', 'echo', 'spring', 'space', 'drive', 'vibrato', 'expression'];

// ---------- the moves (slots), which mode they live in, what they may drive ----------
// core moves are on for everyone; extras stay off until switched on in GESTURE MAP, so the start is simple.
const SLOTS = [
  { id: 'fist',    label: 'Fist',                         mode: 'all',      core: 1, opts: ['mute', 'none'] },
  { id: 'chords',  label: 'Left hand: finger to thumb',   mode: 'theremin', core: 1, opts: ['chords', 'none'], note: 'index 1 note, middle triad, ring 7th, pinky 9th; it stays' },
  { id: 'pinchL',  label: 'Left hand: pinch and move',    mode: 'control',  core: 1, opts: KNOBS.concat('none') },
  { id: 'pinchR',  label: 'Right hand: pinch and move',   mode: 'control',  core: 1, opts: KNOBS.concat('none') },
  { id: 'swipe',   label: 'Right hand: swipe',            mode: 'control',  core: 1, opts: ['preset', 'pattern', 'none'] },
  { id: 'tilt',    label: 'Tilt your right hand',         mode: 'all',      opts: ['bend', 'vibrato', 'none'] },
  { id: 'near',    label: 'Hand closer to the camera',    mode: 'all',      opts: KNOBS.concat('none'), note: 'In THEREMIN it plays harder' },
  { id: 'clap',    label: 'Clap',                         mode: 'all',      opts: ['play', 'tap', 'none'] },
  { id: 'tapfist', label: 'Quick fists, in time',         mode: 'all',      opts: ['tap', 'play', 'none'] },
  { id: 'pinch2',  label: 'Pinch with the middle finger', mode: 'control',  opts: KNOBS.concat('none') },
  { id: 'pinch3',  label: 'Pinch with the ring finger',   mode: 'control',  opts: KNOBS.concat('none') },
  { id: 'pinch4',  label: 'Pinch with the pinky',         mode: 'control',  opts: KNOBS.concat('none') },
  { id: 'stretch', label: 'Both hands pinch, pull apart', mode: 'control',  opts: KNOBS.concat('none') },
  { id: 'open',    label: 'Left hand open',               mode: 'control',  opts: ['sustain', 'none'] },
  { id: 'fingers', label: 'Left hand: 1 to 4 fingers',    mode: 'control',  opts: ['pattern', 'preset', 'none'] },
];
const SLOT = Object.fromEntries(SLOTS.map(x => [x.id, x]));
const DEFAULT_MAP = { fist: 'mute', chords: 'chords', pinchL: 'filter', pinchR: 'echo', swipe: 'preset', tilt: 'bend', near: 'expression',
  clap: 'play', tapfist: 'tap', pinch2: 'spring', pinch3: 'vibrato', pinch4: 'drive', stretch: 'space', open: 'sustain', fingers: 'pattern' };
const MODE_TAG = { all: 'BOTH MODES', theremin: 'THEREMIN', control: 'CONTROL' };

const SCALES = [null, [0,1,2,3,4,5,6,7,8,9,10,11], [0,2,4,5,7,9,11], [0,2,3,5,7,8,10], [0,2,4,7,9]];
const NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const SPAN = 24;                 // theremin: two octaves across the camera
const BEND_SEMIS = 2;            // tilt bend range
const TIPS = [4, 8, 12, 16, 20], PIPS = [3, 6, 10, 14, 18];

// Tunables (all in palm lengths or seconds): kept together so real-hand testing can adjust them.
const T = {
  pinchOn: 0.32, pinchOff: 0.46,   // thumb tip to finger tip
  fistHold: 300,                   // ms a fist must be held to mute; shorter = quick fist (tap)
  tiltDead: 12, tiltFull: 45,      // degrees
  nearLo: 0.10, nearHi: 0.30,      // palm length as a fraction of the picture height: far .. near
  swipeDist: 0.22, swipeTime: 260, swipeGap: 800,
  clapFrom: 0.32, clapTo: 0.13, clapTime: 380, clapGap: 900,
  countHold: 450,
};

// ---------- landmarks -> features ----------
// l: 21 landmarks {x, y, z} in picture units (0..1), asp: picture width / height.
// x is mirrored so the screen works like a mirror; distances are measured in picture heights.
function features(l, asp) {
  const P = i => ({ x: (1 - l[i].x) * asp, y: l[i].y });
  const d = (a, b) => { const p = P(a), q = P(b); return Math.hypot(p.x - q.x, p.y - q.y); };
  const palm = Math.max(d(0, 9), d(5, 17) * 1.25, 1e-4);
  const ext = [0, 0, 0, 0, 0];
  for (let f = 1; f < 5; f++) ext[f] = d(0, TIPS[f]) > d(0, PIPS[f]) * 1.12 ? 1 : 0;
  ext[0] = d(4, 17) > d(5, 17) * 1.3 && d(4, 9) > palm * 0.62 ? 1 : 0;
  const pinch = [9, 0, 0, 0, 0];
  for (let f = 1; f < 5; f++) pinch[f] = d(4, TIPS[f]) / palm;
  const w = P(0), m = P(9);
  const roll = Math.atan2(m.x - w.x, w.y - m.y) * 180 / Math.PI;   // 0 = fingers up, + = leaning right
  const fingers = ext[1] + ext[2] + ext[3] + ext[4];
  return { x: 1 - l[9].x, y: l[9].y, px: m.x, py: m.y, palm, size: palm, ext, fingers, count: fingers + ext[0], pinch, roll,
           fist: fingers === 0 && Math.max(d(8, 9), d(12, 9), d(16, 9), d(20, 9)) < palm * 0.8, open: fingers === 4 && ext[0] === 1 && Math.min(pinch[1], pinch[2]) > 0.5, pts: l };
}
// which finger is pinching the thumb (1..4), or 0. A pinch needs at least two of the other fingers out,
// so a fist (all curled, thumb resting on the index) is never read as a pinch.
function pinchOf(h, held, allow) {
  if (held && h.pinch[held] < T.pinchOff) return held;
  let best = 0, bd = T.pinchOn;
  for (let f = 1; f < 5; f++) {
    if (h.pinch[f] >= bd || (allow && !allow(f))) continue;
    const others = h.fingers - h.ext[f];
    if (others >= 2) { best = f; bd = h.pinch[f]; }
  }
  return best;
}

// ---------- styles for the parts this module adds ----------
const CSS = `
.hands{position:relative}
.hctl [hidden]{display:none!important}
.hctl .seg button{min-width:0;overflow:hidden}
.hctl .gscale button{font-size:7px;letter-spacing:.02em}
.cam .gtoast{position:absolute;left:50%;top:10px;transform:translateX(-50%);padding:5px 12px;border-radius:14px;background:rgba(20,16,12,.82);color:#ffd36a;font:400 9px/1.4 Michroma,sans-serif;letter-spacing:.12em;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .25s}
.cam .gtoast.on{opacity:1}
.cam .gcue{position:absolute;inset:8px;border-radius:6px;background:rgba(16,13,10,.9);color:#f3e6d0;padding:10px 12px;font:13px/1.45 Inter,sans-serif;overflow:auto;display:flex;flex-direction:column;gap:6px}
.cam .gcue[hidden]{display:none}
.cam .gcue h5{margin:0;font:400 9px/1 Michroma,sans-serif;letter-spacing:.14em;color:#ffb070}
.cam .gcue ul{margin:0;padding-left:16px}.cam .gcue li{margin:1px 0}
.cam .gcue b{color:#ffd36a;font-weight:600}
.cam .gcue button,.gmap .gbtn,.hctl .gbtn{align-self:flex-start;height:26px;padding:0 12px;border:0;border-radius:13px;background:linear-gradient(#f3efe5,#d7cfbd);color:#1b1712;font:400 8px/1 Michroma,sans-serif;letter-spacing:.12em;cursor:pointer}
.hctl .gbtn{align-self:stretch;border-radius:5px;background:linear-gradient(#2e2a25,#1c1915);color:#e8e1d2;box-shadow:inset 0 1px 0 rgba(255,255,255,.08),0 2px 3px rgba(0,0,0,.5)}
.hctl .grow{display:flex;gap:6px;align-items:center}
.hctl .grow select{flex:1;min-width:0;height:28px;border-radius:5px;border:0;background:#2b2b29;color:#e8e1d2;font:500 12px Inter,sans-serif;padding:0 6px}
.hctl .grow span{flex:none;font:400 7.5px/1.2 Michroma,sans-serif;letter-spacing:.12em;opacity:.8}
.gmap{position:absolute;inset:0;z-index:6;border-radius:6px;background:#17140f;color:#eadfcc;padding:10px 12px;overflow:auto;font:12px/1.3 Inter,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.6)}
.gmap[hidden]{display:none}
.gmap .ghd{display:flex;gap:8px;align-items:center;margin-bottom:6px}
.gmap .ghd b{flex:1;font:400 9px/1 Michroma,sans-serif;letter-spacing:.14em;color:#ffb070}
.gmap table{width:100%;border-collapse:collapse}
.gmap th{text-align:left;font:400 7.5px/1 Michroma,sans-serif;letter-spacing:.12em;color:#b9ab95;padding:8px 4px 4px}
.gmap td{padding:3px 4px;border-top:1px solid rgba(255,255,255,.06);vertical-align:middle}
.gmap td:last-child{white-space:nowrap;color:#b9ab95;font-size:11px;text-align:right}
.gmap select{height:26px;max-width:100%;border-radius:4px;border:0;background:#2b2b29;color:#e8e1d2;font:500 12px Inter,sans-serif;padding:0 4px}
.gmap .fixed{color:#e9dccb;opacity:.75}
.gmap .tag{display:inline-block;margin-left:6px;padding:1px 5px;border-radius:3px;background:#3a2c1d;color:#ffb070;font-size:10px}
.gmap p{margin:8px 0 0;opacity:.7;font-size:11.5px}
.gmap small{display:block;font:400 7px/1.4 Michroma,sans-serif;letter-spacing:.1em;color:#9c8f7b;margin-top:1px}
.gmap label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
.gmap input[type=checkbox]{flex:none;width:16px;height:16px;margin:1px 0 0;accent-color:#ff7a44}
.gmap tr.off td{opacity:.6}
.gmap select:disabled{opacity:.5}
.cam .gbig{position:absolute;right:8px;top:8px;z-index:3;height:26px;padding:0 10px;border:0;border-radius:13px;background:rgba(20,16,12,.75);color:#f3e6d0;font:400 8px/1 Michroma,sans-serif;letter-spacing:.12em;cursor:pointer}
.cam .gbig[aria-pressed=true]{background:#ff7a44;color:#1b1712}
`;

function create(o) {
  const page = o.page || 'page';
  const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem('bg-gestures:' + k)); return v == null ? d : v; } catch (e) { return d; } },
                  set(k, v) { try { localStorage.setItem('bg-gestures:' + k, JSON.stringify(v)); } catch (e) {} } };
  const defaults = { ...DEFAULT_MAP, ...(o.defaults || {}) };
  const G = {
    on: false, mode: 0, scale: 2, lm: null, stream: null, lastT: -1, sm: {},
    map: { ...defaults, ...store.get('map:' + page, {}) }, extra: store.get('extra:' + page, {}), big: !!store.get('big:' + page, 0),
    midiOut: null, midiAcc: null,
    // theremin
    note: -1, n0: -1, held: [], size: 1, cpin: null, gone: 0, pitch: 0, vol: 1, bright: 0,
    // per hand role (0 = left, 1 = right)
    hs: [{}, {}], stretch: null, muted: false, sus: false, tilt: 0, bendT: 0, bendTilt: 0, vibBase: null,
    pair: [], lastClap: -1e9, lastSwipe: -1e9, taps: [], pick: 0, prevHands: [],
    last: { bend: 0, expr: 1, bright: 0 }, cc: {},
  };

  // ---------- UI ----------
  if (!document.getElementById('bgg-css')) { const s = document.createElement('style'); s.id = 'bgg-css'; s.textContent = CSS; document.head.appendChild(s); }
  const el = o.el;
  el.innerHTML =
    '<div class="cam"><video playsinline muted></video><canvas></canvas><p>Starting the camera&hellip;</p><div class="gtoast"></div><div class="gcue" hidden></div><button class="gbig" aria-pressed="false" title="A bigger camera picture">BIG</button></div>' +
    '<div class="hctl">' +
      '<div class="seg gmode"><button data-v="0" aria-pressed="true">THEREMIN</button><button data-v="1">CONTROL</button></div>' +
      '<div class="seg gscale"><button data-v="0">SMOOTH</button><button data-v="1">CHROM</button><button data-v="2" aria-pressed="true">MAJOR</button><button data-v="3">MINOR</button><button data-v="4">PENTA</button></div>' +
      '<div class="grow gmidi" hidden><span>MIDI OUT</span><select><option value="">This page</option></select></div>' +
      '<p class="hhelp"></p>' +
      '<button class="gbtn gmapbtn" title="Every move and what it does">GESTURE MAP</button>' +
    '</div>' +
    '<div class="gmap" hidden></div>';
  const q = s => el.querySelector(s);
  const V = q('video'), CV = q('canvas'), MSG = q('.cam p'), TOAST = q('.gtoast'), CUE = q('.gcue'), HELP = q('.hhelp'), MAP = q('.gmap');
  const msg = t => { MSG.textContent = t; };

  let toastT = 0;
  function toast(t) { TOAST.textContent = t; TOAST.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => TOAST.classList.remove('on'), 1300); if (o.onEvent) o.onEvent(t); }

  const has = id => !!(o.controls && o.controls[id]) || id === 'expression' || id === 'bend';
  const actHas = id => id === 'chords' || !!(o.actions && o.actions[id]);
  const label = id => { const L = typeof o.labels === 'function' ? o.labels() : o.labels; return (L && L[id]) || CONTROLS[id].label; };
  const isOn = id => !!(SLOT[id] && (SLOT[id].core || G.extra[id]));
  const target = id => isOn(id) ? G.map[id] || 'none' : 'none';
  function midiTxt(id) {
    const c = CONTROLS[id]; if (!c || c.kind === 'none') return '';
    return c.cc != null ? 'CC ' + c.cc : c.midi || '';
  }

  function help() {
    if (o.help) { const t = o.help(G.mode); if (t) { HELP.textContent = t; return; } }
    const t = n => label(target(n)), extras = SLOTS.filter(x => !x.core && G.extra[x.id]).length;
    HELP.textContent = (G.mode === 0
      ? 'Right hand plays: left and right for pitch, up for brighter. Left hand up and down is volume. Touch a left finger to your thumb for chords: index one note, middle a triad, ring a seventh, pinky a ninth. It stays until you change it. A right-hand fist stops.'
      : 'Pinch thumb and index, then move up or down: left hand turns ' + t('pinchL') + ', right hand turns ' + t('pinchR') + '. Swipe your right hand for the next sound. Make a fist to stop.')
      + (extras ? ' Extra gestures on: ' + extras + '.' : ' More gestures in GESTURE MAP.');
  }
  const CUES = [
    ['THEREMIN', ['<b>Right hand</b> plays: left and right for pitch, up for brighter.', '<b>Left hand</b> up and down is volume.', '<b>Chords:</b> touch a left finger to your thumb. Index one note, middle a triad, ring a seventh, pinky a ninth. It stays until you change it.', 'Make a <b>fist</b> with your right hand to stop.']],
    ['CONTROL', ['<b>Pinch</b> thumb and index, then move up or down to turn a knob: one knob per hand.', '<b>Swipe</b> your right hand for the next sound.', 'Make a <b>fist</b> to stop.']],
  ];
  function cue(force) {
    const key = 'seen3:' + G.mode;
    if (!force && store.get(key, 0)) { CUE.hidden = true; return; }
    const [t, lines] = CUES[G.mode];
    CUE.innerHTML = '<h5>' + t + '</h5><ul>' + lines.map(x => '<li>' + x + '</li>').join('') + '</ul><p style="margin:0;opacity:.75">Want more? GESTURE MAP has extra moves to switch on.</p><button>GOT IT</button>';
    CUE.hidden = false;
    CUE.querySelector('button').onclick = () => { CUE.hidden = true; store.set(key, 1); };
  }

  function drawMap() {
    const sect = (title, rows) => '<tr><th colspan="3">' + title + '</th></tr>' + rows;
    const name = x => x.label + '<small>' + MODE_TAG[x.mode] + (x.note ? ' &middot; ' + x.note : '') + '</small>';
    const fixed = (a, m, b, c) => '<tr><td>' + a + '<small>' + m + '</small></td><td class="fixed">' + b + '</td><td>' + (c || '') + '</td></tr>';
    const pick = x => {
      const cur = G.map[x.id] || 'none';
      const opts = x.opts.map(id => '<option value="' + id + '"' + (id === cur ? ' selected' : '') + '>' + label(id) + '</option>').join('');
      const local = cur === 'none' || (CONTROLS[cur].kind === 'act' ? actHas(cur) : has(cur));
      return '<td><select data-s="' + x.id + '"' + (isOn(x.id) ? '' : ' disabled') + '>' + opts + '</select>' + (local ? '' : '<span class="tag">MIDI ONLY</span>') + '</td><td>' + midiTxt(cur) + '</td>';
    };
    const core = x => '<tr><td>' + name(x) + '</td>' + pick(x) + '</tr>';
    const extra = x => '<tr' + (G.extra[x.id] ? '' : ' class="off"') + '><td><label><input type="checkbox" data-e="' + x.id + '"' + (G.extra[x.id] ? ' checked' : '') + '>' + name(x) + '</label></td>' + pick(x) + '</tr>';
    MAP.innerHTML = '<div class="ghd"><b>GESTURE MAP</b><button class="gbtn" data-r>RESET</button><button class="gbtn" data-x>CLOSE</button></div><table>' +
      sect('THE ESSENTIALS', fixed('Right hand: left and right, up and down', 'THEREMIN', 'Pitch, brightness', 'notes, CC 74') +
        fixed('Left hand: up and down', 'THEREMIN', 'Volume', 'CC 11') + SLOTS.filter(x => x.core).map(core).join('')) +
      sect('EXTRA GESTURES: TICK TO ADD', SLOTS.filter(x => !x.core).map(extra).join('')) +
      '</table><p>Every move sends the same MIDI on every Breakglass instrument, so in Ableton you can map it once with MIDI Map and keep it.' +
      (G.midiAcc ? '' : ' MIDI OUT appears in Chrome on a computer when a MIDI port is available.') + '</p>';
    MAP.querySelectorAll('select').forEach(x => x.onchange = () => { endAll(); G.map[x.dataset.s] = x.value; store.set('map:' + page, G.map); drawMap(); help(); });
    MAP.querySelectorAll('input[data-e]').forEach(x => x.onchange = () => { endAll(); if (x.checked) G.extra[x.dataset.e] = 1; else delete G.extra[x.dataset.e]; store.set('extra:' + page, G.extra); drawMap(); help(); });
    MAP.querySelector('[data-r]').onclick = () => { endAll(); G.map = { ...defaults }; G.extra = {}; store.set('map:' + page, {}); store.set('extra:' + page, {}); drawMap(); help(); };
    MAP.querySelector('[data-x]').onclick = () => { MAP.hidden = true; };
  }
  function setBig(b) {
    G.big = b; el.classList.toggle('big', b); q('.gbig').setAttribute('aria-pressed', b); store.set('big:' + page, b ? 1 : 0);
    if (o.onSize) o.onSize(b);
  }
  q('.gbig').onclick = () => setBig(!G.big);
  q('.gmapbtn').onclick = () => { if (MAP.hidden) { drawMap(); MAP.hidden = false; } else MAP.hidden = true; };

  el.querySelectorAll('.gmode button').forEach(b => b.onclick = () => setMode(+b.dataset.v));
  el.querySelectorAll('.gscale button').forEach(b => b.onclick = () => {
    G.scale = +b.dataset.v; el.querySelectorAll('.gscale button').forEach(x => x.setAttribute('aria-pressed', x === b));
  });
  function setMode(m) {
    reset(); G.mode = m;
    el.querySelectorAll('.gmode button').forEach(x => x.setAttribute('aria-pressed', +x.dataset.v === m));
    q('.gscale').hidden = m !== 0;
    help(); if (G.on) cue();
  }

  // ---------- MIDI out (Chrome on a computer) ----------
  function midiInit() {
    if (o.midi === false || G.midiAcc || !navigator.requestMIDIAccess) return;
    navigator.requestMIDIAccess().then(acc => {
      G.midiAcc = acc;
      const sel = q('.gmidi select');
      const fill = () => {
        const cur = sel.value; sel.innerHTML = '<option value="">This page</option>';
        acc.outputs.forEach(p => { const op = document.createElement('option'); op.value = p.id; op.textContent = p.name; sel.appendChild(op); });
        sel.value = [...sel.options].some(x => x.value === cur) ? cur : '';
        q('.gmidi').hidden = acc.outputs.size === 0;
      };
      fill(); acc.addEventListener('statechange', fill);
      sel.onchange = () => { reset(); G.midiOut = sel.value ? acc.outputs.get(sel.value) : null; };
    }).catch(() => {});
  }
  const send = b => { if (G.midiOut) try { G.midiOut.send(b); } catch (e) {} };
  function sendCC(id, v) {
    const c = CONTROLS[id]; if (!c || c.cc == null || !G.midiOut) return;
    const x = clamp(Math.round(v * 127), 0, 127); if (G.cc[id] === x) return; G.cc[id] = x;
    send([0xb0, c.cc, x]);
  }

  // ---------- outputs: notes and expression ----------
  const N = o.notes;
  const out = {
    on(n, v) { if (G.midiOut) send([0x90, n, v]); else N.on(n, v); },
    off(n) { if (G.midiOut) send([0x80, n, 0]); else N.off(n); },
    bend(semis) {
      if (Math.abs(semis - G.last.bend) < 0.01) return; G.last.bend = semis;
      if (G.midiOut) { const v = clamp(Math.round(8192 + semis / 12 * 8192), 0, 16383); send([0xe0, v & 127, v >> 7]); }
      else N.bend(semis);
    },
    expr(x) {
      if (Math.abs(x - G.last.expr) < 0.01) return; G.last.expr = x;
      if (G.midiOut) sendCC('expression', x); else N.expr(x);
    },
    bright(x) {
      if (Math.abs(x - G.last.bright) < 0.02) return; G.last.bright = x;
      if (G.midiOut) send([0xb0, 74, clamp(Math.round(64 + x * 63), 0, 127)]); else N.bright(x);
    },
  };
  const canBend = () => !!G.midiOut || (N.canBend ? N.canBend() : true);
  function pushBend() { out.bend(G.bendT + G.bendTilt); }

  // continuous controls
  const getC = id => id === 'expression' ? G.last.expr : o.controls && o.controls[id] ? o.controls[id].get() : (G.cc[id] != null ? G.cc[id] / 127 : 0.5);
  function setC(id, v) {
    v = clamp(v, 0, 1);
    if (id === 'expression') out.expr(v);
    else { const c = o.controls && o.controls[id]; if (c) c.set(v); sendCC(id, v); }
  }
  const beginC = id => { const c = o.controls && o.controls[id]; if (c && c.begin) c.begin(); };
  const endC = id => { const c = o.controls && o.controls[id]; if (c && c.end) c.end(); };

  // actions
  function act(id, a) {
    const A = o.actions || {};
    let res = '';
    if (id === 'mute') {
      if (G.midiOut) { send([0xb0, 20, a ? 127 : 0]); if (a) send([0xb0, 123, 0]); }
      if (A.mute) A.mute(a);
      if (a && G.held.length) releaseAll();
      res = a ? 'MUTE' : '';
    } else if (id === 'sustain') {
      if (G.sus === a) return; G.sus = a;
      if (G.midiOut) send([0xb0, 64, a ? 127 : 0]);
      if (A.sustain) A.sustain(a);
      return;
    } else if (id === 'tap') {
      const t = a; G.taps = G.taps.filter(x => t - x < 2500); G.taps.push(t);
      if (G.midiOut) { send([0xb0, 22, 127]); send([0xb0, 22, 0]); }
      if (G.taps.length < 2) { res = 'TAP'; }
      else {
        const bpm = 60000 / ((G.taps[G.taps.length - 1] - G.taps[0]) / (G.taps.length - 1));
        res = (A.tap && A.tap(bpm)) || 'TEMPO ' + Math.round(bpm);
      }
    } else if (id === 'play') {
      if (G.midiOut) { send([0xb0, 21, 127]); send([0xb0, 21, 0]); }
      res = (A.play && A.play()) || 'START/STOP';
    } else if (id === 'preset') {
      const r = A.preset ? A.preset(a) : null;
      if (G.midiOut && r && r.index != null) send([0xc0, r.index & 127]);
      res = (r && r.name) || (a > 0 ? 'NEXT' : 'PREVIOUS');
    } else if (id === 'pattern') {
      if (G.midiOut) send([0xb0, 14, Math.round(a * 127 / 3)]);
      res = (A.pattern && A.pattern(a)) || 'PATTERN ' + (a + 1);
    }
    if (res) toast(res);
  }

  // ---------- camera ----------
  async function start() {
    el.hidden = false; G.on = true; if (o.button) o.button.setAttribute('aria-pressed', true);
    help(); q('.gscale').hidden = G.mode !== 0; if (o.onShow) o.onShow(true); setBig(G.big); if (o.wake) o.wake();
    msg('Starting the camera…'); midiInit();
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no camera');
      G.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      V.srcObject = G.stream; await V.play();
      msg('Loading hand tracking…'); cue();
      if (!G.lm) {
        const mp = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER + '/vision_bundle.mjs');
        const fs = await mp.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER + '/wasm');
        const opts = d => ({ baseOptions: { modelAssetPath: d, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
        try { G.lm = await mp.HandLandmarker.createFromOptions(fs, opts(o.modelPath || 'hand_landmarker.task')); }
        catch (e) { G.lm = await mp.HandLandmarker.createFromOptions(fs, opts('https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task')); }
      }
      if (!G.on) return;
      msg('Show your hands');
      requestAnimationFrame(loop);
    } catch (e) {
      msg('');
      HELP.textContent = (o.noCamera && o.noCamera(e)) || ((e && e.name === 'NotAllowedError')
        ? 'Camera access was refused. Allow the camera for this site and try again.'
        : 'The camera could not start (' + ((e && (e.message || e.name)) || 'unknown') + ').');
    }
  }
  function stop() {
    G.on = false; el.hidden = true; if (o.button) o.button.setAttribute('aria-pressed', false);
    reset();
    if (G.stream) { G.stream.getTracks().forEach(t => t.stop()); G.stream = null; }
    if (o.onSize) o.onSize(false);
    if (o.onShow) o.onShow(false);
  }
  if (o.button) o.button.addEventListener('click', () => G.on ? stop() : start());

  function loop(now) {
    if (!G.on || !G.lm) return;
    if (V.readyState >= 2 && V.currentTime !== G.lastT) {
      G.lastT = V.currentTime;
      let res = null; try { res = G.lm.detectForVideo(V, now); } catch (e) {}
      process((res && res.landmarks) || [], now, (V.videoWidth || 4) / (V.videoHeight || 3));
    }
    requestAnimationFrame(loop);
  }

  // ---------- the recogniser ----------
  const sm = (key, v, a) => { const p = G.sm[key]; G.sm[key] = p === undefined ? v : p + (v - p) * a; return G.sm[key]; };

  function endGrab(s) { if (s.grab) { endC(s.grab.k); s.grab = null; } }
  function endAll() {
    G.hs.forEach(endGrab);
    if (G.stretch) { endC(G.stretch.k); G.stretch = null; }
  }
  function reset() {
    releaseAll();
    endAll();
    if (G.muted) { G.muted = false; act('mute', false); }
    act('sustain', false);
    G.bendT = 0; G.bendTilt = 0; out.bend(0); out.expr(1); out.bright(0);
    restoreVib();
    G.hs = [{}, {}]; G.sm = {}; G.pair = []; G.prevHands = [];
  }
  function restoreVib() { if (G.vibBase != null && o.controls && o.controls.vibrato) { o.controls.vibrato.set(G.vibBase); endC('vibrato'); } G.vibBase = null; }

  // raw: list of 21-landmark arrays; now: ms; asp: picture width / height
  function process(raw, now, asp) {
    asp = asp || 4 / 3;
    const hands = raw.map(l => features(l, asp)).sort((a, b) => a.x - b.x);
    // roles: with two hands, left and right on screen; with one, by which half it is in
    const role = [null, null];
    if (hands.length >= 2) { role[0] = hands[0]; role[1] = hands[hands.length - 1]; }
    else if (hands.length === 1) role[hands[0].x < 0.5 ? 0 : 1] = hands[0];

    // --- everywhere: fist hold = mute, quick fist = tap ---
    let anyMute = false;
    const playing = G.mode === 0 && hands.length ? hands[hands.length - 1] : null;
    [0, 1].forEach(r => {
      const h = role[r] && (!playing || role[r] === playing) ? role[r] : null, s = G.hs[r];
      if (!h) { s.fistAt = 0; s.muting = false; s.fistN = 0; return; }
      if (h.fist) {
        if (!s.fistAt) { s.fistAt = now; s.fistN = 0; s.fromOpen = s.openAt && now - s.openAt < 500; }
        s.fistN++;
        if (!s.muting && now - s.fistAt >= T.fistHold && target('fist') === 'mute') s.muting = true;
      } else {
        if (s.fistAt && !s.muting && s.fromOpen && s.fistN >= 2 && now - s.fistAt < T.fistHold + 120) {
          const tg = target('tapfist'); if (tg !== 'none') act(tg, tg === 'tap' ? s.fistAt : 1);
        }
        s.fistAt = 0; s.muting = false;
        if (h.fingers >= 3) s.openAt = now;
      }
      if (s.muting) anyMute = true;
    });
    if (anyMute !== G.muted) { G.muted = anyMute; act('mute', anyMute); }

    // --- everywhere: clap ---
    if (hands.length >= 2) {
      const d = Math.hypot(role[0].px - role[1].px, role[0].py - role[1].py);
      G.pair.push([now, d]); G.pair = G.pair.filter(p => now - p[0] < T.clapTime);
      const far = G.pair.some(p => p[1] > T.clapFrom);
      if (d < T.clapTo && far && now - G.lastClap > T.clapGap) clap(now);
    } else {
      // hands often vanish as they meet: two hands closing fast, then fewer than two
      const p = G.pair;
      if (p.length >= 2 && now - p[p.length - 1][0] < 120) {
        const last = p[p.length - 1][1], first = p[0][1];
        if (last < 0.24 && first - last > 0.12 && now - G.lastClap > T.clapGap) clap(now);
      }
      G.pair = [];
    }

    // --- everywhere: tilt of the right hand (the playing hand in THEREMIN) ---
    const R = G.mode === 0 ? (hands.length ? hands[hands.length - 1] : null) : role[1];
    let tilt = 0;
    if (R && !R.fist && !(G.hs[1].pinch)) {
      const a = sm('roll', R.roll, 0.35), m = Math.abs(a);
      tilt = m < T.tiltDead ? 0 : Math.sign(a) * Math.min(1, (m - T.tiltDead) / (T.tiltFull - T.tiltDead));
    } else delete G.sm.roll;
    G.tilt = tilt;
    const tt = target('tilt');
    if (tt === 'bend' && canBend()) { G.bendTilt = tilt * BEND_SEMIS; restoreVib(); }
    else {
      G.bendTilt = 0;
      if ((tt === 'vibrato' || tt === 'bend') && o.controls && o.controls.vibrato) {
        if (tilt !== 0) { if (G.vibBase == null) { G.vibBase = o.controls.vibrato.get(); beginC('vibrato'); } o.controls.vibrato.set(clamp(G.vibBase + Math.abs(tilt) * (1 - G.vibBase), 0, 1)); sendCC('vibrato', o.controls.vibrato.get()); }
        else restoreVib();
      }
    }

    if (G.mode === 0) theremin(hands, now);
    else control(role, now);
    pushBend();
    G.hands = hands; G.role = role;
    if (!o.noDraw) draw(hands, role);
    return { hands, role };
  }
  function clap(now) { G.lastClap = now; G.pair = []; const tg = target('clap'); if (tg !== 'none') act(tg, tg === 'tap' ? now : 1); }

  // chords: the left hand's fingers say how many notes the right hand plays (1 = single note ... 5 = ninth chord)
  const SHAPES = [null, [0], [0, 7], [0, 4, 7], [0, 4, 7, 11], [0, 4, 7, 11, 14]];
  const CHORD_NAMES = [null, 'SINGLE NOTE', 'POWER CHORD', 'TRIAD', 'SEVENTH', 'NINTH'];
  function chordNotes(root, size) {
    if (G.scale < 2 || size === 1) return SHAPES[size].map(i => root + i);
    // stack every other note of the scale on the root, so MAJOR and MINOR give the right chord on each step
    const sc = SCALES[G.scale], L = sc.length, pc = ((root % 12) + 12) % 12;
    let idx = sc.indexOf(pc); if (idx < 0) idx = 0;
    const degs = size === 2 ? [0, L === 7 ? 4 : 3] : [0, 2, 4, 6, 8].slice(0, size);
    return degs.map(d => { const k = idx + d; return root - sc[idx] + Math.floor(k / L) * 12 + sc[k % L]; });
  }
  function releaseAll() { G.held.forEach(n => out.off(n)); G.held = []; G.note = -1; G.n0 = -1; G.bendT = 0; }
  // left hand: touch a finger to the thumb to pick how many notes; it stays until you pick again
  const LATCH = [0, 1, 3, 4, 5];   // index = one note, middle = triad, ring = seventh, pinky = ninth
  function chordLatch(volH) {
    if (!volH || target('chords') === 'none') { G.cpin = null; return; }
    const f = volH.fist ? 0 : pinchOf(volH, G.cpin && G.cpin.f);
    if (!f) { G.cpin = null; return; }
    if (!G.cpin || G.cpin.f !== f) G.cpin = { f, n: 0, done: false };
    if (++G.cpin.n >= 4 && !G.cpin.done) {
      G.cpin.done = true;
      const size = LATCH[f];
      if (size !== G.size) { G.size = size; toast(CHORD_NAMES[size]); }
    }
  }

  function theremin(hands, now) {
    const play = hands.length ? hands[hands.length - 1] : null, volH = hands.length > 1 ? hands[0] : null;
    G.vol = volH ? clamp((0.85 - sm('vy', volH.y, 0.5)) / 0.6, 0, 1) : 1;
    out.expr(G.vol);
    chordLatch(volH);
    const size = target('chords') === 'none' ? 1 : G.size || 1;
    if (!play || G.muted) {
      if (G.held.length && (now - G.gone > 150 || G.muted)) releaseAll();
      return;
    }
    if (play.fist) return;
    G.gone = now;
    const px = sm('px', play.x, 0.55), py = sm('py', play.y, 0.4);
    G.bright = clamp((0.6 - py) * 2, -1, 1); out.bright(G.bright);
    const hard = clamp((sm('sz', play.size, 0.3) - T.nearLo) / (T.nearHi - T.nearLo), 0, 1);
    const vel = target('near') !== 'none' ? Math.round(clamp(45 + 82 * hard, 1, 127)) : 100;
    const base = N.base ? N.base() : 48, raw = clamp((px - 0.12) / 0.76, 0, 1) * SPAN;
    const bendable = canBend();
    let tgt = raw;
    const sc = SCALES[G.scale] || (bendable ? null : SCALES[1]);
    if (sc) {
      let best = null, bd = 1e9;
      for (let oc = 0; oc <= SPAN + 12; oc += 12) for (const d of sc) {
        const s2 = oc + d; if (s2 > SPAN) continue;
        const dd = Math.abs(s2 - raw) - (G.note >= 0 && s2 === G.pitch ? 0.35 : 0);
        if (dd < bd) { bd = dd; best = s2; }
      }
      tgt = best;
    }
    G.pitch = tgt;
    if (bendable && (size === 1 || !sc)) {
      // glide: the whole chord shape rides the pitch bend, retriggered when it has gone too far or changed size
      const fresh = () => { releaseAll(); G.n0 = base + Math.round(tgt); G.held = SHAPES[size].map(i => G.n0 + i); G.note = G.n0; pushBend(); G.held.forEach(n => out.on(n, vel)); };
      if (!G.held.length || G.held.length !== size || G.held[0] !== G.n0) fresh();
      let b = base + tgt - G.n0;
      if (Math.abs(b) > 11) { fresh(); b = base + tgt - G.n0; }
      G.bendT = b;
    } else {
      // snapped: notes the new chord shares with the old one keep ringing, only the others change
      if (G.bendT) { G.bendT = 0; pushBend(); }
      const want = chordNotes(base + Math.round(tgt), size);
      const v = bendable ? vel : Math.round(clamp(vel * (0.5 + 0.5 * G.vol), 1, 127));
      G.held.filter(n => !want.includes(n)).forEach(n => out.off(n));
      want.filter(n => !G.held.includes(n)).forEach(n => out.on(n, v));
      G.held = want; G.note = want[0]; G.n0 = want[0];
    }
  }

  function control(role, now) {
    // pinch state per hand
    [0, 1].forEach(r => {
      const h = role[r], s = G.hs[r];
      const f = h && !h.fist ? pinchOf(h, s.pinch, f => f === 1 || target('pinch' + f) !== 'none') : 0;
      if (f && f !== s.pinch) { endGrab(s); s.pinch = f; s.y0 = h.y; }
      if (!f) { if (s.pinch) endGrab(s); s.pinch = 0; s.blocked = false; delete G.sm['g' + r]; }
    });
    const L = role[0], R = role[1], sL = G.hs[0], sR = G.hs[1];
    // both hands pinching: stretch
    if (L && R && sL.pinch && sR.pinch && !(sL.blocked && sR.blocked) && target('stretch') !== 'none') {
      const d = Math.abs(R.px - L.px), k = target('stretch');
      if (!G.stretch) { endGrab(sL); endGrab(sR); if (k !== 'none') { G.stretch = { k, d0: d, v0: getC(k) }; beginC(k); toast(label(k)); } else G.stretch = { k, d0: d }; }
      else if (k !== 'none') setC(k, G.stretch.v0 + (sm('st', d, 0.5) - G.stretch.d0) * 1.4);
    } else {
      if (G.stretch) { if (G.stretch.k !== 'none') endC(G.stretch.k); G.stretch = null; delete G.sm.st; sL.blocked = !!sL.pinch; sR.blocked = !!sR.pinch; }
      [0, 1].forEach(r => {
        const h = role[r], s = G.hs[r];
        if (!h || !s.pinch || s.blocked) return;
        const k = target(s.pinch === 1 ? (r ? 'pinchR' : 'pinchL') : 'pinch' + s.pinch);
        if (k === 'none') return;
        if (!s.grab) { s.grab = { k, y0: h.y, v0: getC(k) }; beginC(k); toast(label(k)); }
        else setC(k, s.grab.v0 + (s.grab.y0 - sm('g' + r, h.y, 0.5)) * 1.6);
      });
    }
    // right hand, not pinching: closer = expression, swipe = preset
    if (R && !sR.pinch && !R.fist) {
      const k = target('near');
      if (k !== 'none') {
        const v = clamp((sm('sz', R.size, 0.3) - T.nearLo) / (T.nearHi - T.nearLo), 0, 1);
        if (k === 'expression') out.expr(v); else setC(k, v);
      }
      const xs = (sR.xs = (sR.xs || []).filter(p => now - p[0] < T.swipeTime));
      xs.push([now, R.x, R.y]);
      if (R.fingers >= 3 && now - G.lastSwipe > T.swipeGap && xs.length >= 3) {
        const dx = R.x - xs[0][1], dy = R.y - xs[0][2];
        if (Math.abs(dx) > T.swipeDist && Math.abs(dy) < Math.abs(dx) * 0.6) {
          G.lastSwipe = now; sR.xs = [];
          const tg = target('swipe'), dir = dx > 0 ? 1 : -1;
          if (tg === 'preset') act('preset', dir);
          else if (tg === 'pattern') act('pattern', (G.pick + dir + 4) % 4), G.pick = (G.pick + dir + 4) % 4;
        }
      }
    } else { sR.xs = []; delete G.sm.sz; }
    if (!R && G.last.expr !== 1 && target('near') === 'expression') out.expr(1);
    // left hand: open = sustain, 1 to 4 fingers held still = pattern
    const susOn = !!(L && L.open && !sL.pinch && target('open') === 'sustain');
    act('sustain', susOn);
    if (L && !sL.pinch && !L.fist && L.count >= 1 && L.count <= 4 && target('fingers') !== 'none') {
      if (sL.count !== L.count) { sL.count = L.count; sL.countAt = now; sL.cx = L.x; sL.cy = L.y; }
      else if (now - sL.countAt > T.countHold && !sL.fired && Math.hypot(L.x - sL.cx, L.y - sL.cy) < 0.08) {
        sL.fired = true; const i = L.count - 1;
        if (target('fingers') === 'pattern') { G.pick = i; act('pattern', i); }
        else act('preset', { pick: i });
      }
    } else if (L) { if (L.count !== sL.count) { sL.count = L.count; sL.fired = false; } }
    if (L && sL.count !== L.count) sL.fired = false;
    if (!L) { sL.count = 0; sL.fired = false; }
  }

  // ---------- overlay ----------
  function draw(hands, role) {
    const r = CV.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width) return;
    if (CV.width !== Math.round(r.width * dpr)) { CV.width = Math.round(r.width * dpr); CV.height = Math.round(r.height * dpr); }
    const g = CV.getContext('2d'), W = r.width, Hh = r.height;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hh);
    g.font = '600 10px Inter, sans-serif'; g.textAlign = 'center';
    if (G.mode === 0) {
      const base = N.base ? N.base() : 48, sc = SCALES[G.scale] || SCALES[1];
      for (let s2 = 0; s2 <= SPAN; s2++) {
        if (!sc.includes(s2 % 12)) continue;
        const x = (0.12 + 0.76 * s2 / SPAN) * W, cur = G.held.includes(base + s2);
        g.fillStyle = cur ? 'rgba(255,122,68,.9)' : (base + s2) % 12 === 0 ? 'rgba(255,240,220,.5)' : 'rgba(255,240,220,.18)';
        g.fillRect(x - (cur ? 1.5 : 0.5), 0, cur ? 3 : 1, Hh - 16);
        if ((base + s2) % 12 === 0 || cur) { g.fillStyle = 'rgba(255,240,220,.85)'; g.fillText(NAMES[(base + s2) % 12] + (Math.floor((base + s2) / 12) - 2), x, Hh - 4); }
      }
      if (target('chords') !== 'none') { g.textAlign = 'left'; g.fillStyle = G.size > 1 ? '#ffd36a' : 'rgba(255,240,220,.7)'; g.fillText(CHORD_NAMES[G.size || 1], 22, 22); g.textAlign = 'center'; }
      g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(6, 10, 8, Hh - 30);
      g.fillStyle = '#ff7a44'; g.fillRect(6, 10 + (Hh - 30) * (1 - G.vol), 8, (Hh - 30) * G.vol);
    } else {
      // knobs in hand: a bar beside each grabbing hand
      [0, 1].forEach(rr => {
        const s = G.hs[rr], h = role[rr];
        if (!s.grab || !h) return;
        bar(g, h.x * W + (rr ? 26 : -26), h.y * Hh, getC(s.grab.k), label(s.grab.k), Hh);
      });
      if (G.stretch && role[0] && role[1] && G.stretch.k !== 'none') {
        const a = role[0], b = role[1];
        g.strokeStyle = '#ffd36a'; g.lineWidth = 2; g.setLineDash([5, 5]);
        g.beginPath(); g.moveTo(a.x * W, a.y * Hh); g.lineTo(b.x * W, b.y * Hh); g.stroke(); g.setLineDash([]);
        g.fillStyle = 'rgba(255,240,220,.95)';
        g.fillText(label(G.stretch.k) + ' ' + Math.round(getC(G.stretch.k) * 100) + '%', (a.x + b.x) / 2 * W, (a.y + b.y) / 2 * Hh - 10);
      }
      const L = role[0];
      if (L && !G.hs[0].pinch) {
        g.fillStyle = 'rgba(255,240,220,.9)';
        const t = G.sus ? 'SUSTAIN' : (L.count >= 1 && L.count <= 4 && target('fingers') !== 'none') ? L.count + (G.hs[0].fired ? ' ✓' : '') : '';
        if (t) g.fillText(t, L.x * W, Math.max(12, L.y * Hh - 34));
      }
    }
    // tilt gauge above the right hand
    const R = G.mode === 0 ? (hands.length ? hands[hands.length - 1] : null) : role[1];
    if (R && G.tilt !== 0) {
      const cx = R.x * W, cy = R.y * Hh - 30;
      g.strokeStyle = 'rgba(255,211,106,.9)'; g.lineWidth = 3;
      g.beginPath(); g.arc(cx, cy + 22, 22, -Math.PI / 2, -Math.PI / 2 + G.tilt * 0.8, G.tilt < 0); g.stroke();
    }
    hands.forEach(h => {
      g.fillStyle = h.fist ? 'rgba(255,90,60,.9)' : 'rgba(255,211,106,.9)';
      for (const p of h.pts || []) { g.beginPath(); g.arc((1 - p.x) * W, p.y * Hh, 2.2, 0, 7); g.fill(); }
      const pin = Math.min(h.pinch[1], h.pinch[2], h.pinch[3], h.pinch[4]) < T.pinchOn;
      g.strokeStyle = pin ? '#ffd36a' : 'rgba(255,122,68,.9)'; g.lineWidth = 2;
      g.beginPath(); g.arc(h.x * W, h.y * Hh, 14, 0, 7); g.stroke();
    });
    if (G.muted) {
      g.fillStyle = 'rgba(120,20,10,.35)'; g.fillRect(0, 0, W, Hh);
      g.font = '400 14px Michroma, sans-serif'; g.fillStyle = '#ffd0c0'; g.fillText('MUTE', W / 2, Hh / 2);
    }
    msg(hands.length ? '' : 'Show your hands');
  }
  function bar(g, x, y, v, name, Hh) {
    const h = Math.min(90, Hh * 0.5), top = clamp(y - h / 2, 6, Hh - h - 16);
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(x - 6, top, 12, h);
    g.fillStyle = '#ffd36a'; g.fillRect(x - 6, top + h * (1 - v), 12, h * v);
    g.fillStyle = 'rgba(255,240,220,.95)'; g.fillText(name, x, top + h + 12);
  }

  setMode(0);
  return {
    start, stop, setMode, process, reset, toast, help,
    get on() { return G.on; }, get mode() { return G.mode; }, get map() { return { ...G.map }; },
    state: G, controls: CONTROLS, slots: SLOTS, tunables: T,
  };
}

root.BGGestures = { create, features, CONTROLS, SLOTS, DEFAULT_MAP, T };
})(typeof window !== 'undefined' ? window : globalThis);
