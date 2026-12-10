# Adds (or refreshes) the link preview tags on every page. Safe to run again.
# Run from the repo root after copying in a new build of any demo page:  python3 tools/og/add_tags.py
import re
B = 'https://demos.breakglass.ca/'
PAGES = {
 'index.html': ('Breakglass Studios demos', 'Four instruments built from the gear at our Montréal studio: Echo, Spring, Tines and Patchwork. Play them in your browser, or get the plugins for Ableton Live.', '', 'breakglass-demos'),
 'install.html': ('Install Breakglass plugins', 'How to install the Breakglass Echo, Spring, Tines and Patchwork plugins in Ableton Live on Mac.', 'install.html', 'breakglass-demos'),
 'echo/index.html': ('Breakglass Echo', 'A tape echo you can play in your browser. Touch the tape to make it warble. Repeats that run away, sound on sound. Plugin for Ableton Live on Mac.', 'echo/', 'echo'),
 'spring/index.html': ('Breakglass Spring', 'A long, warm two-channel spring reverb you can play in your browser. Plugin for Ableton Live on Mac.', 'spring/', 'spring'),
 'tines/index.html': ('Breakglass Tines', 'Electric piano and poly synth with sound banks and an arpeggiator. Play it in your browser with a MIDI keyboard, or with your hands in front of the camera. Plugin for Ableton Live on Mac.', 'tines/', 'tines'),
 'patchbay/index.html': ('Breakglass Patch Bay', 'Patch the Breakglass instruments through the effects with cables, like the studio patch bay. Tines, Patchwork and your mic into Echo and Spring, all on one clock. Free in your browser.', 'patchbay/', 'patchbay'),
 'eq/index.html': ('Breakglass Spectral Sonic EQ', 'A three-band stereo channel EQ in 2 dB clicks, inspired by the channel strips on the Breakglass console. Drag the curve, play it in your browser with your mic or your own sound.', 'eq/', 'eq'),
 'kashmir/index.html': ('Breakglass Kashmir', 'A stereo compressor and limiter with a diode-bridge heart. Play it in your browser with a drum loop, your mic or your own file. Plugin for Ableton Live on Mac coming soon.', 'kashmir/', 'kashmir'),
 'patchwork/index.html': ('Breakglass Patchwork', 'A drum machine built from our own modular hits. Sixteen steps, eight voices, every sound tunable. Play it in your browser. Plugin for Ableton Live on Mac.', 'patchwork/', 'patchwork'),
}
esc = lambda s: s.replace('&', '&amp;').replace('"', '&quot;')
for f, (t, d, u, img) in PAGES.items():
    s = open(f).read()
    alt = 'Breakglass Echo, Spring, Tines and Patchwork plugins' if img == 'breakglass-demos' else 'Breakglass Patch Bay: instruments patched through effects with cables' if img == 'patchbay' else f'{t} plugin'
    tags = f'''<!-- og:start -->
<meta name="description" content="{esc(d)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Breakglass Studios">
<meta property="og:title" content="{esc(t)}">
<meta property="og:description" content="{esc(d)}">
<meta property="og:url" content="{B}{u}">
<meta property="og:image" content="{B}og/{img}.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{esc(alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{esc(t)}">
<meta name="twitter:description" content="{esc(d)}">
<meta name="twitter:image" content="{B}og/{img}.jpg">
<!-- og:end -->
'''
    # drop any earlier block (marked or not), then insert right after <title>
    s = re.sub(r'<!-- og:start -->.*?<!-- og:end -->\n', '', s, flags=re.S)
    s = re.sub(r'<meta (name="description"|property="og:[^"]*"|name="twitter:[^"]*") content="[^"]*">\n', '', s)
    s, n = re.subn(r'(<title>.*?</title>\n)', lambda m: m.group(1) + tags, s, count=1)
    assert n == 1, f'no <title> in {f}'
    open(f, 'w').write(s)
    print('ok', f)
