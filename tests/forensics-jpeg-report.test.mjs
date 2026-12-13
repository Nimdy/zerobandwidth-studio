import test from "node:test";
import assert from "node:assert/strict";
import { parseJpegStructureReport, compareJpegStructureReports } from "@/lib/forensics/jpeg-types";
import { assertJpegReportBinding } from "@/lib/forensics/jpeg-read-server";
import { jpegReport, jpegView, jpegId, jpegSha } from "./fixtures/jpeg-structure-contract.mjs";

test("JPEG recorded report validates exact source-order declarations and preserves wire / natural quantization values", () => {
  const source = jpegReport(), parsed = parseJpegStructureReport(source);
  assert.notEqual(parsed, source); assert.equal(parsed.quantizationTables[0].valuesNaturalOrder[8], 3);
  assert.equal(parsed.scans[0].components[0].acHuffmanDefinitionIndex, 1);
  for (const change of [
    r => { r.detectorScore = 0.9; }, r => { r.inference.tampering = "LIKELY"; }, r => { r.inference.doubleCompression = true; },
    r => { r.quantizationTables[0].valuesNaturalOrder[8] = 99; }, r => { r.quantizationTables[0].definitionIndex = 1; },
    r => { r.scans[0].components[0].quantizationDefinitionIndex = 63; }, r => { r.huffmanTables[0].codeCounts[0] = 2; },
    r => { r.scans[0].components[0].dcHuffmanDefinitionIndex = 1; }, r => { r.scans[0].entropy.byteLength = 1001; },
    r => { r.scans[0].entropy.restartPositionsTruncated = true; }, r => { r.markers[1].offset = 0; },
    r => { r.endOfImageOffset = 144; }, r => { r.trailingBytes = 854; }, r => { r.input.byteLength = 33554433; },
    r => { r.limits.maxScans = 257; }, r => { r.frame.width = NaN; }, r => { r.input.sha256 = "unbound"; },
  ]) { const changed = structuredClone(source); change(changed); assert.throws(() => parseJpegStructureReport(changed)); }
});

test("JPEG unsupported input retains NOT_APPLICABLE and partial facts without inventing successful syntax or pixels", () => {
  const report = jpegReport(); Object.assign(report, { applicability: "NOT_APPLICABLE", reason: "Not a JPEG source", encoding: null, frame: null, markers: [], quantizationTables: [], huffmanTables: [], scans: [], parseComplete: false, endOfImageOffset: null, trailingBytes: null });
  assert.equal(parseJpegStructureReport(report).applicability, "NOT_APPLICABLE");
  const unsupported = jpegReport(); Object.assign(unsupported, { applicability: "NOT_APPLICABLE", reason: "DNL / unknown frame height unsupported", encoding: "UNSUPPORTED", parseComplete: false, endOfImageOffset: null, trailingBytes: null, scans: [] }); unsupported.frame.height = 0;
  assert.equal(parseJpegStructureReport(unsupported).frame.height, 0);
  for (const change of [r => { r.reason = null; }, r => { r.parseComplete = true; }]) { const bad = structuredClone(report); change(bad); assert.throws(() => parseJpegStructureReport(bad)); }
});

test("recorded JPEG comparison separates metadata placement from coding changes and never infers tampering or double compression", () => {
  const a = jpegReport(), identical = structuredClone(a); identical.input.evidenceId = jpegId(99);
  assert.equal(compareJpegStructureReports(a, identical).sameInputBytes, true);
  const metadata = structuredClone(a); metadata.input.sha256 = jpegSha("e"); metadata.input.byteLength += 10; metadata.markers.splice(1, 0, { name: "COM", code: 254, offset: 2, byteLength: 10 });
  metadata.markers.slice(2).forEach(m => { m.offset += 10; }); metadata.frame.markerOffset += 10; metadata.quantizationTables.forEach(q => { q.markerOffset += 10; }); metadata.huffmanTables.forEach(h => { h.markerOffset += 10; }); metadata.scans.forEach(s => { s.markerOffset += 10; s.entropy.offset += 10; }); metadata.endOfImageOffset += 10;
  const comparison = compareJpegStructureReports(a, metadata);
  assert.equal(comparison.sameInputBytes, false); assert.equal(comparison.sameCompressionDeclarations, true); assert.equal(comparison.sameRecordedStructure, false);
  assert.equal(comparison.rows.find(row => row.field === "Marker sequence and lengths").equal, false);
  const redefined = structuredClone(a); redefined.quantizationTables[0].valuesNaturalOrder[0] = 11; redefined.quantizationTables[0].valuesZigZag[0] = 11;
  assert.equal(compareJpegStructureReports(a, redefined).sameCompressionDeclarations, false);
  const changedParser = structuredClone(a); changedParser.parserSourceSha256 = jpegSha("f");
  assert.equal(compareJpegStructureReports(a, changedParser).sameParserSource, false);
  assert.match(compareJpegStructureReports(a, changedParser).limitations.join(" "), /Parser source revisions differ/);
  assert.deepEqual(a.inference, { tampering: "UNKNOWN", doubleCompression: "UNKNOWN", encoderQuality: "UNKNOWN", entropyValidation: "UNKNOWN" });
});

test("JPEG source binding rejects a substituted evidence ID, hash, byte count, display derivative or policy", () => {
  const view = jpegView(); assert.doesNotThrow(() => assertJpegReportBinding(view.specification, view.report));
  for (const change of [r => { r.input.evidenceId = jpegId(98); }, r => { r.input.sha256 = jpegSha("e"); }, r => { r.input.byteLength++; }]) { const report = structuredClone(view.report); change(report); assert.throws(() => assertJpegReportBinding(view.specification, report), /frozen acquired evidence bytes/); }
  for (const change of [s => { s.inputs[0].artifact.role = "display-proxy"; }, s => { s.inputs[0].artifact.storage = "derived"; }, s => { s.parameters.path = "/tmp/other"; }, s => { s.resources.gpu = true; }]) { const spec = structuredClone(view.specification); change(spec); assert.throws(() => assertJpegReportBinding(spec, view.report)); }
});
