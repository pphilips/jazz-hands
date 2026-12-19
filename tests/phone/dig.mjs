// Digging: open a crate, tap a record, hop to a record under "Where the band
// went", and check the trail in the link grows and Back steps back through it.
import { SITE, step, check } from "./lib.mjs";

const rs = (page) => (new URL(page.url()).searchParams.get("r") || "").split(",").filter(Boolean);
const heldTitle = (page) => page.evaluate(() => document.title);

export default async function (page) {
  await step("Home: shelf shows records and a mystery sleeve", async () => {
    await page.goto(SITE, { waitUntil: "networkidle" });
    const n = await page.locator("#shelf button.cover[data-i]").count();
    check(n === 8, "Home: shelf has 8 records", String(n));
    await page.locator("#surprise").scrollIntoViewIfNeeded();
    await page.tap("#surprise");
    await page.waitForSelector("#now:not([hidden])", { timeout: 20000 });
    check(rs(page).length === 1, "Home: Surprise me holds a record", await heldTitle(page));
  });
  await step("Home: tapping a shelf record holds it", async () => {
    await page.goto(SITE, { waitUntil: "networkidle" });
    await page.tap("#shelf button.cover[data-i] >> nth=0");
    await page.waitForSelector("#now:not([hidden])", { timeout: 20000 });
    check(rs(page).length === 1, "Home: shelf record opens", await heldTitle(page));
  });
  await step("Dig: crate -> record -> band record -> Back", async () => {
    await page.goto(SITE, { waitUntil: "networkidle" });
    await page.selectOption("#seed-pick", "newyorker");
    await page.tap("#see-all");
    await page.tap("#starts button.cover >> nth=0");
    await page.waitForSelector("#now:not([hidden])", { timeout: 20000 });
    const first = await heldTitle(page);
    check(rs(page).length === 1, "Dig: tapping a crate record holds it", first);

    const band = '.divider:has-text("Where the band went") + .bin button.cover';
    await page.waitForSelector(band, { timeout: 30000 });
    await page.tap(`${band} >> nth=0`);
    await page.waitForFunction((t) => document.title !== t, first, { timeout: 20000 });
    const second = await heldTitle(page);
    check(rs(page).length === 2 && (await page.isVisible("#dig")), "Dig: hopping adds to the trail", `${rs(page).length} in trail, ${second}`);

    await page.goBack();
    await page.waitForFunction((t) => document.title === t, first, { timeout: 20000 });
    check(rs(page).length === 1, "Dig: Back returns to the first record", await heldTitle(page));
  });
}
