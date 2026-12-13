/* Name that mentor (lineage-quiz.html): a quiz up a player's line of mentors.
 * Data: data/lineage/lin/ shards (see assets/lineage.js) + leaders.json (decoys).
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


  // --- Name that mentor --------------------------------------------------------------
  // A quiz up a player's line: who did they apprentice with? Four names, one
  // record as the clue (the leader's name blanked from its title). Right or
  // wrong, the answer becomes the next question, all the way up the line.
  const RIDERS = [253392, 3865, 55729, 44565, 20185, 414901, 95092, 10616, 27803, 10620, 340568, 785722, 325243, 96435, 252331, 223099, 29979, 55745, 97545, 37731];
  let leaders = [], Q = null;
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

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
  const blank = (t, name) => name.split(/[\s.,]+/).filter((w) => w.length > 2 && !/^(the|and|jr|sr)$/i.test(w))
    .reduce((x, w) => x.replace(new RegExp(`\\b${w.replace(/[^A-Za-z0-9]/g, ".")}\\b`, "gi"), "???"), t);

  async function start(pid, push) {
    $("quiz").innerHTML = `<p class="muted">Shuffling the deck…</p>`;
    const line = await rideLine(pid);
    if (!line || line.length < 2) return;
    Q = { line, i: 0, score: 0, hints: 0, log: [] };
    try { push ? history.pushState({ p: pid }, "", `?p=${pid}`) : history.replaceState({ p: pid }, "", `?p=${pid}`); } catch { /* file:// */ }
    document.title = `Name that mentor: ${line[0].n} · Jazz Hands`;
    ask();
  }

  function options(child, mentor) {
    const picks = new Map([[mentor.id, mentor.n]]);
    const alt = child.m[1];
    if (alt && alt[0] !== mentor.id) picks.set(alt[0], alt[1]);
    const d = mentor.d || 1950;
    const near = shuffle(leaders.filter(([p, , y]) => !picks.has(p) && p !== child.id && Math.abs(y - d) <= 10 && y < (child.d || 2100)));
    for (const [p, n] of near) { if (picks.size >= 4) break; picks.set(p, n); }
    for (const [p, n] of shuffle(leaders.slice())) { if (picks.size >= 4) break; if (!picks.has(p) && p !== child.id) picks.set(p, n); }
    return shuffle([...picks]);
  }

  function ask() {
    const { line, i } = Q;
    const child = line[i], mentor = line[i + 1];
    const m = child.m[0];
    const r = record(m.slice(2), mentor.n);
    const opts = options(child, mentor);
    const sibs = mentor.k.filter((k) => k[0] !== child.id).slice(0, 4).map((k) => k[1]);
    Q.hint = false;
    $("quiz").innerHTML = `
      <div class="qz-top"><span>Question ${i + 1} of ${line.length - 1}</span><span>Score ${Q.score.toFixed(Q.score % 1 ? 1 : 0)}</span></div>
      <div class="qz-trail">${line.slice(0, i + 1).reverse().map((p, j) => `<span class="${j === 0 ? "cur" : ""}">${esc(p.n)}</span>`).join(" ← ")}</div>
      <h2>Who did <em>${esc(child.n)}</em> apprentice with?</h2>
      <div class="qz-clue">
        <span class="qz-sl">${sleeve(r, blank(r.title, mentor.n), "???")}</span>
        <p><small>They made this together</small><b>${esc(blank(r.title, mentor.n))}</b>${r.year ? ` (${r.year})` : ""}</p>
      </div>
      <div class="qz-opts">${opts.map(([p, n]) => `<button type="button" class="qz-opt" data-pick="${p}">${esc(n)}</button>`).join("")}</div>
      ${sibs.length ? `<p class="qz-hint"><button type="button" id="hint">Need a hint? (half a point)</button><span hidden>They also brought up ${sibs.map(esc).join(", ")}.</span></p>` : ""}`;
    const h = $("hint");
    if (h) h.onclick = () => { Q.hint = true; h.hidden = true; h.nextElementSibling.hidden = false; };
    $("quiz").querySelectorAll(".qz-opt").forEach((b) => b.onclick = () => answer(+b.dataset.pick, b));
  }

  function answer(pick, btn) {
    const { line, i } = Q;
    const child = line[i], mentor = line[i + 1];
    const right = pick === mentor.id;
    if (right) Q.score += Q.hint ? 0.5 : 1;
    Q.log.push(right);
    $("quiz").querySelectorAll(".qz-opt").forEach((b) => {
      b.disabled = true;
      if (+b.dataset.pick === mentor.id) b.classList.add("right");
      else if (b === btn) b.classList.add("wrong");
    });
    const r = record(child.m[0].slice(2), mentor.n);
    const q = encodeURIComponent(listenQ(r));
    const last = i + 2 >= line.length;
    const more = mentor.k.length - 1;
    $("quiz").querySelector(".qz-clue").outerHTML = `
      <div class="qz-clue open">
        <span class="qz-sl">${sleeve(r)}</span>
        <p><small>${right ? (Q.hint ? "Right, with a hint" : "Right!") : "Not quite"}</small><b>${esc(mentor.n)}</b><br>${esc(child.n)} came up in their band on <i>${esc(r.title)}</i>${r.year ? ` (${r.year})` : ""}.
        ${more > 0 ? `${esc(mentor.n)} brought up ${more} other${more === 1 ? "" : "s"} too.` : ""}</p>
        <a class="spotify-btn" data-sp="${r.id}" data-sp-m="${r.master || ""}" href="${esc(spotifyUrl(r))}" ${spTarget}>${SPOTIFY_ICON}Play it</a>
      </div>`;
    const hint = $("quiz").querySelector(".qz-hint");
    if (hint) hint.remove();
    $("quiz").insertAdjacentHTML("beforeend", `<div class="qz-next"><button type="button" class="pill" id="next">${last ? "See your score" : `Next: who did ${esc(mentor.n)} apprentice with? ↑`}</button></div>`);
    $("next").onclick = () => { if (last) done(); else { Q.i++; ask(); } };
  }

  function done() {
    const { line, score, log } = Q;
    const n = line.length - 1;
    const verdict = score >= n ? "Liner-notes reader." : score >= n * 0.6 ? "You know your family trees." : score >= n * 0.3 ? "Some deep cuts in there." : "That's what the crate's for.";
    $("quiz").innerHTML = `
      <div class="qz-top"><span>${esc(line[0].n)}'s line</span><span>Score ${score.toFixed(score % 1 ? 1 : 0)} / ${n}</span></div>
      <h2>${verdict}</h2>
      <ol class="qz-line">${line.map((p, j) => `<li>${j ? `<span class="${log[j - 1] ? "ok" : "no"}">${log[j - 1] ? "✓" : "✗"}</span>` : "<span>★</span>"} ${esc(p.n)}${j < n ? ` <small>apprenticed with ${esc(line[j + 1].n)}</small>` : ""}</li>`).reverse().join("")}</ol>
      <div class="qz-next"><a class="pill ghost" href="lineage.html?p=${line[0].id}">Ride the lift</a><button type="button" class="pill" id="again">Another player</button></div>`;
    $("again").onclick = () => surprise();
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    e.preventDefault();
    start(+b.dataset.go, true);
  });
  window.addEventListener("popstate", () => route());
  function surprise(push = true) {
    const cur = Q && Q.line[0].id;
    const pool = RIDERS.filter((p) => p !== cur);
    start(pool[Math.floor(Math.random() * pool.length)], push);
  }
  function route() {
    const pid = +(new URLSearchParams(location.search).get("p") || 0);
    if (pid) start(pid, false); else surprise(false);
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

  (async function init() {
    [meta, leaders] = await Promise.all([getJSON("meta.json"), getJSON("leaders.json").catch(() => [])]);
    wireSearch($("search"), $("suggest"));
    route();
  })();
})();
