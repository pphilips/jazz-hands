/* Jazz Hands, record to record: pull one record, see who played on it, and
 * hop to the records that share the most players with it.
 *
 * Same data as the Universe's visiting stars: the Discogs dump split into
 * per-player files, so a record's neighbours are a handful of static fetches
 * (one per player on it). Covers come from MusicBrainz/Cover Art Archive and
 * Deezer, cached in this browser alongside the graph's.
 */
(async function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  const cleanName = (n) => String(n || "").replace(/\s*\(\d+\)$/, "").replace(/\*$/, "").trim();
  const VARIOUS = 194;
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  };

  // --- Data -------------------------------------------------------------------
  const params = new URLSearchParams(location.search);
  const DATA = params.get("data") === "live" || /(^|\.)githack\.com$/.test(location.hostname) ? "https://pphilips.github.io/jazz-hands/data/dump/" : "data/dump/";
  // The deploy stores these files gzipped (path + ".gz") to stay under the
  // Pages size cap; unpack them here. Falls back to plain .json (local builds,
  // or a deployed site from before the switch) and remembers which one worked.
  let gz = null;
  const unpack = async (r) => {
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf[0] !== 0x1f || buf[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(buf)); // already unpacked in transit
    return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
  };
  const getJSON = async (path) => {
    if (gz !== false) {
      const r = await fetch(DATA + path + ".gz");
      if (r.ok) { gz = true; return unpack(r); }
      if (gz === true || r.status !== 404) throw new Error(`${path}.gz: ${r.status}`);
      gz = false;
    }
    const r = await fetch(DATA + path);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  };
  let meta, ROLES;
  try { [meta, ROLES] = await Promise.all([getJSON("meta.json"), getJSON("roles.json")]); }
  catch { $("main").innerHTML = `<p class="oops">Couldn’t load the record index.</p>`; return; }

  const recs = new Map();     // rid -> { id, title, year, pop, more, lineup: [[pid, lead, ...roles]], master }
  const names = new Map();    // pid -> [name, records in the index]
  const byPlayer = new Map(); // pid -> [rid] (up to 120: led first, then most reissued)
  const shards = new Map();
  const loadShard = (i) => {
    if (!shards.has(i)) shards.set(i, getJSON(`p/${i}.json`).catch((e) => { shards.delete(i); throw e; }));
    return shards.get(i);
  };
  async function loadPlayer(pid) {
    if (byPlayer.has(pid)) return byPlayer.get(pid);
    const sh = await loadShard(pid % meta.shards);
    for (const [p, v] of Object.entries(sh.names)) if (!names.has(+p)) names.set(+p, v);
    const rids = sh.players[pid] || [];
    for (const rid of rids) {
      if (recs.has(rid)) continue;
      const [title, year, pop, more, lineup, master] = sh.records[rid];
      recs.set(rid, { id: rid, title, year: year || null, pop: pop || 1, more: more || 0, lineup, master: master || 0 });
    }
    byPlayer.set(pid, rids);
    return rids;
  }
  const nameOf = (pid) => cleanName((names.get(pid) || ["?"])[0]);
  const countOf = (pid) => (names.get(pid) || [0, 0])[1];
  const surname = (pid) => { const n = nameOf(pid).split(" "); return n.length > 1 && !/^(jr\.?|sr\.?|ii|iii)$/i.test(n[n.length - 1]) ? n[n.length - 1] : nameOf(pid); };
  const leadersOf = (r) => r.lineup.filter((m) => m[1] && m[0] !== VARIOUS).map((m) => m[0]);
  const artistOf = (r) => leadersOf(r).map(nameOf).join(", ") || "Various";
  const rolesOf = (m) => m.slice(2).map((i) => ROLES[i]).filter(Boolean).join(", ");
  const fold = (s) => (s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\b(the|and|a|remaster(ed)?|deluxe|edition|expanded|version|mono|stereo)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
  // One shelf slot per record: the same master, or the same title under the
  // same leader, is the same record.
  const recKey = (r) => (r.master ? "m" + r.master : titleKey(r));
  // "Miles Davis Quintet" and "Miles Davis" lead the same records.
  const leadKey = (p) => fold(nameOf(p)).split(" ").slice(0, 2).join(" ");
  const titleKey = (r) => fold(r.title) + "|" + leadKey(leadersOf(r)[0] || 0);
  const slug = (name) => cleanName(name).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // --- Covers -------------------------------------------------------------------
  // Shared with the player graph's cache. Seed-list records come with Cover Art
  // Archive links from the Pages build.
  const covers = new Map();
  for (const [k, v] of Object.entries(store.get("jh:covers") || {})) if (v) covers.set(+k, v);
  for (const [k, v] of Object.entries(store.get("jh:covers2") || {})) if (v || !covers.has(+k)) covers.set(+k, v);
  const fixed = new Map(); // rid -> cover link from a seed list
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
  }
  function sameTitle(a, b) {
    a = fold(a); b = fold(b);
    if (!a || !b) return false;
    if (a === b || a.includes(b) || b.includes(a)) return true;
    const x = new Set(a.split(" ")), y = new Set(b.split(" "));
    const both = [...x].filter((w) => y.has(w)).length;
    return both / new Set([...x, ...y]).size >= 0.6;
  }
  const sameArtist = (ns, other) => {
    const o = new Set(fold(other).split(" "));
    return ns.some((n) => fold(n).split(" ").some((w) => w.length > 2 && o.has(w)));
  };
  const pending = new Set(), mbQ = [], dzQ = [];
  // Seed-list tiles on the start screen have no record data loaded, only the
  // list's artist and title, so they go straight to the Deezer lookup.
  const seedInfo = new Map();
  function wantSeedCover(rid) {
    if (covers.has(rid) || fixed.has(rid) || pending.has(rid) || !seedInfo.has(rid)) return;
    pending.add(rid);
    dzQ.unshift(rid);
    pumpDZ();
  }
  // Covers are looked up only for sleeves on or near the screen, newest first,
  // so what you're looking at fills in before anything further down.
  const io = "IntersectionObserver" in window ? new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) { io.unobserve(e.target); lookUp(+e.target.dataset.rid); }
  }, { rootMargin: "300px 300px" }) : null;
  const lookUp = (rid) => { if (recs.has(rid)) wantCover(rid, true); else wantSeedCover(rid); };
  const watchArt = (el) => { if (el.querySelector("img")) return; io ? io.observe(el) : lookUp(+el.dataset.rid); };
  new MutationObserver((ms) => {
    for (const m of ms) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches(".art[data-rid]")) watchArt(n);
      n.querySelectorAll(".art[data-rid]").forEach(watchArt);
    }
  }).observe(document.body, { childList: true, subtree: true });
  // A cover link that turns out to be broken falls back to the next one, then
  // to Deezer. (Window capture runs before shell.js removes the image.)
  const alts = new Map(), dzTried = new Set();
  addEventListener("error", (e) => {
    const im = e.target, art = im instanceof HTMLImageElement && im.closest(".art[data-rid]");
    if (!art) return;
    const rid = +art.dataset.rid, next = (alts.get(rid) || []).shift();
    if (next) return setTimeout(() => setCover(rid, next));
    if (dzTried.has(rid) || !(recs.has(rid) || seedInfo.has(rid))) return;
    covers.delete(rid); fixed.delete(rid);
    pending.add(rid); dzQ.unshift(rid); pumpDZ();
  }, true);
  let mbT = 0, mbBusy = false, mbLast = 0, dzBusy = 0;
  function wantCover(rid, urgent) {
    if (covers.has(rid) || fixed.has(rid) || !recs.has(rid)) return;
    if (pending.has(rid)) {
      const i = mbQ.indexOf(rid);
      if (!urgent || i < 0) return;
      mbQ.splice(i, 1);
    }
    pending.add(rid);
    urgent ? mbQ.unshift(rid) : mbQ.push(rid);
    clearTimeout(mbT);
    mbT = setTimeout(pumpMB, 200);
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
        const m = recs.get(rid).master;
        return [`https://www.discogs.com/release/${rid}`].concat(m ? [`https://www.discogs.com/master/${m}`] : []);
      });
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
    // Show the first link straight away; the error handler above tries the
    // others, then Deezer, if it doesn't load.
    if (urls.length) { pending.delete(rid); alts.set(rid, urls.slice(1)); return setCover(rid, urls[0]); }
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
  // Up to three Deezer lookups at a time.
  async function pumpDZ() {
    if (dzBusy >= 3) return;
    dzBusy++;
    while (dzQ.length) {
      const rid = dzQ.shift(), r = recs.get(rid) || seedInfo.get(rid);
      dzTried.add(rid);
      const ns = r.lineup ? leadersOf(r).map(nameOf) : [r.artist];
      const q = `${ns[0] || ""} ${r.title.replace(/\([^)]*\)|\[[^\]]*\]/g, "")}`.trim();
      const res = await jsonp(`https://api.deezer.com/search/album?limit=8&q=${encodeURIComponent(q)}`);
      const hit = ((res && res.data) || []).find((h) => sameTitle(h.title, r.title) && sameArtist(ns, h.artist && h.artist.name));
      pending.delete(rid);
      if (hit && hit.cover_medium) setCover(rid, hit.cover_medium);
      else if (res) setCover(rid, "");
      await sleep(150);
    }
    dzBusy--;
  }
  // A sleeve: the cover if we have one, else a printed placeholder in a
  // colour from the title, so a crate of unknowns still looks like records.
  const hue = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
  function sleeve(r, urgent) {
    const url = fixed.get(r.id) || covers.get(r.id);
    if (url === undefined && urgent) wantCover(r.id, true); // the rest wait until they're near the screen
    const c = `hsl(${hue(r.title)} 38% 42%)`;
    return `<span class="art" data-rid="${r.id}"><span class="ph" style="--c:${c}"><span class="ph-t">${esc(r.title)}</span><span class="ph-a">${esc(artistOf(r))}</span></span>${url ? `<img src="${esc(url)}" alt="" loading="lazy" data-err="rm">` : ""}</span>`;
  }

  // --- Listening ------------------------------------------------------------------
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const listenQ = (r) => `${nameOf(leadersOf(r)[0] || 0).split(/,|&| and /)[0]} ${r.title.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")}`.replace(/\s+/g, " ").trim();
  const spotifyWeb = (r) => `https://open.spotify.com/search/${encodeURIComponent(listenQ(r))}`;
  const spotifyUrl = (r) => (touch ? `spotify:search:${encodeURIComponent(listenQ(r))}` : spotifyWeb(r));
  // The official Spotify icon (Spotify design guidelines: unaltered, green on black or white, at least 21px).
  const SPOTIFY_ICON = `<svg class="sp" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1ed760" d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>`;
  const spTarget = touch ? "" : 'target="_blank" rel="noopener"';

  // --- Depth: Deep cuts ↔ Ken Burns (shared with the graph's Surprise me) --------
  let depth = store.get("jh:depth"); if (typeof depth !== "number") depth = 0.5;
  const depthEl = $("depth");
  depthEl.value = Math.round(depth * 100);
  let depthT = 0;
  depthEl.addEventListener("input", () => {
    depth = depthEl.value / 100; store.set("jh:depth", depth);
    clearTimeout(depthT); depthT = setTimeout(() => current && renderNext(current, showSeq), 120);
  });

  // --- The dig: where you've been, kept in the URL ---------------------------------
  // ?r=<rid>.<pid>,<rid>.<pid>: each record with a player on it (whose file
  // holds the record). The last one is the record you're holding.
  let dig = [];
  const parseDig = () => (new URLSearchParams(location.search).get("r") || "").split(",").map((t) => t.split(".").map(Number)).filter(([r, p]) => r > 0 && p > 0).slice(-40);
  function writeUrl(push) {
    const q = dig.map(([r, p]) => `${r}.${p}`).join(",");
    const extra = params.get("data") ? `&data=${params.get("data")}` : "";
    const url = q ? `?r=${q}${extra}` : location.pathname + (extra ? `?${extra.slice(1)}` : "");
    try { push ? history.pushState(null, "", url) : history.replaceState(null, "", url); } catch {}
  }
  function renderDig() {
    $("dig").hidden = dig.length < 2;
    $("dig-list").innerHTML = dig.map(([rid], i) => {
      const r = recs.get(rid);
      return r ? `<li><button type="button" data-i="${i}" title="${esc(r.title)}" ${i === dig.length - 1 ? 'aria-current="true"' : ""}>${sleeve(r)}</button></li>` : "";
    }).join("");
    const list = $("dig-list");
    list.scrollLeft = list.scrollWidth;
  }
  $("dig-list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-i]");
    if (!b) return;
    const i = +b.dataset.i;
    if (i === dig.length - 1) return window.scrollTo({ top: 0, behavior: "smooth" });
    dig = dig.slice(0, i + 1);
    writeUrl(true);
    show(...dig[i]);
  });

  // --- Holding a record -------------------------------------------------------------
  let current = null, showSeq = 0;
  async function hop(rid, via) {
    if (current && current.id === rid) return;
    dig.push([rid, via]);
    if (dig.length > 40) dig = dig.slice(-40);
    writeUrl(true);
    await show(rid, via);
  }
  async function show(rid, via) {
    const my = ++showSeq;
    closeSheet();
    try { await loadPlayer(via); } catch { return toast("Couldn’t load that record."); }
    if (my !== showSeq) return;
    const r = recs.get(rid);
    if (!r) return toast("That record isn’t in the index.");
    current = r;
    document.title = `${r.title} · Jazz Hands`;
    $("start").hidden = true;
    document.querySelector(".album-mode").classList.remove("is-start");
    $("now").hidden = false; $("next").hidden = false;
    renderNow(r);
    renderDig();
    window.scrollTo({ top: 0 });
    $("next-body").innerHTML = `<p class="loading">Pulling the records these players are on…</p>`;
    await renderNext(r, my);
  }

  function renderNow(r) {
    const lineup = [...r.lineup].filter((m) => m[0] !== VARIOUS).sort((a, b) => b[1] - a[1]);
    const q = encodeURIComponent(listenQ(r));
    $("now").innerHTML = `
      <div class="now-art">${sleeve(r, true)}</div>
      <div class="now-info">
        <p class="now-kicker">${r.year ? esc(r.year) : "Year unknown"}${r.pop > 1 ? ` · ${r.pop} pressings` : ""}</p>
        <h2>${esc(r.title)}</h2>
        <p class="now-by">${leadersOf(r).map((p) => `<button type="button" class="who-link" data-pid="${p}">${esc(nameOf(p))}</button>`).join(", ") || "Various"}</p>
        <div class="listen-row"><a class="spotify-btn" data-sp="${r.id}" data-sp-m="${r.master || ""}" href="${esc(spotifyUrl(r))}" ${spTarget}>${SPOTIFY_ICON}Play on Spotify</a>
          <p class="listen">${touch ? `<a data-sp="${r.id}" data-sp-m="${r.master || ""}" href="${esc(spotifyWeb(r))}" target="_blank" rel="noopener">Spotify web</a> · ` : ""}<a href="https://music.apple.com/us/search?term=${q}" target="_blank" rel="noopener">Apple Music</a> · <a href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">YouTube</a> · <a href="https://www.discogs.com/release/${r.id}" target="_blank" rel="noopener">Discogs</a></p></div>
        <h4 class="lineup-h">Who’s on it</h4>
        <ul class="lineup">${lineup.map((m) => `<li><button type="button" class="who" data-pid="${m[0]}">
            <span class="nm">${esc(nameOf(m[0]))}</span><span class="in">${esc(rolesOf(m))}</span>
            ${m[1] ? `<span class="tag">Leader</span>` : ""}<span class="n">${countOf(m[0]) > 1 ? `${countOf(m[0])} records` : ""}</span></button></li>`).join("")}
          ${r.more ? `<li class="more-note">and ${r.more} more on Discogs</li>` : ""}</ul>
      </div>`;
  }
  $("now").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pid]");
    if (b) openPlayer(+b.dataset.pid);
  });

  // The next records: everything the players on this record also played on,
  // ranked by who they share. A rare bandmate counts for more than a player on
  // a thousand records, and the depth slider tilts toward obscure or famous.
  function neighbours(r) {
    const L = [...new Set(r.lineup.map((m) => m[0]).filter((p) => p !== VARIOUS))];
    const Lset = new Set(L);
    const w = (p) => 1 / Math.sqrt(Math.log(3 + countOf(p)));
    const here = recKey(r), hereT = titleKey(r);
    const cand = new Map(), byT = new Map();
    for (const p of L) for (const rid of byPlayer.get(p) || []) {
      const c = recs.get(rid);
      if (!c || rid === r.id) continue;
      const t = titleKey(c);
      if (t === hereT) continue;
      const k = byT.get(t) || recKey(c);
      if (k === here) continue;
      byT.set(t, k);
      let e = cand.get(k);
      if (!e) cand.set(k, (e = { r: c, via: p, shared: new Set() }));
      else if (c.pop > e.r.pop) { e.r = c; e.via = p; }
      e.shared.add(p);
      for (const m of c.lineup) if (Lset.has(m[0])) e.shared.add(m[0]);
    }
    const alpha = -0.45 + depth * 1.1;
    for (const e of cand.values()) {
      let s = 0;
      for (const p of e.shared) s += w(p);
      e.score = Math.pow(s, 1.6) * Math.pow(1 + e.r.pop, alpha);
    }
    return [...cand.values()].sort((a, b) => b.score - a.score);
  }
  // Compilations are reshuffles of records you can already reach.
  const COMP = /\b(best of|greatest|hits|collection|essential|anthology|ultimate|definitive|gold|masters of jazz|portrait of|the very best|story|complete recordings|introducing|presents|jazz (?:masters|profile|biography)|selected|retrospective|\d+ classic)/i;
  let groups = [];
  async function renderNext(r, my) {
    const L = [...new Set(r.lineup.map((m) => m[0]).filter((p) => p !== VARIOUS))].slice(0, 12);
    await Promise.all(L.map((p) => loadPlayer(p).catch(() => [])));
    if (my !== undefined && my !== showSeq) return;
    if (current !== r) return;
    renderNow(r); // names of everyone on it are known now
    const all = neighbours(r);
    for (const e of all) if (COMP.test(e.r.title)) e.score *= 0.3;
    all.sort((a, b) => b.score - a.score);
    // Two bins: where the band went (other leaders), then more from this
    // record's leader(s).
    const leads = new Set(leadersOf(r));
    const leadKeys = new Set([...leads].map(leadKey));
    const byLeader = (e) => leadersOf(e.r).some((p) => leads.has(p) || leadKeys.has(leadKey(p)));
    const leadName = [...leads].map(nameOf).join(" & ") || "the leader";
    groups = [
      { lbl: "Where the band went", sub: "Records under other leaders with players from this one", list: all.filter((e) => !byLeader(e)), shown: 18 },
      { lbl: `More ${leadName}`, sub: "", list: all.filter(byLeader), shown: 12 },
    ];
    drawNext();
  }
  function tile(e, g, i) {
    const sh = [...e.shared];
    const lead = new Set(leadersOf(e.r));
    sh.sort((a, b) => lead.has(b) - lead.has(a) || countOf(a) - countOf(b));
    const withs = sh.slice(0, 3).map(surname).join(", ") + (sh.length > 3 ? ` +${sh.length - 3}` : "");
    return `<div class="tile"><button type="button" class="cover" data-g="${g}" data-i="${i}">
        ${sh.length > 1 ? `<span class="meet" title="${sh.length} players in common">${sh.length}</span>` : ""}
        <span class="tileart">${sleeve(e.r)}</span>
        <span class="t">${esc(e.r.title)}</span>
        <span class="a">${esc(artistOf(e.r))}${e.r.year ? ` · ${e.r.year}` : ""}</span>
        <span class="w">with ${esc(withs)}</span></button>
        <a class="sp-mini" href="${esc(spotifyUrl(e.r))}" ${spTarget} aria-label="Play ${esc(e.r.title)} on Spotify">${SPOTIFY_ICON}</a></div>`;
  }
  function drawNext() {
    let html = "";
    groups.forEach((g, gi) => {
      if (!g.list.length) return;
      html += `<div class="divider"><span>${esc(g.lbl)}</span><i>${esc(g.sub || `${g.list.length} record${g.list.length > 1 ? "s" : ""}`)}</i></div>
        <div class="bin">${g.list.slice(0, g.shown).map((e, i) => tile(e, gi, i)).join("")}</div>`;
      if (g.shown < g.list.length) html += `<button type="button" class="pill ghost more" data-g="${gi}">More (${g.list.length - g.shown})</button>`;
    });
    $("next-body").innerHTML = html || `<p class="loading">No other records share players with this one in the index.</p>`;
  }
  $("next-body").addEventListener("click", (e) => {
    const m = e.target.closest("button.more[data-g]");
    if (m) { groups[+m.dataset.g].shown += 24; return drawNext(); }
    const b = e.target.closest("button.cover[data-i]");
    if (b) { const x = groups[+b.dataset.g].list[+b.dataset.i]; hop(x.r.id, x.via); }
  });

  // --- A player's records ------------------------------------------------------------
  const sheet = $("sheet");
  let sheetPid = 0, sheetList = [];
  async function openPlayer(pid) {
    sheetPid = pid;
    sheet.hidden = false;
    document.body.classList.add("sheet-open");
    $("sheet-name").textContent = nameOf(pid) === "?" ? "Loading…" : nameOf(pid);
    $("sheet-sub").textContent = "";
    $("sheet-body").innerHTML = `<p class="loading">Loading records…</p>`;
    let rids;
    try { rids = await loadPlayer(pid); } catch { $("sheet-body").innerHTML = `<p class="loading">Couldn’t load this player.</p>`; return; }
    if (sheetPid !== pid) return;
    const seen = new Set();
    sheetList = rids.map((rid) => recs.get(rid)).filter((r) => r && !seen.has(recKey(r)) && seen.add(recKey(r)));
    sheetList.sort((a, b) => b.pop - a.pop);
    const isLed = (r) => leadersOf(r).includes(pid);
    $("sheet-name").textContent = nameOf(pid);
    $("sheet-sub").textContent = sheetList.length < countOf(pid)
      ? `${countOf(pid)} records in the index. Here are ${sheetList.length}: the ones they led first, then the best known.`
      : `${countOf(pid)} records in the index.`;
    $("sheet-graph").href = `universe.html?p=${slug(nameOf(pid))}.${pid}`;
    const bin = (lbl, list) => list.length ? `<div class="divider"><span>${lbl}</span><i>${list.length}</i></div><div class="bin">${list.map((r) => `<div class="tile"><button type="button" class="cover" data-i="${sheetList.indexOf(r)}">
        <span class="tileart">${sleeve(r)}</span><span class="t">${esc(r.title)}</span>
        <span class="a">${isLed(r) ? "" : `${esc(artistOf(r))} · `}${r.year || ""}</span></button></div>`).join("")}</div>` : "";
    $("sheet-body").innerHTML = bin("As leader", sheetList.filter(isLed)) + bin("As a sideman", sheetList.filter((r) => !isLed(r)));
    $("sheet-body").scrollTop = 0;
  }
  function closeSheet() { sheet.hidden = true; sheetPid = 0; document.body.classList.remove("sheet-open"); }
  $("sheet-close").addEventListener("click", closeSheet);
  sheet.addEventListener("click", (e) => {
    if (e.target === sheet) return closeSheet();
    const b = e.target.closest("button.cover[data-i]");
    if (b) hop(sheetList[+b.dataset.i].id, sheetPid);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });

  // --- Search: albums by title, and players by name ------------------------------
  // Both indexes are bucketed by the first two letters of a word.
  const bucketCache = new Map();
  const loadBucket = (dir, k) => { const id = dir + k; if (!bucketCache.has(id)) bucketCache.set(id, getJSON(`${dir}/${k}.json`).catch(() => [])); return bucketCache.get(id); };
  const normName = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const STOP = new Set(["the", "and", "of", "in", "on", "at", "to", "a", "an", "vol", "no", "de", "la", "le", "for", "with", "is"]);
  function searchBox(input, list) {
    let timer = 0, seq = 0, shown = [];
    input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 140); });
    async function run() {
      const q = normName(input.value), my = ++seq;
      const words = q.split(" ").filter((w) => w.length >= 2);
      if (!words.length) { list.hidden = true; return; }
      // Title buckets go by a word's first 3 letters. Try the longest word's
      // bucket first, then the next, until there are a few hits (the leader's name
      // isn't in the title index, so "blue train coltrane" needs "train").
      const tw = words.filter((w) => !STOP.has(w));
      const keys = [...new Set((tw.length ? tw : words).slice().sort((x, y) => y.length - x.length).map((w) => w.slice(0, 3)))].slice(0, 3);
      const hasAll = (text) => { const t = normName(text).split(" "); return words.every((w) => t.some((x) => x.startsWith(w))); };
      const pbP = loadBucket("s", words[0].slice(0, 2));
      let albums = [];
      for (const k of keys) {
        const tb = await loadBucket("t", k);
        if (my !== seq) return;
        albums = albums.concat(tb.filter((row) => hasAll(row[2] + " " + row[3])));
        if (albums.length >= 5) break;
      }
      const pb = await pbP;
      if (my !== seq) return;
      const players = pb.filter(([, nm]) => hasAll(nm)).slice(0, 5);
      // One line per record: reissues under the same title and leader fold in.
      const seenT = new Set();
      albums = albums.filter((r) => { const k = normName(r[2]) + "|" + normName(r[3]).split(" ").slice(0, 2).join(" "); return !seenT.has(k) && seenT.add(k); });
      const exact = normName(input.value);
      albums.sort((x, y) => (normName(y[2]) === exact) - (normName(x[2]) === exact) || y[5] - x[5]);
      // A search that spells out a player's full name ("miles davis") puts players
      // first, so the player isn't pushed below the fold by their albums.
      const playersFirst = players.some(([, nm]) => normName(cleanName(nm)) === exact);
      albums = albums.slice(0, playersFirst ? 5 : 8);
      const albumRows = albums.map((r, i) => ({ kind: "r", r, i })), playerRows = players.map((p) => ({ kind: "p", p }));
      shown = playersFirst ? [...playerRows, ...albumRows] : [...albumRows, ...playerRows];
      const row = (x, i) => x.kind === "r"
        ? `<li><button type="button" data-i="${i}"><span class="nm"><i>${esc(x.r[2])}</i></span><span class="muted">${esc(cleanName(x.r[3]).slice(0, 34))}${x.r[4] ? ` · ${x.r[4]}` : ""}</span></button></li>`
        : `<li><button type="button" data-i="${i}"><span class="nm">${esc(cleanName(x.p[1]))}</span><span class="muted">${x.p[2]} records</span></button></li>`;
      let html = "", last = "";
      shown.forEach((x, i) => { if (x.kind !== last) { last = x.kind; html += `<li class="sg-h">${x.kind === "r" ? "Albums" : "Players"}</li>`; } html += row(x, i); });
      list.innerHTML = html;
      list.hidden = !shown.length;
    }
    const pick = (x) => {
      list.hidden = true; input.value = ""; input.blur();
      if (x.kind === "r") hop(x.r[0], x.r[1]); else openPlayer(x.p[0]);
    };
    // Keep focus in the box on press (so blur doesn't hide the list), but pick on
    // click: picking on pointerdown let the same tap's click land on the player
    // sheet's backdrop on phones and close it straight away.
    list.addEventListener("pointerdown", (e) => { if (e.target.closest("button[data-i]")) e.preventDefault(); });
    list.addEventListener("click", (e) => { const b = e.target.closest("button[data-i]"); if (b) pick(shown[+b.dataset.i]); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && shown.length) { e.preventDefault(); pick(shown[0]); }
      else if (e.key === "Escape") list.hidden = true;
    });
    input.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 150));
  }
  searchBox($("search"), $("suggest"));
  searchBox($("start-search"), $("start-suggest"));
  // ?q=<text> (from Universe's player search) starts a Records search for it.
  if (params.get("q") && !params.get("r")) { const si = $("start-search"); si.value = params.get("q").slice(0, 80); si.dispatchEvent(new Event("input")); }

  // --- Start: seed lists (data/seeds), shuffled, or Surprise me -------------------
  let seedIndex = [], seedId = store.get("jh:seed") || "newyorker", starts = [];
  const seedCache = new Map();
  const loadSeed = (id) => {
    if (!seedCache.has(id)) seedCache.set(id, fetch(`data/seeds/${id}.json`).then((r) => r.json()).then((sd) => {
      for (const [rid, , , , , cover] of sd.albums) if (cover) fixed.set(rid, cover);
      return sd;
    }));
    return seedCache.get(id);
  };
  const seedsP = fetch("data/seeds/index.json").then((r) => r.json()).then((ix) => {
    seedIndex = ix;
    if (!ix.some((x) => x.id === seedId)) seedId = (ix[0] || {}).id;
    return seedId && loadSeed(seedId);
  }).catch(() => {});
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // The start screen shows a short shelf of records pulled from one list (the
  // picker swaps lists), ending in a mystery sleeve (Surprise me). "See all"
  // opens the whole list as a crate below, and ?list=<id> opens it straight away.
  const SHELF = 8;
  let crateOpen = false;
  const tileHtml = ([rid, , artist, title, year, cover], i) => `<div class="tile"><button type="button" class="cover" data-i="${i}">
        <span class="tileart"><span class="art" data-rid="${rid}"><span class="ph" style="--c:hsl(${hue(title)} 38% 42%)"><span class="ph-t">${esc(title)}</span><span class="ph-a">${esc(artist)}</span></span>${cover || covers.get(rid) ? `<img src="${esc(cover || covers.get(rid))}" alt="" loading="lazy" data-err="rm">` : ""}</span></span>
        <span class="t">${esc(title)}</span><span class="a">${esc(artist)}${year ? ` · ${year}` : ""}</span></button></div>`;
  const mystery = `<div class="tile"><button type="button" class="cover mystery" id="surprise">
        <span class="tileart"><span class="art"><span class="sleeve"><b>?</b></span></span></span>
        <span class="t">Surprise me</span><span class="a">A random record</span></button></div>`;
  async function drawSeed(reshuffle) {
    $("seed-pick").innerHTML = seedIndex.map((x) => `<option value="${esc(x.id)}"${x.id === seedId ? " selected" : ""}>${esc(x.name)}</option>`).join("");
    const sd = seedId && (await loadSeed(seedId).catch(() => null));
    if (!sd) { $("crate").hidden = true; return; }
    if (reshuffle || !starts.length || starts.id !== seedId) { starts = shuffle(sd.albums.slice()); starts.id = seedId; }
    for (const [rid, , artist, title] of starts) seedInfo.set(rid, { artist, title });
    $("shelf").innerHTML = starts.slice(0, SHELF).map(tileHtml).join("") + mystery;
    $("shelf").scrollLeft = 0;
    $("see-all").textContent = `See all ${sd.albums.length}`;
    $("crate").hidden = !crateOpen;
    if (!crateOpen) return;
    $("seed-name").textContent = sd.name;
    $("seed-blurb").textContent = sd.blurb || `${sd.albums.length} records`;
    $("starts").innerHTML = starts.map(tileHtml).join("");
  }
  async function openList(id) {
    seedId = id; store.set("jh:seed", id); crateOpen = true;
    try { history.replaceState(null, "", `?list=${encodeURIComponent(id)}${params.get("data") ? `&data=${params.get("data")}` : ""}`); } catch {}
    await drawSeed(false);
    $("crate").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  $("seed-pick").addEventListener("change", (e) => {
    seedId = e.target.value; store.set("jh:seed", seedId);
    drawSeed(true);
  });
  $("see-all").addEventListener("click", () => openList(seedId));
  $("shuffle").addEventListener("click", () => drawSeed(true));
  let wallDone = false;
  async function renderStart() {
    current = null;
    document.title = "Jazz Hands: music discovery";
    $("start").hidden = false; $("now").hidden = true; $("next").hidden = true; $("dig").hidden = true;
    document.querySelector(".album-mode").classList.add("is-start");
    if (!wallDone) { wallDone = true; if (window.fillWall) fillWall($("wall")); }
    await seedsP;
    const want = new URLSearchParams(location.search).get("list");
    if (want && seedIndex.some((x) => x.id === want)) await openList(want);
    else { crateOpen = false; await drawSeed(false); }
  }
  const pickStart = (e) => {
    const b = e.target.closest("button.cover[data-i]");
    if (b) { const [rid, pid] = starts[+b.dataset.i]; hop(rid, pid); }
  };
  $("starts").addEventListener("click", pickStart);
  $("shelf").addEventListener("click", pickStart);
  // Surprise me: a player from the graph's lucky list at the slider's depth,
  // then one of their own best-known records.
  let luckyData = null;
  $("shelf").addEventListener("click", async (e) => {
    if (!e.target.closest("#surprise")) return;
    try { luckyData = luckyData || (await getJSON("lucky.json")); } catch { return toast("Couldn’t load the lucky list."); }
    const bins = luckyData.bins, B = bins.length;
    const tail = Math.exp(Math.log(0.5) + depth * (Math.log(0.003) - Math.log(0.5)));
    const g = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    let bin = Math.min(B - 1, Math.max(0, Math.floor((1 - tail * Math.exp(0.5 * g)) * B)));
    while (!bins[bin].length && bin > 0) bin--;
    const pid = bins[bin][Math.floor(Math.random() * bins[bin].length)];
    const rids = await loadPlayer(pid).catch(() => []);
    const led = rids.map((id) => recs.get(id)).filter((r) => r && leadersOf(r).includes(pid)).sort((a, b) => b.pop - a.pop);
    const pickFrom = (led.length ? led : rids.map((id) => recs.get(id)).filter(Boolean)).slice(0, 6);
    if (!pickFrom.length) return toast("Nothing there. Try again.");
    hop(pickFrom[Math.floor(Math.random() * pickFrom.length)].id, pid);
  });

  let toastTimer = 0;
  function toast(text) {
    const el = $("toast");
    el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 4200);
  }

  // --- Go ---------------------------------------------------------------------------
  async function fromUrl() {
    dig = parseDig();
    if (!dig.length) return renderStart();
    // Load the trail's players so its covers can draw.
    await Promise.all(dig.map(([, p]) => loadPlayer(p).catch(() => [])));
    await show(...dig[dig.length - 1]);
  }
  window.addEventListener("popstate", () => { closeSheet(); fromUrl(); });
  await seedsP;
  await fromUrl();
})();
