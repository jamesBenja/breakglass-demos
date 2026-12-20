// Community contributions: "Find your artist profile" and "Add yourself to the map".
// Submissions go to the private inbox (config.intakeUrl). Nothing is published from here: a person at Breakglass
// reviews every submission, and only approved, consented details reach the public map in a later release.
(function () {
  const RELS = ["recording", "mixing", "production", "engineering", "live_performance", "dj_set", "promotion", "event_organization", "workshop", "visual_art", "residency", "other"];
  const CONN = ["collaboration", "shared_event", "member", "community"];
  const PUB = ["relationships", "years", "place", "genres", "connections", "links", "memory"];
  const KINDS = ["artist", "project", "collective"];
  const EMAIL = /^[^@\s<>"',;]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
  const sheet = document.getElementById("sheet");
  const back = document.createElement("div");
  back.id = "sheetBack";
  back.style.cssText = "position:fixed;inset:0;z-index:11;background:rgba(15,15,12,.6);display:none";
  document.body.appendChild(back);
  back.onclick = () => close();

  const X = () => window.CARTO;
  const T = () => window.CARTO.T;
  const esc = s => window.CARTO.esc(s);
  let view = null, target = null, started = 0, opener = null, findQuery = "", chosen = null, values = null, lastErrors = null, doneRef = null, sending = false;

  const norm = s => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&|\+/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w && !["the", "le", "la", "les", "l", "and", "et", "band"].includes(w)).join(" ");
  function ratio(a, b) {
    if (!a || !b) return 0;
    const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]);
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return 1 - d[m][n] / Math.max(m, n);
  }
  function matches(name) {
    const k = norm(name); if (k.length < 2) return [];
    const out = [];
    for (const n of [...X().nodes, ...X().hubs]) {
      let best = 0;
      for (const a of [n.name, n.listed_as, ...(n.aliases || [])].filter(Boolean)) {
        const ka = norm(a);
        const s = ka === k ? 1 : ratio(ka, k) >= .84 ? ratio(ka, k) : (Math.min(ka.length, k.length) >= 5 && (` ${ka} `.includes(` ${k} `) || ` ${k} `.includes(` ${ka} `))) ? .7 : 0;
        best = Math.max(best, s);
      }
      if (best) out.push({ n, s: best });
    }
    return out.sort((a, b) => b.s - a.s).slice(0, 3).map(x => x.n);
  }

  // ---------------------------------------------------------------- open / close / focus
  function open(v, id, from) {
    // Safari does not focus a button on click, so callers pass the control that opened the sheet.
    if (!sheet.classList.contains("open")) opener = from || (document.activeElement !== document.body ? document.activeElement : null) || document.getElementById("ctaFind");
    if (v !== "find" && v !== "done") { if (view !== v || target !== (id || null)) { values = null; lastErrors = null; } started = started && view === v ? started : Date.now(); }
    view = v; target = id || null; doneRef = v === "done" ? doneRef : null;
    if (v === "update" && !X().byId[id]) { view = "find"; target = null; }
    draw();
    sheet.hidden = false; sheet.classList.add("open"); back.style.display = "block";
    const h = sheet.querySelector("h2"); h && h.focus();
  }
  function close() {
    sheet.classList.remove("open"); sheet.hidden = true; back.style.display = "none";
    view = null; values = null; lastErrors = null; started = 0; chosen = null;
    if (opener && document.contains(opener)) opener.focus();
  }
  sheet.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "Tab") return;
    const f = [...sheet.querySelectorAll("button, a[href], input:not([type=hidden]):not([tabindex='-1']), select, textarea")].filter(x => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  function relabel() { if (view) { if (view === "add" || view === "update") values = collect(); draw(); } }

  // ---------------------------------------------------------------- rendering
  const header = title => `<button class="x" type="button" aria-label="${esc(T().close)}" data-close>×</button>
    <button type="button" class="sbtn ghost" data-lang style="min-height:36px;padding:4px 10px;font-size:13px;float:right;margin:0 8px 0 0" lang="${X().lang === "en" ? "fr" : "en"}">${esc(T().sheetLang)}</button>
    <h2 id="sheetTitle" tabindex="-1">${esc(title)}</h2>`;
  function draw() {
    const t = T();
    if (view === "find") sheet.innerHTML = header(t.findTitle) + findView(t);
    else if (view === "done") sheet.innerHTML = header(t.doneTitle) + doneView(t);
    else sheet.innerHTML = header(view === "update" ? t.updateTitle(X().byId[target].name) : t.addTitle) + formView(t);
    sheet.querySelector("[data-close]").onclick = close;
    sheet.querySelector("[data-lang]").onclick = () => { const l = X().lang === "en" ? "fr" : "en"; document.getElementById("langBtn").click(); sheet.querySelector("h2").focus(); };
    wire();
  }
  function findView(t) {
    const q = norm(findQuery);
    const hits = q ? [...X().nodes, ...X().hubs].filter(n => norm([n.name, n.listed_as, ...(n.aliases || [])].join(" ")).includes(q)).slice(0, 10) : [];
    const c = chosen && X().byId[chosen];
    return `<p>${esc(t.findIntro)}</p>
      <label class="f" for="fq">${esc(t.findPlaceholder)}</label>
      <input id="fq" type="search" autocomplete="off" value="${esc(findQuery)}" aria-describedby="fqn">
      <p id="fqn" class="help" aria-live="polite">${q ? esc(t.searchResults(hits.length)) : ""}</p>
      <ul class="hits">${hits.map(n => `<li><button type="button" data-pick="${esc(n.id)}"><span>${esc(n.name)}</span><small>${esc(n.kind ? (n.kind === "label" ? t.recordLabel : t.person) : (t.types[n.type_label] || n.type_label))}</small></button></li>`).join("")}</ul>
      ${c ? `<div class="card" id="chosen"><b>${esc(c.name)}</b><div class="bar">
        <button type="button" class="sbtn" data-update="${esc(c.id)}">${esc(t.suggest)}</button>
        <button type="button" class="sbtn ghost" data-view="${esc(c.id)}">${esc(t.viewOnMap)}</button></div></div>` : ""}
      <p style="margin-top:18px"><b>${esc(t.noMatch)}</b></p>
      <button type="button" class="sbtn red" data-add>${esc(t.addInstead)}</button>`;
  }
  function doneView(t) {
    return `<div class="done" role="status"><p>${esc(t.doneBody)}</p>${doneRef ? `<p><b>${esc(t.doneRef(doneRef))}</b></p>` : ""}</div>
      <div class="bar"><button type="button" class="sbtn" data-close2>${esc(t.backToMap)}</button><button type="button" class="sbtn ghost" data-again>${esc(t.another)}</button></div>`;
  }
  const fe = (k) => lastErrors && lastErrors[k] ? `<p class="ferr" id="e-${k}">${esc(T().err[lastErrors[k]] || T().err.format)}</p>` : "";
  const inv = k => lastErrors && lastErrors[k] ? ` aria-invalid="true" aria-describedby="e-${k}"` : "";
  function formView(t) {
    const upd = view === "update", n = upd ? X().byId[target] : null;
    const v = values || { name: upd ? n.name : "", entity_kind: "", relationships: [], other_relationship: "", years: "", city: "", country: "", genres: "",
      connections: [{ name: "", type: "collaboration" }], links: ["", ""], memory: "", email: "", update_note: "", publish_fields: PUB.slice(), consent: false };
    const req = `<small>(${esc(t.required)})</small>`, opt = `<small>(${esc(t.optional)})</small>`;
    return `<p>${esc(upd ? t.updateIntro : t.addIntro)}</p>
    ${X().cfg.intakeUrl ? "" : `<p class="note-preview">${esc(t.previewNote)}</p>`}
    ${lastErrors ? `<div class="errsum" role="alert" tabindex="-1" id="errsum"><b>${esc(t.errSummary)}</b><ul>${Object.keys(lastErrors).filter(k => k !== "_net" && k !== "_rate").map(k => `<li><a href="#f-${esc(k)}">${esc(fieldName(t, k))}</a></li>`).join("")}</ul>${lastErrors._net ? `<p>${esc(t.errNetwork)}</p>` : ""}${lastErrors._rate ? `<p>${esc(t.errRate)}</p>` : ""}</div>` : ""}
    <form id="cform" novalidate>
    <fieldset><legend>${esc(t.publicLegend)}</legend><p class="help">${esc(t.publicHelp)}</p>
      <label class="f" for="f-name">${esc(t.fName)} ${req}</label>
      <input id="f-name" type="text" maxlength="120" autocomplete="organization" value="${esc(v.name)}"${inv("name")}>${fe("name")}
      <div id="dup" aria-live="polite"></div>
      ${upd ? "" : `<div role="radiogroup" aria-labelledby="k-l" id="f-entity_kind"><p class="f" id="k-l" style="font-weight:800;margin:12px 0 4px">${esc(t.fKind)} ${opt}</p>
        ${KINDS.map(k => `<label class="c"><input type="radio" name="entity_kind" value="${k}" ${v.entity_kind === k ? "checked" : ""}>${esc(t.kinds[k])}</label>`).join("")}</div>`}
      <div role="group" aria-labelledby="r-l" id="f-relationships"><p class="f" id="r-l" style="font-weight:800;margin:12px 0 4px">${esc(t.fRel)} ${upd ? opt : req}</p>
        <p class="help">${esc(t.fRelHelp)}</p>
        <div class="checks">${RELS.map(r => `<label><input type="checkbox" name="relationships" value="${r}" ${v.relationships.includes(r) ? "checked" : ""}${inv("relationships")}>${esc(t.rel[r])}</label>`).join("")}</div>${fe("relationships")}</div>
      <div id="otherWrap" ${v.relationships.includes("other") ? "" : "hidden"}><label class="f" for="f-other_relationship">${esc(t.fOther)}</label><input id="f-other_relationship" type="text" maxlength="80" value="${esc(v.other_relationship)}"></div>
      <label class="f" for="f-years">${esc(t.fYears)} ${opt}</label><p class="help" id="h-years">${esc(t.fYearsHelp)}</p>
      <input id="f-years" type="text" maxlength="80" inputmode="text" value="${esc(v.years)}" aria-describedby="h-years">
      <div class="row2"><div><label class="f" for="f-city">${esc(t.fCity)} ${opt}</label><input id="f-city" type="text" maxlength="80" autocomplete="address-level2" value="${esc(v.city)}"></div>
        <div><label class="f" for="f-country">${esc(t.fCountry)} ${opt}</label><input id="f-country" type="text" maxlength="80" autocomplete="country-name" value="${esc(v.country)}"></div></div>
      <label class="f" for="f-genres">${esc(t.fGenres)} ${opt}</label><p class="help" id="h-genres">${esc(t.fGenresHelp)}</p>
      <input id="f-genres" type="text" maxlength="400" value="${esc(v.genres)}" aria-describedby="h-genres">
      <div role="group" aria-labelledby="c-l" id="f-connections"><p class="f" id="c-l" style="font-weight:800;margin:12px 0 4px">${esc(t.fConn)} ${opt}</p><p class="help">${esc(t.fConnHelp)}</p>
        <datalist id="starNames">${X().nodes.map(n => `<option value="${esc(n.name)}">`).join("")}</datalist>
        <div id="conns">${v.connections.map((c, i) => connRow(t, c, i)).join("")}</div>${fe("connections")}
        <button type="button" class="sbtn ghost" data-addconn ${v.connections.length >= 12 ? "disabled" : ""}>${esc(t.addConn)}</button></div>
      <div role="group" aria-labelledby="l-l" id="f-links"><p class="f" id="l-l" style="font-weight:800;margin:12px 0 4px">${esc(t.fLinks)} ${opt}</p><p class="help">${esc(t.fLinksHelp)}</p>
        ${v.links.map((l, i) => `<label class="f" for="f-link-${i}" style="font-weight:400;margin:6px 0 2px">${esc(t.link(i + 1))}</label><input id="f-link-${i}" data-link type="url" inputmode="url" autocomplete="url" maxlength="300" value="${esc(l)}"${inv("links")}>`).join("")}${fe("links")}
        ${v.links.length < 5 ? `<button type="button" class="sbtn ghost" data-addlink style="margin-top:6px">${esc(t.addLink)}</button>` : ""}</div>
      <label class="f" for="f-memory">${esc(t.fMemory)} ${opt}</label><p class="help" id="h-memory">${esc(t.fMemoryHelp)}</p>
      <textarea id="f-memory" maxlength="1200" aria-describedby="h-memory m-count">${esc(v.memory)}</textarea><p class="help" id="m-count" aria-live="polite">${esc(t.charsLeft(1200 - v.memory.length))}</p>${fe("memory")}
    </fieldset>
    <fieldset class="private"><legend>${esc(t.privateLegend)}</legend><p class="help">${esc(t.privateHelp)}</p>
      <label class="f" for="f-email">${esc(t.fEmail)} ${req}</label><p class="help" id="h-email">${esc(t.fEmailHelp)}</p>
      <input id="f-email" type="email" inputmode="email" autocomplete="email" maxlength="254" value="${esc(v.email)}" aria-describedby="h-email${lastErrors && lastErrors.email ? " e-email" : ""}"${lastErrors && lastErrors.email ? ' aria-invalid="true"' : ""}>${fe("email")}
      ${upd ? `<label class="f" for="f-update_note">${esc(t.fNote)} ${opt}</label><p class="help" id="h-note">${esc(t.fNoteHelp)}</p><textarea id="f-update_note" maxlength="2000" aria-describedby="h-note">${esc(v.update_note)}</textarea>${fe("update_note")}` : ""}
    </fieldset>
    <fieldset><legend>${esc(t.consentLegend)}</legend>
      <p>${esc(t.publishChoose)}</p>
      <div class="checks">${PUB.map(f => `<label><input type="checkbox" name="publish" value="${f}" ${v.publish_fields.includes(f) ? "checked" : ""}>${esc(t.pub[f])}</label>`).join("")}</div>
      <label class="c" style="margin-top:10px"><input id="f-consent_publish" type="checkbox" ${v.consent ? "checked" : ""}${inv("consent_publish")}><span>${esc(t.consent)} <small>(${esc(t.required)})</small></span></label>${fe("consent_publish")}
    </fieldset>
    <div class="hp" aria-hidden="true"><label for="f-website">Website</label><input id="f-website" name="website" type="text" tabindex="-1" autocomplete="off"></div>
    <div class="bar"><button type="submit" class="sbtn red" ${sending ? "disabled" : ""}>${esc(sending ? t.sending : t.submit)}</button><button type="button" class="sbtn ghost" data-close2>${esc(t.cancel)}</button>${upd ? "" : `<button type="button" class="sbtn ghost" data-tofind>${esc(t.back)}</button>`}</div>
    </form>`;
  }
  function connRow(t, c, i) {
    return `<div class="conn" data-conn><div><label class="f" for="f-cn-${i}" style="font-weight:400;margin:4px 0 2px">${esc(t.fConnName)}</label><input id="f-cn-${i}" type="text" list="starNames" maxlength="120" value="${esc(c.name)}"></div>
      <div><label class="f" for="f-ct-${i}" style="font-weight:400;margin:4px 0 2px">${esc(t.fConnType)}</label><select id="f-ct-${i}">${CONN.map(k => `<option value="${k}" ${c.type === k ? "selected" : ""}>${esc(t.connType[k])}</option>`).join("")}</select></div>
      <button type="button" class="sbtn ghost" data-rmconn="${i}" aria-label="${esc(t.removeConn)} ${i + 1}">${esc(t.removeConn)}</button></div>`;
  }
  function fieldName(t, k) {
    return { name: t.fName, relationships: t.fRel, email: t.fEmail, consent_publish: t.consentLegend, links: t.fLinks, connections: t.fConn,
             update_note: t.fNote, memory: t.fMemory, target_id: t.fName, entity_kind: t.fKind, kind: t.fName, _: t.errSummary }[k] || k;
  }

  // ---------------------------------------------------------------- behaviour
  function collect() {
    const f = sheet.querySelector("#cform"); if (!f) return values;
    const val = id => (f.querySelector("#" + id) || {}).value || "";
    return {
      name: val("f-name"), entity_kind: (f.querySelector("input[name=entity_kind]:checked") || {}).value || "",
      relationships: [...f.querySelectorAll("input[name=relationships]:checked")].map(x => x.value),
      other_relationship: val("f-other_relationship"), years: val("f-years"), city: val("f-city"), country: val("f-country"), genres: val("f-genres"),
      connections: [...f.querySelectorAll("[data-conn]")].map((r, i) => ({ name: r.querySelector("input").value, type: r.querySelector("select").value })),
      links: [...f.querySelectorAll("[data-link]")].map(x => x.value), memory: val("f-memory"), email: val("f-email"), update_note: val("f-update_note"),
      publish_fields: [...f.querySelectorAll("input[name=publish]:checked")].map(x => x.value), consent: f.querySelector("#f-consent_publish").checked,
      website: val("f-website")
    };
  }
  function redraw(focusSel) { values = collect(); draw(); const el = focusSel && sheet.querySelector(focusSel); el && el.focus(); }
  function wire() {
    sheet.querySelectorAll("[data-close2]").forEach(b => b.onclick = close);
    const again = sheet.querySelector("[data-again]"); if (again) again.onclick = () => { values = null; lastErrors = null; started = 0; open("add"); };
    const add = sheet.querySelector("[data-add]"); if (add) add.onclick = () => { const nm = findQuery; open("add"); if (nm) { sheet.querySelector("#f-name").value = nm; dupCheck(); } };
    const tofind = sheet.querySelector("[data-tofind]"); if (tofind) tofind.onclick = () => { values = collect(); open("find"); };
    const fq = sheet.querySelector("#fq");
    if (fq) {
      fq.oninput = () => { findQuery = fq.value; chosen = null; const pos = fq.selectionStart; draw(); const n = sheet.querySelector("#fq"); n.focus(); n.setSelectionRange(pos, pos); };
      sheet.querySelectorAll("[data-pick]").forEach(b => b.onclick = () => { chosen = b.dataset.pick; draw(); sheet.querySelector("#chosen button").focus(); });
      sheet.querySelectorAll("[data-update]").forEach(b => b.onclick = () => open("update", b.dataset.update));
      sheet.querySelectorAll("[data-view]").forEach(b => b.onclick = () => { const id = b.dataset.view; close(); X().flyTo(id); });
    }
    const form = sheet.querySelector("#cform");
    if (!form) return;
    form.onsubmit = e => { e.preventDefault(); submit(); };
    form.querySelectorAll("input[name=relationships]").forEach(c => c.onchange = () => { sheet.querySelector("#otherWrap").hidden = !form.querySelector("input[value=other]").checked; });
    const mem = form.querySelector("#f-memory"); mem.oninput = () => sheet.querySelector("#m-count").textContent = T().charsLeft(1200 - mem.value.length);
    const ac = form.querySelector("[data-addconn]"); if (ac) ac.onclick = () => { values = collect(); values.connections.push({ name: "", type: "collaboration" }); draw(); sheet.querySelector(`#f-cn-${values.connections.length - 1}`).focus(); };
    form.querySelectorAll("[data-rmconn]").forEach(b => b.onclick = () => { values = collect(); values.connections.splice(+b.dataset.rmconn, 1); if (!values.connections.length) values.connections.push({ name: "", type: "collaboration" }); draw(); sheet.querySelector("[data-addconn]").focus(); });
    const al = form.querySelector("[data-addlink]"); if (al) al.onclick = () => { values = collect(); values.links.push(""); draw(); sheet.querySelector(`#f-link-${values.links.length - 1}`).focus(); };
    if (view === "add") { form.querySelector("#f-name").addEventListener("input", dupCheck); dupCheck(); }
    const es = sheet.querySelector("#errsum"); if (es) setTimeout(() => es.focus(), 0);
  }
  function dupCheck() {
    const box = sheet.querySelector("#dup"), name = sheet.querySelector("#f-name").value;
    const m = matches(name);
    box.innerHTML = m.map(n => `<div class="dup"><p style="margin:0 0 6px">${esc(T().dupHint(n.name))}</p><button type="button" class="sbtn ghost" data-dupupd="${esc(n.id)}">${esc(T().dupUpdate)}</button></div>`).join("");
    box.querySelectorAll("[data-dupupd]").forEach(b => b.onclick = () => {
      const carry = collect(); open("update", b.dataset.dupupd);
      values = Object.assign(collect(), { relationships: carry.relationships, years: carry.years, city: carry.city, country: carry.country, genres: carry.genres,
        connections: carry.connections, links: carry.links, memory: carry.memory, email: carry.email, publish_fields: carry.publish_fields });
      draw(); sheet.querySelector("h2").focus();
    });
  }
  function payload(v) {
    return {
      kind: view === "update" ? "update" : "new", target_id: view === "update" ? target : undefined,
      name: v.name.trim(), entity_kind: view === "update" ? undefined : (v.entity_kind || "artist"), relationships: v.relationships,
      other_relationship: v.relationships.includes("other") ? v.other_relationship.trim() : "", years: v.years.trim(), city: v.city.trim(), country: v.country.trim(),
      genres: v.genres.split(",").map(s => s.trim()).filter(Boolean),
      connections: v.connections.filter(c => c.name.trim()).map(c => ({ name: c.name.trim(), type: c.type })),
      links: v.links.map(s => s.trim()).filter(Boolean).map(s => /^https?:\/\//i.test(s) ? s : "https://" + s),
      memory: v.memory.trim(), email: v.email.trim(), update_note: view === "update" ? v.update_note.trim() : "",
      consent_publish: v.consent === true, publish_fields: v.publish_fields, lang: X().lang, started_ms: started, website: v.website || ""
    };
  }
  function localCheck(p) {
    const e = {};
    if (!p.name) e.name = "required";
    if (view === "add" && !p.relationships.length) e.relationships = "required";
    if (!EMAIL.test(p.email)) e.email = p.email ? "email" : "required";
    if (!p.consent_publish) e.consent_publish = "required";
    if (p.links.some(l => { try { const u = new URL(l); return !/\./.test(u.hostname); } catch (_) { return true; } })) e.links = "url";
    if (view === "update" && !(p.update_note || p.relationships.length || p.years || p.city || p.genres.length || p.connections.length || p.links.length || p.memory)) e.update_note = "required";
    return e;
  }
  async function submit() {
    if (sending) return;
    values = collect();
    const p = payload(values);
    const errs = localCheck(p);
    if (Object.keys(errs).length) { lastErrors = errs; draw(); return; }
    lastErrors = null;
    const url = X().cfg.intakeUrl;
    if (!url) { doneRef = "PREVIEW"; values = null; open("done"); return; }
    sending = true; draw();
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(p), credentials: "omit", redirect: "follow" });
      const j = await r.json().catch(() => ({}));
      sending = false;
      if (j.ok) { doneRef = j.ref || ""; values = null; open("done"); return; }
      lastErrors = j.errors ? j.errors : j.error === "rate" ? { _rate: 1 } : { _net: 1 };
    } catch (e) { sending = false; lastErrors = { _net: 1 }; }
    draw();
  }

  window.CartoContribute = { open, close, relabel };
})();
