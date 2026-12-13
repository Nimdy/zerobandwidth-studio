/** Isolated application-store fixture. The artifacts and receipts are actually
 * adopted/sealed through their existing owners; decoder observations and command
 * records are declared synthetic contract controls, never native-run evidence. */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { validateVideoInspectionOutputs, videoInspectionCommandArguments } from "@/lib/forensics/video-inspection-read-server";
import { inspectionReport, inspectionInput, inspectionRaw, inspectionPNG, inspectionRetained } from "./video-inspection-contract.mjs";

export async function adoptedContinuityParent({ completion = "complete", executionChange } = {}) {
  const caseRecord = store.createForensicCase({ title: "F7.3 isolated sealed F7.2 input contract" });
  const buildIdentity = { fixture: "F7.3 synthetic input-binding control" };
  const evidence = await store.acquireEvidence({ caseId: caseRecord.id, originalFilename: "synthetic-source.bin", declaredMime: null,
    sourceMethod: "upload", buildIdentity, buildSha: forensicHash(buildIdentity), hostQualification: { fixture: true } },
  (async function* () { yield Buffer.alloc(1000, 42); })());
  const report = inspectionReport();
  report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength };
  const revision = { id: "video-inspection", version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) };
  const createdAt = new Date().toISOString();
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: caseRecord.id,
    inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision,
    parameters: report.policy, parametersSha256: forensicHash(report.policy), resources: forensicAnalyzerResources("video-inspection"), createdAt };
  const specification = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: specification.id,
    caseId: caseRecord.id, jobId: randomUUID(), status: "queued", createdAt, updatedAt: createdAt, details: {} });
  store.transitionAttempt(attempt.id, "queued", "running");
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: null, resources: material.resources,
    commands: [
      { tool: "ffprobe", returnCode: 0, executableSha256: report.decoder.ffprobeSha256, stdout: report.retained.header.basename },
      { tool: "ffprobe", returnCode: 0, executableSha256: report.decoder.ffprobeSha256, stdout: report.retained.frameProbe.basename },
      { tool: "ffmpeg", returnCode: 0, executableSha256: report.decoder.ffmpegSha256, stderr: report.retained.decoderLog.basename },
      { tool: "ffmpeg", returnCode: 0, executableSha256: report.decoder.ffmpegSha256 },
      { tool: "video_inspection", returnCode: 0, scriptSha256: report.methodSourceSha256 },
    ] };
  execution.commands.forEach((command, i) => { command.arguments = videoInspectionCommandArguments(report)[i]; });
  const scratch = await createAttemptScratch(attempt.id), outputs = [], nativeArtifacts = [], displayArtifacts = [];
  async function adopt(name, bytes, role, parents = [evidence.original]) {
    await writeFile(path.join(scratch.outputs, name), bytes);
    const artifact = await store.adoptDerivedArtifact({ caseId: caseRecord.id, evidenceId: evidence.id, experimentId: specification.id,
      attemptId: attempt.id, analyzer: revision, parametersSha256: specification.parametersSha256, parents, role,
      expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact);
    return artifact;
  }
  for (const frame of report.frames) nativeArtifacts.push(await adopt(frame.basename, inspectionRaw(frame.selectedIndex), "native-decoded"));
  for (const preview of report.previews) displayArtifacts.push(await adopt(preview.basename, inspectionPNG(preview.selectedIndex), "display-proxy", [nativeArtifacts[preview.selectedIndex]]));
  for (const [key, bytes] of Object.entries(inspectionRetained())) await adopt(report.retained[key].basename, bytes, "analysis-report");
  await adopt("inspection-input.json", Buffer.from(JSON.stringify(inspectionInput(report))), "analysis-report");
  const reportArtifact = await adopt("report.json", Buffer.from(JSON.stringify(report)), "analysis-report");
  await validateVideoInspectionOutputs(specification, attempt.id, outputs, execution);
  // Negative execution controls remain immutable sealed test records, and must
  // be refused by the unchanged reader before F7.3 can resolve them.
  executionChange?.(execution);
  const receipt = await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: caseRecord.id,
    experimentId: specification.id, attemptId: attempt.id, specSha256: specification.specSha256,
    inputs: [evidence.original], analyzer: revision, environmentSha256: revision.environmentSha256, execution: { service: execution },
    outputs, findings: [], limitations: ["Synthetic command/observation contract fixture, not native execution."], completion,
    sealedAt: createdAt }, undefined, { status: completion === "failed" ? "failed" : "succeeded", details: {} });
  return { caseRecord, evidence, specification, attempt, receipt, report, outputs, reportArtifact, nativeArtifacts, displayArtifacts };
}
