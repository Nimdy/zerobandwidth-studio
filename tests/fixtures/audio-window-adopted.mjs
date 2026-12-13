/** Real isolated store/adoption/seals with explicitly synthetic decoder observations of a known control
 * (forensics-server/tests/audio_window_synthetic.py). Not a native decode or qualification. */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { AUDIO_INSPECTION_PYTHON_SHA256 } from "@/lib/forensics/audio-types";
import { AUDIO_WINDOW_LIMITATIONS, AUDIO_WINDOW_LIMITS, AUDIO_WINDOW_VERSION_OUTPUT } from "@/lib/forensics/audio-window-types";
import { audioWindowCommandArguments, audioWindowFindings, validateAudioWindowOutputs } from "@/lib/forensics/audio-window-read-server";
export const windowCpu = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const context = { buildSha: forensicHash({ fixture: "F10.2 synthetic audio window contract" }), buildIdentity: { fixture: "F10.2 synthetic audio window contract" }, hostQualification: { fixture: true } };
export const latePolicy = (startSample = 8000 * 61 + 13, sampleCount = 4097) => ({ version: "audio-window-inspection/v1", streamIndex: 0, startSample, sampleCount });
export function syntheticAudioWindow(policy, input, options = {}) {
  const f = JSON.parse(execFileSync("python3", ["-B", "forensics-server/tests/audio_window_synthetic.py"], { input: JSON.stringify({ policy, input, options }), encoding: "utf8", maxBuffer: 64 * 1024 ** 2 }));
  return { ...f, blobs: Object.fromEntries(Object.entries(f.blobs).map(([name, bytes]) => [name, Buffer.from(bytes, "base64")])) };
}
export function windowExecution(report, error = null) {
  const caps = [AUDIO_WINDOW_LIMITS.maxHeaderBytes, AUDIO_WINDOW_LIMITS.maxCensusLogBytes, Math.max(report.retained.coveringRaw.byteLength, AUDIO_WINDOW_LIMITS.maxExtractLogBytes), AUDIO_WINDOW_LIMITS.maxPreviewBytes];
  return { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error, resources: { ...windowCpu }, commands: audioWindowCommandArguments(report).map((arguments_, i) => ({
    tool: ["ffprobe", "ffmpeg", "ffmpeg", "audio_window"][i], arguments: arguments_, returnCode: 0, stdout: `command-0${i + 1}.stdout`, stderr: `command-0${i + 1}.stderr`, fileByteCap: caps[i],
    executableSha256: i === 0 ? report.decoder.ffprobeSha256 : i < 3 ? report.decoder.ffmpegSha256 : AUDIO_INSPECTION_PYTHON_SHA256,
    versionOutput: i === 0 ? report.decoder.ffprobeVersionFirstLine : i < 3 ? report.decoder.ffmpegVersionFirstLine : AUDIO_WINDOW_VERSION_OUTPUT, ...(i === 3 ? { scriptSha256: report.methodSourceSha256 } : {}) })) };
}
export async function adoptedAudioWindow({ policy = latePolicy(), options = {}, completion = "complete", terminalStatus, reportChange, executionChange, blobChange, findingsChange, validate = true, seal = true, emptyFailure = false, caseRecord: existingCase, evidence: existingEvidence } = {}) {
  const caseRecord = existingCase ?? store.createForensicCase({ title: "F10.2 synthetic audio window contract, not native evidence" });
  const evidence = existingEvidence ?? await store.acquireEvidence({ caseId: caseRecord.id, originalFilename: "synthetic-audio-window.wav", declaredMime: "audio/wav", sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(64, 42); })());
  const fixture = syntheticAudioWindow(policy, { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength }, options);
  const report = fixture.report, parameters = structuredClone(policy), createdAt = new Date().toISOString(), revision = { id: "audio-window-inspection", version: "1", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: caseRecord.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters, parametersSha256: forensicHash(parameters), resources: { ...windowCpu }, createdAt };
  const specification = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const admitted = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: caseRecord.id, experimentId: specification.id, jobId: randomUUID(), status: "queued", createdAt, updatedAt: createdAt, details: {} }); store.transitionAttempt(admitted.id, "queued", "running");
  const execution = windowExecution(report, emptyFailure ? { code: "audio-window-unsupported-codec", message: "Synthetic refusal; nothing measured" } : null);
  const blobs = fixture.blobs;
  reportChange?.(report); executionChange?.(execution);
  if (reportChange) { blobs["report.json"] = Buffer.from(JSON.stringify(report)); blobs["command-04.stdout"] = Buffer.from(JSON.stringify(report)); }
  blobChange?.(blobs, report);
  const findings = emptyFailure || completion !== "complete" ? [] : audioWindowFindings(report), limitations = emptyFailure || completion !== "complete" ? ["Synthetic refusal; nothing measured."] : [...AUDIO_WINDOW_LIMITATIONS];
  findingsChange?.(findings);
  const scratch = await createAttemptScratch(admitted.id), outputs = [], outputByName = {};
  if (!emptyFailure) for (const name of Object.keys(blobs).sort()) {
    const bytes = blobs[name], role = name === "audio-04-preview.wav" ? "display-proxy" : ["audio-02-covering.raw", "audio-03-selected.raw"].includes(name) ? "native-decoded" : "analysis-report";
    await writeFile(path.join(scratch.outputs, name), bytes);
    const artifact = await store.adoptDerivedArtifact({ caseId: caseRecord.id, evidenceId: evidence.id, experimentId: specification.id, attemptId: admitted.id, analyzer: revision, parametersSha256: specification.parametersSha256, parents: role === "display-proxy" ? [outputByName["audio-03-selected.raw"]] : [evidence.original], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact); outputByName[name] = artifact;
  }
  if (validate && !emptyFailure) await validateAudioWindowOutputs(specification, admitted.id, outputs, execution, findings, limitations);
  const receipt = seal ? await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: admitted.id, caseId: caseRecord.id, experimentId: specification.id, attemptId: admitted.id, specSha256: specification.specSha256, inputs: [evidence.original], analyzer: revision, environmentSha256: revision.environmentSha256, execution: { service: execution }, outputs, findings, limitations, completion, sealedAt: createdAt }, undefined, { status: terminalStatus ?? (completion === "complete" ? "succeeded" : "failed"), details: { fixture: "synthetic F10.2" } }) : null;
  return { caseRecord, evidence, specification, spec: specification, attempt: store.getAttempt(admitted.id), receipt, report, execution, blobs, outputs, outputByName, findings };
}
