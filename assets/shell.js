/* Shared bits for every Jazz Hands page: the drifting wall of record sleeves.
 * fillWall(el) fills el with the seed lists' covers (Cover Art Archive links
 * filled in by the Pages build), shuffled, so the wall is different on each
 * visit. Also: images marked data-err="rm" or "hide" drop out when they fail to
 * load (in place of inline onerror handlers, which the CSP blocks).
 * Spotify: links marked data-sp="<rid>" start as a search; when the Pages build
 * has found that record's album on Spotify (data/sp/, see
 * scraper/resolve_spotify.py) they're pointed at the album itself, keeping
 * their kind (spotify: app link or open.spotify.com web link). */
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
  let spIndex;                // Promise<{buckets}> or null when the build made none
  const spBuckets = new Map(); // bucket number -> Promise<{rid: album id}>
  const spIx = () => (spIndex ??= fetch("data/sp/index.json").then((r) => (r.ok ? r.json() : null)).catch(() => null));
  async function spAlbum(rid) {
    const ix = await spIx();
    if (!ix || !ix.buckets) return "";
    const b = Number(rid) % ix.buckets;
    if (!spBuckets.has(b)) spBuckets.set(b, fetch(`data/sp/${b}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
    return (await spBuckets.get(b))[rid] || "";
  }
  async function spPoint(a) {
    const rid = a.dataset.sp;
    a.dataset.spDone = rid;
    const id = /^\d+$/.test(rid || "") ? await spAlbum(rid) : "";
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
