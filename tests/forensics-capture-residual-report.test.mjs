import test from "node:test";
import assert from "node:assert/strict";
import { parseCaptureResidualReport, captureResidualRational } from "@/lib/forensics/capture-residual-types";
import { resolveCaptureResidualInputs } from "@/lib/forensics/capture-residual-inputs";
import { adoptedCaptureParents, captureReportFromResolved } from "./fixtures/capture-residual-adopted.mjs";
async function report(options) { const f = await adoptedCaptureParents(), r = await resolveCaptureResidualInputs(f.caseRecord.id, f.receiptIds, f.policy); return captureReportFromResolved(f, r, options); }
test("F8.1 verifies closed-form residual covariance and exact difference energy without float rounding", async () => {
  const r = parseCaptureResidualReport(await report()); assert.deepEqual(r.measurements.varianceA, { numerator: "115600", denominator: "9" }); assert.deepEqual(r.measurements.covariance, r.measurements.varianceA); assert.deepEqual(r.measurements.halfDifferenceEnergy, { numerator: "0", denominator: "1" }); assert.equal(r.coverage.unavailableBorderSampleCount, 60);
  const inverse = parseCaptureResidualReport(await report({ inverse: true })); assert.deepEqual(inverse.measurements.covariance, { numerator: "-115600", denominator: "9" }); assert.deepEqual(inverse.measurements.halfDifferenceEnergy, { numerator: "231200", denominator: "9" });
  assert.deepEqual(captureResidualRational(BigInt("100000000000000000000000000003"), BigInt("9")), { numerator: "100000000000000000000000000003", denominator: "9" });
});
test("F8.1 report refuses changed formulas, unsupported scientific claims and unavailable pixels promoted to zero", async () => {
  const valid = await report();
  for (const change of [r => { r.measurements.QAB = "0"; }, r => { r.measurements.SA = "-0"; }, r => { r.measurements.covariance.denominator = "81"; }, r => { r.measurements.QD = "1"; }, r => { r.coverage.unavailableBorderSampleCount = 0; }, r => { r.measurements.N = 256; }, r => { r.measurements.endpointCountsA.max = 256; }, r => { r.scientificStatus = "QUALIFIED"; }, r => { r.inferences.deviceAttribution = "SAME_DEVICE"; }, r => { r.inputKind = "PHYSICAL_CAPTURE"; }, r => { r.threshold = 0; }, r => { r.domain.component = "red"; }, r => { r.sources[1].pixelReport.nativeFrame.streamColorDeclarations.color_range = "pc"; }, r => { r.sources[1].jpegReport.trailingBytes = 1; r.sources[1].jpegReport.input.byteLength++; }]) { const r = structuredClone(valid); change(r); assert.throws(() => parseCaptureResidualReport(r)); }
});
test("F8.1 zero residual variation retains exact valid zero measurements and unavailable interpretation", async () => {
  const r = await report(); for (const key of ["SA", "SB", "QA", "QB", "QAB", "QD"]) r.measurements[key] = "0"; for (const key of ["varianceA", "varianceB", "covariance", "halfDifferenceEnergy"]) r.measurements[key] = { numerator: "0", denominator: "1" }; r.measurements.repeatabilityInterpretation = "UNAVAILABLE — ZERO RESIDUAL VARIANCE";
  assert.equal(parseCaptureResidualReport(r).scientificStatus, "NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING"); const wrong = structuredClone(r); wrong.measurements.repeatabilityInterpretation = "AVAILABLE"; assert.throws(() => parseCaptureResidualReport(wrong));
});
