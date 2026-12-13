import test from "node:test";
import assert from "node:assert/strict";
import { parseVideoTimingParameters, parseVideoTimingReport, compareVideoTimingReports } from "@/lib/forensics/video-timing-types";
import { parseForensicAnalyzerParameters, forensicAnalyzerCapabilities, forensicAnalyzerResources, FORENSIC_ANALYZER_IDS, listForensicAnalyzers } from "@/lib/forensics/analyzer-registry";
import { timingReport } from "./fixtures/video-timing-contract.mjs";
test("closed bounded video policy and existing CPU resource owner", () => {
  const p = { version: "video-timing/v1", streamIndex: 31, startOrdinal: 224, frameCount: 32 };
  assert.deepEqual(parseForensicAnalyzerParameters("video-timing", p), p);
  for (const change of [{ frameCount: 33 }, { frameCount: 1 }, { startOrdinal: 225 }, { streamIndex: -0 }, { extra: true }, { version: "v2" }]) assert.throws(() => parseVideoTimingParameters({ ...p, ...change }));
  assert.equal(forensicAnalyzerCapabilities("video-timing").maxInputBytes, 134217728); assert.equal(forensicAnalyzerCapabilities("video-timing").maxDecodedFrames, 32);
  assert.deepEqual(forensicAnalyzerResources("video-timing"), { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false });
});
test("recorded rational arithmetic is exact and report retains independent source/decoder/frame identities", () => {
  const r = timingReport(), parsed = parseVideoTimingReport(r); assert.deepEqual(parsed, r); assert.notEqual(parsed, r);
  assert.deepEqual(parsed.cadenceSummary.meanSeconds, { numerator: "1", denominator: "25" });
  for (const change of [r => r.frames.reverse(), r => r.frames[0].presentationTime.denominator = "25", r => r.adjacentIntervals[0].classification = "ZERO", r => r.cadenceSummary.eligiblePairs++, r => r.cadenceSummary.populationVarianceSecondsSquared.numerator = "1", r => r.coverage.outsideInterval = "inspected", r => r.nativeLayout.bitDepth = 16, r => r.inferences.deletedFrames = "DETECTED", r => r.duplicateGroups.push({ nativeSha256: r.frames[0].outputSha256, ordinals: [0, 1] }), r => r.frames[0].rawPts = "9223372036854775808"]) {
    const wrong = timingReport(); change(wrong); assert.throws(() => parseVideoTimingReport(wrong));
  }
});
test("missing primary PTS remains unavailable despite best-effort and filter timestamps", () => {
  const r = timingReport(); Object.assign(r.frames[0], { rawPts: null, presentationTime: null, timestampStatus: "UNKNOWN", timestampReason: "FFprobe frame.pts is unavailable; no fallback timestamp is substituted." });
  Object.assign(r.adjacentIntervals[0], { deltaSeconds: null, classification: "UNKNOWN", samePrimaryPTS: null });
  Object.assign(r.cadenceSummary, { status: "NOT_APPLICABLE", eligiblePairs: 0, unavailablePairs: 1, histogram: [], minimumSeconds: null, maximumSeconds: null, meanSeconds: null, populationVarianceSecondsSquared: null, missingPTSOrdinals: [0] });
  assert.equal(parseVideoTimingReport(r).frames[0].filterPts, "0");
  r.frames[0].presentationTime = { numerator: "0", denominator: "1" }; assert.throws(() => parseVideoTimingReport(r), /fallback/);
});
test("repeated native images and timestamps remain independent observations", () => {
  const r = timingReport(); r.frames[1].outputSha256 = r.frames[0].outputSha256; r.adjacentIntervals[0].sameNativeBytes = true; r.duplicateGroups = [{ nativeSha256: r.frames[0].outputSha256, ordinals: [0, 1] }];
  const parsed = parseVideoTimingReport(r); assert.equal(parsed.adjacentIntervals[0].samePrimaryPTS, false); assert.equal(parsed.inferences.insertedFrames, "UNKNOWN");
  const b = timingReport(); b.sourceEncoding.timeBase = { numerator: "1", denominator: "1000" }; const compared = compareVideoTimingReports(r, b); assert.equal(compared.comparable, true);
  b.decoder.ffprobeSha256 = "f".repeat(64); assert.equal(compareVideoTimingReports(r, b).comparable, false);
});

test("source-only F7 upgrade keeps the accepted installed F1–F6.2 registry healthy and makes timing explicitly unavailable", async () => {
  const registry = { protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" }, analyzers: FORENSIC_ANALYZER_IDS.filter(id => id !== "video-timing").map(id => ({ id, version: "1", implementationSha256: "a".repeat(64), environmentSha256: "b".repeat(64), available: true, reason: null, resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) })) };
  const result = await listForensicAnalyzers({ profileId: () => "dgx-spark", service: async () => registry });
  assert.equal(result.service.available, true); assert.equal(result.analyzers.find(a => a.id === "video-timing").available, false); assert.equal(result.analyzers.find(a => a.id === "video-timing").revision, null);
  assert.equal(result.analyzers.find(a => a.id === "pixel-domain").available, true); assert.equal(result.analyzers.find(a => a.id === "jpeg-structure").available, true);
});

test("adjacent tick differences remain exact above JavaScript's integer precision", () => {
  const r = timingReport();
  for (const [i, pts] of ["9007199254740992", "9007199254740993"].entries()) Object.assign(r.frames[i], { rawPts: pts, bestEffortTimestamp: pts, pktDts: pts, filterPts: pts, presentationTime: { numerator: pts, denominator: "25" } });
  const parsed = parseVideoTimingReport(r); assert.deepEqual(parsed.adjacentIntervals[0].deltaSeconds, { numerator: "1", denominator: "25" });
});
