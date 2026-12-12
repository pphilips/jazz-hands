/* Jazz Hands, artist-led: start from one player, tap a bandmate to pull in
 * their records, and let the records where your players meet rise up.
 * Records and musicians form one network (a record links to everyone
 * credited on it). D3 v7 force layout on canvas, no build step.
 *
 * Data comes from the Discogs monthly data dump, pre-split into small
 * per-player files (scraper/build_player_shards.py), so following someone
 * is one static fetch. Covers come from MusicBrainz/Cover Art Archive and Deezer.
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
    { key: "Drums", label: "Drums & percussion", color: "#2fa84f" },
    { key: "Piano", label: "Piano & keys", color: "#8468f0" },
    { key: "Guitar", label: "Guitar", color: "#ec4647" },
    { key: "Other", label: "Other", color: "#8c8c94" },
  ];
  // The page is dark: dots sit on a near-black floor, names in off-white.
  const FLOOR = "#15120f", INK = "#f3ecdf";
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
  // The Discogs data dump, split into small files: data/dump/p/<pid % shards>.json
  // holds a few dozen players, each with their records and every lineup, so
  // pulling someone in is one small fetch and no API calls.
  const params = new URLSearchParams(location.search);
  // ?data=live reads the deployed files, so a copy of the page served from a
  // branch (for a preview) still has data.
  // Branch previews (raw.githack.com, or any copy with ?data=live) read the
  // deployed data; the site itself uses its own.
  const DATA = params.get("data") === "live" || /(^|\.)githack\.com$/.test(location.hostname) ? "https://pphilips.github.io/jazz-hands/data/dump/" : "data/dump/";
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  };
  const getJSON = (path) => fetch(DATA + path).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); });
  let meta, ROLES;
  try { [meta, ROLES] = await Promise.all([getJSON("meta.json"), getJSON("roles.json")]); }
  catch (e) { document.getElementById("caption").textContent = "Couldn’t load the record index."; return; }
  const artists = new Map(), releases = new Map();
  const info = new Map(); // pid -> [name, records in the index]
  const shards = new Map();
  const loadShard = (i) => {
    if (!shards.has(i)) shards.set(i, getJSON(`p/${i}.json`).catch((e) => { shards.delete(i); throw e; }));
    return shards.get(i);
  };
  async function loadPlayer(id) {
    if (artists.has(id)) return artists.get(id);
    const sh = await loadShard(id % meta.shards);
    for (const [pid, v] of Object.entries(sh.names)) if (!info.has(+pid)) info.set(+pid, v);
    const rids = sh.players[id];
    if (!rids) return null;
    const nm = (pid) => (sh.names[pid] || ["?"])[0];
    for (const rid of rids) {
      if (releases.has(rid)) continue;
      const [title, year, pop, more, lineup, master] = sh.records[rid];
      const leads = lineup.filter((m) => m[1]);
      releases.set(rid, {
        id: rid, title, year: year || null, pop, more, thumb: covers.get(rid) || null, mbMaster: master || 0,
        artists: leads.map((m, i) => ({ id: m[0], name: nm(m[0]), join: i < leads.length - 1 ? "," : "" })),
        credits: lineup.filter((m) => m.length > 2).map((m) => ({ id: m[0], name: nm(m[0]), role: m.slice(2).map((i) => ROLES[i]).join(", ") })),
      });
    }
    const a = { id, name: cleanName(info.get(id)[0]), releases: rids, total: info.get(id)[1] };
    artists.set(id, a);
    return a;
  }
  const recordsOf = (id) => (info.get(id) || [0, 0])[1];
  const canExpand = (id) => recordsOf(id) > 1;
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

  // Covers aren't in the dump, so the page finds them as you look, with no key:
  // 1. MusicBrainz, which links many albums to the exact Discogs master or
  //    release (about 45 records per request), then the Cover Art Archive.
  // 2. Deezer album search, kept only when title and artist both match.
  // 3. A visitor's own Discogs token, if they saved one.
  // Results ("" = nothing found) are kept in this browser.
  const covers = new Map();
  // jh:covers is the older token-only cache; its blanks don't count as "none".
  for (const [k, v] of Object.entries(store.get("jh:covers") || {})) if (v) covers.set(+k, v);
  for (const [k, v] of Object.entries(store.get("jh:covers2") || {})) if (v || !covers.has(+k)) covers.set(+k, v);
  let saveT = 0;
  const saveCovers = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set("jh:covers2", Object.fromEntries([...covers.entries()].slice(-6000))), 500); };
  function setCover(rid, url) {
    covers.set(rid, url);
    saveCovers();
    const rel = releases.get(rid);
    if (rel) rel.thumb = url || null;
    for (const al of albums.values()) if (al.id === rid) al.thumb = url || null;
    if (url) document.querySelectorAll(`.art[data-rid="${rid}"]`).forEach((el) => {
      if (!el.querySelector("img")) el.insertAdjacentHTML("beforeend", `<img src="${esc(url)}" alt="" data-err="rm">`);
    });
  }
  const probe = (url) => new Promise((res) => { const im = new Image(); im.onload = () => res(im.naturalWidth > 1); im.onerror = () => res(false); im.src = url; });
  const fold = (s) => (s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\b(the|and|a|remaster(ed)?|deluxe|edition|expanded|version|mono|stereo)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
  function sameTitle(a, b) {
    a = fold(a); b = fold(b);
    if (!a || !b) return false;
    if (a === b || a.includes(b) || b.includes(a)) return true;
    const x = new Set(a.split(" ")), y = new Set(b.split(" "));
    const both = [...x].filter((w) => y.has(w)).length;
    return both / new Set([...x, ...y]).size >= 0.6;
  }
  const sameArtist = (names, other) => {
    const o = new Set(fold(other).split(" "));
    return names.some((n) => fold(cleanName(n)).split(" ").some((w) => w.length > 2 && o.has(w)));
  };

  const pending = new Set(), mbQ = [], dzQ = [], coverQ = [];
  let mbT = 0, mbBusy = false, mbLast = 0, dzBusy = false;
  function wantCover(rid, urgent) {
    if (covers.has(rid) || !releases.has(rid)) return;
    if (pending.has(rid)) {
      const i = mbQ.indexOf(rid);
      if (!urgent || i < 0) return;
      mbQ.splice(i, 1);
    }
    pending.add(rid);
    urgent ? mbQ.unshift(rid) : mbQ.push(rid);
    clearTimeout(mbT);
    mbT = setTimeout(pumpMB, 250);
  }
  async function pumpMB() {
    if (mbBusy) return;
    mbBusy = true;
    while (mbQ.length) {
      const batch = mbQ.splice(0, 45);
      const wait = mbLast + 1100 - Date.now();
      if (wait > 0) await sleep(wait);
      mbLast = Date.now();
      const res = batch.flatMap((rid) => {
        const m = releases.get(rid).mbMaster;
        return [`https://www.discogs.com/release/${rid}`].concat(m ? [`https://www.discogs.com/master/${m}`] : []);
      });
      const url = "https://musicbrainz.org/ws/2/url?" + res.map((r) => "resource=" + encodeURIComponent(r)).join("&") + "&inc=release-rels+release-group-rels&fmt=json";
      let found = new Map();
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
        const rel = releases.get(rid);
        const tries = [found.get(`https://www.discogs.com/master/${rel.mbMaster}`), found.get(`https://www.discogs.com/release/${rid}`)].filter(Boolean);
        tryArt(rid, tries);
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
    const cb = `__jhdz${++jsonpN}`, el = document.createElement("script");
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
      const rid = dzQ.shift(), rel = releases.get(rid);
      const names = rel.artists.map((a) => a.name);
      const q = `${cleanName(names[0] || "")} ${rel.title.replace(/\([^)]*\)|\[[^\]]*\]/g, "")}`.trim();
      const r = await jsonp(`https://api.deezer.com/search/album?limit=8&q=${encodeURIComponent(q)}`);
      const hit = ((r && r.data) || []).find((h) => sameTitle(h.title, rel.title) && sameArtist(names, h.artist && h.artist.name));
      pending.delete(rid);
      if (hit && hit.cover_medium) setCover(rid, hit.cover_medium);
      else if (live.token) { coverQ.push(rid); pumpCovers(); }
      else if (r) setCover(rid, "");
      await sleep(150);
    }
    dzBusy = false;
  }

  // Last resort: a visitor's own Discogs token, about one record a second.
  const live = {
    // Kept for this tab only (sessionStorage): a personal token can act as the
    // whole Discogs account, and every Pages site on this domain shares storage.
    token: (() => { try { localStorage.removeItem("jh:token"); return sessionStorage.getItem("jh:token") || ""; } catch { return ""; } })(),
    last: 0,
    async get(path) {
      const wait = this.last + 1100 - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      const r = await fetch("https://api.discogs.com" + path, { headers: { Authorization: `Discogs token=${this.token}` } });
      if (r.status === 429) { await sleep(20000); return this.get(path); }
      if (!r.ok) throw new Error(`Discogs answered ${r.status}`);
      return r.json();
    },
  };
  let coverRunning = false;
  async function pumpCovers() {
    if (coverRunning) return;
    coverRunning = true;
    while (coverQ.length && live.token) {
      const rid = coverQ.shift();
      let url = "";
      try { const rel = await live.get(`/releases/${rid}`); url = (rel.images && rel.images[0] && rel.images[0].uri150) || ""; }
      catch (e) { if (/401|403/.test(e.message)) { toast("Discogs didn’t accept the token, so covers are off."); live.token = ""; } }
      setCover(rid, url);
    }
    coverRunning = false;
  }

  // --- Building the graph ---------------------------------------------------
  // explored: the players you follow, in the order you added them.
  // Start from ?p=<Discogs artist id>, else where you left off, else Ben Allison.
  // Links: ?p=Aaron-Parks.307960,Eric-Dolphy.11220 (name for people, id for
  // the page; a bare name or a bare id works too). Else where you left off,
  // else Ben Allison.
  const START = 327519;
  const saved = store.get("jh:explored");
  const fromUrl = (params.get("p") || "").split(",").map((t) => decodeURIComponent(t).trim()).filter(Boolean);
  // ?new (the Players link in the header) opens the empty page with the start card.
  const fresh = params.has("new") && !fromUrl.length;
  let explored = fromUrl.length || fresh ? [] : Array.isArray(saved) ? saved.slice(0, 30) : [START];
  const slug = (name) => cleanName(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  function syncUrl() {
    const q = explored.map((id) => `${slug(artists.get(id) ? artists.get(id).name : "")}.${id}`).join(",");
    const parts = [q && `p=${q}`, timeline && "view=timeline"].filter(Boolean);
    try { history.replaceState(null, "", parts.length ? `?${parts.join("&")}` : location.pathname); } catch {}
  }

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
    return { key: "r" + (rel.master ? "m" + rel.master : rel.id), id: rel.id, title, artist, year: rel.year, thumb: rel.thumb, pop: rel.pop || 1, more: rel.more || 0, sprite: rel.sprite || null, labels: rel.labels || [], formats: rel.formats || [], leaders: leaders.map((a) => a.id), people: [...per.values()] };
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
    store.set("jh:explored", explored);
    syncUrl();
  }

  // --- Layout ---------------------------------------------------------------
  let yearDomain = [1990, 2020], vertical = false, landmarks = new Set();
  let yearCum = [0, 1], yearSpan = 1000;
  // Free layout unless the link asks for the timeline. (Not remembered between
  // visits any more: an old saved setting kept phones stuck on decade bands.)
  let timeline = new URLSearchParams(location.search).get("view") === "timeline";
  try { localStorage.removeItem("jh:timeline"); } catch {}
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
      // Pull harder along the short side so the cloud takes the stage's shape
      // instead of a round ball in a wide (or tall) box.
      const b = freeBox(), a = Math.max(0.5, Math.min(2.2, (b.x1 - b.x0) / Math.max(1, b.y1 - b.y0)));
      sim.force("x", d3.forceX(0).strength(0.05 / Math.sqrt(a)));
      sim.force("y", d3.forceY(0).strength(0.05 * Math.sqrt(a)));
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
  const side = $("side"), rail = $("rail"), coversEl = $("covers"), caption = $("caption"), railTitle = $("rail-title");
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
  let userMoved = false;
  sim.on("end", () => { if (!userMoved && nodes.length) fitNodes(nodes, 500); });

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
    const tie = (l) => l.source.explored && l.target.explored;
    const w = (x) => x / Math.sqrt(k);
    if (soloGroup) {
      stroke(dim, "rgba(200,200,210,0.04)", w(0.5));
      stroke(lit.filter((l) => l.weight === 1), "rgba(225,225,232,0.4)", w(0.8));
      stroke(lit.filter((l) => l.weight > 1), "rgba(240,240,245,0.6)", w(1.8));
    } else {
      // Selecting someone doesn't change the graph: the panel tells their
      // story, and the web keeps telling everyone else's.
      stroke(links.filter((l) => l.weight === 1 && !tie(l)), "rgba(190,190,200,0.16)", w(0.6));
      stroke(links.filter((l) => l.weight > 1 && !tie(l)), "rgba(210,210,220,0.3)", w(1.1));
      // Lines between the players you follow always stay dark.
      for (const l of links) if (tie(l)) stroke([l], "rgba(244,244,242,0.8)", w(Math.min(6, 1 + l.weight * 0.6)));
    }

    // Viewport in graph units, to skip drawing what's off screen.
    const [vx0, vy0] = transform.invert([0, 0]), [vx1, vy1] = transform.invert([width, height]);
    const visible = (n, r) => n.x + r > vx0 && n.x - r < vx1 && n.y + r > vy0 && n.y - r < vy1;

    for (const n of nodes) {
      if (n.kind !== "person") continue;
      const r = radius(n);
      if (!visible(n, r + 4)) continue;
      ctx.globalAlpha = soloGroup ? (on(n) ? 1 : 0.12) : 1;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = n.group.color; ctx.fill();
      ctx.lineWidth = 1.1 / k; ctx.strokeStyle = FLOOR; ctx.stroke();
      if (n.explored) {
        ctx.beginPath(); ctx.arc(n.x, n.y, r + 2 / k, 0, 2 * Math.PI);
        ctx.lineWidth = 2 / k; ctx.strokeStyle = INK; ctx.stroke();
      }
      if (n === selected || n === hovered) {
        ctx.beginPath(); ctx.arc(n.x, n.y, r + (n.explored ? 4.5 : 2.5) / k, 0, 2 * Math.PI);
        ctx.lineWidth = (n === selected ? 2 : 1.2) / k; ctx.strokeStyle = INK; ctx.stroke();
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
    {
      for (const n of nodes) {
        if (!groupOn(n)) continue;
        if (n === selected || n.kind === "person" && (n.explored || landmarks.has(n.id) || (k > 1.8 && n.n > 1) || k > 3.2)) want.push(n);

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
      ctx.lineWidth = 3 / k; ctx.strokeStyle = "rgba(21,18,15,0.9)"; ctx.strokeText(short, n.x, y);
      ctx.fillStyle = isAlbum ? "#cfc6b8" : n.explored ? INK : "#e2dbcf"; ctx.fillText(short, n.x, y);
    }
  }

  // Decade bands behind the graph, names pinned to the screen edge.
  function drawDecades() {
    if (!timeline) return;
    const d0 = Math.floor(yearDomain[0] / 10) * 10, d1 = Math.ceil((yearDomain[1] + 1) / 10) * 10;
    for (let d = d0; d < d1; d += 10) {
      if ((d / 10) % 2) continue;
      const a = along(d), b = along(d + 10);
      ctx.fillStyle = "rgba(255,255,255,0.035)";
      vertical ? ctx.fillRect(-1e4, a, 2e4, b - a) : ctx.fillRect(a, -1e4, b - a, 2e4);
    }
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 11px Inter, sans-serif"; ctx.fillStyle = "rgba(230,230,236,0.4)"; ctx.textBaseline = "top"; ctx.textAlign = "left";
    const box = freeBox();
    for (let d = d0; d < d1; d += 10) {
      const s0 = vertical ? transform.applyY(along(d)) : transform.applyX(along(d));
      const s1 = vertical ? transform.applyY(along(d + 10)) : transform.applyX(along(d + 10));
      const lim = vertical ? box.y1 : box.x1;
      if (s1 < 0 || s0 > lim || s1 - s0 < 40) continue;
      const t = `${d}s`;
      if (vertical) { const y = Math.max(s0 + 6, 6); if (y + 14 < Math.min(s1, lim)) ctx.fillText(t, 10, y); }
      else { const x = Math.max(s0 + 8, 8); if (x + 40 < Math.min(s1, lim)) ctx.fillText(t, x, box.y0 + 8); }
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

  const zoom = d3.zoom().scaleExtent([0.12, 8]).on("zoom", (e) => { transform = e.transform; if (e.sourceEvent) userMoved = true; requestDraw(); });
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

  // Back: each card remembers the one it was opened from.
  let backStack = [];
  const cardName = (n) => (n.kind === "album" ? n.album.title : n.person.name);
  function select(n, { fit = true, back = false } = {}) {
    if (!back && selected && selected !== n) backStack.push(selected);
    if (backStack.length > 30) backStack.shift();
    selected = n;
    computeFocus();
    markTrail();
    renderPanel();
    renderRail();
    if (fit) requestAnimationFrame(() => {
      if (selected !== n) return;
      // The graph doesn't change on a selection, so only pan (never zoom)
      // when the player, or a record's lineup, is out of view.
      const list = nodes.filter((m) => m.kind === "person" && focus.has(m.id) && (m === n || n.kind === "album"));
      if (!list.every(inView)) panTo(list, 650);
    });
    requestDraw();
  }
  function clearSelection() {
    selected = null; backStack = []; computeFocus(); markTrail(); panel.hidden = true; renderRail(); requestDraw();
  }
  function goBack() {
    let prev;
    while ((prev = backStack.pop()) && !nodes.includes(prev));
    if (prev) select(prev, { back: true }); else clearSelection();
  }
  function markTrail() {
    $("trail").querySelectorAll(".tchip").forEach((li) => li.classList.toggle("on", !!selected && selected.id === "p" + li.querySelector(".tname").dataset.id));
  }

  function freeBox() {
    // Desktop: the side column sits beside the stage. Phone: it is a bottom
    // sheet over the stage.
    const phone = window.innerWidth <= 720;
    const bottom = phone ? side.offsetHeight : 0;
    const top = phone ? 0 : Math.min(80, $("legend").offsetHeight + 6);
    return { x0: 0, y0: top, x1: width, y1: Math.max(120, height - bottom) };
  }
  function fitNodes(list, duration = 650, center = null) {
    list = list.filter(Boolean);
    if (!list.length) return;
    const b = freeBox(), pad = width < 720 ? 18 : 28;
    let [x0, x1] = d3.extent(list, (n) => n.x), [y0, y1] = d3.extent(list, (n) => n.y);
    if (center) {
      const dx = Math.max(center.x - x0, x1 - center.x), dy = Math.max(center.y - y0, y1 - center.y);
      [x0, x1, y0, y1] = [center.x - dx, center.x + dx, center.y - dy, center.y + dy];
    }
    let k = Math.max(0.15, Math.min(2.2, Math.min((b.x1 - b.x0 - pad * 2) / (x1 - x0 || 1), (b.y1 - b.y0 - pad * 2) / (y1 - y0 || 1))));
    // A phone can't fit a busy player's whole circle legibly: stay close
    // enough on them to read names and tap dots; pan for the rest.
    if (center && width < 720) k = Math.max(k, 0.85);
    const t = d3.zoomIdentity.translate((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    const sel = d3.select(canvas);
    (duration ? sel.transition().duration(duration) : sel).call(zoom.transform, t);
  }
  const zoomToFit = (d = 0) => fitNodes(nodes, d);
  function panTo(list, duration) {
    if (!list.length) return;
    const b = freeBox(), cx = d3.mean(list, (n) => n.x), cy = d3.mean(list, (n) => n.y), k = transform.k;
    const t = d3.zoomIdentity.translate((b.x0 + b.x1) / 2 - cx * k, (b.y0 + b.y1) / 2 - cy * k).scale(k);
    d3.select(canvas).transition().duration(duration).call(zoom.transform, t);
  }
  function inView(n) {
    const b = freeBox(), [x, y] = transform.apply([n.x, n.y]);
    return x > b.x0 + 20 && x < b.x1 - 20 && y > b.y0 + 20 && y < b.y1 - 20;
  }

  // --- Pulling in a player ------------------------------------------------------
  async function expand(id) {
    if (explored.includes(id) || busy) return;
    busy = { id };
    renderPanel();
    let a;
    try { a = await loadPlayer(id); } catch (e) { a = undefined; toast(`Couldn’t load their records (${e.message}).`); }
    busy = null;
    const name = info.has(id) ? cleanName(info.get(id)[0]) : "This player";
    if (!a) { if (a === null) toast(`${name} is only on one record in the index.`); renderPanel(); return; }
    const before = new Set(albums.keys());
    const metBefore = new Set([...albums.values()].filter((x) => x.met.length > 1).map((x) => x.key));
    explored.push(id);
    rebuild();
    loadSim(false);
    const added = [...albums.keys()].filter((k) => !before.has(k)).length;
    const meets = [...albums.values()].filter((x) => x.met.length > 1 && x.met.includes(id) && !metBefore.has(x.key)).length;
    toast(`${name}: ${added} new record${added === 1 ? "" : "s"}${meets ? `, ${meets} shared with players you follow` : ""}.`);
    renderTrail(); renderLegend();
    const n = nodeCache.get("p" + id);
    select(n, { fit: false });
    setTimeout(() => { if (selected === n && !inView(n)) panTo([n], 700); }, 900);
  }
  // Empty the graph and show the start card.
  function startOver() {
    if (busy) return;
    explored = [];
    rebuild(); loadSim(false); clearSelection(); renderTrail(); renderLegend(); renderRail();
  }
  // The start card: one place to begin a graph, by name or by the dice. It
  // floats over the graph from "Start over" and sits in the middle of an empty page.
  const startEl = $("start"), startQ = $("start-q");
  function showStart() {
    startEl.hidden = false;
    $("start-close").hidden = !explored.length;
    if (window.innerWidth > 720) setTimeout(() => startQ.focus(), 30);
  }
  function hideStart() {
    if (!explored.length) return;
    startEl.hidden = true; startQ.value = ""; $("start-suggest").hidden = true;
  }
  async function startFrom(pid) {
    if (busy) return;
    explored = [];
    rebuild(); clearSelection(); userMoved = false;
    startEl.hidden = true; startQ.value = "";
    await expand(pid);
    setTimeout(() => zoomToFit(700), 1100);
  }
  // Surprise me: a random player. Each player has a fame percentile among
  // those who debuted around the same time; the slider sets how far up that
  // scale to look, from deep cuts (around the 50th) to Ken Burns (the top
  // 0.3%), and a player is drawn evenly from there, so decades with more
  // players come up more often.
  let luckyData = null;
  let depth = store.get("jh:depth"); if (typeof depth !== "number") depth = 0.5;
  async function lucky() {
    if (busy) return;
    try { luckyData = luckyData || (await getJSON("lucky.json")); } catch { return toast("Couldn’t load the lucky list."); }
    const bins = luckyData.bins, B = bins.length;
    const tail = Math.exp(Math.log(0.5) + depth * (Math.log(0.003) - Math.log(0.5)));
    const g = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    let bin = Math.min(B - 1, Math.max(0, Math.floor((1 - tail * Math.exp(0.5 * g)) * B)));
    while (!bins[bin].length && bin > 0) bin--;
    await startFrom(bins[bin][Math.floor(Math.random() * bins[bin].length)]);
  }
  const depthEl = $("depth");
  depthEl.value = Math.round(depth * 100);
  depthEl.addEventListener("input", () => { depth = depthEl.value / 100; store.set("jh:depth", depth); });
  startEl.addEventListener("pointerdown", (e) => { if (e.target === startEl) hideStart(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !startEl.hidden) hideStart(); });
  // Drop one followed player from the graph (any of them, not just the last).
  function removeFollowed(id) {
    if (busy || !explored.includes(id)) return;
    if (explored.length === 1) { const name = artists.get(id).name; startOver(); return toast(`Removed ${cleanName(name)}.`); }
    explored = explored.filter((x) => x !== id);
    rebuild(); loadSim(false);
    if (selected && !nodes.includes(selected)) clearSelection();
    else if (selected) { computeFocus(); renderPanel(); renderRail(); }
    else renderRail();
    renderTrail(); renderLegend();
    toast(`Removed ${cleanName(artists.get(id).name)}.`);
  }

  function unexpandLast() {
    if (explored.length < 2 || busy) return;
    const id = explored.pop();
    rebuild(); loadSim(false);
    if (selected && !nodes.includes(selected)) clearSelection();
    else if (selected) { computeFocus(); renderPanel(); renderRail(); }
    else renderRail();
    renderTrail(); renderLegend();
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
  // Listening: a search for leader + title (no API). On a phone the Spotify
  // button goes straight to the app (spotify: link); the web search is the
  // fallback on computers and sits in the small links on phones.
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const listenQ = (al) => `${al.artist.split(/,|&| and /)[0].trim()} ${al.title.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")}`.replace(/\s+/g, " ").trim();
  const spotifyWeb = (al) => `https://open.spotify.com/search/${encodeURIComponent(listenQ(al))}`;
  const spotifyUrl = (al) => (touch ? `spotify:search:${encodeURIComponent(listenQ(al))}` : spotifyWeb(al));
  // The official Spotify icon (Spotify design guidelines: unaltered, green on black or white, at least 21px).
  const SPOTIFY_ICON = `<svg class="sp" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1ed760" d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>`;
  const listen = (al) => {
    const q = encodeURIComponent(listenQ(al));
    return `<div class="listen-row"><a class="spotify-btn" href="${esc(spotifyUrl(al))}" ${touch ? "" : 'target="_blank" rel="noopener"'}>${SPOTIFY_ICON}Play on Spotify</a>
      <p class="listen">${touch ? `<a href="${esc(spotifyWeb(al))}" target="_blank" rel="noopener">Spotify web</a> · ` : ""}<a href="https://music.apple.com/us/search?term=${q}" target="_blank" rel="noopener">Apple Music</a> · <a href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">YouTube</a> · <a href="https://www.discogs.com/release/${al.id}" target="_blank" rel="noopener">Discogs</a></p></div>`;
  };
  function coverHTML(al, cls = "") {
    const lead = al.leaders.map((id) => nodeCache.get("p" + id)).find(Boolean);
    const c = lead ? lead.group.color : "#555";
    const ph = `<span class="ph" style="--c:${c}"><span class="ph-t">${esc(al.title)}</span><span class="ph-a">${esc(al.artist)}</span></span>`;
    wantCover(al.id, false);
    return `<span class="art ${cls}" data-rid="${al.id}">${ph}${al.thumb ? `<img src="${esc(al.thumb)}" alt="" loading="lazy" data-err="rm">` : ""}</span>`;
  }
  const sortAlbums = (list) => list.sort((a, b) => b.met.length - a.met.length || b.pop - a.pop || (b.year || 0) - (a.year || 0));

  let shownInPanel = null;
  function renderPanel() {
    const n = selected;
    if (!n) { panel.hidden = true; return; }
    panel.classList.toggle("no-mosaic", n.kind === "person");
    if (n.kind === "album") {
      const al = n.album;
      const ps = [...al.people].sort((a, b) => b.leader - a.leader || a.trackOnly - b.trackOnly);
      panelBody.innerHTML = `
        <div class="hero">${coverHTML(al)}</div>
        <h2>${esc(al.title)}</h2>
        <p class="role">${esc(al.artist)} · ${al.year || "year unknown"}${al.pop > 1 ? ` · ${al.pop} editions on Discogs` : ""}</p>
        ${al.met.length > 1 ? `<p class="meet-note"><b>${al.met.length} players you follow</b> are on this record: ${al.met.map((id) => esc(people.get(id).name)).join(", ")}.</p>` : ""}
        ${listen(al)}
        <h3>Lineup · tap a name to follow</h3>
        <ul class="lineup">${ps.map((p) => {
          const m = nodeCache.get("p" + p.id);
          const ex = explored.includes(p.id);
          return `<li><button type="button" class="who" data-id="${p.id}"><span class="swatch" style="background:${m.group.color}"></span><span class="nm">${esc(p.name)}</span><span class="in">${esc(p.inst.slice(0, 3).join(", ") || (p.leader ? "leader" : ""))}${p.trackOnly ? " (some tracks)" : ""}</span></button>${ex ? `<span class="tag">FOLLOWING</span>` : `<span class="n">${m.n > 1 ? `on ${m.n}` : ""}</span>`}</li>`;
        }).join("")}${al.more ? `<li class="more-row">and ${al.more} more on the record</li>` : ""}</ul>`;
      wantCover(al.id, true);
    } else {
      const m = n.person, id = m.id, ex = explored.includes(id);
      const al = sortAlbums([...m.albums]);
      const mates = new Map();
      m.albums.forEach((a) => a.people.forEach((p) => p.id !== id && mates.set(p.id, (mates.get(p.id) || 0) + 1)));
      const top = [...mates.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
      const art = artists.get(id);
      let action;
      if (ex) action = `<p class="state">Following · ${art.releases.length} record${art.releases.length === 1 ? "" : "s"}  pulled in${art.total > art.releases.length ? ` of their ${art.total.toLocaleString()} (the ones they led first, then the most reissued)` : ""}.${explored[0] === id ? "" : ` <button type="button" class="linkish dark" id="unfollow">Undo</button>`}</p>`;
      else if (busy && busy.id === id) action = `<div class="busy"><div class="busy-bar"><i></i></div><p class="busy-t">Loading their records…</p></div>`;
      else if (!canExpand(id)) action = `<p class="state muted">This is their only record in the Discogs jazz index.</p>`;
      else action = `<button type="button" class="pull" id="pull"${busy ? " disabled" : ""}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>Pull in their records</button><p class="state muted">${recordsOf(id).toLocaleString()} records in the index${recordsOf(id) > 120 ? "; adds 120 (the ones they led first, then the most reissued)" : ""}.</p>`;
      panelBody.innerHTML = `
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
          <li class="rec"><button class="album" type="button" data-key="${esc(a.key)}">
            ${coverHTML(a, "thumb")}<span class="txt"><span class="t">${esc(a.title)}</span>${a.met.length > 1 ? `<span class="tag">${a.met.length} YOU FOLLOW</span>` : ""}<br>
            <span class="a">${esc(a.artist)} · ${a.year || "?"}</span></span>
          </button><a class="sp-mini" href="${esc(spotifyUrl(a))}" ${touch ? "" : 'target="_blank" rel="noopener"'} aria-label="Play ${esc(a.title)} on Spotify" title="Play on Spotify">${SPOTIFY_ICON}</a></li>`).join("")}</ul>
        <h3>Played with</h3>
        <div class="chips">${top.map(([pid, w]) => { const c = nodeCache.get("p" + pid); return `
          <button class="chip${explored.includes(pid) ? " following" : ""}" type="button" data-id="${pid}"><span class="swatch" style="background:${c.group.color}"></span>${esc(c.person.name)}${w > 1 ? ` <span class="x">×${w}</span>` : ""}</button>`; }).join("")}
          ${mates.size > 30 ? `<span class="more">and ${mates.size - 30} more</span>` : ""}</div>`;
      const pull = $("pull");
      if (pull) pull.addEventListener("click", () => expand(id));
      const un = $("unfollow");
      if (un) un.addEventListener("click", () => removeFollowed(id));
    }
    // A new card starts scrolled to the top; on a phone a lowered sheet comes
    // up to half height so the card can be read.
    if (panel.hidden || shownInPanel !== n) { panel.scrollTop = 0; panelBody.scrollTop = 0; if (side.dataset.size === "peek") setSize("half"); }
    const prev = backStack[backStack.length - 1];
    $("back-lbl").textContent = prev ? cardName(prev) : "All records";
    shownInPanel = n;
    panel.hidden = false;
    panelBody.querySelectorAll(".album").forEach((b) => b.addEventListener("click", () => select(nodeCache.get(b.dataset.key))));
    panelBody.querySelectorAll(".chip, .who").forEach((b) => b.addEventListener("click", () => select(nodeCache.get("p" + b.dataset.id))));
  }

  // --- Shelf --------------------------------------------------------------------
  let railList = [];
  function renderRail() {
    railList = [...albums.values()];
    if (sortBy === "met") sortAlbums(railList); else railList.sort((a, b) => (a.year || 9999) - (b.year || 9999));
    const shared = railList.filter((a) => a.met.length > 1).length;
    railTitle.innerHTML = `Records · <b>${railList.length}</b>${shared ? ` · ${shared} shared` : ""}`;
    $("sort").textContent = sortBy === "met" ? "By year" : "Most shared";
    coversEl.classList.toggle("crate", crate);
    renderGlow();
    if (crate) {
      // The crate: covers in a bin, with divider cards like a record shop.
      const sp = (a) => `<a class="sp-mini" href="${esc(spotifyUrl(a))}" ${touch ? "" : 'target="_blank" rel="noopener"'} aria-label="Play ${esc(a.title)} on Spotify" title="Play on Spotify">${SPOTIFY_ICON}</a>`;
      const tile = (a) => `<div class="tile"><button type="button" class="cover" data-key="${esc(a.key)}">${coverHTML(a, "tileart")}${a.met.length > 1 ? `<span class="meet" title="${a.met.length} players you follow">${a.met.length}</span>` : ""}<span class="t">${esc(a.title)}</span><span class="a">${esc(a.artist)} · ${a.year || "?"}</span></button>${sp(a)}</div>`;
      const groups = [];
      for (const a of railList) {
        const label = sortBy === "met" ? (a.met.length > 1 ? "Where your players meet" : explored.length > 1 ? "The rest of the bin" : "In the bin") : a.year ? `${Math.floor(a.year / 10) * 10}s` : "Year unknown";
        if (!groups.length || groups[groups.length - 1][0] !== label) groups.push([label, []]);
        groups[groups.length - 1][1].push(a);
      }
      coversEl.innerHTML = groups.map(([label, list]) => `<div class="divider"><span>${esc(label)}</span><i>${list.length}</i></div><div class="bin">${list.map(tile).join("")}</div>`).join("");
      coversEl.querySelectorAll(".cover").forEach((b) => b.addEventListener("click", () => select(nodeCache.get(b.dataset.key))));
      updateRailState();
      return;
    }
    coversEl.innerHTML = railList.map((a) => `
      <div class="row"><button type="button" class="cover" data-key="${esc(a.key)}">
        ${coverHTML(a, "rowart")}<span class="txt"><span class="t">${esc(a.title)}</span><span class="a">${esc(a.artist)} · ${a.year || "?"}</span></span>${a.met.length > 1 ? `<span class="meet" title="${a.met.length} players you follow">${a.met.length}</span>` : ""}
      </button><a class="sp-mini" href="${esc(spotifyUrl(a))}" ${touch ? "" : 'target="_blank" rel="noopener"'} aria-label="Play ${esc(a.title)} on Spotify" title="Play on Spotify">${SPOTIFY_ICON}</a></div>`).join("");
    coversEl.querySelectorAll(".cover").forEach((b) => b.addEventListener("click", () => select(nodeCache.get(b.dataset.key))));
    updateRailState();
  }
  function updateRailState() {
    const cur = selected && selected.kind === "album" ? selected.album.key : null;
    coversEl.classList.toggle("has-current", !!cur);
    coversEl.querySelectorAll(".cover").forEach((b) => {
      const isCur = b.dataset.key === cur;
      b.setAttribute("aria-current", String(isCur));
      if (isCur) b.scrollIntoView({ block: "nearest" });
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
    timeline = !timeline; setLayoutLabel(); syncUrl();
    orient(); sim.alpha(0.8).restart();
    setTimeout(() => zoomToFit(700), 1300);
  });
  let crate = store.get("jh:crate") !== false;
  const viewBtn = $("view");
  const setViewBtn = () => { viewBtn.setAttribute("aria-pressed", String(crate)); viewBtn.setAttribute("aria-label", crate ? "Show as a list" : "Show as a crate of covers"); };
  setViewBtn();
  viewBtn.addEventListener("click", () => { crate = !crate; store.set("jh:crate", crate); setViewBtn(); renderRail(); coversEl.scrollTop = 0; });
  // A soft wash of the top records' covers behind the graph: the shop's
  // light, not a picture. Placeholders tint it by instrument until covers load.
  const glowEl = $("glow");
  let glowKeys = "";
  function renderGlow() {
    const top = [...albums.values()].sort((a, b) => b.met.length - a.met.length || b.pop - a.pop).slice(0, 4);
    const keys = top.map((a) => a.key).join("|");
    if (keys === glowKeys) return;
    glowKeys = keys;
    glowEl.innerHTML = top.map((a, i) => `<span class="g g${i}">${coverHTML(a)}</span>`).join("");
  }
  $("sort").addEventListener("click", () => { sortBy = sortBy === "met" ? "year" : "met"; renderRail(); coversEl.scrollTop = 0; });
  window.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "Escape") { if (!about.hidden) about.hidden = true; else if (selected) goBack(); }
  });

  // --- Header: trail, legend, search ------------------------------------------
  function renderTrail() {
    $("trail").innerHTML = explored.map((id) => {
      const n = nodeCache.get("p" + id);
      const name = esc(artists.get(id).name.replace(/\s*\(\d+\)$/, ""));
      const on = selected && selected.id === "p" + id ? " on" : "";
      return `<li class="tchip${on}"><button type="button" class="tname" data-id="${id}"><span class="swatch" style="background:${n ? n.group.color : "#999"}"></span>${name}</button><button type="button" class="tx" data-id="${id}" aria-label="Remove ${name}" title="Remove ${name}">×</button></li>`;
    }).join("");
    $("new-graph").hidden = !explored.length;
    document.querySelector(".viz-root").classList.toggle("is-empty", !explored.length);
    if (!explored.length) showStart();
    $("trail").querySelectorAll(".tname").forEach((b) => b.addEventListener("click", () => { const n = nodeCache.get("p" + b.dataset.id); if (!n || !nodes.includes(n)) return; if (selected === n) clearSelection(); else select(n); }));
    $("trail").querySelectorAll(".tx").forEach((b) => b.addEventListener("click", () => removeFollowed(+b.dataset.id)));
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
  // Search anyone in the index: buckets keyed by the first two letters of a word.
  const sugg = $("suggest");
  const bucketCache = new Map();
  const loadBucket = (k) => { if (!bucketCache.has(k)) bucketCache.set(k, getJSON(`s/${k}.json`).catch(() => [])); return bucketCache.get(k); };
  const normName = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  // A name box with suggestions. The header one adds players (or jumps to a
  // record); the start card's one starts a fresh graph from a player.
  function nameSearch(input, list, onPick, withRecords) {
    let timer = 0, seq = 0, shown = [];
    input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 140); });
    async function run() {
      const q = normName(input.value), my = ++seq;
      const words = q.split(" ").filter((w) => w.length >= 2);
      if (!words.length) { list.hidden = true; return; }
      const bucket = await loadBucket(words[0].slice(0, 2));
      if (my !== seq) return;
      const hits = bucket.filter(([, nm]) => { const t = normName(nm).split(" "); return words.every((w) => t.some((x) => x.startsWith(w))); }).slice(0, 8);
      const recs = withRecords && q.length > 2 ? [...albums.values()].filter((x) => normName(x.title).includes(q)).slice(0, 3) : [];
      shown = hits;
      list.innerHTML = hits.map(([pid, nm, n]) => `<li><button type="button" data-pid="${pid}"><span class="nm">${esc(nm.replace(/\s*\(\d+\)$/, ""))}</span><span class="muted">${withRecords && explored.includes(pid) ? "following" : withRecords && people.has(pid) ? "in the graph" : `${n} records`}</span></button></li>`).join("")
        + recs.map((x) => `<li><button type="button" data-key="${esc(x.key)}"><span class="nm"><i>${esc(x.title)}</i></span><span class="muted">${esc(x.artist)}</span></button></li>`).join("");
      list.hidden = !(hits.length || recs.length);
      list.querySelectorAll("button").forEach((b) => b.addEventListener("pointerdown", (e) => { e.preventDefault(); done(b.dataset.pid ? +b.dataset.pid : null, b.dataset.key); }));
    }
    function done(pid, key) { list.hidden = true; input.value = ""; input.blur(); onPick(pid, key); }
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && shown.length) { e.preventDefault(); done(shown[0][0]); }
      else if (e.key === "Escape") list.hidden = true;
    });
    input.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 150));
  }
  nameSearch(search, sugg, (pid, key) => {
    if (key) return select(nodeCache.get(key));
    const n = nodeCache.get("p" + pid);
    if (n && nodes.includes(n)) select(n);
    else expand(pid);
  }, true);
  nameSearch(startQ, $("start-suggest"), (pid) => startFrom(pid), false);

  $("undo").addEventListener("click", unexpandLast);
  $("close").addEventListener("click", goBack);
  const about = $("about");
  $("about-btn").addEventListener("click", () => { about.hidden = false; $("about-close").focus(); });
  $("about-close").addEventListener("click", () => (about.hidden = true));
  about.addEventListener("click", (e) => { if (e.target === about) about.hidden = true; });
  $("source-note").textContent = `Records and credits come from the ${meta.source}: ${meta.records.toLocaleString()} records tagged jazz, and ${meta.players.toLocaleString()} players on two or more of them whom you can follow. Each player brings up to 120 records (the ones they led first, then the most reissued), and each lineup shows its leaders plus up to 8 sidemen.`;
  $("token").value = live.token;
  $("token-form").addEventListener("submit", (e) => {
    e.preventDefault();
    live.token = $("token").value.trim();
    try { live.token ? sessionStorage.setItem("jh:token", live.token) : sessionStorage.removeItem("jh:token"); } catch {}
    toast(live.token ? "Token kept for this tab only. Covers will fill in as you look." : "Token cleared.");
    if (live.token) renderRail();
  });

  // Phone: the side column is a bottom sheet that is always there, at one of
  // three heights. Drag the grip (or the list's title, or a card's name) up or
  // down a step; tapping the grip steps up, and from full back to half.
  // It never closes: the lowest step still shows the list's title.
  const SIZES = ["peek", "half", "full"];
  function setSize(sz) {
    if (side.dataset.size === sz) return;
    side.dataset.size = sz;
    if (selected) setTimeout(() => {
      if (!selected) return;
      const n = selected.kind === "person" ? selected : null;
      if (n && !inView(n)) panTo([n], 400);
    }, 280);
  }
  {
    let y0 = null;
    const grip = (e) => e.target.closest(".grip, .rail-head, .panel h2");
    side.addEventListener("pointerdown", (e) => { if (window.innerWidth <= 720 && grip(e) && !e.target.closest("button, a")) y0 = e.clientY; });
    side.addEventListener("pointerup", (e) => {
      if (y0 === null) return;
      const dy = e.clientY - y0; y0 = null;
      const i = SIZES.indexOf(side.dataset.size);
      if (dy < -24) setSize(SIZES[Math.min(2, i + 1)]);
      else if (dy > 24) setSize(SIZES[Math.max(0, i - 1)]);
      else if (e.target.closest(".grip")) setSize(i === 2 ? "half" : SIZES[i + 1]);
    });
    side.addEventListener("pointercancel", () => (y0 = null));
  }
  if (window.innerWidth <= 720) search.placeholder = "Any player";
  if (touch) $("hint").textContent = "Pinch to zoom · drag to pan · tap a player";

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // --- Start ------------------------------------------------------------------
  try {
    const got = await Promise.all(explored.map((id) => loadPlayer(id).catch(() => null)));
    explored = explored.filter((id, i) => got[i]);
    // Players named in the link: an id after the last dot (or a bare id) wins, else the best name match.
    for (const t of fromUrl) {
      let id = Number((t.match(/(?:^|\.)(\d+)$/) || [])[1]);
      if (!id) {
        const words = normName(t.replace(/[-_+]/g, " ")).split(" ").filter((w) => w.length >= 2);
        if (!words.length) continue;
        const list = await loadBucket(words[0].slice(0, 2));
        const hit = list.find(([, nm]) => normName(nm) === words.join(" ")) || list.find(([, nm]) => { const x = normName(nm).split(" "); return words.every((w) => x.some((y) => y.startsWith(w))); });
        id = hit && hit[0];
      }
      if (id && !explored.includes(id) && (await loadPlayer(id).catch(() => null))) explored.push(id);
    }
    if (!explored.length && !fromUrl.length && !fresh && !Array.isArray(saved)) { explored = [START]; if (!(await loadPlayer(START))) throw new Error("no start"); }
  } catch (e) { caption.textContent = "Couldn’t load the starting player."; return; }
  rebuild();
  resize();
  loadSim(true);
  renderTrail(); renderLegend(); renderRail();
  $("new-graph").addEventListener("click", showStart);
  $("start-close").addEventListener("click", hideStart);
  $("surprise").addEventListener("click", lucky);
  // A few doors in, across the eras, for an empty page.
  const PICKS = [[59405, "Mary Lou Williams"], [145256, "Thelonious Monk"], [200815, "Charles Mingus"], [29977, "Art Blakey"], [95088, "Ron Carter"], [255882, "Paul Motian"], [327519, "Ben Allison"], [530402, "Mary Halvorson"], [325243, "Ambrose Akinmusire"]];
  if (window.fillWall) fillWall($("wall"));
  $("picks").innerHTML = PICKS.map(([id, nm]) => `<li><button type="button" data-pid="${id}">${esc(nm)}</button></li>`).join("");
  $("picks").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => startFrom(+b.dataset.pid)));
  $("copy-link").addEventListener("click", async () => {
    syncUrl();
    try { await navigator.clipboard.writeText(location.href); toast("Link copied. It opens this graph with the same players."); }
    catch { toast(location.href); }
  });
  // Fetch covers for the part of the shelf in view.
  let shelfT = 0;
  coversEl.addEventListener("scroll", () => {
    clearTimeout(shelfT);
    shelfT = setTimeout(() => {
      const r = coversEl.getBoundingClientRect();
      coversEl.querySelectorAll(".art[data-rid]").forEach((el) => { const b = el.getBoundingClientRect(); if (b.bottom > r.top && b.top < r.bottom) wantCover(+el.dataset.rid, true); });
    }, 200);
  }, { passive: true });
  zoomToFit();
  window.addEventListener("resize", () => {
    resize();
    const was = vertical; orient();
    if (was !== vertical) { sim.alpha(0.7).restart(); setTimeout(() => zoomToFit(600), 1200); }
  });
  // The stage changes size when the record column comes and goes (empty page).
  if (window.ResizeObserver) new ResizeObserver(() => { if (stage.getBoundingClientRect().width !== width) resize(); }).observe(stage);
  if (document.fonts) document.fonts.ready.then(requestDraw);
  canvas.addEventListener("pointerdown", () => ($("hint").style.opacity = 0), { once: true });
})();
