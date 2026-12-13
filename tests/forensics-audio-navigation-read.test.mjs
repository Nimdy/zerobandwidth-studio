import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { forensicByteHash } from "@/lib/forensics/canonical";
import { readAudioNavigation, readGovernedAudioNavigation, validateAudioNavigationOutputs } from "@/lib/forensics/audio-navigation-read-server";
import { audioNavigationExpandedFrame } from "@/lib/forensics/audio-navigation-types";
import { AUDIO_INSPECTION_LIMITS } from "@/lib/forensics/audio-types";
import { GET as artifactGET } from "@/app/api/forensics/artifacts/[id]/route";
import { FORENSIC_ANALYZER_IDS, forensicAnalyzerCapabilities, forensicAnalyzerResources, forensicAnalyzerVersion, listForensicAnalyzers } from "@/lib/forensics/analyzer-registry";
import { adoptedAudioNavigation } from "./fixtures/audio-navigation-adopted.mjs";

const refused = e => e?.status === 409 || /Recorded audio navigation|audio navigation/i.test(e?.message ?? "");
function q(n, d = 1n) { n = BigInt(n); d = BigInt(d); let a = n < 0n ? -n : n, b = d; while (b) [a, b] = [b, a % b]; return { numerator: String(n / a), denominator: String(d / a) }; }
function rebind(report, blobs, key, name, value) { blobs[name] = Buffer.from(JSON.stringify(value)); Object.assign(report.artifacts[key], { sha256: forensicByteHash(blobs[name]), byteLength: blobs[name].length }); }

test("older native service stays healthy while audio-navigation is honestly unavailable and F10.1 bounds stay frozen", async () => {
  const analyzers = FORENSIC_ANALYZER_IDS.filter(id => id !== "audio-navigation").map(id => ({ id, version: forensicAnalyzerVersion(id), implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64), available: true, reason: null, resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) }));
  const registry = await listForensicAnalyzers({ profileId: () => "dgx-spark", service: async () => ({ protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" }, analyzers }) });
  assert.equal(registry.service.available, true); assert.equal(registry.analyzers.find(a => a.id === "metadata").available, true); assert.equal(registry.analyzers.find(a => a.id === "audio-inspection").available, true);
  const prospective = registry.analyzers.find(a => a.id === "audio-navigation"); assert.equal(prospective.available, false); assert.equal(prospective.revision, null); assert.match(prospective.reason, /not declared by the installed native service/);
  assert.equal(forensicAnalyzerCapabilities("audio-inspection").maxInputBytes, 134217728);
  assert.equal(AUDIO_INSPECTION_LIMITS.maxDecodedSeconds, 60); assert.equal(AUDIO_INSPECTION_LIMITS.maxDecodedSampleFrames, 2880000);
  assert.deepEqual(forensicAnalyzerResources("audio-navigation"), { gpu: false, ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120 });
});

test("sealed PCM custody readback binds exact WAVE payload, selected slice, channel quantities and source identity", async () => {
  const f = await adoptedAudioNavigation(); await validateAudioNavigationOutputs(f.spec, f.attempt.id, f.outputs, f.execution);
  const view = await readAudioNavigation(f.receipt.id, f.c.id);
  assert.equal(view.evidence.original.sha256, f.evidence.original.sha256); assert.notEqual(forensicByteHash(f.blobs["audio-navigation.wav"]), f.evidence.original.sha256, "the retained decoded WAVE is not the acquired PCM24 original");
  assert.equal(view.receipt.receiptSha256, f.receipt.receiptSha256); assert.equal(view.report.coverage.actualStartSample, 1); assert.equal(view.report.coverage.actualSampleCount, 6);
  assert.equal(view.whole.artifact.role, "native-decoded"); assert.equal(view.selection.artifact.role, "display-proxy"); assert.equal(view.report.artifacts.wave.dataOffset, 104); assert.equal(view.report.artifacts.selectedWave.dataOffset, 68);
  const whole = f.blobs["audio-navigation.wav"], selected = f.blobs["audio-selected.wav"], w = view.report.artifacts.wave;
  assert.equal(forensicByteHash(whole.subarray(w.dataOffset, w.dataOffset + w.dataByteLength)), w.dataSha256);
  assert.deepEqual(selected.subarray(68), whole.subarray(104 + 8, 104 + 7 * 8));
  assert.equal(view.report.wholeChannels[0].minQ, "-2147483648"); assert.equal(view.report.wholeChannels[0].maxQ, "2147483392");
  assert.deepEqual(await readGovernedAudioNavigation(f.receipt.id, f.c.id, view.whole.artifact.id), view.whole.artifact);
  assert.deepEqual(await readGovernedAudioNavigation(f.receipt.id, f.c.id, view.selection.artifact.id), view.selection.artifact);
  await assert.rejects(readAudioNavigation(f.receipt.id, randomUUID()), e => e.status === 404);
});

test("whole and selected inline WAVE need their exact case/receipt and enforce bounded byte ranges", async () => {
  const f = await adoptedAudioNavigation(), view = await readAudioNavigation(f.receipt.id, f.c.id);
  for (const [part, name] of [[view.whole, "audio-navigation.wav"], [view.selection, "audio-selected.wav"]]) {
    const get = (range, url = part.url, artifactId = part.artifact.id) => artifactGET(new Request(`http://isolated${url}`, { headers: range ? { Range: range } : {} }), { params: Promise.resolve({ id: artifactId }) });
    const all = await get(); assert.equal(all.status, 200); assert.equal(all.headers.get("content-type"), "audio/wav"); assert.equal(all.headers.get("x-content-sha256"), part.artifact.sha256); assert.deepEqual(Buffer.from(await all.arrayBuffer()), f.blobs[name]);
    const range = await get("bytes=4-11"); assert.equal(range.status, 206); assert.equal(range.headers.get("content-range"), `bytes 4-11/${f.blobs[name].length}`); assert.deepEqual(Buffer.from(await range.arrayBuffer()), f.blobs[name].subarray(4, 12));
    const suffix = await get("bytes=-4"); assert.equal(suffix.status, 206); assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), f.blobs[name].subarray(-4));
    for (const invalid of ["bytes=0-1,4-5", "bytes=-0", "bytes=999999-", "bytes=4-2", "bytes=-"]) assert.equal((await get(invalid)).status, 416);
    assert.equal((await get(undefined, part.url.replace(`&receiptId=${f.receipt.id}`, ""))).status, 400);
    assert.equal((await get(undefined, part.url.replace(f.receipt.id, randomUUID()))).status, 404);
  }
  for (const a of [f.evidence.original, f.byName["audio-envelope.json"], f.byName["audio-frame-index.json"], f.byName["audio-spectrogram.png"]]) {
    const response = await artifactGET(new Request(`http://isolated/api/forensics/artifacts/${a.id}?caseId=${f.c.id}&display=audio-navigation&receiptId=${f.receipt.id}`), { params: Promise.resolve({ id: a.id }) }); assert.equal(response.status, 403);
  }
  const foreign = await adoptedAudioNavigation(); await assert.rejects(readGovernedAudioNavigation(foreign.receipt.id, foreign.c.id, view.whole.artifact.id), e => e.status === 403);
});

test("a rehashed source-frame index cannot replace retained raw primary PTS observations", async () => {
  const f = await adoptedAudioNavigation({ mutate: ({ report, blobs }) => {
    const index = JSON.parse(blobs["audio-frame-index.json"]); index.frames[1].rawPts = "1009";
    // Keep the forged primary-clock summary consistent with the rehashed index.
    // The independent retained FFprobe observation remains the contrary witness.
    report.timing.intervalCounts.probe = { AGREES: 0, GAP: 1, OVERLAP: 0, UNKNOWN: 0 };
    report.timing.selected.probeEndExclusive = q(1012, 32000);
    rebind(report, blobs, "frameIndex", "audio-frame-index.json", index);
  } });
  await assert.rejects(readAudioNavigation(f.receipt.id, f.c.id), refused);
});

test("a rehashed plausible envelope and whole aggregate cannot replace the actual retained native PCM", async () => {
  const f = await adoptedAudioNavigation({ mutate: ({ report, blobs }) => {
    const envelope = JSON.parse(blobs["audio-envelope.json"]), bin = envelope.bins[0].channels[0], d = BigInt(bin.scaleDenominator), before = -d, after = before + 256n;
    Object.assign(bin, { minQ: String(after), maxQ: String(after), sumQ: String(after), sumSquaresQ: String(after * after), zeroCount: 0, peakExact: q(-after, d), meanSquareExact: q(after * after, d * d), rmsApprox: Number(-after) / Number(d) });
    const whole = report.wholeChannels[0], squares = BigInt(whole.sumSquaresQ) + after * after - before * before;
    Object.assign(whole, { minQ: String(after), sumQ: String(BigInt(whole.sumQ) + 256n), sumSquaresQ: String(squares), peakExact: q(d - 256n, d), meanSquareExact: q(squares, BigInt(whole.sampleCount) * d * d), rmsApprox: Math.sqrt(Number(squares) / Number(BigInt(whole.sampleCount) * d * d)) });
    rebind(report, blobs, "envelope", "audio-envelope.json", envelope);
  } });
  await assert.rejects(readAudioNavigation(f.receipt.id, f.c.id), refused);
});

test("source, clock, actual recipe, report-stdout and network substitutions fail closed", async () => {
  for (const mutate of [({ report }) => { report.input.sha256 = "f".repeat(64); }, ({ report }) => { report.timing.sourceProbeOrigin = q(0); }, ({ execution }) => { execution.commands[1].arguments.push("-ar", "44100"); }, ({ execution }) => { execution.network = "allowed"; }, ({ execution }) => { execution.commands[3].scriptSha256 = "0".repeat(64); }, ({ report }) => { report.commandRecipe.spectrogram.gain = "2"; }]) {
    const f = await adoptedAudioNavigation({ mutate }); await assert.rejects(readAudioNavigation(f.receipt.id, f.c.id), refused);
  }
  const f = await adoptedAudioNavigation({ stdoutChange: r => { r.limitations = ["a different owned method output"]; } }); await assert.rejects(readAudioNavigation(f.receipt.id, f.c.id), refused);
});

test("missing primary clocks and timestamp gaps preserve occupied PCM without invented timing; failures retain no fictional media", async () => {
  const missing = await adoptedAudioNavigation({ options: { missing: true } }), mv = await readAudioNavigation(missing.receipt.id, missing.c.id), frame = audioNavigationExpandedFrame(mv.frameIndex, mv.frameIndex.frames[1]);
  assert.equal(frame.probeClock.rawPts, null); assert.equal(frame.probeClock.presentationTime, null); assert.equal(frame.probeClock.bestEffortTimestamp, "1005"); assert.notEqual(frame.sourceFilterClock.presentationTime, null); assert.equal(mv.report.timing.selected.probeEndExclusive, null);
  const gap = await adoptedAudioNavigation({ options: { gap: true } }), gv = await readAudioNavigation(gap.receipt.id, gap.c.id);
  assert.equal(gv.report.timing.intervalCounts.probe.GAP, 1); assert.equal(gv.report.artifacts.wave.sampleFrames, 8); assert.equal(gv.report.artifacts.wave.dataByteLength, 64); assert.equal(gv.report.coverage.occupiedDurationSeconds.numerator, "1"); assert.equal(gv.report.coverage.occupiedDurationSeconds.denominator, "4000");
  for (const terminalStatus of ["failed", "cancelled"]) { const f = await adoptedAudioNavigation({ emptyFailure: true, completion: "failed", terminalStatus }); const view = await readAudioNavigation(f.receipt.id, f.c.id); for (const key of ["report", "reportArtifact", "frameIndex", "envelope", "whole", "selection", "spectrogram"]) assert.equal(view[key], null); await assert.rejects(readGovernedAudioNavigation(f.receipt.id, f.c.id, randomUUID()), e => e.status === 403); }
});
