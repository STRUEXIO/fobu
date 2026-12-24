// Bündelt die API inkl. Workspace-Pakete in eine Datei – das Image braucht kein node_modules.
import { build } from "esbuild";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

const result = await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  // Only unzipper.Open.s3_v3 loads the optional SDK. FoBu uses local uploads.
  external: ["@aws-sdk/client-s3"],
  metafile: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  // Einige Abhängigkeiten nutzen require(); in ESM-Bundles nachreichen.
  // Eigener Alias: Quellcode darf `createRequire` selbst importieren (z. B. pdf.ts) – sonst doppelte Deklaration.
  banner: { js: "import { createRequire as __fobuCreateRequire } from 'node:module'; const require = __fobuCreateRequire(import.meta.url);" },
  logLevel: "info",
});

// Das Bundle muss sich als ES-Modul laden lassen (frühe Fehler wie doppelte Deklarationen fallen sonst erst im Container auf).
execFileSync(process.execPath, ["--check", "dist/main.js"], { stdio: "inherit" });

// Schriften für die PDF-Antwortkopie (src/pdf.ts sucht sie unter dist/fonts).
const fontDir = join(dirname(createRequire(import.meta.url).resolve("dejavu-fonts-ttf/package.json")), "ttf");
await mkdir("dist/fonts", { recursive: true });
for (const f of ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"]) await copyFile(join(fontDir, f), join("dist/fonts", f));

if (process.env.FOBU_BUILD_META) await writeFile(process.env.FOBU_BUILD_META, JSON.stringify(result.metafile));

// The Node entry point reads this table relative to the generated bundle.
const fontRequire = createRequire(createRequire(import.meta.url).resolve("fontkit"));
const unicodeDir = dirname(fontRequire.resolve("unicode-properties"));
await copyFile(join(unicodeDir, "data.trie"), "dist/data.trie");
