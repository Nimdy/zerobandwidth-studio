import "server-only";
import { DIRECTION_REQUIRED_MESSAGE, storyboardDirectionDecided } from "@/lib/projects/directions";
import { randomUUID } from "node:crypto";
import { projectCastPolicy } from "@/lib/projects/cast-policy";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { getCharacter } from "@/lib/projects/character-store";
import type { Project } from "@/lib/projects/types";
import { resolveCharacterSource } from "@/lib/projects/character-source";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  latestWorkflowPackageJobForResource,
  stopWorkflowPackageJobAdmission,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  claimStoryboardPanelRender,
  failStoryboardPanelRender,
  getProject,
  getStoryboardBoard,
  type StoryboardPanelClaimOptions,
} from "@/lib/projects/store";
import {
  createStoryboardPanelFilmSketchPayload,
  createStoryboardPanelReferenceSketchPayload,
  createStoryboardPanelSketchPayload,
  createStoryboardPanelWordsSketchPayload,
  STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ORDINAL,
  STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ROLE,
  STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ORDINAL,
  STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ROLE,
  STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID,
  STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID,
  STORYBOARD_PANEL_SKETCH_PACKAGE_ID,
  STORYBOARD_PANEL_SKETCH_PACKAGE_REVISION,
  STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
  storyboardPanelFilmSketchHostRefusal,
  storyboardPanelFilmDrawnSketch,
  storyboardPanelFilmSketchPackageFor,
  storyboardPanelFilmSourceSnapshotNow,
  storyboardPanelQuickSourceSnapshotNow,
  storyboardPanelReferencePackageFor,
  storyboardPanelReferenceSourceSnapshotNow,
  storyboardPanelSketchSourceSha256Now,
  storyboardPanelWordsSketchPackageFor,
  storyboardPanelWordsSourceSnapshot,
  storyboardSketchInputExtension,
  type StoryboardPanelReferenceSourceSnapshot,
  type StoryboardPanelFilmSourceSnapshot,
} from "@/lib/projects/storyboard-panel-workflow-package-contract";
import { filmSketchNamesIn, type FilmPanelSketchDescription } from "@/lib/projects/film-board-sketch";
import {
  filmPanelSketchReaders,
  filmSketchForbiddenNames,
  resolveFilmPanelSketch,
  type FilmPanelSketchResolution,
} from "@/lib/projects/film-board-sketch-server";
import { listCharacters } from "@/lib/projects/character-store";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "@/lib/projects/workflow-package-job-contract";
import {
  isStoryboardWordsSketchEngine,
  storyboardBoardSketchAnchor,
  storyboardBoardSketchEngine,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardSketchFigures,
  storyboardBoardStyleContract,
  storyboardPanelIsDerivedLanding,
  storyboardSceneSetting,
  storyboardSketchEngineHardwareRefusal,
  type StoryboardBoardV1,
  type StoryboardPanelV1,
  type StoryboardWordsSketchEngine,
} from "@/lib/projects/storyboard-board-types";

/**
 * Admission for one panel sketch Run.
 *
 * The same nine-step ladder as `item-workflow-package-server.ts`, kept in the
 * same order and with the same failure statuses, because that ladder encodes
 * decisions that are easy to get subtly wrong: an indeterminate CAS is a 503
 * with the Run left `admitting` (so startup reconciliation can replay it), not
 * a 500 that strands the resource; activation is the point of no return, after
 * which a failed worker kick cannot roll anything back.
 *
 * PROJECT-SCOPED, unlike the item lane: `createAdmitting` is given a real
 * `projectId` and no shot or stage. The ledger trigger ABORTs any other shape
 * for this resource type, so a mistake here fails loudly at the database rather
 * than producing a Run nothing can clean up.
 */

export type StoryboardPanelSketchPhase =
  | "idle"
  | "queued"
  | "rendering"
  | "completed"
  | "failed";

export interface StoryboardPanelSketchProjection {
  readonly phase: StoryboardPanelSketchPhase;
  readonly panel: StoryboardPanelV1;
  readonly runId: string | null;
  readonly error: string | null;
}

export class StoryboardPanelSketchAdmissionError extends Error {
  readonly status: number;
  readonly code:
    | "not-found"
    | "active-run"
    | "source-conflict"
    | "admission-held"
    | "package-unavailable"
    | "no-direction"
    | "internal";
  readonly projection: StoryboardPanelSketchProjection | null;

  constructor(input: {
    code: StoryboardPanelSketchAdmissionError["code"];
    message: string;
    status: number;
    projection?: StoryboardPanelSketchProjection | null;
    cause?: unknown;
  }) {
    super(input.message, input.cause === undefined ? undefined : { cause: input.cause });
    this.name = "StoryboardPanelSketchAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
  }
}

export interface StoryboardPanelSketchDependencies {
  getBoard: typeof getStoryboardBoard;
  /*
   * The PROJECT, not just its board, because the panel raster derives from the
   * project's canvas -- a portrait project draws portrait panels. Injected like
   * every other dependency so the admission path stays testable.
   */
  getProject: typeof getProject;
  activeJob: typeof activeWorkflowPackageJobForResource;
  latestJob: typeof latestWorkflowPackageJobForResource;
  compile: typeof compileWorkflowPackage;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  claimPanel: typeof claimStoryboardPanelRender;
  failPanel: typeof failStoryboardPanelRender;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  ensureWorker(): void;
  /* THE REFERENCE ENGINE'S OWN NEEDS (2026-09-04): the official character, and the two hash-bound Run inputs. */
  getCharacter: typeof getCharacter;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  sourcePath: typeof refToPath;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  /** The machine's hardware profile id, asked before a Spark-only engine compiles anything (#165). */
  hardwareProfileId(): string;
  /**
   * A FILM PANEL'S SKETCH (issue #255): what it is drawn from beyond the panel, or null for a panel the board's engine
   * draws as before (`film-board-sketch-server`). Asked before any engine is.
   */
  filmSketch(project: Project, board: StoryboardBoardV1, panel: StoryboardPanelV1): Promise<FilmPanelSketchResolution | null>;
  /** The library's character names, which a Film sketch's words must never carry. */
  libraryNames(): Promise<readonly string[]>;
  /** The Run id an engine with Run-owned inputs names its inputs by; the Director's one-image authorization reserves its own. */
  newRunId(): string;
}

const DEPENDENCIES: StoryboardPanelSketchDependencies = {
  getBoard: getStoryboardBoard,
  getProject,
  activeJob: activeWorkflowPackageJobForResource,
  latestJob: latestWorkflowPackageJobForResource,
  compile: compileWorkflowPackage,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  claimPanel: claimStoryboardPanelRender,
  failPanel: failStoryboardPanelRender,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
  getJob,
  ensureWorker: ensureGpuJobWorker,
  getCharacter,
  stageInput: stageWorkflowPackageRunInput,
  discardInput: discardUnregisteredWorkflowPackageRunInput,
  sourcePath: refToPath,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  hardwareProfileId: () => currentRuntimePolicy().id,
  filmSketch: (project, board, panel) => resolveFilmPanelSketch(project, board, panel),
  libraryNames: async () => (await listCharacters()).map((character) => character.name),
  newRunId: () => randomUUID(),
};

async function findPanel(
  projectId: string,
  panelId: string,
  dependencies: StoryboardPanelSketchDependencies,
): Promise<StoryboardPanelV1 | null> {
  const board = await dependencies.getBoard(projectId);
  return board?.panels.find((panel) => panel.id === panelId) ?? null;
}

/*
 * The board alongside the panel, for the ONE caller that needs it: admission,
 * which must hash the board's style contract into the composed prompt so the
 * bytes match what the store re-derives at claim time.
 *
 * Kept separate from `findPanel` rather than widening it, because `findPanel`
 * has twenty callers that want only the panel and widening it would churn all
 * of them to read `.panel` for no gain.
 */
async function findPanelWithBoard(
  projectId: string,
  panelId: string,
  dependencies: StoryboardPanelSketchDependencies,
): Promise<{ panel: StoryboardPanelV1; board: StoryboardBoardV1 } | null> {
  const board = await dependencies.getBoard(projectId);
  const panel = board?.panels.find((entry) => entry.id === panelId) ?? null;
  return board && panel ? { panel, board } : null;
}

function phaseFor(panel: StoryboardPanelV1, job: JobRecord | null): StoryboardPanelSketchPhase {
  if (job) {
    if (job.status === "running" || job.status === "claimed") return "rendering";
    if (job.status === "queued" || job.status === "admitting") return "queued";
  }
  if (panel.renderError) return "failed";
  return panel.art ? "completed" : "idle";
}

async function projectionOrNull(
  projectId: string,
  panelId: string,
  dependencies: StoryboardPanelSketchDependencies,
): Promise<StoryboardPanelSketchProjection | null> {
  const panel = await findPanel(projectId, panelId, dependencies);
  if (!panel) return null;
  const active = dependencies.activeJob(STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE, panelId);
  const latest = active ?? dependencies.latestJob(STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE, panelId);
  return {
    phase: phaseFor(panel, active),
    panel,
    runId: active?.id ?? panel.artRunId ?? latest?.id ?? null,
    error: panel.renderError,
  };
}

/** A pure read. Only the durable worker advances or settles a Run. */
export async function projectStoryboardPanelSketch(
  projectId: string,
  panelId: string,
  dependencyOverrides: Partial<StoryboardPanelSketchDependencies> = {},
): Promise<StoryboardPanelSketchProjection | null> {
  return projectionOrNull(projectId, panelId, { ...DEPENDENCIES, ...dependencyOverrides });
}

function admissionFailureReason(outcome: string): string {
  switch (outcome) {
    case "missing":
      return "The panel no longer exists.";
    case "busy":
      return "Another sketch Run already owns this panel.";
    case "diverged":
      /*
       * The most likely real cause, and the message says so: the producer
       * edited the prompt or the seed between opening the editor and pressing
       * Generate, so the stored panel no longer matches the payload that was
       * built from it.
       */
      return "The panel changed after this Run was prepared. Try again.";
    default:
      return `The panel sketch source could not be claimed (${outcome}).`;
  }
}

export async function admitStoryboardPanelSketch(
  input: { readonly projectId: string; readonly panelId: string },
  dependencyOverrides: Partial<StoryboardPanelSketchDependencies> = {},
): Promise<StoryboardPanelSketchProjection> {
  const dependencies = { ...DEPENDENCIES, ...dependencyOverrides };

  const found = await findPanelWithBoard(input.projectId, input.panelId, dependencies);
  if (!found) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "not-found",
      message: "Panel not found.",
      status: 404,
    });
  }
  const { panel, board } = found;
  /* A sketch is drawn inside the chosen direction (#167): its world, palette and look are the sketch's style. */
  if (!storyboardDirectionDecided(board)) {
    throw new StoryboardPanelSketchAdmissionError({ code: "no-direction", message: DIRECTION_REQUIRED_MESSAGE, status: 409 });
  }

  const active = dependencies.activeJob(STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE, panel.id);
  if (active) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "active-run",
      message: "A sketch Run is already active for this panel.",
      status: 409,
      projection: await projectionOrNull(input.projectId, panel.id, dependencies),
    });
  }

  /*
   * The project, for its canvas. `findPanelWithBoard` above proves the board
   * exists, so this is defensive rather than expected -- but the raster derives
   * from the canvas, and guessing one would hash bytes the store disagrees with.
   */
  const project = await dependencies.getProject(input.projectId);
  if (!project) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "not-found",
      message: "Project not found.",
      status: 404,
    });
  }

  /*
   * A FILM PANEL FIRST (issue #255): over its place's picture where the project
   * holds one and this machine runs the klein edit graph, whatever the board's
   * engine; otherwise from its words on the board's engine, below, with the
   * board's drawing medium in place of a Film style's film treatment.
   */
  let film: FilmPanelSketchResolution | null;
  try {
    film = await dependencies.filmSketch(project, board, panel);
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      message: `The Film panel's plan or place picture could not be read: ${error instanceof Error ? error.message : String(error)}`,
      status: 409,
      cause: error,
    });
  }
  if (film?.facts.place) {
    return admitStoryboardPanelFilmSketch({ input, panel, board, project, film, dependencies });
  }

  /*
   * THE MACHINE, before anything is composed, compiled or staged (#165): a
   * board saved on the Spark with a Spark-only engine, then read on the 5090,
   * is refused here by name rather than failing later on missing weights.
   */
  const engine = storyboardBoardSketchEngine(board);
  const hardwareRefusal = storyboardSketchEngineHardwareRefusal(engine, dependencies.hardwareProfileId());
  if (hardwareRefusal) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      message: hardwareRefusal,
      status: 409,
      projection: await projectionOrNull(input.projectId, panel.id, dependencies),
    });
  }

  /* A Film panel drawn from its words: the board's engine, in its drawing medium (issue #255). */
  if (film) {
    return admitStoryboardPanelFilmSketch({ input, panel, board, project, film, dependencies });
  }

  /* THE ENGINES (2026-09-04, #165): the board chose. The reference and comparison engines have their own admissions; the quick lane below is what it always was. */
  if (engine === "reference") {
    return admitStoryboardPanelReferenceSketch({ input, panel, board, project, dependencies });
  }
  if (isStoryboardWordsSketchEngine(engine)) {
    return admitStoryboardPanelWordsSketch({ input, panel, board, project, engine, dependencies });
  }

  let payload;
  try {
    payload = createStoryboardPanelSketchPayload({
      projectId: input.projectId,
      panel,
      styleContract: storyboardBoardStyleContract(board),
      fidelity: storyboardBoardSketchFidelity(board),
      medium: storyboardBoardSketchMedium(board),
      figures: storyboardBoardSketchFigures(board),
      /* The band's setting is inside the CAS token; "" when the band has none. */
      sceneSetting: storyboardSceneSetting(board, panel.sceneNumber),
      projectWidth: project.width,
      projectHeight: project.height,
      projectNobody: projectCastPolicy(project) === "none",
    });
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      message: error instanceof Error ? error.message : "The panel sketch source is invalid.",
      status: 409,
      cause: error,
    });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({
      artifactId: STORYBOARD_PANEL_SKETCH_PACKAGE_ID,
      expectedRevisionId: STORYBOARD_PANEL_SKETCH_PACKAGE_REVISION,
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "package-unavailable",
      message: `The pinned sketch Workflow Package is unavailable: ${
        error instanceof Error ? error.message : "unknown catalog error"
      }`,
      status: 503,
      cause: error,
    });
  }

  return admitPreparedPayload({ input, panel, payload, compilation, dependencies });
}

/**
 * THE LEDGER, THE CLAIM AND THE ACTIVATION, shared by both engines: from here
 * a prepared payload is admitted exactly as the quick lane always admitted
 * one. The reference engine passes its own Run id (its inputs are already
 * named by it) and a broom for the bytes it staged.
 */
async function admitPreparedPayload(args: {
  readonly input: { readonly projectId: string; readonly panelId: string };
  readonly panel: StoryboardPanelV1;
  readonly payload: ReturnType<typeof createStoryboardPanelSketchPayload>;
  readonly compilation: Awaited<ReturnType<StoryboardPanelSketchDependencies["compile"]>>;
  readonly dependencies: StoryboardPanelSketchDependencies;
  readonly runId?: string;
  readonly discardStaged?: () => Promise<void>;
  /** The Run-owned inputs the reference engine staged, each with the slot it binds; declared on the receipt and registered with the Run. */
  readonly stagedInputs?: readonly { readonly prepared: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>; readonly slotId: "referenceImage" | "secondReferenceImage" }[];
}): Promise<StoryboardPanelSketchProjection> {
  const { input, panel, payload, compilation, dependencies, runId, discardStaged, stagedInputs = [] } = args;
  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      ...(runId ? { id: runId } : {}),
      resourceType: STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
      resourceId: panel.id,
      // PROJECT-SCOPED. No shot, no stage: the ledger trigger aborts any other
      // shape for this resource type.
      projectId: input.projectId,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          ...(stagedInputs.length > 0
            ? {
              preparedInputArtifacts: stagedInputs.map((entry) => ({
                role: entry.prepared.role,
                mediaKind: entry.prepared.mediaKind,
                cardinality: "one" as const,
                slotId: entry.slotId,
                artifact: { sha256: entry.prepared.sha256, byteLength: entry.prepared.byteLength, locator: entry.prepared.locator },
              })),
            }
            : {}),
        });
        if (stagedInputs.length > 0) {
          /* THE RUN OWNS ITS INPUTS: registered in the ledger's own transaction, so activation finds them and cleanup can sweep them. */
          dependencies.registerInputBundle({ prepared: stagedInputs.map((entry) => entry.prepared), receiptEvents: receipt.events });
        }
        return receipt;
      },
    });
  } catch (error) {
    /* A ledger write that failed leaves any Run-owned input bytes orphaned; the reference engine hands in the broom. */
    await discardStaged?.();
    if (error instanceof Error && (
      error.message.includes("ACTIVE_JOB_EXISTS")
      || error.message.includes("MAINTENANCE_IN_PROGRESS")
    )) {
      throw new StoryboardPanelSketchAdmissionError({
        code: "active-run",
        message: error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Project maintenance is active; no sketch Run was created."
          : "A sketch Run is already active for this panel.",
        status: 409,
        projection: await projectionOrNull(input.projectId, panel.id, dependencies),
        cause: error,
      });
    }
    throw new StoryboardPanelSketchAdmissionError({
      code: "internal",
      message: "The panel sketch Run could not be initialized.",
      status: 500,
      cause: error,
    });
  }

  const identity = { id: job.id, resourceType: job.resourceType!, resourceId: job.resourceId! };

  let claim;
  try {
    claim = await dependencies.claimPanel(
      input.projectId,
      panel.id,
      job.id,
      payload.resource.sourceSha256,
      /* the reference engine's character, and a Film sketch's facts, ride in the snapshot; the store verifies the rest */
      payload.recipe.id === STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID
        ? { referenceCast: (payload.resource.sourceSnapshot as { castReference?: StoryboardPanelClaimOptions["referenceCast"] }).castReference ?? null }
        : payload.recipe.id === STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID
          ? { film: (payload.resource.sourceSnapshot as unknown as StoryboardPanelFilmSourceSnapshot).facts }
          : {},
    );
  } catch (error) {
    /*
     * An unknown store state is NOT proof of failure. The Run stays `admitting`
     * so startup reconciliation can replay the CAS safely, and the producer is
     * told it is prepared rather than told it failed.
     */
    try {
      dependencies.ensureWorker();
    } catch {
      // The admitting Run remains the durable recovery cursor.
    }
    throw new StoryboardPanelSketchAdmissionError({
      code: "admission-held",
      message: "The sketch Run is durably prepared, but panel ownership could not be verified yet.",
      status: 503,
      projection: await projectionOrNull(input.projectId, panel.id, dependencies),
      cause: error,
    });
  }

  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = admissionFailureReason(claim.outcome);
    dependencies.failAdmission(identity, reason);
    throw new StoryboardPanelSketchAdmissionError({
      code: claim.outcome === "missing" ? "not-found" : "source-conflict",
      message: reason,
      status: claim.outcome === "missing" ? 404 : 409,
      projection: await projectionOrNull(input.projectId, panel.id, dependencies),
    });
  }

  let activated = dependencies.activate(identity);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    if (
      replay?.kind === "workflow-package"
      && replay.resourceType === identity.resourceType
      && replay.resourceId === identity.resourceId
      && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")
    ) {
      activated = replay;
    } else if (
      replay?.kind === "workflow-package"
      && replay.status === "admitting"
      && replay.stopRequested
      && replay.resourceType === identity.resourceType
      && replay.resourceId === identity.resourceId
    ) {
      const reason = "The panel sketch Run was stopped before activation.";
      try {
        await dependencies.failPanel(input.projectId, panel.id, job.id, reason);
      } catch (error) {
        throw new StoryboardPanelSketchAdmissionError({
          code: "admission-held",
          message: `${reason} Exact panel ownership is still held for reconciliation.`,
          status: 503,
          projection: await projectionOrNull(input.projectId, panel.id, dependencies),
          cause: error,
        });
      }
      dependencies.stopAdmission(identity);
      throw new StoryboardPanelSketchAdmissionError({
        code: "source-conflict",
        message: reason,
        status: 409,
        projection: await projectionOrNull(input.projectId, panel.id, dependencies),
      });
    }
  }

  if (!activated) {
    const reason = "The panel sketch Run could not activate its initialized receipt.";
    try {
      await dependencies.failPanel(input.projectId, panel.id, job.id, reason);
    } catch (error) {
      throw new StoryboardPanelSketchAdmissionError({
        code: "admission-held",
        message: `${reason} Exact panel ownership is still held for reconciliation.`,
        status: 503,
        projection: await projectionOrNull(input.projectId, panel.id, dependencies),
        cause: error,
      });
    }
    dependencies.failAdmission(identity, reason);
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      message: reason,
      status: 409,
      projection: await projectionOrNull(input.projectId, panel.id, dependencies),
    });
  }

  /*
   * Activation is the point of no return. A process-local worker kick that
   * fails cannot relabel or roll back durable queued work, so it is swallowed
   * and startup reconciliation resumes the Run.
   */
  try {
    dependencies.ensureWorker();
  } catch {
    // Durable queue ownership is authoritative.
  }

  const projection = await projectionOrNull(input.projectId, panel.id, dependencies);
  if (!projection) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "admission-held",
      message: "The queued sketch Run exists, but its panel projection is unavailable.",
      status: 503,
    });
  }
  return projection;
}

/* -------------------------------------------------------------------------- *
 * THE REFERENCE ENGINE'S ADMISSION (2026-09-04). Image 1 is the board's anchor,
 * the artist's own sheet panel, frozen into a Run-owned input named by its
 * hash; Image 2 is the official character's Source Artifact, frozen the same
 * way, when the panel's words name him. The instruction, both hashes, the
 * seed and the raster are the source token the panel is claimed under, so
 * the claim, the adoption and the staleness read are the quick lane's own.
 * -------------------------------------------------------------------------- */

const extensionOf = storyboardSketchInputExtension;

interface ReferenceCastInFrame {
  readonly characterId: string;
  readonly name: string;
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
}

/**
 * The official character the panel puts in frame: the first official casting
 * card whose name the panel's words carry as a whole word. A panel that names
 * nobody draws the place alone on the one-reference fork.
 */
export async function storyboardPanelReferenceCastInFrame(
  board: Pick<StoryboardBoardV1, "casting">,
  panel: Pick<StoryboardPanelV1, "sketchPrompt">,
  dependencies: Pick<StoryboardPanelSketchDependencies, "getCharacter">,
): Promise<ReferenceCastInFrame | null> {
  const official = (board.casting ?? []).filter((card) => card.kind === "character" && card.officialId !== null && card.status !== "dropped");
  const named = official.find((card) => new RegExp(`\\b${card.name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(panel.sketchPrompt));
  if (!named || !named.officialId) return null;
  const character = await dependencies.getCharacter(named.officialId);
  const source = resolveCharacterSource(character);
  if (source.status !== "selected") {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      status: 409,
      message: `${named.name} is on this panel, but ${source.reason} Make the character official from an approved proof, or select a headshot as the source.`,
    });
  }
  return {
    characterId: named.officialId,
    name: named.name,
    ref: source.artifact.ref,
    sha256: source.artifact.artifactSha256,
    byteLength: source.artifact.byteLength,
    extension: extensionOf(source.artifact.ref.filename),
  };
}

/** The reference snapshot the panel would be drawn under right now, or null when the board has no anchor. */
export async function storyboardPanelReferenceSourceNow(
  project: { readonly id: string; readonly width: number; readonly height: number },
  board: StoryboardBoardV1,
  panel: StoryboardPanelV1,
  dependencies: Pick<StoryboardPanelSketchDependencies, "getCharacter">,
): Promise<StoryboardPanelReferenceSourceSnapshot | null> {
  if (!storyboardBoardSketchAnchor(board)) return null;
  const cast = await storyboardPanelReferenceCastInFrame(board, panel, dependencies);
  return storyboardPanelReferenceSourceSnapshotNow({ project, board, panel, referenceCast: referenceCastOf(cast) });
}

function referenceCastOf(cast: ReferenceCastInFrame | null): StoryboardPanelReferenceSourceSnapshot["castReference"] {
  return cast
    ? { sha256: cast.sha256, byteLength: cast.byteLength, extension: cast.extension, characterId: cast.characterId, name: cast.name }
    : null;
}

/**
 * THE SOURCE SHA A PANEL WOULD BE DRAWN UNDER NOW, by the board's engine: what
 * the staleness read compares with `panel.art.sourceSha256`. The derivation is
 * the contract's one fingerprint, which the store's claim and adoption call
 * too; this side only resolves the official character the reference engine
 * needs. On the reference engine with no anchor, or with a character whose
 * source is not selected, nothing could be current, so the panel is stale.
 */
export async function storyboardPanelCurrentSourceSha256(
  project: Project | null,
  board: StoryboardBoardV1,
  panel: StoryboardPanelV1,
  dependencyOverrides: Partial<Pick<StoryboardPanelSketchDependencies, "getCharacter" | "filmSketch">> = {},
): Promise<string | null> {
  const dependencies = { getCharacter: DEPENDENCIES.getCharacter, filmSketch: DEPENDENCIES.filmSketch, ...dependencyOverrides };
  /* A Film panel's sketch is the Film recipe's (issue #255), by the one decider the admission asks. */
  if (project) {
    let film: FilmPanelSketchResolution | null;
    try {
      film = await dependencies.filmSketch(project, board, panel);
    } catch {
      return null;
    }
    if (film) {
      return storyboardPanelSketchSourceSha256Now({
        project, projectNobody: projectCastPolicy(project) === "none", board, panel, referenceCast: null, film: film.facts,
      });
    }
  }
  let referenceCast: StoryboardPanelReferenceSourceSnapshot["castReference"] = null;
  if (storyboardBoardSketchEngine(board) === "reference" && storyboardBoardSketchAnchor(board)) {
    try {
      referenceCast = referenceCastOf(await storyboardPanelReferenceCastInFrame(board, panel, dependencies));
    } catch {
      return null;
    }
  }
  return storyboardPanelSketchSourceSha256Now({
    project: { id: project?.id ?? "", width: project?.width ?? 0, height: project?.height ?? 0 },
    projectNobody: project ? projectCastPolicy(project) === "none" : false,
    board,
    panel,
    referenceCast,
  });
}

/**
 * THE DRAWN PANELS WHOSE PICTURE NO LONGER MATCHES, by the one derivation
 * above. The board read reports it to the workspace, and the Director's
 * conversation reads the same set so its program agrees with the sidebar's
 * (#154). A read: nothing is stored.
 */
export async function storyboardStaleSketchPanelIds(
  project: Project | null,
  board: StoryboardBoardV1 | null,
): Promise<string[]> {
  const stale: string[] = [];
  /* One board read asks each planning artifact once. */
  const readers = filmPanelSketchReaders();
  const filmSketch: StoryboardPanelSketchDependencies["filmSketch"] = (p, b, panel) => resolveFilmPanelSketch(p, b, panel, readers);
  for (const panel of board?.panels ?? []) {
    /* A derived landing is never sketched: an old drawing of it is not stale, it is unused (`storyboardPanelIsDerivedLanding`). */
    if (!panel.art || !board || storyboardPanelIsDerivedLanding(panel)) continue;
    const current = await storyboardPanelCurrentSourceSha256(project, board, panel, { filmSketch });
    if (current !== panel.art.sourceSha256) stale.push(panel.id);
  }
  return stale;
}

/**
 * A COMPARISON ENGINE (#165): the quick lane's exact composed words on another
 * pinned text-to-image package. No Run inputs, so nothing is staged; the
 * ledger, claim and activation are the shared ones.
 */
async function admitStoryboardPanelWordsSketch(args: {
  readonly input: { readonly projectId: string; readonly panelId: string };
  readonly panel: StoryboardPanelV1;
  readonly board: StoryboardBoardV1;
  readonly project: Project;
  readonly engine: StoryboardWordsSketchEngine;
  readonly dependencies: StoryboardPanelSketchDependencies;
}): Promise<StoryboardPanelSketchProjection> {
  const { input, panel, board, project, engine, dependencies } = args;
  let payload;
  try {
    const quick = storyboardPanelQuickSourceSnapshotNow({
      project,
      projectNobody: projectCastPolicy(project) === "none",
      board,
      panel,
    });
    payload = createStoryboardPanelWordsSketchPayload({ source: storyboardPanelWordsSourceSnapshot(quick, engine) });
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      message: error instanceof Error ? error.message : "The comparison sketch source is invalid.",
      status: 409,
      cause: error,
    });
  }
  const pkg = storyboardPanelWordsSketchPackageFor(engine);
  let compilation;
  try {
    compilation = await dependencies.compile({ artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId, bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "package-unavailable",
      message: `The pinned ${pkg.artifactId} Workflow Package is unavailable: ${error instanceof Error ? error.message : "unknown catalog error"}`,
      status: 503,
      cause: error,
    });
  }
  return admitPreparedPayload({ input, panel, payload, compilation, dependencies });
}

async function admitStoryboardPanelReferenceSketch(args: {
  readonly input: { readonly projectId: string; readonly panelId: string };
  readonly panel: StoryboardPanelV1;
  readonly board: StoryboardBoardV1;
  readonly project: { readonly id: string; readonly width: number; readonly height: number };
  readonly dependencies: StoryboardPanelSketchDependencies;
}): Promise<StoryboardPanelSketchProjection> {
  const { input, panel, board, project, dependencies } = args;
  const anchor = storyboardBoardSketchAnchor(board);
  if (!anchor) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      status: 409,
      message: "The reference engine draws from your own sheet: upload the anchor panel on the style stage first, or switch the board to the quick sketch.",
      projection: await projectionOrNull(input.projectId, panel.id, dependencies),
    });
  }
  let source: StoryboardPanelReferenceSourceSnapshot;
  try {
    const now = await storyboardPanelReferenceSourceNow(project, board, panel, dependencies);
    if (!now) throw new Error("no anchor");
    source = now;
  } catch (error) {
    if (error instanceof StoryboardPanelSketchAdmissionError) throw error;
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      status: 409,
      message: error instanceof Error ? error.message : "The reference sketch source is invalid.",
      cause: error,
    });
  }
  const runId = randomUUID();
  let payload;
  try {
    payload = createStoryboardPanelReferenceSketchPayload({ runId, source });
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      status: 409,
      message: error instanceof Error ? error.message : "The reference sketch payload is invalid.",
      cause: error,
    });
  }
  const pkg = storyboardPanelReferencePackageFor(source);
  let compilation;
  try {
    compilation = await dependencies.compile({ artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId, bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "package-unavailable",
      status: 503,
      message: `The pinned reference sketch Workflow Package is unavailable: ${error instanceof Error ? error.message : "unknown catalog error"}`,
      cause: error,
    });
  }
  /* THE ANCHOR, frozen into a Run-owned input named by its hash. */
  let stagedAnchor: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>;
  try {
    stagedAnchor = await dependencies.stageInput({
      runId,
      role: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ROLE,
      ordinal: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ORDINAL,
      mediaKind: "image",
      sourcePath: dependencies.sourcePath(anchor.ref),
      extension: source.anchor.extension,
      expectedSource: { sha256: source.anchor.sha256, byteLength: source.anchor.byteLength },
    });
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "source-conflict",
      status: 409,
      message: "The anchor sheet could not be frozen into Run-owned input bytes; upload it again.",
      cause: error,
    });
  }
  /* THE CHARACTER, the same way, when the panel names him. */
  let stagedCast: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>> | null = null;
  if (source.castReference) {
    const cast = await storyboardPanelReferenceCastInFrame(board, panel, dependencies);
    try {
      if (!cast || cast.sha256 !== source.castReference.sha256) throw new Error("the character's source changed during admission");
      stagedCast = await dependencies.stageInput({
        runId,
        role: STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ROLE,
        ordinal: STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ORDINAL,
        mediaKind: "image",
        sourcePath: dependencies.sourcePath(cast.ref),
        extension: source.castReference.extension,
        expectedSource: { sha256: source.castReference.sha256, byteLength: source.castReference.byteLength },
      });
    } catch (error) {
      try { await dependencies.discardInput(stagedAnchor); } catch { /* the orphan is reported below */ }
      throw new StoryboardPanelSketchAdmissionError({
        code: "source-conflict",
        status: 409,
        message: "The character's Source Artifact could not be frozen into Run-owned input bytes.",
        cause: error,
      });
    }
  }
  const discardStaged = async () => {
    for (const staged of [stagedAnchor, stagedCast]) {
      if (!staged) continue;
      try { await dependencies.discardInput(staged); } catch { /* an orphaned input is swept by recovery */ }
    }
  };
  const stagedInputs = [
    { prepared: stagedAnchor, slotId: "referenceImage" as const },
    ...(stagedCast ? [{ prepared: stagedCast, slotId: "secondReferenceImage" as const }] : []),
  ];
  return admitPreparedPayload({ input, panel, payload, compilation, dependencies, runId, discardStaged, stagedInputs });
}

/* -------------------------------------------------------------------------- *
 * A FILM PANEL'S ADMISSION (issue #255). Over the place's picture: the picture
 * frozen into a Run-owned input named by its hash (Image 1 of the klein edit
 * graph), the plan in words and the board's drawing medium. From its words: the
 * board's engine, its words with the drawing medium. Either way the ledger, the
 * claim and the activation are the shared ones, and the facts ride in the
 * snapshot so the store and the worker claim and adopt under the same sha.
 * -------------------------------------------------------------------------- */

async function admitStoryboardPanelFilmSketch(args: {
  readonly input: { readonly projectId: string; readonly panelId: string };
  readonly panel: StoryboardPanelV1;
  readonly board: StoryboardBoardV1;
  readonly project: Project;
  readonly film: FilmPanelSketchResolution;
  readonly dependencies: StoryboardPanelSketchDependencies;
}): Promise<StoryboardPanelSketchProjection> {
  const { input, panel, board, project, film, dependencies } = args;
  const refuse = (message: string, cause?: unknown): never => {
    throw new StoryboardPanelSketchAdmissionError({ code: "source-conflict", status: 409, message, ...(cause === undefined ? {} : { cause }) });
  };
  const source = storyboardPanelFilmSourceSnapshotNow({ project, projectNobody: projectCastPolicy(project) === "none", board, panel, film: film.facts });
  if (!source) return refuse("This Film panel has no sketch its board's engine can draw.");
  /* The machine, before anything is compiled or staged: the place form draws on the Spark's klein edit graph. */
  const hostRefusal = storyboardPanelFilmSketchHostRefusal(source, dependencies.hardwareProfileId());
  if (hostRefusal) return refuse(hostRefusal);
  /*
   * NAMES NEVER ENTER A SKETCH. It has no identity reference, so a name is drawn as lettering or as nobody in
   * particular (§8bz). The plan names people by kind; a name could still reach these words through a piece of
   * furniture, a presence form or a panel's words a person edited, and the sketch is refused rather than drawn.
   */
  const named = filmSketchNamesIn(source.composedPrompt, filmSketchForbiddenNames(project, board, panel, await dependencies.libraryNames()));
  if (named.length > 0) {
    return refuse(`This Film panel's sketch words name ${named.join(", ")}. A sketch names a person by kind, never by name or trigger; fix the plan's words or the place's furniture, then draw it.`);
  }
  const runId = dependencies.newRunId();
  let payload: ReturnType<typeof createStoryboardPanelFilmSketchPayload>;
  try {
    payload = createStoryboardPanelFilmSketchPayload({ runId, source });
  } catch (error) {
    return refuse(error instanceof Error ? error.message : "The Film sketch payload is invalid.", error);
  }
  const pkg = storyboardPanelFilmSketchPackageFor(source);
  let compilation;
  try {
    compilation = await dependencies.compile({ artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId, bindings: payload.bindings });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new StoryboardPanelSketchAdmissionError({
      code: "package-unavailable",
      status: 503,
      message: `The pinned ${pkg.artifactId} Workflow Package is unavailable: ${error instanceof Error ? error.message : "unknown catalog error"}`,
      cause: error,
    });
  }
  if (source.form === "words") return admitPreparedPayload({ input, panel, payload, compilation, dependencies, runId });
  /* THE PLACE'S PICTURE, frozen into a Run-owned input named by its hash: the very bytes its still is drafted from. */
  const place = source.facts.place!;
  if (!film.placeRef) return refuse("The place picture's file is not known; draw the sketch again.");
  let staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>;
  try {
    staged = await dependencies.stageInput({
      runId,
      role: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ROLE,
      ordinal: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ORDINAL,
      mediaKind: "image",
      sourcePath: dependencies.sourcePath(film.placeRef),
      extension: place.extension,
      expectedSource: { sha256: place.sha256, byteLength: place.byteLength },
    });
  } catch (error) {
    return refuse("The place's picture could not be frozen into Run-owned input bytes; its file no longer matches the picture the project keeps.", error);
  }
  const discardStaged = async () => {
    try { await dependencies.discardInput(staged); } catch { /* an orphaned input is swept by recovery */ }
  };
  return admitPreparedPayload({ input, panel, payload, compilation, dependencies, runId, discardStaged, stagedInputs: [{ prepared: staged, slotId: "referenceImage" }] });
}

/**
 * WHAT A PANEL'S SKETCH IS DRAWN FROM NOW, in words the artist reads: for a Film panel, whether it is drawn over its
 * place's picture or from its words, the exact words the model is given and the composer a sketch drawn now records;
 * and its DRAWN sketch as recorded (`storyboardPanelFilmDrawnSketch`), whose planned-size line the panel shows beside
 * the sketch. Null for any other panel, whose words the board composes in the browser as it always has. A read:
 * nothing is composed for a Run, nothing is written.
 */
export async function describeStoryboardPanelSketch(
  projectId: string,
  panelId: string,
  dependencyOverrides: Partial<StoryboardPanelSketchDependencies> = {},
): Promise<FilmPanelSketchDescription | null> {
  const dependencies = { ...DEPENDENCIES, ...dependencyOverrides };
  const found = await findPanelWithBoard(projectId, panelId, dependencies);
  const project = found ? await dependencies.getProject(projectId) : null;
  if (!found || !project) return null;
  const film = await dependencies.filmSketch(project, found.board, found.panel).catch(() => null);
  if (!film) return null;
  const inputs = { project, projectNobody: projectCastPolicy(project) === "none", board: found.board, panel: found.panel, film: film.facts };
  const source = storyboardPanelFilmSourceSnapshotNow(inputs);
  return source ? { form: source.form, instruction: source.composedPrompt, composer: source.composer, drawn: storyboardPanelFilmDrawnSketch(inputs) } : null;
}
