import test from "node:test";
import assert from "node:assert/strict";
import { FORENSIC_ANALYZER_IDS, forensicAnalyzerCapabilities, forensicAnalyzerResources, listForensicAnalyzers, parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";
const registry = () => ({ protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" }, analyzers: FORENSIC_ANALYZER_IDS.map(id => ({ id, version: "1", implementationSha256: "a".repeat(64), environmentSha256: "b".repeat(64), available: true, reason: null, resources: { ...forensicAnalyzerResources(id) }, capabilities: { ...forensicAnalyzerCapabilities(id) } })) });
const offered = value => listForensicAnalyzers({ profileId: () => "dgx-spark", service: async () => value });
test("Pixel policy fixes method, single frame and CPU-only resource bounds", () => {
  assert.deepEqual(parseForensicAnalyzerParameters("pixel-domain", undefined), { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] });
  for (const bad of [{}, { version: "pixel-domain/v2", streamIndex: 0, frameOrdinals: [0] }, { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0, 1] }, { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [256] }, { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0], threshold: 0.9 }]) assert.throws(() => parseForensicAnalyzerParameters("pixel-domain", bad));
  assert.equal(forensicAnalyzerResources("pixel-domain").gpu, false); assert.equal(forensicAnalyzerCapabilities("pixel-domain").maxPixels, 4194304); assert.equal(forensicAnalyzerCapabilities("pixel-domain").maxInputBytes, 33554432);
});
test("old F1–F6.1 service remains healthy with new Pixel explicitly unavailable and no fabricated pin", async () => {
  const value = registry(); value.analyzers = value.analyzers.filter(a => a.id !== "pixel-domain");
  const result = await offered(value); assert.equal(result.service.available, true); assert.equal(result.analyzers.find(a => a.id === "pixel-domain").available, false); assert.equal(result.analyzers.find(a => a.id === "pixel-domain").revision, null); assert.equal(result.analyzers.find(a => a.id === "jpeg-structure").available, true);
  value.analyzers = value.analyzers.filter(a => a.id !== "container"); assert.equal((await offered(value)).service.available, false);
});
test("new declaration with changed policy limits or missing source identity fails closed", async () => {
  for (const mutate of [a => { a.capabilities.maxPixels++; }, a => { a.implementationSha256 = null; }, a => { a.resources.gpu = true; }]) { const value = registry(); mutate(value.analyzers.find(a => a.id === "pixel-domain")); assert.equal((await offered(value)).service.available, false); }
});
