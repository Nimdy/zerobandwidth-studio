import "server-only";
import { parseTinyCpuPreview, type TinyCpuPreview, type VerifiedPrismTinyInput } from "@/lib/lab/lab-prism-tiny-decoder-server";
import { readCpuFaceMeasurements } from "@/lib/server/face-measurements-server";
import type { FaceMeasurementRequest } from "@/lib/server/face-measurements";

/** Internal measurement-only seam. The existing preview/receipt owner must supply
 * exact accepted package/graph authority; no UI field or unverified RGB can call it. */
export async function measureVerifiedPrismTinyFaces(input: VerifiedPrismTinyInput, rawPreview: TinyCpuPreview, authority: {
  packageId: string; revisionId: string; submittedGraphSha256: string;
}, options: Parameters<typeof readCpuFaceMeasurements>[1] = {}) {
  const preview = parseTinyCpuPreview(rawPreview, input);
  if (!/^[a-z][a-z0-9-]+$/.test(authority.packageId) || !authority.revisionId.startsWith(`${authority.packageId}@sha256:`)
    || !/^[a-f0-9]{64}$/.test(authority.revisionId.slice(`${authority.packageId}@sha256:`.length)) || !/^[a-f0-9]{64}$/.test(authority.submittedGraphSha256)) throw new Error("Missing exact accepted Prism authority.");
  const source: FaceMeasurementRequest["source"] = {
    kind: "verified-prism-stage1-tiny", runId: input.runId, promptId: input.promptId,
    ...authority, callbackIndex: input.callbackIndex, samplerStep: input.callbackIndex + 1,
    tensorSha256: input.tap.sha256, packSha256: input.tap.packSha256, indexSha256: input.tap.indexSha256,
    tinyManifestSha256: preview.manifestSha256, tinyWeightsSha256: preview.weightsSha256,
    tinyRuntime: { ...preview.runtime }, temporal: preview.temporal,
  };
  return readCpuFaceMeasurements({ source, frames: preview.frames.map((frame, index) => ({ frame: [0,60,120][index] as 0 | 60 | 120, sha256: frame.sha256, png: frame.png })) }, options);
}
