/** Real isolated store/adoption/sealing fixture with deliberately synthetic
 * command observations. This is a contract control, never native-run evidence. */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch, readArtifactBytes } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { resolveVisualContinuityInputs } from "@/lib/forensics/visual-continuity-inputs";
import { validateVisualContinuityOutputs, visualContinuityCommandArguments } from "@/lib/forensics/visual-continuity-read-server";
import { VISUAL_CONTINUITY_LIMITS, VISUAL_CONTINUITY_INFERENCES } from "@/lib/forensics/visual-continuity-types";
import { adoptedContinuityParent } from "./visual-continuity-adopted.mjs";

/** Default: a complete, validated, sealed F7.3 child of a complete F7.2 parent.
 * Negative controls may opt out of validation/sealing explicitly; this never
 * changes the behavior of any application owner or existing historical record. */
export async function sealedContinuity({ parent: suppliedParent, completion = "complete", seal = true, validate = true, allowMissingPythonPin = false,
  reportChange, executionChange, inputChange, stdoutChange, stderr = Buffer.alloc(0) } = {}) {
  const parent = suppliedParent ?? await adoptedContinuityParent({ executionChange: e => { e.commands[4].executableSha256 = "7".repeat(64); } });
  const pythonSha = parent.receipt.execution.service.commands[4].executableSha256;
  if (!allowMissingPythonPin && (typeof pythonSha !== "string" || !/^[a-f0-9]{64}$/.test(pythonSha))) throw new Error("Synthetic parent must already retain its Python executable pin; sealed parents are never patched.");
  const originalBytes = Buffer.from(await readArtifactBytes(parent.evidence.original, parent.evidence.original.byteLength));
  const resolved = await resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], { version: "visual-continuity/v1" });
  const createdAt = new Date().toISOString(), revision = { id: "visual-continuity", version: "1", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: parent.caseRecord.id, inputs: resolved.inputs,
    analyzer: revision, parameters: resolved.parameters, parametersSha256: forensicHash(resolved.parameters),
    resources: forensicAnalyzerResources("visual-continuity"), createdAt };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const admitted = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: spec.caseId,
    experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt, updatedAt: createdAt, details: {} });
  store.transitionAttempt(admitted.id, "queued", "running");
  const report = { schema: "forensic-visual-continuity/v1", method: "visual-continuity/v1", methodSourceSha256: "6".repeat(64), applicability: "APPLICABLE", reason: null,
    parent: { caseId: spec.caseId, receiptId: parent.receipt.id, receiptSha256: parent.receipt.receiptSha256, specId: parent.specification.id,
      specSha256: parent.specification.specSha256, evidenceId: parent.evidence.id, sourceArtifact: structuredClone(parent.evidence.original), reportArtifact: structuredClone(parent.reportArtifact) },
    inspection: structuredClone(parent.report), pairCoverage: { selectedFrameCount: 2, adjacentPairCount: 1, measuredPairCount: 1, outsideInterval: "uninspected", bridging: "none" },
    pairs: [{ fromOrdinal: parent.report.frames[0].outputOrdinal, toOrdinal: parent.report.frames[1].outputOrdinal,
      fromNativeSha256: parent.report.frames[0].outputSha256, toNativeSha256: parent.report.frames[1].outputSha256, sameNativeBytes: false,
      components: [{ component: "gray", width: 16, height: 16, sampleCount: 256, changedSampleCount: 256, sumAbsoluteDifference: "256", maximumAbsoluteDifference: 1,
        changedSampleFraction: { numerator: "1", denominator: "1" }, meanAbsoluteDifference: { numerator: "1", denominator: "1" } }] }],
    inferences: { ...VISUAL_CONTINUITY_INFERENCES }, limits: { ...VISUAL_CONTINUITY_LIMITS },
    limitations: ["Synthetic exact arithmetic/command contract control; not native execution or forensic qualification."] };
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: null, resources: { ...spec.resources },
    commands: [{ tool: "visual_continuity", returnCode: 0, scriptSha256: report.methodSourceSha256, ...(pythonSha === undefined ? {} : { executableSha256: pythonSha }),
      stdout: "command-01.stdout", stderr: "command-01.stderr", versionOutput: "visual-continuity/v1; owned stdlib-only adjacent native-component measurements",
      arguments: visualContinuityCommandArguments(resolved.parameters) }] };
  reportChange?.(report); executionChange?.(execution);
  const config = { schema: "forensic-visual-continuity-input/v1", parameters: structuredClone(spec.parameters) };
  inputChange?.(config);
  const stdout = structuredClone(report); stdoutChange?.(stdout);
  const scratch = await createAttemptScratch(admitted.id), outputs = [], outputByName = {};
  async function adopt(name, bytes) {
    await writeFile(path.join(scratch.outputs, name), bytes);
    const artifact = await store.adoptDerivedArtifact({ caseId: spec.caseId, evidenceId: parent.evidence.id, experimentId: spec.id,
      attemptId: admitted.id, analyzer: revision, parametersSha256: spec.parametersSha256, parents: spec.inputs.map(i => i.artifact),
      role: "analysis-report", expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact); outputByName[name] = artifact; return artifact;
  }
  await adopt("continuity-input.json", Buffer.from(JSON.stringify(config)));
  await adopt("command-01.stdout", Buffer.from(JSON.stringify(stdout)));
  await adopt("command-01.stderr", Buffer.from(stderr));
  const reportArtifact = await adopt("report.json", Buffer.from(JSON.stringify(report)));
  if (validate) await validateVisualContinuityOutputs(spec, admitted.id, outputs, execution);
  const receipt = seal ? await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: admitted.id, caseId: spec.caseId,
    experimentId: spec.id, attemptId: admitted.id, specSha256: spec.specSha256, inputs: spec.inputs.map(i => i.artifact),
    analyzer: revision, environmentSha256: revision.environmentSha256, execution: { service: execution }, outputs,
    findings: [], limitations: report.limitations, completion, sealedAt: createdAt }, undefined,
  { status: completion === "failed" ? "failed" : "succeeded", details: { fixture: "synthetic F7.3 contract" } }) : null;
  return { parent, caseRecord: parent.caseRecord, evidence: parent.evidence, spec, specification: spec, attempt: store.getAttempt(admitted.id),
    report, execution, config, stdout, outputs, outputByName, reportArtifact, receipt, originalBytes };
}
