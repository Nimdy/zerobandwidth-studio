import test from "node:test";
import assert from "node:assert/strict";
import { parsePixelDomainReport, comparePixelDomainReports } from "@/lib/forensics/pixel-types";
import { assertPixelReportBinding } from "@/lib/forensics/pixel-read-server";
import { pixelReport, pixelView } from "./fixtures/pixel-domain-contract.mjs";

test("pixel report validates exact known checkerboard arithmetic and rejects unsupported substitutions", () => {
  const r = pixelReport(), parsed = parsePixelDomainReport(r); assert.deepEqual(parsed, r); assert.notEqual(parsed, r);
  for (const change of [p => { p.inference.manipulation = "AUTHENTIC"; }, p => { p.metrics.energy.horizontal.sumSquaredDifference = "01"; }, p => { p.metrics.energy.horizontal.pairCount++; }, p => { p.metrics.energy.horizontal.normalizedMeanSquaredDifference = 0.5; }, p => { p.metrics.autocorrelation.lags[0].horizontal.pairCount++; }, p => { p.metrics.autocorrelation.lags[0].horizontal.value = NaN; }, p => { p.metrics.autocorrelation.lags.reverse(); }, p => { p.analysisPlane.component = "Y"; }, p => { p.analysisPlane.sourceNativeSha256 = "d".repeat(64); }, p => { p.nativeFrame.rawByteLength++; }, p => { p.nativeFrame.presentationTime.numerator = "1"; }, p => { p.nativeFrame.orientation.autoRotation = true; }, p => { p.extra = true; }]) { const wrong = structuredClone(r); change(wrong); assert.throws(() => parsePixelDomainReport(wrong)); }
});
test("constant component retains valid zero energy and undefined autocorrelation", () => {
  const r = pixelReport(); r.metrics.summary = { minimum: 42, maximum: 42, mean: 42, variance: 0 };
  for (const e of Object.values(r.metrics.energy)) Object.assign(e, { sumSquaredDifference: "0", meanSquaredDifference: 0, normalizedMeanSquaredDifference: 0 });
  Object.assign(r.metrics.autocorrelation, { status: "NOT_APPLICABLE", reason: "Selected component has zero variance." }); for (const l of r.metrics.autocorrelation.lags) l.horizontal.value = l.vertical.value = null;
  assert.equal(parsePixelDomainReport(r).metrics.autocorrelation.lags[0].horizontal.value, null);
  r.metrics.autocorrelation.lags[0].horizontal.value = 0; assert.throws(() => parsePixelDomainReport(r), /must remain null/);
});
test("known 16-bit native frame is retained as NOT_APPLICABLE without converted metrics", () => {
  const r = pixelReport(); Object.assign(r, { applicability: "NOT_APPLICABLE", reason: "Only native 8-bit components are supported.", metrics: null, analysisPlane: null });
  Object.assign(r.nativeFrame, { nativePixelFormat: "gray16le", bitDepth: 16, rawByteLength: 512, conversionPath: ["software decode", "native gray16le raw planes; no autorotation/no resize"] });
  assert.equal(parsePixelDomainReport(r).analysisPlane, null); r.applicability = "APPLICABLE"; r.reason = null; assert.throws(() => parsePixelDomainReport(r));
});
test("comparison guards method/decoder/component/color domains and makes no processing attribution", () => {
  const a = pixelReport(), b = structuredClone(a); b.input.sha256 = "e".repeat(64);
  const compared = comparePixelDomainReports(a, b); assert.equal(compared.comparable, true); assert.equal(compared.sameInputBytes, false); assert.equal(compared.rows.length, 14);
  b.nativeFrame.streamColorDeclarations = Object.fromEntries(Object.entries(b.nativeFrame.streamColorDeclarations).reverse()); assert.equal(comparePixelDomainReports(a, b).comparable, true, "JSON property order does not change the measurement domain");
  for (const change of [r => { r.methodSourceSha256 = "f".repeat(64); }, r => { r.nativeFrame.decoderBuild = "f".repeat(64); }, r => { r.nativeFrame.streamColorDeclarations.color_range = "tv"; }, r => { r.analysisPlane.component = "red"; }]) { const wrong = structuredClone(b); change(wrong); assert.equal(comparePixelDomainReports(a, wrong).comparable, false); }
});
test("binding rejects source and selected stream/ordinal substitution before sealing", () => {
  const v = pixelView(); assert.doesNotThrow(() => assertPixelReportBinding(v.specification, v.report));
  for (const change of [r => { r.input.sha256 = "e".repeat(64); }, r => { r.input.byteLength++; }, r => { r.nativeFrame.decodedOrdinal++; }, r => { r.nativeFrame.streamIndex++; }]) { const r = structuredClone(v.report); change(r); assert.throws(() => assertPixelReportBinding(v.specification, r)); }
});
