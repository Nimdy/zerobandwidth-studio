import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import {
  MANAGED_CHARACTER_RENDERING_ENABLED,
  MANAGED_CHARACTER_RENDERING_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";

const source = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/**
 * Ordering assertions search source text, so a doc comment that NAMES a heavy
 * call reads as the call itself. Blank comments out, keeping newlines so any
 * position maths stays honest.
 */
function code(path) {
  return source(path)
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

test("legacy managed character generation is fail-closed during recovery", () => {
  assert.equal(MANAGED_CHARACTER_RENDERING_ENABLED, false);
  assert.match(MANAGED_CHARACTER_RENDERING_PAUSED_MESSAGE, /retired from the public-alpha surface/i);
  assert.match(MANAGED_CHARACTER_RENDERING_PAUSED_MESSAGE, /sovereign Recipe/i);
  assert.match(MANAGED_CHARACTER_RENDERING_PAUSED_MESSAGE, /complete Generation Receipt/i);
  assert.doesNotMatch(MANAGED_CHARACTER_RENDERING_PAUSED_MESSAGE, /returns after/i);

  /*
   * A loop here read the POST bodies of characters/[id]/shots and
   * characters/[id]/looks/[lookId]/render and asserted the flag guard ran before
   * reconcileHeavyLibrary, prepareEngine or queuePrompt. Both routes were
   * deleted on 2026-08-23, so the flag above now has no POST left to hold.
   *
   * The flag and its message keep their assertions because stored records still
   * name this lane, and a producer who reaches one must be told it is retired
   * rather than coming back.
   */
});

test("the text-only bootstrap flag and its route are gone, not merely off", () => {
  /*
   * REPLACED 2026-08-18. This asserted a narrowed re-admission:
   * CHARACTER_TEXT_BOOTSTRAP_ENABLED let a text-only z-image render through
   * `app/api/characters/[id]/render/route.ts` while the managed lane stayed
   * paused, because generating a view required a confirmed Source Artifact and
   * the only way to get one was to generate a view — a deadlock that arrived on
   * 2026-07-08 and outlived the model it came with.
   *
   * The flag's own note said the real landing was "promoting this lane to a
   * sovereign Workflow Package with declared slots and a Generation Receipt".
   * That landed. `character-reference@1` admits through the pinned z-image
   * package, writes a receipt, claims per view by compare-and-swap and binds the
   * first headshot as the identity source on adoption — which keeps the deadlock
   * closed without a flag narrowing which requests may run.
   *
   * So the assertion inverts: the escape hatch must be ABSENT, and the managed
   * pause it was carved out of must still hold.
   */
  const authority = code("lib/recovery/authority.ts");
  assert.doesNotMatch(authority, /export const CHARACTER_TEXT_BOOTSTRAP_ENABLED/);
  assert.doesNotMatch(authority, /export const CHARACTER_TEXT_BOOTSTRAP_PAUSED_MESSAGE/);
  assert.equal(MANAGED_CHARACTER_RENDERING_ENABLED, false);

  // The legacy route is deleted, not disabled. A file that still exists is a
  // file somebody re-enables.
  assert.equal(
    existsSync(new URL("../app/api/characters/[id]/render/route.ts", import.meta.url)),
    false,
    "the unreceipted character render route must not exist",
  );

  // And what replaced it admits through the package, not a direct queue.
  const packaged = code("app/api/characters/[id]/reference-render/route.ts");
  assert.match(packaged, /admitCharacterReference/);
  assert.doesNotMatch(packaged, /queuePromptWithId|claimHeavyLibrary|getTemplate/);
});

test("polling resolves an admitted render even while generation is paused", () => {
  // Admitting work and then refusing to observe it is worse than refusing the
  // work: the producer cannot tell slow from dead. The GET here submits nothing,
  // claims nothing and loads nothing — it reads ComfyUI history and applies a
  // pure rule — so pausing it could only ever hide a render already running.
  // It did: the bootstrap headshot completed on disk while every poll returned
  // "held" and the card showed "generating…" indefinitely.
  const body = code("app/api/characters/[id]/reference-render/route.ts");
  const get = sectionFrom(body, "export async function GET");
  assert.ok(get.length > 0);
  assert.doesNotMatch(get, /MANAGED_CHARACTER_RENDERING_ENABLED/);
  assert.doesNotMatch(get, /generation-paused/);
  // Still observation only — no admission or heavy work may appear here.
  for (const heavy of [
    "queuePromptWithId(",
    "claimHeavyLibrary(",
    "prepareEngine(",
    "prepareHeavyLibraryEngine(",
    "reconcileHeavyLibrary(",
  ]) {
    assert.ok(!get.includes(heavy), `GET must not ${heavy}`);
  }
  // And no mutation: this route was removed from the paused-poller list in
  // unpackaged-generation-recovery.test.mjs on the strength of being a pure
  // projection, so that has to stay true here.
  for (const write of [
    "settleViewRenders(",
    "beginCharacterViewRenders(",
    "updateCharacter(",
    "freeAfterLibraryRender(",
  ]) {
    assert.ok(!get.includes(write), `GET must not ${write}`);
  }
});

test("the packaged lane grounds on nothing and queues nothing itself", () => {
  /*
   * Qwen-Image-Edit entered on 2026-07-06 to hold a face for LTX 2.3 and brought
   * the whole heavy lease with it. 2.5 takes identity from ONE image, so a
   * generated turnaround is a reference-sheet panel rather than the identity.
   *
   * Rewritten 2026-08-18 for the packaged lane. The list below used to also
   * assert `prepareEngine("z-image")` on the route — correct for a route that
   * queued ComfyUI itself, and wrong now: `character-reference@1` admits a
   * Workflow Package and the WORKER owns the engine preparation, the GPU lease
   * and the settlement. Asserting it here would demand the route do something it
   * must not do.
   */
  const body = code("app/api/characters/[id]/reference-render/route.ts");
  for (const gone of [
    "buildQwenKeyframe",
    "qwen-image-edit",
    "wantGround",
    "prepareHeavyLibraryEngine",
    "claimHeavyLibrary",
    "beginHeavyWatch",
    "queuePromptWithId",
    "getTemplate",
  ]) {
    assert.ok(!body.includes(gone), `${gone} must be gone from character view generation`);
  }
  // Engine preparation moved to the adapter, where the worker reads it.
  const adapter = code("lib/projects/workflow-package-resource-adapter.ts");
  assert.match(adapter, /CHARACTER_REFERENCE_WORKFLOW_PACKAGE_RESOURCE_ADAPTER/);
  assert.match(adapter, /enginePreparation: \(payload\) => \(\{ engine: payload\.engine/);
});

test("the active project Qwen path submits declared content without the disputed realism recipe", () => {
  const renderStage = source("lib/projects/render-stage-server.ts");
  assert.doesNotMatch(renderStage, /PROVEN: training-free 0\.578|Reference-identity keyframe|identity-locked clip/);
  assert.doesNotMatch(renderStage, /natural skin texture with pores|anti-CGI negative are REQUIRED/);
  assert.match(renderStage, /Conditioned keyframe · Qwen reference input/);
});

test("starting or adopting a new keyframe invalidates old QA and clip provenance", () => {
  const renderResult = source("lib/projects/render-result.ts");
  assert.match(renderResult, /stage: "keyframe"[^\n]+qa: null/);
  assert.match(renderResult, /export function adoptKeyframe[\s\S]+?qa: null/);
  assert.match(renderResult, /stage: "keyframe"[^\n]+clipRunId: null/);
  assert.match(renderResult, /export function adoptKeyframe[\s\S]+?clipRunId: null/);

  const keyframeRoute = source("app/api/projects/[projectId]/shots/[shotId]/keyframe/route.ts");
  assert.match(keyframeRoute, /commitShotKeyframeAdoption/);
  assert.doesNotMatch(keyframeRoute, /updateShot\(/);
  assert.match(source("lib/projects/store.ts"), /commitShotKeyframeAdoption[\s\S]+?clipRunId: next\.clipRunId/);

  for (const path of [
    "lib/projects/render-stage-server.ts",
    "lib/projects/render-job-server.ts",
  ]) {
    const body = source(path);
    assert.match(body, /clipRunId: (?:reset|clipReset)\.clipRunId/);
  }
});
