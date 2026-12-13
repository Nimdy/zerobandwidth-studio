import "server-only";

import { resolveLabInput } from "@/lib/lab/lab-inputs-server";
import { LabMediaError, probeLabVideo } from "@/lib/lab/lab-media-server";
import { LAB_MODES } from "@/lib/lab/lab-modes";
import {
  labExtendClipRefusal,
  labExtendGrid,
  planLabExtend,
  type LabExtendPlan,
  type LabExtendStop,
} from "@/lib/lab/lab-extend";
import type { LabRetakeClipView } from "@/lib/lab/lab-retake-server";

/**
 * THE EXTEND PLAN, A READ (2026-11-20): what a stored clip is (its size,
 * frames, rate and sound, counted from the file, as the Retake plan reads
 * it), where the page's two handles may sit, and, when both choices are sent,
 * exactly which frames are read and made and what the file will be, or the
 * rule that refuses it. The clip is named by its SHA-256 in the Lab input
 * store, which is all a Lab Run carries; nothing is copied, queued or written
 * here. Admission asks the same `planLabExtend` with the same probe
 * (lib/lab/lab-run-server.ts `refuseExtendOutsideClip`), so the page and the
 * door cannot disagree.
 */

export class LabExtendError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "LabExtendError";
    this.status = status;
  }
}

export interface LabExtendPlanRequest {
  readonly inputSha256: string;
  readonly contextSeconds: number | null;
  readonly extendSeconds: number | null;
}

const KEYS = ["inputSha256", "contextSeconds", "extendSeconds"];
const SHA256 = /^[a-f0-9]{64}$/;

export function parseLabExtendPlanRequest(value: unknown): LabExtendPlanRequest {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body) throw new LabExtendError("The extend plan request must be a JSON object.");
  const unexpected = Object.keys(body).filter((key) => !KEYS.includes(key));
  if (unexpected.length) throw new LabExtendError(`An extend plan reads a stored clip and two choices; it has no field for ${unexpected.join(", ")}.`);
  if (typeof body.inputSha256 !== "string" || !SHA256.test(body.inputSha256)) {
    throw new LabExtendError("inputSha256 names a clip in the Lab input store by its SHA-256.");
  }
  const seconds = (key: string): number | null => {
    const raw = body[key];
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== "number" || !Number.isFinite(raw)) throw new LabExtendError(`${key} is a number of seconds.`);
    return raw;
  };
  return { inputSha256: body.inputSha256, contextSeconds: seconds("contextSeconds"), extendSeconds: seconds("extendSeconds") };
}

export interface LabExtendPlanRead {
  readonly clip: LabRetakeClipView;
  /** Why this clip cannot be extended at all, whatever the choices; null when it can. */
  readonly clipRefusal: string | null;
  /** Where the two handles may sit: contexts in 8n+1 frames, extensions in multiples of 8, each on its own bounds. */
  readonly grid: { readonly contexts: readonly LabExtendStop[]; readonly extensions: readonly LabExtendStop[] };
  readonly ceiling: { readonly positions: number; readonly status: "measured" | "unmeasured"; readonly note: string };
  /** The choices' plan when both were sent and they are admissible. */
  readonly plan: LabExtendPlan | null;
  /** Why the choices sent are refused; null when none were sent or they are admissible. */
  readonly refusal: string | null;
}

export interface LabExtendDependencies {
  resolve: typeof resolveLabInput;
  probe: typeof probeLabVideo;
}

const DEFAULTS: LabExtendDependencies = { resolve: resolveLabInput, probe: probeLabVideo };

export async function readLabExtendPlan(request: LabExtendPlanRequest, overrides: Partial<LabExtendDependencies> = {}): Promise<LabExtendPlanRead> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const stored = await dependencies.resolve(request.inputSha256);
  if (!stored) throw new LabExtendError(`No clip ${request.inputSha256.slice(0, 12)} is in the Lab input store; upload it again or use a take as input.`, 404);
  if (stored.mediaKind !== "video") throw new LabExtendError(`That input is a ${stored.mediaKind === "image" ? "picture" : "song"}; Extend takes a clip.`, 409);
  let probe;
  try {
    probe = await dependencies.probe(stored.path);
  } catch (error) {
    if (error instanceof LabMediaError) throw new LabExtendError(`The clip could not be read: ${error.message}`, 409);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Probing a Lab extension's clip failed", error);
    throw new LabExtendError("The clip could not be read.", 409);
  }
  const ceiling = LAB_MODES.extend.latentCeiling!;
  const facts = { width: probe.width, height: probe.height, frames: probe.frames, fps: probe.fps, hasAudio: probe.audioCodec !== null };
  const clipRefusal = labExtendClipRefusal(facts);
  const asked = request.contextSeconds !== null || request.extendSeconds !== null;
  const planned = asked && !clipRefusal
    ? planLabExtend(facts, { contextSeconds: request.contextSeconds, extendSeconds: request.extendSeconds }, ceiling.positions)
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
    grid: clipRefusal ? { contexts: [], extensions: [] } : labExtendGrid(facts),
    ceiling: { positions: ceiling.positions, status: ceiling.status, note: ceiling.note },
    plan: planned && "plan" in planned ? planned.plan : null,
    refusal: planned && "refusal" in planned ? planned.refusal : null,
  };
}
