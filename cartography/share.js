// Personal share image (1080 x 1350, Instagram portrait): the act, its documented and self-reported neighbours
// drawn from the map layout, and the site address. Calculated likeness is never drawn here.
window.CartoShare = {
  async render(n, { byId, edges, fam, lang, T }) {
    try { await Promise.all([document.fonts.load("120px Anton"), document.fonts.load("90px 'Bagel Fat One'"), document.fonts.load("800 30px Archivo")]); } catch (e) {}
    const W = 1080, H = 1350, cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const c = cv.getContext("2d");
    c.fillStyle = "#0f0f0c"; c.fillRect(0, 0, W, H);
    // a few cracks, deterministic per act
    let seed = [...n.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    c.strokeStyle = "rgba(238,226,200,.08)"; c.lineWidth = 1.2;
    for (let i = 0; i < 12; i++) {
      let a = rnd() * Math.PI * 2, r = 30, x = W / 2, y = 720;
      c.beginPath(); c.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
      while (r < 900) { r += 60 + rnd() * 90; a += (rnd() - .5) * .35; c.lineTo(x + r * Math.cos(a), y + r * Math.sin(a)); }
      c.stroke();
    }
    c.fillStyle = "#eee2c8"; c.font = "120px Anton"; c.textBaseline = "alphabetic";
    c.fillText("BREAKGLASS", 64, 170);
    c.fillStyle = "#d9c09b"; c.font = "800 30px Archivo";
    c.fillText(T.subtitle, 68, 220);

    // neighbourhood
    const links = edges.filter(e => e.evidence !== "calculated" && (e.source === n.id || e.target === n.id));
    const nb = links.map(e => ({ e, o: byId[e.source === n.id ? e.target : e.source] })).filter(x => x.o).slice(0, 14);
    const cx = W / 2, cy = 700, R = 300;
    const pts = nb.map(({ o }, i) => {
      let dx = o.x - n.x, dy = o.y - n.y, d = Math.hypot(dx, dy);
      if (d < 1) { dx = Math.cos(i); dy = Math.sin(i); d = 1; }
      const k = Math.min(1, .35 + d / 400);
      return { x: cx + dx / d * R * k, y: cy + dy / d * R * k };
    });
    const colOf = x => x.families && x.families[0] ? fam[x.families[0]].color : x.kind ? "#d9c09b" : "#eee2c8";
    const glow = c.createRadialGradient(cx, cy, 0, cx, cy, 420);
    glow.addColorStop(0, colOf(n) + "55"); glow.addColorStop(1, colOf(n) + "00");
    c.fillStyle = glow; c.fillRect(0, 250, W, 900);
    nb.forEach(({ e, o }, i) => {
      const p = pts[i];
      c.strokeStyle = e.evidence === "documented" ? "rgba(238,226,200,.75)" : "rgba(232,185,60,.85)";
      c.setLineDash(e.evidence === "documented" ? [] : [10, 8]); c.lineWidth = 3;
      c.beginPath(); c.moveTo(cx, cy); c.quadraticCurveTo((cx + p.x) / 2 - (p.y - cy) * .15, (cy + p.y) / 2 + (p.x - cx) * .15, p.x, p.y); c.stroke();
      c.setLineDash([]);
      if (o.kind) { c.save(); c.translate(p.x, p.y); c.rotate(Math.PI / 4); c.fillStyle = "#0f0f0c"; c.strokeStyle = "#d9c09b"; c.lineWidth = 3; c.fillRect(-11, -11, 22, 22); c.strokeRect(-11, -11, 22, 22); c.restore(); }
      else { c.fillStyle = colOf(o); c.beginPath(); c.arc(p.x, p.y, 15, 0, 7); c.fill(); }
      c.font = "700 26px Archivo"; c.lineWidth = 6; c.strokeStyle = "#0f0f0c"; c.lineJoin = "round";
      const right = p.x >= cx, tx = right ? p.x + 24 : p.x - 24;
      c.textAlign = right ? "left" : "right";
      const label = o.name.length > 26 ? o.name.slice(0, 25) + "…" : o.name;
      c.strokeText(label, tx, p.y + 9); c.fillStyle = "#eee2c8"; c.fillText(label, tx, p.y + 9);
      c.textAlign = "left";
    });
    if (n.bg_credit_count) { c.strokeStyle = "#ff402d"; c.lineWidth = 5; c.beginPath(); c.arc(cx, cy, 46, 0, 7); c.stroke(); }
    if (n.contributed) { c.strokeStyle = "#e8b93c"; c.setLineDash([10, 6]); c.lineWidth = 5; c.beginPath(); c.arc(cx, cy, 46, 0, 7); c.stroke(); c.setLineDash([]); }
    c.shadowColor = colOf(n); c.shadowBlur = 40; c.fillStyle = colOf(n); c.beginPath(); c.arc(cx, cy, 32, 0, 7); c.fill(); c.shadowBlur = 0;

    // name, fitted to the width
    let size = 110; c.font = `${size}px 'Bagel Fat One'`;
    while (c.measureText(n.name).width > W - 128 && size > 44) { size -= 4; c.font = `${size}px 'Bagel Fat One'`; }
    c.fillStyle = "#ff402d"; c.fillText(n.name, 64, 1150);
    c.font = "400 28px Archivo"; c.fillStyle = "#d9c09b";
    const docN = links.filter(e => e.evidence === "documented").length, selfN = links.length - docN;
    const line = lang === "fr"
      ? [n.bg_credit_count ? `${n.bg_credit_count} crédits Breakglass documentés` : "", docN ? `${docN} liens documentés` : "", selfN ? `${selfN} liens déclarés` : ""]
      : [n.bg_credit_count ? `${n.bg_credit_count} documented Breakglass credits` : "", docN ? `${docN} documented links` : "", selfN ? `${selfN} self-reported links` : ""];
    c.fillText(line.filter(Boolean).join(" · ") || (lang === "fr" ? "Sur la carte de Breakglass" : "On the Breakglass map"), 66, 1205);
    c.font = "800 30px Archivo"; c.fillStyle = "#eee2c8";
    c.fillText("breakglass.ca/cartography", 66, 1280);
    return await new Promise(r => cv.toBlob(r, "image/png"));
  }
};
