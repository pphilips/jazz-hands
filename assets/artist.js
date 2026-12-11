/* Jazz Hands, artist-led: start from one player, tap a bandmate to pull in
 * their records, and let the records where your players meet rise up.
 * Records and musicians form one network (a record links to everyone
 * credited on it). D3 v7 force layout on canvas, no build step.
 *
 * Data comes from Discogs. A pre-crawled bundle (data/artists/<id>.json)
 * seeds the page; anything else is fetched live from api.discogs.com in the
 * browser (CORS is open), throttled, and cached in localStorage.
 */
(async function () {
  "use strict";

  // --- Instruments --------------------------------------------------------
  const GROUPS = [
    { key: "Reeds", label: "Sax & reeds", color: "#257de0" },
    { key: "Trumpet", label: "Trumpet", color: "#f47230" },
    { key: "Bass", label: "Bass", color: "#00b894" },
    { key: "Vocals", label: "Vocals", color: "#f2a600" },
    { key: "Trombone", label: "Trombone & tuba", color: "#ee7fac" },
    { key: "Drums", label: "Drums & percussion", color: "#008a17" },
    { key: "Piano", label: "Piano & keys", color: "#6a4ce2" },
    { key: "Guitar", label: "Guitar", color: "#ec4647" },
    { key: "Other", label: "Other", color: "#9a9a9a" },
  ];
  const G = Object.fromEntries(GROUPS.map((g) => [g.key, g]));
  // First match wins; specific "bass ..." horns are tested before Bass.
  const FAMILY_RX = [
    ["Vocals", /vocal|voice|singer|scat/],
    ["Reeds", /bass clarinet|bass sax|bass flute/],
    ["Trombone", /bass trombone/],
    ["Trumpet", /trumpet|cornet|flugelhorn|flügelhorn|mellophone/],
    ["Trombone", /trombone|euphonium|tuba|baritone horn|french horn/],
    ["Reeds", /sax|tenor|alto|baritone|soprano|reeds?\b|woodwind|clarinet|flute|piccolo|oboe|bassoon|english horn/],
    ["Piano", /piano|keyboard|organ|celest|harpsichord|rhodes|synth|wurlitzer|clavinet|harmonium/],
    ["Guitar", /guitar|banjo|mandolin|oud/],
    ["Bass", /\bbass\b|contrabass/],
    ["Drums", /drum|traps|percussion|conga|bongo|timbal|cymbal|tabla|cajon|shaker|tambourine/],
    ["Other", /vibraphone|vibes|marimba|xylophone|violin|viola|cello|harp\b|strings|accordion|harmonica|electronics|turntable|performer|musician|instruments|featuring|band|orchestra|ensemble|whistl/],
  ];
  const NON_PLAYING = /produc|engineer|mix|master|liner|notes|photo|design|art\b|artwork|cover|supervis|reissue|compil|a&r|executive|record|editor|layout|written|lyrics|compos|arrang|conduct|publish|translat|management|coordinat|assistant|booking|copyist|tracking|direct|concept|illustrat|graphics|other \[|edited|remix|programm/;
  const familyOf = (inst) => {
    if (NON_PLAYING.test(inst)) return null;
    for (const [fam, rx] of FAMILY_RX) if (rx.test(inst)) return fam;
    return null;
  };
  const cleanName = (n) => String(n || "").replace(/\s*\(\d+\)$/, "").replace(/\*$/, "").trim();
  const VARIOUS = 194;

  // --- Data source --------------------------------------------------------
  const params = new URLSearchParams(location.search);
  const SEED = Number(params.get("artist")) || 327519; // Ben Allison
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  };
  let bundle = window.ARTIST_BUNDLE;
  if (!bundle) {
    try { bundle = await fetch(`data/artists/${SEED}.json`).then((r) => (r.ok ? r.json() : null)); } catch { bundle = null; }
  }
  bundle = bundle || { seed: SEED, artists: {}, releases: {} };
  const artists = new Map(Object.entries(bundle.artists).map(([k, v]) => [Number(k), v]));
  const releases = new Map(Object.entries(bundle.releases).map(([k, v]) => [Number(k), v]));
  const fromBundle = new Set(artists.keys());
  // Records fetched live on earlier visits.
  (store.get("jh:live-artists") || []).forEach((id) => {
    const a = store.get(`jh:artist:${id}`);
    if (!a || artists.has(id)) return;
    artists.set(id, a.artist);
    a.releases.forEach((r) => releases.set(r.id, r));
  });

  const live = {
    token: store.get("jh:token") || "",
    last: 0,
    blocked: false,
    gap() { return this.token ? 1100 : 2500; }, // ~55/min with a token, ~24/min without
    async get(path) {
      const wait = this.last + this.gap() - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      const headers = this.token ? { Authorization: `Discogs token=${this.token}` } : {};
      let r;
      try {
        r = await fetch("https://api.discogs.com" + path, { headers });
      } catch (e) {
        this.blocked = true;
        throw Object.assign(new Error("Can’t reach Discogs from here."), { blocked: true });
      }
      if (r.status === 429) { await sleep(30000); return this.get(path); }
      if (r.status === 404) return {};
      if (!r.ok) throw new Error(`Discogs answered ${r.status}`);
      return r.json();
    },
  };
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

  const SKIP_FMT = /\b(Comp|Single|Smplr|Promo|Mixed|Unofficial)\b/;
  function pickReleases(items, cap) {
    const keep = items.filter((r) => (r.role === "Main" || r.role === "Appearance") && r.artist !== "Various" && !SKIP_FMT.test(r.format || ""));
    const seen = new Set(), out = [];
    for (const r of keep) {
      const k = r.main_release || r.id, t = r.title.toLowerCase() + "|" + r.role;
      if (seen.has(k) || seen.has(t)) continue;
      seen.add(k); seen.add(t); out.push(r);
    }
    const main = out.filter((r) => r.role === "Main").slice(0, 25);
    let app = out.filter((r) => r.role === "Appearance");
    const room = Math.max(0, cap - main.length);
    if (app.length > room) { const s = app.length / (room || 1); app = Array.from({ length: room }, (_, i) => app[Math.floor(i * s)]); }
    return { list: [...main, ...app], total: out.length };
  }
  function compact(rel, thumb) {
    const c = (e, tracks) => ({ id: e.id, name: e.name, anv: e.anv || null, role: e.role || "", tracks });
    const imgs = rel.images || [];
    return {
      id: rel.id, master: rel.master_id || null, title: rel.title, year: rel.year || null,
      artists: (rel.artists || []).map((a) => ({ id: a.id, name: a.name, anv: a.anv || null, join: a.join || "" })),
      credits: [
        ...(rel.extraartists || []).map((e) => c(e, e.tracks || null)),
        ...(rel.tracklist || []).flatMap((t) => (t.extraartists || []).map((e) => c(e, t.position || "t"))),
      ],
      formats: (rel.formats || []).flatMap((f) => [f.name, ...(f.descriptions || [])]),
      labels: (rel.labels || []).slice(0, 2).map((l) => l.name),
      thumb: thumb || (imgs[0] && imgs[0].uri150) || null,
      cover: (imgs[0] && imgs[0].uri) || null,
    };
  }
  // Pull an artist's records live: 1–3 list pages, then one call per record.
  async function fetchArtist(id, onProgress) {
    const a = await live.get(`/artists/${id}`);
    let items = [];
    for (let page = 1; page <= 3; page++) {
      const d = await live.get(`/artists/${id}/releases?per_page=100&page=${page}&sort=year`);
      items = items.concat(d.releases || []);
      if (page >= ((d.pagination || {}).pages || 1)) break;
    }
    const { list, total } = pickReleases(items, 40);
    const ids = [], got = [];
    for (let i = 0; i < list.length; i++) {
      onProgress && onProgress(i, list.length);
      const r = list[i];
      const rid = r.type === "master" ? r.main_release : r.id;
      if (!rid) continue;
      if (!releases.has(rid)) {
        const rel = await live.get(`/releases/${rid}`);
        if (!rel.id) continue;
        releases.set(rid, compact(rel, r.thumb));
      }
      ids.push(rid);
      got.push(releases.get(rid));
    }
    const artist = { id, name: a.name, profile: (a.profile || "").slice(0, 400), releases: ids, total };
    artists.set(id, artist);
    if (store.set(`jh:artist:${id}`, { artist, releases: got })) {
      const list2 = new Set(store.get("jh:live-artists") || []); list2.add(id);
      store.set("jh:live-artists", [...list2]);
    }
    return artist;
  }

  // --- Building the graph ---------------------------------------------------
  // explored: the players you follow, in the order you added them.
  let explored = [SEED];
  const saved = store.get(`jh:explored:${SEED}`);
  if (Array.isArray(saved) && saved[0] === SEED && saved.every((id) => artists.has(id))) explored = saved;

  let albums = new Map(), people = new Map(), nodes = [], links = [], neighbors = new Map();
  const nodeCache = new Map(); // keeps positions across rebuilds

  function normalize(rel) {
    const leaders = rel.artists.filter((a) => a.id && a.id !== VARIOUS);
    const per = new Map();
    const add = (id, name, inst, leader, trackOnly) => {
      if (!id) return;
      let p = per.get(id);
      if (!p) per.set(id, (p = { id, name: cleanName(name), inst: [], leader: false, trackOnly: true }));
      if (inst) for (const i of inst) if (!p.inst.includes(i)) p.inst.push(i);
      p.leader = p.leader || leader;
      p.trackOnly = p.trackOnly && trackOnly;
    };
    for (const c of rel.credits) {
      const parts = c.role.replace(/\[[^\]]*\]/g, "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      const playing = parts.filter((p) => familyOf(p));
      if (playing.length) add(c.id, c.name, playing, false, !!c.tracks);
    }
    for (const a of leaders) add(a.id, a.name, null, true, false);
    const title = rel.title;
    const artist = rel.artists.map((a) => cleanName(a.anv || a.name) + (a.join ? ` ${a.join} ` : "")).join("").replace(/\s+,/g, ",").trim();
    return { key: "r" + (rel.master ? "m" + rel.master : rel.id), id: rel.id, title, artist, year: rel.year, thumb: rel.thumb, sprite: rel.sprite || null, labels: rel.labels || [], formats: rel.formats || [], leaders: leaders.map((a) => a.id), people: [...per.values()] };
  }

  function rebuild() {
    albums = new Map();
    // One node per record: the same master, or the same title (minus
    // "(Remastered)" and the like) under the same leader, is one record.
    const byTitle = new Set();
    const tkey = (al) => al.title.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, "").replace(/[^a-z0-9]+/g, " ").trim() + "|" + (al.leaders[0] || "");
    for (const aid of explored) {
      const a = artists.get(aid);
      for (const rid of a.releases) {
        const rel = releases.get(rid);
        if (!rel) continue;
        const al = normalize(rel);
        if (albums.has(al.key) || byTitle.has(tkey(al))) continue;
        albums.set(al.key, al); byTitle.add(tkey(al));
      }
    }
    people = new Map();
    for (const al of albums.values()) {
      for (const p of al.people) {
        let m = people.get(p.id);
        if (!m) people.set(p.id, (m = { id: p.id, name: p.name, albums: [], fam: new Map(), insts: new Map(), led: 0 }));
        m.albums.push(al);
        if (p.leader) m.led++;
        p.inst.forEach((i) => { m.insts.set(i, (m.insts.get(i) || 0) + 1); const f = familyOf(i); m.fam.set(f, (m.fam.get(f) || 0) + 1); });
      }
    }
    // The players you follow are on their own records even when the credit
    // sits under a band name.
    const exploredSet = new Set(explored);
    for (const al of albums.values()) {
      al.met = al.people.filter((p) => exploredSet.has(p.id)).map((p) => p.id);
      al.score = Math.max(1, al.met.length);
      al.yearX = al.year || null;
    }
    const years = [...albums.values()].map((a) => a.year).filter(Boolean);
    const midYear = d3.median(years) || 2000;
    for (const al of albums.values()) if (!al.yearX) al.yearX = midYear;
    yearDomain = d3.extent(years.length ? years : [1990, 2020]);
    // Time axis: years get width by how many players start there, so busy
    // stretches spread out and empty decades shrink to a sliver.
    const count = new Map();
    for (const m of people.values()) {
      const y = d3.min(m.albums, (a) => a.year) || midYear;
      count.set(y, (count.get(y) || 0) + 1);
    }
    yearCum = [0];
    for (let y = yearDomain[0]; y <= yearDomain[1]; y++) yearCum.push(yearCum[yearCum.length - 1] + 0.25 + Math.sqrt(count.get(y) || 0));
    yearSpan = Math.max(900, Math.min(3200, Math.sqrt(people.size) * 70));

    // Records stay off the graph (they live on the shelf and in cards);
    // they keep a stand-in object so selection works the same way.
    for (const al of albums.values()) {
      const n = nodeCache.get(al.key) || { id: al.key };
      Object.assign(n, { kind: "album", album: al, yearX: al.yearX });
      nodeCache.set(al.key, n);
    }
    // Nodes are players, reusing positions.
    const next = [];
    for (const m of people.values()) {
      const id = "p" + m.id;
      const n = nodeCache.get(id) || { id };
      const fam = [...m.fam.entries()].filter(([f]) => f !== "Other").sort((a, b) => b[1] - a[1])[0];
      const inst = [...m.insts.entries()].sort((a, b) => b[1] - a[1]).map(([i]) => i);
      Object.assign(n, { kind: "person", person: m, explored: exploredSet.has(m.id), group: G[fam ? fam[0] : "Other"] || G.Other, inst, n: m.albums.length,
        yearX: d3.min(m.albums, (a) => a.year) || d3.min(m.albums, (a) => a.yearX) });
      nodeCache.set(id, n); next.push(n);
    }
    // New nodes start near whoever brought them in.
    const anchor = (n) => {
      if (n.x != null) return;
      const ref = n.person.albums.flatMap((a) => a.people).map((p) => nodeCache.get("p" + p.id)).find((x) => x && x !== n && x.x != null);
      const t = along(n.yearX);
      n.x = ref ? ref.x + (Math.random() - 0.5) * 40 : (vertical ? (Math.random() - 0.5) * 300 : t);
      n.y = ref ? ref.y + (Math.random() - 0.5) * 40 : (vertical ? t : (Math.random() - 0.5) * 300);
    };
    next.filter((n) => n.explored).forEach(anchor);
    next.forEach(anchor);
    nodes = next;
    // Players are linked when they share a record; weight = records shared.
    // Big ensembles (30+ credited) would wire everyone together, so they
    // stay on the shelf but don't draw links.
    const lm = new Map();
    for (const al of albums.values()) {
      const ids = [...new Set(al.people.map((p) => p.id))];
      if (ids.length > 30) continue;
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = ids[i] < ids[j] ? [ids[i], ids[j]] : [ids[j], ids[i]];
        const key = a + "|" + b;
        let l = lm.get(key);
        if (!l) lm.set(key, (l = { source: nodeCache.get("p" + a), target: nodeCache.get("p" + b), weight: 0, albums: [] }));
        l.weight++; l.albums.push(al.key);
      }
    }
    links = [...lm.values()];
    neighbors = new Map(nodes.map((n) => [n, new Map()]));
    for (const l of links) { neighbors.get(l.source).set(l.target, l.weight); neighbors.get(l.target).set(l.source, l.weight); }
    nodes.forEach((n) => (n.degree = neighbors.get(n).size));
    // How many records each player shares with the players you follow.
    for (const n of nodes) n.withFollowed = n.person.albums.filter((a) => a.met.some((id) => id !== n.person.id)).length;
    // Labels at rest: your players plus the busiest bandmates.
    landmarks = new Set(nodes.filter((n) => n.kind === "person" && !n.explored && n.n > 1).sort((a, b) => b.n - a.n).slice(0, 14).map((n) => n.id));
    store.set(`jh:explored:${SEED}`, explored);
  }

  // --- Layout ---------------------------------------------------------------
  let yearDomain = [1990, 2020], vertical = false, landmarks = new Set();
  let yearCum = [0, 1], yearSpan = 1000;
  let timeline = store.get("jh:timeline") === true;
  // Position of year y (fractional, clamped) on the stretched axis.
  const along = (y) => {
    const t = Math.max(0, Math.min(yearCum.length - 1, y - yearDomain[0]));
    const i = Math.floor(t), f = t - i;
    const c = yearCum[i] + f * ((yearCum[i + 1] ?? yearCum[i]) - yearCum[i]);
    const total = yearCum[yearCum.length - 1] || 1;
    return (c / total - 0.5) * yearSpan;
  };
  const radius = (n) => (n.explored ? 8 + Math.min(4, Math.sqrt(n.n) * 0.5) : n.n > 1 ? 2.4 + 1.5 * Math.sqrt(Math.min(n.n, 30)) : 2.2);

  const sim = d3.forceSimulation()
    .force("link", d3.forceLink().distance((l) => 22 + 30 / l.weight).strength((l) => (0.08 + 0.1 * Math.min(l.weight, 4)) / Math.sqrt(Math.min(l.source.degree, l.target.degree) || 1)))
    .force("charge", d3.forceManyBody().strength((n) => (n.explored ? -220 : -18 - 5 * Math.min(n.n, 20))).distanceMax(360).theta(0.95))
    .force("collide", d3.forceCollide((n) => radius(n) + 1.5))
    .alphaDecay(0.035)
    .stop();
  function orient() {
    const r = stage.getBoundingClientRect();
    vertical = r.height > r.width * 1.1;
    const pull = (n) => along(n.yearX);
    const s = 0.4;
    if (!timeline) {
      // Free layout: bandmates cluster by who they play with, nothing else.
      sim.force("x", d3.forceX(0).strength(0.05));
      sim.force("y", d3.forceY(0).strength(vertical ? 0.035 : 0.06));
      return;
    }
    sim.force("x", vertical ? d3.forceX(0).strength(0.03) : d3.forceX(pull).strength(s));
    sim.force("y", vertical ? d3.forceY(pull).strength(s) : d3.forceY(0).strength(0.03));
  }
  function loadSim(warm) {
    orient();
    sim.nodes(nodes);
    sim.force("link").links(links);
    if (warm) { for (let i = 0; i < 220; i++) sim.tick(); sim.alpha(0.1); } else sim.alpha(0.7);
    sim.restart();
  }

  // --- DOM ------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const stage = $("stage"), canvas = $("graph"), ctx = canvas.getContext("2d");
  const tooltip = $("tooltip"), panel = $("panel"), panelBody = $("panel-body"), search = $("search");
  const rail = $("rail"), coversEl = $("covers"), caption = $("caption"), railTitle = $("rail-title");
  let width = 0, height = 0, dpr = 1, transform = d3.zoomIdentity;
  let selected = null, hovered = null, soloGroup = null, focus = null, busy = null, sortBy = "met";

  function resize() {
    const r = stage.getBoundingClientRect();
    width = r.width; height = r.height; dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    draw();
  }
  let frame = 0;
  const requestDraw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); };
  sim.on("tick", requestDraw);

  // Covers: one Image per URL, drawn once loaded. The preview packs its
  // covers into sheets of SHEET x SHEET tiles (TILE px each).
  const SHEET = 10, TILE = 100;
  const imgs = new Map();
  function img(url) {
    if (!url) return null;
    let im = imgs.get(url);
    if (!im) { im = new Image(); im.onload = requestDraw; im.onerror = () => (im.failed = true); im.src = url; imgs.set(url, im); }
    return im.complete && im.naturalWidth && !im.failed ? im : null;
  }

  function computeFocus() {
    if (!selected) return (focus = null);
    if (selected.kind === "album") focus = new Set([selected.id, ...selected.album.people.map((p) => "p" + p.id)]);
    else focus = new Set([selected.id, ...[...(neighbors.get(selected) || new Map()).keys()].map((n) => n.id)]);
  }
  const groupOn = (n) => !soloGroup || (n.kind === "person" ? n.group.key === soloGroup : n.album.people.some((p) => nodeCache.get("p" + p.id).group.key === soloGroup));
  const on = (n) => groupOn(n) && (!focus || focus.has(n.id));
  const linkOn = (l) => {
    if (soloGroup && l.source.group.key !== soloGroup && l.target.group.key !== soloGroup) return false;
    if (!selected) return true;
    return selected.kind === "album" ? l.albums.includes(selected.id) : l.source === selected || l.target === selected;
  };

  function draw() {
    if (!width) return;
    const k = transform.k;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(transform.x, transform.y);
    ctx.scale(k, k);
    drawDecades();

    const lit = [], dim = [];
    for (const l of links) (linkOn(l) ? lit : dim).push(l);
    const focusing = !!selected || !!soloGroup;
    stroke(dim, focusing ? "rgba(110,110,110,0.035)" : "rgba(110,110,110,0.13)", 0.5 / Math.sqrt(k));
    if (focusing) {
      stroke(lit.filter((l) => l.weight === 1), "rgba(50,50,56,0.4)", 0.8 / Math.sqrt(k));
      stroke(lit.filter((l) => l.weight > 1), "rgba(30,30,36,0.6)", 1.8 / Math.sqrt(k));
    } else {
      // At rest, the lines between players you follow carry the story.
      const ties = lit.filter((l) => l.source.explored && l.target.explored);
      stroke(lit.filter((l) => !(l.source.explored && l.target.explored) && l.weight > 1), "rgba(90,90,96,0.22)", 0.9 / Math.sqrt(k));
      for (const l of ties) stroke([l], "rgba(23,23,26,0.75)", Math.min(6, 1 + l.weight * 0.6) / Math.sqrt(k));
    }

    // Viewport in graph units, to skip drawing what's off screen.
    const [vx0, vy0] = transform.invert([0, 0]), [vx1, vy1] = transform.invert([width, height]);
    const visible = (n, r) => n.x + r > vx0 && n.x - r < vx1 && n.y + r > vy0 && n.y - r < vy1;

    for (const n of nodes) {
      if (n.kind !== "person") continue;
      const r = radius(n);
      if (!visible(n, r + 4)) continue;
      ctx.globalAlpha = on(n) ? 1 : 0.12;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = n.group.color; ctx.fill();
      ctx.lineWidth = 1.1 / k; ctx.strokeStyle = "#fff"; ctx.stroke();
      if (n.explored) {
        ctx.beginPath(); ctx.arc(n.x, n.y, r + 2 / k, 0, 2 * Math.PI);
        ctx.lineWidth = 2 / k; ctx.strokeStyle = "#17171a"; ctx.stroke();
      }
      if (n === selected || n === hovered) {
        ctx.beginPath(); ctx.arc(n.x, n.y, r + (n.explored ? 4.5 : 2.5) / k, 0, 2 * Math.PI);
        ctx.lineWidth = (n === selected ? 2 : 1.2) / k; ctx.strokeStyle = "#17171a"; ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    drawLabels(k);
    ctx.restore();
  }

  function stroke(list, color, w) {
    ctx.beginPath();
    for (const l of list) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
    ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
  }

  function drawLabels(k) {
    const want = [];
    if (selected) {
      for (const n of nodes) if (focus.has(n.id) && groupOn(n)) want.push(n);
    } else {
      for (const n of nodes) {
        if (!groupOn(n)) continue;
        if (n.kind === "person" && (n.explored || landmarks.has(n.id) || (k > 1.8 && n.n > 1) || k > 3.2)) want.push(n);

      }
    }
    const pri = (n) => (n === selected ? 1e6 : n.explored ? 1e5 : n.kind === "album" ? n.album.met.length * 50 : n.n);
    want.sort((a, b) => pri(b) - pri(a));
    const placed = [];
    ctx.textAlign = "center";
    for (const n of want) {
      const isAlbum = n.kind === "album";
      const text = isAlbum ? n.album.title : n.person.name;
      const px = isAlbum ? 10 : n.explored ? 12.5 : 11;
      ctx.font = `${isAlbum ? "italic 500" : n.explored ? "700" : "600"} ${px / k}px Inter, -apple-system, sans-serif`;
      const short = text.length > 28 ? text.slice(0, 26) + "…" : text;
      const w = ctx.measureText(short).width * k;
      const r = radius(n);
      const below = isAlbum;
      const [sx, sy] = transform.apply([n.x, below ? n.y + r : n.y - r]);
      const box = below ? [sx - w / 2, sy + 2, sx + w / 2, sy + px + 4] : [sx - w / 2, sy - px - 4, sx + w / 2, sy - 2];
      if (n !== selected && placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(box);
      const y = below ? n.y + r + 2 / k : n.y - r - 2 / k - (n.explored ? 2 / k : 0);
      ctx.textBaseline = below ? "top" : "bottom";
      ctx.lineWidth = 3 / k; ctx.strokeStyle = "rgba(235,235,233,0.92)"; ctx.strokeText(short, n.x, y);
      ctx.fillStyle = isAlbum ? "#3a3a40" : "#17171a"; ctx.fillText(short, n.x, y);
    }
  }

  // Decade bands behind the graph, names pinned to the screen edge.
  function drawDecades() {
    if (!timeline) return;
    const d0 = Math.floor(yearDomain[0] / 10) * 10, d1 = Math.ceil((yearDomain[1] + 1) / 10) * 10;
    for (let d = d0; d < d1; d += 10) {
      if ((d / 10) % 2) continue;
      const a = along(d), b = along(d + 10);
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      vertical ? ctx.fillRect(-1e4, a, 2e4, b - a) : ctx.fillRect(a, -1e4, b - a, 2e4);
    }
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 11px Inter, sans-serif"; ctx.fillStyle = "rgba(40,40,46,0.45)"; ctx.textBaseline = "top"; ctx.textAlign = "left";
    const box = freeBox();
    for (let d = d0; d < d1; d += 10) {
      const s0 = vertical ? transform.applyY(along(d)) : transform.applyX(along(d));
      const s1 = vertical ? transform.applyY(along(d + 10)) : transform.applyX(along(d + 10));
      const lim = vertical ? box.y1 : box.x1;
      if (s1 < 0 || s0 > lim || s1 - s0 < 40) continue;
      const t = `${d}s`;
      if (vertical) { const y = Math.max(s0 + 6, 6); if (y + 14 < Math.min(s1, lim)) ctx.fillText(t, 10, y); }
      else { const x = Math.max(s0 + 8, 8); if (x + 40 < Math.min(s1, lim)) ctx.fillText(t, x, 8); }
    }
    ctx.restore();
  }

  // --- Interaction ------------------------------------------------------------
  function nodeAt(px, py) {
    const [x, y] = transform.invert([px, py]);
    const slack = (window.matchMedia("(pointer: coarse)").matches ? 16 : 8) / transform.k;
    let best = null, bd = Infinity;
    for (const n of nodes) {
      if (n.kind !== "person" || !groupOn(n)) continue;
      const d = Math.hypot(n.x - x, n.y - y) - radius(n);
      if (d < slack && d < bd) { best = n; bd = d; }
    }
    return best;
  }

  const zoom = d3.zoom().scaleExtent([0.12, 8]).on("zoom", (e) => { transform = e.transform; requestDraw(); });
  const drag = d3.drag().container(canvas)
    .subject((e) => { const [px, py] = d3.pointer(e.sourceEvent || e, canvas); const n = nodeAt(px, py); if (!n) return null; const [x, y] = transform.apply([n.x, n.y]); return { node: n, x, y }; })
    .on("start", (e) => { canvas.classList.add("dragging"); if (!e.active) sim.alphaTarget(0.2).restart(); e.subject.node.fx = e.subject.node.x; e.subject.node.fy = e.subject.node.y; })
    .on("drag", (e) => { const [x, y] = transform.invert([e.x, e.y]); e.subject.node.fx = x; e.subject.node.fy = y; })
    .on("end", (e) => { canvas.classList.remove("dragging"); if (!e.active) sim.alphaTarget(0); e.subject.node.fx = e.subject.node.fy = null; });
  d3.select(canvas).call(drag).call(zoom).on("dblclick.zoom", null);

  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const n = nodeAt(e.offsetX, e.offsetY);
    if (n !== hovered) { hovered = n; requestDraw(); }
    if (!n) return (tooltip.hidden = true);
    tooltip.innerHTML = n.kind === "album"
      ? `<b>${esc(n.album.title)}</b><br><span class="sub">${esc(n.album.artist)} · ${n.album.year || "year?"} · ${n.album.people.length} players${n.album.met.length > 1 ? ` · ${n.album.met.length} you follow` : ""}</span>`
      : `<b>${esc(n.person.name)}</b><br><span class="sub">${esc(n.inst.slice(0, 2).join(", ") || n.group.label)} · on ${n.n} record${n.n > 1 ? "s" : ""} here${n.explored ? " · following" : n.withFollowed > 1 ? ` · ${n.withFollowed} with players you follow` : ""}</span>`;
    tooltip.hidden = false;
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    let left = e.offsetX + 14, top = e.offsetY - th - 10;
    if (left + tw > width - 8) left = e.offsetX - tw - 14;
    if (top < 4) top = e.offsetY + 16;
    tooltip.style.left = left + "px"; tooltip.style.top = top + "px";
  });
  canvas.addEventListener("pointerleave", () => { hovered = null; tooltip.hidden = true; requestDraw(); });
  canvas.addEventListener("click", (e) => {
    const n = nodeAt(e.offsetX, e.offsetY);
    if (n) select(n); else if (selected) clearSelection();
  });

  function select(n, { fit = true } = {}) {
    selected = n;
    computeFocus();
    renderPanel();
    renderRail();
    if (fit) requestAnimationFrame(() => {
      if (selected !== n) return;
      const list = nodes.filter((m) => focus.has(m.id));
      fitNodes(list, 650, n.kind === "person" ? n : null);
    });
    requestDraw();
  }
  function clearSelection() {
    selected = null; computeFocus(); panel.hidden = true; renderRail(); requestDraw();
  }

  function freeBox() {
    const mobile = width < 720;
    const right = !mobile && !panel.hidden ? 360 : 0;
    const bottom = rail.offsetHeight + (mobile && !panel.hidden ? panel.offsetHeight : 0);
    return { x0: 0, y0: 0, x1: width - right, y1: Math.max(120, height - bottom) };
  }
  function fitNodes(list, duration = 650, center = null) {
    list = list.filter(Boolean);
    if (!list.length) return;
    const b = freeBox(), pad = 40;
    let [x0, x1] = d3.extent(list, (n) => n.x), [y0, y1] = d3.extent(list, (n) => n.y);
    if (center) {
      const dx = Math.max(center.x - x0, x1 - center.x), dy = Math.max(center.y - y0, y1 - center.y);
      [x0, x1, y0, y1] = [center.x - dx, center.x + dx, center.y - dy, center.y + dy];
    }
    const k = Math.max(0.15, Math.min(2.2, Math.min((b.x1 - b.x0 - pad * 2) / (x1 - x0 || 1), (b.y1 - b.y0 - pad * 2) / (y1 - y0 || 1))));
    const t = d3.zoomIdentity.translate((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    const sel = d3.select(canvas);
    (duration ? sel.transition().duration(duration) : sel).call(zoom.transform, t);
  }
  const zoomToFit = (d = 0) => fitNodes(nodes, d);

  // --- Pulling in a player ------------------------------------------------------
  const canFetch = (id) => artists.has(id) || !live.blocked;
  async function expand(id) {
    if (explored.includes(id) || busy) return;
    const name = people.get(id) ? people.get(id).name : "this player";
    busy = { id, done: 0, of: 0 };
    renderPanel();
    try {
      if (!artists.has(id)) {
        await fetchArtist(id, (i, of) => { busy.done = i; busy.of = of; updateBusy(); });
      }
    } catch (e) {
      busy = null;
      toast(e.blocked
        ? `This preview can’t reach Discogs, so it only holds the records it shipped with. On the published page ${name} would load live.`
        : `Couldn’t load ${name}: ${e.message}`);
      renderPanel();
      return;
    }
    busy = null;
    const before = new Set(albums.keys());
    const metBefore = new Set([...albums.values()].filter((a) => a.met.length > 1).map((a) => a.key));
    explored.push(id);
    rebuild();
    loadSim(false);
    const added = [...albums.keys()].filter((k) => !before.has(k)).length;
    const meets = [...albums.values()].filter((a) => a.met.length > 1 && a.met.includes(id) && !metBefore.has(a.key)).length;
    toast(`${name}: ${added} new record${added === 1 ? "" : "s"}${meets ? `, ${meets} shared with players you follow` : ""}.`);
    renderTrail(); renderLegend(); fillNames();
    const n = nodeCache.get("p" + id);
    if (selected && selected.kind === "person" && selected.person.id === id) select(n, { fit: false });
    else { renderPanel(); renderRail(); }
    setTimeout(() => { if (selected === n) fitNodes(nodes.filter((m) => focus.has(m.id)), 700, n); }, 900);
  }
  function updateBusy() {
    const el = panelBody.querySelector(".busy-bar i");
    const t = panelBody.querySelector(".busy-t");
    if (el && busy.of) el.style.width = `${Math.round((100 * busy.done) / busy.of)}%`;
    if (t && busy.of) t.textContent = `Fetching record ${busy.done + 1} of ${busy.of} from Discogs…`;
  }
  function unexpandLast() {
    if (explored.length < 2 || busy) return;
    const id = explored.pop();
    rebuild(); loadSim(false);
    if (selected && !nodes.includes(selected)) clearSelection();
    else if (selected) { computeFocus(); renderPanel(); renderRail(); }
    else renderRail();
    renderTrail(); renderLegend(); fillNames();
    toast(`Stopped following ${artists.get(id).name}.`);
  }

  let toastTimer = 0;
  function toast(text) {
    const el = $("toast");
    el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 5200);
  }

  // --- Panel ------------------------------------------------------------------
  const discogsArtist = (id) => `https://www.discogs.com/artist/${id}`;
  const listen = (al) => {
    const q = encodeURIComponent(`${al.artist.split(/,|&| and /)[0].trim()} ${al.title}`);
    return `<a href="https://open.spotify.com/search/${q}" target="_blank" rel="noopener">Spotify</a> · <a href="https://music.apple.com/us/search?term=${q}" target="_blank" rel="noopener">Apple Music</a> · <a href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">YouTube</a>`;
  };
  function coverHTML(al, cls = "") {
    const lead = al.leaders.map((id) => nodeCache.get("p" + id)).find(Boolean);
    const c = lead ? lead.group.color : "#555";
    const ph = `<span class="ph" style="--c:${c}"><span class="ph-t">${esc(al.title)}</span><span class="ph-a">${esc(al.artist)}</span></span>`;
    if (al.sprite) {
      const [sheet, i] = al.sprite, pc = (v) => (v * 100) / (SHEET - 1);
      return `<span class="art ${cls}">${ph}<span class="sprite" style="background-image:url(covers/${sheet}.jpg);background-position:${pc(i % SHEET)}% ${pc(Math.floor(i / SHEET))}%"></span></span>`;
    }
    return `<span class="art ${cls}">${ph}${al.thumb ? `<img src="${esc(al.thumb)}" alt="" loading="lazy" onerror="this.remove()">` : ""}</span>`;
  }
  const sortAlbums = (list) => list.sort((a, b) => b.met.length - a.met.length || (b.year || 0) - (a.year || 0));

  function renderPanel() {
    const n = selected;
    if (!n) { panel.hidden = true; return; }
    panel.classList.toggle("no-mosaic", n.kind === "person");
    if (n.kind === "album") {
      const al = n.album;
      const ps = [...al.people].sort((a, b) => b.leader - a.leader || a.trackOnly - b.trackOnly);
      panelBody.innerHTML = `
        <div class="handle"></div>
        <div class="hero">${coverHTML(al)}</div>
        <h2>${esc(al.title)}</h2>
        <p class="role">${esc(al.artist)} · ${al.year || "year unknown"}${al.labels[0] ? ` · ${esc(al.labels[0])}` : ""}</p>
        ${al.met.length > 1 ? `<p class="meet-note"><b>${al.met.length} players you follow</b> are on this record: ${al.met.map((id) => esc(people.get(id).name)).join(", ")}.</p>` : ""}
        <p class="listen">Listen: ${listen(al)} · <a href="https://www.discogs.com/release/${al.id}" target="_blank" rel="noopener">Discogs</a></p>
        <h3>Lineup · tap a name to follow</h3>
        <ul class="lineup">${ps.map((p) => {
          const m = nodeCache.get("p" + p.id);
          const ex = explored.includes(p.id);
          return `<li><button type="button" class="who" data-id="${p.id}"><span class="swatch" style="background:${m.group.color}"></span><span class="nm">${esc(p.name)}</span><span class="in">${esc(p.inst.slice(0, 3).join(", ") || (p.leader ? "leader" : ""))}${p.trackOnly ? " (some tracks)" : ""}</span></button>${ex ? `<span class="tag">FOLLOWING</span>` : `<span class="n">${m.n > 1 ? `on ${m.n}` : ""}</span>`}</li>`;
        }).join("")}</ul>`;
    } else {
      const m = n.person, id = m.id, ex = explored.includes(id);
      const al = sortAlbums([...m.albums]);
      const mates = new Map();
      m.albums.forEach((a) => a.people.forEach((p) => p.id !== id && mates.set(p.id, (mates.get(p.id) || 0) + 1)));
      const top = [...mates.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
      const art = artists.get(id);
      let action;
      if (ex) action = `<p class="state">Following · ${art.releases.length} record${art.releases.length === 1 ? "" : "s"} pulled from Discogs${art.total > art.releases.length ? ` (of ${art.total})` : ""}.${explored[0] === id ? "" : ` <button type="button" class="linkish dark" id="unfollow">Undo</button>`}</p>`;
      else if (busy && busy.id === id) action = `<div class="busy"><div class="busy-bar"><i></i></div><p class="busy-t">${artists.has(id) ? "Adding records…" : "Asking Discogs for their records…"}</p></div>`;
      else if (!canFetch(id)) action = `<p class="state muted">Not in this preview’s sample, and the preview can’t reach Discogs. On the published page this pulls their records live (about a minute).</p>`;
      else action = `<button type="button" class="pull" id="pull"${busy ? " disabled" : ""}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>Pull in their records</button><p class="state muted">${artists.has(id) ? `${artists.get(id).releases.length} records ready.` : "Fetches up to 40 records live from Discogs, about a minute."}</p>`;
      panelBody.innerHTML = `
        <div class="handle"></div>
        <h2>${esc(m.name)}</h2>
        <p class="role"><span class="swatch" style="background:${n.group.color}"></span>${esc(n.inst.slice(0, 5).join(", ") || n.group.label)} · <a href="${discogsArtist(id)}" target="_blank" rel="noopener">Discogs</a></p>
        <div class="figs">
          <div><b>${m.albums.length}</b><span>record${m.albums.length > 1 ? "s" : ""} here</span></div>
          <div><b>${m.led}</b><span>as leader</span></div>
          <div><b>${mates.size}</b><span>bandmates</span></div>
        </div>
        ${action}
        <h3 class="albums-sec">Records · most shared first</h3>
        <ul class="albums-sec">${al.map((a) => `
          <li><button class="album" type="button" data-key="${esc(a.key)}">
            ${coverHTML(a, "thumb")}<span class="txt"><span class="t">${esc(a.title)}</span>${a.met.length > 1 ? `<span class="tag">${a.met.length} YOU FOLLOW</span>` : ""}<br>
            <span class="a">${esc(a.artist)} · ${a.year || "?"}</span></span>
          </button></li>`).join("")}</ul>
        <h3>Played with</h3>
        <div class="chips">${top.map(([pid, w]) => { const c = nodeCache.get("p" + pid); return `
          <button class="chip${explored.includes(pid) ? " following" : ""}" type="button" data-id="${pid}"><span class="swatch" style="background:${c.group.color}"></span>${esc(c.person.name)}${w > 1 ? ` <span class="x">×${w}</span>` : ""}</button>`; }).join("")}
          ${mates.size > 30 ? `<span class="more">and ${mates.size - 30} more</span>` : ""}</div>`;
      const pull = $("pull");
      if (pull) pull.addEventListener("click", () => expand(id));
      const un = $("unfollow");
      if (un) un.addEventListener("click", () => { if (explored[explored.length - 1] === id) unexpandLast(); else { explored = explored.filter((x) => x !== id); rebuild(); loadSim(false); clearSelection(); renderTrail(); renderLegend(); fillNames(); } });
      if (busy && busy.id === id) updateBusy();
    }
    if (window.innerWidth > 720) panel.style.top = stage.offsetTop + 8 + "px"; else panel.style.top = "";
    panel.hidden = false;
    panelBody.querySelectorAll(".album").forEach((b) => b.addEventListener("click", () => select(nodeCache.get(b.dataset.key))));
    panelBody.querySelectorAll(".chip, .who").forEach((b) => b.addEventListener("click", () => select(nodeCache.get("p" + b.dataset.id))));
  }

  // --- Shelf --------------------------------------------------------------------
  let railList = [];
  function renderRail() {
    const person = selected && selected.kind === "person" ? selected.person : null;
    railList = person ? [...person.albums] : [...albums.values()];
    if (sortBy === "met") sortAlbums(railList); else railList.sort((a, b) => (a.year || 9999) - (b.year || 9999));
    const shared = railList.filter((a) => a.met.length > 1).length;
    railTitle.innerHTML = person
      ? `<b>${esc(person.name)}</b> · ${railList.length} record${railList.length > 1 ? "s" : ""}<button type="button" id="rail-all" class="linkish">All</button>`
      : `The shelf · <b>${railList.length} records</b>${shared ? ` · ${shared} shared` : ""}`;
    const all = $("rail-all");
    if (all) all.addEventListener("click", clearSelection);
    $("sort").textContent = sortBy === "met" ? "By year" : "Most shared";
    coversEl.innerHTML = railList.map((a) => `
      <button type="button" class="cover" data-key="${esc(a.key)}" title="${esc(a.title)} · ${esc(a.artist)} (${a.year || "?"})">
        ${coverHTML(a)}${a.met.length > 1 ? `<span class="meet" title="${a.met.length} players you follow">${a.met.length}</span>` : ""}<span class="yr">${a.year || "—"}</span>
      </button>`).join("");
    coversEl.querySelectorAll(".cover").forEach((b) => b.addEventListener("click", () => select(nodeCache.get(b.dataset.key))));
    updateRailState();
  }
  function updateRailState() {
    const cur = selected && selected.kind === "album" ? selected.album.key : null;
    coversEl.classList.toggle("has-current", !!cur);
    coversEl.querySelectorAll(".cover").forEach((b) => {
      const isCur = b.dataset.key === cur;
      b.setAttribute("aria-current", String(isCur));
      if (isCur) b.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    });
    if (cur) {
      const a = selected.album;
      caption.innerHTML = `<b>${esc(a.title)}</b> <span class="muted">${esc(a.artist)} · ${a.year || "?"} · ${a.people.length} players${a.met.length > 1 ? ` · ${a.met.length} you follow` : ""}</span>`;
      return;
    }
    // Suggest who to follow next: the busiest players you don't follow yet.
    const pool = [...people.values()].filter((m) => !explored.includes(m.id) && m.albums.length > 1)
      .sort((a, b) => b.albums.length - a.albums.length || (artists.has(b.id) - artists.has(a.id))).slice(0, 6);
    caption.innerHTML = pool.length
      ? `<span class="muted">Follow next:</span> ${pool.map((m) => `<button type="button" class="next-chip" data-id="${m.id}">${esc(m.name)} <span class="muted">${m.albums.length}</span></button>`).join("")}`
      : `<span class="muted">Tap a cover to see who’s on it.</span>`;
    caption.querySelectorAll(".next-chip").forEach((b) => b.addEventListener("click", () => select(nodeCache.get("p" + b.dataset.id))));
  }
  function step(dir) {
    if (!railList.length) return;
    const cur = selected && selected.kind === "album" ? selected.album.key : null;
    const i = railList.findIndex((a) => a.key === cur);
    const nextAl = railList[(i + dir + railList.length) % railList.length];
    const keepPerson = selected && selected.kind === "person" ? selected : null;
    select(nodeCache.get(nextAl.key));
    if (keepPerson) { /* the shelf switches to all records when an album is picked */ }
  }
  const layoutBtn = $("layout");
  const setLayoutLabel = () => { layoutBtn.textContent = "Timeline"; layoutBtn.setAttribute("aria-pressed", String(timeline)); };
  setLayoutLabel();
  layoutBtn.addEventListener("click", () => {
    timeline = !timeline; store.set("jh:timeline", timeline); setLayoutLabel();
    orient(); sim.alpha(0.8).restart();
    setTimeout(() => (selected ? fitNodes(nodes.filter((m) => focus.has(m.id)), 700, selected.kind === "person" ? selected : null) : zoomToFit(700)), 1300);
  });
  $("prev").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));
  $("sort").addEventListener("click", () => { sortBy = sortBy === "met" ? "year" : "met"; renderRail(); coversEl.scrollLeft = 0; });
  window.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "Escape") { if (!about.hidden) about.hidden = true; else clearSelection(); }
  });

  // --- Header: trail, legend, search ------------------------------------------
  function renderTrail() {
    $("trail").innerHTML = explored.map((id) => {
      const n = nodeCache.get("p" + id);
      return `<li><button type="button" data-id="${id}"><span class="swatch" style="background:${n ? n.group.color : "#999"}"></span>${esc(artists.get(id).name.replace(/\s*\(\d+\)$/, ""))}</button></li>`;
    }).join("");
    $("trail").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { const n = nodeCache.get("p" + b.dataset.id); if (n && nodes.includes(n)) select(n); }));
    $("undo").disabled = explored.length < 2;
  }
  const legendEl = $("legend");
  function renderLegend() {
    const counts = d3.rollup(nodes.filter((n) => n.kind === "person"), (v) => v.length, (n) => n.group.key);
    legendEl.innerHTML = GROUPS.filter((g) => counts.get(g.key)).map((g) => `
      <li><button type="button" data-key="${g.key}" aria-pressed="${soloGroup === g.key}"><span class="swatch" style="background:${g.color}"></span>${esc(g.label)} <span class="count">${counts.get(g.key)}</span></button></li>`).join("");
    legendEl.classList.toggle("has-solo", soloGroup !== null);
    legendEl.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      soloGroup = soloGroup === b.dataset.key ? null : b.dataset.key;
      renderLegend(); requestDraw();
    }));
    $("stats").textContent = `${albums.size} records · ${people.size} musicians · following ${explored.length}. `;
  }
  const names = $("names");
  function fillNames() {
    const ps = [...people.values()].sort((a, b) => b.albums.length - a.albums.length).slice(0, 600).map((m) => m.name);
    const as = [...albums.values()].map((a) => a.title);
    names.innerHTML = [...new Set([...ps, ...as])].map((t) => `<option value="${esc(t)}"></option>`).join("");
  }
  const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  search.addEventListener("change", () => {
    const q = norm(search.value);
    if (!q) return;
    const ps = [...people.values()];
    const m = ps.find((p) => norm(p.name) === q) || ps.filter((p) => norm(p.name).includes(q)).sort((a, b) => b.albums.length - a.albums.length)[0];
    if (m) { select(nodeCache.get("p" + m.id)); search.blur(); return; }
    const al = [...albums.values()].find((a) => norm(a.title) === q) || [...albums.values()].find((a) => norm(a.title).includes(q));
    if (al) { select(nodeCache.get(al.key)); search.blur(); }
  });
  search.addEventListener("keydown", (e) => { if (e.key === "Enter") search.dispatchEvent(new Event("change")); });

  $("undo").addEventListener("click", unexpandLast);
  $("close").addEventListener("click", clearSelection);
  const about = $("about");
  $("about-btn").addEventListener("click", () => { about.hidden = false; $("about-close").focus(); });
  $("about-close").addEventListener("click", () => (about.hidden = true));
  about.addEventListener("click", (e) => { if (e.target === about) about.hidden = true; });
  $("source-note").textContent = `This page shipped with ${fromBundle.size} players’ records (${bundle.seed === SEED && artists.get(SEED) ? artists.get(SEED).name : "the seed"} and their most frequent bandmates). Others load live from Discogs: about a minute each without a token, under one with.`;
  $("token").value = live.token;
  $("token-form").addEventListener("submit", (e) => {
    e.preventDefault();
    live.token = $("token").value.trim();
    store.set("jh:token", live.token);
    toast(live.token ? "Token saved in this browser." : "Token cleared.");
  });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // --- Start ------------------------------------------------------------------
  if (!artists.has(SEED)) {
    try { await fetchArtist(SEED); } catch (e) { caption.textContent = "Couldn’t load the starting player from Discogs."; return; }
  }
  rebuild();
  resize();
  loadSim(true);
  renderTrail(); renderLegend(); fillNames(); renderRail();
  zoomToFit();
  window.addEventListener("resize", () => {
    resize();
    const was = vertical; orient();
    if (was !== vertical) { sim.alpha(0.7).restart(); setTimeout(() => zoomToFit(600), 1200); }
  });
  if (document.fonts) document.fonts.ready.then(requestDraw);
  canvas.addEventListener("pointerdown", () => ($("hint").style.opacity = 0), { once: true });
})();
