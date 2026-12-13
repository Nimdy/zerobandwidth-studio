import "server-only";
import { canonicalForensicJson, forensicByteHash } from "./canonical";
import { ForensicError, forensicId, forensicRecord, forensicSha, parseArtifactRef, parseExperimentSpec, parseForensicReceipt,
  type ArtifactRef, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { listCaseDerivations } from "./store";
import { readVideoInspection } from "./video-inspection-read-server";
import type { VideoInspectionView } from "./video-inspection-view-types";
import { VISUAL_CONTINUITY_LIMITS, VISUAL_CONTINUITY_PREREQUISITE, parseVisualContinuityPolicy, sameContinuityValue,
  type VisualContinuityParameters, type VisualContinuityParent } from "./visual-continuity-types";

const MAX_OUTPUTS = 64;
const CPU_RESOURCES = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const invalid = (message: string): never => { throw new ForensicError(message, 409, "visual-continuity-input-integrity"); };
const same = sameContinuityValue;

function parentMaterial(value: unknown, expectedSha: unknown, name: string): Record<string, unknown> {
  forensicSha(expectedSha);
  if (typeof value !== "string" || !value.length || Buffer.byteLength(value, "utf8") > VISUAL_CONTINUITY_LIMITS.maxParentMaterialBytes
      || forensicByteHash(value) !== expectedSha) return invalid(`${name} exact material identity differs or exceeds its fixed bound.`);
  let material: unknown;
  try { material = JSON.parse(value); }
  catch { return invalid(`${name} is not JSON.`); }
  if (!material || typeof material !== "object" || Array.isArray(material) || canonicalForensicJson(material) !== value)
    return invalid(`${name} is not the exact canonical material.`);
  return material as Record<string, unknown>;
}

function derived(value: unknown, role?: ArtifactRef["role"]): ArtifactRef {
  const artifact = parseArtifactRef(value);
  if (artifact.storage !== "derived" || role && artifact.role !== role) return invalid("Only the parent's exact retained derived artifacts are admitted.");
  return artifact;
}

/** A closed input capability for this one analyzer. The encoded original is
 * present only in the frozen parent specification, never in its input grants. */
export function parseVisualContinuityResolvedParameters(value: unknown): VisualContinuityParameters {
  const r = forensicRecord(value, ["policy", "parent"], "Visual continuity resolved parameters");
  if (Buffer.byteLength(canonicalForensicJson(r), "utf8") > VISUAL_CONTINUITY_LIMITS.maxParameterBytes) return invalid("Resolved parameters exceed their fixed byte bound.");
  const policy = parseVisualContinuityPolicy(r.policy);
  const p = forensicRecord(r.parent, ["receiptId", "receiptSha256", "receiptMaterialJson", "specId", "specSha256", "specMaterialJson",
    "evidenceId", "reportArtifact", "nativeArtifacts", "displayArtifacts", "supportArtifacts"], "Visual continuity parent");
  forensicId(p.receiptId); forensicId(p.specId); forensicId(p.evidenceId);
  const receiptMaterial = parentMaterial(p.receiptMaterialJson, p.receiptSha256, "Parent receipt");
  const specMaterial = parentMaterial(p.specMaterialJson, p.specSha256, "Parent specification");
  forensicRecord(receiptMaterial, ["schema", "id", "caseId", "experimentId", "attemptId", "specSha256", "inputs", "analyzer",
    "environmentSha256", "execution", "outputs", "findings", "limitations", "completion", "sealedAt"], "Parent receipt material");
  forensicRecord(specMaterial, ["schema", "id", "caseId", "inputs", "analyzer", "parameters", "parametersSha256", "resources", "createdAt"], "Parent specification material");
  const receipt = parseForensicReceipt({ ...receiptMaterial, receiptSha256: p.receiptSha256 });
  const specification = parseExperimentSpec({ ...specMaterial, specSha256: p.specSha256 });
  if (receipt.id !== p.receiptId || specification.id !== p.specId || receipt.experimentId !== specification.id
      || receipt.caseId !== specification.caseId || receipt.specSha256 !== specification.specSha256
      || receipt.completion !== "complete" || specification.schema !== "forensic-experiment/v1"
      || specification.analyzer.id !== "video-inspection" || specification.analyzer.version !== "1"
      || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256
      || !same(specification.resources, CPU_RESOURCES) || specification.inputs.length !== 1)
    return invalid("Select exactly one complete sealed F7.2 CPU receipt and its original specification.");
  const source = specification.inputs[0];
  if (source.evidenceId !== p.evidenceId || source.ordinal !== 0 || source.role !== "source"
      || source.artifact.storage !== "originals" || source.artifact.role !== "encoded-original"
      || !same(receipt.inputs, [source.artifact])) return invalid("Parent source evidence or receipt input was substituted.");
  // This is the accepted F7.2 policy, preserved as the original frozen spec.
  const parentPolicy = forensicRecord(specification.parameters, ["version", "streamIndex", "startOrdinal", "frameCount"], "Parent F7.2 policy");
  if (parentPolicy.version !== "video-inspection/v1" || !Number.isSafeInteger(parentPolicy.streamIndex)
      || (parentPolicy.streamIndex as number) < 0 || (parentPolicy.streamIndex as number) > 31
      || !Number.isSafeInteger(parentPolicy.startOrdinal) || (parentPolicy.startOrdinal as number) < 0
      || !Number.isSafeInteger(parentPolicy.frameCount) || (parentPolicy.frameCount as number) < 2
      || (parentPolicy.frameCount as number) > VISUAL_CONTINUITY_LIMITS.maxSelectedFrames
      || (parentPolicy.startOrdinal as number) + (parentPolicy.frameCount as number) > 8192)
    return invalid("Parent F7.2 policy is outside its preserved contiguous window.");
  const count = parentPolicy.frameCount as number;
  const reportArtifact = derived(p.reportArtifact, "analysis-report");
  if (reportArtifact.byteLength < 1 || reportArtifact.byteLength > VISUAL_CONTINUITY_LIMITS.maxReportBytes)
    return invalid("Parent report exceeds its fixed byte bound.");
  if (!Array.isArray(p.nativeArtifacts) || p.nativeArtifacts.length !== count
      || !Array.isArray(p.displayArtifacts) || p.displayArtifacts.length !== count
      || !Array.isArray(p.supportArtifacts) || p.supportArtifacts.length > MAX_OUTPUTS)
    return invalid("Parent native, display or support coverage differs.");
  const nativeArtifacts = p.nativeArtifacts.map(a => derived(a, "native-decoded"));
  const displayArtifacts = p.displayArtifacts.map(a => derived(a, "display-proxy"));
  const supportArtifacts = p.supportArtifacts.map(a => derived(a));
  if (nativeArtifacts.some(a => a.byteLength < 1) || nativeArtifacts.reduce((n, a) => n + a.byteLength, 0) > VISUAL_CONTINUITY_LIMITS.maxNativeBytes)
    return invalid("Parent native bytes exceed the fixed 128 MiB aggregate.");
  const explicit = [reportArtifact, ...nativeArtifacts, ...displayArtifacts];
  const all = [...explicit, ...supportArtifacts];
  if (all.reduce((n, a) => n + a.byteLength, 0) > CPU_RESOURCES.scratchBytes)
    return invalid("The complete retained input closure exceeds its fixed 256 MiB bound.");
  if (!all.length || all.length > MAX_OUTPUTS || receipt.outputs.length !== all.length || new Set(all.map(a => a.id)).size !== all.length
      || new Set(receipt.outputs.map(a => a.id)).size !== receipt.outputs.length
      || all.some(a => !receipt.outputs.some(output => same(output, a)))) return invalid("Input closure must contain every exact parent output once.");
  const explicitIds = new Set(explicit.map(a => a.id));
  if (!same(supportArtifacts, receipt.outputs.filter(a => !explicitIds.has(a.id)))) return invalid("Support closure order differs from the sealed parent receipt.");
  return { policy, parent: { receiptId: receipt.id, receiptSha256: receipt.receiptSha256, receiptMaterialJson: p.receiptMaterialJson as string,
    specId: specification.id, specSha256: specification.specSha256, specMaterialJson: p.specMaterialJson as string,
    evidenceId: source.evidenceId, reportArtifact, nativeArtifacts, displayArtifacts, supportArtifacts } };
}

export function continuityParentInputs(parameters: VisualContinuityParameters): ExperimentSpec["inputs"] {
  const { parent } = parseVisualContinuityResolvedParameters(parameters);
  const groups: [readonly ArtifactRef[], string][] = [
    [[parent.reportArtifact], "inspection-report"], [parent.nativeArtifacts, "inspection-native-frame"],
    [parent.displayArtifacts, "inspection-display-frame"], [parent.supportArtifacts, "inspection-support"],
  ];
  const inputs: ExperimentSpec["inputs"][number][] = [];
  for (const [artifacts, role] of groups) for (const artifact of artifacts)
    inputs.push({ artifact, evidenceId: parent.evidenceId, role, ordinal: inputs.length });
  return inputs;
}

export function assertVisualContinuityInputBinding(value: ExperimentSpec): VisualContinuityParameters {
  const spec = parseExperimentSpec(value);
  if (spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== "visual-continuity" || spec.analyzer.version !== "1"
      || !same(spec.resources, CPU_RESOURCES)) return invalid("Visual continuity requires its frozen CPU experiment profile.");
  const parameters = parseVisualContinuityResolvedParameters(spec.parameters);
  const parentSpec = JSON.parse(parameters.parent.specMaterialJson) as { caseId: string };
  if (spec.caseId !== parentSpec.caseId || !same(spec.inputs, continuityParentInputs(parameters)))
    return invalid("Visual continuity case or exact ordered derived input grants differ from the parent.");
  return parameters;
}

function parentFromView(view: VideoInspectionView): VisualContinuityParent {
  if (!view.report || !view.reportArtifact || view.receipt.completion !== "complete") return invalid("Select a complete F7.2 receipt with every retained native frame.");
  const { receipt, specification, report } = view;
  const { receiptSha256, ...receiptMaterial } = receipt;
  const { specSha256, ...specMaterial } = specification;
  const derivations = listCaseDerivations(receipt.caseId).filter(d => d.attemptId === receipt.attemptId);
  function output(name: string, role: ArtifactRef["role"], identity: { sha256: string; byteLength: number }): ArtifactRef {
    const matches = derivations.filter(d => d.outputName === name);
    if (matches.length !== 1) return invalid("A required parent output has no unique adopted derivation.");
    const d = matches[0], a = d.output;
    if (d.caseId !== receipt.caseId || d.experimentId !== specification.id || d.evidenceId !== view.evidence.id
        || !same(d.analyzer, specification.analyzer) || d.parametersSha256 !== specification.parametersSha256
        || a.storage !== "derived" || a.role !== role || a.sha256 !== identity.sha256 || a.byteLength !== identity.byteLength
        || !receipt.outputs.some(o => same(o, a))) return invalid("Parent output differs from its exact sealed source/derivation identity.");
    return a;
  }
  const reportArtifact = output("report.json", "analysis-report", view.reportArtifact);
  const nativeArtifacts = report.frames.map(f => output(f.basename, "native-decoded", { sha256: f.outputSha256, byteLength: f.rawByteLength }));
  const displayArtifacts = report.previews.map(p => output(p.basename, "display-proxy", p));
  const explicit = new Set([reportArtifact, ...nativeArtifacts, ...displayArtifacts].map(a => a.id));
  const parent: VisualContinuityParent = { receiptId: receipt.id, receiptSha256, receiptMaterialJson: canonicalForensicJson(receiptMaterial),
    specId: specification.id, specSha256, specMaterialJson: canonicalForensicJson(specMaterial), evidenceId: view.evidence.id,
    reportArtifact, nativeArtifacts, displayArtifacts, supportArtifacts: receipt.outputs.filter(a => !explicit.has(a.id)) };
  return parent;
}

export async function resolveVisualContinuityInputs(caseId: string, sourceReceiptIds: readonly string[], policy: ForensicJsonObject): Promise<{ inputs: ExperimentSpec["inputs"]; parameters: ForensicJsonObject }> {
  forensicId(caseId);
  const resolvedPolicy = parseVisualContinuityPolicy(policy);
  if (!Array.isArray(sourceReceiptIds) || sourceReceiptIds.length !== 1) return invalid(VISUAL_CONTINUITY_PREREQUISITE);
  forensicId(sourceReceiptIds[0]);
  const view = await readVideoInspection(sourceReceiptIds[0], caseId);
  const parameters = parseVisualContinuityResolvedParameters({ policy: resolvedPolicy, parent: parentFromView(view) });
  return { inputs: continuityParentInputs(parameters), parameters: parameters as unknown as ForensicJsonObject };
}

/** Reread the unchanged accepted F7.2 owner, including its actual retained
 * bytes, native/display lineage and settled command identities before reuse. */
export async function revalidateVisualContinuityInputs(spec: ExperimentSpec): Promise<VideoInspectionView> {
  const parameters = assertVisualContinuityInputBinding(spec);
  const view = await readVideoInspection(parameters.parent.receiptId, spec.caseId);
  if (!same(parameters.parent, parentFromView(view))) return invalid("The stored parent receipt/specification/artifact closure differs from the frozen F7.3 admission.");
  return view;
}
