import test from "node:test";
import assert from "node:assert/strict";
import { AUDIO_INSPECTION_POLICY, AUDIO_INSPECTION_SCIENTIFIC_STATUS, parseAudioInspectionParameters, parseAudioInspectionReport, audioInspectionRational } from "@/lib/forensics/audio-types";
import { parseAudioRetainedJson } from "@/lib/forensics/audio-read-server";
import { syntheticAudioMaterial } from "./fixtures/audio-inspection-adopted.mjs";

test("F10.1 exact native integer counts and sums preserve the two distinct channels", () => {
  const { report } = syntheticAudioMaterial(), r = parseAudioInspectionReport(report);
  assert.equal(AUDIO_INSPECTION_POLICY.sampleCount, 262144);
  assert.equal(r.scientificStatus, AUDIO_INSPECTION_SCIENTIFIC_STATUS);
  assert.equal(r.channels[0].sumQ, "16395");
  assert.equal(r.channels[0].sumSquaresQ, "2415853649");
  assert.equal(r.channels[0].zeroCount, 3);
  assert.equal(r.channels[0].digitalLimits.integerMinimumCodeCount, 1);
  assert.equal(r.channels[0].digitalLimits.integerMaximumCodeCount, 1);
  assert.equal(r.channels[0].maximumStep.maximumQ, "32768");
  assert.equal(r.channels[1].sumQ, "9");
  assert.equal(r.channels[1].sumSquaresQ, "31");
  assert.equal(r.channels[1].zeroCount, 3);
  assert.deepEqual(r.channels[1].meanExact, { numerator: "9", denominator: "262144" });
  assert.equal(r.coverage.sourceEndOfStream, "UNKNOWN");
  assert.ok(Object.values(r.inferences).every(v => v === "UNKNOWN"));
});
test("F10.1 retains full-width S32 and exact float32 subnormal/signed-zero/above-unity quantities", () => {
  const s32 = parseAudioInspectionReport(syntheticAudioMaterial({ fmt: "s32", samples: [[-2147483648],[2147483647],[1],[0]], counts: [2,2] }).report);
  assert.equal(s32.channels[0].sumQ, "0");
  assert.equal(s32.channels[0].sumSquaresQ, "9223372032559808514");
  assert.deepEqual(s32.channels[0].maximumStep.maximumExact, { numerator: "4294967295", denominator: "2147483648" });
  const floating = parseAudioInspectionReport(syntheticAudioMaterial({ fmt: "fltp", floatBits: [[1],[0x80000000],[0x3f800000],[0x40000000]], counts: [2,2] }).report);
  assert.equal(floating.channels[0].negativeZeroCount, 1);
  assert.equal(floating.channels[0].zeroCount, 1);
  assert.equal(floating.channels[0].digitalLimits.floatPlusOneCount, 1);
  assert.equal(floating.channels[0].digitalLimits.floatBeyondPlusOneCount, 1);
  assert.equal(floating.native.scalarScaleDenominator, String(1n << 149n));
  assert.equal(floating.channels[0].sumQ, String(1n + 3n * (1n << 149n)));
  assert.equal(floating.channels[0].sumSquaresQ, String(1n + 5n * (1n << 298n)));
});
test("F10.1 missing and repeated source PTS retain decoder order and explicit clock uncertainty", () => {
  const missing = parseAudioInspectionReport(syntheticAudioMaterial({ pts: [null,4] }).report);
  assert.equal(missing.frames[0].probeClock.rawPts, null);
  assert.equal(missing.timing.sourceProbeOrigin, null);
  assert.equal(missing.timing.frameIntervals[0].probe.classification, "UNKNOWN");
  assert.equal(missing.timing.selected.sourceRelativeProbeStart, null);
  const repeat = parseAudioInspectionReport(syntheticAudioMaterial({ pts: [4,4] }).report);
  assert.deepEqual(repeat.frames.map(f => f.frameOrdinal), [0,1]);
  assert.equal(repeat.timing.frameIntervals[0].sourceFilter.classification, "OVERLAP");
  assert.equal(repeat.frames[0].packedFilterClock.timeBase, null);
});
test("F10.1 refuses changed domains, partial coverage, fabricated inference and inconsistent exact arithmetic", () => {
  const base = syntheticAudioMaterial().report;
  for (const mutate of [
    r => { r.channels[0].sumQ = "16396"; },
    r => { r.channels[0].meanSquareExact.denominator = "0"; },
    r => { r.channels[0].zeroFraction = { numerator:"6",denominator:"16" }; },
    r => { r.coverage.actualSampleCount--; },
    r => { r.selectionMap[0].prefixByteOffset++; },
    r => { r.frames[0].probeClock.rawPts = "-9223372036854775808"; },
    r => { r.frames[0].packedFilterClock.timeBase = { numerator:"1",denominator:"48000" }; },
    r => { r.native.nativeSampleFormat = "dbl"; },
    r => { r.inferences.editedAudio = "TRUE"; },
    r => { r.limits.threads = 2; },
    r => { r.preview.channelMask = 3; },
    r => { r.unreviewed = true; },
    r => { r.policy.startSample = -0; },
    r => { r.channels[0].sumQ = "1".repeat(257); },
  ]) { const altered = structuredClone(base); mutate(altered); assert.throws(() => parseAudioInspectionReport(altered)); }
  for (const patch of [{ sampleCount: 1 }, { sampleCount: 262145 }, { startSample: 2879999 }, { videoStreamIndex: 0 }, { version:"audio-inspection/v2" }]) assert.throws(() => parseAudioInspectionParameters({ ...AUDIO_INSPECTION_POLICY, ...patch }));
});
test("F10.1 probe JSON retains unsafe int64 exactly and rejects duplicate, negative-zero and malformed data", () => {
  const parse = s => parseAudioRetainedJson(Buffer.from(s), 1024);
  const observed = parse('{"pts":9223372036854775807,"dts":-9007199254740993,"small":4,"unknown":null}');
  assert.equal(observed.pts, "9223372036854775807");
  assert.equal(observed.dts, "-9007199254740993");
  assert.equal(observed.small, 4);
  for (const text of ['{"pts":1,"pts":2}', '{"pts":-0}', '{"pts":-0.0}', '{"pts":1e999}', '{"pts":NaN}', '{"pts":01}', '{"pts":1}tail', '[1,]']) assert.throws(() => parse(text));
  assert.deepEqual(audioInspectionRational(6n, 8n), { numerator:"3",denominator:"4" });
});
