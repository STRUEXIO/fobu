import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
const ts = createRequire(new URL("../apps/builder/package.json", import.meta.url))("typescript");
let failed = false;
function fail(file, key) {
  console.error(file, key);
  failed = true;
}
const params = s => (s.match(/\{\d+\}|\{\{[^{}]+\}\}/g) ?? []).sort().join(",");
for (const part of ["apps/builder", "apps/api", "apps/renderer", "packages/engine"]) {
  const root = join(part, "src");
  const file = join(root, part === "packages/engine" ? "engineMessages.ts" : "messages.en.ts");
  const data = readFileSync(file, "utf8");
  const messages = JSON.parse(data.slice(data.indexOf("{"), data.lastIndexOf("}") + 1));
  for (const [key, value] of Object.entries(messages)) {
    if (!value.trim() || params(key) !== params(value)) fail(file, key);
  }
  for (const name of readdirSync(root, {recursive:true}).filter(n => /\.tsx?$/.test(n))) {
    const path = join(root, name);
    const source = ts.createSourceFile(path, readFileSync(path,"utf8"), ts.ScriptTarget.Latest, true);
    function walk(node) {
      if (ts.isCallExpression(node) && node.expression.getText(source) === "uiText") {
        const first = node.arguments[0];
        if (first && ts.isStringLiteral(first)) {
          const key = first.text;
          if (!Object.hasOwn(messages, key) || [...key.matchAll(/\{(\d+)\}/g)].some(m => Number(m[1]) >= node.arguments.length - 1)) fail(path, key);
        }
      }
      ts.forEachChild(node, walk);
    }
    walk(source);
  }
  console.log(part, Object.keys(messages).length);
}
if (failed) process.exitCode = 1;
