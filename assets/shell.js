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
  window.fillWall = async function (el, max = 160) {
    if (!el) return;
    const draw = (urls) => { el.innerHTML = urls.slice(0, max).map((u) => `<img src="${u}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">`).join(""); };
    draw(shuffle(NY.slice()));
    const more = await seedCovers();
    if (more.length) draw(shuffle(NY.concat(more)));
  };
})();
