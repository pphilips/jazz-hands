/* Who begat whom (lineage.html): a lift ride up a player's line of mentors.
 * Each player has a mentor: the leader they recorded with most in their first
 * ten years (see scraper/build_lineage.py). Height on the page is time.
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

  // --- The lift ----------------------------------------------------------------------
  // One long scroll where height is time: today at street level, the 1920s at
  // the top. The cable is a player's line of mentors; each stop is a mentor at
  // the year they started, with the record that linked them. Floating past on
  // the left: the others each mentor brought up. On the right: landmark
  // records of the day.
  const RIDERS = [253392, 3865, 55729, 44565, 20185, 414901, 95092, 10616, 27803, 10620, 340568, 785722, 325243, 96435, 252331, 223099];
  const ERAS = [[1917, "The Jazz Age"], [1930, "The Swing Era"], [1945, "Bebop"], [1955, "Hard bop & cool"], [1965, "Free & fusion"], [1980, "The Young Lions"], [1995, "Everything at once"], [2010, "Now"]];
  const eraOf = (y) => { let e = ERAS[0][1]; for (const [s, n] of ERAS) if (y >= s) e = n; return e; };
  const cleanLead = (n) => n.replace(/\s*(&|and)\s+(his|her)\s+.*$/i, "").replace(/\s+(Orchestra|Quintet|Quartet|Trio|Sextet|Septet|Big Band|All Stars)$/i, "");
  const phone = () => innerWidth <= 720;
  const PX = () => (phone() ? 56 : 56);   // pixels per year
  let landmarks = null, ride = null, token = 0;
  const ordinal = (n) => ["", "First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"][n] || `${n}th`;
  const who = (pid, name) => `<button type="button" class="who-link" data-go="${pid}">${esc(name)}</button>`;

  async function show(pid, push) {
    const my = ++token;
    const me = await player(pid);
    if (my !== token || !me) return;
    const line = [me];
    const seen = new Set([me.id]);
    while (line[line.length - 1].m.length && line.length < 30) {
      const up = await player(line[line.length - 1].m[0][0]);
      if (my !== token) return;
      if (!up || seen.has(up.id)) break;
      seen.add(up.id); line.push(up);
    }
    // End the ride at the last name people know: the line goes back through
    // 1920s dance bandleaders nobody has heard of, so stop before an obscure
    // pre-1940 leader, then drop obscure names left at the top.
    const cut = line.findIndex((p, i) => i > 0 && (p.f || 0) < 600 && (p.d || 9999) < 1940);
    if (cut > 0) line.length = cut;
    while (line.length > 2 && (line[line.length - 1].f || 0) < 700) line.pop();
    document.title = `Ride ${me.n}'s line · Jazz Hands`;
    try { push ? history.pushState({ p: me.id }, "", `?p=${me.id}`) : history.replaceState({ p: me.id }, "", `?p=${me.id}`); } catch { /* file:// */ }
    ride = line;
    ready = false;
    draw();
    requestAnimationFrame(() => {
      const st = document.querySelector(".street");
      window.scrollTo({ top: st ? st.getBoundingClientRect().top + scrollY - innerHeight * 0.62 : document.documentElement.scrollHeight });
      setTimeout(() => { ready = true; }, 300);
    });
  }

  function draw() {
    const line = ride, me = line[0], root = line[line.length - 1];
    const px = PX();
    const debut = (p) => p.d || (p.m[0] && p.m[0][4]) || 1950;
    const top = Math.min(...line.map(debut)) - 4;
    const ground = Math.max(debut(me) + 6, Math.min(2026, debut(me) + 10));
    const Y = (y) => (y - top) * px;
    const H = Y(ground);
    const items = [];
    // Stops on the cable. Every mentor (who the player apprenticed with) starts as a mystery; the record that
    // linked them is on the card below, with "???" for the name, and the
    // others they brought up float on the left as clues. Reaching the stop
    // reveals who it was.
    const nSibs = phone() ? 4 : 6;
    const sibsOf = (i) => (i > 0 ? line[i].k.filter((k) => k[0] !== line[i - 1].id).slice(0, nSibs).sort((a, b) => b[2] - a[2]) : []);
    const stops = line.map((p, i) => ({ p, i, y: Y(debut(p)) })).reverse();   // oldest first
    for (const s of stops) {
      const p = s.p, m = p.m[0], i = s.i;
      const r = m ? record(m.slice(2), m[1]) : null;
      const isMe = i === 0, hasUp = i + 1 < line.length;
      items.push(`<div class="stop${isMe ? " me" : " veil"}${r ? "" : " summit"}" style="top:${s.y}px" data-yr="${debut(p)}" data-i="${i}" data-n="${sibsOf(i).length}">
        <span class="dot"></span>
        <div class="stop-card">
          <span class="stop-yr">${isMe ? "You start here" : `${ordinal(i)} stop${hasUp ? "" : " · last stop"}`}</span>
          <button type="button" class="stop-name" data-go="${p.id}" ${isMe ? "disabled" : ""}><span class="nm-q">Who?</span><span class="nm-real">${esc(p.n)}</span></button>
          <span class="stop-from">${p.d ? `recording from ${p.d}` : ""}</span>
          ${r ? `<a class="stop-rec" href="${esc(spotifyUrl(r))}" ${spTarget} data-sp="${r.id}" data-sp-m="${r.master || ""}"><span class="stop-sl">${sleeve(r)}</span><span><small>Apprenticed with</small><b class="up-name" data-up="${i + 1}">${hasUp ? "???" : esc(m[1])}</b> ↑<br><small class="on">on</small> <i>${esc(r.title)}</i>${r.year ? ` (${r.year})` : ""}</span></a>`
               : `<p class="stop-sum">Top of the line. ${esc(p.n)} led bands from the start, or came up before the records do.</p>`}
        </div></div>`);
    }
    for (let i = 1; i < line.length; i++) {
      const child = line[i - 1];
      items.push(`<p class="clue-h" data-seg="${i}"><span class="q">Who did <b>${esc(child.n)}</b> apprentice with? Keep going up.${sibsOf(i).length ? " Clue: these players came up in the same band… ↑" : ""}</span><span class="a"><b>${esc(line[i].n)}</b> also brought up… ↑</span></p>`);
      for (const k of sibsOf(i))
        items.push(`<button type="button" class="drift L sib" data-seg="${i}" data-go="${k[0]}"><b>${esc(k[1])}</b><small>from ${k[2] || "?"}</small></button>`);
    }
    // On the right: the mystery mentor's own best-known records, with their
    // name blanked out of the title, mixed with records led by the others
    // they brought up. Revealed along with the stop.
    const shortT = (t) => t.replace(/\s*\/.*$/, "");
    for (let i = 1; i < line.length; i++) {
      const mentor = line[i];
      const words = mentor.n.split(/[\s.,]+/).filter((w) => w.length > 2 && !/^(the|and|jr|sr)$/i.test(w));
      const hide = (t) => words.reduce((x, w) => x.replace(new RegExp(`\\b${w.replace(/[^A-Za-z0-9]/g, ".")}\\b`, "gi"), "???"), t);
      for (const rr of (mentor.r || []).slice(0, phone() ? 3 : 4)) {
        const r = record(rr, mentor.n);
        items.push(`<a class="drift R rec mys" data-seg="${i}" data-yr="${r.year}" href="${esc(spotifyUrl(r))}" ${spTarget} data-sp="${r.id}" data-sp-m="${r.master || ""}"><span class="lm-sl">${sleeve(r, hide(r.title), "???")}</span><span><b><span class="q">${esc(hide(shortT(r.title)))}</span><span class="a">${esc(shortT(r.title))}</span></b><small><span class="q">by ???</span><span class="a">by ${esc(mentor.n)}</span> · ${r.year || ""}</small></span></a>`);
      }
      for (const k of sibsOf(i).slice(0, phone() ? 3 : 4)) {
        if (!k[8]) continue;
        const r = record(k[8], k[1]);
        items.push(`<a class="drift R rec" data-seg="${i}" data-yr="${r.year}" href="${esc(spotifyUrl(r))}" ${spTarget} data-sp="${r.id}" data-sp-m="${r.master || ""}"><span class="lm-sl">${sleeve(r)}</span><span><b>${esc(shortT(r.title))}</b><small>by ${esc(k[1])} · ${r.year || ""}</small></span></a>`);
      }
    }
    // Era layers, like the bands of the sky.
    const layers = ERAS.filter(([s]) => s < ground).map(([s, n], i) => {
      const a = Math.max(top, s), b = Math.min(ground, (ERAS[i + 1] || [2100])[0]);
      return b > a ? `<div class="era" data-a="${a}" data-b="${b}"><span>${esc(n)}<small>${s}${i < ERAS.length - 1 ? `–${ERAS[i + 1][0]}` : "–"}</small></span></div>` : "";
    }).join("");
    const ticks = [];
    for (let y = Math.ceil(top / 5) * 5; y < ground; y += 5) ticks.push(`<span class="tick${y % 10 ? "" : " ten"}" data-yr="${y}"></span>`);
    const bottom = Math.max(H, stops[stops.length - 1].y + 230);
    $("shaft").innerHTML = `
      <div class="sky" style="height:${bottom}px">
        ${layers}${ticks.join("")}
        <div class="cable" style="top:${stops[0].y}px;height:${bottom - stops[0].y}px"></div>
        ${items.join("")}
        <p class="sky-top" style="top:${Math.max(4, stops[0].y - 110)}px">${root.m.length ? `End of the ride. The line goes on, ${root.d ? `before ${root.d}, ` : ""}into names few people know.` : `↑ Before ${root.d || top + 4}, the records run thin.`}</p>
      </div>
      <section class="street">
        <p class="now-kicker">Street level</p>
        <h2>Who did ${esc(me.n)} apprentice with?</h2>
        <p>Scroll up to find out. Then who <i>they</i> apprenticed with, ${line.length - 1} stop${line.length === 2 ? "" : "s"} back to ${root.d || "the start"}. The higher you go, the further back in time.</p>
        <div class="street-actions"><button type="button" id="surprise" class="pill">Another ride</button>
          <a class="pill ghost" href="artist.html?p=${slug(me.n)}.${me.id}">${esc(me.n)}'s bandmates</a></div>
        ${me.k.length ? `<p class="street-kids">Came up in ${esc(me.n)}'s band: ${me.k.slice(0, 8).map((k) => who(k[0], k[1])).join(", ")}${me.k.length > 8 ? ` and ${me.k.length - 8} more` : ""}.</p>` : ""}
        <p class="start-foot">A mentor is the bandleader a player recorded with most in their first ten years, weighted toward records that keep being reissued. Credits from the <a href="https://data.discogs.com/">Discogs data dump</a> (CC0). Not affiliated with Discogs.</p>
      </section>`;
    $("surprise").onclick = () => surprise();
    const toYear = relayout(px, top, ground);
    meterGeo = { top, px, toYear, sky: $("shaft").querySelector(".sky") };
    meter();
  }

  // Push crowded things apart once their real heights are known: stops down
  // the cable, and each side lane. A floater pushed far from its year is dropped.
  function relayout(px, top, ground) {
    const sky = $("shaft").querySelector(".sky");
    const ph = phone();
    const SIB_H = ph ? 46 : 40, HEAD_H = ph ? 92 : 70;
    // Stops first, leaving room below each mentor for its clues.
    const stopEls = [...sky.querySelectorAll(".stop")];
    const box = new Map();   // i -> [top, card bottom]
    const anchors = [[top, 0]];   // [year, y]: time runs evenly between stops
    let prev = -Infinity, last = 0;
    for (const el of stopEls) {
      const h = el.querySelector(".stop-card").offsetHeight;
      const n = +el.dataset.n;
      const t = Math.max(parseFloat(el.style.top), prev);
      el.style.top = `${t}px`;
      box.set(+el.dataset.i, [t, t + h + 14]);
      const yr = +el.dataset.yr;
      if (yr > anchors[anchors.length - 1][0]) anchors.push([yr, t]);
      const nr = sky.querySelectorAll(`.rec[data-seg="${el.dataset.i}"]`).length;
      prev = t + h + 60 + (el.classList.contains("me") ? 0 : Math.max(HEAD_H + n * SIB_H + 40, nr * (ph ? 118 : 70)));
      last = t + h + 30;
    }
    if (ground > anchors[anchors.length - 1][0]) anchors.push([ground, Math.max(last, anchors[anchors.length - 1][1] + 1)]);
    const lerp = (x, A, B) => { for (let k = 1; k < A.length; k++) if (x <= A[k][0] || k === A.length - 1) { const [x0, y0] = A[k - 1], [x1, y1] = A[k]; return y0 + (y1 - y0) * Math.min(1.5, (x - x0) / (x1 - x0 || 1)); } return 0; };
    const yAt = (yr) => lerp(yr, anchors);
    const flip = anchors.map(([a, b]) => [b, a]);
    const toYear = (y) => lerp(y, flip);
    for (const el of sky.querySelectorAll(".tick")) el.style.top = `${yAt(+el.dataset.yr)}px`;
    for (const el of sky.querySelectorAll(".era")) {
      const a = yAt(+el.dataset.a), b = yAt(+el.dataset.b);
      el.style.top = `${a}px`; el.style.height = `${b - a}px`;
    }
    // Clues sit between a mentor (above) and the player they brought up
    // (below): the question just above the lower card, players spread above it.
    for (const head of sky.querySelectorAll(".clue-h")) {
      const i = +head.dataset.seg, [, upBottom] = box.get(i), [lowTop] = box.get(i - 1);
      const hy = lowTop - 34 - head.offsetHeight;
      head.style.top = `${hy}px`;
      const sibs = [...sky.querySelectorAll(`.sib[data-seg="${i}"]`)];
      const room = hy - 20 - upBottom, step = sibs.length ? Math.min(SIB_H * 3, Math.max(SIB_H, room / sibs.length)) : 0;
      sibs.forEach((el, j) => { el.style.top = `${hy - 20 - SIB_H - j * step}px`; });
    }
    for (const head of sky.querySelectorAll(".clue-h")) {
      const i = +head.dataset.seg, [, upBottom] = box.get(i), [lowTop] = box.get(i - 1);
      const recsEls = [...sky.querySelectorAll(`.rec[data-seg="${i}"]`)].sort((a, b) => (+a.dataset.yr || 0) - (+b.dataset.yr || 0));
      const lo = upBottom + 10, hi = lowTop - 20;
      const hs = recsEls.map((el) => el.offsetHeight), need = hs.reduce((a, b) => a + b + 14, 0);
      const gap = recsEls.length ? Math.max(14, Math.min(220, (hi - lo - need) / recsEls.length + 14)) : 0;
      let y = lo + Math.max(0, (hi - lo - need - gap * (recsEls.length - 1) + 14 * (recsEls.length - 1)) / 2);
      recsEls.forEach((el, j) => { el.style.top = `${y}px`; y += hs[j] + gap; });
    }
    sky.style.height = `${last + 40}px`;
    const cable = sky.querySelector(".cable");
    cable.style.height = `${last + 40 - parseFloat(cable.style.top)}px`;
    return toYear;
  }

  // A mystery stop is revealed once it comes down to eye level.
  let ready = false;
  function reveal() {
    for (const el of document.querySelectorAll(".stop.veil")) {
      const r = el.getBoundingClientRect();
      if (!ready || r.top < innerHeight * 0.22 || r.top > innerHeight * 0.95) continue;   // only once it's at eye level
      el.classList.remove("veil");
      el.classList.add("shown");
      const i = el.dataset.i, name = el.querySelector(".nm-real").textContent;
      document.querySelectorAll(`.up-name[data-up="${i}"]`).forEach((x) => { x.textContent = name; x.classList.add("lit"); });
      document.querySelectorAll(`.clue-h[data-seg="${i}"], .sib[data-seg="${i}"], .rec[data-seg="${i}"]`).forEach((x) => x.classList.add("solved"));
    }
  }

  // The floor indicator: which year (and era) is at eye level.
  let meterGeo = null;
  function meter() {
    if (!meterGeo) return;
    const r = meterGeo.sky.getBoundingClientRect();
    const y = Math.round(meterGeo.toYear(innerHeight * 0.5 - r.top));
    const yy = Math.min(2026, Math.max(meterGeo.top, y));
    $("m-year").textContent = yy;
    $("m-era").textContent = eraOf(yy);
    reveal();
  }
  addEventListener("scroll", meter, { passive: true });
  let rT = 0, lastW = innerWidth;
  addEventListener("resize", () => { if (innerWidth === lastW) return; lastW = innerWidth; clearTimeout(rT); rT = setTimeout(() => ride && draw(), 200); });

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b || b.disabled) return;
    e.preventDefault();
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

  function surprise(push = true) {
    const cur = ride && ride[0].id;
    const pool = RIDERS.filter((p) => p !== cur);
    show(pool[Math.floor(Math.random() * pool.length)], push);
  }
  function route() {
    const pid = +(new URLSearchParams(location.search).get("p") || 0);
    if (pid) show(pid, false); else surprise(false);
  }

  const setHdr = () => document.documentElement.style.setProperty("--hdr", `${document.querySelector(".ab-top").offsetHeight}px`);
  setHdr(); addEventListener("resize", setHdr);
  (async function init() {
    meta = await getJSON("meta.json");
    wireSearch($("search"), $("suggest"));
    route();
  })();
})();
