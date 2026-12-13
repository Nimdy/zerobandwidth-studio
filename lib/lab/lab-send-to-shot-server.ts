import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import {
  DestructiveMaintenanceBusyError,
  withProjectTimelineMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import { adoptShotKeyframeBytes, type ShotKeyframeBytesExtension } from "@/lib/projects/shot-keyframe-bytes-server";
import { clipDisplacedByLabRevert, shotKeyframeLabRecordIsLive, type ShotKeyframeLabOriginInput } from "@/lib/projects/shot-keyframe-lab-origin";
import { getProject, listProjectsReadOnly, revertShotKeyframeFromLab } from "@/lib/projects/store";
import { readActiveRenderJobsForProjectReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import type { ComfyRef, Shot } from "@/lib/projects/types";
import { readLabRun } from "@/lib/lab/lab-store";
import { resolveLabInput } from "@/lib/lab/lab-inputs-server";
import { readLabInputOrigins } from "@/lib/lab/lab-input-origins-store";
import { isResearchLabRun, researchRunRefusal } from "@/lib/lab/lab-research-runs";

/**
 * "SEND TO SHOT" (2026-09-27): a Lab still, edit or saved frame becomes a
 * project shot's opening still in one action.
 *
 * Nothing new owns the shot's side. The picture's bytes go through
 * `adoptShotKeyframeBytes`, the frame drawer's own upload path (copied under
 * the project's keyframe root, judged by the clip lane's size and shape rules,
 * adopted by `commitShotKeyframeAdoption`), and the Lab provenance (the Lab
 * Run, the SHA-256, a frame's index and time) is written onto the shot's still
 * record in that same locked write, with what the shot held before its first
 * Lab still, which "Put the previous still back" restores. A clip made on the
 * Lab still since the send is not lost by that: it moves to the shot's past
 * takes, as `restoreShotTake` moves the clip it replaces, and the listing says
 * so before the button is pressed (`clipMovesToTakes`).
 *
 * It is refused while THAT PROJECT has admitted work: the project-scoped
 * active-job check every project source edit takes
 * (`withProjectTimelineMutationMaintenance` → `withSourceMutation({ kind:
 * "project" })`), not the global heavy-work slot, so a Lab render elsewhere
 * never blocks it and a render in this project always does. Inside the store
 * lock the shot's own busy check still applies.
 *
 * It changes no words: the shot's prompt, motion prompt, accepted still
 * direction, cast and look are never read or written here. The picture is
 * re-hashed against its record before it is sent, and a picture whose bytes
 * moved is refused rather than sent.
 */

export class LabSendToShotError extends Error {
  readonly status: number;
  readonly width?: number;
  readonly height?: number;
  constructor(message: string, status = 400, size?: { width?: number; height?: number }) {
    super(message);
    this.name = "LabSendToShotError";
    this.status = status;
    if (size?.width !== undefined) this.width = size.width;
    if (size?.height !== undefined) this.height = size.height;
  }
}

export type LabSendSource =
  | { readonly kind: "lab-run"; readonly runId: string }
  | { readonly kind: "lab-input"; readonly sha256: string };

export type LabSendRequest = { readonly source: LabSendSource } | { readonly op: "revert" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const EXTENSIONS: Readonly<Record<string, ShotKeyframeBytesExtension>> = Object.freeze({ png: "png", jpg: "jpg", jpeg: "jpg", webp: "webp" });

/** A closed request: `{ source: { kind: "lab-run", runId } }`, `{ source: { kind: "lab-input", sha256 } }` or `{ op: "revert" }`. */
export function parseLabSendRequest(value: unknown): LabSendRequest {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const keys = body ? Object.keys(body) : [];
  if (body && keys.length === 1 && body.op === "revert") return { op: "revert" };
  const source = body && keys.length === 1 && body.source && typeof body.source === "object" && !Array.isArray(body.source)
    ? body.source as Record<string, unknown>
    : null;
  if (source && Object.keys(source).length === 2) {
    if (source.kind === "lab-run" && typeof source.runId === "string" && UUID.test(source.runId)) {
      return { source: { kind: "lab-run", runId: source.runId } };
    }
    if (source.kind === "lab-input" && typeof source.sha256 === "string" && SHA256.test(source.sha256)) {
      return { source: { kind: "lab-input", sha256: source.sha256 } };
    }
  }
  throw new LabSendToShotError(
    "Send { source: { kind: \"lab-run\", runId } } for a Lab still or edit, { source: { kind: \"lab-input\", sha256 } } for a saved frame or input, or { op: \"revert\" } to put the previous still back.",
  );
}

interface LabPicture {
  readonly bytes: Uint8Array;
  readonly extension: ShotKeyframeBytesExtension;
  readonly origin: Omit<ShotKeyframeLabOriginInput, "sentAt">;
}

export interface LabSendDependencies {
  readRun: typeof readLabRun;
  resolveInput: typeof resolveLabInput;
  readOrigins: typeof readLabInputOrigins;
  maintain: typeof withProjectTimelineMutationMaintenance;
  now: () => Date;
}

const DEFAULTS: LabSendDependencies = {
  readRun: readLabRun,
  resolveInput: resolveLabInput,
  readOrigins: readLabInputOrigins,
  maintain: withProjectTimelineMutationMaintenance,
  now: () => new Date(),
};

function extensionOf(filename: string): ShotKeyframeBytesExtension {
  const extension = EXTENSIONS[path.extname(filename).slice(1).toLowerCase()];
  if (!extension) throw new LabSendToShotError("Only a PNG, JPEG or WebP picture can open a shot.", 409);
  return extension;
}

async function exactBytes(ref: ComfyRef, sha256: string, what: string): Promise<Uint8Array> {
  const identity = await identifyLocalArtifact(ref).catch(() => null);
  if (!identity) throw new LabSendToShotError(`${what}'s file is not on disk.`, 409);
  if (identity.sha256 !== sha256) throw new LabSendToShotError(`${what}'s bytes no longer match its record, so it is not sent.`, 409);
  const exact = await readExactLocalArtifactBytes(ref, identity).catch(() => null);
  if (!exact) throw new LabSendToShotError(`${what} changed while it was read, so it is not sent.`, 409);
  return exact.bytes;
}

/** The picture a source names, its bytes proven against its record, and what the shot will record about it. */
export async function resolveLabPicture(source: LabSendSource, overrides: Partial<LabSendDependencies> = {}): Promise<LabPicture> {
  const d = { ...DEFAULTS, ...overrides };
  if (source.kind === "lab-run") {
    const run = d.readRun(source.runId);
    if (!run) throw new LabSendToShotError("No such Lab Run.", 404);
    if (isResearchLabRun(run)) throw new LabSendToShotError(researchRunRefusal("a shot's picture"), 409);
    if (run.status !== "succeeded" || !run.output) throw new LabSendToShotError("That Lab Run has no finished picture.", 409);
    if (run.output.mediaKind !== "image") {
      throw new LabSendToShotError("That Lab Run made a take, not a picture: save one of its frames first (Use this frame), then send the frame.", 409);
    }
    const ref: ComfyRef = { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" };
    const extension = extensionOf(ref.filename);
    const bytes = await exactBytes(ref, run.output.sha256, "That Lab Run's picture");
    return { bytes, extension, origin: { sha256: run.output.sha256, byteLength: bytes.byteLength, labRunId: run.runId, from: { kind: "lab-run-output" } } };
  }
  const stored = await d.resolveInput(source.sha256).catch(() => {
    throw new LabSendToShotError(`Input ${source.sha256.slice(0, 12)} no longer matches its name, so it is not sent.`, 409);
  });
  if (!stored) throw new LabSendToShotError(`Input ${source.sha256.slice(0, 12)} is not in the Lab's input store.`, 404);
  if (stored.mediaKind !== "image") throw new LabSendToShotError("Only a picture can open a shot; that input is a clip or a song.", 409);
  const extension = extensionOf(stored.ref.filename);
  const bytes = await exactBytes(stored.ref, source.sha256, "That input");
  /* A saved frame names its take and its frame; any other input is only its bytes. */
  const frame = d.readOrigins(source.sha256).find((row) => row.origin.kind === "take-frame")?.origin;
  if (frame && frame.kind === "take-frame" && isResearchLabRun(d.readRun(frame.runId))) {
    throw new LabSendToShotError(researchRunRefusal("a shot's picture"), 409);
  }
  return {
    bytes,
    extension,
    origin: frame && frame.kind === "take-frame"
      ? {
        sha256: source.sha256,
        byteLength: bytes.byteLength,
        labRunId: frame.runId,
        from: { kind: "take-frame", frame: frame.frame, ptsSeconds: frame.ptsSeconds, takeSha256: frame.takeSha256 },
      }
      : { sha256: source.sha256, byteLength: bytes.byteLength, labRunId: null, from: { kind: "lab-input" } },
  };
}

function busyMessage(error: DestructiveMaintenanceBusyError): string {
  const detail = error.message.replace(/^Active generation work must settle before this destructive change:\s*/, "").replace(/\.$/, "");
  return `This project has a render in flight (${detail}), so nothing was sent and the shot is unchanged. Send it again when the project's work has settled.`;
}

async function underProjectCheck<T>(projectId: string, d: LabSendDependencies, action: () => Promise<T>): Promise<T> {
  try {
    return await d.maintain(projectId, action);
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) throw new LabSendToShotError(busyMessage(error), 409);
    throw error;
  }
}

/** Send one Lab picture to one shot. Returns the shot as the store left it. */
export async function sendLabPictureToShot(
  projectId: string,
  shotId: string,
  source: LabSendSource,
  overrides: Partial<LabSendDependencies> = {},
): Promise<Shot> {
  const d = { ...DEFAULTS, ...overrides };
  const picture = await resolveLabPicture(source, d);
  const result = await underProjectCheck(projectId, d, () => adoptShotKeyframeBytes({
    projectId,
    shotId,
    bytes: picture.bytes,
    extension: picture.extension,
    filenameStem: "lab",
    labOrigin: { ...picture.origin, sentAt: d.now().toISOString() },
  }));
  if (result.outcome === "missing") throw new LabSendToShotError("Shot not found.", 404);
  if (result.outcome === "busy") throw new LabSendToShotError("That shot is rendering; wait for it to finish before changing its still.", 409);
  if (result.outcome === "refused") throw new LabSendToShotError(result.error, 400, { width: result.width, height: result.height });
  return result.shot;
}

export interface LabShotTarget {
  readonly shotId: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly keyframe: ComfyRef | null;
  /** The shot's Lab still record, while its still IS that Lab picture; null otherwise. */
  readonly labStill: {
    readonly labRunId: string | null;
    readonly sha256: string;
    readonly from: ShotKeyframeLabOriginInput["from"];
    readonly sentAt: string;
    readonly canPutBack: boolean;
    /** The shot has a clip made since the send, which putting the previous still back moves to its past takes. */
    readonly clipMovesToTakes: boolean;
  } | null;
}

export interface LabShotTargetProject {
  readonly projectId: string;
  readonly name: string;
  /** Admitted render work in this project right now (a read of the ledger); a send is refused while it is. */
  readonly rendering: boolean;
  readonly shots: readonly LabShotTarget[];
}

/**
 * The shots a Lab picture can be sent to, newest project first: labels,
 * canvas sizes, current stills and whether each still came from the Lab. No
 * words, cast, place or look travel. A read with no migration and no write.
 */
export async function listLabShotTargets(
  dependencies: {
    readonly listProjects?: typeof listProjectsReadOnly;
    readonly activeRenders?: typeof readActiveRenderJobsForProjectReadOnly;
  } = {},
): Promise<readonly LabShotTargetProject[]> {
  const projects = await (dependencies.listProjects ?? listProjectsReadOnly)();
  const activeRenders = dependencies.activeRenders ?? readActiveRenderJobsForProjectReadOnly;
  return Object.freeze(projects.slice(0, 60).filter((project) => project.shots.length > 0).map((project) => Object.freeze({
    projectId: project.id,
    name: project.name,
    rendering: activeRenders(project.id).jobs.length > 0,
    shots: Object.freeze(project.shots.map((shot): LabShotTarget => {
      const live = shotKeyframeLabRecordIsLive(shot) ? shot.keyframeLabOrigin! : null;
      return Object.freeze({
        shotId: shot.id,
        label: shot.label,
        width: shot.width,
        height: shot.height,
        keyframe: shot.keyframe ? { filename: shot.keyframe.filename, subfolder: shot.keyframe.subfolder ?? "", type: shot.keyframe.type ?? "output" } : null,
        labStill: live
          ? {
            labRunId: live.labRunId,
            sha256: live.sha256,
            from: live.from,
            sentAt: live.sentAt,
            canPutBack: live.previous !== null,
            clipMovesToTakes: live.previous !== null && clipDisplacedByLabRevert(shot) !== null,
          }
          : null,
      });
    })),
  })));
}

/** Put back what the shot held before its first Lab still. */
export async function revertLabPictureOnShot(
  projectId: string,
  shotId: string,
  overrides: Partial<LabSendDependencies> = {},
): Promise<Shot> {
  const d = { ...DEFAULTS, ...overrides };
  const project = await getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId);
  if (!project || !shot) throw new LabSendToShotError("Shot not found.", 404);
  if (!shotKeyframeLabRecordIsLive(shot) || !shot.keyframeLabOrigin?.previous) {
    throw new LabSendToShotError("This shot's still did not come from the Lab (or another still has replaced it since), so there is nothing to put back.", 409);
  }
  const previous = shot.keyframeLabOrigin.previous.keyframe;
  if (previous && !(await fs.access(refToPath(previous)).then(() => true, () => false))) {
    throw new LabSendToShotError("The previous still's file is no longer on disk, so it cannot be put back.", 409);
  }
  const result = await underProjectCheck(projectId, d, () => revertShotKeyframeFromLab(projectId, shotId));
  if (result.outcome === "missing") throw new LabSendToShotError("Shot not found.", 404);
  if (result.outcome === "busy") throw new LabSendToShotError("That shot is rendering; wait for it to finish.", 409);
  if (result.outcome === "not-from-lab") {
    throw new LabSendToShotError("This shot's still changed since it was sent from the Lab, so nothing was put back.", 409);
  }
  return result.shot!;
}
