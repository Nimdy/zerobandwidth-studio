import test from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import { ltxMsrFrozenRef } from "@/lib/projects/ltx-msr-input-contract";
import { createServerOwnedLtxReferenceChaosIntent, createServerOwnedLtxReferenceReplicationIntent, createServerOwnedLtxReferenceExperimentIntent, parseDurableLtxReferenceQueueIntentEvidence } from "@/lib/projects/run-evidence";
import { createLtxReferenceJobSnapshot, parseLtxReferenceJobSnapshot } from "@/lib/projects/ltx-reference-snapshot";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";

const RUN = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
function current(runId = RUN, packageId = "ltx25-msr-two-stage", withMsr = true) {
  const shot = mkShot({ id: "shot-a", prompt: "  Two subjects turn.\n", keyframe: ref("still.png") });
  const project = mkProject([shot], { id: "project-a", slug: "project-a" });
  const frozen = { filename: `ltx_reference_${runId}.png`, subfolder: "", type: "input" };
  const subjects = ["msrReference1", "msrReference2"].map((slot, i) => {
    const source = ref(`${i}.PNG`, "characters");
    return { slot, characterId: `character-${i}`, source, frozen: ltxMsrFrozenRef(runId, slot, source), identity: { sha256: (i ? "b" : "a").repeat(64), byteLength: 123 + i } };
  });
  return { project, shot, frozen, value: {
    workflowPackageId: packageId, runId, recordedAt: "2026-09-07T00:00:00.000Z", projectId: project.id, shotId: shot.id,
    prompt: shot.prompt, referenceImage: frozen.filename, seed: shot.seed, outputPrefix: ltxReferenceOutputPrefix(project, shot),
    frozenReferenceSha256: "c".repeat(64), frozenReferenceByteLength: 456,
    promptAuthorship: { version: 1, projectId: project.id, shotId: shot.id, kind: "exact", state: "exact", currentPromptSha256: sha256Hex(shot.prompt) },
    ...(withMsr ? { msrInputs: { version: 1, subjects } } : {}),
  } };
}
function snapshot(item, evidence, names = null) {
  return createLtxReferenceJobSnapshot(item.project, item.shot, { sha256: item.value.frozenReferenceSha256, byteLength: item.value.frozenReferenceByteLength }, item.frozen, evidence, undefined, undefined, null, names);
}

test("MSR admission facts and snapshot preserve exact subject bytes and derive both slot filenames", () => {
  const item = current();
  const evidence = createServerOwnedLtxReferenceChaosIntent({ current: item.value });
  assert.deepEqual(evidence.currentInputs.msrInputs, item.value.msrInputs);
  assert.ok(Object.isFrozen(evidence.currentInputs.msrInputs.subjects[1].source));
  const saved = snapshot(item, evidence);
  assert.deepEqual(saved.msrInputs, item.value.msrInputs);
  assert.deepEqual(saved.msrReferenceNames, item.value.msrInputs.subjects.map(s => s.frozen.filename));
  assert.equal(saved.rawPrompt, item.shot.prompt);
  assert.deepEqual(parseLtxReferenceJobSnapshot(JSON.parse(JSON.stringify(saved)), { expectedRunId: RUN }), saved);
});

test("legacy LTX v2 and v3 snapshots retain exact hashes when MSR byte authority is absent", () => {
  for (const packageId of ["ltx25-i2v", "ltx25-msr-two-stage"]) {
    const item = current(RUN, packageId, false);
    let evidence, saved;
    assert.doesNotThrow(() => { evidence = createServerOwnedLtxReferenceChaosIntent({ current: item.value }); saved = snapshot(item, evidence); }, "legacy inputs remain readable without adding byte authority");
    const legacy = { ...saved, version: 2 }; delete legacy.intent;
    for (const record of [saved, legacy]) {
      const parsed = parseLtxReferenceJobSnapshot(record, { expectedRunId: RUN });
      assert.deepEqual(parsed, record);
      const golden = record.version === 2 ? "09cca339640f2b097b95fb1d9503280489c048eefe238cac562d79af13bf7230"
        : packageId === "ltx25-i2v" ? "b81efa1fe3b7cd061a5213ca2a7cdf7e57e5ee6b94b50933db31876604066f55"
        : "ca6644ef1f1c46b133ffa05b3a49935447ae157fc0f31d5e92e7b2c790ff73b7";
      assert.equal(stableJsonSha256(parsed), golden);
      assert.equal(stableJsonSha256(parsed), stableJsonSha256(record));
      assert.equal(Object.hasOwn(parsed, "msrInputs"), false);
    }
  }
});

test("both MSR packages accept byte authority and unrelated packages refuse it", () => {
  for (const packageId of ["ltx25-msr-i2v", "ltx25-msr-two-stage"]) {
    const item = current(RUN, packageId);
    assert.ok(snapshot(item, createServerOwnedLtxReferenceChaosIntent({ current: item.value })).msrInputs);
  }
  for (const packageId of ["ltx25-i2v", "ltx25-ingredients", "ltx25-i2v-two-stage", "ltx25-i2v-two-stage-temporal"]) {
    const item = current(RUN, packageId);
    assert.throws(() => createServerOwnedLtxReferenceChaosIntent({ current: item.value }), /malformed/);
    const old = current(RUN, packageId, false);
    const evidence = structuredClone(createServerOwnedLtxReferenceChaosIntent({ current: old.value }));
    evidence.currentInputs.msrInputs = item.value.msrInputs;
    assert.equal(parseDurableLtxReferenceQueueIntentEvidence(evidence, { expectedCurrentRunId: RUN }), null);
  }
});

test("MSR evidence rejects malformed subject authority instead of discarding it", () => {
  const item = current();
  for (const invalid of [undefined, null, { version: 1, subjects: [] }, { ...item.value.msrInputs, extra: true }]) {
    assert.throws(() => createServerOwnedLtxReferenceChaosIntent({ current: { ...item.value, msrInputs: invalid } }), /malformed/);
  }
  const evidence = structuredClone(createServerOwnedLtxReferenceChaosIntent({ current: item.value }));
  evidence.currentInputs.extra = true;
  assert.equal(parseDurableLtxReferenceQueueIntentEvidence(evidence, { expectedCurrentRunId: RUN }), null);
});

test("MSR snapshot rejects explicit reference names that disagree with byte authority", () => {
  const item = current(), evidence = createServerOwnedLtxReferenceChaosIntent({ current: item.value });
  const names = item.value.msrInputs.subjects.map(s => s.frozen.filename);
  assert.deepEqual(snapshot(item, evidence, names).msrReferenceNames, names);
  for (const invalid of [[], names.slice(0, 1), [...names].reverse(), [names[0], "other.png"]]) {
    assert.throws(() => snapshot(item, evidence, invalid), /disagree/);
  }
});

const snapshotPoison = [
  ["missing top-level MSR authority", value => { delete value.msrInputs; }],
  ["missing evidence MSR authority", value => { delete value.intent.runEvidence.currentInputs.msrInputs; }],
  ["different subject digest", value => { value.msrInputs.subjects[1].identity.sha256 = "d".repeat(64); }],
  ["different subject source", value => { value.msrInputs.subjects[1].source.subfolder = "another-folder"; }],
  ["missing slot names", value => { delete value.msrReferenceNames; }],
  ["wrong slot name", value => { value.msrReferenceNames[1] = "other.png"; }],
  ["extra slot name", value => { value.msrReferenceNames.push("third.png"); }],
  ["wrong Run frozen subject", value => { value.msrInputs.subjects[0].frozen.filename = ltxMsrFrozenRef(OTHER, "msrReference1", value.msrInputs.subjects[0].source).filename; }],
  ["malformed top-level authority", value => { value.msrInputs.version = 2; }],
];
for (const [property, mutate] of snapshotPoison) {
  test(`MSR snapshot refuses ${property}`, () => {
    const item = current(), evidence = createServerOwnedLtxReferenceChaosIntent({ current: item.value });
    const saved = structuredClone(snapshot(item, evidence)); mutate(saved);
    assert.equal(parseLtxReferenceJobSnapshot(saved, { expectedRunId: RUN }), null, property);
  });
}

test("legacy snapshot v2 refuses a new MSR authority key and old filename-only snapshots round-trip unchanged", () => {
  const item = current(RUN, "ltx25-msr-two-stage", false);
  const evidence = createServerOwnedLtxReferenceChaosIntent({ current: item.value });
  const saved = snapshot(item, evidence, ["old-first.png", "old-second.png"]);
  const legacy = { ...saved, version: 2 }; delete legacy.intent;
  for (const old of [saved, legacy]) {
    const parsed = parseLtxReferenceJobSnapshot(old);
    assert.deepEqual(parsed, old);
    assert.equal(stableJsonSha256(parsed), stableJsonSha256(old));
    assert.equal(Object.hasOwn(parsed, "msrInputs"), false);
  }
  for (const msrInputs of [undefined, current().value.msrInputs]) {
    assert.equal(parseLtxReferenceJobSnapshot({ ...legacy, msrInputs }), null);
  }
});

function replicationInput(item = current(OTHER), baselineItem = current()) {
  return {
    current: item.value,
    baseline: { name: "measured control", receiptRunId: RUN, receiptEventId: "e".repeat(64), evidence: createServerOwnedLtxReferenceChaosIntent({ current: baselineItem.value }) },
    hypothesis: "Repeated input bytes preserve the measured appearance.", expectedObservation: "Comparable appearance under the same seed.",
  };
}
test("MSR replication compares ordered subject bytes, ignoring Run-local frozen names", () => {
  const input = replicationInput();
  assert.notEqual(input.current.msrInputs.subjects[0].frozen.filename, input.baseline.evidence.currentInputs.msrInputs.subjects[0].frozen.filename);
  let result;
  assert.doesNotThrow(() => { result = createServerOwnedLtxReferenceReplicationIntent(input); }, "same subject bytes under a different Run remain a replication");
  assert.deepEqual(result.runDiscipline.normalizedCausalDiff, []);
  const relocated = current(OTHER);
  relocated.value.msrInputs.subjects[0].source.subfolder = "relocated";
  assert.deepEqual(createServerOwnedLtxReferenceReplicationIntent(replicationInput(relocated)).runDiscipline.normalizedCausalDiff, []);
});
for (const slot of [0, 1]) {
  for (const field of ["sha256", "byteLength", "characterId"]) {
    test(`MSR subject ${slot + 1} ${field} changes are a reference-image factor`, () => {
      const item = current(OTHER), subject = item.value.msrInputs.subjects[slot];
      if (field === "characterId") subject.characterId = "replacement-character";
      else if (field === "sha256") subject.identity.sha256 = "d".repeat(64);
      else subject.identity.byteLength += 1;
      const input = replicationInput(item);
      assert.throws(() => createServerOwnedLtxReferenceReplicationIntent(input), /reference-image/);
      const result = createServerOwnedLtxReferenceExperimentIntent({ ...input, controlledFactor: "reference-image" });
      assert.deepEqual(result.runDiscipline.normalizedCausalDiff, ["reference-image"]);
      assert.ok(parseDurableLtxReferenceQueueIntentEvidence(result, { expectedCurrentRunId: OTHER }));
    });
  }
}
test("unverified legacy MSR filenames cannot serve as identical-byte replication authority", () => {
  const input = replicationInput(current(OTHER), current(RUN, "ltx25-msr-two-stage", false));
  assert.throws(() => createServerOwnedLtxReferenceReplicationIntent(input), /reference-image/);
});
