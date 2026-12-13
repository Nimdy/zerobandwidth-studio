/** Synthetic closed-parent and command contract fixture. The actual production
 * native/browser gates remain separate; no physical-capture claim is made. */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { resolveCaptureResidualInputs } from "@/lib/forensics/capture-residual-inputs";
import { captureResidualCommandArguments, captureResidualDisplayArguments, validateCaptureResidualOutputs } from "@/lib/forensics/capture-residual-read-server";
import { adoptedCaptureParents, captureCpu, captureReportFromResolved } from "./capture-residual-adopted.mjs";
import { pixelRaw } from "./pixel-domain-contract.mjs";

function crc(bytes) { let c = 0xffffffff; for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ 0xffffffff) >>> 0; }
function chunk(type, bytes) { const data = Buffer.concat([Buffer.from(type), bytes]), out = Buffer.alloc(bytes.length + 12); out.writeUInt32BE(bytes.length, 0); data.copy(out, 4); out.writeUInt32BE(crc(data), out.length - 4); return out; }
function checkerPng() {
  const raw = pixelRaw(), rows = [];
  for (let y = 0; y < 16; y++) { const row = Buffer.alloc(1 + 16 * 3); for (let x = 0; x < 16; x++) row.fill(raw[y * 16 + x], 1 + x * 3, 1 + (x + 1) * 3); rows.push(row); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
export async function sealedCaptureResidual({ parent: supplied, completion = "complete", validate = true, seal = true, reportChange, executionChange, configChange, stdoutChange, previewChange } = {}) {
  const parent = supplied ?? await adoptedCaptureParents(), resolved = await resolveCaptureResidualInputs(parent.caseRecord.id, parent.receiptIds, parent.policy);
  const createdAt = new Date().toISOString(), revision = { id: "capture-residual", version: "1", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: parent.caseRecord.id, inputs: resolved.inputs, analyzer: revision, parameters: resolved.parameters, parametersSha256: forensicHash(resolved.parameters), resources: { ...captureCpu }, createdAt };
  const specification = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const admitted = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: specification.caseId, experimentId: specification.id, jobId: randomUUID(), status: "queued", createdAt, updatedAt: createdAt, details: {} }); store.transitionAttempt(admitted.id, "queued", "running");
  const report = captureReportFromResolved(parent, resolved);
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: null, resources: { ...captureCpu }, commands: [
    { tool: "capture_residual", returnCode: 0, scriptSha256: report.methodSourceSha256, executableSha256: "7".repeat(64), versionOutput: "capture-residual-repeatability/v1; owned stdlib-only fixed residual arithmetic", stdout: "command-01.stdout", stderr: "command-01.stderr", arguments: captureResidualCommandArguments(resolved.parameters) },
    ...parent.groups.map((s, i) => ({ tool: "ffmpeg", returnCode: 0, executableSha256: s.pixel.report.nativeFrame.decoderBuild, stdout: `command-0${i + 2}.stdout`, stderr: `command-0${i + 2}.stderr`, arguments: captureResidualDisplayArguments(s.pixel.report.nativeFrame, i) })),
  ] };
  reportChange?.(report); executionChange?.(execution);
  const config = { schema: "forensic-capture-residual-input/v1", parameters: structuredClone(specification.parameters) }; configChange?.(config);
  const stdout = structuredClone(report); stdoutChange?.(stdout);
  const scratch = await createAttemptScratch(admitted.id), outputs = [], outputByName = {};
  async function adopt(name, bytes, role = "analysis-report", sourceIndex) {
    await writeFile(path.join(scratch.outputs, name), bytes);
    const p = resolved.parameters.sources[sourceIndex ?? 0];
    const artifact = await store.adoptDerivedArtifact({ caseId: specification.caseId, evidenceId: p.evidenceId, experimentId: specification.id, attemptId: admitted.id, analyzer: revision, parametersSha256: specification.parametersSha256, parents: sourceIndex === undefined ? specification.inputs.map(i => i.artifact) : [p.nativeArtifact], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact); outputByName[name] = artifact; return artifact;
  }
  await adopt("capture-residual-input.json", Buffer.from(JSON.stringify(config)));
  await adopt("command-01.stdout", Buffer.from(JSON.stringify(stdout))); await adopt("command-01.stderr", Buffer.alloc(0));
  for (let i = 0; i < 2; i++) { await adopt(`command-0${i + 2}.stdout`, Buffer.alloc(0)); await adopt(`command-0${i + 2}.stderr`, Buffer.alloc(0)); const png = checkerPng(); previewChange?.(png, i); await adopt(`preview-${String(i).padStart(3, "0")}.png`, png, "display-proxy", i); }
  const reportArtifact = await adopt("report.json", Buffer.from(JSON.stringify(report)));
  if (validate) await validateCaptureResidualOutputs(specification, admitted.id, outputs, execution);
  const receipt = seal ? await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: admitted.id, caseId: specification.caseId, experimentId: specification.id, attemptId: admitted.id, specSha256: specification.specSha256, inputs: specification.inputs.map(i => i.artifact), analyzer: revision, environmentSha256: revision.environmentSha256, execution: { service: execution }, outputs, findings: [], limitations: report.limitations, completion, sealedAt: createdAt }, undefined, { status: completion === "failed" ? "failed" : "succeeded", details: { fixture: "synthetic F8.1 contract" } }) : null;
  return { parent, caseRecord: parent.caseRecord, groups: parent.groups, evidence: parent.groups.map(s => s.pixel.evidence), resolved, specification, spec: specification, attempt: store.getAttempt(admitted.id), report, execution, config, stdout, outputs, outputByName, reportArtifact, receipt };
}
