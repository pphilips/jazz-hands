/* Shared bits for every Jazz Hands page: the drifting wall of record sleeves.
 * fillWall(el) fills el with the New Yorker covers and the seed lists' covers,
 * shuffled, so the wall is different on each visit. */
(function () {
  "use strict";
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const NY = Array.from({ length: 100 }, (_, i) => i + 1).filter((i) => i !== 51 && i !== 86).map((i) => `covers/${String(i).padStart(3, "0")}.jpg`);
  async function seedCovers() {
    try {
      const ix = await fetch("data/seeds/index.json").then((r) => r.json());
      const lists = await Promise.all(ix.filter((x) => x.id !== "newyorker").map((x) => fetch(`data/seeds/${x.id}.json`).then((r) => r.json()).catch(() => null)));
      return lists.filter(Boolean).flatMap((l) => l.albums.map((a) => a[5]).filter(Boolean));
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
      el.innerHTML = out.slice(0, n).map((u) => `<img src="${u}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">`).join("");
    };
    draw(shuffle(NY.slice()));
    const more = await seedCovers();
    if (more.length) draw(shuffle(NY.concat(more)));
  };
})();
