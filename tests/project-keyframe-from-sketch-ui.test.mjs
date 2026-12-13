// Automatic drawing-first routing is retired. Explicit drawing/identity slots,
// exact acceptance and the sole artist render action execute in
// shot-creative-editor.test.mjs; artist-workspace.test.mjs holds the mounted
// stage owners. Canvas reference recipes remain independent of project routing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

test("Canvas character views do not import the project still picker", async () => {
  const library = await fs.readFile(new URL("../components/character-library.tsx", import.meta.url), "utf8");
  const recipes = await fs.readFile(new URL("../lib/projects/character-managed-reference-recipe.ts", import.meta.url), "utf8");
  assert.doesNotMatch(library, /shotStillActions|shotKeyframeLane/);
  assert.doesNotMatch(recipes, /shotStillActions|shotKeyframeLane|conditionedKeyframePrompt/);
});
