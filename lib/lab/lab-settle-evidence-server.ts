import {recordLabPrismAttention,isAttentionPackageRevision} from "./lab-prism-attention-server";
import "server-only";

import { refToPath } from "@/lib/comfy/ffmpeg";
import { isLabPrismPackageId } from "@/lib/comfy/ltx25-lab-prism-packages";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";
import type { WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION, type JsonValue } from "@/lib/receipts/types";
import { decodedMediaDigest } from "@/lib/lab/lab-decoded-planes-server";
import { LAB_PRISM_TAPS_EVENT_KEY, LAB_PRISM_TAPS_INSTRUMENT, labPrismTapsLimits, readLabPrismTaps } from "@/lib/lab/lab-prism-taps-server";

/**
 * WHAT A LAB TAKE'S RECEIPT LEARNS AT SETTLE (2026-09-27, Visualize v2 C4 and
 * the Prism's adoption).
 *
 * Called by the Lab adapter's `adopt`, after the worker has sealed the output
 * artifact in the receipt and before the Run is stamped settled, so a Run that
 * reads `succeeded` already carries these:
 *
 *   measurements:lab-bench:v1       every image-to-video and text-to-video take:
 *                                   the decoded-planes digest of its video and
 *                                   the decoded digest of its audio
 *                                   (lib/lab/lab-decoded-planes-server.ts)
 *   measurements:cockpit-taps:v1    a Prism package's take: every tap and arm
 *                                   tensor file, re-hashed
 *                                   (lib/lab/lab-prism-taps-server.ts)
 *
 * Tool windows (Video to Video, Upscale) are not digested: each is an
 * intermediate its chain joins into a master, and a decode per window would
 * hold the card's lease for nothing.
 *
 * BEST-EFFORT AND NEVER THROWS. This is evidence about a take that already
 * exists; it must not decide whether the take is adopted. A decode that fails
 * is recorded as a failed measurement with its reason; anything that cannot
 * even be recorded (an idempotency conflict on a replay whose files changed
 * in between, a receipt that is not available) is returned in `skipped` and
 * the Run settles regardless. Every event key is semantic and every payload
 * deterministic, so a crash replay of adoption appends nothing new.
 *
 * Both measurements are bound to the output SHA the RECEIPT holds, and only
 * when the file on disk still hashes to it.
 */

export const LAB_BENCH_EVENT_KEY = "measurements:lab-bench:v1" as const;
export const LAB_BENCH_FAILURE_EVENT_KEY = "measurements:lab-bench:v1:failed" as const;
export const LAB_PRISM_TAPS_FAILURE_EVENT_KEY = "measurements:cockpit-taps:v1:failed" as const;
export const DECODED_PLANES_INSTRUMENT = Object.freeze({ id: "decoded-planes-sha256", version: "1" });
export const DECODED_AUDIO_INSTRUMENT = Object.freeze({ id: "decoded-audio-sha256", version: "1" });

/** The Lab modes whose Runs are takes (the others make tool windows). */
const TAKE_MODES = new Set(["i2v", "t2v"]);

export interface LabSettleEvidenceDependencies {
  digest: typeof decodedMediaDigest;
  readTaps: typeof readLabPrismTaps;
  attention: typeof recordLabPrismAttention;
  identify: (ref: ComfyRef) => Promise<{ sha256: string; byteLength: number }>;
  receiptOutputSha256: (runId: string) => string | null;
  append: typeof appendGenerationReceiptEvidence;
}

function receiptOutputSha256(runId: string): string | null {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") return null;
  const present = receipt.artifacts.outputs.filter((binding) => binding.state === "present" && binding.identity);
  return present.length === 1 ? present[0].identity!.sha256 : null;
}

const DEFAULTS: LabSettleEvidenceDependencies = {
  digest: decodedMediaDigest,
  readTaps: readLabPrismTaps,
  attention: recordLabPrismAttention,
  identify: identifyLocalArtifact,
  receiptOutputSha256,
  append: appendGenerationReceiptEvidence,
};

export interface LabSettleEvidenceResult {
  readonly recorded: readonly string[];
  readonly skipped: readonly string[];
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function recordLabSettleEvidence(
  input: { readonly runId: string; readonly payload: WorkflowPackageJobPayload; readonly output: ComfyRef },
  overrides: Partial<LabSettleEvidenceDependencies> = {},
): Promise<LabSettleEvidenceResult> {
  const d = { ...DEFAULTS, ...overrides };
  const recorded: string[] = [];
  const skipped: string[] = [];
  try {
    const intent = input.payload.intent as { mode?: unknown };
    const packageId = input.payload.package.artifactId;
    const take = input.payload.output.mediaKind === "video" && typeof intent?.mode === "string" && TAKE_MODES.has(intent.mode);
    const prism = isLabPrismPackageId(packageId);
    if (!take && !prism) return { recorded, skipped };

    const artifactSha256 = d.receiptOutputSha256(input.runId);
    if (!artifactSha256) {
      skipped.push("the receipt holds no single present output to bind a measurement to");
      return { recorded, skipped };
    }
    let current;
    try {
      current = await d.identify(input.output);
    } catch (error) {
      skipped.push(`the output could not be re-read: ${message(error)}`);
      return { recorded, skipped };
    }
    if (current.sha256 !== artifactSha256) {
      skipped.push("the output on disk no longer hashes to the receipt's output SHA-256");
      return { recorded, skipped };
    }
    const append = (eventKey: string, state: "present" | "failed", payload: JsonValue): void => {
      try {
        d.append({ runId: input.runId, evidenceEpoch: input.payload.evidenceEpoch, eventKey, link: "measurements", state, payload });
        recorded.push(eventKey);
      } catch (error) {
        skipped.push(`${eventKey}: ${message(error)}`);
      }
    };

    if (take) {
      try {
        const digest = await d.digest(refToPath(input.output));
        append(LAB_BENCH_EVENT_KEY, "present", {
          contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
          artifactSha256,
          measurements: [
            {
              instrument: { ...DECODED_PLANES_INSTRUMENT },
              name: "decodedPlanesSha256",
              value: { ...digest.video, decoder: digest.decoder },
              visibilityLimits: {
                note: "SHA-256 over the first video stream decoded by ffmpeg to rawvideo in the decoder's own pixel format, one frame per decoded frame (-fps_mode passthrough). Equal digests are the same decoded planes; the container, its metadata and the encode settings are not in it. H.264 decoding is bit-exact, so digests from different decoder builds are comparable.",
              },
            },
            {
              instrument: { ...DECODED_AUDIO_INSTRUMENT },
              name: "decodedAudioSha256",
              value: digest.audio ? { ...digest.audio, decoder: digest.decoder } : null,
              visibilityLimits: {
                note: digest.audio
                  ? "SHA-256 over the first audio stream decoded to packed PCM in the decoder's own sample format. AAC decoding is floating point, and how many priming samples are trimmed is the container's (an MP4 edit list trims what a Matroska copy of the same packets keeps): compare two of these only when the same decoder build decoded takes written by the same muxer."
                  : "The take has no audio stream.",
              },
            },
          ],
        });
      } catch (error) {
        append(LAB_BENCH_FAILURE_EVENT_KEY, "failed", {
          reason: `The decoded-planes digest could not be measured: ${message(error)}`,
          evidence: { artifactSha256 },
        });
      }
    }

    if (prism) {
      try {
        const taps = await d.readTaps(input.runId);
        if (taps.value.manifest === null) {
          append(LAB_PRISM_TAPS_FAILURE_EVENT_KEY, "failed", {
            reason: `No Prism taps were recorded for this take: ${taps.problems.join("; ")}`,
            evidence: { artifactSha256, problems: [...taps.problems] },
          });
        } else {
          append(LAB_PRISM_TAPS_EVENT_KEY, "present", {
            contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
            artifactSha256,
            measurements: [
              {
                instrument: { ...LAB_PRISM_TAPS_INSTRUMENT },
                name: "tapManifest",
                value: taps.value,
                visibilityLimits: labPrismTapsLimits(packageId),
              },
            ],
          });
        }
      } catch (error) {
        append(LAB_PRISM_TAPS_FAILURE_EVENT_KEY, "failed", {
          reason: `The Prism taps could not be read: ${message(error)}`,
          evidence: { artifactSha256 },
        });
      }
    }
    if (isAttentionPackageRevision(packageId,input.payload.package.expectedRevisionId)) {
      try {
        const attention=await d.attention(input.runId);
        recorded.push(...attention.recorded);skipped.push(...attention.skipped);
      } catch (error) { skipped.push(`attention evidence: ${message(error)}`); }
    }
  } catch (error) {
    skipped.push(`settle evidence stopped: ${message(error)}`);
  }
  return { recorded, skipped };
}
