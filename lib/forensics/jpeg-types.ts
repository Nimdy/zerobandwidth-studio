import { ForensicRecordError } from "./record-error";
/** Recorded JPEG observations only. No encoded media is parsed in the browser. */
export const JPEG_STRUCTURE_POLICY = Object.freeze({ version: "jpeg-structure/v1" });
export const JPEG_STRUCTURE_LIMITS = Object.freeze({ maxInputBytes: 33554432, maxSegments: 2048, maxScans: 256, maxTableDefinitions: 64, maxReportBytes: 1048576, restartPositionSample: 64 });
export const JPEG_ZIGZAG_TO_NATURAL = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63] as const;
export interface JpegMarker { name: string; code: number; offset: number; byteLength: number }
export interface JpegComponent { id: number; hSampling: number; vSampling: number; quantizationTableId: number }
export interface JpegFrame { marker: string; markerOffset: number; precision: number; width: number; height: number; components: JpegComponent[] }
export interface JpegQuantizationTable { definitionIndex: number; markerOffset: number; id: number; precisionBits: number; valuesZigZag: number[]; valuesNaturalOrder: number[] }
export interface JpegHuffmanTable { definitionIndex: number; markerOffset: number; tableClass: "DC" | "AC"; id: number; codeCounts: number[]; symbols: number[] }
export interface JpegScanComponent { id: number; dcTableId: number; acTableId: number; quantizationDefinitionIndex: number; dcHuffmanDefinitionIndex: number | null; acHuffmanDefinitionIndex: number | null }
export interface JpegScan {
  index: number; markerOffset: number; components: JpegScanComponent[]; spectralStart: number; spectralEnd: number; successiveHigh: number; successiveLow: number;
  entropy: { offset: number; byteLength: number; stuffedBytePairs: number; restartCounts: number[]; restartSequenceDiscontinuities: number; restartPositionSample: { offset: number; number: number }[]; restartPositionsTruncated: boolean };
}
export interface JpegStructureReport {
  schema: "forensic-jpeg-structure/v1"; method: "jpeg-structure/v1"; applicability: "APPLICABLE" | "NOT_APPLICABLE"; reason: string | null;
  input: { evidenceId: string; sha256: string; byteLength: number }; parserSourceSha256: string;
  encoding: "BASELINE_DCT" | "PROGRESSIVE_DCT" | "UNSUPPORTED" | null; frame: JpegFrame | null;
  markers: JpegMarker[]; quantizationTables: JpegQuantizationTable[]; huffmanTables: JpegHuffmanTable[]; restartIntervals: { markerOffset: number; intervalMCUs: number }[]; scans: JpegScan[];
  endOfImageOffset: number | null; trailingBytes: number | null; parseComplete: boolean;
  inference: { tampering: "UNKNOWN"; doubleCompression: "UNKNOWN"; encoderQuality: "UNKNOWN"; entropyValidation: "UNKNOWN" };
  limits: typeof JPEG_STRUCTURE_LIMITS; limitations: string[];
}
const invalid = (message: string): never => { throw new ForensicRecordError(`Recorded JPEG report: ${message}`); };
function record(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) return invalid(`${label} has missing or unknown fields.`);
  return value as Record<string, unknown>;
}
function integer(value: unknown, maximum: number, minimum = 0): number {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || (value as number) < minimum || (value as number) > maximum) return invalid("An integer exceeds the recorded bounds.");
  return value as number;
}
function text(value: unknown, maximum = 2048): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return invalid("Invalid recorded text.");
  return value;
}
function array(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) return invalid("A list exceeds its bound."); return value; }
function numbers(value: unknown, length: number, maximum: number, minimum = 0): number[] { const values = array(value, length); if (values.length !== length) return invalid("A numeric vector has the wrong length."); return values.map(v => integer(v, maximum, minimum)); }
function sha(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) return invalid("Missing SHA-256 identity."); return value; }
function unique(values: readonly number[], label: string): void { if (new Set(values).size !== values.length) invalid(`Repeated ${label}.`); }

export function parseJpegStructureReport(value: unknown): JpegStructureReport {
  try { if (JSON.stringify(value).length > JPEG_STRUCTURE_LIMITS.maxReportBytes) invalid("JSON exceeds the report size bound."); } catch { return invalid("Report is not bounded JSON."); }
  const r = record(value, ["schema", "method", "applicability", "reason", "input", "parserSourceSha256", "encoding", "frame", "markers", "quantizationTables", "huffmanTables", "restartIntervals", "scans", "endOfImageOffset", "trailingBytes", "parseComplete", "inference", "limits", "limitations"], "Report");
  if (r.schema !== "forensic-jpeg-structure/v1" || r.method !== JPEG_STRUCTURE_POLICY.version || !["APPLICABLE", "NOT_APPLICABLE"].includes(String(r.applicability)) || typeof r.parseComplete !== "boolean") invalid("Unsupported report version or completion.");
  if (!["BASELINE_DCT", "PROGRESSIVE_DCT", "UNSUPPORTED", null].includes(r.encoding as string | null)) invalid("Unsupported coding declaration.");
  const input = record(r.input, ["evidenceId", "sha256", "byteLength"], "Source identity");
  if (typeof input.evidenceId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.evidenceId)) invalid("Invalid evidence identity.");
  sha(input.sha256); const byteLength = integer(input.byteLength, JPEG_STRUCTURE_LIMITS.maxInputBytes); sha(r.parserSourceSha256);
  const limits = record(r.limits, Object.keys(JPEG_STRUCTURE_LIMITS), "Parser limits");
  for (const key of Object.keys(JPEG_STRUCTURE_LIMITS) as (keyof typeof JPEG_STRUCTURE_LIMITS)[]) if (limits[key] !== JPEG_STRUCTURE_LIMITS[key]) invalid("Parser limits differ from version one.");
  const inference = record(r.inference, ["tampering", "doubleCompression", "encoderQuality", "entropyValidation"], "Interpretation limits");
  if (Object.values(inference).some(v => v !== "UNKNOWN")) invalid("This descriptive instrument cannot establish an inference.");
  array(r.limitations, 64).forEach(v => text(v));
  const markers = array(r.markers, 2048).map(raw => {
    const m = record(raw, ["name", "code", "offset", "byteLength"], "Marker"); text(m.name, 64); integer(m.code, 255); integer(m.offset, byteLength); integer(m.byteLength, byteLength, 2);
    if ((m.offset as number) + (m.byteLength as number) > byteLength) invalid("Marker exceeds the source bytes."); return m as unknown as JpegMarker;
  });
  for (let i = 1; i < markers.length; i++) if (markers[i].offset < markers[i - 1].offset + markers[i - 1].byteLength) invalid("Marker ranges overlap or change source order.");
  const markerAt = (offset: number, code?: number) => markers.find(m => m.offset === offset && (code === undefined || m.code === code)) ?? invalid("A declaration does not bind a recorded marker.");
  let frame: JpegFrame | null = null;
  if (r.frame !== null) {
    const f = record(r.frame, ["marker", "markerOffset", "precision", "width", "height", "components"], "Frame"); text(f.marker, 64); integer(f.markerOffset, byteLength); integer(f.precision, 255); integer(f.width, 65535); integer(f.height, 65535);
    if (markerAt(f.markerOffset as number).name !== f.marker) invalid("Frame marker identity differs.");
    const components = array(f.components, 4).map(raw => {
      const c = record(raw, ["id", "hSampling", "vSampling", "quantizationTableId"], "Frame component"); integer(c.id, 255); integer(c.hSampling, 4, 1); integer(c.vSampling, 4, 1); integer(c.quantizationTableId, 3); return c as unknown as JpegComponent;
    });
    if (!components.length) invalid("Frame has no components."); unique(components.map(c => c.id), "frame component"); frame = { ...f, components } as unknown as JpegFrame;
  }
  const quantization = array(r.quantizationTables, 64).map((raw, index) => {
    const q = record(raw, ["definitionIndex", "markerOffset", "id", "precisionBits", "valuesZigZag", "valuesNaturalOrder"], "Quantization definition");
    if (q.definitionIndex !== index || ![8, 16].includes(q.precisionBits as number)) invalid("Quantization definition order or precision differs.");
    integer(q.markerOffset, byteLength); markerAt(q.markerOffset as number, 219); integer(q.id, 3);
    const maximum = q.precisionBits === 8 ? 255 : 65535, zigzag = numbers(q.valuesZigZag, 64, maximum, 1), natural = numbers(q.valuesNaturalOrder, 64, maximum, 1);
    zigzag.forEach((v, i) => { if (natural[JPEG_ZIGZAG_TO_NATURAL[i]] !== v) invalid("Natural-order quantization differs from the recorded wire order."); });
    return { ...q, valuesZigZag: zigzag, valuesNaturalOrder: natural } as unknown as JpegQuantizationTable;
  });
  const huffman = array(r.huffmanTables, 64).map((raw, index) => {
    const h = record(raw, ["definitionIndex", "markerOffset", "tableClass", "id", "codeCounts", "symbols"], "Huffman definition");
    if (h.definitionIndex !== index || !["DC", "AC"].includes(String(h.tableClass))) invalid("Huffman definition order or class differs.");
    integer(h.markerOffset, byteLength); markerAt(h.markerOffset as number, 196); integer(h.id, 3);
    const counts = numbers(h.codeCounts, 16, 255), symbols = array(h.symbols, 256).map(v => integer(v, 255));
    if (counts.reduce((a, b) => a + b, 0) !== symbols.length) invalid("Huffman symbol count differs from the declared code lengths.");
    return { ...h, codeCounts: counts, symbols } as unknown as JpegHuffmanTable;
  });
  if (quantization.length + huffman.length > 64) invalid("Table-definition budget exceeded.");
  array(r.restartIntervals, 2048).forEach(raw => { const d = record(raw, ["markerOffset", "intervalMCUs"], "Restart declaration"); integer(d.markerOffset, byteLength); markerAt(d.markerOffset as number, 221); integer(d.intervalMCUs, 65535); });
  const scans = array(r.scans, 256).map((raw, index) => {
    const s = record(raw, ["index", "markerOffset", "components", "spectralStart", "spectralEnd", "successiveHigh", "successiveLow", "entropy"], "Scan");
    if (s.index !== index) invalid("Scan order differs."); integer(s.markerOffset, byteLength); const marker = markerAt(s.markerOffset as number, 218);
    integer(s.spectralStart, 63); integer(s.spectralEnd, 63); integer(s.successiveHigh, 13); integer(s.successiveLow, 13);
    if ((s.spectralEnd as number) < (s.spectralStart as number)) invalid("Scan spectral range is reversed.");
    const components = array(s.components, 4).map(raw => {
      const c = record(raw, ["id", "dcTableId", "acTableId", "quantizationDefinitionIndex", "dcHuffmanDefinitionIndex", "acHuffmanDefinitionIndex"], "Scan component");
      integer(c.id, 255); integer(c.dcTableId, 3); integer(c.acTableId, 3); integer(c.quantizationDefinitionIndex, 63);
      const component = frame?.components.find(item => item.id === c.id), q = quantization[c.quantizationDefinitionIndex as number];
      if (!component || !q || q.id !== component.quantizationTableId || q.markerOffset >= (s.markerOffset as number)) invalid("Scan quantization assignment is outside its recorded source order.");
      for (const [field, tableClass, tableId] of [["dcHuffmanDefinitionIndex", "DC", c.dcTableId], ["acHuffmanDefinitionIndex", "AC", c.acTableId]] as const) {
        if (c[field] !== null) { const h = huffman[integer(c[field], 63)]; if (!h || h.tableClass !== tableClass || h.id !== tableId || h.markerOffset >= (s.markerOffset as number)) invalid("Scan Huffman assignment is outside its recorded source order."); }
      }
      return c as unknown as JpegScanComponent;
    });
    if (!components.length) invalid("Scan has no components."); unique(components.map(c => c.id), "scan component");
    const e = record(s.entropy, ["offset", "byteLength", "stuffedBytePairs", "restartCounts", "restartSequenceDiscontinuities", "restartPositionSample", "restartPositionsTruncated"], "Encoded scan span");
    integer(e.offset, byteLength); integer(e.byteLength, byteLength); integer(e.stuffedBytePairs, Math.floor((e.byteLength as number) / 2));
    if ((e.offset as number) < marker.offset + marker.byteLength || (e.offset as number) + (e.byteLength as number) > byteLength) invalid("Encoded scan span exceeds its source range.");
    const counts = numbers(e.restartCounts, 8, Math.floor((e.byteLength as number) / 2)), total = counts.reduce((a, b) => a + b, 0);
    if (total + (e.stuffedBytePairs as number) > Math.floor((e.byteLength as number) / 2)) invalid("Encoded-byte counts exceed their scan span.");
    integer(e.restartSequenceDiscontinuities, total);
    const samples = array(e.restartPositionSample, 64).map(raw => { const p = record(raw, ["offset", "number"], "Restart position"); integer(p.offset, (e.offset as number) + (e.byteLength as number) - 1, e.offset as number); integer(p.number, 7); return p as unknown as { offset: number; number: number }; });
    if (samples.length !== Math.min(64, total) || e.restartPositionsTruncated !== (total > 64)) invalid("Restart-position sampling omits its coverage limit.");
    for (let i = 1; i < samples.length; i++) if (samples[i].offset <= samples[i - 1].offset) invalid("Restart positions change source order.");
    return { ...s, components, entropy: { ...e, restartCounts: counts, restartPositionSample: samples } } as unknown as JpegScan;
  });
  if (r.applicability === "APPLICABLE") {
    if (frame === null) return invalid("Applicable inspection lacks a complete supported frame.");
    if (!r.parseComplete || r.reason !== null || frame.precision !== 8 || frame.width < 1 || frame.height < 1 || !["BASELINE_DCT", "PROGRESSIVE_DCT"].includes(String(r.encoding)) || !scans.length) invalid("Applicable inspection lacks a complete supported frame.");
    if ((r.encoding === "BASELINE_DCT" ? "SOF0" : "SOF2") !== frame.marker) invalid("Coding declaration differs from its frame.");
    integer(r.endOfImageOffset, byteLength - 2); integer(r.trailingBytes, byteLength);
    if ((r.endOfImageOffset as number) + 2 + (r.trailingBytes as number) !== byteLength || markerAt(r.endOfImageOffset as number, 217).byteLength !== 2 || markers[0]?.code !== 216 || markers[0]?.offset !== 0) invalid("Completion does not bind the SOI/EOI source boundaries.");
  } else {
    text(r.reason); if (r.parseComplete) invalid("An unsupported inspection cannot claim complete parsing.");
    if (r.endOfImageOffset !== null) integer(r.endOfImageOffset, byteLength - 2);
    if (r.trailingBytes !== null) integer(r.trailingBytes, byteLength);
  }
  return structuredClone({ ...r, frame, markers, quantizationTables: quantization, huffmanTables: huffman, scans }) as unknown as JpegStructureReport;
}

export interface JpegComparisonRow { field: string; category: "compression" | "structure"; a: unknown; b: unknown; equal: boolean }
export interface JpegStructureComparison { sameInputBytes: boolean; sameParserSource: boolean; sameCompressionDeclarations: boolean; sameRecordedStructure: boolean; rows: JpegComparisonRow[]; limitations: string[] }
export function compareJpegStructureReports(left: JpegStructureReport, right: JpegStructureReport): JpegStructureComparison {
  const a = parseJpegStructureReport(left), b = parseJpegStructureReport(right), rows: JpegComparisonRow[] = [];
  const stable = (value: unknown) => JSON.stringify(value, (_key, entry) => entry && typeof entry === "object" && !Array.isArray(entry) ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
  const add = (field: string, category: JpegComparisonRow["category"], av: unknown, bv: unknown) => rows.push({ field, category, a: av, b: bv, equal: stable(av) === stable(bv) });
  const frame = (r: JpegStructureReport) => r.frame && ({ marker: r.frame.marker, precision: r.frame.precision, width: r.frame.width, height: r.frame.height, components: r.frame.components });
  const quantization = (r: JpegStructureReport) => r.quantizationTables.map(({ id, precisionBits, valuesNaturalOrder }) => ({ id, precisionBits, valuesNaturalOrder }));
  const huffman = (r: JpegStructureReport) => r.huffmanTables.map(({ tableClass, id, codeCounts, symbols }) => ({ tableClass, id, codeCounts, symbols }));
  const scans = (r: JpegStructureReport) => r.scans.map(({ components, spectralStart, spectralEnd, successiveHigh, successiveLow }) => ({ components, spectralStart, spectralEnd, successiveHigh, successiveLow }));
  add("Applicability / coding process", "compression", [a.applicability, a.encoding], [b.applicability, b.encoding]);
  add("Frame dimensions and component sampling", "compression", frame(a), frame(b));
  add("Quantization definitions (natural order)", "compression", quantization(a), quantization(b));
  add("Huffman declarations", "compression", huffman(a), huffman(b));
  add("Restart interval declarations", "compression", a.restartIntervals.map(v => v.intervalMCUs), b.restartIntervals.map(v => v.intervalMCUs));
  add("Scan coding declarations", "compression", scans(a), scans(b));
  add("Marker sequence and lengths", "structure", a.markers.map(({ name, code, byteLength }) => ({ name, code, byteLength })), b.markers.map(({ name, code, byteLength }) => ({ name, code, byteLength })));
  add("Encoded scan-span observations", "structure", a.scans.map(s => ({ byteLength: s.entropy.byteLength, stuffedBytePairs: s.entropy.stuffedBytePairs, restartCounts: s.entropy.restartCounts, restartSequenceDiscontinuities: s.entropy.restartSequenceDiscontinuities })), b.scans.map(s => ({ byteLength: s.entropy.byteLength, stuffedBytePairs: s.entropy.stuffedBytePairs, restartCounts: s.entropy.restartCounts, restartSequenceDiscontinuities: s.entropy.restartSequenceDiscontinuities })));
  add("Trailing bytes", "structure", a.trailingBytes, b.trailingBytes);
  return { sameInputBytes: a.input.sha256 === b.input.sha256 && a.input.byteLength === b.input.byteLength, sameParserSource: a.parserSourceSha256 === b.parserSourceSha256,
    sameCompressionDeclarations: rows.filter(r => r.category === "compression").every(r => r.equal), sameRecordedStructure: rows.every(r => r.equal), rows,
    limitations: ["Matching declarations do not establish equal image pixels or identical encoding history. Metadata payload content and entropy coefficients are not decoded.",
      "Different structure does not establish editing, tampering, double compression, device identity or AI generation.", ...(a.parserSourceSha256 !== b.parserSourceSha256 ? ["Parser source revisions differ; observations may not be directly comparable."] : [])] };
}
