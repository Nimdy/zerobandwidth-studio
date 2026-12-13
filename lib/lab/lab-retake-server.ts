import "server-only";

import { resolveLabInput } from "@/lib/lab/lab-inputs-server";
import { LabMediaError, probeLabVideo } from "@/lib/lab/lab-media-server";
import { LAB_MODES } from "@/lib/lab/lab-modes";
import {
  LAB_RETAKE_DEFAULT_MODE,
  labRetakeBoundaries,
  labRetakeClipRefusal,
  planLabRetake,
  type LabRetakePlan,
} from "@/lib/lab/lab-retake";
import type { ComfyRef } from "@/lib/projects/types";

/**
 * THE RETAKE PLAN, A READ (2026-11-20): what a stored clip is (its size,
 * frames, rate and sound, counted from the file), the latent boundaries the
 * page's range handles may sit on, and, when a stretch is sent, exactly which
 * frames and which sound the graph's mask node will regenerate, or the rule
 * that refuses it. The clip is named by its SHA-256 in the Lab input store,
 * which is all a Lab Run carries; nothing is copied, queued or written here.
 * Admission asks the same `planLabRetake` with the same probe
 * (lib/lab/lab-run-server.ts `refuseRetakeOutsideClip`), so the page and the
 * door cannot disagree.
 */

export class LabRetakeError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "LabRetakeError";
    this.status = status;
  }
}

export interface LabRetakePlanRequest {
  readonly inputSha256: string;
  readonly startSeconds: number | null;
  readonly endSeconds: number | null;
  readonly retakeMode: string | null;
}

const KEYS = ["inputSha256", "startSeconds", "endSeconds", "retakeMode"];
const SHA256 = /^[a-f0-9]{64}$/;

export function parseLabRetakePlanRequest(value: unknown): LabRetakePlanRequest {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body) throw new LabRetakeError("The retake plan request must be a JSON object.");
  const unexpected = Object.keys(body).filter((key) => !KEYS.includes(key));
  if (unexpected.length) throw new LabRetakeError(`A retake plan reads a stored clip and a stretch; it has no field for ${unexpected.join(", ")}.`);
  if (typeof body.inputSha256 !== "string" || !SHA256.test(body.inputSha256)) {
    throw new LabRetakeError("inputSha256 names a clip in the Lab input store by its SHA-256.");
  }
  const seconds = (key: string): number | null => {
    const raw = body[key];
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== "number" || !Number.isFinite(raw)) throw new LabRetakeError(`${key} is a number of seconds.`);
    return raw;
  };
  const mode = body.retakeMode === undefined || body.retakeMode === null ? null : body.retakeMode;
  if (mode !== null && typeof mode !== "string") throw new LabRetakeError("retakeMode is one of the three mode names.");
  return { inputSha256: body.inputSha256, startSeconds: seconds("startSeconds"), endSeconds: seconds("endSeconds"), retakeMode: mode };
}

export interface LabRetakeClipView {
  readonly sha256: string;
  readonly byteLength: number;
  readonly ref: ComfyRef;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly fps: number;
  readonly seconds: number;
  readonly hasAudio: boolean;
  readonly videoCodec: string;
  readonly audioCodec: string | null;
}

export interface LabRetakePlanRead {
  readonly clip: LabRetakeClipView;
  /** Why this clip cannot be retaken at all, whatever the stretch; null when it can. */
  readonly clipRefusal: string | null;
  /** Where the range handles may sit, in seconds: each latent frame's first frame, then the clip's end. */
  readonly boundaries: readonly number[];
  readonly ceiling: { readonly positions: number; readonly status: "measured" | "unmeasured"; readonly note: string };
  /** The stretch's plan when one was sent and it is admissible. */
  readonly plan: LabRetakePlan | null;
  /** Why the stretch sent is refused; null when none was sent or it is admissible. */
  readonly refusal: string | null;
}

export interface LabRetakeDependencies {
  resolve: typeof resolveLabInput;
  probe: typeof probeLabVideo;
}

const DEFAULTS: LabRetakeDependencies = { resolve: resolveLabInput, probe: probeLabVideo };

export async function readLabRetakePlan(request: LabRetakePlanRequest, overrides: Partial<LabRetakeDependencies> = {}): Promise<LabRetakePlanRead> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const stored = await dependencies.resolve(request.inputSha256);
  if (!stored) throw new LabRetakeError(`No clip ${request.inputSha256.slice(0, 12)} is in the Lab input store; upload it again or use a take as input.`, 404);
  if (stored.mediaKind !== "video") throw new LabRetakeError(`That input is a ${stored.mediaKind === "image" ? "picture" : "song"}; a retake takes a clip.`, 409);
  let probe;
  try {
    probe = await dependencies.probe(stored.path);
  } catch (error) {
    if (error instanceof LabMediaError) throw new LabRetakeError(`The clip could not be read: ${error.message}`, 409);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Probing a Lab retake's clip failed", error);
    throw new LabRetakeError("The clip could not be read.", 409);
  }
  const ceiling = LAB_MODES.retake.latentCeiling!;
  const facts = { width: probe.width, height: probe.height, frames: probe.frames, fps: probe.fps, hasAudio: probe.audioCodec !== null };
  const clipRefusal = labRetakeClipRefusal(facts, ceiling.positions);
  const asked = request.startSeconds !== null || request.endSeconds !== null;
  const planned = asked && !clipRefusal
    ? planLabRetake(facts, { startSeconds: request.startSeconds, endSeconds: request.endSeconds, mode: request.retakeMode ?? LAB_RETAKE_DEFAULT_MODE }, ceiling.positions)
    : null;
  return {
    clip: {
      sha256: stored.sha256,
      byteLength: stored.byteLength,
      ref: stored.ref,
      ...facts,
      seconds: probe.fps > 0 ? probe.frames / probe.fps : 0,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
    },
    clipRefusal,
    boundaries: clipRefusal ? [] : labRetakeBoundaries(facts),
    ceiling: { positions: ceiling.positions, status: ceiling.status, note: ceiling.note },
    plan: planned && "plan" in planned ? planned.plan : null,
    refusal: planned && "refusal" in planned ? planned.refusal : null,
  };
}
