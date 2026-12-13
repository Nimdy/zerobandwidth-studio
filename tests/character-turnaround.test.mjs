import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * THE TURNAROUND (2026-09-04): the machine's half of the studio's lifecycle
 * for the NEXT view a character lacks, with the review left to the artist.
 * The owner: "the char when it was created didn't have the other views...
 * they all look flat and the 3 shot is side [wrong]", and "the AI Director
 * should also let the user know this once the char draft is approved."
 *
 * 2026-09-05: the Full Body comes first and is the turns' Image 1; ONE view
 * per press (adopting one stales a candidate issued beside it); a turn from
 * the body draws its seed; reconnect before issuing; a failed Run replays
 * its own seed. Every rule below was broken on purpose and watched fail.
 */
const T = await import("@/lib/projects/character-turnaround-server");
const R = await import("@/lib/projects/character-managed-reference-recipe");

const REF = (name, subfolder = "character-library/c1") => ({ filename: name, subfolder, type: "output" });
const HEADSHOT = REF("upload-headshot.png");
const BODY = REF("body_00001_.png", "character-library/full-body-candidates");
const SHA = "a".repeat(64);
const selectedHeadshot = () => ({
  ref: HEADSHOT, artifactId: `sha256:${SHA}`, artifactSha256: SHA, byteLength: 12, provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-05T00:00:00.000Z",
});
const reviewedBody = () => ({
  version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "adopt-1", runId: "run-1", candidateId: "cand-1", acceptanceId: "acc-1",
  outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: "3".repeat(64), byteLength: 4321,
  humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-09-05T01:43:02.000Z",
});
/** A character with a reviewed Full Body: the turns bind it. */
const withReviewedBody = (views = { headshot: HEADSHOT, body: BODY }) => ({
  id: "c1", name: "Zero", sourceArtifact: selectedHeadshot(), views, viewProvenance: { body: reviewedBody() },
});
const candidateFor = (definition, n, seed = definition.seed) => ({
  id: `cand-${definition.targetView}-${n}`, characterId: "c1", targetView: definition.targetView, candidateSha256: "a".repeat(64),
  intent: { exactPromptSha256: definition.exactPromptSha256, seed }, intentSha256: "b".repeat(64), sourceSnapshotSha256: "c".repeat(64), targetSlotSnapshotSha256: "d".repeat(64), characterRevision: 3,
});
const acceptanceFor = (candidate) => ({
  characterId: candidate.characterId, targetView: candidate.targetView, candidateId: candidate.id, candidateSha256: candidate.candidateSha256,
  exactPromptSha256: candidate.intent.exactPromptSha256, intentSha256: candidate.intentSha256, sourceSnapshotSha256: candidate.sourceSnapshotSha256,
  targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256, characterRevision: candidate.characterRevision, id: `acc-${candidate.id}`,
});
const READY = { state: "ready", candidate: null, run: null };
const deps = (character, extra = {}) => {
  const calls = [];
  return {
    calls,
    getCharacter: async () => character,
    project: async () => READY,
    issue: async (definition, characterId, request) => { calls.push(["issue", definition.targetView, request]); return { candidate: candidateFor(definition, 1) }; },
    accept: async (definition, characterId, proof) => {
      calls.push(["accept", definition.targetView, proof.candidateId]);
      assert.equal(proof.exactPromptSha256, definition.exactPromptSha256, "the acceptance proof is the candidate's own");
      return { acceptance: acceptanceFor(candidateFor(definition, 1)) };
    },
    admit: async (definition, input) => { calls.push(["admit", definition.targetView, input.candidateId, input.authorization.candidateId]); return { runId: `run-${definition.targetView}` }; },
    ...extra,
  };
};

test("the views a character lacks, in the lifecycle's order", () => {
  assert.deepEqual(T.characterTurnaroundMissing({ views: { headshot: HEADSHOT } }), ["body", "side", "back"]);
  assert.deepEqual(T.characterTurnaroundMissing({ views: { headshot: HEADSHOT, body: BODY, side: REF("s.png") } }), ["back"]);
  assert.deepEqual(T.characterTurnaroundMissing({ views: { body: BODY, side: REF("s.png"), back: REF("k.png") } }), []);
  assert.deepEqual(T.characterTurnaroundMissing(null), ["body", "side", "back"]);
  assert.deepEqual(T.CHARACTER_TURNAROUND_VIEWS, ["body", "headshot", "side", "back"], "the Headshot is a turnaround view for a character sourced from its full-body front (#169)");
});

test("one view per press: with the Full Body reviewed, the Side is issued from the body on another seed and the Back waits; the next press issues the Back", async () => {
  const d = deps(withReviewedBody());
  const result = await T.makeCharacterTurnaround("c1", d);
  assert.equal(result.outcome, "advanced");
  assert.deepEqual(result.present, ["body"]);
  assert.deepEqual(result.queued.map((q) => [q.view, q.runId, q.candidateId]), [["side", "run-side", "cand-side-1"]]);
  assert.deepEqual(result.waiting.map((w) => w.view), ["back"]);
  assert.match(result.waiting[0].reason, /the Side comes first; adopting it changes the record/, "the Back waits in the turnaround's own words");
  assert.deepEqual(d.calls.map((c) => c.slice(0, 2)), [["issue", "side"], ["accept", "side"], ["admit", "side"]], "issue, accept, admit for the Side only");
  assert.deepEqual(d.calls[0][2], { seed: "another" }, "a turn drawn from the body draws its seed");
  assert.equal(d.calls[2][3], "cand-side-1", "the authorization proof names the exact candidate");

  const d2 = deps(withReviewedBody({ headshot: HEADSHOT, body: BODY, side: REF("side_00001_.png", "character-library/side-candidates") }));
  const second = await T.makeCharacterTurnaround("c1", d2);
  assert.deepEqual(second.queued.map((q) => q.view), ["back"]);
  assert.deepEqual(d2.calls[0], ["issue", "back", { seed: "another" }]);
  assert.deepEqual(second.waiting, []);
});

/*
 * A CHARACTER MADE FROM A FULL-BODY PICK (#169): its source is its front, the
 * whole figure. The Full Body is re-drawn from it, the Headshot is made from
 * it, and the artist confirms the Headshot as the identity source before the
 * Side and the Back, because confirming stales every candidate issued before.
 */
test("a character made from a full-body pick: the Full Body, then the Headshot from its front, then the artist's confirmation before the Side and the Back", async () => {
  const FRONT = REF("proof-front-1.png");
  const selectedFront = () => ({ ...selectedHeadshot(), ref: FRONT, selectedFrom: { kind: "managed-view", view: "front" } });
  const bare = { id: "c1", name: "Zero", sourceArtifact: selectedFront(), views: { front: FRONT } };
  assert.deepEqual(T.characterTurnaroundMissing(bare), ["body", "headshot", "side", "back"]);
  const d1 = deps(bare);
  const r1 = await T.makeCharacterTurnaround("c1", d1);
  assert.deepEqual(r1.queued.map((q) => q.view), ["body"]);
  assert.deepEqual(r1.waiting.map((w) => w.view), ["headshot", "side", "back"]);
  for (const w of r1.waiting) assert.match(w.reason, /the Full Body comes first/);

  const bodied = { ...bare, views: { front: FRONT, body: BODY }, viewProvenance: { body: reviewedBody() } };
  const d2 = deps(bodied);
  const r2 = await T.makeCharacterTurnaround("c1", d2);
  assert.deepEqual(r2.queued.map((q) => q.view), ["headshot"], "the Headshot is made next, from the front");
  assert.deepEqual(d2.calls.map((c) => c.slice(0, 2)), [["issue", "headshot"], ["accept", "headshot"], ["admit", "headshot"]]);
  assert.deepEqual(r2.waiting.map((w) => w.view), ["side", "back"]);
  for (const w of r2.waiting) assert.match(w.reason, /the Headshot comes first; review and adopt it in the studio, confirm it as the identity source/);

  const unconfirmed = { ...bodied, views: { front: FRONT, body: BODY, headshot: HEADSHOT } };
  const d3 = deps(unconfirmed);
  const r3 = await T.makeCharacterTurnaround("c1", d3);
  assert.deepEqual(r3.present, ["body", "headshot"]);
  assert.deepEqual(r3.queued, []);
  assert.match(r3.waiting.find((w) => w.view === "side").reason, /confirm the adopted Headshot as the identity source in the studio first/);
  assert.deepEqual(d3.calls, [], "no turn is issued before the confirmation that would stale it");

  const confirmed = { ...unconfirmed, sourceArtifact: selectedHeadshot() };
  assert.deepEqual(T.characterTurnaroundMissing(confirmed), ["side", "back"], "confirmed, the Headshot is the source, not a view to make");
  const d4 = deps(confirmed);
  const r4 = await T.makeCharacterTurnaround("c1", d4);
  assert.deepEqual(r4.queued.map((q) => q.view), ["side"], "the Side turns the adopted Full Body");
});

test("the Full Body comes first: on a headshot-only character the body is issued on the Recipe's seed and both turns wait, unissued", async () => {
  const d = deps({ id: "c1", name: "Zero", sourceArtifact: selectedHeadshot(), views: { headshot: HEADSHOT } });
  const result = await T.makeCharacterTurnaround("c1", d);
  assert.deepEqual(result.queued.map((q) => q.view), ["body"]);
  assert.equal(d.calls[0][2], undefined, "the Full Body keeps the Recipe's seed");
  assert.deepEqual(result.waiting.map((w) => w.view), ["side", "back"]);
  for (const w of result.waiting) assert.match(w.reason, /the Full Body comes first/);
  assert.deepEqual(d.calls.filter((c) => c[0] === "issue").map((c) => c[1]), ["body"], "the turns are never issued in the same press");
});

test("an uploaded Full Body is not a turn's Image 1 by itself: the Side waits and names the artist's move", async () => {
  const uploaded = { id: "c1", name: "Zero", sourceArtifact: selectedHeadshot(), views: { headshot: HEADSHOT, body: REF("upload-body.png") } };
  const d = deps(uploaded);
  const result = await T.makeCharacterTurnaround("c1", d);
  assert.deepEqual(result.queued, []);
  assert.match(result.waiting[0].reason, /uploaded, not reviewed; select it as the source/);
  assert.deepEqual(d.calls, [], "nothing issued from the headshot: that is the shape that invents the wardrobe");
});

test("reconnect before issuing: a Run in flight or a result awaiting review waits; a failed Run is re-issued on its own recorded seed; a missing projection is not a crash", async () => {
  const side = R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const running = deps(withReviewedBody(), { project: async () => ({ state: "accepted", candidate: candidateFor(side, 9), run: { status: "running" } }) });
  const r1 = await T.makeCharacterTurnaround("c1", running);
  assert.match(r1.waiting.find((w) => w.view === "side").reason, /already active/);
  assert.deepEqual(running.calls, [], "nothing issued over an active Run");

  const awaiting = deps(withReviewedBody(), { project: async () => ({ state: "accepted", candidate: candidateFor(side, 9), run: { status: "succeeded" } }) });
  const r2 = await T.makeCharacterTurnaround("c1", awaiting);
  assert.match(r2.waiting.find((w) => w.view === "side").reason, /awaits your review/);
  assert.deepEqual(awaiting.calls, [], "a reviewable result is never superseded by a fresh candidate");

  const failed = deps(withReviewedBody(), { project: async () => ({ state: "accepted", candidate: candidateFor(side, 9, 245924981), run: { status: "failed" } }) });
  const r3 = await T.makeCharacterTurnaround("c1", failed);
  assert.deepEqual(r3.queued.map((q) => q.view), ["side"]);
  assert.deepEqual(failed.calls[0][2], { seed: 245924981 }, "a failed Run replays the candidate's own seed, never a new draw");

  const superseded = deps(withReviewedBody(), { project: async () => ({ state: "stale", candidate: candidateFor(side, 9), run: { status: "succeeded" } }) });
  const r4 = await T.makeCharacterTurnaround("c1", superseded);
  assert.deepEqual(r4.queued.map((q) => q.view), ["side"], "a succeeded but stale result is not a reviewable one: issue");

  const gone = deps(withReviewedBody(), { project: async () => null });
  const r5 = await T.makeCharacterTurnaround("c1", gone);
  assert.deepEqual(r5.queued.map((q) => q.view), ["side"], "no projection: issue as on a fresh record");
});

test("a complete character, a missing one, a view that issues no candidate, and the lifecycle's own refusal relayed verbatim", async () => {
  const complete = await T.makeCharacterTurnaround("c1", { getCharacter: async () => ({ id: "c1", name: "Zero", views: { body: BODY, side: REF("s.png"), back: REF("k.png") } }), issue: async () => { throw new Error("never"); } });
  assert.equal(complete.outcome, "complete");
  assert.deepEqual(complete.present, ["body", "side", "back"]);
  assert.equal((await T.makeCharacterTurnaround("gone", { getCharacter: async () => null })).outcome, "no-character");
  const none = await T.makeCharacterTurnaround("c1", deps({ id: "c1", name: "Zero", sourceArtifact: selectedHeadshot(), views: {} }, { issue: async () => ({ candidate: null }) }));
  assert.deepEqual(none.waiting.map((w) => [w.view, w.reason]), [["body", "no candidate was issued"], ["side", "the Full Body comes first; review and adopt it in the studio, then say the word again"], ["back", "the Full Body comes first; review and adopt it in the studio, then say the word again"]]);
  const refused = await T.makeCharacterTurnaround("c1", deps({ id: "c1", name: "Zero", views: { headshot: HEADSHOT } }, { issue: async () => { throw new Error("Select and hash a Front Headshot or Front Source Artifact before preparing a Full Body candidate."); } }));
  assert.equal(refused.waiting[0].reason, "Select and hash a Front Headshot or Front Source Artifact before preparing a Full Body candidate.", "the lifecycle's words, verbatim");
});

test("the recipes behind the three views are the studio's own", () => {
  assert.equal(R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.targetView, "body");
  assert.equal(R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.targetView, "side");
  assert.equal(R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE.targetView, "back");
});

/*
 * THE DGX SPARK'S LANE (2026-09-28). The turnaround used to bind the four
 * Qwen definitions by name, so on the Spark every press issued and accepted a
 * Qwen candidate the Spark then refused to run. It now resolves the machine's
 * engine: on klein, the klein definitions, the artist's UPLOADED Full Body is
 * enough for the turns (bound by its bytes), and a headshot-only character
 * waits with a sentence instead of issuing a body klein would invent.
 */
test("on the Spark's klein lane the turnaround issues the klein Side from the uploaded Full Body, and a headshot-only character waits unissued", async () => {
  const UPLOADED_BODY = REF("upload-body-1790000000001.png");
  const uploaded = { id: "c1", name: "Bandwidth", sourceArtifact: selectedHeadshot(), views: { headshot: HEADSHOT, body: UPLOADED_BODY } };
  const d = deps(uploaded, { engine: () => "flux2-klein-base" });
  const issuedWith = [];
  const issue = d.issue;
  d.issue = async (definition, characterId, request) => { issuedWith.push(definition); return issue(definition, characterId, request); };
  const result = await T.makeCharacterTurnaround("c1", d);
  assert.deepEqual(result.queued.map((q) => q.view), ["side"]);
  assert.equal(issuedWith[0], R.CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE, "the klein Side, not the 5090's");
  assert.deepEqual(d.calls[0], ["issue", "side", { seed: "another" }], "a turn from the uploaded body draws its seed");
  assert.deepEqual(result.waiting.map((w) => w.view), ["back"]);

  const headshotOnly = { id: "c1", name: "Bandwidth", sourceArtifact: selectedHeadshot(), views: { headshot: HEADSHOT } };
  const d2 = deps(headshotOnly, { engine: () => "flux2-klein-base" });
  const r2 = await T.makeCharacterTurnaround("c1", d2);
  assert.deepEqual(r2.queued, []);
  assert.match(r2.waiting.find((w) => w.view === "body").reason, /upload a Front Full-Body picture/);
  assert.deepEqual(d2.calls, [], "nothing is issued klein would have to invent");

  const qwen = deps(uploaded, { engine: () => "qwen-image-edit" });
  const r3 = await T.makeCharacterTurnaround("c1", qwen);
  assert.deepEqual(r3.queued, [], "the 5090's rule is unchanged: an uploaded body is not bound by itself");
  assert.match(r3.waiting.find((w) => w.view === "side").reason, /the Full Body is uploaded, not reviewed/);
});

/*
 * THE ARTIST'S WORDS ARE CARRIED, NEVER WRITTEN (2026-09-28). The turnaround
 * runs unattended, and nothing unattended may compose a render instruction.
 * But a view whose latest candidate carries the artist's edited words must not
 * be re-issued on the Recipe default either, which is the wording the artist
 * replaced. So it sends words only when it copies them, byte for byte, from an
 * "artist-edited" candidate, and otherwise sends none, exactly as before.
 */
test("on the klein lane the turnaround re-issues an edited view with the artist's own bytes, and never sends words it did not copy", async () => {
  const side = R.CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE;
  const WORDS = "  Turn the subject to its profile.\nThe whole figure, as Image 1 shows it.  ";
  const uploaded = { id: "c1", name: "Bandwidth", sourceArtifact: selectedHeadshot(), views: { headshot: HEADSHOT, body: REF("upload-body-1790000000001.png") } };
  const edited = (seed) => ({ ...candidateFor(side, 9, seed), recipe: { promptOrigin: "artist-edited" }, intent: { exactPromptSha256: "e".repeat(64), seed, exactPrompt: WORDS } });
  const authored = (seed) => ({ ...candidateFor(side, 9, seed), recipe: { promptOrigin: "recipe-authored-candidate" }, intent: { exactPromptSha256: side.exactPromptSha256, seed, exactPrompt: side.exactPrompt } });

  const stale = deps(uploaded, { engine: () => "flux2-klein-base", project: async () => ({ state: "stale", candidate: edited(77), run: null }) });
  assert.deepEqual((await T.makeCharacterTurnaround("c1", stale)).queued.map((q) => q.view), ["side"]);
  assert.deepEqual(stale.calls[0], ["issue", "side", { seed: "another", exactPrompt: WORDS }], "a stale edited view keeps the artist's words on a fresh draw");

  const failed = deps(uploaded, { engine: () => "flux2-klein-base", project: async () => ({ state: "accepted", candidate: edited(245924981), run: { status: "failed" } }) });
  await T.makeCharacterTurnaround("c1", failed);
  assert.deepEqual(failed.calls[0][2], { seed: 245924981, exactPrompt: WORDS }, "a failed edited Run replays its own seed AND its own words");

  const recipe = deps(uploaded, { engine: () => "flux2-klein-base", project: async () => ({ state: "stale", candidate: authored(5), run: null }) });
  await T.makeCharacterTurnaround("c1", recipe);
  assert.deepEqual(recipe.calls[0][2], { seed: "another" }, "a recipe-authored view is re-issued with no words at all");

  const fresh = deps(uploaded, { engine: () => "flux2-klein-base" });
  await T.makeCharacterTurnaround("c1", fresh);
  assert.deepEqual(fresh.calls[0][2], { seed: "another" }, "a view never drawn sends no words");

  const turnaround = (await import("node:fs")).readFileSync(new URL("../lib/projects/character-turnaround-server.ts", import.meta.url), "utf8");
  assert.doesNotMatch(turnaround, /composeCharacterManagedReferencePrompt|composeUnattendedStillInstruction|recipeDefault|\.exactPrompt\s*[+`]/, "the turnaround composes no words");
});
