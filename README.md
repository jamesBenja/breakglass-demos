# Breakglass Studios demos

Playable phone prototypes from Breakglass Studios, served at https://demos.breakglass.ca (GitHub Pages).

- `echo/`: Breakglass Echo, a modelled tape echo
- `spring/`: Breakglass Spring, a spring reverb
- `kashmir/`: Breakglass Kashmir, a stereo compressor/limiter (built from breakglass-plugins `kashmir/` by `tools/build_web.py`; the patch bay loads `kashmir/kashmir-processor.js`).
- `tines/`, `patchwork/`: the instruments
- `patchbay/`: a patch bay that runs all of them in one audio context on one clock. It loads the other folders' worklets and kit by relative path (`../echo/echo-processor.js`, `../spring/spring-processor.js`, `../tines/tines-processor.js` wrapped with a transport-aware processor, `../patchwork/kit/*.wav`), so those message APIs must stay compatible. Patchwork's sample offsets (`OFF`) are copied into the page: refresh them if the kit changes.
- Patch bay module slots: every jack is a stereo pair. EQ (`../eq/eq-processor.js`, processor `bg-eq`, run as NCH=4 console channels eq1..eq4, each its own worklet with a fader gain after it, state `S.ch[]`) and KASHMIR (the summing bus, `../kashmir/kashmir-processor.js`, processor `kashmir`) are listed in `MODS` in `patchbay/index.html`; the page probes each worklet path and shows the module's jacks and panel only once the file is on the site. Contract: one stereo input, one stereo output (`outputChannelCount:[2]`, `channelCount:2`, explicit), `port.postMessage({type:'params',p:{...}})`, optional `{type:'meter',...}` back (Kashmir's `gr:[l,r]` drives the bay's gain reduction bar). To add another module: a `MODS` entry, a `COLS` entry, a `u-<key>` unit section, and its controls and params in `modUI`/`modParams`.

Each folder is a plain page plus its AudioWorklet file, loaded by relative path. No build step.
Live input needs headphones. To embed on breakglass.ca, the iframe needs `allow="microphone; camera; autoplay"` (camera is for the Tines hand control).

## Link previews

**After copying a new build of any demo page in, run `python3 tools/og/add_tags.py`** from the repo root. It puts back each page's preview tags (title, description, image) between `<!-- og:start -->` and `<!-- og:end -->`, and is safe to run again. Without it, a shared link shows no picture.


`og/*.jpg` are the 1200x630 share images (menu + one per plugin), made from the menu's own units.
To rebuild after changing a unit in `index.html`:
`N=$(python3 tools/og/make_og.py . <folder with Michroma.woff2 and Inter.woff2>) && node tools/og/shot.js og $N`, then convert the PNGs to JPG.
