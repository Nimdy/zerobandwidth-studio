import test from "node:test";
import assert from "node:assert/strict";
import { FORENSIC_ANALYZER_IDS, forensicAnalyzerCapabilities, forensicAnalyzerResources, listForensicAnalyzers, parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";
const registry = () => ({ protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" }, analyzers: FORENSIC_ANALYZER_IDS.map(id => ({ id, version: "1", implementationSha256: "a".repeat(64), environmentSha256: "b".repeat(64), available: true, reason: null, resources: { ...forensicAnalyzerResources(id) }, capabilities: { ...forensicAnalyzerCapabilities(id) } })) });
const offered = value => listForensicAnalyzers({ profileId: () => "dgx-spark", service: async () => value });
test("JPEG registry freezes the version-only CPU contract and instrument-specific byte cap without altering other analyzers", async () => {
  assert.deepEqual(parseForensicAnalyzerParameters("jpeg-structure", undefined), { version: "jpeg-structure/v1" });
  for (const policy of [{}, { version: "jpeg-structure/v2" }, { version: "jpeg-structure/v1", quality: 90 }, { version: "jpeg-structure/v1", path: "/tmp/source" }]) assert.throws(() => parseForensicAnalyzerParameters("jpeg-structure", policy));
  assert.deepEqual(forensicAnalyzerResources("jpeg-structure"), { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false });
  assert.equal(forensicAnalyzerCapabilities("jpeg-structure").maxInputBytes, 33554432); assert.equal(forensicAnalyzerCapabilities("metadata").maxInputBytes, 1073741824);
  const result = await offered(registry()); assert.equal(result.service.available, true); assert.equal(result.analyzers.find(a => a.id === "jpeg-structure").revision.implementationSha256, "a".repeat(64));
});
test("an older service missing only JPEG remains healthy with JPEG explicitly unavailable; missing old analyzers or conflicting pins fail closed", async () => {
  const old = registry(); old.analyzers = old.analyzers.filter(a => a.id !== "jpeg-structure");
  const result = await offered(old); assert.equal(result.service.available, true);
  // Missing JPEG plus obsolete native revisions each have their own refusal;
  // future versioned instruments must not disappear behind an availability count.
  assert.deepEqual(result.analyzers.filter(a => !a.available).map(a => a.id).sort(), ["audio-inspection", "container", "jpeg-structure", "metadata"]);
  const jpeg = result.analyzers.find(a => a.id === "jpeg-structure"); assert.equal(jpeg.available, false); assert.equal(jpeg.revision, null);
  for (const mutate of [r => { r.analyzers = r.analyzers.filter(a => a.id !== "container"); }, r => { r.analyzers = r.analyzers.filter(a => !["container", "jpeg-structure"].includes(a.id)); }, r => { r.analyzers.push(r.analyzers.find(a => a.id === "jpeg-structure")); }, r => { r.analyzers.find(a => a.id === "jpeg-structure").capabilities.maxInputBytes++; }, r => { r.analyzers.find(a => a.id === "jpeg-structure").implementationSha256 = null; }]) {
    const changed = registry(); mutate(changed); const invalid = await offered(changed); assert.equal(invalid.service.available, false); assert.equal(invalid.analyzers.some(a => a.available), false);
  }
});
