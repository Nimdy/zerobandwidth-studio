import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { ForensicError } from "@/lib/forensics/contracts";
import { forensicError } from "@/lib/forensics/http";
import { validateJpegOutputs } from "@/lib/forensics/jpeg-read-server";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { jpegReport } from "./fixtures/jpeg-structure-contract.mjs";

/**
 * A FORENSIC INTEGRITY REFUSAL STATES THE RECORD PARSER'S WORDS, NEVER A DECODER'S OR THE FILE SYSTEM'S (P0 #18).
 *
 * The read servers refused a retained record with `ForensicError(error.message, 409, "…-integrity")` of whatever
 * failed, so a JSON decoder's quote of the record, a UTF-8 or zlib failure, or a file system error naming a host path
 * became the refusal an analyst's browser read. The refusal itself is unchanged: the same 409, the same code, nothing
 * sealed. What it states is now the record parser's own words (`ForensicRecordError`) or a fixed sentence, with the
 * failure itself in the server log. Driven through the real post-adoption JPEG guard on an adopted report.
 */
const context = { buildSha: forensicHash({ fixture: "JPEG refusal text" }), buildIdentity: { fixture: "JPEG refusal text" }, hostQualification: { fixture: true } };
const revision = { id: "jpeg-structure", version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) };

/** One adopted JPEG report whose retained bytes are `bytes(report)`. */
async function adopted(bytes) {
  const c = store.createForensicCase({ title: "JPEG refusal text" });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "synthetic-contract.bin", declaredMime: null, sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(1000, 42); })());
  const now = new Date().toISOString(), material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters: { version: "jpeg-structure/v1" }, parametersSha256: forensicHash({ version: "jpeg-structure/v1" }), resources: forensicAnalyzerResources("jpeg-structure"), createdAt: now };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: spec.id, caseId: c.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, "queued", "running");
  const report = jpegReport(); report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength };
  const scratch = await createAttemptScratch(attempt.id), data = Buffer.from(bytes(report)); await writeFile(path.join(scratch.outputs, "report.json"), data);
  const artifact = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer: revision, parametersSha256: spec.parametersSha256, parents: [evidence.original], role: "analysis-report", expected: { sha256: createHash("sha256").update(data).digest("hex"), byteLength: data.length } }, "report.json");
  return { spec, attempt, artifact };
}

async function refusal(f) {
  try { await validateJpegOutputs(f.spec, f.attempt.id, [f.artifact]); } catch (error) { return error; }
  assert.fail("the guard accepted a broken report");
}

test("a report the decoder cannot read is refused with a fixed sentence; the decoder's quote goes to the log", async (t) => {
  const logged = t.mock.method(console, "error", () => undefined);
  const leak = "/home/private-user/.zb-secret";
  const error = await refusal(await adopted(() => `{"segments": ${leak}`));
  assert.ok(error instanceof ForensicError);
  assert.equal(error.status, 409, "the refusal itself is unchanged");
  assert.equal(error.code, "jpeg-report-integrity");
  assert.equal(error.message, "Recorded JPEG report is invalid.");
  const answered = await forensicError(error).json();
  assert.deepEqual(answered, { error: "Recorded JPEG report is invalid." }, "the route states the fixed sentence");
  assert.ok(logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof SyntaxError)),
    "the decoder's own failure, quote and all, goes to the server log");
});

test("a report its parser refuses is refused in the parser's own words", async () => {
  const error = await refusal(await adopted((report) => JSON.stringify({ ...report, segments: "not a list" })));
  assert.ok(error instanceof ForensicError);
  assert.equal(error.status, 409);
  assert.equal(error.code, "jpeg-report-integrity");
  assert.match(error.message, /^Recorded JPEG report: /, "the record parser's own refusal keeps its words");
});
