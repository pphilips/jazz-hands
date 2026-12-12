/* Shared bits for every Jazz Hands page: the drifting wall of record sleeves.
 * fillWall(el) fills el with the seed lists' covers (Cover Art Archive links
 * filled in by the Pages build), shuffled, so the wall is different on each
 * visit. Also: images marked data-err="rm" or "hide" drop out when they fail to
 * load (in place of inline onerror handlers, which the CSP blocks).
 * Spotify: links marked data-sp="<rid>" (and data-sp-m="<master>") start as a
 * search; when MusicBrainz links that record to a Spotify album they're
 * pointed at the album itself, keeping their kind (spotify: app link or
 * open.spotify.com web link). */
(function () {
  "use strict";
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  document.addEventListener("error", (e) => {
    const im = e.target;
    if (!(im instanceof HTMLImageElement)) return;
    if (im.dataset.err === "rm") im.remove();
    else if (im.dataset.err === "hide") im.style.visibility = "hidden";
  }, true);
  async function seedCovers() {
    try {
      const ix = await fetch("data/seeds/index.json").then((r) => r.json());
      const lists = await Promise.all(ix.map((x) => fetch(`data/seeds/${x.id}.json`).then((r) => r.json()).catch(() => null)));
      return lists.filter(Boolean).flatMap((l) => l.albums.map((a) => a[5]).filter((u) => /^https:\/\//.test(u || "")));
    } catch { return []; }
  }
  // Enough sleeves to cover the wall's box (bigger than the screen, and
  // rotated), repeating the shuffled covers when a big monitor needs more.
  function needed(el) {
    const cs = getComputedStyle(el);
    const cell = parseFloat(cs.getPropertyValue("--cell")) || 132, gap = parseFloat(cs.columnGap) || 10;
    // A hidden wall (the graph page before Start over) has no size yet, so go by the window.
    const w = Math.max(el.clientWidth, innerWidth * 1.4), h = Math.max(el.clientHeight, innerHeight * 1.6);
    const cols = Math.ceil(w / (cell + gap)) + 1, rows = Math.ceil(h / (cell + gap)) + 1;
    return Math.min(1200, cols * rows);
  }
  window.fillWall = async function (el) {
    if (!el) return;
    const draw = (urls) => {
      const n = needed(el), out = [];
      while (urls.length && out.length < n) out.push(...urls);
      el.innerHTML = out.slice(0, n).map((u) => `<img src="${esc(u)}" alt="" loading="lazy" decoding="async" data-err="hide">`).join("");
    };
    const urls = [...new Set(await seedCovers())];
    if (urls.length) draw(shuffle(urls));
  };

  // --- Straight to the album on Spotify ---------------------------------------
  // The record that's open asks MusicBrainz (no key, no sign-in) whether its
  // Discogs release or master is linked to a release that lists a Spotify
  // album. Answers are kept in this browser. MusicBrainz asks for at most one
  // request a second, so lookups queue up behind each other.
  const MB = "https://musicbrainz.org/ws/2/";
  const SP_RE = /^https:\/\/open\.spotify\.com\/album\/([A-Za-z0-9]{22})/;
  const spMem = new Map();
  const spStore = (() => { try { return JSON.parse(localStorage.getItem("jh-sp") || "{}"); } catch { return {}; } })();
  const spSave = () => { try { const k = Object.keys(spStore); if (k.length > 2000) k.slice(0, 500).forEach((x) => delete spStore[x]); localStorage.setItem("jh-sp", JSON.stringify(spStore)); } catch { /* full or private mode */ } };
  let mbChain = Promise.resolve(), mbLast = 0;
  const mbGet = (path) => (mbChain = mbChain.then(async () => {
    const wait = mbLast + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    mbLast = Date.now();
    try { const r = await fetch(MB + path, { headers: { Accept: "application/json" } }); return r.ok ? r.json() : (r.status === 404 ? {} : null); } catch { return null; }
  }));
  const spIn = (rels) => { for (const x of rels || []) { const m = SP_RE.exec((x.url && x.url.resource) || ""); if (m) return m[1]; } return ""; };
  async function spLookup(rid, master) {
    const res = [`https://www.discogs.com/release/${rid}`].concat(master ? [`https://www.discogs.com/master/${master}`] : []);
    const u = await mbGet("url?" + res.map((r) => "resource=" + encodeURIComponent(r)).join("&") + "&inc=release-rels+release-group-rels&fmt=json");
    if (!u) return null;
    const rels = (u.urls || (u.resource ? [u] : [])).flatMap((x) => x.relations || []);
    const releases = [...new Set(rels.map((x) => x.release && x.release.id).filter(Boolean))].slice(0, 2);
    const groups = [...new Set(rels.map((x) => (x.release_group || x["release-group"] || {}).id).filter(Boolean))].slice(0, 1);
    for (const id of releases) {
      const r = await mbGet(`release/${id}?inc=url-rels&fmt=json`);
      const hit = r && spIn(r.relations);
      if (hit) return hit;
    }
    for (const id of groups) {
      const r = await mbGet(`release?release-group=${id}&inc=url-rels&limit=100&fmt=json`);
      for (const rel of (r && r.releases) || []) { const hit = spIn(rel.relations); if (hit) return hit; }
    }
    return "";
  }
  function spAlbum(rid, master) {
    if (rid in spStore) return Promise.resolve(spStore[rid]);
    if (!spMem.has(rid)) spMem.set(rid, spLookup(rid, master).then((id) => {
      if (id === null) { spMem.delete(rid); return ""; } // MusicBrainz didn't answer: ask again next time
      spStore[rid] = id; spSave(); return id;
    }));
    return spMem.get(rid);
  }
  async function spPoint(a) {
    const rid = a.dataset.sp;
    a.dataset.spDone = rid;
    const id = /^\d+$/.test(rid || "") ? await spAlbum(rid, /^\d+$/.test(a.dataset.spM || "") ? a.dataset.spM : "") : "";
    if (!/^[A-Za-z0-9]{22}$/.test(id) || a.dataset.sp !== rid) return;
    a.href = a.href.startsWith("spotify:") ? `spotify:album:${id}` : `https://open.spotify.com/album/${id}`;
  }
  function spScan(root) {
    if (!(root instanceof Element)) return;
    const els = root.matches("a[data-sp]") ? [root] : root.querySelectorAll("a[data-sp]");
    for (const a of els) if (a.dataset.spDone !== a.dataset.sp) spPoint(a);
  }
  const spWatch = () => {
    spScan(document.body);
    new MutationObserver((ms) => { for (const m of ms) { if (m.type === "attributes") spScan(m.target); else m.addedNodes.forEach(spScan); } })
      .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-sp"] });
  };
  if (document.body) spWatch(); else document.addEventListener("DOMContentLoaded", spWatch);
})();
