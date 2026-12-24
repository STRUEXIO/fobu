// Größenbudget für das Formular-Bundle (gzip). Bricht den Build ab, wenn es überschritten wird.
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BUDGET = { js: 45_000, css: 10_000 };
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const html = readFileSync(join(dist, "index.html"), "utf8");
// Nur, was index.html direkt lädt – nachgeladene Demo-Chunks zählen nicht.
const entries = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(js|css))"/g)].map((m) => ({ file: m[1], kind: m[2] }));
let failed = false;
for (const kind of ["js", "css"]) {
  const size = entries.filter((e) => e.kind === kind).reduce((s, e) => s + gzipSync(readFileSync(join(dist, e.file))).length, 0);
  const ok = size <= BUDGET[kind];
  failed ||= !ok;
  console.log(`${ok ? "✓" : "✗"} ${kind.toUpperCase()} ${(size / 1000).toFixed(1)} kB gzip (Budget ${BUDGET[kind] / 1000} kB)`);
}
const all = readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".js")).length;
console.log(`  ${all} JS-Datei(en) insgesamt im Build`);
process.exit(failed ? 1 : 0);
