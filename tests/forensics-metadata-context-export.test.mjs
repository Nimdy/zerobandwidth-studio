import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { canonicalForensicJson, forensicByteHash } from "@/lib/forensics/canonical";
import { getForensicReceipt } from "@/lib/forensics/store";
import { forensicRoots, readArtifactBytes } from "@/lib/forensics/storage";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { createCaseReportExport, readCaseReportExport } from "@/lib/forensics/case-report-export";
import { validateMetadataContextReceipt, validateMetadataContextOutputs } from "@/lib/forensics/metadata-context-read-server";
import { adoptedMetadataContext } from "./fixtures/metadata-context-adopted.mjs";

const fileFor = record => path.join(forensicRoots().exports, `${record.id}.tar`);
const verify = record => { const result = spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", fileFor(record), "--expected-sha256", record.sha256], { encoding: "utf8", timeout: 30000 }); assert.equal(result.status, 0, result.stderr || result.stdout); return JSON.parse(result.stdout); };
const refused = error => error?.code === "metadata-context-integrity";

test("actual v2 store/output/export closure verifies both original modes without changing raw declarations or receipt seals", async () => {
  for (const analyzerId of ["metadata", "container"]) {
    const f = await adoptedMetadataContext({ analyzerId }), before = canonicalForensicJson(f.receipt);
    await validateMetadataContextOutputs(f.spec, f.attempt.id, f.outputs, f.execution, f.findings, f.limitations); await validateMetadataContextReceipt(f.receipt, f.spec);
    for (const includeOriginals of [true, false]) { const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals }), result = verify(exported); assert.equal(result.status, "verified"); assert.equal(result.receiptSha256, f.receipt.receiptSha256); assert.deepEqual(result.originalsOmitted, includeOriginals ? [] : [f.evidence.original.id]); }
    assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before);
    for (const [name, bytes] of Object.entries(f.blobs)) assert.deepEqual(await readArtifactBytes(f.byName[name]), bytes);
    if (analyzerId === "metadata") { assert.equal(f.report.normalized[0]["IFD0:Orientation"], 6); assert.equal(f.report.normalized[0]["System:FileModifyDate"], undefined); assert.equal(f.report.parserProperties[0]["File:FileType"], "JPEG"); }
    else { assert.equal(f.report.container.format.filename, undefined); assert.equal(f.report.container.format.tags.comment, "/embedded/private/author/path"); }
  }
});

test("export refuses coherently rehashed host context, public findings and invocation substitutions before publishing a package", async () => {
  const controls = [
    { mutate: ({ report }) => { report.normalized[0]["System:FileModifyDate"] = "injected host time"; } },
    { mutate: ({ findings }) => { findings[0].value = [{ ...findings[0].value[0], "System:FileAccessDate": "injected host time" }]; } },
    { mutate: ({ raw, report }) => { raw[0].SourceFile = "/private/host/source"; report.raw[0].SourceFile = "/private/host/source"; } },
    { mutate: ({ execution }) => { execution.commands[0].sourceInvocation.workingDirectory = "/private/host"; } },
    { analyzerId: "container", mutate: ({ raw, report }) => { raw.format.filename = "/private/host/source"; report.container.format.filename = "/private/host/source"; } },
  ];
  for (const control of controls) { const f = await adoptedMetadataContext(control), before = canonicalForensicJson(f.receipt); await assert.rejects(exportForensicReceipt(f.receipt.id, { includeOriginals: true }), refused); assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before); }
});

test("historical v1 raw reports, sealed HTML and exported bytes remain identical after a v2 receipt is added", async () => {
  const old = await adoptedMetadataContext({ version: "1" }), before = canonicalForensicJson(old.receipt), raw = Buffer.from(old.blobs["report.json"]);
  const selected = { schema: "forensic-case-report-selection/v1", caseId: old.c.id, title: "Historical manual metadata receipt; not native execution", receipts: [{ receiptId: old.receipt.id, receiptSha256: old.receipt.receiptSha256, findingIds: ["embedded-metadata"] }], notes: [], knownTransformations: [], includeOriginals: false };
  const archived = await createCaseReportExport(old.c.id, selected), html = archived.html, originalArchive = await readFile(fileFor(archived.record)); verify(archived.record);
  assert.match(raw.toString(), /System:FileModifyDate/); assert.match(raw.toString(), /historical\/private\/originals/);
  await adoptedMetadataContext({ caseRecord: old.c, evidence: old.evidence });
  const reopened = await readCaseReportExport(archived.record.id, old.c.id); assert.equal(reopened.html, html); assert.equal(reopened.reportSha256, archived.reportSha256); assert.equal(forensicByteHash(await readFile(fileFor(archived.record))), forensicByteHash(originalArchive));
  assert.deepEqual(await readArtifactBytes(old.byName["report.json"]), raw); assert.equal(canonicalForensicJson(getForensicReceipt(old.receipt.id)), before); assert.equal(verify(archived.record).status, "verified");
});

test("failed and partial v2 preserve their retained report artifacts without publishing successful findings", async () => {
  const empty = await adoptedMetadataContext({ emptyFailure: true }); assert.equal(verify(await exportForensicReceipt(empty.receipt.id, { includeOriginals: true })).status, "verified");
  for (const completion of ["failed", "partial"]) {
    const f = await adoptedMetadataContext({ completion, mutate: ({ findings, execution }) => { findings.splice(0); execution.error = { code: "manual-after-report", message: "Constructed late failure after report creation; no parser was executed" }; } }), before = canonicalForensicJson(f.receipt);
    assert.ok(f.outputs.some(a => a.id === f.byName["report.json"].id)); await validateMetadataContextReceipt(f.receipt, f.spec); assert.equal(verify(await exportForensicReceipt(f.receipt.id, { includeOriginals: false })).status, "verified"); assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before);
    const fabricated = await adoptedMetadataContext({ completion }); await assert.rejects(exportForensicReceipt(fabricated.receipt.id, { includeOriginals: false }), refused);
  }
});
