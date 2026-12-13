import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/*
 * THE DESCRIPTION IS THE RECORD; THE BUILDER MUST NOT EAT IT (2026-09-05).
 *
 * The casting room makes a BEING official with its anatomy as the description
 * and no builder config, because no dropdown can hold "a body of translucent
 * particle-filament ... a ring-glyph core ... a tail of cyan ribbons". The
 * owner opened Edit on that record, touched the builder, pressed Save, and the
 * stored description became "" (after "late 30s man, tan skin, blue eyes" from
 * a photo measurement). Every render reads the description. The create form
 * had been guarded since 2026-08-28; the Edit card, the look editor and
 * "Measure from photo" (removed with InsightFace, 2026-12-06) had not, and the guard test sliced only the first copy.
 * One rule, one place, and this file holds every caller. Each rule below was
 * broken on purpose and watched fail.
 */
const C = await import("@/lib/projects/character-config");
const ANATOMY = "A man's broad shoulders, flat masculine chest, and straight hips; body made of translucent particle-filament in electric cyan #00F0FF and deep blue #0A1BFF. A ring-glyph core pulses at the chest. Below the hips, the body dissolves into a tail of cyan ribbons, no feet. Face: two eyes of white light, no expression.";

test("the compiler owns a description only while it is empty or exactly its own last output", () => {
  assert.equal(C.descriptionIsBuilderOwned("", undefined), true);
  assert.equal(C.descriptionIsBuilderOwned("   ", {}), true);
  const cfg = { gender: "man", age: "late 30s", skinTone: "tan", eyeColor: "blue" };
  assert.equal(C.compileCharacter(cfg), "late 30s man, tan skin, blue eyes");
  assert.equal(C.descriptionIsBuilderOwned("late 30s man, tan skin, blue eyes", cfg), true);
  assert.equal(C.descriptionIsBuilderOwned(ANATOMY, undefined), false, "the casting room's being, no config: authored");
  assert.equal(C.descriptionIsBuilderOwned(ANATOMY, cfg), false, "authored, whatever the fields say");
  assert.equal(C.descriptionIsBuilderOwned("late 30s man, tan skin, blue eyes", { gender: "man" }), false, "a compiled sentence the CURRENT fields no longer produce was edited by hand since");
});

test("a builder change rewrites only a description the compiler owns", () => {
  const before = { gender: "man" };
  const after = { gender: "man", eyeColor: "blue" };
  assert.equal(C.descriptionAfterBuilderChange("", undefined, after), "man, blue eyes");
  assert.equal(C.descriptionAfterBuilderChange("man", before, after), "man, blue eyes", "still the compiler's: it follows the fields");
  assert.equal(C.descriptionAfterBuilderChange(ANATOMY, before, after), ANATOMY, "authored: the producer's, untouched");
  assert.equal(C.descriptionAfterBuilderChange(ANATOMY, {}, { eyeColor: "blue" }), ANATOMY, "a casting-made being, no config, one dropdown pick: unchanged");
  assert.equal(C.descriptionAfterBuilderChange(ANATOMY, undefined, { gender: "woman", age: "late 30s", skinTone: "warm golden", hairColor: "blue" }), ANATOMY, "the measured wisp of 2026-08-28: unchanged");
});

test("every builder path in the studio goes through the one rule", () => {
  const raw = readFileSync(new URL("../components/character-library.tsx", import.meta.url), "utf8");
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const setFields = [...src.matchAll(/function setField\(/g)];
  assert.equal(setFields.length, 3, "three builder forms: create, the Edit card, the look editor");
  for (const match of setFields) {
    const block = src.slice(match.index, src.indexOf("\n  }\n", match.index));
    assert.match(block, /descriptionAfterBuilderChange\(current, c, next\)/, `setField at ${match.index} must ask the one rule`);
    assert.doesNotMatch(block, /compileCharacter\(next\)/, `setField at ${match.index} must not compile on its own`);
  }
  assert.doesNotMatch(src, /\n\s*setDesc\(compileCharacter\(next\)\);/, "no unconditional live-compile anywhere");
  assert.doesNotMatch(src, /\n\s*setDescription\(compileCharacter\(next\)\);/);
  assert.match(src, /!descriptionIsBuilderOwned\(desc, config\) && \(/, "the Edit form says whose the description is");
  assert.match(raw, /The fields\s+above don&apos;t rewrite it; clear it to build a new one from them\./, "and how to rebuild deliberately");
});
