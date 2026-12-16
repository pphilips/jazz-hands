// Records search: type a query, tap the first result, check it opened (player
// panel stays open, or the album loads). Mouse clicks don't catch tap-only bugs
// (see PR 39), so this taps.
import { SITE, step, check, searchAndTap } from "./lib.mjs";

export default async function (page) {
  const cases = [
    { query: "miles Davis", player: "Miles Davis" },
    { query: "Bill Evans", player: "Bill Evans" },
    { query: "kind of blue" },
  ];
  for (const c of cases) {
    const label = `Records search "${c.query}"`;
    await step(label, async () => {
      await page.goto(SITE, { waitUntil: "networkidle" });
      await searchAndTap(page, "#start-search", "#start-suggest", c.query);
      await page.waitForTimeout(2500);
      if (c.player) {
        const open = await page.$eval("#sheet", (e) => !e.hidden);
        const name = await page.$eval("#sheet-name", (e) => e.textContent.trim());
        check(open && name === c.player, label, open ? `panel open: ${name}` : "panel closed");
      } else {
        check(/[?&]r=/.test(page.url()) && (await page.isVisible("#now")), label, page.url().replace(SITE, ""));
      }
    });
  }
  // The search bar on a record page.
  await step("Record page search \"bill evans\"", async () => {
    await page.goto(SITE + "?r=" + (await firstRecord(page)), { waitUntil: "networkidle" });
    await searchAndTap(page, "#search", "#suggest", "bill evans");
    await page.waitForTimeout(2500);
    const open = await page.$eval("#sheet", (e) => !e.hidden);
    check(open && (await page.textContent("#sheet-name")).trim() === "Bill Evans", "Record page search \"bill evans\"", open ? "panel open" : "panel closed");
  });
}

// Kind of Blue's ?r= value, found through the start search.
let kob;
async function firstRecord(page) {
  if (kob) return kob;
  await page.goto(SITE, { waitUntil: "networkidle" });
  await searchAndTap(page, "#start-search", "#start-suggest", "kind of blue");
  await page.waitForURL(/[?&]r=/);
  kob = new URL(page.url()).searchParams.get("r");
  return kob;
}
