import "server-only";

import { inspectClip, type ClipMetrics } from "@/lib/qa/telemetry";
import type {
  GenerationReceiptMeasurement,
  JsonValue,
} from "@/lib/receipts/types";

/**
 * THE SEMANTIC PASS AFTER AN LTX RUN: the clip's motion profile, on the CPU.
 *
 * Until 2026-12-06 the pass also recorded `identityProfile`
 * (`insightface-sampled-clip-identity@1`) and `compositionProfile`
 * (`insightface-sampled-composition@1`). Both ran InsightFace's buffalo_l face models, which the owner removed from the
 * Studio that day (docs/MEASURED_REFERENCE.md §8dz). Receipts recorded before then keep those two measurements and every
 * reader still reads them (`lib/projects/shot-take-reading-server.ts`, `readTake`); new Runs record motion only, and
 * their face-size and identity readings are unmeasured. A character's likeness is judged by the
 * artist, who opens the takes.
 */
export interface LtxReferenceSemanticInstrumentDependencies {
  inspectMotion(clipPath: string): Promise<ClipMetrics>;
}

export interface LtxReferenceSemanticMeasurementResult {
  state: "complete" | "failed";
  measurements: GenerationReceiptMeasurement[];
  reason: string | null;
}

const DEFAULT_DEPENDENCIES: LtxReferenceSemanticInstrumentDependencies = {
  inspectMotion: inspectClip,
};

const MOTION_INSTRUMENT = {
  id: "opencv-frame-difference-profile",
  version: "1",
} as const;

const MOTION_VISIBILITY: Record<string, JsonValue> = {
  advisory: true,
  centerCropMotionMean:
    "Mean frame difference in the center 40% crop; it is not a detected-face measurement.",
  thresholds:
    "No universal pass threshold is asserted; content, camera motion, cuts, and compression affect every value.",
};

function failureMessage(error: unknown): string {
  const message = error instanceof Error && error.message.trim()
    ? error.message.trim()
    : typeof error === "string" && error.trim()
      ? error.trim()
      : "Unknown instrument failure.";
  // Receipt failures are durable evidence, not an unbounded stderr sink.
  return message.slice(0, 2_000);
}

/**
 * Run the CPU instrument. Its numbers are observations for a human review, never an automatic verdict, retake gate,
 * or mutation.
 */
export async function inspectLtxReferenceSemanticMeasurements(
  input: { clipPath: string },
  dependencyOverrides: Partial<LtxReferenceSemanticInstrumentDependencies> = {},
): Promise<LtxReferenceSemanticMeasurementResult> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...dependencyOverrides };
  try {
    const motion = await dependencies.inspectMotion(input.clipPath);
    return {
      state: "complete",
      reason: null,
      measurements: [{
        instrument: MOTION_INSTRUMENT,
        name: "motionProfile",
        value: {
          status: "complete",
          frames: motion.frames,
          fps: motion.fps,
          seconds: motion.seconds,
          width: motion.width,
          height: motion.height,
          motionMean: motion.motionMean,
          centerCropMotionMean: motion.faceMotionMean,
          perSecondMotion: motion.perSecondMotion,
          deadSeconds: motion.deadSeconds,
          maxJumps: motion.maxJumps,
          colorSpread: motion.colorSpread,
          colorJumpMax: motion.colorJumpMax,
        },
        visibilityLimits: MOTION_VISIBILITY,
      }],
    };
  } catch (error) {
    const reason = failureMessage(error);
    return {
      state: "failed",
      reason: `motionProfile: ${reason}`,
      measurements: [{
        instrument: MOTION_INSTRUMENT,
        name: "motionProfile",
        value: { status: "failed", reason },
        visibilityLimits: { ...MOTION_VISIBILITY, observation: "unavailable" },
      }],
    };
  }
}
