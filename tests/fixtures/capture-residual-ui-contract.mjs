import { createHash } from "node:crypto";
import { canonicalForensicJson, forensicHash } from "@/lib/forensics/canonical";
import { CAPTURE_RESIDUAL_POLICY, CAPTURE_RESIDUAL_LIMITS, CAPTURE_RESIDUAL_INFERENCES, CAPTURE_RESIDUAL_SCIENTIFIC_STATUS } from "@/lib/forensics/capture-residual-types";
import { PIXEL_DOMAIN_COORDINATES } from "@/lib/forensics/pixel-types";
import { jpegId, jpegSha, jpegView } from "./jpeg-structure-contract.mjs";
import { pixelView } from "./pixel-domain-contract.mjs";

export const captureResidualId = jpegId, captureResidualSha = jpegSha;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const artifact = (id, sha256, byteLength, role) => ({ id: jpegId(id), sha256, byteLength, role, storage: role === "encoded-original" ? "originals" : "derived", objectKey: sha256 });
const material = (value, key) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
function seal(view) {
  const s = view.specification;
  s.parametersSha256 = forensicHash(s.parameters); s.specSha256 = forensicHash(material(s, "specSha256"));
  Object.assign(view.receipt, { specSha256: s.specSha256, experimentId: s.id, analyzer: s.analyzer, inputs: s.inputs.map(i => i.artifact) });
  view.receipt.receiptSha256 = forensicHash(material(view.receipt, "receiptSha256"));
}
function parent(side) {
  const base = 100 + side * 100, jpeg = jpegView(), pixel = pixelView(), evidenceId = jpegId(base), caseId = jpegId(3);
  const original = artifact(base + 1, jpegSha(side ? "b" : "a"), 145, "encoded-original");
  const evidence = { ...jpeg.evidence, id: evidenceId, caseId, originalFilename: `controlled-checkerboard-${side ? "b" : "a"}.jpg`, original, declaredMime: "image/jpeg" };
  for (const [index, view] of [jpeg, pixel].entries()) {
    view.evidence = structuredClone(evidence);
    Object.assign(view.report.input, { evidenceId, sha256: original.sha256, byteLength: original.byteLength });
    Object.assign(view.specification, { id: jpegId(base + 10 + index), caseId, inputs: [{ evidenceId, artifact: original, role: "source", ordinal: 0 }] });
    Object.assign(view.receipt, { id: jpegId(base + 20 + index), caseId, attemptId: jpegId(base + 30 + index) });
  }
  Object.assign(jpeg.report.frame, { width: 16, height: 16 }); jpeg.report.trailingBytes = 0;
  Object.assign(pixel.report.nativeFrame, { sourceEvidenceId: evidenceId });
  Object.assign(pixel.report.sourceEncoding, { formatName: "jpeg_pipe", codecName: "mjpeg", codecLongName: "Motion JPEG" });
  const raw = artifact(base + 40, pixel.report.nativeFrame.outputSha256, pixel.report.nativeFrame.rawByteLength, "native-decoded");
  for (const [index, view] of [jpeg, pixel].entries()) {
    const bytes = Buffer.from(JSON.stringify(view.report)), reportArtifact = artifact(base + 50 + index, hash(bytes), bytes.length, "analysis-report");
    view.reportArtifact = { ...reportArtifact, url: `/api/forensics/artifacts/${reportArtifact.id}?caseId=${caseId}` };
    view.receipt.outputs = index ? [reportArtifact, raw] : [reportArtifact]; seal(view);
  }
  return { jpeg, pixel };
}
function bound(view) {
  const r = view.receipt, s = view.specification;
  const reportArtifact = r.outputs.find(a => a.role === "analysis-report");
  return { receiptId: r.id, receiptSha256: r.receiptSha256, receiptMaterialJson: canonicalForensicJson(material(r, "receiptSha256")), specId: s.id, specSha256: s.specSha256, specMaterialJson: canonicalForensicJson(material(s, "specSha256")), reportArtifact, supportArtifacts: r.outputs.filter(a => a.id !== reportArtifact.id) };
}

/** Synthetic JSON/client wiring fixture. No JPEG decoding or physical capture claim. */
export function captureResidualView() {
  const sources = [parent(0), parent(1)], caseId = jpegId(3);
  const bindings = sources.map(s => ({ evidenceId: s.pixel.evidence.id, jpeg: bound(s.jpeg), pixel: bound(s.pixel), nativeArtifact: s.pixel.receipt.outputs.find(a => a.role === "native-decoded") }));
  const rational = (numerator, denominator = "1") => ({ numerator: String(numerator), denominator: String(denominator) });
  const report = { schema: "forensic-capture-residual/v1", method: CAPTURE_RESIDUAL_POLICY.version, methodSourceSha256: jpegSha("8"), applicability: "APPLICABLE", reason: null,
    scientificStatus: CAPTURE_RESIDUAL_SCIENTIFIC_STATUS, inputKind: CAPTURE_RESIDUAL_POLICY.inputKind,
    sources: sources.map((s, i) => ({ evidenceId: s.pixel.evidence.id, sourceArtifact: s.pixel.evidence.original,
      jpeg: Object.fromEntries(Object.entries(bindings[i].jpeg).filter(([k]) => !["receiptMaterialJson", "specMaterialJson", "supportArtifacts"].includes(k))),
      pixel: Object.fromEntries(Object.entries(bindings[i].pixel).filter(([k]) => !["receiptMaterialJson", "specMaterialJson", "supportArtifacts"].includes(k))),
      jpegReport: structuredClone(s.jpeg.report), pixelReport: structuredClone(s.pixel.report), nativeArtifact: bindings[i].nativeArtifact })),
    domain: { nativePixelFormat: "gray", component: "gray", width: 16, height: 16, bitDepth: 8, coordinates: PIXEL_DOMAIN_COORDINATES, decoderBuild: sources[0].pixel.report.nativeFrame.decoderBuild, colorDeclarations: sources[0].pixel.report.nativeFrame.streamColorDeclarations, orientation: sources[0].pixel.report.nativeFrame.orientation },
    coverage: { fullSampleCount: 256, measuredSampleCount: 196, unavailableBorderSampleCount: 60, border: "unavailable-one-pixel;no-padding", outsideRaster: "uninspected" },
    measurements: { N: 196, SA: "0", SB: "0", QA: "203918400", QB: "203918400", QAB: "203918400", QD: "0", varianceA: rational(115600, 9), varianceB: rational(115600, 9), covariance: rational(115600, 9), halfDifferenceEnergy: rational(0), endpointCountsA: { zero: 128, max: 128 }, endpointCountsB: { zero: 128, max: 128 }, repeatabilityInterpretation: "UNAVAILABLE — PHYSICAL REFERENCE COHORT MISSING" },
    inferences: { ...CAPTURE_RESIDUAL_INFERENCES }, limits: { ...CAPTURE_RESIDUAL_LIMITS }, limitations: ["Synthetic deterministic checkerboard JSON controls. No physical-camera capture, sensor origin or attribution is established."] };
  const inputs = bindings.flatMap(s => [s.jpeg.reportArtifact, ...s.jpeg.supportArtifacts, s.pixel.reportArtifact, ...s.pixel.supportArtifacts].map(a => ({ evidenceId: s.evidenceId, artifact: a, role: a.role === "native-decoded" ? "capture-native-frame" : "capture-parent-report" }))).map((v, ordinal) => ({ ...v, ordinal }));
  const specification = { ...sources[0].pixel.specification, id: jpegId(901), analyzer: { ...sources[0].pixel.specification.analyzer, id: "capture-residual" }, inputs, parameters: { policy: { ...CAPTURE_RESIDUAL_POLICY }, sources: bindings } };
  specification.parametersSha256 = forensicHash(specification.parameters); specification.specSha256 = forensicHash(material(specification, "specSha256"));
  const previews = sources.map((s, i) => { const a = artifact(910 + i, hash(`synthetic display ${i}`), 100, "display-proxy"); return { artifact: a, url: `/api/forensics/artifacts/${a.id}?caseId=${caseId}&display=png`, sourceNativeSha256: s.pixel.report.nativeFrame.outputSha256, width: 16, height: 16, conversion: "ffmpeg-native-to-rgb24-png/v1", displayOnly: true }; });
  const output = artifact(920, hash(JSON.stringify(report)), Buffer.byteLength(JSON.stringify(report)), "analysis-report"), reportArtifact = { ...output, url: `/api/forensics/artifacts/${output.id}?caseId=${caseId}` };
  const receipt = { ...sources[0].pixel.receipt, id: jpegId(900), experimentId: specification.id, attemptId: jpegId(902), analyzer: specification.analyzer, specSha256: specification.specSha256, inputs: inputs.map(i => i.artifact), outputs: [output, ...previews.map(p => p.artifact)], sealedAt: "2026-10-27T00:02:00.000Z" };
  receipt.receiptSha256 = forensicHash(material(receipt, "receiptSha256"));
  return { schema: "forensic-capture-residual-view/v1", evidence: sources.map(s => s.pixel.evidence), sources, specification, receipt, report, reportArtifact, previews };
}

export function captureResidualProps(view = captureResidualView()) {
  return { detail: { case: { id: view.receipt.caseId, title: "F8.1 controlled demonstration", status: "open" }, evidence: view.evidence,
    receipts: [...view.sources.flatMap(s => [s.jpeg.receipt, s.pixel.receipt]), view.receipt], experiments: [...view.sources.flatMap(s => [s.jpeg.specification, s.pixel.specification]), view.specification], attempts: [], acquisitions: [], audit: [] },
    analyzers: [{ id: "capture-residual", available: true, reason: null }], evidenceId: view.evidence[0].id, refresh: async () => {}, onViewReceipt() {} };
}
