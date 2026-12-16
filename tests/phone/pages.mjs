// Every page loads on a phone with no script errors, and every page at the
// repo root is copied into the deploy (About was nearly left out once).
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { SITE, step, check } from "./lib.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PAGES = [
  { path: "", ready: "#start:not([hidden]) #start-search" },
  { path: "universe.html", ready: "#h1:has-text('The jazz universe')" },
  { path: "about.html", ready: "h1" },
  { path: "newyorker.html", ready: "#graph" },
];

export default async function (page) {
  await step("Deploy copies every page", async () => {
    const yml = await readFile(ROOT + ".github/workflows/pages.yml", "utf8");
    const cp = (yml.match(/cp -r ([^\n]*)_site/) || [])[1] || "";
    const pages = (await readdir(ROOT)).filter((f) => f.endsWith(".html"));
    const missing = pages.filter((f) => !cp.split(/\s+/).includes(f));
    check(!missing.length, "Deploy copies every page", missing.length ? `missing from pages.yml: ${missing.join(", ")}` : `${pages.length} pages`);
  });
  for (const p of PAGES) {
    const label = `Page loads: /${p.path}`;
    await step(label, async () => {
      page.errors.length = 0;
      const res = await page.goto(SITE + p.path, { waitUntil: "networkidle" });
      await page.waitForSelector(p.ready, { timeout: 20000 });
      await page.waitForTimeout(500);
      check(res.ok() && !page.errors.length, label, page.errors.join(" | ") || `HTTP ${res.status()}`);
    });
  }
}
