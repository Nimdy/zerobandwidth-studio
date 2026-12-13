import {
  GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
  GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
  type GenerationReceiptInitialEvidence,
  type GenerationReceiptMeasurementsPayload,
  type GenerationReceiptArtifactPresentPayloadV2,
  type GenerationReceiptJsonObject,
  type JsonValue,
} from "@/lib/receipts/types";
import type {
  MotionPolishOutputArtifact,
  MotionPolishPreview,
  MotionPolishSourceArtifact,
} from "@/lib/projects/types";

export const MOTION_POLISH_EVIDENCE_EPOCH =
  "motion-polish-receipt-v1:2026-07-15" as const;

/**
 * This operation is intentionally narrow. It is neither neural restoration
 * nor spatial upscaling: ffmpeg creates motion-compensated in-between frames,
 * applies a light unsharp filter, encodes H.264, and stream-copies audio.
 */
export const MOTION_POLISH_RECIPE = Object.freeze({
  id: "motion-polish",
  revisionId: "motion-polish-v1:minterpolate-aobmc-bidir+unsharp-0.4+x264-crf17+audio-copy",
  videoFilter:
    "minterpolate:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1;unsharp=5:5:0.4",
  videoCodec: "libx264",
  videoCrf: 17,
  audioPolicy: "stream-copy",
} as const);

export interface MotionPolishMediaValidation {
  source: {
    durationSeconds: number;
    width: number;
    height: number;
    fps: number;
    audioSha256: string | null;
  };
  output: {
    durationSeconds: number;
    width: number;
    height: number;
    fps: number;
    audioSha256: string | null;
  };
  durationToleranceSeconds: number;
  passed: true;
}

export function assertMotionPolishMediaValidation(input: {
  source: MotionPolishMediaValidation["source"];
  output: MotionPolishMediaValidation["output"];
  targetFps: number;
}): MotionPolishMediaValidation {
  const durationToleranceSeconds = Math.max(0.08, 2 / input.targetFps);
  if (
    input.source.width !== input.output.width
    || input.source.height !== input.output.height
  ) {
    throw new Error(
      `Motion Polish changed raster from ${input.source.width}x${input.source.height} to ${input.output.width}x${input.output.height}.`,
    );
  }
  if (Math.abs(input.source.durationSeconds - input.output.durationSeconds) > durationToleranceSeconds) {
    throw new Error(
      `Motion Polish changed duration from ${input.source.durationSeconds.toFixed(3)}s to ${input.output.durationSeconds.toFixed(3)}s.`,
    );
  }
  if (Math.abs(input.output.fps - input.targetFps) > 0.05) {
    throw new Error(
      `Motion Polish output is ${input.output.fps.toFixed(3)}fps, expected ${input.targetFps}fps.`,
    );
  }
  if (input.source.audioSha256 !== input.output.audioSha256) {
    throw new Error("Motion Polish did not preserve the decoded audio stream exactly.");
  }
  return {
    source: input.source,
    output: input.output,
    durationToleranceSeconds,
    passed: true,
  };
}

function artifactLocator(
  ref: MotionPolishSourceArtifact["ref"],
): GenerationReceiptJsonObject {
  return {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  };
}

function sourceArtifactPayload(
  source: MotionPolishSourceArtifact,
): GenerationReceiptArtifactPresentPayloadV2 {
  return {
    contractVersion: GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
    bindingId: "input:source-clip:0",
    role: "source-clip",
    ordinal: 0,
    mediaKind: "video",
    artifactId: `sha256:${source.sha256}`,
    sha256: source.sha256,
    byteLength: source.byteLength,
    locator: artifactLocator(source.ref),
    producer: source.receiptBinding
      ? {
          state: "present",
          runId: source.receiptBinding.runId,
          bindingId: source.receiptBinding.bindingId,
        }
      : {
          state: "missing",
          reason: source.runId
            ? "The source Run has no uniquely matching output-artifact receipt binding."
            : "The source clip predates durable Run ownership.",
        },
    derivedFrom: {
      state: "not-applicable",
      reason: "This Run consumes the exact source bytes; their earlier derivation belongs to the producer Run.",
    },
  };
}

export function createMotionPolishInitialReceiptEvidence(input: {
  runId: string;
  projectId: string;
  shotId: string;
  source: MotionPolishSourceArtifact;
  targetFps: number;
}): {
  evidenceEpoch: typeof MOTION_POLISH_EVIDENCE_EPOCH;
  evidence: GenerationReceiptInitialEvidence;
} {
  return {
    evidenceEpoch: MOTION_POLISH_EVIDENCE_EPOCH,
    evidence: {
      intent: {
        state: "present",
        payload: {
          contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
          operation: MOTION_POLISH_RECIPE.id,
          recipeRevisionId: MOTION_POLISH_RECIPE.revisionId,
          projectId: input.projectId,
          shotId: input.shotId,
          targetFps: input.targetFps,
          sourceArtifactId: `sha256:${input.source.sha256}`,
        },
      },
      "workflow-package": {
        state: "not-applicable",
        payload: {
          reason: "Motion Polish is a deterministic local ffmpeg derivative, not a ComfyUI Workflow Package.",
        },
      },
      "declared-bindings": {
        state: "not-applicable",
        payload: {
          reason: "The operation has no queue-time graph slots; exact source and target fps are recorded in intent.",
        },
      },
      "submitted-graph": {
        state: "not-applicable",
        payload: { reason: "No graph crosses the ComfyUI queue boundary." },
      },
      "executed-graph": {
        state: "not-applicable",
        payload: { reason: "No ComfyUI graph executes for Motion Polish." },
      },
      "input-artifact": {
        state: "present",
        payload: sourceArtifactPayload(input.source),
      },
      "output-artifact": { state: "not-run", payload: null },
      measurements: { state: "not-run", payload: null },
      "human-verdict": { state: "not-run", payload: null },
    },
  };
}

export function createMotionPolishTerminalEvidence(input: {
  runId: string;
  source: MotionPolishSourceArtifact;
  output: MotionPolishOutputArtifact;
  validation?: MotionPolishMediaValidation;
}): {
  outputArtifact: GenerationReceiptArtifactPresentPayloadV2;
  measurements: GenerationReceiptMeasurementsPayload;
} {
  const outputArtifact: GenerationReceiptArtifactPresentPayloadV2 = {
    contractVersion: GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
    bindingId: "output:motion-polished-clip:0",
    role: "motion-polished-clip",
    ordinal: 0,
    mediaKind: "video",
    artifactId: `sha256:${input.output.sha256}`,
    sha256: input.output.sha256,
    byteLength: input.output.byteLength,
    locator: artifactLocator(input.output.ref),
    producer: {
      state: "present",
      runId: input.runId,
      bindingId: "output:motion-polished-clip:0",
    },
    derivedFrom: {
      state: "present",
      artifacts: [
        {
          runId: input.runId,
          bindingId: "input:source-clip:0",
          artifactId: `sha256:${input.source.sha256}`,
        },
      ],
    },
  };
  const value: JsonValue = input.validation
    ? (input.validation as unknown as JsonValue)
    : {
        output: {
          durationSeconds: input.output.durationSeconds,
          width: input.output.width,
          height: input.output.height,
          fps: input.output.fps,
          audioSha256: input.output.audioSha256,
        },
      };
  return {
    outputArtifact,
    measurements: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactSha256: input.output.sha256,
      measurements: [
        {
          instrument: { id: "motion-polish-media-integrity", version: "1" },
          name: "mediaIntegrity",
          value,
          visibilityLimits: null,
        },
      ],
    },
  };
}

export function createMotionPolishPreviewRecord(input: {
  runId: string;
  source: MotionPolishSourceArtifact;
  output: MotionPolishOutputArtifact;
  createdAt: string;
}): MotionPolishPreview {
  return {
    kind: "motion-polish-v1",
    runId: input.runId,
    recipeRevisionId: MOTION_POLISH_RECIPE.revisionId,
    source: input.source,
    output: input.output,
    ref: input.output.ref,
    fps: input.output.fps,
    createdAt: input.createdAt,
  };
}

export function isReceiptedMotionPolishPreview(
  value: unknown,
): value is MotionPolishPreview {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<MotionPolishPreview>;
  return candidate.kind === "motion-polish-v1"
    && typeof candidate.runId === "string"
    && candidate.runId.length > 0
    && candidate.recipeRevisionId === MOTION_POLISH_RECIPE.revisionId
    && !!candidate.source
    && typeof candidate.source.sha256 === "string"
    && !!candidate.output
    && typeof candidate.output.sha256 === "string"
    && !!candidate.ref
    && typeof candidate.fps === "number"
    && typeof candidate.createdAt === "string";
}
