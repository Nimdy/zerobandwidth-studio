/** Real isolated store/adoption/seals, synthetic reports and command records.
 * This fixture is NOT native execution or independent physical capture data. */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { validateJpegOutputs } from "@/lib/forensics/jpeg-read-server";
import { validatePixelOutputs } from "@/lib/forensics/pixel-read-server";
import { CAPTURE_RESIDUAL_POLICY, CAPTURE_RESIDUAL_LIMITS, CAPTURE_RESIDUAL_INFERENCES, CAPTURE_RESIDUAL_SCIENTIFIC_STATUS, captureResidualRational } from "@/lib/forensics/capture-residual-types";
import { jpegReport } from "./jpeg-structure-contract.mjs";
import { pixelReport, pixelRaw } from "./pixel-domain-contract.mjs";

export const captureCpu = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const context = { buildSha: forensicHash({ fixture: "F8.1 synthetic closed parent contract" }), buildIdentity: { fixture: "F8.1 synthetic closed parent contract" }, hostQualification: { fixture: true } };
export async function adoptedCaptureParents({ jpegChange, pixelChange, completion = "complete", executionChange } = {}) {
  const caseRecord = store.createForensicCase({ title: "F8.1 synthetic contract; no physical captures" });
  const groups = [];
  for (let index = 0; index < 2; index++) {
    const evidence = await store.acquireEvidence({ caseId: caseRecord.id, originalFilename: `synthetic-${index}.jpg`, declaredMime: "image/jpeg", sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(145, index + 42); })());
    const raw = pixelRaw(), views = {};
    for (const analyzerId of ["jpeg-structure", "pixel-domain"]) {
      const createdAt = new Date().toISOString(), revision = { id: analyzerId, version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) };
      const parameters = analyzerId === "jpeg-structure" ? { version: "jpeg-structure/v1" } : { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] };
      const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: caseRecord.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters, parametersSha256: forensicHash(parameters), resources: { ...captureCpu }, createdAt };
      const specification = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
      const admitted = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: caseRecord.id, experimentId: specification.id, jobId: randomUUID(), status: "queued", createdAt, updatedAt: createdAt, details: {} });
      store.transitionAttempt(admitted.id, "queued", "running");
      const report = analyzerId === "jpeg-structure" ? jpegReport() : pixelReport();
      report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength };
      if (analyzerId === "jpeg-structure") { report.frame.width = 16; report.frame.height = 16; report.trailingBytes = 0; jpegChange?.(report, index); }
      else { report.nativeFrame.sourceEvidenceId = evidence.id; report.sourceEncoding = { formatName: "jpeg_pipe", codecName: "mjpeg", codecLongName: "Motion JPEG", pixelFormatDeclaration: "gray", bitsPerRawSampleDeclaration: "8" }; pixelChange?.(report, index); }
      const scratch = await createAttemptScratch(admitted.id), outputs = [];
      async function adopt(name, bytes, role) {
        await writeFile(path.join(scratch.outputs, name), bytes);
        const a = await store.adoptDerivedArtifact({ caseId: caseRecord.id, evidenceId: evidence.id, experimentId: specification.id, attemptId: admitted.id, analyzer: revision, parametersSha256: specification.parametersSha256, parents: [evidence.original], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
        outputs.push(a); return a;
      }
      const reportArtifact = await adopt("report.json", Buffer.from(JSON.stringify(report)), "analysis-report");
      const nativeArtifact = analyzerId === "pixel-domain" ? await adopt("frame-000.raw", raw, "native-decoded") : null;
      const execution = { service: { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: null, resources: { ...captureCpu }, commands: analyzerId === "pixel-domain" ? [
        { tool: "ffprobe", returnCode: 0, executableSha256: "5".repeat(64) },
        { tool: "ffmpeg", returnCode: 0, executableSha256: report.nativeFrame.decoderBuild },
        { tool: "pixel_domain", returnCode: 0, executableSha256: "7".repeat(64), versionOutput: "pixel-domain/v1; owned stdlib-only native-component diagnostics" },
      ] : [{ tool: "jpeg_structure", returnCode: 0 }] } };
      executionChange?.(execution, index, analyzerId);
      if (analyzerId === "jpeg-structure") await validateJpegOutputs(specification, admitted.id, outputs); else await validatePixelOutputs(specification, admitted.id, outputs);
      const receipt = await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: admitted.id, caseId: caseRecord.id, experimentId: specification.id, attemptId: admitted.id, specSha256: specification.specSha256, inputs: [evidence.original], analyzer: revision, environmentSha256: revision.environmentSha256, execution, outputs, findings: [], limitations: ["Synthetic contract fixture; no native or physical-capture claim."], completion, sealedAt: createdAt }, undefined, { status: completion === "failed" ? "failed" : "succeeded", details: {} });
      views[analyzerId === "jpeg-structure" ? "jpeg" : "pixel"] = { specification, receipt, report, reportArtifact, nativeArtifact, evidence };
    }
    groups.push(views);
  }
  return { caseRecord, groups, receiptIds: groups.flatMap(s => [s.jpeg.receipt.id, s.pixel.receipt.id]), policy: { ...CAPTURE_RESIDUAL_POLICY } };
}

/** Independent closed-form checkerboard expectations, not a call to the native
 * residual implementation. For a checkerboard r alternates -1020/+1020. */
export function captureReportFromResolved(fixture, resolved, { inverse = false } = {}) {
  const n = 14 * 14, N = BigInt(n), q = N * BigInt(1020) ** BigInt(2), qab = inverse ? -q : q;
  const sources = resolved.parameters.sources.map((s, i) => {
    const identity = p => Object.fromEntries(["receiptId", "receiptSha256", "specId", "specSha256", "reportArtifact"].map(k => [k, p[k]]));
    return { evidenceId: s.evidenceId, sourceArtifact: fixture.groups[i].pixel.evidence.original, jpeg: identity(s.jpeg), pixel: identity(s.pixel), jpegReport: structuredClone(fixture.groups[i].jpeg.report), pixelReport: structuredClone(fixture.groups[i].pixel.report), nativeArtifact: s.nativeArtifact };
  });
  const f = sources[0].pixelReport.nativeFrame;
  return { schema: "forensic-capture-residual/v1", method: "capture-residual-repeatability/v1", methodSourceSha256: "6".repeat(64), applicability: "APPLICABLE", reason: null, scientificStatus: CAPTURE_RESIDUAL_SCIENTIFIC_STATUS, inputKind: "CONTROLLED_DEMONSTRATION", sources,
    domain: { nativePixelFormat: "gray", component: "gray", width: 16, height: 16, bitDepth: 8, coordinates: sources[0].pixelReport.analysisPlane.coordinates, decoderBuild: f.decoderBuild, colorDeclarations: structuredClone(f.streamColorDeclarations), orientation: structuredClone(f.orientation) },
    coverage: { fullSampleCount: 256, measuredSampleCount: n, unavailableBorderSampleCount: 256 - n, border: "unavailable-one-pixel;no-padding", outsideRaster: "uninspected" },
    measurements: { N: n, SA: "0", SB: "0", QA: String(q), QB: String(q), QAB: String(qab), QD: String(q + q - BigInt(2) * qab), varianceA: captureResidualRational(q, BigInt(81) * N), varianceB: captureResidualRational(q, BigInt(81) * N), covariance: captureResidualRational(qab, BigInt(81) * N), halfDifferenceEnergy: captureResidualRational(q - qab, BigInt(81) * N), endpointCountsA: { zero: 128, max: 128 }, endpointCountsB: { zero: 128, max: 128 }, repeatabilityInterpretation: "UNAVAILABLE — PHYSICAL REFERENCE COHORT MISSING" },
    inferences: { ...CAPTURE_RESIDUAL_INFERENCES }, limits: { ...CAPTURE_RESIDUAL_LIMITS }, limitations: ["Synthetic closed-form checkerboard control. This supplies no physical capture evidence or camera attribution."] };
}
