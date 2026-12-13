import { test } from "node:test";
import assert from "node:assert/strict";
import { readSelectedRunCapability, validateSelectedRunCapabilityQuery } from "@/lib/system/hardware/capability-server";
import { selectedAdapterCapabilityFixture } from "./capability-selected-adapter-fixture.mjs";
function harness() {
  const f = selectedAdapterCapabilityFixture(), calls = [];
  const d = { source: async id => { calls.push("source"); assert.equal(id, f.packageId); return f.source; },
    receipt: id => { calls.push("receipt"); assert.equal(id, f.runId); return f.receipt; },
    engines: async () => { calls.push("engines"); return f.engines; }, stats: async () => { calls.push("stats"); return f.snapshot; },
    objectInfo: async () => { calls.push("nodes"); return f.nodeInfo; }, policy: () => f.policy, now: () => new Date("2026-09-30T00:00:00Z") };
  return { f, calls, read: () => readSelectedRunCapability(f.packageId, f.runId, d) };
}
const evaluation = r => r.observations[0].evaluation;

test("selected actual-shaped adapter receipt keeps154samples and nulls; composed model pins resolve without current byte claims", async () => {
  const h = harness(), r = await h.read();
  assert.equal(r.status, "available", r.reason);
  const e = evaluation(r); assert.equal(e.status, "measured"); assert.equal(e.requirementsMet, false);
  assert.equal(e.evidence.witnesses[0].row.observation.coverage.retainedSamples, 154);
  assert.deepEqual(e.evidence.witnesses[0].unknownFields, ["bound.frameCount", "rig.swapTotalBytes", "rig.driverVersion"]);
  assert.equal(r.adapterFiles.length, 1); assert.equal(r.adapterFiles[0].sha256, "9".repeat(64));
  assert.equal(e.missingFiles.length, 0); assert.ok(e.reasons.some(reason => reason.code === "files-unknown"));
  assert.ok(!e.reasons.some(reason => reason.code === "adapter-unbound"));
  assert.notEqual(r.modelManifestSha256, h.f.source.modelManifest.manifestSha256);
  assert.deepEqual(h.calls.sort(), ["engines", "nodes", "receipt", "source", "stats"]);
});

test("selected adapter presence is read from its actual folder, not the static placeholder", async () => {
  const h = harness(); h.f.engines.modelFolders.loras = [];
  const r = await h.read(); assert.equal(r.status, "available", r.reason);
  const e = evaluation(r); assert.equal(e.status, "missing-files"); assert.equal(e.missingFiles.length, 1);
  assert.equal(e.missingFiles[0].artifact.locator, `loras/cockpit/${"9".repeat(64)}.safetensors`);
  assert.equal(e.missingFiles[0].installCommand, null);
  delete h.f.engines.modelFolders.loras;
  assert.equal(evaluation(await h.read()).status, "measured", "unreported folder is integrity unknown, not missing");
});

test("current host refusal outranks witnessed success and keeps historical evidence", async () => {
  const h = harness(); h.f.engines.packages[0].offeredHere = false; h.f.engines.packages[0].offHostReason = "Owner scope.";
  const e = evaluation(await h.read()); assert.equal(e.status, "disabled"); assert.equal(e.reasons[0].message, "Owner scope.");
  assert.equal(e.evidence.succeeded.length, 1); assert.equal(e.changesAdmission, false);
});

test("different current memory policy does not inherit recorded success", async () => {
  const h = harness(); h.f.snapshot.stats.system.argv = ["main.py", "--lowvram", "--disable-pinned-memory"];
  const e = evaluation(await h.read()); assert.equal(e.status, null); assert.equal(e.evidence.succeeded.length, 0);
  assert.equal(e.evidence.notComparable.length, 1);
});

test("missing current nodes are known blockers; an unanswered node read is uncertainty", async () => {
  const h = harness(); delete h.f.nodeInfo.UNETLoader;
  assert.equal(evaluation(await h.read()).status, "disabled");
  h.f.nodeInfo = null;
  const e = evaluation(await h.read()); assert.equal(e.status, "measured"); assert.equal(e.requirementsMet, false);
});

test("foreign revision, changed base pins and mismatched adapter graph refuse before any runtime reads", async () => {
  for (const mutate of [f => f.receipt.history[0].payload.revisionId += "-old",
    f => f.source.modelManifest.manifestSha256 = "a".repeat(64),
    f => f.receipt.history[1].payload.graph["2201"].inputs.lora_name = `cockpit/${"8".repeat(64)}.safetensors`]) {
    const h = harness(); mutate(h.f); const r = await h.read(); assert.equal(r.status, "unavailable");
    assert.deepEqual(h.calls, ["source", "receipt"]);
  }
});

test("old Runs without memory evidence remain absent, and query rejection never probes", async () => {
  const h = harness(); h.f.receipt.memoryObservations = [];
  const r = await h.read(); assert.equal(r.status, "available"); assert.deepEqual(r.observations, []);
  assert.equal(r.adapterFiles.length, 1, "absence of memory samples must not erase the verified adapter dependency");
  assert.equal(r.adapterFiles[0].sha256, "9".repeat(64));
  assert.deepEqual(h.calls, ["source", "receipt"]);
  assert.throws(() => validateSelectedRunCapabilityQuery("../x", h.f.runId));
  assert.throws(() => validateSelectedRunCapabilityQuery(h.f.packageId, ""));
});
