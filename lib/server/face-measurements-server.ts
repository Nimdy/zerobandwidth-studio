import "server-only";
import type { FaceMeasurementRequest, FaceMeasurements } from "@/lib/server/face-measurements";

/** Why every CPU face measurement is unavailable since 2026-12-06. */
export const FACE_MEASUREMENT_REMOVED =
  "Face measurement was removed from the Studio on 2026-12-06 with InsightFace, the face model it ran on; nothing was measured.";

/**
 * RETIRED PRODUCER (2026-12-06, docs/MEASURED_REFERENCE.md §8dz).
 *
 * This seam ran `lib/server/face_instrument.py` (InsightFace buffalo_l detection and 3D landmarks) on the CPU for the
 * Lab's early face observations. The owner removed InsightFace from the Studio, so it now answers every request with
 * the existing `unavailable` outcome and launches nothing: an observation that asks is recorded unavailable with this
 * reason, exactly as a missing model cache was before, and never as a frame with no face. The record format
 * (`lib/server/face-measurements.ts`) stays, because observations recorded before then are still read.
 */
export async function readCpuFaceMeasurements(_input: Pick<FaceMeasurementRequest, "source" | "frames">, _options: {
  signal?: AbortSignal;
  modelDir?: string;
  expectedCodeSha256?: string;
  cpuOwnership?: "prism-preview";
  execute?: unknown;
  readFile?: unknown;
} = {}): Promise<{
  status: "available";
  measurement: FaceMeasurements;
} | {
  status: "unavailable";
  reason: string;
}> {
  return { status: "unavailable", reason: FACE_MEASUREMENT_REMOVED };
}
