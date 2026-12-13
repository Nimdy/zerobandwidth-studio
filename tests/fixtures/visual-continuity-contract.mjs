import { createHash } from "node:crypto";
import { inspectionView, inspectionId, inspectionSha, inspectionPNG } from "./video-inspection-contract.mjs";
import { VISUAL_CONTINUITY_POLICY, VISUAL_CONTINUITY_LIMITS, VISUAL_CONTINUITY_INFERENCES, continuityRational, visualContinuityComponentLayout } from "@/lib/forensics/visual-continuity-types";

export const continuityId = inspectionId, continuitySha = inspectionSha;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const ref = a => ({ id: a.id, sha256: a.sha256, byteLength: a.byteLength, role: a.role, storage: a.storage, objectKey: a.sha256 });
const rational = (n, d = 25) => continuityRational(BigInt(n), BigInt(d));

/** Synthetic client/read-model fixture; no source video or native execution. */
export function continuityParent({ start = 269, count = 3, format = "gray", bitDepth = 8, width = 16, height = 16 } = {}) {
  const view = inspectionView(), r = view.report;
  view.evidence.original = ref(view.evidence.original);
  view.specification.inputs = [{ evidenceId: view.evidence.id, artifact: view.evidence.original, role: "source", ordinal: 0 }];
  view.receipt.inputs = [view.evidence.original];
  r.input = { evidenceId: view.evidence.id, sha256: view.evidence.original.sha256, byteLength: view.evidence.original.byteLength };
  const componentLayout = visualContinuityComponentLayout(format, width, height);
  const rawBytes = bitDepth > 8 ? width * height * 2 : componentLayout.reduce((n, c) => n + c.width * c.height, 0);
  Object.assign(r.policy, { startOrdinal: start, frameCount: count });
  Object.assign(r.selection, { requestedStartOrdinal: start, requestedFrameCount: count, actualFirstOrdinal: start, actualLastOrdinal: start + count - 1 });
  Object.assign(r.coverage, { requestedStartOrdinal: start, requestedFrameCount: count, observedFrameCount: count, firstOrdinal: start, lastOrdinal: start + count - 1, probeFrameRecords: start + count, decodedPrefixLastOrdinal: start + count - 1 });
  Object.assign(r.nativeLayout, { nativePixelFormat: format, bitDepth, width, height, rawByteLengthPerFrame: rawBytes });
  const nativeArtifacts = Array.from({ length: count }, (_, i) => ref({ id: inspectionId(800 + i), sha256: hash(Buffer.alloc(rawBytes, i)), byteLength: rawBytes, role: "native-decoded", storage: "derived" }));
  r.frames = Array.from({ length: count }, (_, i) => ({ ...r.frames[0], outputOrdinal: start + i, selectedIndex: i, rawPts: String(start + i), bestEffortTimestamp: String(start + i), pktDts: String(start + i), filterPts: String(start + i), presentationTime: rational(start + i), sourceRelativeTime: rational(start + i), basename: `frame-${String(i).padStart(3, "0")}.raw`, outputSha256: nativeArtifacts[i].sha256, rawByteLength: rawBytes }));
  r.previews = Array.from({ length: count }, (_, i) => ({ ...r.previews[0], outputOrdinal: start + i, selectedIndex: i, nativeSha256: nativeArtifacts[i].sha256, basename: `preview-${String(i).padStart(3, "0")}.png`, sha256: hash(inspectionPNG(i)), byteLength: inspectionPNG(i).length, width, height }));
  r.adjacentIntervals = Array.from({ length: count - 1 }, (_, i) => ({ fromOrdinal: start + i, toOrdinal: start + i + 1, deltaSeconds: rational(1), classification: "POSITIVE", sameNativeBytes: false, samePrimaryPTS: false }));
  Object.assign(r.cadenceSummary, { eligiblePairs: count - 1, histogram: [{ deltaSeconds: rational(1), count: count - 1 }], minimumSeconds: rational(1), maximumSeconds: rational(1), meanSeconds: rational(1) });
  view.specification.parameters = { ...r.policy };
  view.reportArtifact = { ...ref(view.reportArtifact), url: view.reportArtifact.url };
  view.previews = r.previews.map((p, i) => ({ ...p, artifact: ref({ id: inspectionId(700 + i), sha256: p.sha256, byteLength: p.byteLength, role: "display-proxy", storage: "derived" }), url: `/api/forensics/artifacts/${inspectionId(700 + i)}?caseId=${view.evidence.caseId}&display=png` }));
  view.receipt.outputs = [ref(view.reportArtifact), ...nativeArtifacts, ...view.previews.map(p => p.artifact)];
  return view;
}

export function continuityView(options) {
  const parent = continuityParent(options), inspection = structuredClone(parent.report), nativeArtifacts = parent.receipt.outputs.filter(a => a.role === "native-decoded"), layout = visualContinuityComponentLayout(inspection.nativeLayout.nativePixelFormat, inspection.nativeLayout.width, inspection.nativeLayout.height);
  const applicable = inspection.nativeLayout.bitDepth === 8 && layout.length > 0;
  const parentBinding = { receiptId: parent.receipt.id, receiptSha256: parent.receipt.receiptSha256, receiptMaterialJson: JSON.stringify(Object.fromEntries(Object.entries(parent.receipt).filter(([k]) => k !== "receiptSha256"))), specId: parent.specification.id, specSha256: parent.specification.specSha256, specMaterialJson: JSON.stringify(Object.fromEntries(Object.entries(parent.specification).filter(([k]) => k !== "specSha256"))), evidenceId: parent.evidence.id, reportArtifact: ref(parent.reportArtifact), nativeArtifacts, displayArtifacts: parent.previews.map(p => p.artifact), supportArtifacts: [] };
  const report = { schema: "forensic-visual-continuity/v1", method: "visual-continuity/v1", methodSourceSha256: inspectionSha("8"), applicability: applicable ? "APPLICABLE" : "NOT_APPLICABLE", reason: applicable ? null : "The retained native layout is higher than 8-bit; no converted component measurements are supplied.", parent: { caseId: parent.evidence.caseId, receiptId: parent.receipt.id, receiptSha256: parent.receipt.receiptSha256, specId: parent.specification.id, specSha256: parent.specification.specSha256, evidenceId: parent.evidence.id, sourceArtifact: ref(parent.evidence.original), reportArtifact: ref(parent.reportArtifact) }, inspection,
    pairCoverage: { selectedFrameCount: inspection.frames.length, adjacentPairCount: inspection.frames.length - 1, measuredPairCount: applicable ? inspection.frames.length - 1 : 0, outsideInterval: "uninspected", bridging: "none" },
    pairs: applicable ? inspection.frames.slice(0, -1).map((frame, i) => ({ fromOrdinal: frame.outputOrdinal, toOrdinal: inspection.frames[i + 1].outputOrdinal, fromNativeSha256: frame.outputSha256, toNativeSha256: inspection.frames[i + 1].outputSha256, sameNativeBytes: false, components: layout.map(c => ({ ...c, sampleCount: c.width * c.height, changedSampleCount: c.width * c.height, sumAbsoluteDifference: String(c.width * c.height), maximumAbsoluteDifference: 1, changedSampleFraction: rational(1, 1), meanAbsoluteDifference: rational(1, 1) })) })) : [],
    inferences: { ...VISUAL_CONTINUITY_INFERENCES }, limits: { ...VISUAL_CONTINUITY_LIMITS }, limitations: ["Synthetic exact-observation client control; no authenticity or causal qualification."] };
  const specification = { ...parent.specification, id: inspectionId(901), analyzer: { ...parent.specification.analyzer, id: "visual-continuity" }, parameters: { policy: { ...VISUAL_CONTINUITY_POLICY }, parent: parentBinding }, inputs: [parentBinding.reportArtifact, ...nativeArtifacts].map((a, i) => ({ evidenceId: parent.evidence.id, artifact: a, role: i === 0 ? "continuity-parent-report" : "continuity-native-frame", ordinal: i })), specSha256: inspectionSha("9") };
  const reportArtifact = { ...ref(parent.reportArtifact), id: inspectionId(907), sha256: inspectionSha("6"), objectKey: inspectionSha("6"), url: `/api/forensics/artifacts/${inspectionId(907)}?caseId=${parent.evidence.caseId}` };
  const receipt = { ...parent.receipt, id: inspectionId(900), experimentId: specification.id, attemptId: inspectionId(902), analyzer: specification.analyzer, specSha256: specification.specSha256, inputs: specification.inputs.map(i => i.artifact), outputs: [ref(reportArtifact)], receiptSha256: inspectionSha("7"), sealedAt: "2026-10-26T00:02:00.000Z" };
  return { schema: "forensic-visual-continuity-view/v1", evidence: parent.evidence, specification, receipt, report, reportArtifact, parent };
}
