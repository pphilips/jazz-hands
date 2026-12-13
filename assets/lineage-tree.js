/* Who begat whom, as a tree (lineage-tree.html).
 * Data: data/lineage/lin/ shards (see assets/lineage.js) + tree/<root>.json
 * from scraper/build_lineage_trees.py: [pid, name, debut, fame, parent, rid, title, year, master].
 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } },
  };
  const DATA = "data/lineage/lin/";
  const getJSON = (p) => fetch(DATA + p).then((r) => { if (!r.ok) throw new Error(p); return r.json(); });
  let meta = null;
  const shardP = new Map();
  const shard = (pid) => {
    const k = pid % meta.shards;
    if (!shardP.has(k)) shardP.set(k, getJSON(`${k}.json`).catch(() => ({ players: {}, alias: {} })));
    return shardP.get(k);
  };
  async function player(pid) {
    let sh = await shard(pid);
    if (!sh.players[pid] && sh.alias[pid]) { pid = sh.alias[pid]; sh = await shard(pid); }
    const e = sh.players[pid];
    return e ? { id: pid, ...e } : null;
  }

  // --- Covers (same lookups as the Records page, shared browser cache) --------
  const fold = (s) => (s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const covers = new Map();
  for (const [k, v] of Object.entries(store.get("jh:covers2") || {})) covers.set(+k, v);
  const recs = new Map();   // rid -> {id, title, year, master, artist}
  let saveT = 0;
  const saveCovers = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const old = store.get("jh:covers2") || {};
      for (const [k, v] of covers) old[k] = v;
      store.set("jh:covers2", Object.fromEntries(Object.entries(old).slice(-6000)));
    }, 500);
  };
  function setCover(rid, url) {
    covers.set(rid, url);
    saveCovers();
    if (url) document.querySelectorAll(`.art[data-rid="${rid}"]`).forEach((el) => {
      if (!el.querySelector("img")) el.insertAdjacentHTML("beforeend", `<img src="${esc(url)}" alt="" data-err="rm">`);
    });
    if (url) document.querySelectorAll(`image[data-rid="${rid}"]`).forEach((el) => el.setAttribute("href", url));
  }
  const probe = (url) => new Promise((res) => { const im = new Image(); im.onload = () => res(im.naturalWidth > 1); im.onerror = () => res(false); im.src = url; });
  function sameTitle(a, b) {
    a = fold(a); b = fold(b);
    if (!a || !b) return false;
    if (a === b || a.includes(b) || b.includes(a)) return true;
    const x = new Set(a.split(" ")), y = new Set(b.split(" "));
    return [...x].filter((w) => y.has(w)).length / new Set([...x, ...y]).size >= 0.6;
  }
  const sameArtist = (n, other) => { const o = new Set(fold(other).split(" ")); return fold(n).split(" ").some((w) => w.length > 2 && o.has(w)); };
  const pending = new Set(), mbQ = [], dzQ = [];
  let mbT = 0, mbBusy = false, mbLast = 0, dzBusy = false;
  function wantCover(rid) {
    if (covers.has(rid) || pending.has(rid)) return;
    pending.add(rid);
    mbQ.push(rid);
    clearTimeout(mbT);
    mbT = setTimeout(pumpMB, 150);
  }
  async function pumpMB() {
    if (mbBusy) return;
    mbBusy = true;
    while (mbQ.length) {
      const batch = mbQ.splice(0, 45);
      const wait = mbLast + 1100 - Date.now();
      if (wait > 0) await sleep(wait);
      mbLast = Date.now();
      const res = batch.flatMap((rid) => { const m = recs.get(rid).master; return [`https://www.discogs.com/release/${rid}`].concat(m ? [`https://www.discogs.com/master/${m}`] : []); });
      const url = "https://musicbrainz.org/ws/2/url?" + res.map((r) => "resource=" + encodeURIComponent(r)).join("&") + "&inc=release-rels+release-group-rels&fmt=json";
      const found = new Map();
      for (let tries = 0; tries < 3; tries++) {
        try {
          const r = await fetch(url);
          if (r.status === 503 || r.status === 429) { await sleep(2000 * (tries + 1)); continue; }
          if (r.ok) {
            const data = await r.json();
            for (const u of data.urls || (data.resource ? [data] : [])) {
              const rel = (u.relations || []).find((x) => x["release_group"] || x["release-group"] || x.release);
              if (!rel) continue;
              const g = rel["release_group"] || rel["release-group"];
              found.set(u.resource, g ? `https://coverartarchive.org/release-group/${g.id}/front-250` : `https://coverartarchive.org/release/${rel.release.id}/front-250`);
            }
          }
          break;
        } catch { await sleep(2000); }
      }
      for (const rid of batch) {
        const r = recs.get(rid);
        tryArt(rid, [found.get(`https://www.discogs.com/master/${r.master}`), found.get(`https://www.discogs.com/release/${rid}`)].filter(Boolean));
      }
    }
    mbBusy = false;
  }
  async function tryArt(rid, urls) {
    for (const u of urls) if (await probe(u)) { pending.delete(rid); return setCover(rid, u); }
    dzQ.push(rid);
    pumpDZ();
  }
  let jsonpN = 0;
  const jsonp = (url) => new Promise((res) => {
    const cb = `__jhlz${++jsonpN}`, el = document.createElement("script");
    const done = (v) => { delete window[cb]; el.remove(); clearTimeout(t); res(v); };
    const t = setTimeout(() => done(null), 8000);
    window[cb] = done;
    el.onerror = () => done(null);
    el.src = `${url}&output=jsonp&callback=${cb}`;
    document.head.appendChild(el);
  });
  async function pumpDZ() {
    if (dzBusy) return;
    dzBusy = true;
    while (dzQ.length) {
      const rid = dzQ.shift(), r = recs.get(rid);
      const q = `${r.artist} ${r.title.replace(/\([^)]*\)|\[[^\]]*\]/g, "")}`.trim();
      const res = await jsonp(`https://api.deezer.com/search/album?limit=8&q=${encodeURIComponent(q)}`);
      const hit = ((res && res.data) || []).find((h) => sameTitle(h.title, r.title) && sameArtist(r.artist, h.artist && h.artist.name));
      pending.delete(rid);
      if (hit && hit.cover_medium) setCover(rid, hit.cover_medium);
      else if (res) setCover(rid, "");
      await sleep(150);
    }
    dzBusy = false;
  }
  const hue = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
  // rec: [rid, title, year, master], artist = the leader
  function record(rec, artist) {
    const [id, title, year, master] = rec;
    if (!recs.has(id)) recs.set(id, { id, title, year, master, artist });
    return recs.get(id);
  }
  function sleeve(r, title = r.title, artist = r.artist) {
    const url = covers.get(r.id);
    if (url === undefined) wantCover(r.id);
    return `<span class="art" data-rid="${r.id}"><span class="ph" style="--c:hsl(${hue(r.title)} 38% 42%)"><span class="ph-t">${esc(title)}</span><span class="ph-a">${esc(artist)}</span></span>${url ? `<img src="${esc(url)}" alt="" loading="lazy" data-err="rm">` : ""}</span>`;
  }

  // --- Listening -----------------------------------------------------------------
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const listenQ = (r) => `${r.artist.split(/,|&| and /)[0]} ${r.title.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")}`.replace(/\s+/g, " ").trim();
  const spotifyWeb = (r) => `https://open.spotify.com/search/${encodeURIComponent(listenQ(r))}`;
  const spotifyUrl = (r) => (touch ? `spotify:search:${encodeURIComponent(listenQ(r))}` : spotifyWeb(r));
  const SPOTIFY_ICON = `<svg class="sp" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1ed760" d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.980-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>`;
  const spTarget = touch ? "" : 'target="_blank" rel="noopener"';
  const slug = (n) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");


  // --- The tree ------------------------------------------------------------------------
  // The family tree under the last well-known name on a player's line: trunk at
  // the bottom, height = the year each player started recording. A walk starts
  // at the player's twig and follows the branch down, revealing each fork
  // (who they apprenticed with), then pulls back to show the whole tree.
  const RIDERS = [253392, 3865, 55729, 44565, 20185, 414901, 95092, 10616, 27803, 10620, 340568, 785722, 325243, 96435, 252331, 223099];
  const svg = d3.select("#tree-svg"), gWorld = svg.append("g");
  const gBranches = gWorld.append("g"), gNodes = gWorld.append("g"), gLabels = gWorld.append("g");
  const zoom = d3.zoom().scaleExtent([0.05, 6]).on("zoom", (e) => { gWorld.attr("transform", e.transform); labels(e.transform.k); });
  svg.call(zoom).on("dblclick.zoom", null);
  let T = null;   // { nodes: Map id -> node, root, line, step, revealed:Set }

  async function rideLine(pid) {
    const me = await player(pid);
    if (!me) return null;
    const line = [me], seen = new Set([me.id]);
    while (line[line.length - 1].m.length && line.length < 30) {
      const up = await player(line[line.length - 1].m[0][0]);
      if (!up || seen.has(up.id)) break;
      seen.add(up.id); line.push(up);
    }
    const cut = line.findIndex((p, i) => i > 0 && (p.f || 0) < 600 && (p.d || 9999) < 1940);
    if (cut > 0) line.length = cut;
    while (line.length > 2 && (line[line.length - 1].f || 0) < 700) line.pop();
    return line;
  }

  async function show(pid, push) {
    $("card").innerHTML = `<p class="muted">Finding the tree…</p>`;
    const line = await rideLine(pid);
    if (!line) return;
    const root = line[line.length - 1];
    let data = await getJSON(`tree/${root.id}.json`).catch(() => null);
    if (!data) data = { root: root.id, riders: 0, nodes: [[root.id, root.n, root.d, root.f || 0, 0]] };
    const nodes = new Map();
    for (const [id, n, d, f, parent, rid, title, year, master] of data.nodes) nodes.set(id, { id, n, d, f, parent, rec: rid ? [rid, title, year, master] : null, kids: [] });
    // Make sure the rider's own branch is in the tree, pruned or not.
    for (let i = line.length - 2; i >= 0; i--) {
      const p = line[i];
      const m = p.m[0];
      if (!nodes.has(p.id)) nodes.set(p.id, { id: p.id, n: p.n, d: p.d, f: p.f || 0, parent: line[i + 1].id, rec: m ? m.slice(2) : null, kids: [] });
      else nodes.get(p.id).parent = line[i + 1].id;
    }
    for (const nd of nodes.values()) if (nd.parent && nodes.has(nd.parent)) nodes.get(nd.parent).kids.push(nd);
    if (!nodes.get(root.id).rec && root.r && root.r[0]) nodes.get(root.id).own = root.r[0];
    T = { nodes, root: nodes.get(root.id), line, step: 0, revealed: new Set([line[0].id]), data, sel: 0, near: new Set() };
    try { push ? history.pushState({ p: pid }, "", `?p=${pid}`) : history.replaceState({ p: pid }, "", `?p=${pid}`); } catch { /* file:// */ }
    document.title = `${line[0].n}'s branch · Jazz Hands`;
    prune();
    layout();
    draw();
    stepTo(0, false);
  }

  // A crown: the trunk's player at the base, each generation further out on a
  // fan that opens upward. Distance from the trunk mixes generation and the
  // year a player started, so eras ring the crown without being strict.
  // Deep cuts ↔ Ken Burns: how far down the fame list the tree reaches. Ken
  // Burns keeps the ~25 best-known players (and whoever links them); deep cuts
  // shows the whole pruned tree. The walked branch always stays.
  const store2 = { get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } } };
  let depthV = store2.get("jh:depth"); if (typeof depthV !== "number") depthV = 0.5;
  function prune() {
    const all = [...T.nodes.values()];
    const fs = all.map((n) => n.f).sort((a, b) => b - a);
    const n = Math.round(Math.exp(Math.log(25) + (1 - depthV) * (Math.log(Math.max(26, all.length)) - Math.log(25))));
    const bar = fs[Math.min(fs.length, n) - 1];
    const vis = new Set([T.root.id]);
    const add = (nd) => { while (nd && !vis.has(nd.id)) { vis.add(nd.id); nd = T.nodes.get(nd.parent); } };
    for (const nd of all) if (nd.f >= bar) add(nd);
    for (const p of T.line) add(T.nodes.get(p.id));
    T.vis = vis;
  }
  function onDepth() {
    depthV = $("depth").value / 100; store2.set("jh:depth", depthV);
    if (!T) return;
    prune(); layout(); draw();
    stepTo(T.step, false);
  }
  function layout() {
    const h = d3.hierarchy(T.root, (d) => d.kids.filter((c) => T.vis.has(c.id)).sort((a, b) => a.d - b.d));
    h.sum(() => 1);
    const leaves = h.leaves().length, depth = h.height || 1;
    const SPAN = Math.PI * 0.86;   // how wide the crown opens
    const R = Math.max(520, (leaves * 34) / SPAN);   // outer radius: room for each leaf
    d3.cluster().size([SPAN, 1]).separation((a, b) => (a.parent === b.parent ? 1 : 1.5))(h);
    const y0 = T.root.d || 1920, y1 = Math.max(...h.descendants().map((d) => d.data.d || y0)), ys = Math.max(1, y1 - y0);
    h.each((d) => {
      const nd = d.data;
      const t = d.depth === 0 ? 0 : 0.55 * (d.depth / depth) + 0.45 * (((nd.d || y0) - y0) / ys);
      const r = d.depth === 0 ? 0 : 150 + t * (R - 150);
      const a = d.x - SPAN / 2;
      nd.x = r * Math.sin(a); nd.y = -r * Math.cos(a) - 40; nd.a = a; nd.r = r; nd.depth = d.depth;
    });
    T.h = h; T.R = R;
  }

  let fameSorted = null;
  const onPath = (id) => T.line.some((p) => p.id === id);
  // A branch leaves its fork heading outward along the parent's direction, then bends to the child.
  function branchPath(a, b) {
    const k = 0.45, ax = a.x + Math.sin(b.a) * (b.r - a.r) * k * (a.depth ? 1 : 0.2), ay = a.y - Math.cos(b.a) * (b.r - a.r) * k * (a.depth ? 1 : 0.6);
    return `M${a.x},${a.y} Q${ax},${ay} ${b.x},${b.y}`;
  }
  function draw() {
    fameSorted = null;
    const links = T.h.links();
    const pathIds = new Set(T.line.map((p) => p.id));
    const r = T.root;
    gBranches.selectAll("*").remove();
    gBranches.append("ellipse").attr("class", "ground").attr("cx", r.x).attr("cy", r.y + 330).attr("rx", T.R * 1.1).attr("ry", 60);
    const tw = Math.min(70, 16 + Math.sqrt(T.h.value) * 2.6);
    gBranches.append("path").attr("class", "trunk")
      .attr("d", `M${r.x - tw * 1.5},${r.y + 330} C${r.x - tw * 0.6},${r.y + 290} ${r.x - tw * 0.5},${r.y + 160} ${r.x - tw * 0.35},${r.y}
                  L${r.x + tw * 0.35},${r.y} C${r.x + tw * 0.5},${r.y + 160} ${r.x + tw * 0.6},${r.y + 290} ${r.x + tw * 1.5},${r.y + 330} Z`);
    gBranches.selectAll("path.br").data(links).join("path")
      .attr("class", (l) => "br" + (pathIds.has(l.target.data.id) && pathIds.has(l.source.data.id) ? " lit" : ""))
      .attr("d", (l) => branchPath(l.source.data, l.target.data))
      .attr("stroke-width", (l) => Math.max(1.6, Math.sqrt(l.target.value) * 2.6));
    // Twigs get a couple of leaves, angled along the branch.
    const twigs = T.h.leaves();
    gBranches.selectAll("g.lv").data(twigs).join("g").attr("class", "lv")
      .attr("transform", (d) => `translate(${d.data.x},${d.data.y}) rotate(${(d.data.a * 180) / Math.PI})`)
      .html((d) => { const s = 7 + (d.data.id % 4); return `<ellipse cx="${-s * 0.7}" cy="${-s}" rx="${s * 0.45}" ry="${s}" transform="rotate(-35)"/><ellipse cx="${s * 0.7}" cy="${-s}" rx="${s * 0.45}" ry="${s}" transform="rotate(35)"/>`; });
    const ns = T.h.descendants();
    gNodes.selectAll("g.nd").data(ns, (d) => d.data.id).join((en) => {
      const g = en.append("g").attr("class", "nd").on("click", (e, d) => select(d.data.id));
      g.append("circle").attr("class", "hit").attr("r", 16);
      g.append("circle").attr("class", "knot").attr("r", (d) => 3.2 + Math.min(5, Math.sqrt(d.data.f) / 16));
      return g;
    }).attr("transform", (d) => `translate(${d.data.x},${d.data.y})`)
      .classed("path", (d) => pathIds.has(d.data.id));
    gLabels.selectAll("text").data(ns, (d) => d.data.id).join("text")
      .attr("x", (d) => d.data.x + (d.data.a >= 0 ? 9 : -9))
      .attr("y", (d) => d.data.y + 4)
      .attr("text-anchor", (d) => (d.data.a >= 0 ? "start" : "end"))
      .classed("path", (d) => pathIds.has(d.data.id));
    relabel();
    mark();
  }
  // Names: the hidden mentors stay "?" until revealed; elsewhere, more names as you zoom in.
  function relabel() {
    gLabels.selectAll("text").text((d) => (onPath(d.data.id) && !T.revealed.has(d.data.id) ? "?" : d.data.n));
    labels(d3.zoomTransform(svg.node()).k);
  }
  function labels(k) {
    if (!T || !T.h) return;
    if (!fameSorted) fameSorted = T.h.descendants().map((d) => d.data.f).sort((a, b) => b - a);
    const n = Math.round(Math.min(fameSorted.length, 10 + 40 * k * k));
    const bar = fameSorted[Math.max(0, n - 1)];
    const kk = Math.max(k, 0.25);
    gLabels.selectAll("text")
      .style("font-size", `${12 / kk}px`).style("stroke-width", `${3.5 / kk}px`)
      .attr("display", (d) => (onPath(d.data.id) || T.near.has(d.data.id) || d.data.f >= bar ? null : "none"));
  }
  // The selected player, the one above and the ones below are marked.
  function mark() {
    gNodes.selectAll("g.nd").classed("sel", (d) => d.data.id === T.sel).classed("near", (d) => T.near.has(d.data.id) && d.data.id !== T.sel);
    gLabels.selectAll("text").classed("sel", (d) => d.data.id === T.sel).classed("near", (d) => T.near.has(d.data.id) && d.data.id !== T.sel);
    gLabels.selectAll("text.sel").raise();
    labels(d3.zoomTransform(svg.node()).k);
  }

  const W = () => $("stage").clientWidth, H = () => $("stage").clientHeight;
  const wide = () => innerWidth > 820;
  // Center a node in the space the panel leaves free.
  function focus(nd, k, ms = 1100) {
    const cx = wide() ? (W() - 380) / 2 : W() / 2, cy = wide() ? H() * 0.5 : H() * 0.3;
    const t = d3.zoomIdentity.translate(cx - nd.x * k, cy - nd.y * k).scale(k);
    svg.transition().duration(ms).ease(d3.easeCubicInOut).call(zoom.transform, t);
  }
  function fitAll(ms = 1600) {
    const ns = T.h.descendants().map((d) => d.data);
    const x0 = Math.min(...ns.map((d) => d.x)) - 90, x1 = Math.max(...ns.map((d) => d.x)) + 90;
    const y0 = Math.min(...ns.map((d) => d.y)) - 40, y1 = T.root.y + 380;
    const w = wide() ? W() - 380 : W(), top = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hdr")) || 100) + 50;
    const avail = wide() ? H() - top - 20 : H() * 0.56 - top;
    const k = Math.min(w / (x1 - x0), avail / (y1 - y0));
    const t = d3.zoomIdentity.translate(w / 2 - ((x0 + x1) / 2) * k, top - y0 * k).scale(k);
    svg.transition().duration(ms).ease(d3.easeCubicInOut).call(zoom.transform, t);
  }

  // --- The panel: one player, a level up and a level down, with records -------------
  function recRow(rec, artist, label, go, name) {
    if (!rec) return "";
    const r = record(rec, artist);
    return `<div class="pr">
      <a class="pr-sl" href="${esc(spotifyUrl(r))}" ${spTarget} data-sp="${r.id}" data-sp-m="${r.master || ""}" title="Play on Spotify">${sleeve(r)}<span class="pr-play">${SPOTIFY_ICON}</span></a>
      <div class="pr-t">${label ? `<small>${label}</small>` : ""}${go ? `<button type="button" class="pr-who" data-sel="${go}">${esc(name)}</button>` : ""}<i>${esc(r.title)}</i>${r.year ? ` <span>${r.year}</span>` : ""}</div>
    </div>`;
  }
  function panel(nd, head = "") {
    const par = T.nodes.get(nd.parent);
    const kids = nd.kids.filter((c) => T.vis.has(c.id)).sort((a, b) => b.f - a.f);
    const hidden = nd.kids.length - kids.length;
    const up = par && nd.rec ? `<p class="ph-h">Came up under</p>${recRow(nd.rec, par.n, "", par.id, par.n)}` : nd.own ? `<p class="ph-h">The trunk of this tree</p>${recRow(nd.own, nd.n, "Their best-known record", 0, "")}` : "";
    const down = kids.length ? `<p class="ph-h">Brought up ${kids.length}${hidden ? ` <span>(+${hidden} deeper cuts)</span>` : ""}</p>${kids.slice(0, 12).map((c) => recRow(c.rec, nd.n, "", c.id, c.n)).join("")}${kids.length > 12 ? `<p class="ph-more">and ${kids.length - 12} more on the tree</p>` : ""}` : `<p class="ph-h">A twig</p><p class="ph-more">Nobody on this tree came up under ${esc(nd.n)}.</p>`;
    return `${head}<h2>${esc(nd.n)}</h2><p class="ph-sub">${nd.d ? `On record from ${nd.d}` : ""}</p>${up}${down}`;
  }
  function select(id, opts = {}) {
    if (T.step < T.line.length && onPath(id) && !T.revealed.has(id)) return;   // no peeking down the walk
    const nd = T.nodes.get(id);
    T.sel = id;
    T.near = new Set([id, nd.parent, ...nd.kids.map((c) => c.id)]);
    mark();
    if (!opts.keepCard) {
      T.mode = "free";
      $("card").innerHTML = panel(nd) + `<div class="tc-act"><button type="button" class="pill ghost small" id="whole">Whole tree</button><a class="pill small" href="lineage.html?p=${nd.id}">Ride the lift</a></div>`;
      $("whole").onclick = () => stepTo(T.line.length);
      $("card").scrollTop = 0;
      if (!opts.stay) focus(nd, Math.max(0.9, d3.zoomTransform(svg.node()).k), 700);
    }
  }

  // Walk: step 0 = the rider's twig, step i = their i-th mentor down the branch, last = whole tree.
  function stepTo(i, animate = true) {
    const L = T.line, last = L.length;
    T.step = i;
    if (i < last) {
      const p = L[i], nd = T.nodes.get(p.id);
      if (i > 0) T.revealed.add(p.id);
      relabel();
      T.sel = p.id; T.near = new Set([p.id]); mark();
      focus(nd, i === 0 ? 1.3 : 1.05, animate ? 1300 : 0);
      let html;
      if (i === 0) {
        html = `<p class="tc-k">You're on ${esc(p.n)}'s twig</p><h2>Who did ${esc(p.n)} apprentice with?</h2><p class="ph-sub">Follow the branch down to the fork it grew from.</p>`;
      } else {
        const below = L[i - 1], m = below.m[0];
        const others = nd.kids.filter((c) => c.id !== below.id && T.vis.has(c.id)).sort((a, b) => b.f - a.f);
        html = `<p class="tc-k">${i === last - 1 ? "The trunk" : `Fork ${i}`}</p><h2>${esc(p.n)}</h2>
          <p class="ph-h">${esc(below.n)} apprenticed with them on</p>${recRow(m && m.slice(2), p.n, "", 0, "")}
          ${others.length ? `<p class="ph-h">Also branching off here</p>${others.slice(0, 4).map((c) => recRow(c.rec, p.n, "", c.id, c.n)).join("")}${others.length > 4 ? `<p class="ph-more">and ${others.length - 4} more on the tree</p>` : ""}` : ""}`;
      }
      const nextLbl = i + 1 < last ? (i === 0 ? "Down the branch ↓" : "Keep going down ↓") : "Zoom out to the whole tree";
      $("card").innerHTML = `${html}<div class="tc-act">${i > 0 ? `<button type="button" class="pill ghost small" id="back">↑ Back</button>` : ""}<button type="button" class="pill" id="next">${nextLbl}</button></div>`;
      $("next").onclick = () => stepTo(i + 1);
      if ($("back")) $("back").onclick = () => stepTo(i - 1);
    } else {
      L.forEach((p) => T.revealed.add(p.id));
      relabel();
      T.sel = 0; T.near = new Set(); mark();
      fitAll(animate ? 1800 : 0);
      const count = T.h.descendants().length;
      $("card").innerHTML = `<p class="tc-k">The whole tree</p><h2>The ${esc(T.root.n)} tree</h2>
        <p class="ph-sub">${T.data.riders ? `${T.data.riders.toLocaleString()} players' lines end at ${esc(T.root.n)}. ` : ""}Showing ${count}. ${esc(L[0].n)}'s branch is lit. Tap anyone to see who they came up under and who they brought up, with the records.</p>
        <div class="tc-act"><button type="button" class="pill ghost small" id="back">↑ Back</button><button type="button" class="pill" id="again">Another tree</button></div>`;
      $("back").onclick = () => stepTo(L.length - 1);
      $("again").onclick = () => surprise();
    }
    $("card").scrollTop = 0;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sel]");
    if (!b || !T) return;
    e.preventDefault();
    if (T.nodes.has(+b.dataset.sel)) select(+b.dataset.sel);
  });

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    e.preventDefault();
    show(+b.dataset.go, true);
  });
  window.addEventListener("popstate", () => route());
  function surprise(push = true) {
    const cur = T && T.line[0].id;
    const pool = RIDERS.filter((p) => p !== cur);
    show(pool[Math.floor(Math.random() * pool.length)], push);
  }
  function route() {
    const pid = +(new URLSearchParams(location.search).get("p") || 0);
    if (pid) show(pid, false); else surprise(false);
  }

  // --- Search ----------------------------------------------------------------------
  const buckets = new Map();
  const bucket = (k) => { if (!buckets.has(k)) buckets.set(k, getJSON(`s/${k}.json`).catch(() => [])); return buckets.get(k); };
  function wireSearch(input, list) {
    let seq = 0;
    input.addEventListener("input", async () => {
      const words = fold(input.value).split(" ").filter(Boolean);
      const my = ++seq;
      if (!words.length || words[0].length < 2) { list.hidden = true; return; }
      const rows = await bucket(words[0].slice(0, 2));
      if (my !== seq) return;
      const hits = rows.filter(([, nm]) => { const t = fold(nm).split(" "); return words.every((w) => t.some((x) => x.startsWith(w))); }).slice(0, 8);
      list.innerHTML = hits.length
        ? hits.map(([pid, nm, d]) => `<li><button type="button" data-go="${pid}"><span class="nm">${esc(nm)}</span><span class="muted">${d ? `from ${d}` : ""}</span></button></li>`).join("")
        : `<li class="muted" style="padding:10px">Nobody by that name in the family tree</li>`;
      list.hidden = false;
    });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { const b = list.querySelector("button"); if (b) b.click(); } if (e.key === "Escape") list.hidden = true; });
    list.addEventListener("click", () => { list.hidden = true; input.value = ""; input.blur(); });
    document.addEventListener("click", (e) => { if (!e.target.closest(".search")) list.hidden = true; });
  }

  const setHdr = () => document.documentElement.style.setProperty("--hdr", `${document.querySelector(".ab-top").offsetHeight}px`);
  setHdr(); addEventListener("resize", setHdr);
  (async function init() {
    meta = await getJSON("meta.json");
    wireSearch($("search"), $("suggest"));
    $("depth").value = Math.round(depthV * 100);
    $("depth").addEventListener("change", onDepth);
    route();
  })();
})();
