// Shared bits for the phone tests: a simulated iPhone, and a pass/fail log.
import { chromium, devices } from "playwright";

export const SITE = (process.env.SITE || "http://localhost:8000/").replace(/\/?$/, "/");

let browser;
export async function phone() {
  browser = browser || (await chromium.launch());
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  // Cover art and analytics come from other hosts; the tests don't need them.
  await ctx.route((u) => !u.href.startsWith(SITE), (r) => r.abort());
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  return page;
}
export const close = () => browser && browser.close();

let failed = 0;
export function check(ok, label, got = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${got ? ` -> ${got}` : ""}`);
  if (!ok) failed++;
}
// Runs one test; a thrown error (e.g. a timeout) counts as a failure.
export async function step(label, fn) {
  try { await fn(); } catch (e) { check(false, label, e.message.split("\n")[0]); }
}
export const failures = () => failed;

// Types into a search box and taps the first result (or the one matching `pick`).
export async function searchAndTap(page, input, list, query, pick) {
  await page.tap(input);
  await page.type(input, query, { delay: 40 });
  const sel = pick ? `${list} button:has-text("${pick}")` : `${list} button[data-i="0"]`;
  await page.waitForSelector(sel, { timeout: 20000 });
  await page.tap(sel);
}
