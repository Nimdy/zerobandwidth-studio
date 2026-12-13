import test from "node:test";
import assert from "node:assert/strict";
import { coverageFor, instrumentStatus, provenanceGraph, receiptDifferences, displayProxy, unionLength, recordedExports } from "@/lib/forensics/investigation-map";

// Shapes follow the reference-corpus records sealed by Cockpit's worker on 2026-11-01 (video-navigation,
// video-timing and audio findings named and scoped exactly as the native analyzers record them).
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const art = (n, role = "encoded-original") => ({ id: id(900 + n), sha256: String(n % 10).repeat(64), byteLength: 1000 + n, role, storage: role === "encoded-original" ? "originals" : "derived", objectKey: String(n % 10).repeat(64) });
function caseWith(evidence, runs, extra = {}) {
  const experiments = [], receipts = [], attempts = [];
  runs.forEach((r, i) => {
    const spec = { id: id(100 + i), caseId: id(1), inputs: [{ evidenceId: r.evidence, artifact: art(1), role: "source", ordinal: 0 }], analyzer: { id: r.analyzer, version: "1" }, parameters: r.parameters ?? {} };
    experiments.push(spec);
    attempts.push({ id: id(300 + i), experimentId: spec.id, status: r.attempt ?? (r.receipt === false ? "queued" : "succeeded") });
    if (r.receipt !== false) receipts.push({ id: id(300 + i), caseId: id(1), experimentId: spec.id, attemptId: id(300 + i), analyzer: { id: r.analyzer, version: "1" }, completion: r.completion ?? "complete",
      findings: r.findings ?? [], outputs: r.outputs ?? [], sealedAt: `2026-11-01T00:00:${String(i).padStart(2, "0")}Z`, receiptSha256: String(i % 10).repeat(64),
      execution: { service: { error: r.code ? { code: r.code, message: "recorded" } : null } } });
  });
  return { case: { id: id(1), title: "t" }, evidence, experiments, attempts, receipts, derivations: [], audit: extra.audit ?? [] };
}
const video = { id: id(11), caseId: id(1), originalFilename: "sintel_trailer.mp4", declaredMime: "video/mp4", original: art(1) };
const audio = { id: id(12), caseId: id(1), originalFilename: "segment.wav", declaredMime: "audio/wav", original: art(2) };
const image = { id: id(13), caseId: id(1), originalFilename: "frame.png", declaredMime: "image/png", original: art(3) };
const f = (name, value, scope = {}) => ({ id: name, name, kind: "measurement", value, unit: null, scope });

test("video coverage: the index spans the stream, measured windows use each receipt's own count, and failures and bare jobs place nothing", () => {
  const d = caseWith([video], [
    { evidence: video.id, analyzer: "video-navigation", findings: [f("navigation-source-index-frame-count", 1253)] },
    { evidence: video.id, analyzer: "video-timing", findings: [f("timing-selected-frame-count", 16, { startOrdinal: 0, frameCount: 16 })] },
    // Requested 32 frames from 224 but the receipt measured 10: coverage follows the measurement, not the request.
    { evidence: video.id, analyzer: "video-timing", findings: [f("timing-selected-frame-count", 10, { startOrdinal: 224, frameCount: 32 })] },
    { evidence: video.id, analyzer: "video-inspection", completion: "failed", code: "decode-error", findings: [] },
    { evidence: video.id, analyzer: "video-inspection", receipt: false, attempt: "succeeded" },
    { evidence: video.id, analyzer: "visual-continuity", findings: [f("continuity-summary", 1)] },
  ]);
  const c = coverageFor(d, video.id);
  assert.deepEqual(c.extent, { value: 1253, receiptId: id(300), findingName: "navigation-source-index-frame-count", streamIndex: null });
  assert.deepEqual(c.tracks.find(t => t.id === "indexed").intervals.map(i => [i.start, i.end]), [[0, 1252]]);
  assert.deepEqual(c.tracks.find(t => t.id === "measured").intervals.map(i => [i.start, i.end, i.receiptId]), [[0, 15, id(301)], [224, 233, id(302)]]);
  assert.deepEqual(c.unplaced.map(u => u.analyzerId), ["visual-continuity"]);
  assert.equal(unionLength(c.tracks.find(t => t.id === "measured").intervals), 26);
});

test("without a navigation receipt the extent is unknown rather than inferred from measured windows", () => {
  const d = caseWith([video], [{ evidence: video.id, analyzer: "video-timing", findings: [f("timing-selected-frame-count", 16, { startOrdinal: 0, frameCount: 16 })] }]);
  assert.equal(coverageFor(d, video.id).extent, null);
});

test("audio coverage separates the navigation decode, the retained listening window and measured inspection windows", () => {
  const d = caseWith([audio], [
    { evidence: audio.id, analyzer: "audio-navigation", findings: [f("audio-navigation-decoded-sample-frames", 1323000), f("audio-navigation-selected-sample-frames", 64000, { startSample: 0, sampleCount: 64000 })] },
    { evidence: audio.id, analyzer: "audio-inspection", findings: [f("audio-selected-sample-frames", 262144, { startSample: 0, sampleCount: 262144 })] },
  ]);
  const c = coverageFor(d, audio.id);
  assert.equal(c.extent.value, 1323000);
  assert.deepEqual(c.tracks.map(t => [t.id, t.intervals.map(i => [i.start, i.end])]), [["indexed", [[0, 1322999]]], ["selected", [[0, 63999]]], ["measured", [[0, 262143]]]]);
});

test("images draw no regions; instrument rows distinguish completed, unsupported, failed, running and not run", () => {
  const d = caseWith([image], [
    { evidence: image.id, analyzer: "c2pa", findings: [f("c2pa-offline-report", {})] },
    { evidence: image.id, analyzer: "pixel-domain", completion: "failed", code: "unsupported-native-format" },
    { evidence: image.id, analyzer: "jpeg-structure", completion: "failed", code: "parser-failed" },
    { evidence: image.id, analyzer: "metadata", receipt: false, attempt: "running" },
  ]);
  assert.deepEqual(coverageFor(d, image.id).tracks, []);
  assert.deepEqual(Object.fromEntries(instrumentStatus(d, image.id).map(r => [r.analyzerId, r.state])),
    { metadata: "running", container: "not-run", c2pa: "completed", "jpeg-structure": "failed", "pixel-domain": "unsupported" });
});

test("provenance edges come only from records: inputs are observed, declarations are declared, citations and corrections are authored", () => {
  const derived = { ...image, id: id(14), originalFilename: "frame-half.png", original: art(4) };
  const d = caseWith([image, derived], [{ evidence: image.id, analyzer: "c2pa", findings: [f("c2pa-offline-report", {})] }],
    { audit: [{ kind: "export-created", subjectId: id(700), details: { schema: "forensic-case-export/v2", sha256: "e".repeat(64), receiptId: id(300) } }, { kind: "evidence-acquired", subjectId: id(13), details: {} }] });
  const lineage = { event: { id: id(500) }, status: "CURRENT", declaration: { source: { evidenceId: image.id }, target: { evidenceId: derived.id }, operation: { name: "ffmpeg: Lossless resize" }, support: "DOCUMENTED_DECLARATION" } };
  const finding = (n, superseded = []) => ({ event: { id: id(600 + n) }, status: superseded.length ? "SUPERSEDED" : "CURRENT", supersededBy: superseded,
    record: { kind: "finding", source: { evidenceId: image.id }, observation: "Binding invalid", review: { status: "draft" }, citations: [{ receiptId: id(300), relation: "supports" }] } });
  const reports = recordedExports(d).map(e => ({ exportId: e.exportId, kind: "case-report", sha256: e.sha256, receiptIds: [id(300)], findingEventIds: [id(602)], declarationEventIds: [id(500)] }));
  const g = provenanceGraph(d, [finding(1, [id(602)]), finding(2)], [lineage], reports);
  const rel = (from, to) => g.edges.filter(e => e.from === from && e.to === to).map(e => `${e.relation}/${e.basis}`);
  assert.deepEqual(rel(`evidence:${image.id}`, `receipt:${id(300)}`), ["analyzed/observed"]);
  assert.deepEqual(rel(`evidence:${image.id}`, `declaration:${id(500)}`), ["declared source/declared"]);
  assert.deepEqual(rel(`receipt:${id(300)}`, `finding:${id(601)}`), ["cited · supports/authored"]);
  assert.deepEqual(rel(`finding:${id(601)}`, `finding:${id(602)}`), ["superseded by/authored"]);
  assert.deepEqual(rel(`report:${id(700)}`, `archive:${id(700)}`), ["packaged as/observed"]);
  assert.match(g.nodes.find(n => n.id === `declaration:${id(500)}`).detail, /UNKNOWN/);
  assert.doesNotMatch(JSON.stringify(g.nodes), /verified|authentic(?! *ity UNKNOWN)/i, "an archive hash is recorded, not a verdict");
  assert.equal(g.edges.filter(e => e.from === `evidence:${derived.id}`).length, 0, "no edge without a record behind it");
});

test("receipt differences are recorded-value equality, path by path", () => {
  const a = { findings: [f("embedded-metadata", { EXIF: { DateTimeOriginal: "2003:12:04 06:46:52", Make: "Canon" } }), f("packet-count", 256)] };
  const b = { findings: [f("embedded-metadata", { EXIF: { DateTimeOriginal: "2003:12:05 06:46:52", Make: "Canon" } }), f("packet-count", 256)] };
  assert.deepEqual(receiptDifferences(a, b), { differences: [{ name: "embedded-metadata", path: "EXIF.DateTimeOriginal", a: "2003:12:04 06:46:52", b: "2003:12:05 06:46:52" }], identical: 1, bounded: false });
});

test("side-by-side pixels use only a completed decode's retained display proxy", () => {
  const d = caseWith([image], [
    { evidence: image.id, analyzer: "native-frames", completion: "failed", outputs: [art(7, "display-proxy")] },
    { evidence: image.id, analyzer: "pixel-domain", outputs: [art(8, "analysis-report")] },
  ]);
  assert.equal(displayProxy(d, image.id), null);
  d.receipts[0].completion = "complete";
  assert.equal(displayProxy(d, image.id).artifact.id, id(907));
});
