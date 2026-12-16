// A local copy of the site for the phone tests: serves the repo's files, and
// fetches data/dump/ (built at deploy time, not committed) from the live site.
//
//   node tests/phone/serve.mjs [port]   (default 8000)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LIVE = "https://pphilips.github.io/jazz-hands/";
const PORT = +(process.argv[2] || 8000);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".gz": "application/gzip", ".woff2": "font/woff2" };

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html");
  if (path.startsWith("/data/dump/")) {
    const r = await fetch(LIVE + path.slice(1)).catch(() => null);
    if (!r || !r.ok) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(PORT, () => console.log(`Serving ${ROOT} on http://localhost:${PORT}/ (data/dump from ${LIVE})`));
