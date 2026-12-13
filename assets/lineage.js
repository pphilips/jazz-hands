/* Who begat whom (lineage.html).
 * Each player has a mentor: the leader they recorded with most in their first
 * ten years (see scraper/build_lineage.py). The page holds one player: their
 * line of mentors back to the start of the records, their own big-break
 * record, the players they brought up, and the others their mentor brought up.
 * Data: data/lineage/lin/<pid % shards>.json {players: {pid: {n, d, m, k}}, alias}
 *   m = [[pid, name, rid, title, year, master], ...]  mentor, then runner-up
 *   k = [[pid, name, debut, protégés, rid, title, year, master], ...]  by fame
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
  function sleeve(r) {
    const url = covers.get(r.id);
    if (url === undefined) wantCover(r.id);
    return `<span class="art" data-rid="${r.id}"><span class="ph" style="--c:hsl(${hue(r.title)} 38% 42%)"><span class="ph-t">${esc(r.title)}</span><span class="ph-a">${esc(r.artist)}</span></span>${url ? `<img src="${esc(url)}" alt="" loading="lazy" data-err="rm">` : ""}</span>`;
  }

  // --- Listening -----------------------------------------------------------------
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const listenQ = (r) => `${r.artist.split(/,|&| and /)[0]} ${r.title.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")}`.replace(/\s+/g, " ").trim();
  const spotifyWeb = (r) => `https://open.spotify.com/search/${encodeURIComponent(listenQ(r))}`;
  const spotifyUrl = (r) => (touch ? `spotify:search:${encodeURIComponent(listenQ(r))}` : spotifyWeb(r));
  const SPOTIFY_ICON = `<svg class="sp" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1ed760" d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.980-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>`;
  const spTarget = touch ? "" : 'target="_blank" rel="noopener"';
  const slug = (n) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // --- Rendering -------------------------------------------------------------------
  const who = (pid, name) => `<button type="button" class="who-link" data-go="${pid}">${esc(name)}</button>`;
  let token = 0;
  async function show(pid, push) {
    const my = ++token;
    const me = await player(pid);
    if (my !== token) return;
    if (!me) { $("start").hidden = false; $("tree").hidden = true; return; }
    $("start").hidden = true; $("tree").hidden = false;
    document.title = `${me.n}: who begat whom · Jazz Hands`;
    const url = `?p=${me.id}`;
    try { push ? history.pushState({ p: me.id }, "", url) : history.replaceState({ p: me.id }, "", url); } catch { /* file:// */ }
    renderFocus(me);
    renderKids(me);
    $("anc").innerHTML = "";
    $("sibs").innerHTML = "";
    if (push) window.scrollTo({ top: 0 });
    // Walk up the line of mentors, one shard at a time.
    const line = [];
    let cur = me;
    const seen = new Set([me.id]);
    while (cur.m.length && line.length < 30) {
      const up = await player(cur.m[0][0]);
      if (my !== token || !up || seen.has(up.id)) break;
      seen.add(up.id);
      line.push(up);
      if (line.length === 1) renderSibs(me, up);
      renderAnc(me, line, false);
      cur = up;
    }
    if (my === token) renderAnc(me, line, false);
  }

  function renderFocus(me) {
    const [m, also] = me.m;
    const n = me.k.length;
    let body;
    if (m) {
      const r = record(m.slice(2), m[1]);
      const q = encodeURIComponent(listenQ(r));
      body = `
        <div class="now-art">${sleeve(r)}</div>
        <div class="lin-info">
          <p class="now-kicker">Big break</p>
          <h2>${esc(me.n)}</h2>
          <p class="now-by"><b>${esc(r.title)}</b>${r.year ? ` (${r.year})` : ""} with ${who(m[0], m[1])}</p>
          <div class="listen-row"><a class="spotify-btn" data-sp="${r.id}" data-sp-m="${r.master || ""}" href="${esc(spotifyUrl(r))}" ${spTarget}>${SPOTIFY_ICON}Play on Spotify</a>
            <p class="listen">${touch ? `<a data-sp="${r.id}" data-sp-m="${r.master || ""}" href="${esc(spotifyWeb(r))}" target="_blank" rel="noopener">Spotify web</a> · ` : ""}<a href="https://music.apple.com/us/search?term=${q}" target="_blank" rel="noopener">Apple Music</a> · <a href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">YouTube</a> · <a href="https://www.discogs.com/release/${r.id}" target="_blank" rel="noopener">Discogs</a></p></div>
          ${also ? `<p class="lin-also">Also came up with ${who(also[0], also[1])} on <i>${esc(also[3])}</i>${also[4] ? ` (${also[4]})` : ""}</p>` : ""}
          <p class="lin-stats">First records ${me.d || "?"} · brought up ${n ? `${n} player${n === 1 ? "" : "s"}` : "nobody yet"} · <a href="artist.html?p=${slug(me.n)}.${me.id}">Follow their bandmates</a></p>
        </div>`;
    } else {
      body = `
        <div class="lin-info lin-root">
          <p class="now-kicker">The top of the tree</p>
          <h2>${esc(me.n)}</h2>
          <p class="now-by">No mentor in the records: ${esc(me.n)} was leading bands from the start${me.d ? ` (${me.d})` : ""}, or came up before the records do.</p>
          <p class="lin-stats">Brought up ${n} player${n === 1 ? "" : "s"} · <a href="artist.html?p=${slug(me.n)}.${me.id}">Follow their bandmates</a></p>
        </div>`;
    }
    $("focus").className = "lin-focus now" + (m ? "" : " root");
    $("focus").innerHTML = body;
  }

  // The line of mentors, oldest at the top, as a ladder of small sleeves.
  let ancOpen = false;
  function renderAnc(me, line, keep) {
    const el = $("anc");
    if (!line.length) { el.innerHTML = ""; return; }
    const SHOW = 3;
    const rows = line.slice().reverse();   // oldest first
    const hidden = ancOpen ? 0 : Math.max(0, rows.length - SHOW);
    const root = rows[0];
    const row = (p) => {
      const m = p.m[0];
      const r = m ? record(m.slice(2), m[1]) : null;
      return `<li><button type="button" class="lin-step" data-go="${p.id}">
        <span class="lin-sl">${r ? sleeve(r) : `<span class="art lin-top"><span>★</span></span>`}</span>
        <span class="lin-txt"><b>${esc(p.n)}</b><small>${r ? `${esc(r.title)}${r.year ? ` (${r.year})` : ""} with ${esc(m[1])}` : `top of the tree${p.d ? `, from ${p.d}` : ""}`}</small></span>
      </button></li>`;
    };
    el.innerHTML = `
      <p class="lin-h">Brought up by</p>
      ${hidden ? `<button type="button" id="anc-more" class="lin-more">↑ ${hidden} more, back to ${esc(root.n)}${root.d ? ` (${root.d})` : ""}</button>` : ""}
      <ol class="lin-ladder">${rows.slice(hidden).map(row).join("")}</ol>`;
    const more = $("anc-more");
    if (more) more.onclick = () => { ancOpen = true; renderAnc(me, line); };
  }

  function tile(k, mentorName) {
    const [pid, name, debut, nk, rid, title, year, master] = k;
    const r = record([rid, title, year, master], mentorName);
    return `<div class="tile"><button type="button" class="cover" data-go="${pid}">
      ${nk ? `<span class="meet" title="Brought up ${nk}">${nk}</span>` : ""}
      <span class="tileart">${sleeve(r)}</span>
      <span class="t">${esc(name)}</span>
      <span class="a">${esc(title)}${year ? ` · ${year}` : ""}</span>
    </button></div>`;
  }
  const KIDS_PAGE = 24;
  function renderKids(me) {
    const el = $("kids");
    if (!me.k.length) { el.innerHTML = ""; el.hidden = true; return; }
    el.hidden = false;
    let n = KIDS_PAGE;
    const draw = () => {
      el.innerHTML = `<div class="divider"><span>Brought up</span><i>${me.k.length} player${me.k.length === 1 ? "" : "s"} got their break with ${esc(me.n)}. The sticker counts who they brought up.</i></div>
        <div class="bin">${me.k.slice(0, n).map((k) => tile(k, me.n)).join("")}</div>
        ${me.k.length > n ? `<button type="button" class="pill ghost more" id="kids-more">Show ${Math.min(KIDS_PAGE * 2, me.k.length - n)} more</button>` : ""}`;
      const b = $("kids-more");
      if (b) b.onclick = () => { n += KIDS_PAGE * 2; draw(); };
    };
    draw();
  }
  function renderSibs(me, mentor) {
    const sibs = mentor.k.filter((k) => k[0] !== me.id).slice(0, 18);
    const el = $("sibs");
    if (!sibs.length) { el.innerHTML = ""; el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<div class="divider"><span>Also brought up by ${esc(mentor.n)}</span><i>${mentor.k.length - 1} more</i></div>
      <div class="bin lin-strip">${sibs.map((k) => tile(k, mentor.n)).join("")}</div>`;
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    e.preventDefault();
    ancOpen = false;
    show(+b.dataset.go, true);
  });
  window.addEventListener("popstate", () => route());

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
        ? hits.map(([pid, nm, d, nk]) => `<li><button type="button" data-go="${pid}"><span class="nm">${esc(nm)}</span><span class="muted">${d ? `from ${d}` : ""}${nk ? ` · brought up ${nk}` : ""}</span></button></li>`).join("")
        : `<li class="muted" style="padding:10px">Nobody by that name in the family tree</li>`;
      list.hidden = false;
    });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { const b = list.querySelector("button"); if (b) b.click(); } if (e.key === "Escape") list.hidden = true; });
    list.addEventListener("click", () => { list.hidden = true; input.value = ""; input.blur(); });
    document.addEventListener("click", (e) => { if (!e.target.closest(".search")) list.hidden = true; });
  }

  async function surprise() {
    const s = meta.starts[Math.floor(Math.random() * meta.starts.length)];
    let p = await player(s[0]);
    // A step or two down from a big family, so it isn't always a famous leader.
    for (let i = 0; i < 2 && p && p.k.length; i++) {
      const pool = p.k.slice(0, 30);
      const next = pool[Math.floor(Math.random() * pool.length)];
      if (Math.random() < 0.8) p = await player(next[0]);
    }
    if (p) show(p.id, true);
  }

  function route() {
    const pid = +(new URLSearchParams(location.search).get("p") || 0);
    if (pid) show(pid, false);
    else {
      token++;
      $("start").hidden = false; $("tree").hidden = true;
      document.title = "Jazz Hands: who begat whom";
      if (window.fillWall && !$("wall").childElementCount) window.fillWall($("wall"));
    }
  }

  (async function init() {
    meta = await getJSON("meta.json");
    $("starts").innerHTML = meta.starts.slice(0, 16).map(([pid, n]) => `<button type="button" class="pill ghost small" data-go="${pid}">${esc(n)}</button>`).join("");
    $("surprise").onclick = surprise;
    wireSearch($("search"), $("suggest"));
    wireSearch($("start-search"), $("start-suggest"));
    route();
  })();
})();
