import test from "node:test";
import assert from "node:assert/strict";
import { forensicByteHash } from "@/lib/forensics/canonical";
import { navigationIndexFromProbe, parseNavigationJSON, readVideoNavigation } from "@/lib/forensics/video-navigation-read-server";
import { GET as artifactGET } from "@/app/api/forensics/artifacts/[id]/route";
import { adoptedNavigation } from "./fixtures/video-navigation-adopted.mjs";
import { FORENSIC_ANALYZER_IDS, forensicAnalyzerCapabilities, forensicAnalyzerResources, forensicAnalyzerVersion, listForensicAnalyzers } from "@/lib/forensics/analyzer-registry";

test("the unchanged older native service stays healthy while prospective navigation is unavailable", async () => {
  const analyzers = FORENSIC_ANALYZER_IDS.filter(id => id !== "video-navigation").map(id => ({ id, version: forensicAnalyzerVersion(id), implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64), available: true, reason: null, resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) }));
  const registry = await listForensicAnalyzers({ profileId: () => "dgx-spark", service: async () => ({ protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" }, analyzers }) });
  assert.equal(registry.service.available, true); assert.equal(registry.analyzers.find(a => a.id === "metadata").available, true); const navigation = registry.analyzers.find(a => a.id === "video-navigation"); assert.equal(navigation.available, false); assert.equal(navigation.revision, null); assert.match(navigation.reason, /not declared by the installed native service/); assert.equal(forensicAnalyzerCapabilities("video-inspection").maxDecodedFrames, 16); assert.equal(forensicAnalyzerCapabilities("video-timing").maxDecodedFrames, 32);
});

test("recorded VFR/nonzero origin remains exact and distinct from display time and native identity", async () => {
  const f = await adoptedNavigation(), view = await readVideoNavigation(f.receipt.id, f.c.id);
  assert.equal(view.sourceIndex.firstRawPts, "1000"); assert.equal(view.displayIndex.firstRawPts, "0");
  assert.deepEqual(view.sourceIndex.frames[1].relativeTime, { numerator: "1", denominator: "25" });
  assert.equal(view.sourceIndex.frames[1].pictureType, "B"); assert.equal(view.sourceIndex.frames[2].pktDts, null);
  assert.equal(view.report.clockMapping.nativeFrameIdentity, "UNVERIFIED_PROVISIONAL_INDEX_ONLY");
  assert.equal(view.display.artifact.sha256, f.byName["navigation-display.mp4"].sha256);
});
test("inline playback requires its exact sealed same-case display and bounded verified ranges", async () => {
  const f = await adoptedNavigation(), view = await readVideoNavigation(f.receipt.id, f.c.id), context = { params: Promise.resolve({ id: view.display.artifact.id }) };
  const response = await artifactGET(new Request(`http://localhost${view.display.url}`, { headers: { Range: "bytes=4-11" } }), context);
  assert.equal(response.status, 206); assert.equal(response.headers.get("content-range"), `bytes 4-11/${f.blobs["navigation-display.mp4"].length}`); assert.deepEqual(Buffer.from(await response.arrayBuffer()), f.blobs["navigation-display.mp4"].subarray(4, 12));
  const suffix = await artifactGET(new Request(`http://localhost${view.display.url}`, { headers: { Range: "bytes=-4" } }), context); assert.equal(suffix.status, 206); assert.equal((await suffix.arrayBuffer()).byteLength, 4);
  const bad = await artifactGET(new Request(`http://localhost${view.display.url}`, { headers: { Range: "bytes=99999-" } }), context); assert.equal(bad.status, 416);
  const wrong = await artifactGET(new Request(`http://localhost/api/forensics/artifacts/${f.byName["source-index.json"].id}?caseId=${f.c.id}&display=mp4&receiptId=${f.receipt.id}`), { params: Promise.resolve({ id: f.byName["source-index.json"].id }) }); assert.equal(wrong.status, 409);
  const original = await artifactGET(new Request(`http://localhost/api/forensics/artifacts/${f.evidence.original.id}?caseId=${f.c.id}&display=mp4&receiptId=${f.receipt.id}`), { params: Promise.resolve({ id: f.evidence.original.id }) }); assert.equal(original.status, 403);
});
test("a coherently rehashed index cannot replace retained parser observations", async () => {
  const f = await adoptedNavigation({ mutate: ({ report, blobs }) => { const i = JSON.parse(blobs["source-index.json"]); i.frames[1].bestEffortTimestamp = "1041"; blobs["source-index.json"] = Buffer.from(JSON.stringify(i)); report.indexes.source.sha256 = forensicByteHash(blobs["source-index.json"]); report.indexes.source.byteLength = blobs["source-index.json"].length; } });
  await assert.rejects(readVideoNavigation(f.receipt.id, f.c.id), /substituted a retained/);
});
test("source, clock, recipe, coverage and execution isolation substitutions refuse", async () => {
  for (const mutate of [({ report }) => { report.input.sha256 = "f".repeat(64); }, ({ report }) => { report.clockMapping.sourceOriginPts = "0"; }, ({ execution }) => { execution.commands[1].arguments.push("-ss", "1"); }, ({ report }) => { report.coverage.nativeMeasurements = "whole-recording"; }, ({ execution }) => { execution.network = "allowed"; }, ({ blobs }) => { blobs["command-01.stderr"] = Buffer.from("decoder concealed an error"); }]) {
    const f = await adoptedNavigation({ mutate }); await assert.rejects(readVideoNavigation(f.receipt.id, f.c.id));
  }
  const f = await adoptedNavigation(); await assert.rejects(readVideoNavigation(f.receipt.id, "00000000-0000-4000-8000-000000000999"), /not found/);
});
test("exact retained JSON preserves signed64 integer literals and refuses missing or repeated primary PTS", async () => {
  assert.equal(parseNavigationJSON(Buffer.from('{"pts":9007199254740993,"literal":"9007199254740993"}')).pts, "9007199254740993");
  const f = await adoptedNavigation(), p = JSON.parse(f.blobs["command-01.stdout"]);
  for (const value of [undefined, 1000, 999, "-9223372036854775808"]) { const changed = structuredClone(p); changed.frames[1].pts = value; assert.throws(() => navigationIndexFromProbe(Buffer.from(JSON.stringify(changed)), "source", 0)); }
});
