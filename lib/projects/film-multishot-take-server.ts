import "server-only";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { probeClipMediaInfo, refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { ltxClipDims, ltxTwoStageGeometryRefusal } from "@/lib/comfy/clip-dims";
import { LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST } from "@/lib/comfy/ltx25-lab-multishot-packages";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { labMultishotImageRole, labMultishotImageSlotId } from "@/lib/lab/lab-multishot";
import {
  activateWorkflowPackageJob,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  requestStopJob,
  stopWorkflowPackageJobAdmission,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  createLtxClipCandidateRender,
  createMultishotPieceCandidate,
  failLtxClipCandidateRender,
  getRenderById,
  listIngredientsRenders,
  type IngredientsRender,
} from "@/lib/projects/ingredients-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { getProject, useClipCandidateAsShotClip } from "@/lib/projects/store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "@/lib/projects/workflow-package-job-contract";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { resolveLtxTargetPixels } from "@/lib/projects/ltx-render-budget";
import { probeTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import {
  FILM_MULTISHOT_PIECE_CANDIDATE_KIND,
  FILM_MULTISHOT_TAKE_CANDIDATE_KIND,
  FILM_MULTISHOT_TAKE_OUTPUT_ROLE,
  FILM_MULTISHOT_TAKE_RESOURCE_TYPE,
  FilmMultishotTakeContractError,
  assertFilmMultishotTakeRequest,
  createFilmMultishotTakePayload,
  filmMultishotPackage,
  filmMultishotRevisionId,
  filmMultishotStillExtension,
  filmMultishotTakeOutputPrefix,
  filmMultishotTakeSourceSnapshot,
  type FilmMultishotTakeSourceSnapshot,
} from "@/lib/projects/film-multishot-take-contract";
import { filmMultishotGroupsFor, planFilmMultishot, type FilmMultishotPlan } from "@/lib/projects/film-multishot";
import type { ComfyRef, Shot } from "@/lib/projects/types";
import { takeRunHasReceipt } from "@/lib/projects/take-stack-server";
import type { TakeStackPiece } from "@/lib/projects/take-stack";
import { slugify } from "@/lib/utils";

const execFileP = promisify(execFile);

/**
 * SHOOT 2-4 SHOTS OF ONE SCENE AS ONE TAKE: admission, the split, projection, use and stop (2026-12-10).
 *
 * The longer take's admission ladder (lib/projects/shot-extend-take-server.ts), in the same order and with the same
 * failure statuses: the machine first (DGX Spark only), then the request, the shots and the plan
 * (lib/projects/film-multishot.ts: one scene, consecutive, a still and words each, the take within the model's longest),
 * each still's exact bytes, the pinned multi-shot package's compile, every still frozen into a Run-owned input, one Run
 * scoped to the FIRST shot at the clip stage through the existing Workflow Package ledger and worker (the residency
 * guardian and the heavy-work lock are the worker's), and its candidate: the whole take's record.
 *
 * When the worker settles the Run, the take is CUT (CPU, ffmpeg, here): each shot's piece, at the frames its plan
 * recorded in the Run's own snapshot, re-encoded once at CRF 12 with its sound, decoded again and refused unless it
 * has exactly its frames, identified by its bytes and recorded as a candidate take on its own shot. The Shots are
 * untouched until the artist uses a piece; using one makes it that shot's take and keeps the take it replaces in the
 * shot's past takes. The cut changes only through the editor's reviewed "Newer take". Nothing here picks a take.
 */

export type FilmMultishotTakeState = "queued" | "rendering" | "cutting" | "completed" | "failed" | "stopped";

export interface FilmMultishotGroupView {
  readonly shotIds: readonly string[];
  readonly refusal: string | null;
  readonly plan: FilmMultishotPlan | null;
}

export interface FilmMultishotPieceView {
  readonly shotId: string;
  readonly shot: number;
  readonly candidateId: string | null;
  readonly video: ComfyRef | null;
  readonly seconds: number;
  readonly inUse: boolean;
}

export interface FilmMultishotTakeView {
  readonly id: string;
  readonly state: FilmMultishotTakeState;
  readonly error: string | null;
  readonly paragraph: string;
  readonly seed: number | null;
  readonly shotIds: readonly string[];
  readonly pieces: readonly FilmMultishotPieceView[];
  /** The whole take, for watching; never a shot's take. */
  readonly video: ComfyRef | null;
  readonly createdAt: string;
}

export interface FilmMultishotProjection {
  /** Why this machine cannot shoot a multi-shot take; null on the DGX Spark. */
  readonly hostRefusal: string | null;
  /** The groups this shot can be shot in, each with its plan or why not. */
  readonly groups: readonly FilmMultishotGroupView[];
  /** Every multi-shot take this shot is part of, newest first. */
  readonly takes: readonly FilmMultishotTakeView[];
  readonly running: boolean;
}

export class FilmMultishotTakeError extends Error {
  readonly status: number;
  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "FilmMultishotTakeError";
    this.status = status;
  }
}

export interface FilmMultishotTakeDependencies {
  getProject: typeof getProject;
  identify: typeof identifyLocalArtifact;
  sourcePath: typeof refToPath;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  createCandidate: typeof createLtxClipCandidateRender;
  failCandidate: typeof failLtxClipCandidateRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  listRenders: typeof listIngredientsRenders;
  getCandidate: typeof getRenderById;
  createPiece: typeof createMultishotPieceCandidate;
  useCandidate: typeof useClipCandidateAsShotClip;
  requestStop: typeof requestStopJob;
  countFrames: typeof probeTimelineEditSource;
  hasAudio(ref: ComfyRef): Promise<boolean>;
  /** The Run has a generation receipt (`takeRunHasReceipt`). */
  hasReceipt(runId: string): boolean;
  cutPiece: typeof cutFilmMultishotPiece;
  ensureWorker(): void;
  hardwareProfileId(): string;
  newRunId(): string;
  wait(milliseconds: number): Promise<void>;
}

const DEPENDENCIES: FilmMultishotTakeDependencies = {
  getProject,
  identify: identifyLocalArtifact,
  sourcePath: refToPath,
  compile: compileWorkflowPackage,
  stageInput: stageWorkflowPackageRunInput,
  discardInput: discardUnregisteredWorkflowPackageRunInput,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  createAdmitting: createWorkflowPackageJobAdmitting,
  createCandidate: createLtxClipCandidateRender,
  failCandidate: failLtxClipCandidateRender,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
  getJob,
  listRenders: listIngredientsRenders,
  getCandidate: getRenderById,
  createPiece: createMultishotPieceCandidate,
  useCandidate: useClipCandidateAsShotClip,
  requestStop: requestStopJob,
  countFrames: probeTimelineEditSource,
  hasAudio: async (ref) => (await probeClipMediaInfo(ref)).audioSha256 !== null,
  hasReceipt: takeRunHasReceipt,
  cutPiece: cutFilmMultishotPiece,
  ensureWorker: ensureGpuJobWorker,
  hardwareProfileId: () => currentRuntimePolicy().id,
  newRunId: () => randomUUID(),
  /* Unreferenced: a split waiting on its Run never keeps the process alive by itself. */
  wait: (milliseconds) => new Promise((resolve) => { setTimeout(resolve, milliseconds).unref(); }),
};

const TAKE_LABEL = "One take of several shots";

/** Why this machine cannot shoot shots as one take; null where the multi-shot packages run (the DGX Spark). */
export function filmMultishotHostRefusal(hardwareProfileId: string | null | undefined): string | null {
  return workflowPackagesHostRefusal("Shoot as one take", LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST, hardwareProfileId);
}

function sameRef(a: ComfyRef | null | undefined, b: ComfyRef | null | undefined): boolean {
  return Boolean(a && b && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output"));
}

function stillRef(still: FilmMultishotTakeSourceSnapshot["shots"][number]["still"]): ComfyRef {
  return { filename: still.filename, subfolder: still.subfolder, type: still.type };
}

const pieceId = (parentId: string, shot: number) => `${parentId}-shot${shot}`;
const piecesFolder = (source: FilmMultishotTakeSourceSnapshot) => `${path.posix.dirname(source.outputPrefix)}/multishot-pieces/${source.candidateId}`;

function snapshotOf(job: JobRecord | null): FilmMultishotTakeSourceSnapshot | null {
  try {
    return filmMultishotTakeSourceSnapshot((job?.payload as { resource?: { sourceSnapshot?: unknown } } | undefined)?.resource?.sourceSnapshot);
  } catch {
    return null;
  }
}

function runOutput(job: JobRecord | null): ComfyRef | null {
  const output = (job?.result as { workflowPackageOutput?: { role?: unknown; ref?: ComfyRef } } | undefined)?.workflowPackageOutput;
  return output?.role === FILM_MULTISHOT_TAKE_OUTPUT_ROLE && output.ref ? output.ref : null;
}

/** The whole take's Run, proven: it succeeded, it is this record's, and it recorded exactly the record's video. */
function provenTake(render: IngredientsRender, dependencies: FilmMultishotTakeDependencies): { job: JobRecord; source: FilmMultishotTakeSourceSnapshot; output: ComfyRef } | null {
  const job = dependencies.getJob(render.promptId);
  const source = snapshotOf(job);
  const output = runOutput(job);
  if (
    !job || !source || !output
    || render.status !== "completed" || !render.video
    || job.status !== "succeeded" || job.kind !== "workflow-package"
    || job.resourceType !== FILM_MULTISHOT_TAKE_RESOURCE_TYPE || job.resourceId !== render.id
    || job.projectId !== render.projectId || job.shotId !== source.shotId
    || source.candidateId !== render.id
    || !sameRef(output, render.video)
  ) return null;
  return { job, source, output };
}

/* ─────────────────────────────── the cut, on the CPU ─────────────────────────────── */

async function writeAtomically(output: ComfyRef, work: (temporary: string) => Promise<void>): Promise<void> {
  const destination = refToPath(output);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const temporary = path.join(path.dirname(destination), `.${randomUUID()}.partial.mp4`);
  try {
    await work(temporary);
    await fs.rename(temporary, destination);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

/**
 * Cut frames [inFrame, inFrame + frames) of the take, with the same span of its sound when it has one, re-encoded once
 * at CRF 12 (the joined clip's master setting); decoded again and refused unless it has exactly those frames.
 */
export async function cutFilmMultishotPiece(input: {
  readonly source: ComfyRef;
  readonly inFrame: number;
  readonly frames: number;
  readonly fps: number;
  readonly withAudio: boolean;
  readonly output: ComfyRef;
}): Promise<void> {
  const last = input.inFrame + input.frames - 1;
  const at = (frame: number) => (frame / input.fps).toFixed(6);
  await writeAtomically(input.output, async (temporary) => {
    await execFileP(await resolveFfmpeg(), [
      "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-threads", "4",
      "-i", refToPath(input.source),
      "-map", "0:v:0", ...(input.withAudio ? ["-map", "0:a:0"] : []),
      "-vf", `select=between(n\\,${input.inFrame}\\,${last}),setpts=N/FRAME_RATE/TB`,
      ...(input.withAudio ? ["-af", `atrim=start=${at(input.inFrame)}:end=${at(last + 1)},asetpts=PTS-STARTPTS`] : []),
      "-frames:v", String(input.frames), "-fps_mode", "cfr", "-r", String(input.fps),
      "-c:v", "libx264", "-crf", "12", "-preset", "medium", "-pix_fmt", "yuv420p",
      ...(input.withAudio ? ["-c:a", "aac", "-b:a", "192k"] : ["-an"]),
      "-movflags", "+faststart",
      temporary,
    ], { timeout: 600_000, maxBuffer: 8 * 1024 * 1024 });
  });
  const probed = await probeTimelineEditSource(input.output, null);
  if (probed.frameCount !== input.frames || probed.fpsNumerator !== input.fps * probed.fpsDenominator) {
    throw new Error(`The piece ${input.output.filename} has ${probed.frameCount} frames at ${probed.fpsNumerator}/${probed.fpsDenominator} fps; expected ${input.frames} at ${input.fps}.`);
  }
}

const SPLIT_KEY = "__zerobandwidthFilmMultishotSplits";
const SPLIT_WAIT_KEY = "__zerobandwidthFilmMultishotSplitWaits";
const SPLIT_ERRORS_KEY = "__zerobandwidthFilmMultishotSplitErrors";
function splitting(): Set<string> {
  const g = globalThis as typeof globalThis & { [SPLIT_KEY]?: Set<string> };
  g[SPLIT_KEY] ??= new Set<string>();
  return g[SPLIT_KEY];
}
/** Takes whose Run has been settled and whose split waits for the worker to mark that Run succeeded. */
function waitingToSplit(): Set<string> {
  const g = globalThis as typeof globalThis & { [SPLIT_WAIT_KEY]?: Set<string> };
  g[SPLIT_WAIT_KEY] ??= new Set<string>();
  return g[SPLIT_WAIT_KEY];
}
/** How long a settled take's split waits for its Run to be marked succeeded (the worker frees the GPU in between). */
export const FILM_MULTISHOT_SPLIT_WAIT_MS = 30 * 60_000;
const SPLIT_POLL_MS = 2_000;
function splitErrors(): Map<string, string> {
  const g = globalThis as typeof globalThis & { [SPLIT_ERRORS_KEY]?: Map<string, string> };
  g[SPLIT_ERRORS_KEY] ??= new Map<string, string>();
  return g[SPLIT_ERRORS_KEY];
}

/**
 * CUT A FINISHED TAKE INTO ITS SHOTS' PIECES. Idempotent: a piece already recorded is kept; only missing ones are cut.
 * Started by the worker when it settles the take, and again by the artist's "Cut the pieces" if a cut failed or the
 * process restarted first. Refused unless the take's Run succeeded and recorded exactly this video.
 */
export async function splitFilmMultishotTake(
  input: { readonly candidateId: string; readonly projectId?: string },
  overrides: Partial<FilmMultishotTakeDependencies> = {},
): Promise<{ readonly pieces: number; readonly cut: number }> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await dependencies.getCandidate(input.candidateId);
  if (
    !render || render.lane !== "ltx-clip-candidate" || render.candidateKind !== FILM_MULTISHOT_TAKE_CANDIDATE_KIND
    || (input.projectId !== undefined && render.projectId !== input.projectId)
  ) {
    throw new FilmMultishotTakeError("That is not a multi-shot take.", 404);
  }
  const proven = provenTake(render, dependencies);
  if (!proven) throw new FilmMultishotTakeError("Only a finished multi-shot take whose Run recorded this exact video can be cut into its shots.", 409);
  if (splitting().has(render.id)) return { pieces: proven.source.shots.length, cut: 0 };
  splitting().add(render.id);
  try {
    const { source, output } = proven;
    const counted = await dependencies.countFrames(output, proven.job.id);
    const withAudio = await dependencies.hasAudio(output);
    const existing = (await dependencies.listRenders()).filter((row) => row.candidateKind === FILM_MULTISHOT_PIECE_CANDIDATE_KIND && row.multishotPiece?.parentId === render.id);
    let cut = 0;
    for (const [index, shot] of source.shots.entries()) {
      const k = index + 1;
      if (existing.some((row) => row.multishotPiece?.shot === k && row.status === "completed")) continue;
      const outFrame = Math.min(shot.outFrame, counted.frameCount);
      if (outFrame - shot.inFrame < 1) throw new Error(`The take has ${counted.frameCount} frames; shot ${k}'s piece starts at frame ${shot.inFrame}.`);
      const video: ComfyRef = { filename: `shot-${k}.mp4`, subfolder: piecesFolder(source), type: "output" };
      await dependencies.cutPiece({ source: output, inFrame: shot.inFrame, frames: outFrame - shot.inFrame, fps: source.fps, withAudio, output: video });
      const identity = await dependencies.identify(video);
      const created = await dependencies.createPiece({
        id: pieceId(render.id, k),
        projectId: source.projectId,
        shotId: shot.shotId,
        sourceClip: stillRef(shot.still),
        video,
        prompt: source.paragraph,
        seed: source.seed,
        multishotPiece: { parentId: render.id, shot: k, inFrame: shot.inFrame, outFrame, sha256: identity.sha256, byteLength: identity.byteLength },
      });
      if (created.outcome === "diverged") throw new Error(`Another record already holds shot ${k}'s piece id.`);
      cut += 1;
    }
    splitErrors().delete(render.id);
    return { pieces: source.shots.length, cut };
  } catch (error) {
    if (!(error instanceof FilmMultishotTakeError)) console.error(`Cutting multi-shot take ${render.id} into its shots failed`, error);
    const shown = error instanceof FilmMultishotTakeError ? error.message : "The take could not be cut into its shots; the reason is in the server log.";
    splitErrors().set(render.id, shown);
    throw error instanceof FilmMultishotTakeError ? error : new FilmMultishotTakeError(shown, 500, { cause: error });
  } finally {
    splitting().delete(render.id);
  }
}

/**
 * The worker's wake-up when it settles a take. The worker settles the candidate BEFORE it frees the GPU and marks the
 * Run succeeded, and a piece is cut only from a proven take, so this waits (in the background) until the Run is
 * succeeded, then cuts; a Run that fails or stops instead is left alone. A failure is shown and "Cut the pieces again"
 * retries it.
 */
export function kickFilmMultishotSplit(candidateId: string, overrides: Partial<FilmMultishotTakeDependencies> = {}): Promise<void> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  if (waitingToSplit().has(candidateId)) return Promise.resolve();
  waitingToSplit().add(candidateId);
  return (async () => {
    try {
      const deadline = Date.now() + FILM_MULTISHOT_SPLIT_WAIT_MS;
      for (;;) {
        const render = await dependencies.getCandidate(candidateId);
        const job = render ? dependencies.getJob(render.promptId) : null;
        if (!render || !job || job.status === "failed" || job.status === "stopped") return;
        if (job.status === "succeeded") break;
        if (Date.now() > deadline) {
          splitErrors().set(candidateId, "The take's Run was not marked finished in time to be cut.");
          return;
        }
        await dependencies.wait(SPLIT_POLL_MS);
      }
      await splitFilmMultishotTake({ candidateId }, overrides);
    } catch {
      /* recorded for the panel; "Cut the pieces again" retries */
    } finally {
      waitingToSplit().delete(candidateId);
    }
  })();
}

/* ─────────────────────────────── projection ─────────────────────────────── */

function takeState(render: IngredientsRender, job: JobRecord | null, piecesDone: boolean): FilmMultishotTakeState {
  if (render.status === "completed") return piecesDone ? "completed" : "cutting";
  if (render.status === "failed") return job?.status === "stopped" ? "stopped" : "failed";
  if (job?.status === "claimed" || job?.status === "running") return "rendering";
  if (job && (job.status === "failed" || job.status === "stopped")) return job.status;
  return "queued";
}

async function findProject(projectId: string, dependencies: FilmMultishotTakeDependencies) {
  return dependencies.getProject(projectId);
}

/** Every multi-shot take that holds `shotId`, with each shot's piece; null when the shot is unknown. */
export async function projectFilmMultishot(
  input: { readonly projectId: string; readonly shotId: string },
  overrides: Partial<FilmMultishotTakeDependencies> = {},
): Promise<FilmMultishotProjection | null> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const project = await findProject(input.projectId, dependencies);
  const shot = project?.shots.find((row) => row.id === input.shotId) ?? null;
  if (!project || !shot) return null;
  const hostRefusal = filmMultishotHostRefusal(dependencies.hardwareProfileId());
  /* Off the Spark there is nothing to offer: no candidate store is opened. */
  if (hostRefusal) return { hostRefusal, groups: [], takes: [], running: false };
  const groups = filmMultishotGroupsFor(project.shots, shot.id).map((group): FilmMultishotGroupView => (
    "refusal" in group.plan ? { shotIds: group.shotIds, refusal: group.plan.refusal, plan: null } : { shotIds: group.shotIds, refusal: null, plan: group.plan }
  ));
  const renders = (await dependencies.listRenders()).filter((row) => row.lane === "ltx-clip-candidate" && row.projectId === project.id);
  const pieces = renders.filter((row) => row.candidateKind === FILM_MULTISHOT_PIECE_CANDIDATE_KIND && row.status === "completed");
  const takes: FilmMultishotTakeView[] = [];
  for (const render of renders) {
    if (render.candidateKind !== FILM_MULTISHOT_TAKE_CANDIDATE_KIND) continue;
    const job = dependencies.getJob(render.promptId);
    const source = snapshotOf(job);
    if (!source || !source.shots.some((row) => row.shotId === shot.id)) continue;
    const views = source.shots.map((row, index): FilmMultishotPieceView => {
      const piece = pieces.find((candidate) => candidate.multishotPiece?.parentId === render.id && candidate.multishotPiece.shot === index + 1) ?? null;
      const owner = project.shots.find((candidate) => candidate.id === row.shotId) ?? null;
      const frames = piece?.multishotPiece ? piece.multishotPiece.outFrame - piece.multishotPiece.inFrame : row.outFrame - row.inFrame;
      return {
        shotId: row.shotId,
        shot: index + 1,
        candidateId: piece?.id ?? null,
        video: piece?.video ?? null,
        seconds: frames / source.fps,
        inUse: Boolean(piece?.video && owner && sameRef(owner.clip, piece.video)),
      };
    });
    const state = takeState(render, job, views.every((view) => view.candidateId !== null));
    takes.push({
      id: render.id,
      state,
      error: render.error ?? (
        state === "failed" || state === "stopped" ? job?.lastError ?? null
          : state === "cutting" ? splitErrors().get(render.id) ?? (
            splitting().has(render.id) || waitingToSplit().has(render.id) || job?.status !== "succeeded" ? null
              /* Nothing is cutting it (the app restarted between the take and its pieces): say so, never spin. */
              : "Its pieces are not cut yet."
          )
          : null
      ),
      paragraph: source.paragraph,
      seed: source.seed,
      shotIds: source.shots.map((row) => row.shotId),
      pieces: views,
      video: render.video ?? null,
      createdAt: render.createdAt,
    });
  }
  takes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { hostRefusal: null, groups, takes, running: takes.some((take) => take.state === "queued" || take.state === "rendering" || (take.state === "cutting" && take.error === null)) };
}

/* ─────────────────────────────── admission ─────────────────────────────── */

export async function admitFilmMultishotTake(
  input: {
    readonly projectId: string;
    readonly shotIds: unknown;
    readonly paragraph: unknown;
    readonly seed: unknown;
  },
  overrides: Partial<FilmMultishotTakeDependencies> = {},
): Promise<FilmMultishotProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };

  /* THE MACHINE FIRST: nothing is read, compiled or staged where the graph does not run. */
  const hostRefusal = filmMultishotHostRefusal(dependencies.hardwareProfileId());
  if (hostRefusal) throw new FilmMultishotTakeError(hostRefusal, 409);

  let request;
  try {
    request = assertFilmMultishotTakeRequest(input);
  } catch (error) {
    throw new FilmMultishotTakeError(error instanceof FilmMultishotTakeContractError ? error.message : "The take request is invalid.", 400, { cause: error });
  }
  if (!Array.isArray(input.shotIds) || !input.shotIds.every((id) => typeof id === "string")) {
    throw new FilmMultishotTakeError("Name the shots of the take.", 400);
  }

  const project = await dependencies.getProject(input.projectId);
  if (!project) throw new FilmMultishotTakeError("Project not found.", 404);
  const plan = planFilmMultishot(project.shots, input.shotIds as string[]);
  if ("refusal" in plan) throw new FilmMultishotTakeError(plan.refusal, 409);
  const shots = plan.pieces.map((piece) => project.shots.find((row) => row.id === piece.shotId) as Shot);
  const first = shots[0];
  if (shots.some((row) => Boolean(row.promptId))) throw new FilmMultishotTakeError("Wait for the shots' current renders to finish.", 409);

  /* THE TAKE'S SIZE: the shots' own canvas at the film's render size, on the two-stage grid. */
  const dims = ltxClipDims(first.width, first.height, resolveLtxTargetPixels({ pinnedBudgetId: first.ltxRenderBudgetId, projectBudgetId: project.ltxRenderBudgetId }));
  const geometry = ltxTwoStageGeometryRefusal(dims.width, dims.height, { width: first.width, height: first.height });
  if (geometry) throw new FilmMultishotTakeError(geometry, 409);

  /* EACH STILL, by its bytes: the take opens on exactly what the shots show now. */
  let stills;
  try {
    stills = await Promise.all(plan.pieces.map(async (piece) => {
      const extension = filmMultishotStillExtension(piece.still.filename);
      const identity = await dependencies.identify(piece.still);
      return {
        filename: piece.still.filename,
        subfolder: piece.still.subfolder ?? "",
        type: piece.still.type === "input" ? "input" as const : "output" as const,
        sha256: identity.sha256,
        byteLength: identity.byteLength,
        extension,
      };
    }));
  } catch (error) {
    throw new FilmMultishotTakeError(
      error instanceof FilmMultishotTakeContractError ? error.message : "A shot's still could not be read; draw it again.",
      409,
      { cause: error },
    );
  }

  const runId = dependencies.newRunId();
  let payload;
  try {
    payload = createFilmMultishotTakePayload(filmMultishotTakeSourceSnapshot({
      projectId: project.id,
      shotId: first.id,
      candidateId: runId,
      packageId: filmMultishotPackage(plan.pieces.length)?.packageId ?? "",
      shots: plan.pieces.map((piece, index) => ({
        shotId: piece.shotId,
        still: stills[index],
        startFrame: piece.startFrame,
        inFrame: piece.inFrame,
        outFrame: piece.outFrame,
      })),
      paragraph: request.paragraph,
      seed: request.seed,
      width: dims.width,
      height: dims.height,
      fps: plan.fps,
      frames: plan.frames,
      durationSeconds: plan.durationSeconds,
      outputPrefix: filmMultishotTakeOutputPrefix(project.slug, slugify(first.label)),
    }));
  } catch (error) {
    if (!(error instanceof FilmMultishotTakeContractError)) console.error("Building a multi-shot take's source failed", error);
    throw new FilmMultishotTakeError(error instanceof FilmMultishotTakeContractError ? error.message : "The take's source is invalid.", 409, { cause: error });
  }
  const source = filmMultishotTakeSourceSnapshot(payload.resource.sourceSnapshot);

  let compilation;
  try {
    compilation = await dependencies.compile({ artifactId: payload.package.artifactId, expectedRevisionId: filmMultishotRevisionId(plan.pieces.length), bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    console.error(`Compiling the pinned ${payload.package.artifactId} Workflow Package failed`, error);
    throw new FilmMultishotTakeError(`The pinned ${payload.package.artifactId} Workflow Package is unavailable on this machine.`, 503, { cause: error });
  }

  /* EVERY STILL, frozen into a Run-owned input named by its hash. */
  const staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>[] = [];
  try {
    for (const [index, still] of source.shots.map((row) => row.still).entries()) {
      staged.push(await dependencies.stageInput({
        runId,
        role: labMultishotImageRole(index + 1),
        ordinal: 0,
        mediaKind: "image",
        sourcePath: dependencies.sourcePath(stillRef(still)),
        extension: still.extension,
        expectedSource: { sha256: still.sha256, byteLength: still.byteLength },
      }));
    }
  } catch (error) {
    for (const input of staged) { try { await dependencies.discardInput(input); } catch { /* swept by recovery */ } }
    throw new FilmMultishotTakeError("A shot's still changed while it was being frozen for the take; try again.", 409, { cause: error });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: runId,
      resourceType: FILM_MULTISHOT_TAKE_RESOURCE_TYPE,
      resourceId: runId,
      /* PROJECT AND FIRST-SHOT SCOPED at the clip stage: the ledger keeps every other Run off that Shot while this one is active. */
      projectId: project.id,
      shotId: first.id,
      stage: "clip",
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          preparedInputArtifacts: staged.map((input, index) => ({
            role: input.role,
            mediaKind: input.mediaKind,
            cardinality: "one" as const,
            slotId: index === 0 ? "referenceImage" : labMultishotImageSlotId(index + 1),
            artifact: { sha256: input.sha256, byteLength: input.byteLength, locator: input.locator },
          })),
        });
        dependencies.registerInputBundle({ prepared: staged, receiptEvents: receipt.events });
        return receipt;
      },
    });
  } catch (error) {
    for (const input of staged) { try { await dependencies.discardInput(input); } catch { /* swept by recovery */ } }
    if (error instanceof Error && (error.message.includes("ACTIVE_JOB_EXISTS") || error.message.includes("MAINTENANCE_IN_PROGRESS"))) {
      throw new FilmMultishotTakeError(
        error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Project maintenance is active; no take was started."
          : `Another render owns ${first.label} right now; wait for it to finish.`,
        409,
        { cause: error },
      );
    }
    throw new FilmMultishotTakeError("The take could not be started.", 500, { cause: error });
  }

  const identityOf = { id: job.id, resourceType: FILM_MULTISHOT_TAKE_RESOURCE_TYPE, resourceId: runId };
  let claim;
  try {
    claim = await dependencies.createCandidate({
      id: runId,
      runId: job.id,
      projectId: project.id,
      shotId: first.id,
      candidateKind: FILM_MULTISHOT_TAKE_CANDIDATE_KIND,
      /* The take opens on shot 1's still: the record names it where a clip candidate names the clip it was made from. */
      sourceClip: stillRef(source.shots[0].still),
      prompt: request.paragraph,
      effectId: "multishot",
      effectLabel: TAKE_LABEL,
      seed: request.seed,
    });
  } catch (error) {
    /* An unknown store state is not proof of failure: the Run stays admitting for reconciliation. */
    try { dependencies.ensureWorker(); } catch { /* the admitting Run is the recovery cursor */ }
    throw new FilmMultishotTakeError("The take is durably prepared, but its result could not be recorded yet.", 503, { cause: error });
  }
  if (claim.outcome === "diverged") {
    const reason = "Another result already holds this take's id.";
    dependencies.failAdmission(identityOf, reason);
    throw new FilmMultishotTakeError(reason, 409);
  }

  let activated = dependencies.activate(identityOf);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    if (replay?.kind === "workflow-package" && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")) {
      activated = replay;
    } else {
      const stopped = replay?.status === "admitting" && replay.stopRequested;
      const reason = stopped ? "The take was stopped before it started." : "The take could not activate its initialized receipt.";
      try {
        await dependencies.failCandidate({ id: runId, runId: job.id, reason });
      } catch (error) {
        throw new FilmMultishotTakeError(`${reason} Its result is held for reconciliation.`, 503, { cause: error });
      }
      if (stopped) dependencies.stopAdmission(identityOf);
      else dependencies.failAdmission(identityOf, reason);
      throw new FilmMultishotTakeError(reason, 409);
    }
  }

  /* Activation is the point of no return; a failed worker kick is resumed by startup reconciliation. */
  try { dependencies.ensureWorker(); } catch { /* durable queue ownership is authoritative */ }

  const projection = await projectFilmMultishot({ projectId: project.id, shotId: first.id }, overrides);
  if (!projection) throw new FilmMultishotTakeError("The take is queued, but the shot is no longer readable.", 503);
  return projection;
}

/* ─────────────────────────────── pieces, for the take stack ─────────────────────────────── */

/** A recorded piece of this exact project and shot, cut from a take whose Run is proven, with that take and its Run. */
async function provenPiecesOf(
  projectId: string,
  shotId: string,
  dependencies: FilmMultishotTakeDependencies,
): Promise<{ readonly render: IngredientsRender; readonly parent: IngredientsRender; readonly source: FilmMultishotTakeSourceSnapshot; readonly job: JobRecord }[]> {
  const renders = await dependencies.listRenders();
  const proven: { render: IngredientsRender; parent: IngredientsRender; source: FilmMultishotTakeSourceSnapshot; job: JobRecord }[] = [];
  for (const render of renders) {
    const piece = render.multishotPiece ?? null;
    if (!piece || render.lane !== "ltx-clip-candidate" || render.candidateKind !== FILM_MULTISHOT_PIECE_CANDIDATE_KIND
      || render.projectId !== projectId || render.shotId !== shotId || render.status !== "completed" || !render.video) continue;
    const parent = renders.find((row) => row.id === piece.parentId) ?? null;
    if (!parent || parent.candidateKind !== FILM_MULTISHOT_TAKE_CANDIDATE_KIND || parent.projectId !== projectId) continue;
    const take = provenTake(parent, dependencies);
    const planned = take?.source.shots[piece.shot - 1];
    if (!take || !planned || planned.shotId !== render.shotId) continue;
    proven.push({ render, parent, source: take.source, job: take.job });
  }
  return proven;
}

/**
 * THIS SHOT'S PIECES, AS THE TAKE STACK READS THEM: each recorded piece of a multi-shot take, with the take and the Run it
 * was cut from, checked the way `useFilmMultishotPiece` checks a piece (this project and shot, a finished piece, a take
 * whose Run recorded exactly that take, the frames that take planned for this shot). A read: nothing is written, and a
 * piece that does not prove its take is left out, so its entry stays what it was.
 */
export async function readShotTakePieces(projectId: string, shotId: string, overrides: Partial<FilmMultishotTakeDependencies> = {}): Promise<TakeStackPiece[]> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  return (await provenPiecesOf(projectId, shotId, dependencies)).map(({ render, parent, source, job }): TakeStackPiece => {
    const piece = render.multishotPiece!;
    return {
      candidateId: render.id,
      ref: render.video!,
      sha256: piece.sha256,
      byteLength: piece.byteLength,
      takeCandidateId: parent.id,
      takeRunId: job.id,
      takeReceipt: dependencies.hasReceipt(job.id),
      shotIds: source.shots.map((row) => row.shotId),
      position: piece.shot,
      seconds: source.fps > 0 ? (piece.outFrame - piece.inFrame) / source.fps : null,
    };
  });
}

/* ─────────────────────────────── use and stop ─────────────────────────────── */

/**
 * Use one shot's piece as that shot's take. Refused unless the piece is this shot's, its take's Run succeeded and
 * recorded exactly the take it was cut from, the piece's frames are the ones that Run planned for this shot, and the
 * file on disk is still the bytes the cut recorded. The piece is a derivative of the take, so the Shot records no Run.
 */
export async function useFilmMultishotPiece(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<FilmMultishotTakeDependencies> = {},
): Promise<FilmMultishotProjection & { readonly shot: Shot }> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await dependencies.getCandidate(input.candidateId);
  const piece = render?.multishotPiece ?? null;
  if (
    !render || !piece
    || render.lane !== "ltx-clip-candidate" || render.candidateKind !== FILM_MULTISHOT_PIECE_CANDIDATE_KIND
    || render.projectId !== input.projectId || render.shotId !== input.shotId
  ) {
    throw new FilmMultishotTakeError("That piece does not belong to this shot.", 404);
  }
  const refuse = (why: string) => new FilmMultishotTakeError(`Only a piece cut from a finished take, exactly as recorded, can be used: ${why}.`, 409);
  if (render.status !== "completed" || !render.video) throw refuse("it is not finished");
  const parent = await dependencies.getCandidate(piece.parentId);
  const proven = parent && parent.candidateKind === FILM_MULTISHOT_TAKE_CANDIDATE_KIND ? provenTake(parent, dependencies) : null;
  if (!proven) throw refuse("its take's Run did not record the take it was cut from");
  const planned = proven.source.shots[piece.shot - 1];
  if (!planned || planned.shotId !== input.shotId || planned.inFrame !== piece.inFrame || piece.outFrame > planned.outFrame || piece.outFrame <= piece.inFrame) {
    throw refuse("its frames are not the ones its take planned for this shot");
  }
  let identity;
  try {
    identity = await dependencies.identify(render.video);
  } catch (error) {
    throw new FilmMultishotTakeError("The piece's file is missing from disk.", 409, { cause: error });
  }
  if (identity.sha256 !== piece.sha256 || identity.byteLength !== piece.byteLength) throw refuse("the file on disk is not the bytes the cut recorded");
  const commit = await dependencies.useCandidate(input.projectId, input.shotId, { video: render.video, runId: null });
  if (commit.outcome === "shot-not-found") throw new FilmMultishotTakeError("Shot not found.", 404);
  if (commit.outcome === "busy") throw new FilmMultishotTakeError("Wait for the shot's current render to finish.", 409);
  const projection = await projectFilmMultishot(input, overrides);
  if (!projection || !commit.shot) throw new FilmMultishotTakeError("Shot not found.", 404);
  return { ...projection, shot: commit.shot };
}

/** Ask a queued or running take to stop; the worker settles it. */
export async function stopFilmMultishotTake(
  input: { readonly projectId: string; readonly shotId: string; readonly candidateId: string },
  overrides: Partial<FilmMultishotTakeDependencies> = {},
): Promise<FilmMultishotProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const render = await dependencies.getCandidate(input.candidateId);
  if (!render || render.candidateKind !== FILM_MULTISHOT_TAKE_CANDIDATE_KIND || render.projectId !== input.projectId) {
    throw new FilmMultishotTakeError("That is not a take of this film.", 404);
  }
  const job = dependencies.getJob(render.promptId);
  if (job && job.kind === "workflow-package" && job.resourceType === FILM_MULTISHOT_TAKE_RESOURCE_TYPE && job.resourceId === render.id
    && (job.status === "admitting" || job.status === "queued" || job.status === "claimed" || job.status === "running")) {
    dependencies.requestStop(job.id);
  }
  const projection = await projectFilmMultishot(input, overrides);
  if (!projection) throw new FilmMultishotTakeError("Shot not found.", 404);
  return projection;
}
