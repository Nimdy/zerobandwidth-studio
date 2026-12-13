import test from "node:test";
import assert from "node:assert/strict";
import { ref } from "./helpers.mjs";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { createServerOwnedLtxReferenceChaosIntent } from "@/lib/projects/run-evidence";
import { createLtxReferenceJobSnapshot, parseLtxReferenceJobSnapshot, ltxReferenceSnapshotDivergence, ltxReferenceAdmissionDivergence } from "@/lib/projects/ltx-reference-snapshot";

import { sheetFixture } from "./ltx-ingredients-reference-only-fixture.mjs";

test("reference-only snapshot binds the reviewed sheet without requiring or inventing a keyframe", () => {
  const f = sheetFixture();
  assert.equal(f.shot.keyframe, null);
  assert.deepEqual(f.snapshot.sourceAuthority, { kind: "shot-reference-sheet" });
  assert.deepEqual(f.snapshot.sourceKeyframe, f.source);
  assert.deepEqual(f.snapshot.frozenKeyframe, f.frozen);
  assert.equal(f.snapshot.rawPrompt, f.shot.prompt);
  assert.equal(Object.hasOwn(f.snapshot, "composedPrompt"), false);
  assert.deepEqual(parseLtxReferenceJobSnapshot(f.snapshot), f.snapshot);
  assert.deepEqual(ltxReferenceSnapshotDivergence(f.snapshot, f.project, f.shot), []);
});

test("sheet drift follows its selected locator and bytes while unrelated keyframes remain editable", () => {
  const f = sheetFixture();
  assert.deepEqual(ltxReferenceAdmissionDivergence(f.snapshot, f.project, { ...f.shot, keyframe: ref("new-still.png") }), []);
  for (const [field, value, reason] of [
    ["ref", ref("other-sheet.png"), "source reference sheet"],
    ["sha256", "b".repeat(64), "reference sheet identity"],
    ["byteLength", 4321, "reference sheet identity"],
  ]) {
    const changed = { ...f.shot, ingredientsReferenceSheet: { ...f.shot.ingredientsReferenceSheet, [field]: value } };
    assert.ok(ltxReferenceAdmissionDivergence(f.snapshot, f.project, changed).includes(reason), field);
    assert.ok(ltxReferenceSnapshotDivergence(f.snapshot, f.project, changed).includes(reason), field);
  }
  assert.ok(ltxReferenceAdmissionDivergence(f.snapshot, f.project, { ...f.shot, ingredientsReferenceSheet: null }).includes("source reference sheet"));
});

test("reference-only snapshots require their own source role and reject hidden composition or I2V controls", () => {
  const f = sheetFixture();
  const mutations = [
    v => { delete v.sourceAuthority; },
    v => { v.sourceAuthority = { kind: "shot-keyframe" }; },
    v => { v.sourceAuthority.extra = true; },
    v => { v.composedPrompt = v.rawPrompt + " Secret style."; v.intent.runEvidence.currentInputs.bindings.composedPrompt = v.composedPrompt; },
    v => { v.craft = {}; },
    v => { v.craft = { keyframeStrength: 0.7 }; },
    v => { v.msrReferenceNames = []; },
    v => { v.version = 2; delete v.intent; },
    v => { v.sourceKeyframeIdentity.sha256 = "c".repeat(64); },
    v => { v.frozenKeyframe.filename = "other-frozen-sheet.png"; },
  ];
  for (const mutate of mutations) {
    const value = structuredClone(f.snapshot); mutate(value);
    assert.equal(parseLtxReferenceJobSnapshot(value), null, mutate.toString());
  }
  const legacy = { ...f.snapshot, sourceAuthority: { kind: "shot-keyframe" } };
  const oldEvidence = createServerOwnedLtxReferenceChaosIntent({ current: { ...f.current, workflowPackageId: "ltx25-i2v" } });
  legacy.intent = { runEvidence: oldEvidence };
  assert.ok(parseLtxReferenceJobSnapshot(legacy));
  legacy.sourceAuthority = { kind: "shot-reference-sheet" };
  assert.equal(parseLtxReferenceJobSnapshot(legacy), null, "an old I2V package cannot relabel its opening image as a sheet");
});

test("new source role round-trips exactly and legacy source-role absence stays absent", () => {
  const f = sheetFixture();
  assert.equal(stableJsonSha256(parseLtxReferenceJobSnapshot(JSON.parse(JSON.stringify(f.snapshot)))), stableJsonSha256(f.snapshot));
  const old = { ...f.snapshot, intent: { runEvidence: createServerOwnedLtxReferenceChaosIntent({ current: { ...f.current, workflowPackageId: "ltx25-i2v" } }) } };
  delete old.sourceAuthority;
  const parsed = parseLtxReferenceJobSnapshot(old);
  assert.equal(Object.hasOwn(parsed, "sourceAuthority"), false);
  assert.equal(stableJsonSha256(parsed), stableJsonSha256(old));
});

test("reference-only Run evidence refuses an extra composed prompt instead of admitting hidden words", () => {
  const f = sheetFixture();
  assert.throws(() => createServerOwnedLtxReferenceChaosIntent({ current: { ...f.current, composedPrompt: f.current.prompt + " Secret style." } }), /malformed/);
});


test("reference-only snapshot ignores saved opening-image knobs while preserving them for switching back", () => {
  const f = sheetFixture();
  const shot = { ...f.shot, ltxKeyframeStrength: 0.7, ltxInputCompression: 18 };
  const before = structuredClone(shot);
  const snapshot = createLtxReferenceJobSnapshot(f.project, shot, f.identity, f.frozen, f.evidence, { kind: "shot-reference-sheet" });
  assert.equal(Object.hasOwn(snapshot, "craft"), false, "opening-image controls are not part of a reference-only Run");
  assert.deepEqual(parseLtxReferenceJobSnapshot(snapshot), snapshot);
  assert.deepEqual(shot, before, "saved controls remain available for a later opening-image choice");
  const legacyEvidence = createServerOwnedLtxReferenceChaosIntent({ current: { ...f.current, workflowPackageId: "ltx25-i2v" } });
  const legacy = createLtxReferenceJobSnapshot(f.project, shot, f.identity, f.frozen, legacyEvidence, { kind: "shot-keyframe" }, f.source);
  assert.deepEqual(legacy.craft, { keyframeStrength: 0.7, inputCompression: 18 });
  assert.deepEqual(parseLtxReferenceJobSnapshot(legacy), legacy);
  assert.equal(parseLtxReferenceJobSnapshot({ ...snapshot, craft: legacy.craft }), null, "forged unsupported controls still refuse on read");
});
