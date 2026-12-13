import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/**
 * THE STRING THAT SHIPS, NOT THE STRING IN THE SOURCE (2026-09-27).
 *
 * The Canvas page read "PNG, JPEG or WebP · at least 0.5with no edge under 640px" while the source
 * said "0.5 MP with" and tests/character-source-quality.test.mjs, which reads the source's value,
 * passed. The production minifier folded `${x.toFixed(1)} MP ` + `with…` into one literal and
 * dropped " MP ". This minifies the module with the build's own SWC (compress on, as `next build`
 * runs it) and reads the folded requirement out of the output.
 */
const require = createRequire(import.meta.url);
const ROOT = process.cwd();

async function shippedRequirement() {
  const ts = require("typescript");
  const swc = require(path.join(ROOT, "node_modules/next/dist/build/swc/index.js"));
  await swc.loadBindings?.();
  const source = readFileSync(path.join(ROOT, "lib/projects/character-source-spec.ts"), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { code } = await swc.minify(js, { compress: true, mangle: true, module: true });
  /* The export is folded to one literal; find it by its fixed opening words. */
  const match = /"PNG, JPEG or WebP[^"]*"/.exec(code);
  assert.ok(match, `the requirement was not found as one folded literal in the minified module:\n${code.slice(0, 400)}`);
  return JSON.parse(match[0].replace(/\\x([0-9a-f]{2})/gi, (_, hex) => `\\u00${hex}`));
}

test("the minified upload requirement still says the megapixels and a space before the edge rule", async () => {
  const shipped = await shippedRequirement();
  assert.equal(shipped, "PNG, JPEG or WebP · at least 0.5 MP with no edge under 640px · about 1 MP is what the model actually sees");
  const { CHARACTER_SOURCE_REQUIREMENT } = await import("../lib/projects/character-source-spec.ts");
  assert.equal(shipped, CHARACTER_SOURCE_REQUIREMENT, "what ships is what the source says");
});
