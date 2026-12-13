import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

/*
 * THE TURN'S IMAGE 1 (2026-09-05). A Side or Back turn binds the adopted
 * Full Body as Image 1 when the record carries one a reviewed adoption
 * wrote, and the selected source otherwise; the selection is never moved.
 * Measured on a human (Bandwidth's two Backs from her headshot invented
 * black jeans over a white dress) and on a being (Zero's turns from the body
 * kept the design whole). Every rule below was broken on purpose and
 * watched fail.
 */
const S = await import("@/lib/projects/character-source");
const R = await import("@/lib/projects/character-managed-reference-recipe");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");

const SHA = "a".repeat(64);
const BODY_SHA = "b".repeat(64);
const ref = (filename, subfolder = "character-library/actor-1") => ({ filename, subfolder, type: "output" });
const headshotRef = ref("upload-headshot-1.png");
const bodyRef = ref("2ca65669-body_00001_.png", "character-library/full-body-candidates");
const selected = (view = "headshot", patch = {}) => ({
  ref: view === "headshot" ? headshotRef : view === "body" ? bodyRef : ref("upload-front.png"),
  artifactId: `sha256:${SHA}`,
  artifactSha256: SHA,
  byteLength: 12,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view },
  selectedAt: "2026-09-05T01:00:00.000Z",
  ...patch,
});
const reviewed = (patch = {}) => ({
  version: 1,
  kind: "reviewed-workflow-package-adoption",
  adoptionId: "adopt-1",
  runId: "run-1",
  candidateId: "cand-1",
  acceptanceId: "acc-1",
  outputCandidateSha256: "c".repeat(64),
  outputReceiptEventId: "d".repeat(64),
  artifactSha256: BODY_SHA,
  byteLength: 4321,
  humanReviewEventId: "e".repeat(64),
  adopterId: "producer",
  adoptedAt: "2026-09-05T01:43:02.000Z",
  ...patch,
});
const character = (patch = {}) => ({
  id: "actor-1",
  name: "Zero",
  description: "",
  image: headshotRef,
  promptId: null,
  createdAt: "2026-09-05T00:00:00.000Z",
  updatedAt: "2026-09-05T05:00:19.000Z",
  sourceArtifact: selected("headshot"),
  views: { headshot: headshotRef, body: bodyRef },
  viewProvenance: { body: reviewed() },
  ...patch,
});
const SIDE = R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
const BACK = R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
const BODY = R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
const HEADSHOT = R.CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE;
const THREE_QUARTER = R.CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE;
const THREE_QUARTER_RIGHT = R.CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE;

test("a turn binds the adopted Full Body as Image 1, from the record alone, and leaves the selected source untouched", () => {
  const c = character();
  const before = structuredClone(c.sourceArtifact);
  for (const definition of [SIDE, BACK]) {
    const one = S.characterManagedReferenceImageOne(definition, c);
    assert.deepEqual(one, {
      ref: bodyRef,
      artifactId: `sha256:${BODY_SHA}`,
      artifactSha256: BODY_SHA,
      byteLength: 4321,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "body" },
      selectedAt: "2026-09-05T01:43:02.000Z",
    }, `${definition.targetView}: every field comes from the stored record`);
    assert.equal(S.isValidCharacterSourceArtifact(one), true, "the synthesized artifact is a valid Source Artifact shape");
    assert.equal(R.characterManagedReferenceSourceIsAllowed(definition, one.selectedFrom.view), true, "and the Recipe admits it");
  }
  assert.deepEqual(c.sourceArtifact, before, "the selection was not moved");
  assert.equal(S.characterBaselineReadiness(c).identityConfirmed, true, "the headshot is still the confirmed identity");
});

test("the resolver is deterministic: two observations, one digest; the clock plays no part", () => {
  const c = character();
  const a = S.characterManagedReferenceImageOne(SIDE, c);
  const b = S.characterManagedReferenceImageOne(SIDE, structuredClone(c));
  assert.equal(stableJsonSha256(a), stableJsonSha256(b));
  assert.equal(a.selectedAt, c.viewProvenance.body.adoptedAt, "selectedAt is the adoption time, never now()");
});

test("the four fallbacks: a portrait Recipe, an unreviewed body, a selected body, an unselected character", () => {
  const c = character();
  // The portrait controls are the three Recipes whose source rule still
  // refuses the body. The Full Body stood here until registry 16 (2026-09-06),
  // when it took the turns' rule and re-draws from its own adopted body; that
  // fact is asserted below, and tests/character-full-body-redraw.test.mjs
  // holds the whole re-draw.
  for (const portrait of [HEADSHOT, THREE_QUARTER, THREE_QUARTER_RIGHT]) {
    assert.equal(R.characterManagedReferenceSourceIsAllowed(portrait, "body"), false, `${portrait.targetView}: the control's rule refuses the body`);
    assert.deepEqual(S.characterManagedReferenceImageOne(portrait, c), c.sourceArtifact, `${portrait.targetView}: a portrait reads the selected source`);
  }
  assert.equal(S.characterManagedReferenceImageOne(BODY, c).selectedFrom.view, "body", "since registry 16 the Full Body binds the adopted body too (a re-draw)");
  const uploaded = character({ viewProvenance: {} });
  assert.deepEqual(S.characterManagedReferenceImageOne(SIDE, uploaded), uploaded.sourceArtifact, "a body with no reviewed provenance (an upload) is not bound");
  const malformed = character({ viewProvenance: { body: reviewed({ artifactSha256: "not-a-sha" }) } });
  assert.deepEqual(S.characterManagedReferenceImageOne(SIDE, malformed), malformed.sourceArtifact, "a malformed provenance is ignored, by the validator the store commits with");
  const bodySelected = character({ sourceArtifact: selected("body", { selectedAt: "2026-09-05T03:56:14.000Z" }) });
  const same = S.characterManagedReferenceImageOne(SIDE, bodySelected);
  assert.deepEqual(same, bodySelected.sourceArtifact, "a body the artist selected is returned as selected, its own selectedAt kept");
  assert.equal(same.selectedAt, "2026-09-05T03:56:14.000Z");
  assert.equal(S.characterManagedReferenceImageOne(SIDE, character({ sourceArtifact: null })), null, "no selection: null, so the caller's own refusal fires");
  assert.equal(S.characterManagedReferenceImageOne(SIDE, character({ sourceArtifact: undefined })), undefined);
  const invalid = character({ sourceArtifact: selected("headshot", { artifactSha256: "nope" }) });
  assert.deepEqual(S.characterManagedReferenceImageOne(SIDE, invalid), invalid.sourceArtifact, "an invalid selection is returned as-is, never repaired into a body");
});

test("a turn drawn from the body draws its seed; everything else keeps the Recipe's", () => {
  const c = character();
  assert.deepEqual(S.characterManagedReferenceFirstIssueRequest(SIDE, c), { seed: "another" });
  assert.deepEqual(S.characterManagedReferenceFirstIssueRequest(BACK, c), { seed: "another" });
  assert.deepEqual(S.characterManagedReferenceFirstIssueRequest(BODY, c), { seed: "another" }, "since registry 16 a Full Body re-drawn from the body draws its seed too");
  for (const portrait of [HEADSHOT, THREE_QUARTER, THREE_QUARTER_RIGHT]) {
    assert.equal(S.characterManagedReferenceFirstIssueRequest(portrait, c), undefined, `${portrait.targetView}: a portrait keeps the Recipe's seed`);
  }
  assert.equal(S.characterManagedReferenceFirstIssueRequest(SIDE, character({ viewProvenance: {} })), undefined, "a turn from the headshot keeps the Recipe's seed");
  assert.deepEqual(S.characterManagedReferenceFirstIssueRequest(SIDE, character({ sourceArtifact: selected("body") })), { seed: "another" }, "a body the artist selected is a turn from the body too");
  assert.equal(S.characterManagedReferenceFirstIssueRequest(SIDE, character({ sourceArtifact: null })), undefined);
});

test("one classifier and one validator: the picker's candidates and the resolver agree on provenance; the resolver ignores exactly what the store refuses", () => {
  const master = ref("master.png");
  const c = character({ master, views: { front: master, headshot: headshotRef, body: bodyRef } });
  const byView = Object.fromEntries(S.characterSourceCandidates(c).map((entry) => [entry.view, entry.provenance]));
  assert.equal(byView.front, "legacy-preserved");
  assert.equal(byView.headshot, "source-upload");
  assert.equal(byView.body, "generated-derivative");
  assert.equal(S.characterSourceArtifactProvenance(master, master), "legacy-preserved");
  assert.equal(S.characterSourceArtifactProvenance(headshotRef, master), "source-upload");
  assert.equal(S.characterSourceArtifactProvenance(bodyRef, master), "generated-derivative");
  assert.equal(S.characterManagedReferenceImageOne(SIDE, c).provenance, byView.body, "the resolver classifies the body the way the picker does");
  assert.equal(S.validReviewedReferenceProvenance(reviewed()), true);
  for (const broken of [
    reviewed({ version: 2 }),
    reviewed({ kind: "upload" }),
    reviewed({ adoptedAt: " " }),
    reviewed({ byteLength: 0 }),
    reviewed({ humanReviewEventId: "short" }),
    null,
    undefined,
  ]) {
    assert.equal(S.validReviewedReferenceProvenance(broken), false);
    assert.deepEqual(
      S.characterManagedReferenceImageOne(SIDE, character({ viewProvenance: { body: broken } })).selectedFrom.view,
      "headshot",
      "what the validator refuses, the resolver does not bind",
    );
  }
  assert.equal(createHash("sha256").update("x").digest("hex").length, 64);
});
