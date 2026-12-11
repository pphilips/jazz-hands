/* Jazz Hands: force-directed network of musicians on The New Yorker's
 * "100 Essential Jazz Albums" (2008). D3 v7, canvas rendering, no build step.
 */
(async function () {
  "use strict";

  // --- Instrument groups -------------------------------------------------
  // The scraper keeps finer families; the graph folds them into eight hues
  // plus a gray "Other" (more than eight hues stop being distinguishable).
  const GROUPS = [
    { key: "Reeds", label: "Sax & reeds", color: "#257de0", from: ["Saxophone", "Clarinet", "Flute"] },
    { key: "Trumpet", label: "Trumpet & cornet", color: "#f47230", from: ["Trumpet"] },
    { key: "Bass", label: "Bass", color: "#00b894", from: ["Bass"] },
    { key: "Vocals", label: "Vocals", color: "#f2a600", from: ["Vocals"] },
    { key: "Trombone", label: "Trombone & tuba", color: "#ee7fac", from: ["Trombone"] },
    { key: "Drums", label: "Drums & percussion", color: "#008a17", from: ["Drums", "Percussion"] },
    { key: "Piano", label: "Piano & keys", color: "#6a4ce2", from: ["Piano & keys"] },
    { key: "Guitar", label: "Guitar & banjo", color: "#ec4647", from: ["Guitar"] },
    { key: "Other", label: "Other", color: "#9a9a9a", from: [] },
  ];
  const familyToGroup = {};
  GROUPS.forEach((g) => g.from.forEach((f) => (familyToGroup[f] = g)));
  const OTHER = GROUPS[GROUPS.length - 1];
  const groupOf = (m) => familyToGroup[m.primary_family] || OTHER;

  // --- Data ---------------------------------------------------------------
  let albumsData, musiciansData;
  if (window.JAZZ_DATA) {
    ({ albums: albumsData, musicians: musiciansData } = window.JAZZ_DATA);
  } else {
    const [a, m] = await Promise.all([
      fetch("data/albums.json").then((r) => r.json()),
      fetch("data/musicians.json").then((r) => r.json()),
    ]);
    albumsData = a.albums;
    musiciansData = m.musicians;
  }

  const albumById = new Map(albumsData.map((a) => [a.id, a]));
  const allNodes = musiciansData.map((m) => ({ ...m, group: groupOf(m) }));
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));

  // Filters. Box sets with 100+ players turn the picture into a hairball and
  // make it slow, so by default albums with big lineups are left out of the
  // links (their players still appear if they're on another album).
  const settings = { maxLineup: 30, minShared: 1, sizeBy: "leader" };
  let nodes = [], links = [], neighbors = new Map(), includedAlbums = new Set(), landmarks = new Set();

  function computeGraph() {
    includedAlbums = new Set(
      albumsData.filter((a) => a.personnel.length && a.personnel.length <= settings.maxLineup).map((a) => a.id)
    );
    // Edge weight = number of (included) albums two musicians share.
    const linkMap = new Map();
    const active = new Set();
    for (const album of albumsData) {
      if (!includedAlbums.has(album.id)) continue;
      const ids = [...new Set(album.personnel.map((p) => p.musician))].filter((id) => nodeById.has(id));
      ids.forEach((id) => active.add(id));
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const [s, t] = ids[i] < ids[j] ? [ids[i], ids[j]] : [ids[j], ids[i]];
          const key = s + "|" + t;
          let l = linkMap.get(key);
          if (!l) linkMap.set(key, (l = { source: s, target: t, weight: 0, albums: [], size: 0 }));
          l.weight += 1;
          l.albums.push(album.id);
          l.size = Math.max(l.size, ids.length);
        }
      }
    }
    links = [...linkMap.values()].filter((l) => l.weight >= settings.minShared);
    neighbors = new Map([...active].map((id) => [id, new Map()]));
    for (const l of links) {
      neighbors.get(l.source).set(l.target, l.weight);
      neighbors.get(l.target).set(l.source, l.weight);
    }
    // With a 2+ threshold, players left with no links would just float.
    nodes = allNodes.filter((n) => active.has(n.id) && (settings.minShared === 1 || neighbors.get(n.id).size > 0));
    nodes.forEach((n) => {
      n.degree = neighbors.get(n.id).size;
      n.shown_albums = n.albums.filter((id) => includedAlbums.has(id)).length;
      // Where the musician sits on the timeline: median year of their drawn albums.
      n.year = d3.median(n.albums.filter((id) => includedAlbums.has(id)), (id) => albumById.get(id).year) || 1955;
    });
    landmarks = new Set(
      [...nodes].sort((a, b) => sizeKey(b) - sizeKey(a) || b.degree - a.degree).slice(0, 16).map((n) => n.id)
    );
  }
  // Size by albums played on, or by albums led (sidemen then shrink to dots).
  const radius = (n) =>
    settings.sizeBy === "leader"
      ? (n.leader_count ? 3.5 + 3.4 * Math.sqrt(n.leader_count) : 2)
      : 2.5 + 2.4 * Math.sqrt(n.album_count);
  const sizeKey = (n) => (settings.sizeBy === "leader" ? n.leader_count * 100 + n.album_count : n.album_count);
  const roleText = (n) => {
    const side = n.album_count - n.leader_count;
    return n.leader_count
      ? `led ${n.leader_count} · sideman on ${side}`
      : `sideman on ${n.album_count} album${n.album_count > 1 ? "s" : ""}`;
  };
  computeGraph();

  // --- DOM ----------------------------------------------------------------
  const stage = document.getElementById("stage");
  const canvas = document.getElementById("graph");
  const ctx = canvas.getContext("2d");
  const tooltip = document.getElementById("tooltip");
  const panel = document.getElementById("panel");
  const panelBody = document.getElementById("panel-body");
  const search = document.getElementById("search");
  const legendEl = document.getElementById("legend");

  function updateStats() {
    const hidden = albumsData.filter((a) => a.personnel.length && !includedAlbums.has(a.id)).length;
    document.getElementById("stats").textContent =
      `${nodes.length} musicians · ${includedAlbums.size} albums${hidden ? ` (${hidden} box sets with 30+ players left out)` : ""} · ${links.length.toLocaleString()} links. `;
  }
  updateStats();

  let width = 0, height = 0, dpr = 1;
  function resize() {
    const r = stage.getBoundingClientRect();
    width = r.width; height = r.height;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    draw();
  }

  // --- State --------------------------------------------------------------
  let transform = d3.zoomIdentity;
  let selected = null;       // musician node
  let selectedAlbum = null;  // album id
  let hovered = null;
  let soloGroup = null;      // instrument family key highlighted from the legend
  let focusSet = null;       // Set of node ids in focus, or null for all

  function computeFocus() {
    if (selectedAlbum) {
      focusSet = new Set(albumById.get(selectedAlbum).personnel.map((p) => p.musician));
    } else if (selected) {
      focusSet = new Set([selected.id, ...(neighbors.get(selected.id) || new Map()).keys()]);
    } else {
      focusSet = null;
    }
  }
  const visibleGroup = (n) => !soloGroup || n.group.key === soloGroup;
  const inFocus = (n) => visibleGroup(n) && (!focusSet || focusSet.has(n.id));
  const linkInFocus = (l) => {
    if (!visibleGroup(l.source) && !visibleGroup(l.target)) return false;
    if (selectedAlbum) return l.albums.includes(selectedAlbum);
    if (selected) return l.source === selected || l.target === selected;
    return true;
  };

  // --- Timeline -----------------------------------------------------------
  // The layout doubles as a history: musicians drift along a time axis by the
  // median year of their albums (left to right on wide screens, top to bottom
  // on phones). The scale stretches the crowded 1950s-60s and squeezes the
  // sparse decades after.
  const SPAN = 1500;
  const timeAt = d3.scaleLinear().domain([1920, 1940, 1950, 1960, 1970, 2010]).range([0, 0.2, 0.38, 0.7, 0.9, 1]).clamp(true);
  const ERAS = [
    { from: 1920, to: 1932, label: "Hot jazz" },
    { from: 1932, to: 1945, label: "Swing" },
    { from: 1945, to: 1953, label: "Bebop" },
    { from: 1953, to: 1959, label: "Cool & hard bop" },
    { from: 1959, to: 1968, label: "Modal & free" },
    { from: 1968, to: 2010, label: "Later" },
  ];
  let vertical = false;
  const along = (year) => (timeAt(year) - 0.5) * SPAN;

  // --- Simulation ---------------------------------------------------------
  const sim = d3
    .forceSimulation()
    .force(
      "link",
      d3.forceLink().id((d) => d.id)
        .distance((l) => 18 + 30 / l.weight + Math.min(l.size, 30) * 0.6)
        .strength((l) => (0.15 + 0.25 * Math.min(l.weight, 4)) / Math.sqrt(Math.min(l.source.degree, l.target.degree) || 1))
    )
    .force("charge", d3.forceManyBody().strength((n) => -22 - 6 * n.album_count).distanceMax(400).theta(0.95))
    .force("collide", d3.forceCollide((n) => radius(n) + 1.5))
    .force("x", d3.forceX(0).strength(0.035))
    .force("y", d3.forceY(0).strength(0.035))
    .force("time", null)
    .alphaDecay(0.04)
    .stop();

  // Point the time axis along the long side of the screen.
  function orientTimeline() {
    const r = stage.getBoundingClientRect();
    vertical = r.height > r.width * 1.1;
    const pull = (n) => along(n.year);
    sim.force("x", vertical ? d3.forceX(0).strength(0.012) : d3.forceX(pull).strength(0.22));
    sim.force("y", vertical ? d3.forceY(pull).strength(0.22) : d3.forceY(0).strength(0.03));
  }

  function loadSimulation(warm) {
    orientTimeline();
    sim.nodes(nodes);
    sim.force("link").links(links);
    if (warm) {
      // Settle most of the layout before the first paint so the page doesn't
      // open on a hairball, then let it finish live.
      for (let i = 0; i < 160; i++) sim.tick();
      sim.alpha(0.12);
    } else {
      sim.alpha(0.6);
    }
    sim.restart();
  }
  // Redraw at most once per animation frame, however many ticks or events.
  let frame = 0;
  const requestDraw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); };
  sim.on("tick", requestDraw);
  loadSimulation(true);

  // --- Drawing ------------------------------------------------------------
  function draw() {
    if (!width) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(transform.x, transform.y);
    ctx.scale(transform.k, transform.k);
    const k = transform.k;

    drawEras(k);

    // Edges: thin gray; width grows with shared albums.
    const dimmed = [], lit = [];
    for (const l of links) (linkInFocus(l) ? lit : dimmed).push(l);
    const focusing = !!focusSet || soloGroup !== null;
    if (focusing) strokeLinks(dimmed, 0.03, k, false);
    // At rest only draw links that touch a leader; the sideman-to-sideman web
    // appears when you pick someone.
    strokeLinks(focusing ? lit : lit.filter((l) => l.source.leader_count || l.target.leader_count), focusing ? 0.6 : 0.2, k, focusing);

    // Nodes
    for (const n of nodes) {
      const on = inFocus(n);
      ctx.globalAlpha = on ? 1 : 0.12;
      // A highlighted family's sidemen grow a little so they stand out.
      const r = soloGroup && on && !n.leader_count ? Math.max(radius(n) + 1.5, 4 / k) : radius(n);
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = n.group.color;
      ctx.fill();
      ctx.lineWidth = 1.2 / k;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      if (n.leader_count) {
        // Leaders wear a dark ring outside the white one.
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 1.4 / k, 0, 2 * Math.PI);
        ctx.lineWidth = 1.4 / k;
        ctx.strokeStyle = "#191919";
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (selected) ring(selected, "#191919", 2);
    if (hovered && hovered !== selected) ring(hovered, "#191919", 1.2);

    // Labels: selected + its circle when zoomed in enough, landmarks otherwise.
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const fontPx = 11 / k;
    ctx.font = `600 ${fontPx}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    const labelled = [];
    if (focusSet) {
      const list = nodes.filter((n) => focusSet.has(n.id) && visibleGroup(n));
      labelled.push(...list);
    } else {
      for (const n of nodes) if (visibleGroup(n) && (landmarks.has(n.id) || (k > 2.2 && (n.album_count > 1 || n.leader_count)) || k > 3.5)) labelled.push(n);
    }
    // Skip labels that would collide with one already drawn (in screen px).
    const placed = [];
    labelled.sort((a, b) => (b === selected) - (a === selected) || sizeKey(b) - sizeKey(a));
    for (const n of labelled) {
      const [sx, sy] = transform.apply([n.x, n.y - radius(n)]);
      const w = ctx.measureText(n.name).width * k, h = 13;
      const box = [sx - w / 2, sy - h - 2, sx + w / 2, sy - 2];
      if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(box);
      label(n, fontPx);
    }
    ctx.restore();
  }

  // Era bands behind the graph, with their names pinned to the screen edge.
  function drawEras(k) {
    ERAS.forEach((e, i) => {
      const a = along(e.from), b = along(e.to);
      if (i % 2 === 0) {
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        vertical ? ctx.fillRect(-1e4, a, 2e4, b - a) : ctx.fillRect(a, -1e4, b - a, 2e4);
      }
    });
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `600 11px ${getComputedStyle(document.body).getPropertyValue("--text") || "sans-serif"}`;
    ctx.fillStyle = "rgba(40,40,46,0.42)";
    ctx.textBaseline = "top";
    const box = freeBox();
    for (const e of ERAS) {
      const a = along(e.from), b = along(e.to);
      const s0 = vertical ? transform.applyY(a) : transform.applyX(a);
      const s1 = vertical ? transform.applyY(b) : transform.applyX(b);
      const lim = vertical ? box.y1 : box.x1;
      if (s1 < 0 || s0 > lim) continue;
      let text = `${e.label.toUpperCase()}  ${e.from}${e.to < 2010 ? "–" + String(e.to).slice(2) : "+"}`;
      if (!vertical && ctx.measureText(text).width > s1 - Math.max(s0, 0) - 12) text = e.label.toUpperCase();
      if (vertical) {
        const y = Math.max(s0 + 6, 6);
        if (y + 14 < Math.min(s1, lim)) ctx.fillText(text, 10, y);
      } else {
        const tw = ctx.measureText(text).width;
        const x = Math.max(s0 + 8, 8);
        if (x + tw < Math.min(s1, lim) - 4) ctx.fillText(text, x, 8);
      }
    }
    ctx.restore();
  }

  function strokeLinks(list, alpha, k, emphasise) {
    // Batch by width and album size so we draw a few paths instead of
    // thousands. Links that only come from big ensembles (string sections,
    // box sets) are fainter, so small-group partnerships stand out.
    const bucket = (l) => Math.min(l.weight, 5) * 10 + (l.weight > 1 ? 0 : l.size > 30 ? 3 : l.size > 12 ? 2 : 1);
    const groups = d3.group(list, bucket);
    for (const [key, group] of groups) {
      const w = Math.floor(key / 10), sz = key % 10;
      const fade = emphasise ? 1 : [1, 1, 0.55, 0.25][sz];
      ctx.beginPath();
      for (const l of group) {
        ctx.moveTo(l.source.x, l.source.y);
        ctx.lineTo(l.target.x, l.target.y);
      }
      ctx.lineWidth = (0.5 + (w - 1) * 0.9) / Math.sqrt(k);
      const a = Math.min(1, alpha * (0.8 + 0.5 * w) * fade);
      ctx.strokeStyle = emphasise ? `rgba(60,60,60,${alpha})` : `rgba(110,110,110,${a})`;
      ctx.stroke();
    }
  }

  function ring(n, color, px) {
    ctx.beginPath();
    ctx.arc(n.x, n.y, radius(n) + 2.5 / transform.k, 0, 2 * Math.PI);
    ctx.lineWidth = px / transform.k;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function label(n, fontPx) {
    const y = n.y - radius(n) - 2 / transform.k;
    ctx.lineWidth = 3 / transform.k;
    ctx.strokeStyle = "rgba(235,235,233,0.92)";
    ctx.strokeText(n.name, n.x, y);
    ctx.fillStyle = "#17171a";
    ctx.fillText(n.name, n.x, y);
  }

  // --- Interaction --------------------------------------------------------
  function nodeAt(px, py) {
    const [x, y] = transform.invert([px, py]);
    // Hit target larger than the dot (fingers are big).
    const n = sim.find(x, y, (window.matchMedia("(pointer: coarse)").matches ? 22 : 12) / transform.k + 4);
    return n && visibleGroup(n) ? n : null;
  }

  const zoom = d3
    .zoom()
    .scaleExtent([0.15, 8])
    .on("zoom", (e) => {
      transform = e.transform;
      requestDraw();
    });

  const drag = d3
    .drag()
    .container(canvas)
    .subject((e) => {
      const [px, py] = d3.pointer(e.sourceEvent || e, canvas);
      const n = nodeAt(px, py);
      if (!n) return null;
      const [x, y] = transform.apply([n.x, n.y]);
      return { node: n, x, y };
    })
    .on("start", (e) => {
      canvas.classList.add("dragging");
      if (!e.active) sim.alphaTarget(0.2).restart();
      e.subject.node.fx = e.subject.node.x;
      e.subject.node.fy = e.subject.node.y;
    })
    .on("drag", (e) => {
      const [x, y] = transform.invert([e.x, e.y]);
      e.subject.node.fx = x;
      e.subject.node.fy = y;
    })
    .on("end", (e) => {
      canvas.classList.remove("dragging");
      if (!e.active) sim.alphaTarget(0);
      e.subject.node.fx = null;
      e.subject.node.fy = null;
    });

  d3.select(canvas).call(drag).call(zoom).on("dblclick.zoom", null);

  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const n = nodeAt(e.offsetX, e.offsetY);
    if (n !== hovered) {
      hovered = n;
      requestDraw();
    }
    if (n) showTooltip(n, e.offsetX, e.offsetY);
    else tooltip.hidden = true;
  });
  canvas.addEventListener("pointerleave", () => {
    hovered = null;
    tooltip.hidden = true;
    draw();
  });
  canvas.addEventListener("click", (e) => {
    stopTour();
    const n = nodeAt(e.offsetX, e.offsetY);
    if (n) select(n);
    else if (selected || selectedAlbum) clearSelection();
  });

  function showTooltip(n, x, y) {
    tooltip.innerHTML = `<b>${esc(n.name)}</b><br><span class="sub">${esc(n.group.label)} · ${roleText(n)} · ${n.degree} collaborators</span>`;
    tooltip.hidden = false;
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    let left = x + 14, top = y - th - 10;
    if (left + tw > width - 8) left = x - tw - 14;
    if (top < 4) top = y + 16;
    tooltip.style.left = left + "px";
    tooltip.style.top = top + "px";
  }

  function select(n, { center = false } = {}) {
    stopTour();
    selected = n;
    selectedAlbum = null;
    computeFocus();
    renderPanel();
    renderRail();
    // Frame the musician and their bandmates in the space the panel leaves free.
    // Wait a frame so the panel (a bottom sheet on phones) has its real size.
    requestAnimationFrame(() => {
      if (selected !== n) return;
      const group = nodes.filter((m) => focusSet.has(m.id));
      group.length > 1 ? fitNodes(group, 700, n) : centerOn(n, Math.max(transform.k, 1.6));
    });
    draw();
  }

  function clearSelection() {
    stopTour();
    selected = null;
    selectedAlbum = null;
    computeFocus();
    panel.hidden = true;
    renderRail();
    draw();
  }

  // Show one album's lineup: highlight it in the graph, the rail and panel.
  function selectAlbum(id, { toggle = true, fit = true } = {}) {
    selectedAlbum = toggle && selectedAlbum === id ? null : id;
    computeFocus();
    panelBody.querySelectorAll(".album").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.id === selectedAlbum)));
    updateRailState();
    if (selectedAlbum && fit) fitNodes(nodes.filter((n) => focusSet.has(n.id)));
    draw();
  }

  // Free space for the graph: not under the side panel or the album rail.
  function freeBox() {
    const mobile = width < 720;
    const right = !mobile && !panel.hidden ? 340 : 0;
    const bottom = rail.offsetHeight + (mobile && !panel.hidden ? panel.offsetHeight : 0);
    return { x0: 0, y0: 0, x1: width - right, y1: Math.max(120, height - bottom) };
  }

  function centerOn(n, k) {
    const b = freeBox();
    d3.select(canvas).transition().duration(600)
      .call(zoom.transform, d3.zoomIdentity.translate((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2).scale(k).translate(-n.x, -n.y));
  }

  // Zoom so every node in list fits the free box. With a center node, keep it
  // in the middle and size the view by its farthest bandmate.
  function fitNodes(list, duration = 650, center = null) {
    if (!list.length) return;
    const b = freeBox(), pad = 44;
    let [x0, x1] = d3.extent(list, (n) => n.x), [y0, y1] = d3.extent(list, (n) => n.y);
    if (center) {
      const dx = Math.max(center.x - x0, x1 - center.x), dy = Math.max(center.y - y0, y1 - center.y);
      [x0, x1, y0, y1] = [center.x - dx, center.x + dx, center.y - dy, center.y + dy];
    }
    const padY = Math.min(pad, (b.y1 - b.y0) / 5) + 10; // room for labels above dots
    const k = Math.max(0.3, Math.min(3, Math.min((b.x1 - b.x0 - pad * 2) / (x1 - x0 || 1), (b.y1 - b.y0 - padY * 2) / (y1 - y0 || 1))));
    const t = d3.zoomIdentity.translate((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2 + 6).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    d3.select(canvas).transition().duration(duration).call(zoom.transform, t);
  }

  // --- Album rail ---------------------------------------------------------
  // Every album on the list as a cover, in recording order. Flip through
  // them (arrows, swipe, Play) and each one lights up its lineup.
  const rail = document.getElementById("rail");
  const coversEl = document.getElementById("covers");
  const caption = document.getElementById("caption");
  const railTitle = document.getElementById("rail-title");
  const allAlbums = [...albumsData].sort((a, b) => a.year - b.year || a.rank - b.rank);
  let railAlbums = allAlbums;

  function leaderGroup(a) {
    const lead = a.personnel.find((p) => p.leader) || a.personnel[0];
    const n = lead && nodeById.get(lead.musician);
    return n ? n.group : OTHER;
  }
  function coverHTML(a, cls = "") {
    const g = leaderGroup(a);
    const ph = `<span class="ph" style="--c:${g.color}"><span class="ph-t">${esc(a.title)}</span><span class="ph-a">${esc(a.artist)}</span></span>`;
    return a.cover
      ? `<span class="art ${cls}">${ph}<img src="${esc(a.cover)}" alt="" loading="lazy" onerror="this.remove()"></span>`
      : `<span class="art ${cls}">${ph}</span>`;
  }

  function renderRail() {
    railAlbums = selected ? allAlbums.filter((a) => selected.albums.includes(a.id)) : allAlbums;
    railTitle.innerHTML = selected
      ? `<b>${esc(selected.name)}</b> · ${railAlbums.length} album${railAlbums.length > 1 ? "s" : ""}<button type="button" id="rail-all" class="linkish">All 100</button>`
      : `The shelf · <b>100 albums</b> by year`;
    const all = document.getElementById("rail-all");
    if (all) all.addEventListener("click", clearSelection);
    coversEl.innerHTML = railAlbums.map((a) => `
      <button type="button" class="cover" data-id="${esc(a.id)}" title="${esc(a.title)} (${a.year})">
        ${coverHTML(a)}<span class="yr">${a.year}</span>
      </button>`).join("");
    coversEl.querySelectorAll(".cover").forEach((b) => b.addEventListener("click", () => { stopTour(); selectAlbum(b.dataset.id); }));
    updateRailState();
  }

  function updateRailState() {
    coversEl.classList.toggle("has-current", !!selectedAlbum);
    coversEl.querySelectorAll(".cover").forEach((b) => {
      const on = b.dataset.id === selectedAlbum;
      b.setAttribute("aria-current", String(on));
      if (on) b.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    });
    const a = selectedAlbum && albumById.get(selectedAlbum);
    if (!a) {
      caption.innerHTML = `<span class="muted">Tap a cover to light up its lineup, or press play to flip through the list.</span>`;
      return;
    }
    const n = a.personnel.length;
    const note = !n ? "no personnel found" : includedAlbums.has(a.id) ? `${n} players` : `${n} players · box set, not drawn in the graph`;
    const src = a.source === "wikipedia" && a.wikipedia[0] ? a.wikipedia[0].url : a.discogs ? a.discogs.url : null;
    caption.innerHTML = `<b>${esc(a.title)}</b> <span class="muted">${esc(a.artist)} · ${a.year}${a.year_to && a.year_to !== a.year ? "–" + a.year_to : ""} · #${a.rank} · ${note}${src ? ` · <a href="${esc(src)}" target="_blank" rel="noopener">${a.source === "wikipedia" ? "Wikipedia" : "Discogs"}</a>` : ""}</span>`;
  }

  function step(dir) {
    if (!railAlbums.length) return;
    const i = railAlbums.findIndex((a) => a.id === selectedAlbum);
    const next = railAlbums[(i + dir + railAlbums.length) % railAlbums.length];
    selectAlbum(next.id, { toggle: false });
  }
  let tour = null;
  const playBtn = document.getElementById("play");
  function stopTour() {
    if (tour) clearInterval(tour);
    tour = null;
    if (playBtn) { playBtn.querySelector(".lbl").textContent = "Play"; playBtn.setAttribute("aria-pressed", "false"); }
  }
  playBtn.addEventListener("click", () => {
    if (tour) return stopTour();
    playBtn.querySelector(".lbl").textContent = "Pause";
    playBtn.setAttribute("aria-pressed", "true");
    step(1);
    tour = setInterval(() => step(1), 2600);
  });
  document.getElementById("prev").addEventListener("click", () => { stopTour(); step(-1); });
  document.getElementById("next").addEventListener("click", () => { stopTour(); step(1); });
  window.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === "ArrowRight") { stopTour(); step(1); }
    else if (e.key === "ArrowLeft") { stopTour(); step(-1); }
    else if (e.key === "Escape") { if (!about.hidden) about.hidden = true; else clearSelection(); }
  });

  function renderPanel() {
    const n = selected;
    const albums = n.albums.map((id) => albumById.get(id)).filter(Boolean).sort((a, b) => a.year - b.year);
    const collab = [...(neighbors.get(n.id) || new Map()).entries()]
      .map(([id, w]) => ({ n: nodeById.get(id), w }))
      .sort((a, b) => b.w - a.w || b.n.album_count - a.n.album_count || a.n.name.localeCompare(b.n.name));
    const credit = albums.map((a) => a.personnel.find((p) => p.musician === n.id)).filter(Boolean);
    const insts = [...new Set(credit.flatMap((c) => c.instruments))].slice(0, 6);
    const led = new Set(n.leader_albums || []);
    const withArt = albums.filter((a) => a.cover);
    const mosaic = withArt.length >= 4 ? withArt.slice(0, 4) : withArt.length ? withArt.slice(0, 1) : [];
    panel.classList.toggle("no-mosaic", !mosaic.length);
    panelBody.innerHTML = `
      <div class="handle"></div>
      ${mosaic.length ? `<div class="mosaic" style="grid-template-columns:repeat(${mosaic.length},1fr)">${mosaic.map((a) => coverHTML(a)).join("")}</div>` : ""}
      <h2>${esc(n.name)}</h2>
      <p class="role"><span class="swatch" style="background:${n.group.color}"></span>${esc(insts.join(", ") || n.group.label)}
        ${n.wikipedia ? ` · <a href="${esc(n.wikipedia)}" target="_blank" rel="noopener">Wikipedia</a>` : ""}</p>
      <div class="figs">
        <div><b>${n.album_count}</b><span>album${n.album_count > 1 ? "s" : ""} on the list</span></div>
        <div><b>${n.leader_count}</b><span>as leader</span></div>
        <div><b>${collab.length}</b><span>bandmates</span></div>
      </div>
      <h3 class="albums-sec">Albums · tap one to see its lineup</h3>
      <ul class="albums-sec">${albums.map((a) => `
        <li><button class="album" type="button" data-id="${esc(a.id)}" aria-pressed="false">
          ${coverHTML(a, "thumb")}<span class="txt"><span class="t">${esc(a.title)}</span>${led.has(a.id) ? `<span class="tag">LEADER</span>` : ""}<br>
          <span class="a">${esc(a.artist)} · ${a.year}${includedAlbums.has(a.id) ? "" : ` · box set, ${a.personnel.length} players, not drawn`}</span></span>
        </button></li>`).join("")}</ul>
      <h3>Played with</h3>
      <div class="chips">${collab.slice(0, 48).map(({ n: c, w }) => `
        <button class="chip" type="button" data-id="${esc(c.id)}"><span class="swatch" style="background:${c.group.color}"></span>${esc(c.name)}${w > 1 ? ` <span class="x">×${w}</span>` : ""}</button>`).join("")}
        ${collab.length > 48 ? `<span class="more">and ${collab.length - 48} more</span>` : ""}</div>`;
    if (window.innerWidth > 720) panel.style.top = stage.offsetTop + 8 + "px";
    else panel.style.top = "";
    panel.hidden = false;
    panel.scrollTop = 0;
    panelBody.querySelectorAll(".album").forEach((b) => b.addEventListener("click", () => { stopTour(); selectAlbum(b.dataset.id); }));
    panelBody.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => select(nodeById.get(b.dataset.id), { center: true })));
  }

  document.getElementById("close").addEventListener("click", clearSelection);
  const about = document.getElementById("about");
  document.getElementById("about-btn").addEventListener("click", () => { about.hidden = false; document.getElementById("about-close").focus(); });
  document.getElementById("about-close").addEventListener("click", () => (about.hidden = true));
  about.addEventListener("click", (e) => { if (e.target === about) about.hidden = true; });
  document.getElementById("reset").addEventListener("click", () => {
    clearSelection();
    soloGroup = null;
    renderLegend();
    search.value = "";
    zoomToFit(600);
  });

  // Search: pick from the datalist or press Enter for the best match.
  const names = document.getElementById("names");
  const fillNames = () => (names.innerHTML = [...nodes].sort((a, b) => a.name.localeCompare(b.name)).map((n) => `<option value="${esc(n.name)}"></option>`).join(""));
  fillNames();
  const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  function findByName(q) {
    q = norm(q);
    if (!q) return null;
    return (
      nodes.find((n) => norm(n.name) === q) ||
      nodes.find((n) => (n.name_variants || []).some((v) => norm(v) === q)) ||
      nodes.filter((n) => norm(n.name).includes(q)).sort((a, b) => b.album_count - a.album_count)[0] ||
      null
    );
  }
  search.addEventListener("change", () => {
    const n = findByName(search.value);
    if (n) {
      if (soloGroup && soloGroup !== n.group.key) { soloGroup = null; renderLegend(); }
      select(n, { center: true });
      search.blur();
    }
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") search.dispatchEvent(new Event("change"));
  });

  // Legend doubles as a highlighter: tap a family to light it up, tap again for everyone.
  function renderLegend() {
    const counts = d3.rollup(nodes, (v) => v.length, (n) => n.group.key);
    legendEl.innerHTML = GROUPS.filter((g) => counts.get(g.key)).map((g) => `
      <li><button type="button" data-key="${g.key}" aria-pressed="${soloGroup === g.key}" title="Highlight ${esc(g.label)}">
        <span class="swatch" style="background:${g.color}"></span>${esc(g.label)} <span class="count">${counts.get(g.key)}</span>
      </button></li>`).join("");
    legendEl.classList.toggle("has-solo", soloGroup !== null);
    legendEl.querySelectorAll("button").forEach((b) =>
      b.addEventListener("click", () => {
        const key = b.dataset.key;
        soloGroup = soloGroup === key ? null : key;
        legendEl.classList.toggle("has-solo", soloGroup !== null);
        legendEl.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.key === soloGroup)));
        draw();
      })
    );
  }
  renderLegend();

  function zoomToFit(duration = 0) {
    const [x0, x1] = d3.extent(nodes, (n) => n.x);
    const [y0, y1] = d3.extent(nodes, (n) => n.y);
    const pad = 30, b = freeBox();
    const k = Math.min(4, 0.95 * Math.min((b.x1 - pad * 2) / (x1 - x0 || 1), (b.y1 - pad * 2) / (y1 - y0 || 1)));
    const t = d3.zoomIdentity.translate(b.x1 / 2, b.y1 / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    const sel = d3.select(canvas);
    (duration ? sel.transition().duration(duration) : sel).call(zoom.transform, t);
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  window.addEventListener("resize", () => {
    resize();
    const was = vertical;
    orientTimeline();
    if (was !== vertical) { sim.alpha(0.7).restart(); setTimeout(() => zoomToFit(600), 1200); }
  });
  if (document.fonts) document.fonts.ready.then(() => requestDraw());
  resize();
  renderRail();
  zoomToFit();
  // Hide the hint after the first interaction.
  canvas.addEventListener("pointerdown", () => (document.getElementById("hint").style.opacity = 0), { once: true });
})();
