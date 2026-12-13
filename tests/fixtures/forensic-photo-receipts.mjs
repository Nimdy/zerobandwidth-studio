/** Sealed photo-normalization receipts through the store's own adoption and sealing, for the reconstruction tests
 * (tests/forensics-photo-reconstruction.test.mjs, tests/forensics-scene-source.test.mjs). No image is decoded. */
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { PHOTO_NORMALIZATION_POLICY, PHOTO_PRIOR_LABEL } from "@/lib/forensics/photo-normalization-types";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";

export const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export const application = { buildSha: forensicHash({ fixture: true }), buildIdentity: { fixture: true }, hostQualification: { fixture: true } };
export const revision = id => ({ id, version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) });

/** A sealed experiment with the given outputs, through the store's own adoption and sealing. */
export async function sealed(caseId, analyzerId, { inputs, parameters, evidenceId, parents }, files) {
  const now = new Date().toISOString(), analyzer = revision(analyzerId), resources = forensicAnalyzerResources(analyzerId);
  // A GPU analyzer (the governed reconstruction) is frozen under the v2 schema, which carries its GPU profile.
  const base = { schema: resources.gpu ? "forensic-experiment/v2" : "forensic-experiment/v1", id: randomUUID(), caseId, inputs, analyzer, parameters, parametersSha256: forensicHash(parameters), resources, createdAt: now };
  const spec = store.createExperimentSpec({ ...base, specSha256: forensicHash(base) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: spec.id, caseId, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, "queued", "running");
  const scratch = await createAttemptScratch(attempt.id), outputs = {};
  for (const [name, role, make] of files) {
    const bytes = typeof make === "function" ? make(outputs) : make;
    await writeFile(path.join(scratch.outputs, name), bytes);
    outputs[name] = await store.adoptDerivedArtifact({ caseId, evidenceId, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents, role, expected: { sha256: hash(bytes), byteLength: bytes.length } }, name);
  }
  const receipt = await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: inputs.map(i => i.artifact), analyzer, environmentSha256: analyzer.environmentSha256,
    execution: { fixture: true }, outputs: Object.values(outputs), findings: [], limitations: ["Synthetic sealed contract fixture; no image decoded."], completion: "complete", sealedAt: now }, undefined, { status: "succeeded", details: {} });
  return { receipt, spec: store.readExperimentSpec(spec.id), attempt, outputs };
}

/** A normalization record in the exact shape forensics-server/photo_normalization.py writes. */
export function normalizationRecord(evidence, png, planes, { width = 32, height = 24, prior = "unknown", tamper } = {}) {
  const record = {
    schema: "forensic-photo-normalization/v1", method: "photo-normalization/v1", policy: { ...PHOTO_NORMALIZATION_POLICY },
    source: { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength, container: "jpeg", storedWidth: height, storedHeight: width,
      unchangedCheck: { sha256BeforeDecode: evidence.original.sha256, sha256AfterOutputs: evidence.original.sha256, equalToAcquired: true }, role: "encoded-original; never modified or replaced as evidence" },
    operations: [
      { index: 4, operation: "encode", output: { basename: "normalized.png", sha256: png.sha256, byteLength: png.byteLength } },
      { index: 5, operation: "png-decode", input: { basename: "normalized.png", sha256: png.sha256 }, output: { basename: "normalized-rgb24.raw", sha256: planes.sha256, byteLength: planes.byteLength } },
    ],
    outputs: { png: { basename: "normalized.png", sha256: png.sha256, byteLength: png.byteLength, role: "display-proxy" }, planes: { basename: "normalized-rgb24.raw", sha256: planes.sha256, byteLength: planes.byteLength, role: "other", pixelFormat: "rgb24" } },
    frame: { sourceEvidenceId: evidence.id, streamIndex: 0, decodedOrdinal: 0, pts: "0", timeBaseNumerator: "1", timeBaseDenominator: "1", nativePixelFormat: "rgb24", bitDepth: 8, width, height,
      basename: "normalized-rgb24.raw", outputSha256: planes.sha256, decoderBuild: "d".repeat(64), conversionPath: ["derived: photo-normalization/v1, not a native decode", "EXIF orientation 6 applied"],
      statistics: { laplacianVariance: 40 }, displayProxy: { basename: "normalized.png", sha256: png.sha256, conversion: ["the normalized PNG derivative itself"], analysisSource: true } },
    intrinsicsPrior: prior === "unknown" ? { status: "unknown", label: PHOTO_PRIOR_LABEL, reason: "No FocalLengthIn35mmFormat is declared." }
      : { status: "declared-metadata-prior", label: PHOTO_PRIOR_LABEL, model: "PINHOLE", params: [30, 30, width / 2, height / 2] },
  };
  tamper?.(record);
  return Buffer.from(JSON.stringify(record));
}

export async function photoReceipt(caseId, options = {}) {
  const evidence = await store.acquireEvidence({ caseId, originalFilename: "photo.jpg", declaredMime: "image/jpeg", sourceMethod: "upload", ...application }, (async function* () { yield Buffer.from(`\xff\xd8\xff${randomUUID()}`); })());
  const inputs = [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }];
  const result = await sealed(caseId, "photo-normalization", { inputs, parameters: { ...PHOTO_NORMALIZATION_POLICY }, evidenceId: evidence.id, parents: [evidence.original] }, [
    ["normalized.png", "display-proxy", Buffer.from(`png fixture ${randomUUID()}`)],
    // `options.distinctPlanes`: a held-back photograph must differ from every mapper input in its decoded planes too.
    ["normalized-rgb24.raw", "other", options.distinctPlanes ? Buffer.concat([Buffer.from(randomUUID()), Buffer.alloc(32 * 24 * 3 - 36, 91)]) : Buffer.alloc(32 * 24 * 3, 91)],
    ["normalization.json", "analysis-report", outputs => normalizationRecord(evidence, outputs["normalized.png"], outputs["normalized-rgb24.raw"], options)],
  ]);
  return { ...result, evidence };
}
