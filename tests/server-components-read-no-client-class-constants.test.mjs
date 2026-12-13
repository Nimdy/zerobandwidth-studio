/**
 * A SERVER COMPONENT NEVER READS A CLASS STRING FROM THE CLIENT PRIMITIVES MODULE (2026-11-16, deploy 68).
 *
 * components/ui/primitives.tsx is "use client". A server component may RENDER its components (Panel, Heading), but a
 * plain export it reads as a value (PANEL_1, PILL, panelSurface(), buttonClass() ...) reaches the server as a client
 * reference, not a string. The About page put `${PANEL_1}` in a class attribute and the served HTML carried
 * `function(){throw Error("Attempted to call PANEL_1() from the server ...")}` instead of the surface: square corners,
 * no borders, and no test saw it, because the component runtime does not model the server/client boundary.
 * This reads the source: every .tsx under app/ and components/ without "use client" that imports a non-component
 * export of the primitives module fails here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const PRIMITIVES = readFileSync(path.join(ROOT, "components/ui/primitives.tsx"), "utf8");

/* The primitives module's exports that are values, not components: constants and lower-case helper functions. */
const VALUE_EXPORTS = new Set([
  ...[...PRIMITIVES.matchAll(/^export const ([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(.*)$/gm)].filter((m) => !/^React\.(forwardRef|memo)\b/.test(m[2])).map((m) => m[1]),
  ...[...PRIMITIVES.matchAll(/^export function ([a-z][A-Za-z0-9_]*)\s*\(/gm)].map((m) => m[1]),
]);

function sources(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) return sources(abs);
    return entry.endsWith(".tsx") ? [abs] : [];
  });
}

test("the primitives module is a client module with class-string exports (the premise of this check)", () => {
  assert.match(PRIMITIVES, /^"use client";/);
  for (const name of ["PANEL_1", "PANEL_2", "PILL", "PAGE_TITLE", "panelSurface"]) assert.ok(VALUE_EXPORTS.has(name), name);
  for (const name of ["Panel", "Heading", "PageHeader", "Button"]) assert.ok(!VALUE_EXPORTS.has(name), `${name} is a component`);
});

test("no server component reads a class string from the client primitives module", () => {
  const found = [];
  for (const abs of [...sources(path.join(ROOT, "app")), ...sources(path.join(ROOT, "components"))]) {
    const src = readFileSync(abs, "utf8");
    if (/^\s*["']use client["'];/.test(src)) continue;
    for (const match of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']@\/components\/ui\/primitives["']/g)) {
      const names = match[1].split(",").map((part) => part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]).filter(Boolean);
      for (const name of names) if (VALUE_EXPORTS.has(name)) found.push(`${path.relative(ROOT, abs)}: ${name}`);
    }
  }
  assert.deepEqual(found, [], `a server component reads these as values; they arrive as client references, not strings:\n${found.join("\n")}`);
});
