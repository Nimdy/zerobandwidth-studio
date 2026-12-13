/** Real isolated store/adoption/seals with explicitly synthetic decoder observations of a known control
 * (forensics-server/tests/video_window_synthetic.py). Not a native decode or qualification. */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { AUDIO_INSPECTION_PYTHON_SHA256 } from "@/lib/forensics/audio-types";
import { VIDEO_WINDOW_LIMITATIONS, VIDEO_WINDOW_LIMITS, VIDEO_WINDOW_VERSION_OUTPUT } from "@/lib/forensics/video-window-types";
import { videoWindowCommandArguments, videoWindowFindings, validateVideoWindowOutputs } from "@/lib/forensics/video-window-read-server";
export const videoWindowCpu = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 900, gpu: false };
const context = { buildSha: forensicHash({ fixture: "F7.4 synthetic video window contract" }), buildIdentity: { fixture: "F7.4 synthetic video window contract" }, hostQualification: { fixture: true } };
export const lateVideoPolicy = (startOrdinal = 12000, frameCount = 4) => ({ version: "video-window-inspection/v1", streamIndex: 0, startOrdinal, frameCount });
export function syntheticVideoWindow(policy, input, options = {}) {
  const f = JSON.parse(execFileSync("python3", ["-B", "forensics-server/tests/video_window_synthetic.py"], { input: JSON.stringify({ policy, input, options }), encoding: "utf8", maxBuffer: 256 * 1024 ** 2 }));
  return { ...f, blobs: Object.fromEntries(Object.entries(f.blobs).map(([name, bytes]) => [name, Buffer.from(bytes, "base64")])) };
}
export function videoWindowExecution(report, error = null) {
  const caps = [VIDEO_WINDOW_LIMITS.maxHeaderBytes, VIDEO_WINDOW_LIMITS.maxProbeBytes, VIDEO_WINDOW_LIMITS.maxCensusLogBytes, Math.max(report.native.rawByteLengthPerFrame, VIDEO_WINDOW_LIMITS.maxExtractLogBytes), VIDEO_WINDOW_LIMITS.maxPreviewBytes, VIDEO_WINDOW_LIMITS.maxReportBytes];
  return { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error, resources: { ...videoWindowCpu }, commands: videoWindowCommandArguments(report).map((arguments_, i) => ({
    tool: ["ffprobe", "ffprobe", "ffmpeg", "ffmpeg", "ffmpeg", "video_window"][i], arguments: arguments_, returnCode: 0, stdout: `command-0${i + 1}.stdout`, stderr: `command-0${i + 1}.stderr`, fileByteCap: caps[i],
    executableSha256: i < 2 ? report.decoder.ffprobeSha256 : i < 5 ? report.decoder.ffmpegSha256 : AUDIO_INSPECTION_PYTHON_SHA256,
    versionOutput: i < 2 ? report.decoder.ffprobeVersionFirstLine : i < 5 ? report.decoder.ffmpegVersionFirstLine : VIDEO_WINDOW_VERSION_OUTPUT, ...(i === 5 ? { scriptSha256: report.methodSourceSha256 } : {}) })) };
}
const roleOf = name => /^frame-\d{3}\.raw$/.test(name) ? "native-decoded" : /^preview-\d{3}\.png$/.test(name) ? "display-proxy" : "analysis-report";
export async function adoptedVideoWindow({ policy = lateVideoPolicy(), options = {}, completion = "complete", terminalStatus, reportChange, executionChange, blobChange, findingsChange, validate = true, seal = true, emptyFailure = false, caseRecord: existingCase, evidence: existingEvidence } = {}) {
  const caseRecord = existingCase ?? store.createForensicCase({ title: "F7.4 synthetic video window contract, not native evidence" });
  const evidence = existingEvidence ?? await store.acquireEvidence({ caseId: caseRecord.id, originalFilename: "synthetic-video-window.mkv", declaredMime: "video/x-matroska", sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(64, 42); })());
  const fixture = syntheticVideoWindow(policy, { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength }, options);
  const report = fixture.report, parameters = structuredClone(policy), createdAt = new Date().toISOString(), revision = { id: "video-window-inspection", version: "1", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: caseRecord.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters, parametersSha256: forensicHash(parameters), resources: { ...videoWindowCpu }, createdAt };
  const specification = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const admitted = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: caseRecord.id, experimentId: specification.id, jobId: randomUUID(), status: "queued", createdAt, updatedAt: createdAt, details: {} }); store.transitionAttempt(admitted.id, "queued", "running");
  const execution = videoWindowExecution(report, emptyFailure ? { code: "video-window-unsupported-codec", message: "Synthetic refusal; nothing measured" } : null);
  const blobs = fixture.blobs;
  reportChange?.(report); executionChange?.(execution);
  if (reportChange) { blobs["report.json"] = Buffer.from(JSON.stringify(report)); blobs["command-06.stdout"] = Buffer.from(JSON.stringify(report)); }
  blobChange?.(blobs, report);
  const findings = emptyFailure || completion !== "complete" ? [] : videoWindowFindings(report), limitations = emptyFailure || completion !== "complete" ? ["Synthetic refusal; nothing measured."] : [...VIDEO_WINDOW_LIMITATIONS];
  findingsChange?.(findings);
  const scratch = await createAttemptScratch(admitted.id), outputs = [], outputByName = {};
  // Native frames are adopted before their stills, as the worker adopts in output order.
  const order = Object.keys(blobs).sort((a, b) => (roleOf(a) === "display-proxy") - (roleOf(b) === "display-proxy") || a.localeCompare(b));
  if (!emptyFailure) for (const name of order) {
    const bytes = blobs[name], role = roleOf(name);
    await writeFile(path.join(scratch.outputs, name), bytes);
    const artifact = await store.adoptDerivedArtifact({ caseId: caseRecord.id, evidenceId: evidence.id, experimentId: specification.id, attemptId: admitted.id, analyzer: revision, parametersSha256: specification.parametersSha256,
      parents: role === "display-proxy" ? [outputByName[name.replace("preview-", "frame-").replace(".png", ".raw")]] : [evidence.original], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact); outputByName[name] = artifact;
  }
  if (validate && !emptyFailure) await validateVideoWindowOutputs(specification, admitted.id, outputs, execution, findings, limitations);
  const receipt = seal ? await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: admitted.id, caseId: caseRecord.id, experimentId: specification.id, attemptId: admitted.id, specSha256: specification.specSha256,
    inputs: [evidence.original], analyzer: revision, environmentSha256: revision.environmentSha256, execution: { service: execution }, outputs, findings, limitations, completion, sealedAt: createdAt },
  undefined, { status: terminalStatus ?? (completion === "complete" ? "succeeded" : "failed"), details: { fixture: "synthetic F7.4" } }) : null;
  return { caseRecord, evidence, specification, spec: specification, attempt: store.getAttempt(admitted.id), receipt, report, execution, blobs, outputs, outputByName, findings };
}
