// Runs the phone tests against a local copy of the site (see serve.mjs).
//   node tests/phone/serve.mjs &   then   node tests/phone/run.mjs [name ...]
import { phone, close, failures } from "./lib.mjs";

const ALL = ["pages", "search", "dig", "universe", "links"];
const names = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
for (const name of names) {
  console.log(`\n# ${name}`);
  const page = await phone();
  await (await import(`./${name}.mjs`)).default(page);
  await page.context().close();
}
await close();
console.log(failures() ? `\n${failures()} failed` : "\nAll passed");
process.exit(failures() ? 1 : 0);
