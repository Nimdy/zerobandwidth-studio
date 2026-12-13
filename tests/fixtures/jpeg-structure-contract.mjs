import { JPEG_STRUCTURE_LIMITS, JPEG_ZIGZAG_TO_NATURAL } from "@/lib/forensics/jpeg-types";
export const jpegId = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const jpegSha = char => char.repeat(64);
/** Synthetic JSON contract, not a scientifically qualified JPEG or parser result. */
export function jpegReport() {
  const zigzag = Array.from({ length: 64 }, (_, i) => i + 1), natural = Array(64);
  zigzag.forEach((value, index) => { natural[JPEG_ZIGZAG_TO_NATURAL[index]] = value; });
  return { schema: "forensic-jpeg-structure/v1", method: "jpeg-structure/v1", applicability: "APPLICABLE", reason: null,
    input: { evidenceId: jpegId(1), sha256: jpegSha("a"), byteLength: 1000 }, parserSourceSha256: jpegSha("b"), encoding: "BASELINE_DCT",
    frame: { marker: "SOF0", markerOffset: 115, precision: 8, width: 64, height: 48, components: [{ id: 1, hSampling: 1, vSampling: 1, quantizationTableId: 0 }] },
    markers: [{ name: "SOI", code: 216, offset: 0, byteLength: 2 }, { name: "DQT", code: 219, offset: 2, byteLength: 69 }, { name: "DHT", code: 196, offset: 71, byteLength: 22 }, { name: "DHT", code: 196, offset: 93, byteLength: 22 }, { name: "SOF0", code: 192, offset: 115, byteLength: 13 }, { name: "SOS", code: 218, offset: 128, byteLength: 10 }, { name: "EOI", code: 217, offset: 143, byteLength: 2 }],
    quantizationTables: [{ definitionIndex: 0, markerOffset: 2, id: 0, precisionBits: 8, valuesZigZag: zigzag, valuesNaturalOrder: natural }],
    huffmanTables: ["DC", "AC"].map((tableClass, index) => ({ definitionIndex: index, markerOffset: 71 + index * 22, tableClass, id: 0, codeCounts: [1, ...Array(15).fill(0)], symbols: [0] })),
    restartIntervals: [], scans: [{ index: 0, markerOffset: 128, components: [{ id: 1, dcTableId: 0, acTableId: 0, quantizationDefinitionIndex: 0, dcHuffmanDefinitionIndex: 0, acHuffmanDefinitionIndex: 1 }], spectralStart: 0, spectralEnd: 63, successiveHigh: 0, successiveLow: 0, entropy: { offset: 138, byteLength: 5, stuffedBytePairs: 0, restartCounts: Array(8).fill(0), restartSequenceDiscontinuities: 0, restartPositionSample: [], restartPositionsTruncated: false } }],
    endOfImageOffset: 143, trailingBytes: 855, parseComplete: true,
    inference: { tampering: "UNKNOWN", doubleCompression: "UNKNOWN", encoderQuality: "UNKNOWN", entropyValidation: "UNKNOWN" }, limits: { ...JPEG_STRUCTURE_LIMITS }, limitations: ["Synthetic contract observations only; entropy coefficients are not decoded."] };
}
export function jpegView() {
  const report = jpegReport(), original = { schema: "forensic-artifact/v1", id: jpegId(2), sha256: report.input.sha256, byteLength: 1000, role: "encoded-original", storage: "originals", mediaType: "application/octet-stream" };
  const analyzer = { id: "jpeg-structure", version: "1", implementationSha256: jpegSha("c"), environmentSha256: jpegSha("d") };
  const specification = { schema: "forensic-experiment/v1", id: jpegId(4), caseId: jpegId(3), inputs: [{ evidenceId: report.input.evidenceId, artifact: original, role: "source", ordinal: 0 }], analyzer, parameters: { version: "jpeg-structure/v1" }, parametersSha256: jpegSha("e"), resources: { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false }, createdAt: "2026-10-26T00:00:00.000Z", specSha256: jpegSha("f") };
  const evidence = { schema: "forensic-evidence/v1", id: report.input.evidenceId, caseId: specification.caseId, originalFilename: "questioned.jpg", original, declaredMime: "image/jpeg", receivedAt: "2026-10-26T00:00:00.000Z" };
  const reportArtifact = { schema: "forensic-artifact/v1", id: jpegId(7), sha256: jpegSha("1"), byteLength: 4000, role: "analysis-report", storage: "derived", mediaType: "application/json", url: `/api/forensics/artifacts/${jpegId(7)}?caseId=${jpegId(3)}` };
  const receipt = { schema: "forensic-receipt/v1", id: jpegId(5), caseId: specification.caseId, experimentId: specification.id, attemptId: jpegId(6), specSha256: specification.specSha256, inputs: [original], analyzer, environmentSha256: analyzer.environmentSha256, execution: { fixture: true }, outputs: [reportArtifact], findings: [], limitations: [], completion: "complete", sealedAt: "2026-10-26T00:01:00.000Z", receiptSha256: jpegSha("2") };
  return { schema: "forensic-jpeg-inspection-view/v1", evidence, specification, receipt, report, reportArtifact };
}
