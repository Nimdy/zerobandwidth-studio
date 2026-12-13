/**
 * RIEMANN LAB WORKBENCH VIEWS (Data, Experiments, Compare, Exports), redesigned 2026-12-01.
 *
 * Held here: the view models never invent a value — the default result is the most recent MEANINGFUL one (never a
 * refusal), execution and hypothesis are separate readings, chart data comes only from a report's own fields (or the
 * frozen H-CMP-2 rule over its own trials), a preview says what it read, a size hint exists only when a benchmark
 * measured those exact bytes, and research profiles are visible but never selectable. The views are mounted with every
 * route intercepted: data present, absent and refused.
 */
import { test } from "node:test";
import { readdirSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const results = await import("@/lib/riemann/ui/results");
const charts = await import("@/lib/riemann/ui/report-charts");
const preview = await import("@/lib/riemann/ui/preview");
const flow = await import("@/lib/riemann/ui/experiment-flow");
const exportFlow = await import("@/lib/riemann/ui/export-flow");
const { H_CMP_2_RULE } = await import("@/lib/riemann/benchmarks/h-cmp-2");
/* Every Riemann Lab component module renders as itself (the shell imports the views, the views their hooks). Read from
   the directory, so a module the shell gains renders here too instead of becoming an opaque stand-in. */
const CLIENT_MODULES = readdirSync(path.join(process.cwd(), "components/rnd/riemann"))
  .filter((name) => /\.tsx?$/.test(name)).map((name) => `@/components/rnd/riemann/${name.replace(/\.tsx?$/, "")}`);

const uuid = (n) => `${String(n).padStart(8, "0")}-1111-4222-8333-444444444444`;
const QUAL_RUN = uuid(1);
const DEV_RUN = uuid(2);
const REFUSED_RUN = uuid(3);
const SPEC_RUN = uuid(4);
const ARTS = [uuid(11), uuid(12), uuid(13), uuid(14)];
const REVISION = uuid(21);
const DATASET = uuid(22);
const EXP_REV = uuid(23);

// ── A small synthetic H-CMP-2 report (4 held-out pcm-wav files × 3 arms × 1 timed repetition) ─────────────────────

const SIZES = { // input, zstd L3, adaptive, raw
  [ARTS[0]]: [8078, 6000, 6050, 8755],
  [ARTS[1]]: [47148, 30000, 21000, 47900],
  [ARTS[2]]: [132344, 90000, 60000, 133000],
  [ARTS[3]]: [1920044, 1591852, 301571, 1920724],
};
const ARMS = ["zstd/v1@3", H_CMP_2_RULE.candidateArm, "raw/v1"];
const fileId = (a) => `pcm-wav/${a}`;
function trial(a, armIndex, index) {
  return {
    schema: "riemann-bench-trial/v1", trialIndex: index, fileId: fileId(a), family: "pcm-wav", sourceGroup: `g-${a.slice(0, 8)}`, split: "held_out",
    armId: ARMS[armIndex], phase: "timed", repetition: 0, inputBytes: String(SIZES[a][0]), outcome: "ok", reason: null,
    outputBytes: String(SIZES[a][armIndex + 1]), encodeNs: String(1000000 * (armIndex + 1)), decodeNs: "500000", restorationVerified: true, independentVerification: "passed", rssBytesAfter: "110813184",
  };
}
function hcmp2Report() {
  const trials = ARTS.flatMap((a, f) => ARMS.map((_, i) => trial(a, i, f * 3 + i)));
  const arm = (armId, i) => {
    const out = ARTS.reduce((s, a) => s + SIZES[a][i + 1], 0);
    const input = ARTS.reduce((s, a) => s + SIZES[a][0], 0);
    return {
      armId, complete: true, incompleteReasons: [], outcomes: { timed: { ok: 4, failed: 0, timeout: 0, cancelled: 0 }, warmup: { ok: 0, failed: 0, timeout: 0, cancelled: 0 } },
      totals: { inputBytes: String(input), outputBytes: String(out), payloadBytes: String(out), framingBytes: "600", bytesSavedSigned: "0", sizeFraction: out / input },
      perFile: ARTS.map((a) => ({ fileId: fileId(a), family: "pcm-wav", sourceGroup: "g", inputBytes: String(SIZES[a][0]), outputBytes: String(SIZES[a][i + 1]), framingBytes: "150", sizeConstant: true, sizeFraction: SIZES[a][i + 1] / SIZES[a][0], encodeNsMedian: 1000000 * (i + 1), decodeNsMedian: 500000, totalNsMedian: 1500000 * (i + 1) })),
      perFamily: [], timing: { samples: 4, tailReliable: false, encodeNs: { median: 1000000 * (i + 1), p95: 1200000 * (i + 1) }, decodeNs: { median: 500000, p95: 600000 }, totalNs: { median: 1, p95: 2 } },
    };
  };
  return {
    schema: "riemann-bench-report/v1", runLabel: "run", truncated: false, truncation: null, timingScope: "codec-in-memory/v1", contention: "contended",
    dataset: { datasetId: DATASET, manifestSha256: "a".repeat(64), driftCheck: "passed", splits: ["held_out"], purpose: "qualification", heldOut: { grantedHeldOutAccesses: 1, refusedHeldOutRequests: 0, heldOutAccessedMoreThanOnce: false },
      accessEvents: [{ at: "2026-12-01T16:32:26.122Z", heldOut: true, outcome: "granted", purpose: "qualification", sequence: 0, splits: ["held_out"] }] },
    plan: { fileIds: ARTS.map(fileId), armIds: ARMS, repetitions: 1, warmup: 0, plannedTrials: 12, seed: "hcmp2" },
    host: { cpuModel: "unknown", logicalCores: 20, platform: "linux", arch: "arm64" },
    recipe: { schema: "riemann-bench-recipe/v1", baselineArmId: "zstd/v1@3", bootstrapIterations: 2000, bootstrapSeed: "1", confidence: 0.95, decimals: 6, rules: [] },
    trialCount: 12, trials,
    derived: {
      trialCount: 12, outcomes: { ok: 12, failed: 0, timeout: 0, cancelled: 0 }, phases: { warmup: 0, timed: 12 }, fileIds: ARTS.map(fileId),
      arms: ARMS.map(arm),
      paired: [
        { armId: H_CMP_2_RULE.candidateArm, baselineArmId: "zstd/v1@3", status: "computed", reason: null, files: 4, size: { estimate: 0.6, low: 0.4, high: 0.9, groups: 4 }, time: null, timeReason: null, perFile: [] },
        { armId: "raw/v1", baselineArmId: "zstd/v1@3", status: "computed", reason: null, files: 4, size: { estimate: 1.3, low: 1.1, high: 1.5, groups: 4 }, time: null, timeReason: null, perFile: [] },
      ],
      ranking: { bySize: [], notRanked: [] },
    },
    limitations: ["Warm in-process measurements only."], unavailableBaselines: [],
    claims: { performance: "none", promotion: "disabled_until_held_out_qualification", note: "Instrument output on the stated dataset revision." },
  };
}

const spectralReport = () => ({
  schema: "riemann-spectral-report/v1", hypothesis: { id: "H-SPEC-1", stoppingRule: "Stop at budget." }, outcome: "completed",
  summary: {
    hypothesisResult: "inconclusive", heldOutLosses: 0, development: { trials: 120, failed: 0 }, heldOut: { trials: 0, failed: 0, selected: [], matched: [] }, stoppedBy: null, verdicts: [],
    protocol: { designedControls: ["zeta-designed-i16"] },
    selections: [
      ...[["lpc", 0.5], ["dct", 0.6], ["zeta", 0.8], ["raw-zstd", 0.95]].map(([basis, r]) => ({ family: "sines-i16", basis, config: {}, developmentBytes: r * 1000, developmentInputBytes: 1000 })),
      ...[["dct", 0.4], ["zeta", 0.7], ["lpc", 0.9]].map(([basis, r]) => ({ family: "noise-i16", basis, config: {}, developmentBytes: r * 1000, developmentInputBytes: 1000 })),
      ...[["zeta", 0.3], ["lpc", 0.6], ["dct", 0.7]].map(([basis, r]) => ({ family: "zeta-designed-i16", basis, config: {}, developmentBytes: r * 1000, developmentInputBytes: 1000 })),
    ],
    families: [],
  },
  trials: { count: 120, ndjsonSha256: "9".repeat(64) },
});

const result = (runId, extra) => ({ runId, kind: "experiment", lane: "H-CMP-2", hypothesisId: "H-CMP-2", purpose: "qualification", executionState: "completed", hypothesisResult: "supported",
  hypothesisResultBasis: "frozen rule evaluateHCmp2", reportVerified: true, headline: [{ label: "Aggregate size vs zstd/v1@3", value: 0.507, unit: "ratio" }], completedAt: "2026-12-01T16:32:31.268Z", reason: null, ...extra });
const RESULTS = [
  result(REFUSED_RUN, { executionState: "refused", hypothesisResult: null, reportVerified: null, headline: [], completedAt: "2026-12-01T16:40:00Z", reason: { code: "RESOURCE_UNAVAILABLE", message: "scratch capacity could not be verified" } }),
  result(uuid(9), { kind: "computation", lane: "zeta-zeros", hypothesisId: null, purpose: null, hypothesisResult: "not_applicable", completedAt: "2026-12-01T16:35:00Z" }),
  result(QUAL_RUN),
  result(DEV_RUN, { purpose: "development", hypothesisResult: null, completedAt: "2026-12-01T15:30:00Z" }),
];

// ── View models ───────────────────────────────────────────────────────────────────────────────────────────────────

test("the default result is the most recent meaningful one: never a refusal or a computation, a verdict preferred, the address's run first", () => {
  const items = results.parseResults({ items: [...RESULTS, { runId: "nope", executionState: "completed" }] }).items;
  assert.equal(items.length, 4, "a malformed row is dropped");
  assert.equal(results.defaultResult(items).runId, QUAL_RUN);
  assert.equal(results.defaultResult(items, DEV_RUN).runId, DEV_RUN, "the run the address names wins");
  assert.equal(results.defaultResult(items.filter((i) => i.runId !== QUAL_RUN)).runId, DEV_RUN, "without a verdict, the newest completed experiment with a verified report");
  assert.equal(results.defaultResult(items.filter((i) => i.runId === REFUSED_RUN)), null, "a refusal is never a result");
  assert.equal(results.defaultResult(results.parseResults({ items: [result(QUAL_RUN, { reportVerified: false })] }).items), null, "a report that does not verify is not meaningful");
});

test("execution and hypothesis are separate readings, and a missing verdict is never 'not supported'", () => {
  const [refused, , qual, dev] = results.parseResults({ items: RESULTS }).items;
  assert.equal(results.executionVerdict(qual).label, "Completed");
  assert.equal(results.hypothesisVerdict(qual).label, "Supported");
  assert.equal(results.executionVerdict(refused).label, "Refused");
  assert.match(results.executionVerdict(refused).detail, /RESOURCE_UNAVAILABLE: scratch capacity/);
  assert.equal(results.hypothesisVerdict(refused).label, "No result");
  assert.equal(results.hypothesisVerdict(dev).label, "No verdict (development)");
  assert.equal(results.hypothesisVerdict({ ...qual, hypothesisResult: null, reportVerified: false }).label, "Report did not verify");
  const status = results.hypothesisStatus(results.parseResults({ items: RESULTS }).items, "H-CMP-2");
  assert.equal(status.latest.runId, QUAL_RUN, "the latest qualification is the hypothesis' status");
  assert.equal(status.refused, 1);
  assert.equal(results.headlineValue({ label: "x", value: 0.507, unit: "ratio" }), "0.507");
  assert.equal(results.headlineValue({ label: "x", value: 10827, unit: "checkpoints" }), "10,827 checkpoints");
});

test("the results timeline puts completed and refused runs on separate lanes and clusters adjacent refusals with their reason", () => {
  const items = results.parseResults({ items: [
    ...RESULTS,
    result(uuid(5), { executionState: "refused", hypothesisResult: null, completedAt: "2026-12-01T16:40:01Z", reason: { code: "R", message: "scratch capacity could not be verified" } }),
    result(uuid(6), { executionState: "running", completedAt: null }),
  ] }).items;
  const t = results.resultTimeline(items);
  assert.deepEqual(t.marks.filter((m) => m.lane === "refused").map((m) => m.runId).sort(), [REFUSED_RUN, uuid(5)].sort());
  assert.equal(t.clusters.length, 1);
  assert.equal(t.clusters[0].count, 2);
  assert.equal(t.clusters[0].reason, "scratch capacity could not be verified");
  assert.equal(t.unplaced, 1, "an active run is listed, not placed");
  assert.ok(t.marks.every((m) => m.at > 0 && m.at < 1), "every mark inside the axis");
  assert.ok(t.ticks.length >= 2);
  assert.deepEqual(results.resultTimeline([]).marks, []);
});

test("compression chart data comes from the report's own fields; H-CMP-2 allowances are the frozen rule's, the Pareto frontier is non-dominated", () => {
  const c = charts.compressionCharts({ report: hcmp2Report() }, "H-CMP-2");
  assert.equal(c.baselineArmId, "zstd/v1@3");
  assert.equal(c.candidateArmId, H_CMP_2_RULE.candidateArm);
  assert.equal(c.files.length, 4);
  const small = c.files.find((f) => f.artifactId === ARTS[0]);
  assert.equal(small.allowanceBytes, 64, "max(⌈6000/100⌉, 64)");
  assert.equal(small.within, true, "+50 B within a 64 B allowance");
  assert.equal(c.files.find((f) => f.artifactId === ARTS[3]).allowanceBytes, 15919, "⌈1,591,852 / 100⌉");
  assert.equal(c.hcmp2.verdict, "supported");
  assert.deepEqual(c.forest.map((r) => [r.label, r.estimate, r.low, r.high]), [["adaptive.v1/pcm", 0.6, 0.4, 0.9], ["raw/v1", 1.3, 1.1, 1.5]], "intervals as recorded, ordered by estimate");
  const frontier = c.arms.filter((a) => a.onFrontier).map((a) => a.armId).sort();
  assert.deepEqual(frontier, [H_CMP_2_RULE.candidateArm, "zstd/v1@3"].sort(), "raw/v1 is larger AND slower than zstd L3: dominated");
  assert.deepEqual(charts.paretoFrontier([{ x: 1, y: 3 }, { x: 2, y: 2 }, { x: 3, y: 3 }, { x: 3, y: 1 }]).map((p) => [p.x, p.y]), [[1, 3], [2, 2], [3, 1]]);
  const incomplete = hcmp2Report();
  incomplete.derived.arms[2] = { ...incomplete.derived.arms[2], complete: false, incompleteReasons: ["failed:encode_error"], totals: null, timing: null, perFile: null };
  const ci = charts.compressionCharts({ report: incomplete }, "H-CMP-2");
  assert.equal(ci.arms.some((a) => a.armId === "raw/v1"), false, "an incomplete arm is never plotted");
  assert.deepEqual(ci.incomplete, [{ armId: "raw/v1", reasons: ["failed:encode_error"] }]);
  assert.equal(charts.compressionCharts({ report: { schema: "riemann-arith-report/v1" } }), null);
});

test("lane chart data: H-PRIM-1 keeps the per-class range (never a median of medians); H-SPEC-1 ranks ζ per family and explains a negative result from its numbers", () => {
  const stats = (median) => ({ answered: 20, correct: 20, incorrect: 0, refused: 0, medianTimeNs: median });
  const prim = charts.primCharts({ report: { summary: { trialsRun: 60, failures: 0, cells: [
    { band: 16, class: "prime", trials: 20, byMethod: { "miller-bach": stats(300), probabilistic: stats(50) } },
    { band: 16, class: "carmichael", trials: 20, byMethod: { "miller-bach": stats(100), probabilistic: stats(40) } },
    { band: 32, class: "prime", trials: 20, byMethod: { "miller-bach": stats(900) } },
  ] } } });
  const mb = prim.series.find((s) => s.method === "miller-bach");
  assert.deepEqual(mb.points.map((p) => [p.band, p.low, p.high, p.classes]), [[16, 100, 300, 2], [32, 900, 900, 1]]);
  assert.deepEqual(prim.bands.map((b) => [b.band, b.trials, b.correct]), [[16, 40, 80], [32, 20, 20]]);

  const spec = charts.spectralCharts({ report: spectralReport() });
  assert.deepEqual(spec.families.map((f) => [f.family, f.zetaRank, f.basisCount]), [["noise-i16", 2, 3], ["sines-i16", 3, 4], ["zeta-designed-i16", 1, 3]], "natural families first, the designed control last");
  const words = spec.explanation.join(" ");
  assert.match(words, /On the 2 families not built from ζ, the ζ-ordinate basis ranks between 2 and 3 of 3 .* and is never the best; the fewest bytes went to dct \(1\), lpc \(1\)/);
  assert.match(words, /It is best only on zeta-designed-i16, the positive control/);
  assert.match(words, /it has not run \(0 held-out trials\), so the result is inconclusive, not refuted/);
  assert.doesNotMatch(words, /winner/i);

  const arith = charts.arithCharts({ report: { summary: { checkpointsRun: 3, verdicts: { contained: 3 }, firstFailure: null, widthsAtDecades: [{ x: 1000, candidateWidthApprox: 120, controlWidthUpper: "0.000000000000000000054211" }, { x: 100, candidateWidthApprox: 16.8, controlWidthUpper: "1e-20" }] } } });
  assert.deepEqual(arith.widths.map((w) => w.x), [100, 1000], "ordered by x");
  assert.equal(arith.contained, 3);
  assert.equal(arith.violated, 0, "no violated key recorded is zero violated only because verdicts were recorded");
  assert.equal(charts.arithCharts({ report: { summary: { widthsAtDecades: [] } } }).contained, null, "no verdicts recorded: not reported, never zero");
});

test("a preview is read as sent and says what it read; the envelope keeps every peak; entropy reads against its 8-bit ceiling", () => {
  const body = {
    kind: "pcm-waveform", channels: 2, sampleRate: 48000, bitsPerSample: 16, frames: 480000, durationSeconds: 10, envelopeFrames: 96000,
    envelope: [[{ min: -0.2, max: 0.1 }, { min: -0.9, max: 0.3 }, { min: -0.1, max: 1.4 }, { min: 0, max: 0.2 }], [{ min: -0.1, max: 0.1 }, { min: -0.1, max: 0.1 }, { min: -0.1, max: 0.1 }, { min: -0.1, max: 0.1 }]],
    byteStats: { histogram: Array.from({ length: 256 }, (_, i) => (i === 0 ? 1000 : 3)), entropyBitsPerByte: 7.596, zeroFraction: 0.4, printableFraction: 0.1 },
    adapter: { detected: "pcm-wav", refusal: null }, sample: { bytesRead: "16777216", totalBytes: "1966080000", complete: false },
  };
  const view = preview.parsePreview(body);
  assert.equal(view.kind, "pcm-waveform");
  assert.equal(preview.sampleWords(view.sample), "first 16.00 MiB of 1.83 GiB read", "the read bound, in words");
  assert.equal(preview.sampleWords({ bytesRead: "1536", totalBytes: "1536", complete: true }), "whole file read (1.50 KiB)");
  const columns = preview.envelopeColumns(view.waveform.envelope[0], 2);
  assert.deepEqual(columns.map((c) => [c.x, c.min, c.max]), [[0, -0.9, 0.3], [1, -0.1, 1]], "min of mins, max of maxes, clamped to full scale");
  assert.deepEqual(preview.envelopeSeconds(view.waveform), { covered: 2, total: 10 }, "the drawn axis covers the frames read, not the file");
  assert.deepEqual(preview.waveformFacts(view.waveform), ["PCM 16-bit", "stereo", "48 kHz", "10.000 s"]);
  const e = preview.entropyReading(7.596);
  assert.equal(e.value, "7.596");
  assert.ok(Math.abs(e.fraction - 7.596 / 8) < 1e-12);
  assert.match(preview.entropyReading(7.95).words, /no byte-level redundancy/);
  const heights = preview.histogramHeights(body.byteStats.histogram);
  assert.equal(heights[0], 1);
  assert.ok(heights[1] > 0 && heights[1] < 0.3, "log scale: 3 against 1000");
  assert.equal(preview.parsePreview({ kind: "byte-stats", byteStats: { histogram: [1, 2], entropyBitsPerByte: 1 }, sample: body.sample, adapter: {} }), null, "a histogram that is not 256 bins is not a preview");
  assert.equal(preview.parsePreview({ ...body, byteStats: { ...body.byteStats, entropyBitsPerByte: 9 } }), null, "entropy above 8 bits/byte is impossible");
});

test("export flow: a size hint exists only for these exact bytes; stages never read done before the run records it; research profiles are never selectable", () => {
  const artifact = { artifactId: ARTS[3], byteLength: "1920044" };
  const sizes = exportFlow.measuredSizes(artifact, [{ runId: QUAL_RUN, hypothesisId: "H-CMP-2", body: { report: hcmp2Report() } }]);
  assert.equal(sizes.get("zstd/v1@3").outputBytes, 1591852);
  assert.equal(sizes.get(H_CMP_2_RULE.candidateArm).outputBytes, 301571);
  assert.equal(sizes.get("zstd/v1@3").runId, QUAL_RUN);
  assert.equal(sizes.has("zstd/v1@9"), false, "an arm the benchmark did not run has no size");
  assert.equal(exportFlow.measuredSizes({ artifactId: ARTS[3], byteLength: "1920045" }, [{ runId: QUAL_RUN, hypothesisId: null, body: hcmp2Report() }]).size, 0, "a different length is different bytes");
  assert.equal(exportFlow.measuredSizes({ artifactId: uuid(99), byteLength: "1920044" }, [{ runId: QUAL_RUN, hypothesisId: null, body: hcmp2Report() }]).size, 0);
  assert.equal(exportFlow.armForCodec("raw/v1", null), "raw/v1");
  assert.equal(exportFlow.armForCodec("zstd/v1", 9), "zstd/v1@9");

  const base = { sourceTitle: "a.wav", codecLabel: "zstd/v1 · level 3", encrypted: false, envelopeAvailable: true };
  assert.deepEqual(exportFlow.exportStages({ ...base, sourceTitle: null, run: null }).map((s) => s.state), ["waiting", "waiting", "skipped", "waiting", "waiting"]);
  assert.deepEqual(exportFlow.exportStages({ ...base, run: { state: "running", evidence: null, output: null } }).map((s) => s.state), ["done", "done", "skipped", "active", "waiting"]);
  assert.deepEqual(exportFlow.exportStages({ ...base, run: { state: "completed", evidence: { integrity: "passed", bitExactRoundTrip: "passed" }, output: { kind: "zre" } } }).map((s) => s.state), ["done", "done", "skipped", "done", "done"]);
  assert.deepEqual(exportFlow.exportStages({ ...base, run: { state: "failed", evidence: {}, output: null } }).map((s) => s.state).slice(3), ["failed", "failed"]);
  const [profile] = exportFlow.researchProfiles(true);
  assert.equal(profile.qualified, true);
  assert.match(profile.reason, /Eligible, not admitted — an operator admits it on the serving host/);
  assert.equal(profile.selectable, false, "without the server's admission nothing is selectable");
  assert.match(exportFlow.researchProfiles(false)[0].reason, /Not eligible/);
  // Deploy 254 live: with the server's state not yet read, nothing is claimed either way (it used to infer "not
  // eligible" from the first page of the results index, which a busy installation had paged past).
  const [unread] = exportFlow.researchProfiles(null, null, { sourceArtifactId: "11111111-1111-4111-8111-111111111111" });
  assert.match(exportFlow.researchProfiles(null, null)[0].reason, /Choose an input to read this profile's state/);
  assert.equal(unread.stateKnown, false);
  assert.equal(unread.qualified, false);
  assert.equal(unread.selectable, false);
  assert.match(unread.reason, /Reading this profile's state from the server/);
  assert.doesNotMatch(unread.reason, /Not eligible|Eligible/);
  assert.deepEqual(exportFlow.deliveredRatio(1920044, 1342188), { ratio: "0.699", saved: "30.1 % saved" });
  assert.equal(exportFlow.deliveredRatio(null, 5), null);
});

test("the research flow: ten stages, a closed question closes them, the execution timeline is the run's own events, and a re-qualification names the ledger", async () => {
  const { HYPOTHESES } = await import("@/lib/riemann/research/hypotheses");
  const h = (id) => HYPOTHESES.find((x) => x.hypothesisId === id);
  const events = [
    { sequence: 1, kind: "admitted", stage: null, at: "2026-12-01T16:32:25.704Z", message: null },
    { sequence: 2, kind: "state.claimed", stage: null, at: "2026-12-01T16:32:25.807Z", message: null },
    { sequence: 3, kind: "dataset.held_out_access", stage: "preflight", at: "2026-12-01T16:32:25.906Z", message: null },
    { sequence: 4, kind: "state.running", stage: "benchmarking", at: "2026-12-01T16:32:25.906Z", message: null },
    { sequence: 5, kind: "state.finalizing", stage: "verifying", at: "2026-12-01T16:32:31.125Z", message: null },
    { sequence: 6, kind: "state.completed", stage: "publishing", at: "2026-12-01T16:32:31.268Z", message: null },
  ];
  const t = flow.executionTimeline(events);
  assert.equal(t.totalMs, 5564);
  assert.deepEqual(t.phases.map((p) => [p.label, p.from, p.to]), [["admitted → claimed", 0, 202], ["benchmarking", 202, 5421], ["verifying", 5421, 5564]]);
  assert.equal(t.events.filter((e) => e.heldOut).length, 1);
  assert.equal(flow.executionTimeline(events.slice(0, 1)), null, "one event is not a timeline");
  const latest = results.parseResults({ items: [result(QUAL_RUN)] }).items[0];
  const stages = flow.flowStages({ hypothesis: h("H-CMP-2"), laneKind: "dataset-arms", closed: false, revision: null, latest, events });
  assert.deepEqual(stages.map((s) => s.label), ["Question", "Method", "Data", "Candidate", "Controls", "Parameters", "Criteria", "Budget", "Execution", "Result"]);
  assert.equal(stages[8].state, "done");
  assert.match(stages[8].sub, /completed · 5\.6 s/);
  assert.equal(stages[9].sub, "supported");
  const closed = flow.flowStages({ hypothesis: h("H-CRYPTO-1"), laneKind: null, closed: true, revision: null, latest: null, events: [] });
  assert.deepEqual(closed.map((s) => s.state), ["frozen", ...Array(9).fill("closed")]);
  const protocol = flow.flowStages({ hypothesis: h("H-ARITH-1"), laneKind: "frozen-protocol", closed: false, revision: null, latest: null, events: [] });
  assert.equal(protocol[2].sub, "frozen in the protocol");
  const ledger = flow.heldOutLedger(hcmp2Report(), QUAL_RUN);
  assert.deepEqual([ledger.granted, ledger.refused, ledger.moreThanOnce, ledger.accessedAt], [1, 0, false, "2026-12-01T16:32:26.122Z"]);
  assert.match(flow.requalificationRefusal(latest, ledger), /read once, for qualification, by run 00000001 at 16:32:26 UTC\. A second qualification read is refused by the held-out ledger/);
  assert.equal(flow.requalificationRefusal(null, null), null, "no qualification yet: nothing to refuse");
  const revisions = flow.parseExperimentRevisions({ items: [{ experimentRevisionId: EXP_REV, hypothesisId: "H-CMP-2", kind: "dataset-arms", purpose: "qualification", splits: ["held_out"], arms: ARMS, datasetRevisionId: REVISION, budget: { profileId: "baseline-cpu/v1" }, repetitions: 3, createdAt: "2026-12-01T16:32:25Z" }, { experimentRevisionId: "bad" }] });
  assert.equal(revisions.length, 1);
  assert.equal(flow.revisionFor(revisions, "H-CMP-2").budgetProfileId, "baseline-cpu/v1");
});

// ── Rendered views ────────────────────────────────────────────────────────────────────────────────────────────────

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");
const capabilities = (extra = {}) => ({
  apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }, { operation: "benchmark", available: true }, { operation: "restore", available: true }],
  codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", levels: [1, 3, 9], available: true }],
  envelope: { available: false, reason: "age is not installed on this host" }, fixtures: { available: false, reason: "off" },
  experiments: { lanes: [
    { hypothesisId: "H-CMP-2", available: true, reason: null, kind: "dataset-arms", protocol: { summary: "Budgeted per-file adaptive selection.", developmentScope: "Development: train and development.", heldOutScope: "Qualification: held_out only." } },
    { hypothesisId: "H-CRYPTO-1", available: false, reason: "Closed: no construction (P10 disposition, 2026-12-01)", kind: null, protocol: null },
  ] },
  ...extra,
});
const runView = (runId, extra = {}) => ({ schema: "riemann-run-view/v1", runId, jobId: runId, attemptId: runId, specSha256: "e".repeat(64), state: "completed", stage: null, stopRequested: false, revision: 1,
  processedBytes: "1", totalBytes: "1", output: null, receiptId: null, reason: null, createdAt: "2026-12-01T16:32:25Z", updatedAt: "2026-12-01T16:32:31Z", operation: "benchmark", experimentRevisionId: EXP_REV, hypothesisId: "H-CMP-2", ...extra });
const artifact = (i, extra = {}) => ({ artifactId: ARTS[i], sha256: String(i + 1).repeat(64), byteLength: String(SIZES[ARTS[i]][0]), kind: "opaque-source", owner: "riemann", createdAt: "2026-12-01T16:31:00Z", label: `hcmp2-held-0${i}`, provenance: null, ...extra });
const datasetList = { items: [{ dataset: { datasetId: DATASET, label: "H-CMP-2 held-out PCM", purpose: "benchmark" }, latestRevision: { revisionId: REVISION, datasetId: DATASET, manifestSha256: "a".repeat(64), createdAt: "2026-12-01T16:31:59Z",
  entries: ARTS.map((a, i) => ({ artifactId: a, expectedSha256: String(i + 1).repeat(64), family: "pcm-wav", sourceGroup: `g-${i}`, split: "held_out", byteLength: String(SIZES[a][0]) })) } }] };
const wavePreview = (complete) => ({ kind: "pcm-waveform", channels: 1, sampleRate: 48000, bitsPerSample: 16, frames: 96000, durationSeconds: 2, envelopeFrames: complete ? 96000 : 48000,
  envelope: [Array.from({ length: 64 }, (_, i) => ({ min: -Math.abs(Math.sin(i)), max: Math.abs(Math.sin(i)) }))],
  byteStats: { histogram: Array.from({ length: 256 }, () => 10), entropyBitsPerByte: 7.596, zeroFraction: 0.01, printableFraction: 0.3 }, adapter: { detected: "pcm-wav", refusal: null },
  sample: complete ? { bytesRead: "8078", totalBytes: "8078", complete: true } : { bytesRead: "16777216", totalBytes: "33554432", complete: false } });

async function mount(search, routes) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url) });
    return routes(method, String(url), init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: CLIENT_MODULES });
  const { RiemannLab } = await runtime.load("@/components/rnd/riemann/riemann-lab");
  const draw = () => runtime.render(RiemannLab, { initial: links.parseRiemannLink(new URLSearchParams(search)) });
  draw();
  const settle = async () => { for (let i = 0; i < 4; i += 1) { draw(); await runtime.flushEffects(); for (let j = 0; j < 8; j += 1) await new Promise((r) => setImmediate(r)); } };
  await settle();
  return { runtime, draw, requests, settle, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
}

function workbenchRoutes({ resultsBody = { items: RESULTS }, reportFor = {}, previews = {}, artifacts = [], runFor = {} } = {}) {
  return (method, url) => {
    if (method !== "GET") return respond(405, { error: { code: "METHOD", message: url } });
    if (url === "/api/riemann/capabilities") return respond(200, capabilities());
    if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [runView(QUAL_RUN), runView(DEV_RUN), runView(REFUSED_RUN, { state: "refused", reason: { code: "RESOURCE_UNAVAILABLE", message: "scratch capacity could not be verified" } })] });
    if (url.startsWith("/api/riemann/results")) return resultsBody === null ? respond(404, undefined) : respond(200, resultsBody);
    if (url.startsWith("/api/riemann/experiments")) return respond(200, { items: [{ experimentRevisionId: EXP_REV, hypothesisId: "H-CMP-2", kind: "dataset-arms", purpose: "qualification", splits: ["held_out"], arms: ARMS, baselineArmId: "zstd/v1@3", datasetRevisionId: REVISION, budget: { profileId: "baseline-cpu/v1" }, repetitions: 1, warmup: 0, seed: "hcmp2", createdAt: "2026-12-01T16:32:25Z" }] });
    const report = /^\/api\/riemann\/runs\/([0-9a-f-]+)\/report$/.exec(url);
    if (report) return reportFor[report[1]] ? respond(200, { report: reportFor[report[1]] }) : respond(404, { error: { code: "NOT_FOUND", message: "no report" } });
    if (/^\/api\/riemann\/runs\/[0-9a-f-]+\/events/.test(url)) return respond(200, { events: [
      { sequence: 1, kind: "admitted", at: "2026-12-01T16:32:25.704Z" }, { sequence: 2, kind: "state.running", stage: "benchmarking", at: "2026-12-01T16:32:25.906Z" },
      { sequence: 3, kind: "state.completed", stage: "publishing", at: "2026-12-01T16:32:31.268Z" }], nextSequence: 3, terminal: true });
    if (/^\/api\/riemann\/runs\/[0-9a-f-]+$/.test(url)) { const id = url.split("/").pop(); return respond(200, { run: runFor[id] ?? runView(id) }); }
    const pv = /^\/api\/riemann\/artifacts\/([0-9a-f-]+)\/preview$/.exec(url);
    if (pv) return previews[pv[1]] ? respond(200, previews[pv[1]]) : respond(404, { error: { code: "NOT_FOUND", message: "no preview" } });
    if (url.startsWith("/api/riemann/artifacts?kind=opaque-source")) return respond(200, { items: artifacts, nextCursor: null });
    if (url.startsWith("/api/riemann/artifacts?")) return respond(200, { items: [] });
    if (url === "/api/riemann/datasets") return respond(200, datasetList);
    // A server without the profile route (older): the Exports view may then read only a supported H-CMP-2 the results
    // list actually shows, never a negative from a page of results.
    if (url.startsWith("/api/riemann/profiles")) return respond(404, undefined);
    return respond(200, { items: [] });
  };
}

test("Exports never calls the profile 'not eligible' from a page of results: with no input chosen it asks for one (deploy 254 live)", async () => {
  // Live: 50+ newer runs pushed the H-CMP-2 qualification off the first results page and the view said "Not eligible"
  // for a supported, admitted profile. The results here list no H-CMP-2 run and no input is chosen.
  const lab = await mount("view=exports", workbenchRoutes({ artifacts: [] }));
  try {
    const tree = lab.draw();
    const profile = renderedNodes(tree, (n) => n.type === "button" && /adaptive\.v1\/pcm/.test(renderedText(n)))[0];
    assert.ok(profile, "the research profile row is shown");
    const reason = renderedText(renderedNodes(tree, (n) => n.props?.id === profile.props["aria-describedby"])[0]);
    assert.doesNotMatch(reason, /Not eligible/);
    assert.match(reason, /Choose an input to read this profile's state/);
    assert.match(renderedText(profile), /H-CMP-2\s+· reading/);
  } finally { lab.restore(); }
});

test("Compare opens the most recent meaningful result by default — never the newer refusal — and draws it from its own report with execution and hypothesis apart", async () => {
  const lab = await mount("view=compare", workbenchRoutes({ reportFor: { [QUAL_RUN]: hcmp2Report() }, artifacts: [artifact(0), artifact(3)] }));
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    assert.ok(lab.requests.some((r) => r.url === `/api/riemann/runs/${QUAL_RUN}/report`), "the default result's report is read");
    assert.ok(!lab.requests.some((r) => r.url === `/api/riemann/runs/${REFUSED_RUN}/report`), "a refusal has no report to read");
    assert.ok(lab.requests.every((r) => r.method === "GET"));
    assert.match(text, /Most recent meaningful result · qualification · run 00000001/);
    assert.match(text, /H-CMP-2: adaptive transform choice vs zstd L3 on 4 held-out files/);
    assert.match(text, /Execution Completed/);
    assert.match(text, /Hypothesis Supported/);
    assert.match(text, /1 run refused: scratch capacity could not be verified/, "the refused lane names the recorded reason");
    assert.match(text, /4 of 4 files within allowance/);
    assert.doesNotMatch(text, /Report recorded; open it in Compare/, "no self-link back to the view it is on");
    const plots = renderedNodes(tree, (n) => n.type === "svg" && /Complete artifact bytes per file for 4 files|Pareto frontier|p95 whiskers|bootstrap intervals/.test(n.props["aria-label"] ?? ""));
    assert.equal(plots.length, 4, "bytes per file, Pareto, latency and forest");
    const trace = renderedNodes(tree, (n) => n.type === "a" && renderedText(n).trim() === "Trace in Evidence")[0];
    assert.equal(trace.props.href, links.riemannHref({ view: "evidence", run: QUAL_RUN }));
    const marks = renderedNodes(tree, (n) => n.type === "g" && n.props.role === "button" && /^H-CMP-2,/.test(n.props["aria-label"] ?? ""));
    assert.equal(marks.length, 2, "both completed H-CMP-2 runs are on the completed lane");
    await marks.find((m) => /development/.test(m.props["aria-label"])).props.onClick();
    assert.equal(lab.runtime.navigation.at(-1).args[0], `/rnd/riemann?view=compare&run=${DEV_RUN}`, "a mark names its run in the address");
  } finally { lab.restore(); }
});

test("Compare with nothing meaningful draws no empty chart, and a negative H-SPEC-1 result is explained from its own numbers", async () => {
  const none = await mount("view=compare", workbenchRoutes({ resultsBody: { items: [RESULTS[0]] } }));
  try {
    const text = textOf(none.draw());
    assert.match(text, /No conclusion yet/);
    assert.equal(renderedNodes(none.draw(), (n) => n.type === "svg" && /Pareto|per file|bootstrap/.test(n.props["aria-label"] ?? "")).length, 0, "no chart without a report");
  } finally { none.restore(); }

  const spec = await mount("view=compare", workbenchRoutes({ resultsBody: { items: [result(SPEC_RUN, { lane: "H-SPEC-1", hypothesisId: "H-SPEC-1", purpose: "development", hypothesisResult: "inconclusive", headline: [] })] }, reportFor: { [SPEC_RUN]: spectralReport() } }));
  try {
    const text = textOf(spec.draw());
    assert.match(text, /Negative result · development/);
    assert.match(text, /H-SPEC-1: a predictor built on ζ-zero frequencies loses to ordinary bases on every natural signal family/);
    assert.match(text, /What the picture says\. On the 2 families not built from ζ/);
    assert.match(text, /Hypothesis Inconclusive/);
    assert.match(text, /ζ basis rank 1 of 3/);
  } finally { spec.restore(); }
});

test("Data draws the selected source from its bounded preview — a real envelope, the read bound said aloud — and an absent preview invents nothing", async () => {
  const lab = await mount("view=data", workbenchRoutes({ reportFor: { [QUAL_RUN]: hcmp2Report() }, previews: { [ARTS[0]]: wavePreview(false), [ARTS[3]]: wavePreview(true) }, artifacts: [artifact(0), artifact(1), artifact(3)] }));
  try {
    let tree = lab.draw();
    let text = textOf(tree);
    assert.match(text, /hcmp2-held-00/);
    assert.match(text, /Preview of the first 16 MiB only/, "a partial read is said aloud");
    assert.match(text, /first 16\.00 MiB of 32\.00 MiB read/);
    assert.match(text, /7\.596 bits\/byte/);
    const wave = renderedNodes(tree, (n) => n.type === "svg" && /^Waveform envelope, 1 channel, 1\.000 s drawn \(the read bound\)/.test(n.props["aria-label"] ?? ""));
    assert.equal(wave.length, 1, "the envelope covers the frames read: 48,000 of 96,000 at 48 kHz");
    assert.match(text, /Measured in H-CMP-2 · run 00000001 6,000 → 6,050 bytes · zstd L3 → adaptive\.v1\/pcm/, "the measured candidate, even where it lost by 50 bytes");
    assert.match(text, /Preservation boundary · sealed held-out/);
    assert.match(text, /Read once ?, for qualification, by run 00000001 at 16:32:26 UTC/);
    const points = renderedNodes(tree, (n) => n.type === "g" && n.props.role === "button" && /bits per byte$/.test(n.props["aria-label"] ?? ""));
    assert.equal(points.length, 2, "a landscape point only for a source with a readable preview");
    const row = renderedNodes(tree, (n) => n.type === "button" && /hcmp2-held-01/.test(renderedText(n)))[0];
    await row.props.onClick();
    await lab.settle();
    tree = lab.draw();
    text = textOf(tree);
    assert.match(text, /No preview NOT_FOUND: no preview/, "the route's own words");
    const cell = textOf(renderedNodes(tree, (n) => n.props?.id === "riemann-selected-source")[0]);
    assert.doesNotMatch(cell, /bits\/byte|Entropy|Byte distribution/, "no entropy or histogram for a source without a preview");
    assert.ok(lab.requests.every((r) => r.method === "GET"), "the library only reads");
    /* A link when the shell passes no callback, a button that navigates when it does: either way the experiment that used
       this file's revision. */
    const use = renderedNodes(tree, (n) => (n.type === "a" || n.type === "button") && renderedText(n).trim() === "Use in experiment")[0];
    if (use.type === "a") assert.equal(use.props.href, "/rnd/riemann?view=experiments&hypothesis=H-CMP-2");
    else {
      await use.props.onClick();
      assert.equal(lab.runtime.navigation.at(-1).args[0], "/rnd/riemann?view=experiments&hypothesis=H-CMP-2");
    }
  } finally { lab.restore(); }
});

test("Experiments: the workbench shows the ten-stage flow, the latest run's own timeline and separate verdicts, and refuses a second qualification with the ledger's reason", async () => {
  const lab = await mount("view=experiments&hypothesis=H-CMP-2", workbenchRoutes({ reportFor: { [QUAL_RUN]: hcmp2Report() }, artifacts: [artifact(0), artifact(3)] }));
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    const ribbon = renderedNodes(tree, (n) => n.type === "nav" && n.props["aria-label"] === "Research flow")[0];
    assert.equal(renderedNodes(ribbon, (n) => n.type === "a").length, 10);
    assert.deepEqual(renderedNodes(ribbon, (n) => n.type === "a").map((a) => a.props.href), ["question", "method", "data", "candidate", "controls", "parameters", "criteria", "budget", "execution", "result"].map((id) => `#riemann-cell-${id}`));
    for (const id of ["question", "method", "data", "candidate", "controls", "parameters", "criteria", "budget", "execution", "result"]) {
      assert.equal(renderedNodes(tree, (n) => n.props?.id === `riemann-cell-${id}`).length, 1, `${id} cell exists`);
    }
    assert.match(text, /Can a budgeted per-file transform choice beat plain zstd on real audio/);
    assert.match(text, /Σ_f A_f ≤ 0\.95 · Σ_f Z_f/);
    assert.match(text, /A_f − Z_f ≤ max\(⌈Z_f \/ 100⌉, 64\) ∀ f/);
    assert.match(text, /Execution Completed/);
    assert.match(text, /Hypothesis Supported/);
    assert.match(text, /4 of 4 within/);
    assert.match(text, /\+0\.202s running · benchmarking/, "the event log is the run's own");
    assert.match(text, /5\.6 of 1,800 s/);
    const refused = renderedNodes(tree, (n) => n.type === "button" && renderedText(n).trim() === "Run qualification again — refused")[0];
    assert.equal(refused.props.disabled, true);
    const reason = renderedNodes(tree, (n) => n.props?.id === refused.props["aria-describedby"])[0];
    assert.match(renderedText(reason), /A second qualification read is refused by the held-out ledger/);
    const rail = renderedNodes(tree, (n) => n.type === "nav" && n.props["aria-label"] === "Hypotheses")[0];
    assert.match(textOf(rail), /H-CMP-2 Compression .* qualification · completed Supported · 0\.507/);
    assert.ok(lab.requests.every((r) => r.method === "GET"), "the workbench reads; only the designer's own presses write");
    await renderedNodes(tree, (n) => n.type === "button" && renderedText(n).trim() === "Open result in Compare →")[0].props.onClick();
    assert.equal(lab.runtime.navigation.at(-1).args[0], `/rnd/riemann?view=compare&run=${QUAL_RUN}`);
  } finally { lab.restore(); }

  const closed = await mount("view=experiments&hypothesis=H-CRYPTO-1", workbenchRoutes());
  try {
    const tree = closed.draw();
    assert.match(textOf(tree), /This question is closed/);
    assert.equal(renderedNodes(tree, (n) => n.type === "button" && /Submit|Preview|qualification again|Open result/.test(renderedText(n))).length, 0, "a closed question offers nothing to press");
  } finally { closed.restore(); }
});

test("Exports: a watched restore is never read as an export — the pack result panel shows only a pack run's record", async () => {
  const RESTORE = "0000000a-0000-4000-8000-000000000000";
  const PACK = "0000000b-0000-4000-8000-000000000000";
  const zre = { artifactId: "0000000c-0000-4000-8000-000000000000", sha256: "c".repeat(64), byteLength: "939", kind: "zre" };
  const restored = { artifactId: "0000000d-0000-4000-8000-000000000000", sha256: "4".repeat(64), byteLength: "8078", kind: "opaque-source" };
  const runFor = {
    [RESTORE]: runView(RESTORE, { operation: "restore", experimentRevisionId: null, hypothesisId: null, input: zre, output: restored, evidence: { bitExactRoundTrip: "passed" } }),
    [PACK]: runView(PACK, { operation: "pack", experimentRevisionId: null, hypothesisId: null, codec: { codecId: "zstd/v1", level: 3 }, input: { artifactId: ARTS[3], sha256: "4".repeat(64), byteLength: "8078", kind: "opaque-source" }, output: { ...zre }, evidence: { bitExactRoundTrip: "passed" }, measurements: { inputBytes: "8078", encodeNanoseconds: "750000" } }),
  };
  const afterRestore = await mount(`view=exports&run=${RESTORE}`, workbenchRoutes({ artifacts: [artifact(3)], runFor }));
  try {
    const text = textOf(afterRestore.draw());
    assert.ok(afterRestore.requests.some((r) => r.url === `/api/riemann/runs/${RESTORE}`), "the restore run is watched");
    assert.doesNotMatch(text, /Result · from this export's own record/, "a restore is not an export's record");
    assert.doesNotMatch(text, /larger/, "no size change is invented from a restore's .zre input and restored output");
  } finally { afterRestore.restore(); }
  const afterPack = await mount(`view=exports&run=${PACK}`, workbenchRoutes({ artifacts: [artifact(3)], runFor }));
  try {
    const text = textOf(afterPack.draw());
    assert.match(text, /Result · from this export's own record/, "a pack run fills the result panel");
    assert.match(text, /Download \.zre/);
  } finally { afterPack.restore(); }
});

test("Exports: an admitted profile is an explicit opt-in for an eligible source only; the frozen request names it and its admission; zstd L3 stays the default", async () => {
  const ADMISSION = "0000000e-0000-4000-8000-000000000000";
  const status = (source) => ({ items: [{ profileId: "adaptive-pcm/v1", state: "admitted", eligibility: { eligible: true, evidenceRunId: QUAL_RUN, reason: "supported" },
    admission: { decisionId: ADMISSION, operator: "owner", createdAt: "2026-12-01T18:00:00Z", scope: { maxInputBytes: "16777216" } }, source }] });
  const withProfiles = (source) => { const base = workbenchRoutes({ reportFor: { [QUAL_RUN]: hcmp2Report() }, artifacts: [artifact(3)] }); return (method, url, init) => url.startsWith("/api/riemann/profiles?") ? respond(200, status(source)) : base(method, url, init); };
  const ineligible = await mount("view=exports", withProfiles({ artifactId: ARTS[3], eligible: false, reason: "source_not_pcm_wav", detail: "Not an in-profile PCM WAV (unsupported): 8-bit samples are outside the profile." }));
  try {
    const tree = ineligible.draw();
    assert.ok(ineligible.requests.some((r) => r.url === `/api/riemann/profiles?artifactId=${ARTS[3]}`), "the server decides eligibility for this source");
    const profile = renderedNodes(tree, (n) => n.type === "button" && /adaptive\.v1\/pcm/.test(renderedText(n)))[0];
    assert.equal(profile.props.disabled, true);
    assert.match(renderedText(renderedNodes(tree, (n) => n.props?.id === profile.props["aria-describedby"])[0]), /Admitted by owner .* but this source is not eligible: Not an in-profile PCM WAV/);
  } finally { ineligible.restore(); }

  const lab = await mount("view=exports", withProfiles({ artifactId: ARTS[3], eligible: true, reason: null, detail: null }));
  try {
    let tree = lab.draw();
    const radio = () => renderedNodes(lab.draw(), (n) => n.type === "button" && /adaptive\.v1\/pcm/.test(renderedText(n)))[0];
    assert.equal(radio().props.disabled, false);
    assert.equal(radio().props["aria-checked"], false, "the default is not the profile");
    assert.match(textOf(tree), /Opt-in and not a general codec; the default stays zstd L3\./);
    // The current evidence is shown from its one constant (the fresh H-CMP-3 run), never the superseded 12x figure.
    const { ADAPTIVE_PCM_CURRENT_EVIDENCE: e } = await import("@/lib/riemann/profiles/adaptive-pcm-evidence");
    for (const value of [e.runId, `${e.sizeVsZstd3} of zstd L3`, `${e.encodeVsZstd3Native}×`, `${e.sizeVsFlac5}× FLAC level 5`]) assert.ok(textOf(tree).includes(value), value);
    assert.doesNotMatch(textOf(tree), /12× slower/);
    await radio().props.onClick();
    assert.equal(radio().props["aria-checked"], true);
    tree = lab.draw();
    await renderedNodes(tree, (n) => n.type === "button" && renderedText(n).trim() === "Preview request")[0].props.onClick();
    const text = textOf(lab.draw());
    assert.match(text, /"profile": \{\s*"profileId": "adaptive-pcm\/v1",\s*"admissionId": "0000000e-0000-4000-8000-000000000000"\s*\}/);
    assert.match(text, /"codecId": "zstd\/v1",\s*"level": 3/);
    assert.match(text, /Profile adaptive-pcm\/v1 · admission 0000000e-0000-4000-8000-000000000000 \(opt-in; restored by the profile decoder\)/);
    // Choosing a codec turns the profile off again.
    const zstd9 = renderedNodes(lab.draw(), (n) => n.type === "button" && n.props.role === "radio" && /^zstd\/v1 level 9/.test(renderedText(n).trim()))[0];
    await zstd9.props.onClick();
    assert.equal(radio().props["aria-checked"], false);
    assert.ok(lab.requests.every((r) => r.method === "GET"), "nothing is packed before Create export");
  } finally { lab.restore(); }
});

test("Exports: the measured size of these exact bytes beside each codec, none where nothing was measured, and research profiles shown but never selectable", async () => {
  const lab = await mount("view=exports", workbenchRoutes({ reportFor: { [QUAL_RUN]: hcmp2Report() }, previews: { [ARTS[3]]: wavePreview(true) }, artifacts: [artifact(3), artifact(1)] }));
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    const codecs = renderedNodes(tree, (n) => n.type === "button" && n.props.role === "radio" && /^(raw\/v1|zstd\/v1)/.test(renderedText(n).trim()));
    // Each option's exact meaning is visible text after its label and measured size (P15-T05: never a hover title only).
    assert.deepEqual(codecs.map((c) => textOf(c).trim()), ["raw/v1 · store 1,920,724 B raw/v1 — bytes framed and hashed, not compressed.", "zstd/v1 level 1",
      "zstd/v1 level 3 1,591,852 B zstd/v1 level 3 (the default).", "zstd/v1 level 9"], "a size only where the benchmark ran that arm on these bytes");
    assert.ok(codecs.every((c) => c.props.title === undefined), "no meaning rests on a hover title");
    assert.match(text, /Sizes are what run 00000001 measured for these exact bytes/);
    const profile = renderedNodes(tree, (n) => n.type === "button" && /adaptive\.v1\/pcm/.test(renderedText(n)))[0];
    assert.equal(profile.props.disabled, true);
    assert.equal(profile.props["aria-checked"], false);
    assert.match(renderedText(renderedNodes(tree, (n) => n.props?.id === profile.props["aria-describedby"])[0]), /Eligible, not admitted — an operator admits it on the serving host/);
    assert.match(text, /Original 1,920,044 bytes Delivered 1,591,852 bytes, measured · before envelope Ratio 0\.829/);
    assert.match(text, /No export has run on this installation yet/);
    assert.ok(lab.requests.every((r) => r.method === "GET"), "nothing is packed before Create export");
  } finally { lab.restore(); }

  const unmeasured = await mount("view=exports", workbenchRoutes({ resultsBody: { items: [] }, artifacts: [artifact(1)] }));
  try {
    const text = textOf(unmeasured.draw());
    assert.match(text, /No benchmark measured these exact bytes, so no size is shown before packing/);
    assert.match(text, /No measurement of these exact bytes yet/);
    const codecs = renderedNodes(unmeasured.draw(), (n) => n.type === "button" && n.props.role === "radio" && /^(raw\/v1|zstd\/v1)/.test(renderedText(n).trim()));
    assert.deepEqual(codecs.map((c) => textOf(c).trim()), ["raw/v1 · store raw/v1 — bytes framed and hashed, not compressed.", "zstd/v1 level 1", "zstd/v1 level 3 zstd/v1 level 3 (the default).", "zstd/v1 level 9"], "no size beside any codec");
  } finally { unmeasured.restore(); }
});
