import test from "node:test";
import assert from "node:assert/strict";
import { glassBox, checkCitations, connectedChain, receiptSources } from "@/lib/forensics/glassbox";

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const source = (n, filename, mime) => ({ id: id(n), caseId: id(1), originalFilename: filename, declaredMime: mime, receivedAt: "2026-11-01T00:00:00.000Z", original: { id: id(n + 500), sha256: String(n % 10).repeat(64), byteLength: 1000 + n } });
const observation = (name, kind = "measurement") => ({ id: name, kind, name, value: 1, unit: null, method: "recorded", scope: {}, supportingEvidence: [], contradictingEvidence: [], limitations: [] });
function fixture() {
  const video = source(10, "events.mkv", "video/x-matroska"), photo = source(20, "chart.jpg", "image/jpeg");
  const specs = [{ id: id(100), caseId: id(1), analyzer: { id: "video-inspection" }, inputs: [{ evidenceId: video.id }], parameters: {} },
    { id: id(101), caseId: id(1), analyzer: { id: "metadata" }, inputs: [{ evidenceId: photo.id }], parameters: {} },
    { id: id(102), caseId: id(1), analyzer: { id: "video-window-inspection" }, inputs: [{ evidenceId: video.id }], parameters: {} }];
  const receipts = [
    { id: id(200), caseId: id(1), experimentId: id(100), analyzer: { id: "video-inspection", version: "1" }, inputs: [video.original], outputs: [], completion: "complete", sealedAt: "2026-11-01T01:00:00.000Z", receiptSha256: "a".repeat(64), findings: [observation("frame-count"), observation("deleted-frames", "unknown"), observation("pts")], limitations: [], execution: null },
    { id: id(201), caseId: id(1), experimentId: id(101), analyzer: { id: "metadata", version: "2" }, inputs: [photo.original], outputs: [], completion: "complete", sealedAt: "2026-11-01T01:00:00.000Z", receiptSha256: "b".repeat(64), findings: [observation("exif")], limitations: [], execution: null },
    { id: id(202), caseId: id(1), experimentId: id(102), analyzer: { id: "video-window-inspection", version: "1" }, inputs: [video.original], outputs: [], completion: "failed", sealedAt: "2026-11-01T01:00:00.000Z", receiptSha256: "c".repeat(64), findings: [], limitations: [], execution: { service: { error: { code: "decode-failed" } } } },
  ];
  const detail = { case: { id: id(1) }, evidence: [video, photo], experiments: specs, attempts: [], receipts, audit: [], acquisitions: [] };
  const finding = (n, citations, status = "CURRENT") => ({ event: { id: id(n), caseId: id(1) }, eventSha256: "e".repeat(64), status, supersededBy: [], payload: {},
    record: { kind: "finding", entityId: id(n + 1), source: { evidenceId: video.id, artifact: video.original }, question: { eventId: id(9) }, anchor: null, observation: "Adjacent frames differ", interpretation: null, hypothesis: null, limitations: [], review: { status: "reviewed", note: "" }, citations } });
  const cited = finding(300, [{ receiptId: id(200), receiptSha256: "a".repeat(64), findingIds: ["frame-count"], relation: "supports", coverage: { kind: "recorded-scope" } }]);
  const scoped = finding(310, [{ receiptId: id(202), receiptSha256: "c".repeat(64), findingIds: [], relation: "context", coverage: { kind: "recorded-scope" } }]);
  const reports = [{ exportId: id(400), kind: "investigator-report", sha256: "f".repeat(64), receiptIds: [], findingEventIds: [id(300)], declarationEventIds: [] },
    { exportId: id(401), kind: "receipt-export", sha256: "9".repeat(64), receiptIds: [id(201)], findingEventIds: [], declarationEventIds: [] }];
  return { detail, video, photo, cited, scoped, reports };
}
const edge = (box, from, to) => box.edges.find(e => e.from === from && e.to === to);

test("GlassBox links only what the records state: frozen inputs, sealed observations, the analyst's own citations and report selections", () => {
  const f = fixture(), box = glassBox(f.detail, [f.cited, f.scoped], f.reports, { focusEvidenceId: f.video.id });
  assert.ok(edge(box, `src:${f.video.id}`, `rc:${id(200)}`)?.basis === "input");
  assert.equal(box.nodes.some(n => n.id === `rc:${id(201)}`), false, "another source's analysis is outside the focused chain");
  assert.ok(edge(box, `rc:${id(200)}`, `ob:${id(200)}:frame-count`), "a cited observation is shown under its own sealed receipt");
  assert.ok(edge(box, `ob:${id(200)}:frame-count`, `fd:${id(300)}`)?.basis === "cited", "the citation names that observation");
  assert.equal(box.nodes.some(n => n.id === `ob:${id(200)}:pts`), false, "uncited observations are summarised, not drawn as if cited");
  const summary = box.nodes.find(n => n.id === `obs:${id(200)}`);
  assert.equal(summary.count, 2); assert.match(summary.detail, /1 UNKNOWN/);
  assert.ok(edge(box, `rc:${id(202)}`, `fd:${id(310)}`), "a recorded-scope citation links the receipt, not invented observations");
  assert.equal(box.nodes.find(n => n.id === `rc:${id(202)}`).cls, "failed", "a failed analysis stays failed");
  assert.ok(edge(box, `fd:${id(300)}`, `rp:${id(400)}`)?.basis === "included");
  assert.equal(box.nodes.some(n => n.id === `rp:${id(401)}`), false, "a package of another source's receipt is not pulled into this chain");
  assert.equal(box.observationTotal, 3); assert.equal(box.unknownTotal, 1);
  const expanded = glassBox(f.detail, [f.cited], f.reports, { focusEvidenceId: f.video.id, expandReceiptId: id(200) });
  assert.ok(expanded.nodes.some(n => n.id === `ob:${id(200)}:pts`), "expanding a receipt shows its recorded observations");
  assert.equal(expanded.nodes.some(n => n.id === `obs:${id(200)}`), false);
});

test("selecting a finding lights the chain that supports it and nothing it does not cite", () => {
  const f = fixture(), box = glassBox(f.detail, [f.cited, f.scoped], f.reports, { focusEvidenceId: f.video.id });
  const chain = connectedChain(box, `fd:${id(300)}`);
  for (const n of [`fd:${id(300)}`, `ob:${id(200)}:frame-count`, `rc:${id(200)}`, `src:${f.video.id}`, `rp:${id(400)}`]) assert.ok(chain.has(n), n);
  assert.equal(chain.has(`rc:${id(202)}`), false, "the failed window cited only by another finding is not part of this chain");
  assert.equal(chain.has(`fd:${id(310)}`), false, "another finding about the same source is not pulled in through the source");
});

test("a citation resolves only to a sealed receipt of this case with the cited hash and recorded observations", () => {
  const f = fixture();
  assert.deepEqual(checkCitations(f.detail, [f.cited, f.scoped]), { total: 2, resolved: 2, unresolved: [] });
  const wrongHash = { ...f.cited, record: { ...f.cited.record, citations: [{ ...f.cited.record.citations[0], receiptSha256: "0".repeat(64) }] } };
  const missingObservation = { ...f.cited, event: { id: id(320) }, record: { ...f.cited.record, citations: [{ ...f.cited.record.citations[0], findingIds: ["not-recorded"] }] } };
  const foreign = { ...f.cited, event: { id: id(330) }, record: { ...f.cited.record, citations: [{ ...f.cited.record.citations[0], receiptId: id(999) }] } };
  const check = checkCitations(f.detail, [wrongHash, missingObservation, foreign]);
  assert.equal(check.resolved, 0);
  assert.deepEqual(check.unresolved.map(u => u.reason), ["receipt hash differs from the cited hash", "observation not-recorded not recorded in that receipt", "receipt not in this case"]);
  assert.equal(checkCitations(f.detail, [{ ...wrongHash, status: "SUPERSEDED" }]).total, 0, "superseded revisions are not counted as current citations");
});

test("a derived analysis is attributed to the sources its frozen specification names", () => {
  const f = fixture();
  assert.deepEqual(receiptSources(f.detail, f.detail.receipts[0]), [f.video.id]);
});
