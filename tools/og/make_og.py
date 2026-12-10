# Builds 1200x630 social preview images from the menu's own units (plate + window).
import re, sys, pathlib
repo = pathlib.Path(sys.argv[1]); fonts = pathlib.Path(sys.argv[2]); out = repo/'og'; out.mkdir(exist_ok=True)
src = (repo/'index.html').read_text()
css = re.search(r'<style>(.*?)</style>', src, re.S).group(1)
units = {}
for m in re.finditer(r'<section class="unit".*?</section>', src, re.S):
    s = m.group(0)
    fx = re.search(r'data-fx="(\w+)"', s).group(1)
    plate = re.search(r'<div class="plate">.*?</div>', s, re.S).group(0)
    win = re.search(r'<div class="win".*?</svg></div>', s, re.S).group(0)
    win = re.sub(r'<span class="cue">.*?</span>', '', win)
    desc = re.search(r'<div class="desc"><span>(.*?)</span>', s, re.S).group(1)
    units[fx] = (plate, win, desc)
base = f"""<style>@font-face{{font-family:Michroma;src:url(file://{fonts}/Michroma.woff2)}}
@font-face{{font-family:Inter;src:url(file://{fonts}/Inter.woff2);font-weight:100 900}}
{css}
*{{animation:none!important}}
html,body{{width:1200px;height:630px;overflow:hidden}}
.card{{width:1200px;height:630px;display:flex;gap:44px;padding:56px 56px;align-items:center}}
.left{{width:360px;flex:none}}
.logo{{font-size:31px;white-space:nowrap}} .logo small{{font-size:13px;margin-top:12px}}
.rule{{width:64px;height:3px;background:var(--acc);margin:30px 0 26px}}
.head{{font:600 27px/1.28 Inter,sans-serif;color:var(--ink);margin:0}}
.sub{{font:400 18px/1.45 Inter,sans-serif;color:#cfc6b8;margin:16px 0 0}}
.tag{{font:400 11px/1 Michroma,sans-serif;letter-spacing:.22em;color:var(--mute);margin-top:34px}}
.grid{{flex:1;display:grid;grid-template-columns:1fr 1fr;gap:18px}}
.grid .unit{{margin:0;padding:10px 10px 12px}}
.grid .plate{{padding:8px 10px}} .grid .plate b{{font-size:16px!important}} .grid .plate i{{font-size:7px}}
.solo{{flex:1}} .solo .unit{{margin:0;padding:16px 16px 18px}}
.solo .plate{{padding:14px 16px}} .solo .plate b{{font-size:34px!important}} .solo .plate i{{font-size:11px}}
.solo .win{{margin-top:14px;padding:7px}}
</style>"""
def page(body): return f"<!DOCTYPE html><html><head><meta charset=utf-8>{base}</head><body>{body}</body></html>"
left_menu = """<div class="left"><div class="logo">BREAKGLASS<small>STUDIOS · DEMOS</small></div><div class="rule"></div>
<p class="head">Four instruments built from the gear at our Montréal studio.</p>
<p class="sub">Play them in your browser, or get the plugins for Ableton Live.</p>
<div class="tag">LA SUITE FERA DU BRUIT</div></div>"""
grid = '<div class="grid">' + ''.join(f'<div class="unit">{p}{w}</div>' for fx, (p, w, _) in units.items() if fx not in ('patchbay', 'eq')) + '</div>'
pages = {'breakglass-demos': page(f'<div class="card">{left_menu}{grid}</div>')}
names = {'echo':'Echo','spring':'Spring','tines':'Tines','patchwork':'Patchwork'}
for fx, (p, w, d) in units.items():
    left = f"""<div class="left"><div class="logo">BREAKGLASS<small>STUDIOS · DEMOS</small></div><div class="rule"></div>
<p class="head" style="font-size:25px">{d}</p><p class="sub">{'Free in your browser. No install.' if fx == 'patchbay' else 'Play it free in your browser. Plugin for Ableton Live on Mac coming soon.' if fx == 'eq' else 'Play it free in your browser. Plugin for Ableton Live on Mac.'}</p>
<div class="tag">LA SUITE FERA DU BRUIT</div></div>"""
    pages[fx] = page(f'<div class="card">{left}<div class="solo"><div class="unit">{p}{w}</div></div></div>')
for name, html in pages.items():
    (pathlib.Path('/tmp')/f'og_{name}.html').write_text(html)
print(' '.join(pages))
