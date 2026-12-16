// Links between pages: old Players links forward to Universe, a Records player
// panel links to their constellation, and Universe hands album searches to Records.
import { SITE, step, check, searchAndTap } from "./lib.mjs";

export default async function (page) {
  await step("Old artist.html?p= link forwards to Universe", async () => {
    await page.goto(SITE + "artist.html?p=Miles-Davis.23755", { waitUntil: "networkidle" });
    await page.waitForSelector("#card:not([hidden]) h2", { timeout: 30000 });
    const name = (await page.textContent("#card h2")).trim();
    check(/universe\.html\?p=Miles-Davis\.23755/.test(page.url()) && name === "Miles Davis", "Old artist.html?p= link forwards to Universe", `${page.url().replace(SITE, "")}, ${name}`);
  });
  await step("Records player panel -> See their constellation", async () => {
    await page.goto(SITE, { waitUntil: "networkidle" });
    await searchAndTap(page, "#start-search", "#start-suggest", "bill evans");
    await page.waitForSelector("#sheet:not([hidden]) #sheet-graph", { timeout: 20000 });
    await page.waitForFunction(() => /universe\.html\?p=/.test(document.getElementById("sheet-graph").href), null, { timeout: 20000 });
    await page.tap("#sheet-graph");
    await page.waitForSelector("#card:not([hidden]) h2", { timeout: 30000 });
    const name = (await page.textContent("#card h2")).trim();
    check(name === "Bill Evans", "Records player panel -> See their constellation", `${page.url().replace(SITE, "")}, ${name}`);
  });
  await step("Universe -> look for albums in Records", async () => {
    await page.goto(SITE + "universe.html", { waitUntil: "networkidle" });
    await page.waitForSelector("#h1:has-text('The jazz universe')", { timeout: 30000 });
    await page.tap("#q");
    await page.type("#q", "kind of blue", { delay: 40 });
    await page.waitForSelector("#hits a.to-rec", { timeout: 20000 });
    await page.tap("#hits a.to-rec");
    await page.waitForSelector('#start-suggest:not([hidden]) button:has-text("Kind Of Blue")', { timeout: 20000 });
    check(/index\.html\?q=kind/.test(page.url()), "Universe -> look for albums in Records", page.url().replace(SITE, ""));
  });
}
