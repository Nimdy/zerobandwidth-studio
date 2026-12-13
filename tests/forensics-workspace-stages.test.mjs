import test from "node:test";
import assert from "node:assert/strict";
import { WORKSPACE_STAGES, WORKSPACE_VIEWS, stageOf, caseProgress, recentActivity, recordedPixels, STATE_ORDER } from "@/lib/forensics/workspace-stages";

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const source = (n, filename, mime) => ({ id: id(n), caseId: id(1), originalFilename: filename, declaredMime: mime, receivedAt: "2026-11-01T00:00:00.000Z", original: { id: id(n + 500), sha256: String(n % 10).repeat(64), byteLength: 1000 + n } });
const spec = (n, analyzer, evidenceId) => ({ id: id(n), caseId: id(1), analyzer: { id: analyzer, version: "1" }, inputs: [{ evidenceId }], parameters: {} });
const receipt = (n, analyzer, experimentId, original, completion = "complete", at = "2026-11-01T01:00:00.000Z") => ({ id: id(n), caseId: id(1), experimentId, attemptId: id(n + 50), analyzer: { id: analyzer, version: "1" }, inputs: [original], outputs: [], findings: [], limitations: [], completion, sealedAt: at, receiptSha256: "a".repeat(64), execution: null });

test("the four stages group every workspace view exactly once, Explore → Examine → Interpret → Report", () => {
  assert.deepEqual(WORKSPACE_STAGES.map(s => s.label), ["Explore", "Examine", "Interpret", "Report"]);
  assert.deepEqual(WORKSPACE_VIEWS.map(([v]) => v), ["overview", "evidence", "analyze", "coverage", "compare", "findings", "lineage", "reports", "history"]);
  assert.equal(new Set(WORKSPACE_VIEWS.map(([v]) => v)).size, WORKSPACE_VIEWS.length, "no view is reachable twice");
  assert.equal(stageOf("analyze").id, "examine"); assert.equal(stageOf("lineage").id, "interpret"); assert.equal(stageOf("history").id, "report");
});

test("case progress counts recorded instrument states per source, and not-run is never a recorded result", () => {
  const image = source(10, "photo.jpg", "image/jpeg"), audio = source(20, "take.wav", "audio/wav");
  const s1 = spec(100, "metadata", image.id), s2 = spec(101, "container", image.id), s3 = spec(102, "audio-navigation", audio.id);
  const detail = { case: { id: id(1) }, evidence: [image, audio], experiments: [s1, s2, s3], attempts: [],
    receipts: [receipt(200, "metadata", s1.id, image.original), receipt(201, "container", s2.id, image.original, "failed"), receipt(202, "audio-navigation", s3.id, audio.original)], audit: [], acquisitions: [] };
  const p = caseProgress(detail);
  const img = p.sources.find(x => x.evidenceId === image.id), aud = p.sources.find(x => x.evidenceId === audio.id);
  assert.equal(img.counts.completed, 1); assert.equal(img.counts.failed, 1); assert.equal(img.counts["not-run"], img.total - 2);
  assert.equal(aud.counts.completed, 1);
  assert.equal(p.total, STATE_ORDER.reduce((n, s) => n + p.counts[s], 0));
  assert.equal(p.counts.completed, 2, "only sealed complete receipts count as completed");
  assert.equal(p.counts.failed, 1);
});

test("recent activity names each export by its recorded schema and never invents a receipt link", () => {
  const image = source(10, "photo.jpg", "image/jpeg"), s1 = spec(100, "metadata", image.id), r1 = receipt(200, "metadata", s1.id, image.original);
  const audit = [
    { id: id(300), caseId: id(1), kind: "export-created", actor: "analyst", at: "2026-11-01T03:00:00.000Z", subjectId: id(400), details: { schema: "forensic-case-export/v2", sha256: "b".repeat(64), receiptId: r1.id } },
    { id: id(301), caseId: id(1), kind: "export-created", actor: "analyst", at: "2026-11-01T04:00:00.000Z", subjectId: id(401), details: { schema: "forensic-investigator-export/v1", sha256: "c".repeat(64) } },
    { id: id(302), caseId: id(1), kind: "export-created", actor: "analyst", at: "2026-11-01T05:00:00.000Z", subjectId: id(402), details: { sha256: "d".repeat(64), receiptId: id(999) } },
  ];
  const rows = recentActivity({ case: { id: id(1) }, evidence: [image], experiments: [s1], attempts: [{ id: id(500), experimentId: s1.id, status: "running", updatedAt: "2026-11-01T06:00:00.000Z" }], receipts: [r1], audit, acquisitions: [] }, 10);
  assert.deepEqual(rows.map(r => r.label), ["metadata running", "Receipt bundle exported", "Investigator report sealed", "Case report sealed", "metadata receipt sealed"], "newest first");
  assert.equal(rows.find(r => r.label === "Case report sealed").receiptId, r1.id);
  assert.equal(rows.find(r => r.label === "Receipt bundle exported").receiptId, undefined, "an export naming a receipt absent from this case opens nothing");
  assert.match(rows.find(r => r.label === "Receipt bundle exported").detail, /^archive · SHA-256 dddddddddd…$/);
  assert.equal(rows[0].tone, "unknown", "an unsettled attempt is neither success nor failure");
});

test("recorded pixel dimensions come only from integer recorded facts", () => {
  assert.deepEqual(recordedPixels([{ label: "Parser image width", value: "4000", receiptId: id(1) }, { label: "Parser image height", value: "3000", receiptId: id(1) }]), { width: 4000, height: 3000, receiptIds: [id(1)] });
  assert.equal(recordedPixels([{ label: "Parser image width", value: "4000", receiptId: id(1) }]), null, "a missing height states nothing");
  assert.equal(recordedPixels([{ label: "Parser image width", value: "4000.5", receiptId: id(1) }, { label: "Parser image height", value: "3000", receiptId: id(1) }]), null);
  assert.equal(recordedPixels([]), null);
});
