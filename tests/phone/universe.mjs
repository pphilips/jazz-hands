// Universe: search finds a player on the map and opens their constellation;
// a player outside the 25,000 opens as a visiting star.
import { SITE, step, check, searchAndTap } from "./lib.mjs";

const cardName = (page) => page.textContent("#card h2").then((t) => t.trim());

export default async function (page) {
  await step("Universe search: Miles Davis constellation", async () => {
    await page.goto(SITE + "universe.html", { waitUntil: "networkidle" });
    await page.waitForSelector("#h1:has-text('The jazz universe')", { timeout: 30000 });
    await searchAndTap(page, "#q", "#hits", "miles davis", "Miles Davis");
    await page.waitForSelector('#card h2:text-is("Miles Davis")', { timeout: 20000 });
    await page.waitForSelector("#card:not([hidden]) .con li.cs", { state: "attached", timeout: 20000 }); // the card starts folded on phones
    const n = await page.locator("#card .con li.cs").count();
    check((await cardName(page)) === "Miles Davis" && n > 0 && /[?&]p=Miles-Davis\.\d+/.test(page.url()),
      "Universe search: Miles Davis constellation", `${n} clusters, ${page.url().replace(SITE, "")}`);
  });
  await step("Universe search: visiting star (Hazel Scott)", async () => {
    await page.goto(SITE + "universe.html", { waitUntil: "networkidle" });
    await page.waitForSelector("#h1:has-text('The jazz universe')", { timeout: 30000 });
    await page.tap("#q");
    await page.type("#q", "hazel scott", { delay: 40 });
    await page.waitForSelector('#hits button[data-v]:has-text("Hazel Scott")', { timeout: 20000 });
    await page.tap('#hits button[data-v]:has-text("Hazel Scott")');
    await page.waitForSelector('#card h2:text-is("Hazel Scott")', { timeout: 20000 });
    await page.waitForSelector("#card:not([hidden]) .con li.cs", { state: "attached", timeout: 20000 }); // the card starts folded on phones
    const txt = await page.textContent("#card");
    check((await cardName(page)) === "Hazel Scott" && /visiting star/i.test(txt), "Universe search: visiting star (Hazel Scott)", await cardName(page));
  });
}
