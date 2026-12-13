/** Real isolated store/adoption/seals with explicitly synthetic probe/command
 * observations. This fixture is not a native decode or capture qualification. */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { AUDIO_INSPECTION_PYTHON_SHA256 } from "@/lib/forensics/audio-types";
import { audioInspectionCommandArguments, validateAudioInspectionOutputs } from "@/lib/forensics/audio-read-server";
export const audioCpu = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const context = { buildSha: forensicHash({ fixture: "F10.1 synthetic audio contract" }), buildIdentity: { fixture: "F10.1 synthetic audio contract" }, hostQualification: { fixture: true } };
export function syntheticAudioMaterial(options = {}, withoutPos = false, input = { evidenceId: "00000000-0000-4000-8000-000000000001", sha256: "a".repeat(64), byteLength: 64 }) {
  const f = JSON.parse(execFileSync("python3", ["-B", "forensics-server/tests/audio_contract_fixture.py"], { input: JSON.stringify({ input, options, withoutPos }), encoding: "utf8", maxBuffer: 16 * 1024 ** 2 }));
  return { ...f, blobs: Object.fromEntries(Object.entries(f.blobs).map(([name, bytes]) => [name, Buffer.from(bytes, "base64")])) };
}
export async function adoptedAudioInspection({ options = {}, withoutPos = false, completion = "complete", terminalStatus, reportChange, executionChange, blobChange, stdoutChange, configChange, validate = true, seal = true, emptyFailure = false } = {}) {
  const caseRecord = store.createForensicCase({ title: "F10.1 synthetic audio contract, not native/capture evidence" });
  const evidence = await store.acquireEvidence({ caseId: caseRecord.id, originalFilename: "synthetic-audio-contract.bin", declaredMime: null, sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(64, 42); })());
  const fixture = syntheticAudioMaterial(options, withoutPos, { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength });
  const report = fixture.report, parameters = structuredClone(report.policy), createdAt = new Date().toISOString(), revision = { id: "audio-inspection", version: "1", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: caseRecord.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters, parametersSha256: forensicHash(parameters), resources: { ...audioCpu }, createdAt };
  const specification = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const admitted = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: caseRecord.id, experimentId: specification.id, jobId: randomUUID(), status: "queued", createdAt, updatedAt: createdAt, details: {} });store.transitionAttempt(admitted.id,"queued","running");
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: emptyFailure ? { code: "synthetic-failure", message: "No fabricated measurements" } : null, resources: { ...audioCpu }, commands: audioInspectionCommandArguments(report).map((arguments_, i) => ({ tool: ["ffprobe","ffprobe","ffprobe","ffmpeg","audio_inspection"][i], arguments: arguments_, returnCode: 0, stdout: `command-0${i + 1}.stdout`, stderr: `command-0${i + 1}.stderr`, executableSha256: i < 3 ? report.decoder.ffprobeSha256 : i === 3 ? report.decoder.ffmpegSha256 : AUDIO_INSPECTION_PYTHON_SHA256, versionOutput: i < 3 ? report.decoder.ffprobeVersionFirstLine : i === 3 ? report.decoder.ffmpegVersionFirstLine : "audio-inspection/v1; owned stdlib-only exact decoded-audio measurements", ...(i === 4 ? { scriptSha256: report.methodSourceSha256 } : {}) })) };
  reportChange?.(report);executionChange?.(execution);
  const blobs = fixture.blobs;
  blobs["report.json"] = Buffer.from(JSON.stringify(report));
  const stdout = structuredClone(report);stdoutChange?.(stdout);blobs["command-05.stdout"] = Buffer.from(JSON.stringify(stdout));
  const config = fixture.config;configChange?.(config);blobs["audio-input.json"] = Buffer.from(JSON.stringify(config));blobChange?.(blobs, report);
  const scratch = await createAttemptScratch(admitted.id), outputs = [], outputByName = {};
  if (!emptyFailure) for (const name of Object.keys(blobs).sort()) {
    const bytes = blobs[name], role = name === "audio-03-preview.wav" ? "display-proxy" : ["audio-01-prefix.raw","audio-02-selected.raw"].includes(name) ? "native-decoded" : "analysis-report";
    await writeFile(path.join(scratch.outputs,name),bytes);
    const artifact = await store.adoptDerivedArtifact({ caseId: caseRecord.id, evidenceId: evidence.id, experimentId: specification.id, attemptId: admitted.id, analyzer: revision, parametersSha256: specification.parametersSha256, parents: role === "display-proxy" ? [outputByName["audio-02-selected.raw"]] : [evidence.original], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } },name);
    outputs.push(artifact);outputByName[name] = artifact;
  }
  if (validate && !emptyFailure) await validateAudioInspectionOutputs(specification,admitted.id,outputs,execution);
  const receipt = seal ? await store.sealForensicReceipt({ schema:"forensic-receipt/v1",id:admitted.id,caseId:caseRecord.id,experimentId:specification.id,attemptId:admitted.id,specSha256:specification.specSha256,inputs:[evidence.original],analyzer:revision,environmentSha256:revision.environmentSha256,execution:{service:execution},outputs,findings:[],limitations:["Synthetic isolated contract fixture; no native execution or scientific qualification."],completion,sealedAt:createdAt },undefined,{status:terminalStatus ?? (completion === "complete" ? "succeeded" : "failed"),details:{fixture:"synthetic F10.1"}}) : null;
  return { caseRecord,evidence,specification,spec:specification,attempt:store.getAttempt(admitted.id),receipt,report,execution,config,blobs,outputs,outputByName };
}
