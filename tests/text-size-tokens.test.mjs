/**
 * ONE TYPE RAMP (Wave 2, item 2.7, 2026-09-27).
 *
 * The cockpit's dense sizes had tokens (`--text-3xs`, `--text-2xs`) with ZERO uses, beside 1,650
 * hand-typed `text-[9px]`, `text-[10px]` and `text-[11px]`. A codemod moved every one onto
 * `text-3xs`, `text-2xs` and `text-meta` (`app/globals.css`), which compile to the same font-size,
 * so the change was measured as a pixel diff rather than assumed. This keeps the one-offs from
 * coming back: a new `text-[10px]` is the start of the next 1,650.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const ONE_OFF = /(?<![\w\-[])text-\[(9|10|11)px\]/g;
const TOKEN = { 9: "text-3xs", 10: "text-2xs", 11: "text-meta" };

function sources(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) return sources(abs);
    return /\.(tsx|ts)$/.test(entry) ? [abs] : [];
  });
}

test("no screen types a 9, 10 or 11px size by hand; the ramp's tokens carry them", () => {
  const found = [];
  for (const file of ["components", "app"].flatMap((dir) => sources(path.join(ROOT, dir)))) {
    readFileSync(file, "utf8").split("\n").forEach((line, index) => {
      for (const match of line.matchAll(ONE_OFF)) {
        found.push(`${path.relative(ROOT, file)}:${index + 1} ${match[0]} -> ${TOKEN[match[1]]}`);
      }
    });
  }
  assert.deepEqual(found, [], `use the type ramp's token instead:\n${found.join("\n")}`);
});

test("the ramp's tokens exist, so a token class is never a class with no CSS", () => {
  const css = readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
  assert.match(css, /--text-3xs:\s*0\.5625rem/);
  assert.match(css, /--text-2xs:\s*0\.625rem/);
  assert.match(css, /--text-meta:\s*0\.6875rem/);
});
