// Phone tap test for the Records search: types a query on a simulated iPhone,
// taps the first result, and checks that it opened (player panel stays open, or
// the album loads). Mouse clicks don't catch tap-only bugs (see PR 39), so this
// uses touch taps.
//
//   SITE=http://localhost:8000/ node tests/phone/search-taps.mjs
//
// The page reads live player data (?data=live) because data/dump is built at deploy time.
import { chromium, devices } from "playwright";

const SITE = process.env.SITE || "http://localhost:8000/";
const url = SITE + (SITE.includes("?") ? "&" : "?") + "data=live";

const cases = [
  { box: "start", query: "miles Davis", expect: { player: "Miles Davis" } },
  { box: "start", query: "Bill Evans", expect: { player: "Bill Evans" } },
  { box: "start", query: "kind of blue", expect: { album: true } },
  // The search bar on a record page (after opening Kind of Blue).
  { box: "header", query: "bill evans", expect: { player: "Bill Evans" } },
];

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
// Cover art and analytics come from other hosts; the test doesn't need them.
await ctx.route((u) => !u.href.startsWith(SITE) && !u.href.includes("pphilips.github.io"), (r) => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

let failed = 0;
async function search(input, list, query) {
  await page.tap(input);
  await page.type(input, query, { delay: 40 });
  await page.waitForSelector(`${list} button[data-i="0"]`, { timeout: 20000 });
  await page.tap(`${list} button[data-i="0"]`);
  await page.waitForTimeout(2500);
}

for (const c of cases) {
  let ok = false, got = "";
  try {
    await page.goto(url, { waitUntil: "networkidle" });
    if (c.box === "header") {
      await search("#start-search", "#start-suggest", "kind of blue");
      await page.waitForSelector("#search", { state: "visible", timeout: 20000 });
      await search("#search", "#suggest", c.query);
    } else {
      await search("#start-search", "#start-suggest", c.query);
    }
    const sheetOpen = await page.$eval("#sheet", (e) => !e.hidden);
    const name = await page.$eval("#sheet-name", (e) => e.textContent.trim());
    if (c.expect.player) { ok = sheetOpen && name === c.expect.player; got = sheetOpen ? `panel open: ${name}` : "panel closed"; }
    else { ok = /[?&]r=/.test(page.url()); got = page.url(); }
  } catch (e) { got = e.message.split("\n")[0]; }
  console.log(`${ok ? "PASS" : "FAIL"}  ${c.box} search "${c.query}" -> ${got}`);
  if (!ok) failed++;
}
if (errors.length) { console.log("Page errors:\n  " + errors.join("\n  ")); failed++; }
await browser.close();
process.exit(failed ? 1 : 0);
