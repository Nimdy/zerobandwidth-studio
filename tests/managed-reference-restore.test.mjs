import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Reopening an un-reviewed reference Run must not look like losing it.
 *
 * The owner, 2026-08-27: "I closed the side view and when I open it back up I do
 * not see the old vs new and I have to regenerate it... I never accepted the
 * side view and I should have been able to review it".
 *
 * Nothing was ever lost. Checked against the live app at the time: the
 * projection returned the candidate and a `succeeded` Run, and both comparison
 * images served 200. What was wrong was what the dialog SAID while restoring
 * it -- `runPhase` stayed null until the first poll returned, and the progress
 * label's fallback branch was an unconditional "Waiting for GPU...", under a
 * header reading "Regenerate", beside a Generate button. A producer reads that
 * as "my result is gone" and spends a GPU render getting it back.
 *
 * Asserted as source text because the alternative is rendering a 2,550-line
 * component. AGENTS.md rule 8 applies -- comments are stripped first, and this
 * asserts what MUST be present rather than what must be absent.
 */
const SOURCE = readFileSync(
  new URL("../components/cast/character-side-profile-workbench.tsx", import.meta.url),
  "utf8",
);
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("a restored Run's phase is seeded from the projection, not left null", () => {
  assert.match(
    CODE,
    /setRunPhase\(alreadyCurrent \? null : restoredRunPhase\(next\.run\?\.status\)\)/,
    "the reconnect must seed the phase it already knows, or the first render lies about it",
  );
});

test("every durable Run status maps to a phase, so none falls through to a guess", () => {
  /*
   * The seven statuses come from `CharacterManagedReferenceRunStatus`. A status
   * this function does not name returns null and the UI is back to guessing,
   * which is the defect.
   */
  const body = /function restoredRunPhase\([\s\S]*?\n}/.exec(CODE);
  assert.ok(body, "restoredRunPhase must exist");
  for (const status of ["succeeded", "running", "admitting", "queued", "claimed", "failed", "stopped"]) {
    assert.match(body[0], new RegExp(`case "${status}":`), `${status} must map to a phase`);
  }
  assert.match(body[0], /return "completed"/, "succeeded is what makes the review restorable");
});

test('"Waiting for GPU" is claimed only for a run that is actually queued', () => {
  // It was the unconditional fallback, so it described a Run that had finished
  // hours earlier. A label that cannot be known must not be asserted.
  const gpuWaits = [...CODE.matchAll(/Waiting for GPU/g)];
  assert.equal(gpuWaits.length, 1, "exactly one place may say this");
  const guarded = /runPhase === "queued"\s*\?\s*"Waiting for GPU/.test(CODE);
  assert.ok(guarded, "it must be guarded by the queued phase");
});

test("a completed-but-unreviewed Run says so, and says nothing was lost", () => {
  assert.match(CODE, /runPhase === "completed"[\s\S]{0,120}Reopening your/,
    "the header must name what is happening instead of offering to regenerate");
  assert.match(CODE, /Nothing was lost and nothing was rendered again/,
    "and the producer must be told explicitly, because the fear is the expensive part");
});

/**
 * The second half, and the one that actually cost the owner time.
 *
 * The workbench was never the problem: `generate()` returns early on a
 * succeeded, un-adopted Run and reconnects instead of rendering. Confirmed by
 * the owner after being asked to try it -- "when I clicked regenerate the old
 * generation did show up".
 *
 * The problem was that the ONLY route back to an un-reviewed result was a
 * control reading "Regenerate", on a rig where a render is the expensive thing.
 * So the more careful the producer, the more certain they were that their result
 * was gone. Nothing anywhere said a result was waiting.
 */
const PACK = readFileSync(
  new URL("../components/cast/reference-pack.tsx", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("a waiting result is announced on the tile, before anything is opened", () => {
  assert.match(PACK, /tileAwaitingReview\s*\n?\s*\?\s*"review waiting"/,
    "the tile must say so, or it is only discoverable by opening the scary button");
  assert.match(PACK, /tileAwaitingReview[\s\S]{0,80}bg-accent\/90/,
    "and must be visually distinct from Ready, which is what it used to claim");
});

test("the control that opens a waiting result does not read as spending a render", () => {
  assert.match(PACK, /awaitingReview\s*\n?\s*\?\s*"⇥ Review the waiting result"/,
    "the button must name reviewing, not regenerating");
  assert.match(PACK, /renders\s*\n?\s*nothing new/,
    "and the notice must state the cost, because the fear of the cost is what stopped the click");
});

test("the pack only claims a waiting result when the parent says there is one", () => {
  // Defaults to false: a pack that nags without evidence trains the producer to
  // ignore the one badge that matters.
  assert.match(PACK, /managedReferenceAwaitingReview\?\.\[/);
  assert.match(PACK, /\]\s*\?\?\s*false/);
});

const LIBRARY = readFileSync(
  new URL("../components/character-library.tsx", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("awaiting-review is decided by an UNADOPTED succeeded run, not merely a succeeded one", () => {
  /*
   * A Run whose id the bound view already records has been reviewed and used.
   * Nagging about it would put a permanent badge on every finished position.
   */
  assert.match(LIBRARY, /projection\.run\?\.status === "succeeded"/);
  assert.match(LIBRARY, /provenance\?\.runId !== projection\.run\.id/);
});

test("the probe is advisory: it queues nothing and cannot break the pack", () => {
  assert.match(LIBRARY, /catch \{[\s\S]{0,200}return \[target, false\] as const;/,
    "an unreadable projection must fall back to silence, never to an error");
});

/**
 * Two regressions found by the owner within minutes of the badge shipping.
 */

test("a STALE projection is never offered for review", () => {
  /*
   * The owner: "I never generated a new one I uploaded a new front full body and
   * now that is acting like I generting a new one".
   *
   * An upload writes no `viewProvenance`, so the first version of this probe
   * read "no provenance" as "never reviewed" and invited him to review a months-
   * old generated Run for a position he had just replaced with his own image.
   * The projection already reports `stale` the moment its inputs move; that is
   * the authority, and it was being ignored.
   *
   * A badge that fires on a settled position teaches the producer to ignore the
   * badge that matters.
   */
  assert.match(LIBRARY, /projection\.state === "accepted"/,
    "staleness is the projection's own answer and must gate the badge");
  // Anchored on the awaiting-review probe specifically: an unanchored
  // /const pending = / matches an unrelated one earlier in this file.
  const probe = /const pending = projection\.state[\s\S]{0,300}?;/.exec(LIBRARY);
  assert.ok(probe, "the probe must exist");
  assert.ok(
    probe[0].indexOf('state === "accepted"') < probe[0].indexOf('status === "succeeded"'),
    "the freshness test must come first, so a stale position short-circuits",
  );
});

test("the inspect dialog closes only when the workbench actually takes over", () => {
  /*
   * "it closed for some reason". The pack closed its own dialog and THEN called
   * an opener with five early returns -- unconfirmed identity, missing
   * supporting views, no bindable source, a failed source selection, a declined
   * headshot confirm. Each is a toast and a bare return, so a refusal left the
   * producer looking at nothing with a toast as the only clue.
   */
  assert.match(PACK, /if \(await openViewWorkbench\(\)\) setOpenView\(null\)/,
    "the close must be conditional on the handoff succeeding");
  assert.doesNotMatch(
    PACK.replace(/if \(await openViewWorkbench\(\)\) setOpenView\(null\);/g, ""),
    /setOpenView\(null\);\s*\n\s*openViewWorkbench\(\)/,
    "the optimistic close-then-call ordering must not come back",
  );
});

test("every refusal path in the opener reports refusal rather than silence", () => {
  const opener = /async function openManagedReferenceWorkbench\([\s\S]*?\n  \}/.exec(LIBRARY);
  assert.ok(opener, "the opener must exist");
  const bareReturns = [...opener[0].matchAll(/\n\s*return;\s*\n/g)];
  assert.equal(
    bareReturns.length,
    0,
    "a bare return is a silent refusal, and the caller has already closed its dialog",
  );
  assert.match(opener[0], /return true;/, "and success must be reported too");
});

const WORKBENCH = readFileSync(
  new URL("../components/cast/character-side-profile-workbench.tsx", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("a STALE waiting result does not keep coming back", () => {
  /*
   * The owner: "i am trying to generate a new side image for Bandwidth and the
   * old one that isnt good that was regenerate keeps popping up".
   *
   * Reconnecting to a succeeded, un-adopted Run is right -- it is what stops a
   * producer re-rendering work they already have -- but it was UNCONDITIONAL,
   * and its branch sits above the `state === "stale"` branch, so that branch
   * could never run. A candidate issued against a since-replaced identity
   * source came back forever, and the only escape was to adopt an image the
   * producer had already judged bad.
   *
   * Verified live at the time: Bandwidth's side projection read `stale` with a
   * succeeded Run from 01:52, issued before her anchors were replaced.
   */
  const branch = /next\.run\?\.status === "succeeded"[\s\S]{0,200}?\)/.exec(WORKBENCH);
  assert.ok(branch, "the reconnect branch must exist");
  assert.match(branch[0], /next\.state !== "stale"/,
    "the reconnect must yield to staleness, or the re-issue branch below is dead code");
});

test("the producer can force a new one, not only wait for the app to decide", () => {
  // Automatic behaviour being right is not the same as being able to say what
  // you want. "Keep current" and "Use new" both assume the result on screen is
  // the one being decided about; a third answer is "neither".
  assert.match(WORKBENCH, /async function generate\(forceNew = false\)/);
  assert.match(WORKBENCH, /if \(runAlreadyCurrent \|\| forceNew\)/,
    "forcing must re-issue a candidate, not reuse the spent one");
  assert.match(WORKBENCH, /Discard · generate a new one/);
});

test("the panel stops claiming a new run is pointless when the inputs changed", () => {
  /*
   * The fixed-prompt-fixed-seed notice is true and must stay -- over UNCHANGED
   * inputs a new candidate reproduces the same bytes. It is false as advice the
   * moment the inputs move, which is the only case where regenerating is worth
   * a GPU. Both are stated, and which one is emphasised follows the flag.
   */
  assert.match(WORKBENCH, /fixed prompt on a fixed seed/, "the honest warning stays");
  assert.match(WORKBENCH, /projection\?\.state === "stale"[\s\S]{0,400}?no longer bound/,
    "and the stale case must say the opposite, because it is the opposite");
});
