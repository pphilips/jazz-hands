/* Shared bits for every Jazz Hands page: the drifting wall of record sleeves.
 * fillWall(el) fills el with the seed lists' covers (Cover Art Archive links
 * filled in by the Pages build), shuffled, so the wall is different on each
 * visit. Also: images marked data-err="rm" or "hide" drop out when they fail to
 * load (in place of inline onerror handlers, which the CSP blocks). */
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
  window.fillWall = async function (el, max = 160) {
    if (!el) return;
    const draw = (urls) => { el.innerHTML = urls.slice(0, max).map((u) => `<img src="${esc(u)}" alt="" loading="lazy" decoding="async" data-err="hide">`).join(""); };
    const urls = [...new Set(await seedCovers())];
    if (urls.length) draw(shuffle(urls));
  };
})();
