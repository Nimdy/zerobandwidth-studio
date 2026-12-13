import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * THE WORKBENCH SHOWS A RETIRED-VERSION CANDIDATE (2026-09-05). The server
 * half is held in tests/character-managed-reference-candidate-server.test.mjs;
 * this holds the surface: the easy dialog renders the retired candidate's
 * image and reason instead of asking for a new one as if nothing existed.
 */
test("the easy workbench shows the last candidate under a retired Recipe version, read-only, with its render", () => {
  const raw = readFileSync(new URL("../components/cast/character-side-profile-workbench.tsx", import.meta.url), "utf8");
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  // Registry 15 (2026-09-05 evening): a finished retired result is PROMOTED onto
  // the table, so the block shows only a retired candidate that is not the one
  // on the table, and the evidence panel prints the candidate's OWN canvas.
  assert.match(src, /\{!loading && !running && !output && projection\?\.retired\s*&& projection\.retired\.candidateId !== projection\.candidate\?\.id && \(/, "the panel appears exactly when there is no live output to show and the retired candidate is not the one on the table");
  assert.match(src, /canvas=\{\(candidate \? characterManagedReferenceRecipeForIdentity\(candidate\.recipe\)\?\.canvas : definition\.canvas\) \?\? null\}/, "the evidence panel prints the canvas of the candidate's own version, never the live one for a promoted v7");
  assert.match(src, /<Badge tone="warm">Retired Recipe<\/Badge>/);
  assert.match(src, /src=\{projection\.retired\.outputHref\}/, "the render is the retired candidate's own");
  assert.match(src, /\{projection\.retired\.reason\}/, "and the reason says what it is and what to do");
  assert.doesNotMatch(src, /projection\.retired\.[a-zA-Z]*[Aa]dopt/, "nothing on the panel adopts or runs it");
  const type = readFileSync(new URL("../lib/projects/character-managed-reference-candidate.ts", import.meta.url), "utf8");
  assert.match(type, /retired: Readonly<\{\s*recipeVersion: string;\s*candidateId: string;\s*issuedAt: string;\s*run: CharacterManagedReferenceRunSummary \| null;\s*outputHref: string \| null;\s*outputSha256: string \| null;\s*reason: string;\s*\}> \| null;/, "the projection carries it as a closed read-only shape");
});
