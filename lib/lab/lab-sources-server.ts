import "server-only";

import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { getProjectReadOnly, listProjectsReadOnly } from "@/lib/projects/store";
import type { ComfyRef } from "@/lib/projects/types";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { labRecipeFromReceipt } from "@/lib/lab/lab-recipe";
import { listLabRuns, readLabRun, readLabRunIntent } from "@/lib/lab/lab-store";
import { resolveLabInput } from "@/lib/lab/lab-inputs-server";
import type { LabChainOrigin } from "@/lib/lab/lab-chain-store";
import type { LabSourceDescriptor } from "@/lib/lab/lab-chain-contract";
import { isResearchLabRun, researchRunRefusal } from "@/lib/lab/lab-research-runs";

/**
 * WHERE A LAB TOOL'S SOURCE COMES FROM: an upload, a Lab Run's output, a
 * shot's clip, or a project's export.
 *
 * Every source is resolved to ONE file on disk and named by its SHA-256; the
 * tools then copy those bytes into the Lab store and never read the original
 * again except to prove, at the end, that it was not touched. Nothing here
 * writes a project, a shot or a Run: the reads are the read-only project store
 * and the ledger's read-only connection.
 *
 * THE UPSCALER'S WORDS come from here too, and only from here: the x2 adapter
 * wants text, and the Lab binds the source Run's OWN bound prompt, verbatim,
 * when the source has a Run (a Lab Run, or a shot clip whose receipt records
 * one), and the empty string otherwise. It is shown on the card before
 * anything runs. Nothing is composed.
 */

export type LabSourceRequest = LabSourceDescriptor;

export class LabSourceError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "LabSourceError";
    this.status = status;
  }
}

const SHA256 = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const KEYS: Readonly<Record<LabSourceRequest["kind"], readonly string[]>> = Object.freeze({
  upload: ["kind", "sha256"],
  "lab-run": ["kind", "runId"],
  "shot-clip": ["kind", "projectId", "shotId"],
  export: ["kind", "projectId"],
});
const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "mkv", "webm", "m4v"]);
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);

/** A closed source descriptor: its kind's keys and nothing else, refused by name. */
export function parseLabSourceRequest(value: unknown): LabSourceRequest {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body || typeof body.kind !== "string" || !Object.hasOwn(KEYS, body.kind)) {
    throw new LabSourceError("The source must be an upload, a Lab Run, a shot's clip or a project's export.");
  }
  const kind = body.kind as LabSourceRequest["kind"];
  const unexpected = Object.keys(body).filter((key) => !KEYS[kind].includes(key));
  if (unexpected.length) throw new LabSourceError(`A ${kind} source has no field for ${unexpected.join(", ")}.`);
  const missing = KEYS[kind].filter((key) => !Object.hasOwn(body, key));
  if (missing.length) throw new LabSourceError(`A ${kind} source needs ${missing.join(", ")}.`);
  if (kind === "upload" && (typeof body.sha256 !== "string" || !SHA256.test(body.sha256))) throw new LabSourceError("An upload is named by its SHA-256.");
  if (kind === "lab-run" && (typeof body.runId !== "string" || !UUID.test(body.runId))) throw new LabSourceError("A Lab Run is named by its Run id.");
  if ((kind === "shot-clip" || kind === "export") && (typeof body.projectId !== "string" || !TOKEN.test(body.projectId))) throw new LabSourceError("projectId is malformed.");
  if (kind === "shot-clip" && (typeof body.shotId !== "string" || !TOKEN.test(body.shotId))) throw new LabSourceError("shotId is malformed.");
  return Object.freeze({ ...body }) as LabSourceRequest;
}

/** The descriptor as a stable string, for the plan's digest. */
export function labSourceKey(source: LabSourceRequest): string {
  return source.kind === "upload" ? `upload:${source.sha256}`
    : source.kind === "lab-run" ? `lab-run:${source.runId}`
      : source.kind === "shot-clip" ? `shot-clip:${source.projectId}:${source.shotId}`
        : `export:${source.projectId}`;
}

export interface LabResolvedSource {
  readonly origin: LabChainOrigin;
  /** The file itself. */
  readonly ref: ComfyRef;
  readonly path: string;
  /** True when the file IS the Lab store's copy (an upload): nothing outside the store to write beside. */
  readonly inStore: boolean;
  readonly extension: string;
  readonly mediaKind: "image" | "video";
  readonly sha256: string;
  readonly byteLength: number;
  /** The words the source's own Run was bound with, verbatim, or "" with the reason. */
  readonly boundPrompt: { readonly text: string; readonly from: string };
  /** A human name for the card. */
  readonly label: string;
}

function extensionOf(filename: string): string {
  return path.extname(filename).slice(1).toLowerCase();
}

function mediaOf(extension: string): "image" | "video" {
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  throw new LabSourceError(`A .${extension || "?"} file is neither a clip nor a picture the Lab reads.`, 409);
}

function receiptPrompt(runId: string | null): { text: string; from: string } {
  if (!runId) return { text: "", from: "no Run is recorded for this clip, so nothing is bound" };
  try {
    const recipe = labRecipeFromReceipt(readGenerationReceipt(runId));
    if (typeof recipe.prompt === "string") return { text: recipe.prompt, from: `the bound prompt of Run ${runId.slice(0, 8)}, verbatim` };
  } catch {
    /* no readable receipt: nothing is bound */
  }
  return { text: "", from: `Run ${runId.slice(0, 8)} records no prompt, so nothing is bound` };
}

/**
 * Resolve a descriptor to its file, by bytes. A read: nothing is copied or
 * written. The digest is of the file as it is now.
 */
export async function resolveLabSource(source: LabSourceRequest): Promise<LabResolvedSource> {
  if (source.kind === "upload") {
    const stored = await resolveLabInput(source.sha256);
    if (!stored) throw new LabSourceError(`Upload ${source.sha256.slice(0, 12)} is not in the Lab input store; upload it again.`, 404);
    /* A song in the store is an audio-to-video input, never a picture or a clip a tool can cut. */
    if (stored.mediaKind === "audio") throw new LabSourceError(`Upload ${source.sha256.slice(0, 12)} is a song; the Lab's tools take a picture or a clip.`, 409);
    return {
      origin: { kind: "upload" },
      ref: stored.ref,
      path: stored.path,
      inStore: true,
      extension: stored.extension,
      mediaKind: stored.mediaKind,
      sha256: stored.sha256,
      byteLength: stored.byteLength,
      boundPrompt: { text: "", from: "an upload has no Run, so nothing is bound" },
      label: `upload ${stored.sha256.slice(0, 8)}`,
    };
  }
  if (source.kind === "lab-run") {
    const run = readLabRun(source.runId);
    if (!run) throw new LabSourceError("No such Lab Run.", 404);
    if (isResearchLabRun(run)) throw new LabSourceError(researchRunRefusal("a tool's source"), 409);
    if (run.status !== "succeeded" || !run.output) throw new LabSourceError("That Lab Run has no settled output.", 409);
    const identity = await identifyLocalArtifact(run.output.ref).catch(() => null);
    if (!identity || identity.sha256 !== run.output.sha256) {
      throw new LabSourceError("That Lab Run's output no longer matches its receipt, so it is not used.", 409);
    }
    const intent = readLabRunIntent(source.runId);
    const extension = extensionOf(run.output.ref.filename);
    return {
      origin: { kind: "lab-run", runId: source.runId },
      ref: run.output.ref,
      path: refToPath(run.output.ref),
      inStore: false,
      extension,
      mediaKind: mediaOf(extension),
      sha256: identity.sha256,
      byteLength: identity.byteLength,
      boundPrompt: typeof intent?.prompt === "string"
        ? { text: intent.prompt, from: `the bound prompt of Lab Run ${source.runId.slice(0, 8)}, verbatim` }
        : { text: "", from: "that Lab Run records no prompt, so nothing is bound" },
      label: `Lab Run ${source.runId.slice(0, 8)} (${run.mode})`,
    };
  }
  const project = await getProjectReadOnly(source.projectId);
  if (!project) throw new LabSourceError("Project not found.", 404);
  if (source.kind === "export") {
    const ref = project.finalCut?.ref;
    if (!ref) throw new LabSourceError("That project has no export yet.", 409);
    const identity = await identifyLocalArtifact(ref).catch(() => null);
    if (!identity) throw new LabSourceError("The project's export is missing from disk.", 409);
    const extension = extensionOf(ref.filename);
    return {
      origin: { kind: "export", projectId: project.id, projectName: project.name },
      ref,
      path: refToPath(ref),
      inStore: false,
      extension,
      mediaKind: mediaOf(extension),
      sha256: identity.sha256,
      byteLength: identity.byteLength,
      boundPrompt: { text: "", from: "an export is many Runs, so nothing is bound" },
      label: `${project.name} · export`,
    };
  }
  const shot = project.shots.find((candidate) => candidate.id === source.shotId);
  if (!shot) throw new LabSourceError("Shot not found.", 404);
  if (!shot.clip) throw new LabSourceError("That shot has no clip yet.", 409);
  const identity = await identifyLocalArtifact(shot.clip).catch(() => null);
  if (!identity) throw new LabSourceError("The shot's clip is missing from disk.", 409);
  const extension = extensionOf(shot.clip.filename);
  return {
    origin: {
      kind: "shot-clip",
      projectId: project.id,
      projectName: project.name,
      shotId: shot.id,
      shotLabel: shot.label,
      clipRunId: shot.clipRunId ?? null,
    },
    ref: shot.clip,
    path: refToPath(shot.clip),
    inStore: false,
    extension,
    mediaKind: mediaOf(extension),
    sha256: identity.sha256,
    byteLength: identity.byteLength,
    boundPrompt: receiptPrompt(shot.clipRunId ?? null),
    label: `${project.name} · ${shot.label}`,
  };
}

export interface LabSourceListing {
  readonly projects: readonly {
    readonly projectId: string;
    readonly name: string;
    readonly export: { readonly ref: ComfyRef; readonly createdAt: string } | null;
    /** `keyframe` is the shot's still, the clip's first picture: what the clip bin draws the shot by (null when it has none). */
    readonly shots: readonly { readonly shotId: string; readonly label: string; readonly clip: ComfyRef; readonly clipRunId: string | null; readonly keyframe: ComfyRef | null }[];
  }[];
  readonly labRuns: readonly { readonly runId: string; readonly mode: string; readonly mediaKind: string; readonly ref: ComfyRef; readonly prompt: string; readonly createdAt: string }[];
}

/** What the pickers offer: shots with a clip, projects with an export, Lab Runs with an output. A read. */
export async function listLabSources(): Promise<LabSourceListing> {
  const projects = (await listProjectsReadOnly()).slice(0, 60).map((project) => ({
    projectId: project.id,
    name: project.name,
    export: project.finalCut?.ref ? { ref: project.finalCut.ref, createdAt: project.finalCut.createdAt } : null,
    shots: project.shots
      .filter((shot) => shot.clip)
      .map((shot) => ({ shotId: shot.id, label: shot.label, clip: shot.clip!, clipRunId: shot.clipRunId ?? null, keyframe: shot.keyframe ?? null })),
  })).filter((project) => project.export || project.shots.length > 0);
  const labRuns = listLabRuns({ limit: 80, status: "succeeded" })
    .filter((run) => run.output && !isResearchLabRun(run))
    .map((run) => ({ runId: run.runId, mode: run.mode, mediaKind: run.output!.mediaKind, ref: run.output!.ref, prompt: run.prompt.slice(0, 160), createdAt: run.createdAt }));
  return { projects, labRuns };
}
