import "server-only";
import { canonicalForensicJson, forensicByteHash } from "./canonical";
import { ForensicError, forensicId, forensicRecord, forensicSha, parseArtifactRef, parseExperimentSpec, parseForensicReceipt,
  type ArtifactRef, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { listCaseDerivations } from "./store";
import { readJpegInspection } from "./jpeg-read-server";
import { readPixelInspection } from "./pixel-read-server";
import type { JpegInspectionView } from "./jpeg-view-types";
import type { PixelInspectionView } from "./pixel-view-types";
import { CAPTURE_RESIDUAL_LIMITS, parseCaptureResidualPolicy, sameCaptureResidualValue as same,
  type CaptureResidualParameters, type CaptureResidualParent, type CaptureResidualSource } from "./capture-residual-types";

const CPU_RESOURCES = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const invalid = (message: string): never => { throw new ForensicError(message, 409, "capture-residual-input-integrity"); };
export interface CaptureResidualSourceView { jpeg: JpegInspectionView; pixel: PixelInspectionView }
export type CaptureResidualSourceViews = [CaptureResidualSourceView, CaptureResidualSourceView];

function parentMaterial(value: unknown, hash: unknown): Record<string, unknown> {
  forensicSha(hash);
  if (typeof value !== "string" || !value.length || Buffer.byteLength(value, "utf8") > CAPTURE_RESIDUAL_LIMITS.maxParentMaterialBytes || forensicByteHash(value) !== hash) return invalid("Parent exact material identity differs or exceeds its fixed bound.");
  let material: unknown; try { material = JSON.parse(value); } catch { return invalid("Parent material is not JSON."); }
  if (!material || typeof material !== "object" || Array.isArray(material) || canonicalForensicJson(material) !== value) return invalid("Parent material is not exact canonical JSON.");
  return material as Record<string, unknown>;
}
function derived(value: unknown, role?: ArtifactRef["role"]): ArtifactRef {
  const a = parseArtifactRef(value); if (a.storage !== "derived" || role && a.role !== role) return invalid("Only the exact adopted retained parent outputs are admitted."); return a;
}
function parseParent(value: unknown, analyzer: "jpeg-structure" | "pixel-domain", evidenceId: string): CaptureResidualParent {
  const p = forensicRecord(value, ["receiptId", "receiptSha256", "receiptMaterialJson", "specId", "specSha256", "specMaterialJson", "reportArtifact", "supportArtifacts"], "Capture residual parent");
  forensicId(p.receiptId); forensicId(p.specId);
  const rm = parentMaterial(p.receiptMaterialJson, p.receiptSha256), sm = parentMaterial(p.specMaterialJson, p.specSha256);
  const receipt = parseForensicReceipt({ ...rm, receiptSha256: p.receiptSha256 }), spec = parseExperimentSpec({ ...sm, specSha256: p.specSha256 });
  if (receipt.id !== p.receiptId || spec.id !== p.specId || receipt.experimentId !== spec.id || receipt.caseId !== spec.caseId || receipt.specSha256 !== spec.specSha256 || receipt.completion !== "complete" || spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== analyzer || spec.analyzer.version !== "1" || !same(receipt.analyzer, spec.analyzer) || receipt.environmentSha256 !== spec.analyzer.environmentSha256 || !same(spec.resources, CPU_RESOURCES) || spec.inputs.length !== 1) return invalid("Select four complete sealed F6.1/F6.2 CPU parents with their exact original specifications.");
  const source = spec.inputs[0];
  if (source.evidenceId !== evidenceId || source.ordinal !== 0 || source.role !== "source" || source.artifact.storage !== "originals" || source.artifact.role !== "encoded-original" || source.artifact.byteLength > 33554432 || !same(receipt.inputs, [source.artifact])) return invalid("Parent original source or receipt input was substituted.");
  const expectedPolicy = analyzer === "jpeg-structure" ? { version: "jpeg-structure/v1" } : { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] };
  if (!same(spec.parameters, expectedPolicy)) return invalid("Parent must preserve the accepted JPEG or first-still native policy.");
  const reportArtifact = derived(p.reportArtifact, "analysis-report");
  if (!reportArtifact.byteLength || reportArtifact.byteLength > 1048576 || !Array.isArray(p.supportArtifacts) || p.supportArtifacts.length > 63) return invalid("Parent output closure exceeds its fixed bounds.");
  const supportArtifacts = p.supportArtifacts.map(a => derived(a)), all = [reportArtifact, ...supportArtifacts];
  if (all.length !== receipt.outputs.length || new Set(all.map(a => a.id)).size !== all.length || new Set(receipt.outputs.map(a => a.id)).size !== all.length || all.some(a => !receipt.outputs.some(o => same(a, o))) || !same(supportArtifacts, receipt.outputs.filter(a => a.id !== reportArtifact.id))) return invalid("Every exact parent output must occur once in its sealed support order.");
  return { receiptId: receipt.id, receiptSha256: receipt.receiptSha256, receiptMaterialJson: p.receiptMaterialJson as string, specId: spec.id, specSha256: spec.specSha256, specMaterialJson: p.specMaterialJson as string, reportArtifact, supportArtifacts };
}
export function parseCaptureResidualResolvedParameters(value: unknown): CaptureResidualParameters {
  const r = forensicRecord(value, ["policy", "sources"], "Capture residual resolved parameters");
  if (Buffer.byteLength(canonicalForensicJson(r), "utf8") > CAPTURE_RESIDUAL_LIMITS.maxParameterBytes) return invalid("The exact four-parent parameter closure exceeds its existing fixed byte bound.");
  const policy = parseCaptureResidualPolicy(r.policy);
  if (!Array.isArray(r.sources) || r.sources.length !== 2) return invalid("Select exactly two acquired JPEG sources.");
  const sources = r.sources.map(raw => {
    const s = forensicRecord(raw, ["evidenceId", "jpeg", "pixel", "nativeArtifact"], "Capture residual source"); forensicId(s.evidenceId);
    const jpeg = parseParent(s.jpeg, "jpeg-structure", s.evidenceId as string), pixel = parseParent(s.pixel, "pixel-domain", s.evidenceId as string), nativeArtifact = derived(s.nativeArtifact, "native-decoded");
    const js = JSON.parse(jpeg.specMaterialJson) as ExperimentSpec, ps = JSON.parse(pixel.specMaterialJson) as ExperimentSpec;
    if (js.caseId !== ps.caseId || !same(js.inputs, ps.inputs) || nativeArtifact.byteLength < 1 || nativeArtifact.byteLength > 33554432 || !pixel.supportArtifacts.some(a => same(a, nativeArtifact)) || pixel.supportArtifacts.filter(a => a.role === "native-decoded").length !== 1) return invalid("JPEG/native parents must refer to the same exact original and one retained native frame.");
    return { evidenceId: s.evidenceId as string, jpeg, pixel, nativeArtifact };
  }) as [CaptureResidualSource, CaptureResidualSource];
  const parentSpecs = sources.map(s => JSON.parse(s.pixel.specMaterialJson) as ExperimentSpec), cases = parentSpecs.map(s => s.caseId);
  const all = sources.flatMap(s => [s.jpeg.reportArtifact, ...s.jpeg.supportArtifacts, s.pixel.reportArtifact, ...s.pixel.supportArtifacts]);
  const receipts = sources.flatMap(s => [s.jpeg.receiptId, s.pixel.receiptId]);
  if (sources[0].evidenceId === sources[1].evidenceId || parentSpecs[0].inputs[0].artifact.id === parentSpecs[1].inputs[0].artifact.id || cases[0] !== cases[1] || new Set(receipts).size !== 4 || all.length > 64 || new Set(all.map(a => a.id)).size !== all.length || all.reduce((n, a) => n + a.byteLength, 0) > CAPTURE_RESIDUAL_LIMITS.maxInputClosureBytes || sources.reduce((n, s) => n + s.nativeArtifact.byteLength, 0) > CAPTURE_RESIDUAL_LIMITS.maxNativeBytes) return invalid("Two distinct same-case sources require four exact parents and a bounded unique output closure.");
  return { policy, sources };
}
/** This one method's closed capability. No encoded-original grant is present. */
export function captureResidualParentInputs(parameters: CaptureResidualParameters): ExperimentSpec["inputs"] {
  const p = parseCaptureResidualResolvedParameters(parameters), result: ExperimentSpec["inputs"][number][] = [];
  for (const source of p.sources) for (const [parent, prefix] of [[source.jpeg, "capture-jpeg"], [source.pixel, "capture-pixel"]] as const) {
    result.push({ artifact: parent.reportArtifact, evidenceId: source.evidenceId, role: `${prefix}-report`, ordinal: result.length });
    for (const artifact of parent.supportArtifacts) result.push({ artifact, evidenceId: source.evidenceId, role: artifact.role === "native-decoded" ? "capture-native-frame" : `${prefix}-support`, ordinal: result.length });
  }
  return result;
}
export function assertCaptureResidualInputBinding(value: ExperimentSpec): CaptureResidualParameters {
  const spec = parseExperimentSpec(value);
  if (spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== "capture-residual" || spec.analyzer.version !== "1" || !same(spec.resources, CPU_RESOURCES)) return invalid("Capture residual requires its exact existing CPU profile.");
  const p = parseCaptureResidualResolvedParameters(spec.parameters), parent = JSON.parse(p.sources[0].pixel.specMaterialJson) as ExperimentSpec;
  if (spec.caseId !== parent.caseId || !same(spec.inputs, captureResidualParentInputs(p))) return invalid("Capture residual case or ordered parent grants differ from its exact frozen closure."); return p;
}
function parentFromView(view: JpegInspectionView | PixelInspectionView): CaptureResidualParent {
  if (!view.report || !view.reportArtifact || view.receipt.completion !== "complete") return invalid("Only complete APPLICABLE JPEG/native parent receipts are eligible.");
  const { receipt, specification } = view, { receiptSha256, ...rm } = receipt, { specSha256, ...sm } = specification;
  const ds = listCaseDerivations(receipt.caseId).filter(d => d.attemptId === receipt.attemptId && d.outputName === "report.json");
  if (ds.length !== 1) return invalid("Parent report has no unique adopted derivation.");
  const d = ds[0], reportArtifact = d.output;
  if (d.caseId !== receipt.caseId || d.experimentId !== specification.id || d.evidenceId !== view.evidence.id || !same(d.analyzer, specification.analyzer) || d.parametersSha256 !== specification.parametersSha256 || !same(d.parents, [view.evidence.original]) || reportArtifact.role !== "analysis-report" || reportArtifact.storage !== "derived" || !receipt.outputs.some(a => same(a, reportArtifact)) || view.reportArtifact.id !== reportArtifact.id || view.reportArtifact.sha256 !== reportArtifact.sha256 || view.reportArtifact.byteLength !== reportArtifact.byteLength) return invalid("Parent report source/derivation identity differs.");
  return { receiptId: receipt.id, receiptSha256, receiptMaterialJson: canonicalForensicJson(rm), specId: specification.id, specSha256, specMaterialJson: canonicalForensicJson(sm), reportArtifact, supportArtifacts: receipt.outputs.filter(a => a.id !== reportArtifact.id) };
}
export function assertCaptureResidualSourceEligibility(views: CaptureResidualSourceViews): void {
  for (const { jpeg, pixel } of views) {
    const j = jpeg.report, p = pixel.report;
    if (jpeg.receipt.completion !== "complete" || pixel.receipt.completion !== "complete" || !j || !p || j.applicability !== "APPLICABLE" || p.applicability !== "APPLICABLE" || !j.parseComplete || j.trailingBytes !== 0 || !j.frame || !["SOF0", "SOF2"].includes(j.frame.marker) || j.frame.precision !== 8 || !p.analysisPlane || !["gray", "Y"].includes(p.analysisPlane.component) || p.nativeFrame.bitDepth !== 8 || p.nativeFrame.streamIndex !== 0 || p.nativeFrame.decodedOrdinal !== 0 || j.frame.width !== p.nativeFrame.width || j.frame.height !== p.nativeFrame.height || !same(j.input, p.input) || jpeg.evidence.id !== pixel.evidence.id || !same(jpeg.evidence.original, pixel.evidence.original)) return invalid("Require complete single-still 8-bit JPEG and matching retained native gray/Y parents; unsupported/trailing/RGB/high-bit inputs are refused.");
    const service = pixel.receipt.execution.service as ForensicJsonObject | undefined, commands = service?.commands as ForensicJsonObject[] | undefined;
    if (!service || service.isolation !== "landlock-seccomp-cgroup/v1" || service.network !== "denied" || service.error !== null || !same(service.resources, pixel.specification.resources) || !commands || commands.length !== 3 || commands.some((c, i) => c.tool !== ["ffprobe", "ffmpeg", "pixel_domain"][i] || c.returnCode !== 0) || commands[1].executableSha256 !== p.nativeFrame.decoderBuild || commands[2].versionOutput !== "pixel-domain/v1; owned stdlib-only native-component diagnostics" || typeof commands[2].executableSha256 !== "string" || !/^[a-f0-9]{64}$/.test(commands[2].executableSha256 as string)) return invalid("Native parent must retain its actual settled pinned decoder and Python measurement command identities.");
  }
  const domain = ({ jpeg, pixel }: CaptureResidualSourceView) => { const p = pixel.report!, f = p.nativeFrame; return [f.nativePixelFormat, p.analysisPlane!.component, f.width, f.height, f.bitDepth, f.streamColorDeclarations, f.orientation, f.decoderBuild, p.methodSourceSha256, jpeg.report!.parserSourceSha256]; };
  if (views[0].pixel.evidence.id === views[1].pixel.evidence.id || !same(domain(views[0]), domain(views[1]))) return invalid("Two distinct acquisitions need matching native component/grid/declarations/decoder and method identities.");
}
function sourceFromViews(views: CaptureResidualSourceView): CaptureResidualSource {
  const { jpeg, pixel } = views, report = pixel.report!;
  const ds = listCaseDerivations(pixel.receipt.caseId).filter(d => d.attemptId === pixel.receipt.attemptId && d.outputName === report.nativeFrame.basename);
  if (ds.length !== 1 || ds[0].output.sha256 !== report.nativeFrame.outputSha256 || ds[0].output.byteLength !== report.nativeFrame.rawByteLength) return invalid("Native parent has no exact unique retained raw frame.");
  return { evidenceId: pixel.evidence.id, jpeg: parentFromView(jpeg), pixel: parentFromView(pixel), nativeArtifact: ds[0].output };
}
export async function resolveCaptureResidualInputs(caseId: string, sourceReceiptIds: readonly string[], policy: ForensicJsonObject): Promise<{ inputs: ExperimentSpec["inputs"]; parameters: ForensicJsonObject }> {
  forensicId(caseId); const resolvedPolicy = parseCaptureResidualPolicy(policy);
  if (!Array.isArray(sourceReceiptIds) || sourceReceiptIds.length !== 4 || new Set(sourceReceiptIds).size !== 4) return invalid("Select exactly four complete receipts ordered JPEG-A, native-A, JPEG-B, native-B."); sourceReceiptIds.forEach(forensicId);
  const views: CaptureResidualSourceViews = [
    { jpeg: await readJpegInspection(sourceReceiptIds[0], caseId), pixel: await readPixelInspection(sourceReceiptIds[1], caseId) },
    { jpeg: await readJpegInspection(sourceReceiptIds[2], caseId), pixel: await readPixelInspection(sourceReceiptIds[3], caseId) },
  ];
  assertCaptureResidualSourceEligibility(views);
  const p = parseCaptureResidualResolvedParameters({ policy: resolvedPolicy, sources: views.map(sourceFromViews) });
  return { inputs: captureResidualParentInputs(p), parameters: p as unknown as ForensicJsonObject };
}
export async function revalidateCaptureResidualInputs(spec: ExperimentSpec): Promise<CaptureResidualSourceViews> {
  const p = assertCaptureResidualInputBinding(spec), views: CaptureResidualSourceViews = [
    { jpeg: await readJpegInspection(p.sources[0].jpeg.receiptId, spec.caseId), pixel: await readPixelInspection(p.sources[0].pixel.receiptId, spec.caseId) },
    { jpeg: await readJpegInspection(p.sources[1].jpeg.receiptId, spec.caseId), pixel: await readPixelInspection(p.sources[1].pixel.receiptId, spec.caseId) },
  ];
  assertCaptureResidualSourceEligibility(views);
  if (!same(p.sources, views.map(sourceFromViews))) return invalid("The actual stored parent source/report/native/material closure differs from its frozen admission."); return views;
}
