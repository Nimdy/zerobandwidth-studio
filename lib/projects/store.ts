import type {FilmBoardWriteExpectation} from "./planning/film-shot-write-server";
import { changeProjectEditor, editSequenceReferences, type EditStateChange, type EditSequenceExport } from "./edit-sequence-state";
import { editSequenceDigest, editSequenceSourceCandidates, projectEditSequenceExpected } from "./edit-sequence-authority";
import { planEditSequence } from "./edit-sequence";
import type { FilmPanelMetadataV1 } from "./film-board-types";
import { hasFilmBoardPanels, parseFilmPanelMetadata } from "./film-board-types";
import { filmBoardProjectErrors } from "./film-board-sources";
import { storyboardUndrawnRefusal } from "./storyboard-undrawn";
import { filmShotInsertion, filmShotOrderDrift } from "./film-shot-order";
import { composeCastingProofDirection } from "./casting-proof-direction";
import { motionReferenceStale } from "./character-motion-reference-server";
import { castingCandidateFromEarlierWords, composeCastingCandidateDirection } from "./casting-design";
import { projectTimelineEditExpected, shotTimelineEditExpected } from "./timeline-edit-authority";
import { parseStillDirection, type StillDirection } from "./artist-still-direction";
import { stillDirectionExpected, stillDirectionInputConflict, stillDirectionRevision } from "./artist-still-direction-authority";
import { createProjectKeyframeArtistSourceSnapshot, projectKeyframeArtistSourceSha256 } from "./project-keyframe-artist-workflow-package-contract";
import { parseTimelineEdit, parseTimelineEditMode, planEditedTimeline, timelineEditDurationFrames, timelineEditHandleError, timelineEditHandleFrames, timelineEditMatchesTake, type TimelineEdit, type TimelineEditMode } from "./timeline-edit";
import { sceneBuilderTakeBudget } from "./scene-builder-take-budget";
import { directorStorySourceSha } from "./director-story-source";
import {
  createShotOrderProposal, directorReorderOps, directorReorderProposalMatches, parseDirectorReorderProposal, shotOrderProposalMatches,
  DirectorProposalError, type DirectorReorderProposal, type DirectorReorderRequest, type ShotOrderOp, type ShotOrderOrigin, type ShotOrderProposal,
} from "@/lib/director/reorder-proposal";
import { resolveStoreDataDir } from "@/lib/projects/store-data-dir";
import { filmClipLeadSeconds, shotClipRequestSeconds } from "./film-clip-handle";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { assertProjectAllowsCast, CAST_POLICY_LIMIT, CastPolicyError, projectCastPolicy } from "./cast-policy";
import {
  createProjectKeyframeSketchSourceSnapshot,
  projectKeyframeSketchCurrentInstructionSha256,
  projectKeyframeSketchWorkflowPackageSourceSha256,
} from "./project-keyframe-sketch-workflow-package-contract";
import {
  isLtxPackageId,
  LTX_PACKAGE_ID,
  ltxPackageBindsAudio,
  ltxPackageHardwareRefusal,
  resolveLtxModelWeights,
  ltxShotUsesSeparatedPrompts,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { defaultStillEngineOn, stillEngineHardwareRefusal, type StillEngine } from "./still-engine";
import { shotCastCharacterIds } from "@/lib/projects/prompt";
import { resolveProjectKeyframeConditionedReference } from "./project-keyframe-conditioned-source";
import { matchesShotApprovalTake, type ShotApprovalTake } from "./shot-approval";
import { FinalCutApprovalChangedError, isFinalCutApprovalIdentity, matchesFinalCutApprovalIdentity, type FinalCutApprovalIdentity } from "./final-cut-approval";
import {
  LTX_DEFAULT_RENDER_BUDGET_ID,
  isLtxRenderBudgetId,
  LTX_RENDER_BUDGETS,
  resolveLtxRenderBudget,
} from "./ltx-render-budget";
import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { AspectId, Character, ComfyRef, DesignAsset, FrozenLocationAngleView, FrozenLocationCoverageView, Location, LocationAngleView, OutOfFilmShot, Project, ProjectSong, Shot, ShotReview } from "./types";
import { locationViewsToFreeze } from "./location-view-freeze";
import type {
  AddShotInput,
  CreateProjectInput,
  ProjectEditSource,
  ProjectPatch,
  ShotPatch,
} from "./contracts";
import {
  ASPECTS,
  MAX_SHOT_SECONDS,
  MAX_VIDEO_SECONDS,
  OFFERED_ASPECT_IDS,
  isOfferedAspect,
} from "./presets";
import {
  planRestoreOrder,
  planSceneReorder,
  planShotReorder,
  remapSceneRecord,
  ReorderError,
  shotIndexAt,
} from "./shot-reorder";
import { getCharacter, listCharacters } from "./character-store";
import { identityBoundBodyArtifact } from "./character-source";
import {
  CharacterSourceAuthorityError,
  verifiedCharacterSource,
} from "./character-source-server";
import { identifyLocalArtifact } from "./local-artifact-identity";
import { getLocation } from "./location-store";
import { getItemsByIds, importItems } from "./item-store";
import {
  badRef,
  validateAddShotInput,
  validateCreateProjectInput,
  validateProjectPatch,
  validateShotPatch,
} from "./validate";
import { validatePromptText } from "./prompt-text";
import { projectBibleSections, projectBibleSource, type ProjectBibleEntryV1 } from "./project-bible";
import { directionFrameBlocks } from "./directions";
import { randomSeed, slugify } from "@/lib/utils";
import {
  STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS,
  parseStoryboardSketchAnchor,
  type StoryboardSketchAnchorV1,
  type StoryboardSketchEngine,
  storyboardSketchMediumClause,
  STORYBOARD_MONOCHROME_MEDIA,
  STORYBOARD_MAX_CONCEPTS,
  STORYBOARD_SHEET_FIELDS,
  type StoryboardConceptArtV1,
  type StoryboardConceptV1,
  type StoryboardTreatmentCardV1,
  type StoryboardDirectionOptionV1,
  type StoryboardDirectionsV1,
  type StoryboardConceptEngine,
  type StoryboardCastingCardV1,
  type StoryboardCastingTurnV1,
  DIRECTOR_PRESENCE_CAST_ROLE,
  storyboardCastingCardNamed,
  STORYBOARD_CASTING_CANDIDATES,
  STORYBOARD_CASTING_TURNS_KEPT,
  type StoryboardSourceReadV1,
  STORYBOARD_PLANNING_WORDS_MAX_CHARS,
  storyboardConceptIsWorld,
  type StoryboardSheetV1,
  STORYBOARD_BOARD_VERSION,
  STORYBOARD_MAX_PANELS,
  STORYBOARD_MAX_TITLE_CHARS,
  type StoryboardBoardV1,
  type StoryboardCameraMoveId,
  type StoryboardPanelArtV1,
  type StoryboardPanelPlanV1,
  type StoryboardPanelV1,
  type StoryboardSubjectArrowV1,
  parseStoryboardPanelPlan,
  STORYBOARD_SCENE_SETTING_MAX_CHARS,
  storyboardBoardSketchEngine,
  storyboardSketchEngineBornOn,
  storyboardConceptEngineDefault,
  storyboardBoardStyleContract,
  storyboardSketchEngineHardwareRefusal,
  type StoryboardSketchFigures,
} from "./storyboard-board-types";
import { styleCatalogEntry } from "./style-catalog";
import { STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS } from "./storyboard-style-contract";
import { validateStoryboardPanelInput } from "./storyboard-panel-contract";
import { storyboardPanelSketchSourceSha256Now } from "./storyboard-panel-workflow-package-contract";
import type { FilmPanelSketchFactsV1 } from "./film-board-sketch";
import {
  openStoryboardBlocks,
  storyboardApprovalAfterWrite,
  storyboardApprovalBaseline,
  storyboardBoardContentSha256,
  storyboardFindingsSnapshotSha256,
  type StoryboardApprovalBaseline,
} from "./board-approval";
import { storyboardBoardFindingsNow } from "./board-lint-context-server";
import { storyboardPanelArtistTouched } from "./planning/compose-panel";
import { pitchProofConceptMatches, type PitchProofBlocks } from "./planning/look-types";
import { recordStoryboardBoardFindingsForProject } from "./board-findings-store";
import { sha256Hex } from "@/lib/comfy/template-parity";
import {
  storyboardAcknowledgementTarget,
  storyboardFindingTarget,
  type StoryboardApprovalAcknowledgementInput,
  type StoryboardBoardFinding,
} from "./board-lint";
import {
  storyboardConceptSourceSha256,
  storyboardConceptSourceSnapshot,
} from "@/lib/projects/storyboard-concept-contract";
import type {
  StoryboardSketchFidelity,
  StoryboardSketchMedium,
  StoryboardShotSize,
  StoryboardSubjectPlacement,
  StoryboardSubjectPosture,
  StoryboardAnimaticV1,
} from "./storyboard-board-types";
import {
  parseStoryboardStyleContract,
  type StoryboardStyleCandidate,
  storyboardStyleContractIsEmpty,
  type StoryboardStyleContractV1,
} from "./storyboard-style-contract";
import { activeClipPatch, applyShotPatchWithEditorial } from "./clip-provenance";
import { motionSeedOf } from "./shot-seeds";
import { adoptKeyframe } from "./render-result";
import { appendShotTake, type ShotTakeRecord } from "./take-stack";
import {
  clipDisplacedByLabRevert,
  nextShotKeyframeLabOrigin,
  shotKeyframeLabRecordIsLive,
  type ShotKeyframeLabOriginInput,
} from "./shot-keyframe-lab-origin";
import {
  readShotDirectionV1,
  sceneBuilderShotDirection,
  storyboardShotDirection,
} from "./shot-direction";
import { compileSceneBuilderContinuationKeyframePrompt, SceneBuilderStudioRefusalError } from "./scene-builder-studio";
import { LTX25_DEFAULT_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  ltxReferenceAdmissionDivergence,
  ltxReferenceSnapshotDivergence,
  resolvedLtxMotionPrompt,
  type LtxReferenceJobSnapshot,
} from "@/lib/projects/ltx-reference-snapshot";
import {
  createProjectKeyframeWorkflowPackageSourceSnapshot,
  projectKeyframeWorkflowPackageSourceSha256,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import type {
  ProjectKeyframeClaimState,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import type {
  ProjectKeyframeWorkflowPackageSourceKind,
} from "@/lib/projects/project-keyframe-workflow-package-union";
import {
  projectPromptAuthorship,
  type AcceptPromptCandidateInput,
  type AcceptPromptCandidateResult,
  type IssueLtxI2vPromptCandidateResult,
  type LtxI2vPromptCandidate,
  type PromptAuthorshipProvenance,
} from "@/lib/projects/prompt-authorship";
import { parseLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";
import type { LocalArtifactIdentity } from "@/lib/projects/local-artifact-identity";
import type {
  CanvasValidationBatchBlueprint,
  CanvasValidationPreflight,
  CanvasValidationShotBlueprint,
} from "@/lib/projects/canvas-validation-blueprint";
import type { SceneBuilderPlanV1 } from "@/lib/projects/scene-builder-types";
import type {
  SceneBuilderAdoptedStyleProofV1,
  SceneBuilderShotPlanV1,
  SceneBuilderShotPlanningV1,
  SceneBuilderShotTransitionIntentV1,
  SceneBuilderStyleAnchorV1,
  SceneBuilderStudioSessionV1,
  SceneBuilderStyleSelectionV1,
} from "@/lib/projects/scene-builder-studio-types";

export type {
  AddShotInput,
  CreateProjectInput,
  ProjectPatch,
  ShotPatch,
} from "./contracts";

/**
 * A refusal the store wrote for the artist or the operator ("Project not found.", "Wait for the current render to finish
 * before reviewing a take."). Typed so the answer boundaries keep its words (lib/server/refusal-text.ts); without a class
 * the error-text rule could not tell it from a SQLite or file-system failure and answered a fixed sentence instead
 * (review of P0 #18, 2026-11-23). Every plain refusal thrown in this file is one; none copies a caught failure's text.
 */
export class StoreRefusalError extends Error {}

export class ActiveRunOwnershipError extends Error {
  readonly code = "ACTIVE_RUN_OWNERSHIP";
  readonly projectId: string;
  readonly shotIds: string[];

  constructor(projectId: string, shotIds: string[]) {
    super(
      `Cannot replace shots while ${shotIds.length} shot${shotIds.length === 1 ? " has" : "s have"} active Run ownership.`,
    );
    this.name = "ActiveRunOwnershipError";
    this.projectId = projectId;
    this.shotIds = shotIds;
  }
}

export interface ProjectDeletionCommit {
  outcome: "deleted" | "busy" | "not-found";
  /** Exact locked snapshot removed from the store; safe to use for post-commit cleanup. */
  project: Project | null;
  activeShotIds: string[];
}

export interface ShotDeletionCommit {
  outcome: "deleted" | "busy" | "not-found";
  /** Exact shot observed by the locked deletion decision. */
  shot: Shot | null;
}

/*
 * THE GUARDED RESOLVER. Migrated 2026-08-23.
 *
 * This inlined the two-variable condition and fell through to the real data
 * directory when only ZB_TEST_PROJECT_DATA_DIR was set. That is the exact
 * failure store-data-dir.ts was written for on 2026-08-18: a probe asked for
 * isolation, did not get it, and wrote into the producer's library without a
 * word. Three stores were fixed then; nine modules, including this one, kept
 * the silent fallback.
 *
 * Same condition, same behaviour in both real cases. The difference is that
 * asking for isolation and not getting it now THROWS.
 */
const DATA_DIR = resolveStoreDataDir();
const DB_FILE = path.join(DATA_DIR, "db.json");

interface Db {
  projects: Project[];
  /** Immutable server-issued prompt previews. Absent in pre-guidance stores. */
  promptCandidates?: unknown;
  /** Server-issued Director previews and atomic decisions; absent in older stores. */
  directorProposals?: unknown;
  /** Set ONLY by deleteProject when removing the last project (tripwire bypass). */
  __allowEmpty?: boolean;
  /** Set once by migrateItemsIfNeeded after per-project designAssets → global items. */
  __itemsMigrated?: boolean;
}

/** Serialize all writes through a single promise chain (single-process cockpit). */
let writeChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  // Keep the chain alive regardless of success/failure.
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/*
 * BOARD APPROVAL IS CLEARED HERE, IN THE ONE WRITE PATH, AND NOWHERE ELSE (#175).
 *
 * An approval approves a board's content (`storyboardBoardContentSha256`). There
 * are some forty board writers -- panel edits, reorder, add, delete, contract,
 * scene setting, scene cast, direction choice, the generator, the importer --
 * and a rule enforced by editing each one is a rule the forty-first forgets.
 * So `readDb` notes, per approved project, what its board looked like (by
 * reference: every writer replaces the board, never edits it), and `writeDb`
 * asks `storyboardApprovalAfterWrite` about each approved project before the
 * file is replaced. A board whose content moved loses `approvedAt` AND
 * `approval`; a write that only settled render state (art, a Run id, an error)
 * moves no content and clears nothing. Reads never write, so a legacy approval
 * (A7) is only ever cleared by an edit, never by being looked at.
 */
const approvalBaselines = new WeakMap<Db, Map<string, StoryboardApprovalBaseline>>();

function captureApprovalBaselines(db: Db): void {
  const baselines = new Map<string, StoryboardApprovalBaseline>();
  for (const project of db.projects) {
    const baseline = project.storyboardBoard ? storyboardApprovalBaseline(project) : null;
    if (baseline) baselines.set(project.id, baseline);
  }
  approvalBaselines.set(db, baselines);
}

function clearInvalidatedApprovals(db: Db): void {
  const baselines = approvalBaselines.get(db);
  for (const project of db.projects) {
    const board = project.storyboardBoard;
    if (!board || !(board.approvedAt || board.approval)) continue;
    if (storyboardApprovalAfterWrite(project, baselines?.get(project.id) ?? null) === "clear") {
      project.storyboardBoard = { ...board, approvedAt: null, approval: null };
    }
  }
}

async function readDb(): Promise<Db> {
  const db = await readDbFile();
  captureApprovalBaselines(db);
  return db;
}

async function readDbFile(): Promise<Db> {
  try {
    const raw = await fs.readFile(DB_FILE, "utf8");
    const parsed = JSON.parse(raw) as Db;
    if (!parsed || !Array.isArray(parsed.projects)) {
      // A malformed-but-parseable db must FAIL LOUDLY. Returning an empty db
      // here turned one bad read into a permanent wipe: the next write
      // re-serialized "no projects" over everyone's work (observed live).
      throw new StoreRefusalError(
        "data/db.json is malformed. Refusing to treat it as empty; restore from data/backups/.",
      );
    }
    return {
      ...parsed,
      projects: parsed.projects.map((project) => ({
        ...project,
        shots: project.shots.map((shot) => ({
          ...shot,
          keyframeRunId:
            typeof shot.keyframeRunId === "string" && shot.keyframeRunId.trim()
              ? shot.keyframeRunId
              : null,
        })),
      })),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { projects: [] };
    }
    throw error;
  }
}

/** Keep a short rolling history of db.json so a bad write is never fatal. */
async function backupDb(): Promise<void> {
  try {
    const current = await fs.readFile(DB_FILE, "utf8");
    if (current.length <= 24) return; // don't archive empty shells
    const dir = path.join(DATA_DIR, "backups");
    await fs.mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await fs.writeFile(path.join(dir, `db-${stamp}.json`), current, "utf8");
    const entries = (await fs.readdir(dir)).filter((f) => f.startsWith("db-")).sort();
    for (const stale of entries.slice(0, Math.max(0, entries.length - 20))) {
      await fs.rm(path.join(dir, stale), { force: true });
    }
  } catch {
    // backups are best-effort — never block a write on them
  }
}

async function writeDb(db: Db, assertLive?: () => void): Promise<void> {
  assertLive?.();
  await fs.mkdir(DATA_DIR, { recursive: true });
  // TRIPWIRE: never let a state that lost every project overwrite a db that
  // still has them — this exact overwrite wiped a live session once. Deleting
  // the LAST project legitimately goes through deleteProject, which passes
  // allowEmpty below.
  if (db.projects.length === 0 && !db.__allowEmpty) {
    try {
      const onDisk = JSON.parse(await fs.readFile(DB_FILE, "utf8")) as Db;
      if (Array.isArray(onDisk.projects) && onDisk.projects.length > 0) {
        throw new StoreRefusalError(
          "Refusing to overwrite a non-empty db.json with zero projects (write-wipe tripwire).",
        );
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  delete db.__allowEmpty;
  clearInvalidatedApprovals(db);
  await backupDb();
  // Write audit: one line per write (who + how much) so any future data
  // anomaly names its culprit instead of demanding forensics. Best-effort.
  try {
    const caller = (new Error().stack ?? "").split("\n")[3]?.trim() ?? "?";
    await fs.appendFile(
      path.join(DATA_DIR, "db-writes.log"),
      `${new Date().toISOString()} pid=${process.pid} projects=${db.projects.length} ${caller}\n`,
      "utf8",
    );
  } catch {
    /* never block a write on auditing */
  }
  const tmp = path.join(DATA_DIR, `.db.${randomUUID()}.tmp`);
  let committed = false;
  try {
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
    // Cancellation/lease loss must be checked after every preceding await and
    // immediately before the atomic file replacement becomes visible.
    assertLive?.();
    await fs.rename(tmp, DB_FILE);
    readCache = null;
    committed = true;
  } finally {
    if (!committed) await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

function now(): string {
  return new Date().toISOString();
}

// ── Reads ──────────────────────────────────────────────────────────────────

export async function listProjects(): Promise<Project[]> {
  const db = await readDb();
  return [...db.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Explicitly named project snapshot for status/diagnostic GET projections.
 * Both public list reads are migration-free; migration is a command concern.
 */
export async function listProjectsReadOnly(): Promise<Project[]> {
  const db = await readDbForRead();
  return structuredClone(db.projects).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export type StoredPromptCandidateRead =
  | { outcome: "found"; candidate: LtxI2vPromptCandidate }
  | { outcome: "missing"; candidate: null }
  | { outcome: "invalid"; candidate: null };

function promptCandidateRecords(db: Db): LtxI2vPromptCandidate[] | null {
  if (db.promptCandidates === undefined) return [];
  if (!Array.isArray(db.promptCandidates)) return null;
  const candidates: LtxI2vPromptCandidate[] = [];
  const ids = new Set<string>();
  for (const value of db.promptCandidates) {
    const candidate = parseLtxI2vPromptCandidate(value);
    if (!candidate || ids.has(candidate.id)) return null;
    ids.add(candidate.id);
    candidates.push(candidate);
  }
  return candidates;
}

/** Read through the same fail-closed parser used by every candidate mutation. */
export async function readStoredLtxI2vPromptCandidate(
  candidateId: string,
): Promise<StoredPromptCandidateRead> {
  if (typeof candidateId !== "string" || !candidateId.trim()) {
    return { outcome: "invalid", candidate: null };
  }
  const db = await readDb();
  const candidates = promptCandidateRecords(db);
  if (!candidates) return { outcome: "invalid", candidate: null };
  const candidate = candidates.find((value) => value.id === candidateId) ?? null;
  return candidate
    ? { outcome: "found", candidate }
    : { outcome: "missing", candidate: null };
}

/**
 * Append one immutable preview only while the Shot revision, prompt, and
 * keyframe locator used to construct it are still exact. Candidate evidence is
 * top-level so issuing it never changes the Shot revision it binds.
 */
export async function commitLtxI2vPromptCandidateIssue(
  value: unknown,
  currentSource?: (project: Project) => boolean,
): Promise<IssueLtxI2vPromptCandidateResult> {
  const candidate = parseLtxI2vPromptCandidate(value);
  if (!candidate) {
    return {
      outcome: "invalid",
      candidate: null,
      reason: "Prompt Candidate evidence is malformed or internally inconsistent.",
    };
  }
  return withLock(async () => {
    const db = await readDb();
    const candidates = promptCandidateRecords(db);
    if (!candidates) {
      return {
        outcome: "invalid",
        candidate: null,
        reason: "Stored Prompt Candidate evidence is malformed; no write was made.",
      };
    }
    const project = db.projects.find((value) => value.id === candidate.projectId);
    const shot = project?.shots.find((value) => value.id === candidate.shotId) ?? null;
    if (!project || !shot) {
      return {
        outcome: "missing",
        candidate: null,
        reason: "The Prompt Candidate project or Shot no longer exists.",
      };
    }
    if(currentSource&&!currentSource(project))return {outcome:"stale",candidate:null,reason:"The frozen motion draft source or completed job changed before preview issuance."};
    const existing = candidates.find((value) => value.id === candidate.id);
    if (existing) {
      return existing.candidateSha256 === candidate.candidateSha256
        ? { outcome: "issued", candidate: existing }
        : {
            outcome: "invalid",
            candidate: null,
            reason: "Prompt Candidate identity collides with different immutable evidence.",
          };
    }
    if (
      shot.updatedAt !== candidate.shotRevision
      || resolvedLtxMotionPrompt(shot) !== candidate.sourcePrompt
      || !shot.keyframe
      || !sameComfyRef(shot.keyframe, candidate.keyframe.ref)
    ) {
      return {
        outcome: "stale",
        candidate: null,
        reason: "The Shot prompt, revision, or keyframe changed before preview issuance.",
      };
    }
    db.promptCandidates = [...candidates, candidate];
    await writeDb(db);
    return { outcome: "issued", candidate };
  });
}

function guidedPromptProvenance(
  candidate: LtxI2vPromptCandidate,
  shot: Shot,
): Extract<PromptAuthorshipProvenance, { authorship: "guided" }> | null {
  const provenance = projectPromptAuthorship(shot, candidate);
  return provenance?.authorship === "guided" ? provenance : null;
}

function invalidAcceptance(reason: string, shot: Shot | null = null): AcceptPromptCandidateResult {
  return { outcome: "invalid", shot, provenance: null, reason };
}

/**
 * The only Guided adoption primitive. It verifies the server-issued preview,
 * current Shot, and freshly observed keyframe identity in the same project
 * store CAS that writes both the exact prompt and its provenance pointer.
 */
export async function commitPromptCandidateAcceptance(input: {
  candidate: LtxI2vPromptCandidate;
  proof: AcceptPromptCandidateInput;
  observedKeyframe: ComfyRef;
  observedKeyframeIdentity: LocalArtifactIdentity;
}): Promise<AcceptPromptCandidateResult> {
  const parsedCandidate = parseLtxI2vPromptCandidate(input.candidate);
  if (!parsedCandidate) return invalidAcceptance("Prompt Candidate evidence is malformed.");
  if (
    input.proof.candidateId !== parsedCandidate.id
    || input.proof.candidateSha256 !== parsedCandidate.candidateSha256
    || input.proof.exactPromptSha256 !== parsedCandidate.exactPromptSha256
    || input.proof.sourcePromptSha256 !== parsedCandidate.sourcePromptSha256
    || input.proof.sourceFieldsSha256 !== parsedCandidate.sourceFieldsSha256
    || input.proof.keyframeSha256 !== parsedCandidate.keyframe.sha256
    || input.proof.shotRevision !== parsedCandidate.shotRevision
  ) {
    return invalidAcceptance("Acceptance proof does not match the previewed exact candidate.");
  }

  return withLock(async () => {
    const db = await readDb();
    const candidates = promptCandidateRecords(db);
    if (!candidates) {
      return invalidAcceptance("Stored Prompt Candidate evidence is malformed; no write was made.");
    }
    const candidate = candidates.find((value) => value.id === parsedCandidate.id) ?? null;
    if (!candidate) {
      return {
        outcome: "missing",
        shot: null,
        provenance: null,
        reason: "The Prompt Candidate no longer exists.",
      };
    }
    if (candidate.candidateSha256 !== parsedCandidate.candidateSha256) {
      return invalidAcceptance("Stored Prompt Candidate evidence disagrees with the preview.");
    }
    const project = db.projects.find((value) => value.id === candidate.projectId);
    const shot = project?.shots.find((value) => value.id === candidate.shotId) ?? null;
    if (!project || !shot) {
      return {
        outcome: "missing",
        shot,
        provenance: null,
        reason: "The Prompt Candidate project or Shot no longer exists.",
      };
    }
    if (
      !shot.keyframe
      || !sameComfyRef(shot.keyframe, candidate.keyframe.ref)
      || !sameComfyRef(input.observedKeyframe, candidate.keyframe.ref)
      || input.observedKeyframeIdentity.sha256 !== candidate.keyframe.sha256
      || input.observedKeyframeIdentity.byteLength !== candidate.keyframe.byteLength
    ) {
      return {
        outcome: "stale",
        shot,
        provenance: null,
        reason: "The previewed keyframe locator or bytes changed before acceptance.",
      };
    }

    const priorProvenance = guidedPromptProvenance(candidate, shot);
    // The separated lane saves motionPrompt while preserving the still's prompt.
    // Reconcile the exact already-saved motion through the same Save owner after
    // a lost response; comparing only the still text makes that replay stale.
    if (priorProvenance && resolvedLtxMotionPrompt(shot) === (shot.motionPrompt?.trim() ? candidate.motionPrompt : candidate.exactPrompt)) {
      return {
        outcome: "already-accepted",
        shot,
        provenance: priorProvenance,
      };
    }
    if (shotHasActiveRender(shot)) {
      return {
        outcome: "busy",
        shot,
        provenance: null,
        reason: "The Shot has active Run ownership; the exact prompt was not changed.",
      };
    }
    if (
      shot.updatedAt !== candidate.shotRevision
      || resolvedLtxMotionPrompt(shot) !== candidate.sourcePrompt
    ) {
      return {
        outcome: "stale",
        shot,
        provenance: null,
        reason: "The Shot revision or source prompt changed before acceptance.",
      };
    }

    const acceptedAt = now();
    /*
     * Write back to whichever field the LANE submits. A separated-stage Shot
     * keeps `prompt` as its KEYFRAME text; overwriting that with an accepted
     * motion prompt silently replaces the opening frame's description.
     *
     * This forked on `shot.motionPrompt?.trim()` — emptiness, not lane — and
     * that is exactly wrong for the Shot most at risk. A sheet-pinned Shot whose
     * second box has never been typed in has `motionPrompt` null, so an accepted
     * MOTION candidate landed in `prompt`, and the keyframe then rendered the
     * motion description instead of the opening frame. That is the condition
     * measured at identity_anchor 0.218, BELOW the 0.343 stranger floor: the
     * plain Recipe binds `rawPrompt` verbatim and declares no character, so
     * naming a person there renders a stranger the sheet then fights for the
     * whole take.
     *
     * The staleness guard could not catch it either: the candidate was issued
     * against `resolvedLtxMotionPrompt(shot)`, which falls back to `prompt` when
     * `motionPrompt` is null, so the before/after comparison comes out equal.
     *
     * `ltxShotUsesSeparatedPrompts` is the same predicate the Shot panel uses to
     * decide whether to render two boxes, so the field written is always the
     * field the producer was typing into. It is fed the RESOLVED package, not the
     * raw pin, because a Shot may separate without ever being pinned.
     *
     * CAST IS PASSED EXPLICITLY since 2026-08-25. This used to rely on cast
     * resolving to the sheet package, which stopped being true when the clip
     * default moved to `ltx25-i2v-two-stage`. Leaving it would have written an
     * accepted MOTION candidate into `prompt` for every cast Shot, which is the
     * condition measured at identity_anchor 0.218 -- below the 0.343 stranger
     * floor.
     */
    const separated = ltxShotUsesSeparatedPrompts({
      motionPrompt: shot.motionPrompt,
      ltxPackageId: resolveLtxPackageId({
        shotPackageId: shot.ltxPackageId,
        projectPackageId: project.ltxPackageId,
      }),
      shotHasCast: shotCastCharacterIds(shot).length > 0,
    });
    /*
     * A separated lane has TWO boxes, so accepting writes to both.
     *
     * This used to put `candidate.exactPrompt` — all seven guided fields joined
     * — into `motionPrompt` alone, which meant the producer's framing and
     * atmosphere described the START FRAME but were submitted as CLIP text,
     * while the keyframe box stayed empty. The compiler now returns the same
     * text split by which stage it describes, so each half lands where it is
     * read.
     *
     * The keyframe half can legitimately be empty (no framing note, no
     * atmosphere note); writing "" would blank a prompt the producer may have
     * typed by hand, so an empty half leaves the existing text alone.
     *
     * Unseparated is unchanged: one box, the full joined text, and
     * `resolvedLtxMotionPrompt` falls back to it.
     */
    if (shot.stillDirection) {
      // Motion guidance owns motion only once still direction has its own acceptance.
      shot.motionPrompt = separated ? candidate.motionPrompt : candidate.exactPrompt;
    } else if (separated) {
      shot.motionPrompt = candidate.motionPrompt;
      if (candidate.keyframePrompt.trim()) shot.prompt = candidate.keyframePrompt;
    } else {
      shot.prompt = candidate.exactPrompt;
    }
    shot.promptAuthorship = {
      version: 1,
      authorship: "guided",
      candidateId: candidate.id,
      candidateSha256: candidate.candidateSha256,
      acceptedPromptSha256: candidate.exactPromptSha256,
      acceptedAt,
    };
    shot.updatedAt = acceptedAt;
    project.updatedAt = acceptedAt;
    await writeDb(db);
    const provenance = guidedPromptProvenance(candidate, shot);
    if (!provenance) {
      throw new StoreRefusalError("Accepted Prompt Candidate provenance could not be projected.");
    }
    return { outcome: "accepted", shot, provenance };
  });
}

export async function getProject(id: string): Promise<Project | null> {
  const db = await readDb();
  const project = db.projects.find((p) => p.id === id) ?? null;
  // No hydration since #57: there is no `designAssets` field to fill, and a
  // read-shape that differed from the stored record was itself a defect source.
  return project;
}

/**
 * Read one normalized project snapshot without migrations, hydration, or any
 * write-side effect. Evidence projections and sovereign admission use this
 * shape so a GET cannot mutate stores and cross-store item hydration cannot
 * silently change the project-keyframe source authority.
 */
/*
 * A READ PARSES THE FILE ONCE PER VERSION OF IT (take 4, 2026-11-20: the Director's polled read cost 1.4 s of CPU and
 * the planning table 1 s, mostly re-reading and re-parsing the 2 MB db.json for every lookup, and Next sat at 100% CPU
 * serving them). Reads keep the parsed file keyed by its identity (device, inode, size, nanosecond mtime): every write
 * renames a new file into place, from this process or any other, and changes it. Writers still read fresh under the
 * lock, and a reader gets a clone of what it asked for, so nothing it does can reach the cache.
 */
let readCache: { readonly key: string; readonly db: Db } | null = null;
async function readDbForRead(): Promise<Db> {
  const stat = await fs.stat(DB_FILE, { bigint: true }).catch(() => null);
  if (!stat) return readDbFile();
  const key = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}`;
  if (readCache?.key === key) return readCache.db;
  const db = await readDbFile();
  readCache = { key, db };
  return db;
}

export async function getProjectReadOnly(id: string): Promise<Project | null> {
  const db = await readDbForRead();
  const project = db.projects.find((row) => row.id === id);
  return project ? structuredClone(project) : null;
}

export class EditSequenceConflictError extends Error {
  readonly status = 409;
}
/** Audio cleanup and source import share one lock: no new reference can appear between the final check and unlink. */
export async function removeProjectAudioIfUnreferenced(projectId: string, ref: ComfyRef, remove: () => Promise<void>): Promise<boolean> {
  return withLock(async () => {
    const project = (await readDb()).projects.find(row => row.id === projectId);
    const same = (candidate: ComfyRef | undefined) => candidate?.filename === ref.filename && candidate.subfolder === ref.subfolder && candidate.type === ref.type;
    if (project && (same(project.song?.ref) || same(project.voiceover?.ref) || editSequenceReferences(project.editor, ref))) return false;
    await remove();
    return true;
  });
}
/** The sole sequence writer shares the production store lock and changes only editor/updatedAt. */
export async function commitProjectEditSequence(input: {
  projectId: string; expected: string; requestId: string; payloadSha256: string; change: EditStateChange;
  sourceKey?: string; sourceKeys?: readonly string[]; recheckBytes: () => Promise<void>;
}): Promise<{ project: Project; replayed: boolean; importedSourceId?: string }> {
  return withLock(async () => {
    const db = await readDb(), project = db.projects.find(row => row.id === input.projectId);
    if (!project) throw new StoreRefusalError("Project not found.");
    const previous = project.editor?.requests.find(row => row.id === input.requestId);
    if (previous) {
      if (previous.payloadSha256 !== input.payloadSha256) throw new EditSequenceConflictError("That edit request identity was already used for a different operation.");
      return { project, replayed: true, ...(previous.importedSourceId ? { importedSourceId: previous.importedSourceId } : {}) };
    }
    if (projectEditSequenceExpected(project) !== input.expected) throw new EditSequenceConflictError("The sequence or its source bin changed. Reload before applying this edit.");
    if (input.change.action === "import-source") {
      const candidate = editSequenceSourceCandidates(project).find(row => row.key === input.sourceKey), source = input.change.source;
      if (!candidate || candidate.kind !== source.kind || candidate.shotId !== source.shotId || candidate.takeRunId !== source.clipRunId
        || JSON.stringify(candidate.ref) !== JSON.stringify(source.ref)) throw new EditSequenceConflictError("That project source was detached or changed before import.");
    }
    if (input.change.action === "commands" && (input.change.sources?.length ?? 0) !== (input.sourceKeys?.length ?? 0)) throw new EditSequenceConflictError("The takes this edit imports do not match its request.");
    if (input.change.action === "commands" && input.change.sources) {
      const candidates = editSequenceSourceCandidates(project);
      input.change.sources.forEach((source, index) => {
        const candidate = candidates.find(row => row.key === input.sourceKeys![index]);
        if (!candidate || candidate.kind !== source.kind || candidate.shotId !== source.shotId || candidate.takeRunId !== source.clipRunId
          || JSON.stringify(candidate.ref) !== JSON.stringify(source.ref)) throw new EditSequenceConflictError("A take this edit imports was detached or changed before it was saved.");
      });
    }
    await input.recheckBytes();
    project.editor = changeProjectEditor(project.editor, input.change, { requestId: input.requestId, payloadSha256: input.payloadSha256, id: randomUUID(), createdAt: now() });
    project.updatedAt = now();
    await writeDb(db);
    const request = project.editor.requests.at(-1)!;
    return { project, replayed: false, ...(request.importedSourceId ? { importedSourceId: request.importedSourceId } : {}) };
  });
}

/** Publish only into the reserved sequence export. The original master and approval are never touched. */
export async function settleProjectEditSequenceExport(input: {
  projectId: string; requestId: string; payloadSha256: string; record?: EditSequenceExport; error?: string; recheckBytes: () => Promise<void>;
}): Promise<Project> {
  return withLock(async () => {
    const db = await readDb(), project = db.projects.find(row => row.id === input.projectId), editor = project?.editor;
    const reservation = editor?.requests.find(row => row.id === input.requestId);
    if (!project || !editor || !reservation || reservation.payloadSha256 !== input.payloadSha256) throw new EditSequenceConflictError("The export reservation is unavailable.");
    const record = input.record;
    const existing = editor.exports.find(row => row.id === reservation.exportId);
    if (existing) {
      if (record && JSON.stringify(record) !== JSON.stringify(existing)) throw new EditSequenceConflictError("The immutable export was already published with a different identity.");
      return project;
    }
    if (reservation.status !== "exporting") throw new EditSequenceConflictError("This export attempt has already settled. Start a new export to try again.");
    if (record) {
      const entry = editor.history.find(row => row.id === reservation.entryId);
      if (!entry || record.id !== reservation.exportId || record.entryId !== entry.id || record.sequenceSha256 !== editSequenceDigest(entry.sequence)
        || editSequenceDigest(record.plan) !== editSequenceDigest(planEditSequence(entry.sequence))
        || record.ref.type !== "output" || record.ref.subfolder !== `export/${project.slug.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "export"}/${record.id}`
        || !/^[a-f0-9]{64}$/.test(record.sha256) || !Number.isSafeInteger(record.byteLength) || record.byteLength <= 0) {
        throw new EditSequenceConflictError("The export no longer matches its reserved exact sequence.");
      }
      await input.recheckBytes();
    }
    project.editor = { ...editor, revision: editor.revision + 1,
      exports: record ? [...editor.exports, record] : editor.exports,
      requests: editor.requests.map(row => row.id === input.requestId ? { ...row, status: record ? "applied" as const : "failed" as const,
        ...(!record ? { error: input.error || "The export did not complete." } : {}) } : row) };
    project.updatedAt = now();
    await writeDb(db);
    return project;
  });
}

/**
 * RECORD A SOUND IMPORTED FOR THE CUT (P6, A4 · SFX). The file is already on disk under its SHA-256; this only lists it in
 * the project's source bin, once: the same bytes imported again answer the record they already have. Nothing else moves.
 */
export async function addProjectEditorAudio(projectId: string, sound: import("./types").ProjectEditorAudio): Promise<{ project: Project; sound: import("./types").ProjectEditorAudio; existed: boolean } | null> {
  return withLock(async () => {
    const db = await readDb(), project = db.projects.find(row => row.id === projectId);
    if (!project) return null;
    const existing = project.editorAudio?.find(row => row.sha256 === sound.sha256);
    if (existing) return { project, sound: existing, existed: true };
    project.editorAudio = [...project.editorAudio ?? [], sound];
    project.updatedAt = now();
    await writeDb(db);
    return { project, sound, existed: false };
  });
}

// ── Project mutations ────────────────────────────────────────────────────────

export async function createProject(input: CreateProjectInput): Promise<Project> {
  const validationError = validateCreateProjectInput(input);
  if (validationError) throw new StoreRefusalError(validationError);

  return withLock(async () => {
    const db = await readDb();
    /*
     * The offered canvas, refused rather than silently coerced. `createProject`
     * took whatever it was handed and looked it up in `ASPECTS`, so a caller
     * could make a 9:16 project through the API that no surface offers and
     * nothing else expects.
     */
    if (input.aspect !== undefined && !isOfferedAspect(input.aspect)) {
      throw new StoreRefusalError(
        `This product renders at ${OFFERED_ASPECT_IDS.join(", ")}. `
        + "Other canvases are a future feature.",
      );
    }
    const aspect: AspectId = input.aspect ?? "16:9";
    const dims = ASPECTS[aspect];
    const timestamp = now();

    /*
     * THE LOOK, RESOLVED AND LOCKED AT CREATION.
     *
     * Refused rather than ignored: an unknown id used to be impossible only
     * because nothing sent one. A wizard that posts a stale catalog id must not
     * create a project with NO look while reporting success -- that is the
     * failure this whole step exists to remove, arriving by a different door.
     */
    const lockedLook = input.styleCatalogId ? styleCatalogEntry(input.styleCatalogId) : null;
    if (input.styleCatalogId && !lockedLook) {
      throw new StoreRefusalError(`"${input.styleCatalogId}" is not a look this studio offers.`);
    }

    /*
     * Trimmed and capped to the same ceiling every contract field uses, so an
     * override cannot compose a prompt the panel lane would refuse at
     * admission for a length no editor ever showed.
     */
    const gradeOverride = typeof input.filmLook === "string"
      ? input.filmLook.trim().slice(0, STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS)
      : "";

    const baseSlug = slugify(input.name);
    const slug = db.projects.some((p) => p.slug === baseSlug)
      ? `${baseSlug}-${randomUUID().slice(0, 4)}`
      : baseSlug;

    const project: Project = {
      id: randomUUID(),
      slug,
      name: input.name.trim() || DEFAULT_PROJECT_NAME,
      kind: input.kind ?? "music-video",
      /*
       * Written only when chosen, so a project created without a look is
       * byte-identical on disk to one written before looks existed.
       */
      /*
       * A GRADE WITH NO LOOK IS STILL A GRADE (fixed 2026-08-30).
       *
       * The whole `styleCatalogId`/`styleContract` pair used to be written only
       * when a look was locked, so a producer who chose "Decide in the board" --
       * an offered card -- and then wrote into "The grade", whose hint in that
       * exact state reads "Pick a look above, or write the grade yourself",
       * got HTTP 201 and their text stored NOWHERE. No contract, no catalog id,
       * `colorWorld` empty. `createStoryboardBoard` then seeded no contract, so
       * the board's "The look" stage blocked with "The board has no style
       * contract, so every panel reads as its own film" and they retyped it.
       * Nothing anywhere said it had been dropped.
       *
       * `filmLook` is the one colour field that composes -- into every keyframe
       * prompt and into a sketch on any medium that is not graphite -- so a
       * contract carrying only it is strictly better than none: the three
       * sketch fields stay empty and compose to nothing, exactly as no contract
       * would, while the grade reaches the renders it is for.
       *
       * No `styleCatalogId` is written, because none was chosen. Deferring the
       * look stays deferred.
       */
      ...(!lockedLook && gradeOverride
        ? { styleContract: parseStoryboardStyleContract({ filmLook: gradeOverride }) }
        : {}),
      ...(lockedLook
        ? {
          styleCatalogId: lockedLook.id,
          /*
           * THE PRODUCER'S GRADE WINS OVER THE CATALOG'S, and only that field.
           * `filmLook` is the one colour field that composes -- into every
           * keyframe prompt, and into a sketch on any board medium that is not
           * graphite -- so the wizard's colour box writes HERE. The three
           * sketch fields stay the catalog's: they are the look's identity,
           * and a producer refines them in the board with the panels in view.
           *
           * Not a hashed-surface change: `project.styleContract` is read in
           * exactly one place, `createStoryboardBoard` below, which copies it
           * into the board once. Nothing recomputes a digest from it.
           */
          styleContract: gradeOverride
            ? { ...lockedLook.seed, filmLook: gradeOverride }
            : lockedLook.seed,
        }
        : {}),
      // Absent only for a caller that predates the question; `projectCastPolicy`
      // then falls back to the legacy `kind` derivation.
      ...(input.castPolicy ? { castPolicy: input.castPolicy } : {}),
      targetDurationSeconds:
        input.targetDurationSeconds != null
          ? Math.min(MAX_VIDEO_SECONDS, Math.max(10, Math.round(input.targetDurationSeconds)))
          : input.kind === "visual"
            ? 60
            : undefined,
      songTitle: input.songTitle?.trim() ?? "",
      /*
       * Written only when given, so a project created without one is unchanged
       * on disk. The board generator seeds its concept box from it, so a piece
       * described at length in the wizard no longer arrives with an empty brief.
       */
      ...(input.brief?.trim() ? { brief: input.brief.trim() } : {}),
      /*
       * Written only when answered, so a project created without it is
       * unchanged on disk and casts from the whole library, as before.
       */
      ...(typeof input.directorCastsLibrary === "boolean" ? { directorCastsLibrary: input.directorCastsLibrary } : {}),
      /*
       * A PIECE THE PRODUCER DID NOT DESCRIBE HAS NO DESCRIPTION (2026-08-25).
       *
       * These four carried invented defaults -- a genre of "deep house /
       * cinematic electronic", a "midnight ocean ... electric cyan and
       * violet-magenta" palette, and an atmospheric mood. The creation wizard
       * sends none of them (`toCreateProjectInput`), so EVERY piece got them,
       * and they are not inert:
       *
       *  - the workspace header and the dashboard card print them as the
       *    piece's identity, and no surface in the app can edit them, so a noir
       *    film introduced itself as an untitled deep-house track;
       *  - the storyboard drafter receives them in its brief under the
       *    instruction "Honor every field in the brief exactly (mood/color/rule
       *    ... are LOCKED)", so "Draft storyboard" returned electric-cyan scenes
       *    for a piece whose producer had written nothing of the kind and could
       *    not see why.
       *
       * Empty is the honest answer and it is not a hole: `fieldSheet` drops
       * falsy values from the brief, and `planningFacts` accepts "" (its gate is
       * `plainText`, which asks only for a string with no NUL). Stored projects
       * are untouched, so no snapshot re-hashes.
       */
      genre: input.genre?.trim() ?? "",
      mood: input.mood ?? "",
      colorWorld: input.colorWorld ?? "",
      visualRule: input.visualRule ?? "",
      /*
       * FOLLOWS THE CAST ANSWER. "abstract" negates "people, person, human, man,
       * woman, face, portrait ... performer, singer, dancer" -- so answering
       * "People" on the one screen that asks, and then having the project store a
       * negative prompt forbidding them, is a direct contradiction. It is
       * harmless only while the guarded lane runs `CFGGuider` at cfg 1, where the
       * negative is recorded and never applied; that is a property of the sampler
       * and it changes the moment anyone drives the dual-CFG scales apart.
       * `negativeNegatesPeople` exists to make this visible; better not to
       * author it in the first place.
       */
      /*
       * DERIVED FROM WHETHER THE POLICY HOLDS PEOPLE, not from one policy name.
       *
       * This tested `=== "single"`, so answering "Two together" -- whose own
       * card reads "Two characters can share a shot, each holding their own
       * face" -- stored the ABSTRACT negative, which forbids "people, person,
       * human, man, woman, face, portrait ... performer, singer, dancer". Every
       * cast shot in that piece then raised a banner saying the negative forbids
       * people, so the setup screen and the shot panel disagreed about whether
       * the piece had anyone in it.
       *
       * The ternary's own comment reasons only about single-vs-abstract; it
       * predates the ensemble policy, which arrived with #69 the next day and
       * did not update it. `CAST_POLICY_LIMIT` already says which policies hold
       * people, so a policy added later is covered the day it is added rather
       * than the day someone remembers this line.
       */
      negativePreset:
        input.negativePreset
        ?? (input.castPolicy && CAST_POLICY_LIMIT[input.castPolicy] > 0
          ? "performance"
          : "abstract"),
      customNegative: input.customNegative ?? "",
      aspect,
      width: dims.width,
      height: dims.height,
      fps: input.fps ?? 24,
      defaultDurationSeconds: input.defaultDurationSeconds ?? 8,
      defaultMode: input.defaultMode ?? "t2v",
      promptEnhance: input.promptEnhance ?? false,
      renderQuality: input.renderQuality ?? "draft",
      // Stored explicitly rather than left absent: the producer chose it at
      // setup, and an absent value would silently track any future change to the
      // default instead of holding what they picked.
      ltxRenderBudgetId: isLtxRenderBudgetId(input.ltxRenderBudgetId)
        ? input.ltxRenderBudgetId
        : LTX_DEFAULT_RENDER_BUDGET_ID,
      // Stored explicitly for the same reason: the weights the producer chose at setup (owner, 2026-12-09).
      ltxModelWeights: resolveLtxModelWeights(input.ltxModelWeights),
      createdAt: timestamp,
      updatedAt: timestamp,
      shots: [],
    };

    db.projects.push(project);
    await writeDb(db);
    return project;
  });
}

export interface CanvasValidationSuiteCommit {
  outcome: "created" | "replayed" | "stale" | "conflict" | "invalid" | "missing";
  projects: Project[];
  message: string;
}

function validationSuiteSlug(db: Db, name: string): string {
  const base = slugify(name);
  let slug = base;
  let suffix = 2;
  while (db.projects.some((project) => project.slug === slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
}

function validationShot(
  source: Project,
  preflight: CanvasValidationPreflight,
  blueprint: CanvasValidationShotBlueprint,
  sceneNumber: number,
  index: number,
  timestamp: string,
): Shot {
  return {
    id: randomUUID(),
    index,
    label: `${blueprint.testId} · ${blueprint.label}`,
    section: blueprint.testId,
    energy: "low",
    prompt: blueprint.prompt,
    useProjectNegative: true,
    negativeOverride: "",
    seed: blueprint.seed,
    refineSeed: blueprint.seed + 1,
    durationSeconds: blueprint.durationSeconds,
    fps: source.fps,
    width: source.width,
    height: source.height,
    mode: "i2v",
    method: "motion",
    motionEngine: "ltx",
    renderQuality: null,
    promptEnhance: false,
    cameraMove: "",
    direction: null,
    sceneNumber,
    referenceImage: null,
    status: "draft",
    promptId: null,
    output: null,
    error: null,
    stage: "idle",
    keyframe: null,
    keyframeRunId: null,
    clip: null,
    clipRunId: null,
    audio: null,
    audioStart: null,
    audioEnd: null,
    keyframePromptId: null,
    castMemberIds: blueprint.bindings.characterId === null ? [] : [blueprint.bindings.characterId],
    validationCase: {
      version: 1,
      blueprintSha256: preflight.blueprintSha256,
      testId: blueprint.testId,
      objective: blueprint.objective,
      readiness: blueprint.readiness,
      animationReadiness: blueprint.animationReadiness,
      blockers: blueprint.blockers.map((blocker) => ({ ...blocker })),
      animationBlockers: blueprint.animationBlockers.map((blocker) => ({ ...blocker })),
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function validationProject(
  db: Db,
  source: Project,
  preflight: CanvasValidationPreflight,
  batch: CanvasValidationBatchBlueprint,
  timestamp: string,
): Project {
  /* Cast has one owner (#58): the shot's own list, with its descriptor frozen on the project. */
  const castDescriptors: NonNullable<Project["castDescriptors"]> = {};
  const sceneLooks: NonNullable<Project["sceneLooks"]> = {};
  const shots: Shot[] = [];
  for (const scene of batch.scenes) {
    const shotBlueprint = scene.shots[0];
    const character = preflight.assets.character;
    const look = preflight.assets.look;
    if (scene.bindings.characterId && character?.id === scene.bindings.characterId) {
      castDescriptors[character.id] = {
        name: character.name,
        description: character.description,
        image: character.image,
        sourceArtifact: character.sourceArtifact,
      };
    }
    if (scene.bindings.lookId && look?.id === scene.bindings.lookId) {
      sceneLooks[String(scene.sceneNumber)] = {
        characterId: look.characterId,
        lookId: look.id,
        name: look.name,
        description: look.description,
        image: look.image,
      };
    }
    shots.push(
      validationShot(
        source,
        preflight,
        shotBlueprint,
        scene.sceneNumber,
        shotIndexAt(shots.length),
        timestamp,
      ),
    );
  }
  return {
    ...source,
    id: randomUUID(),
    slug: validationSuiteSlug(db, batch.name),
    name: batch.name,
    kind: batch.projectConfig.kind,
    targetDurationSeconds: batch.projectConfig.targetDurationSeconds,
    songTitle: "",
    aspect: batch.projectConfig.aspect,
    width: batch.projectConfig.width,
    height: batch.projectConfig.height,
    fps: batch.projectConfig.fps,
    defaultDurationSeconds: batch.projectConfig.defaultDurationSeconds,
    defaultMode: batch.projectConfig.defaultMode,
    negativePreset: batch.projectConfig.negativePreset,
    promptEnhance: batch.projectConfig.promptEnhance,
    renderQuality: batch.projectConfig.renderQuality,
    keyframeEngine: batch.keyframeEngine,
    continuity: batch.projectConfig.continuity,
    brief: `${batch.purpose} Configuration-only Canvas validation; no render was queued by Auto-build.`,
    finalCut: null,
    finalCutApproved: false,
    originalShotOrder: null,
    sceneLooks,
    sceneLocationLooks: {},
    castDescriptors,
    locationDescriptors: {},
    validationSuite: {
      version: 1,
      templateId: preflight.templateId,
      blueprintSha256: preflight.blueprintSha256,
      sourceProjectId: preflight.sourceProject.id,
      batchId: batch.batchId,
      createdAt: timestamp,
    },
    createdAt: timestamp,
    updatedAt: timestamp,
    shots,
  };
}

function exactValidationReplay(
  projects: Project[],
  preflight: CanvasValidationPreflight,
): boolean {
  if (projects.length !== preflight.batches.length) return false;
  return preflight.batches.every((batch) => {
    const project = projects.find(
      (candidate) => candidate.validationSuite?.batchId === batch.batchId,
    );
    if (
      !project
      || project.name !== batch.name
      || project.keyframeEngine !== batch.keyframeEngine
      || project.targetDurationSeconds !== batch.projectConfig.targetDurationSeconds
      || project.defaultMode !== batch.projectConfig.defaultMode
      || project.promptEnhance !== batch.projectConfig.promptEnhance
      || project.continuity !== batch.projectConfig.continuity
      || Object.hasOwn(project, "ltxAudioDefault")
      || project.shots.length !== batch.scenes.length
    ) return false;
    return batch.scenes.every((scene, index) => {
      const expected = scene.shots[0];
      const shot = project.shots[index];
      if (
        !shot
        || shot.validationCase?.testId !== expected.testId
        || shot.validationCase.blueprintSha256 !== preflight.blueprintSha256
        || shot.validationCase.readiness !== expected.readiness
        || shot.validationCase.animationReadiness !== expected.animationReadiness
        || JSON.stringify(shot.validationCase.blockers) !== JSON.stringify(expected.blockers)
        || JSON.stringify(shot.validationCase.animationBlockers ?? []) !== JSON.stringify(expected.animationBlockers)
        || shot.prompt !== expected.prompt
        || shot.seed !== expected.seed
        || shot.durationSeconds !== expected.durationSeconds
        || shot.sceneNumber !== scene.sceneNumber
        || JSON.stringify(shot.castMemberIds ?? [])
          !== JSON.stringify(expected.bindings.characterId ? [expected.bindings.characterId] : [])
      ) return false;
      const key = String(scene.sceneNumber);
      return (project.sceneLooks?.[key]?.lookId ?? null) === expected.bindings.lookId;
    });
  });
}

/**
 * Commit one approved validation Blueprint in one db.json replacement.
 * This command creates configuration only: no Run, prompt id, or queue call exists here.
 */
export async function commitCanvasValidationSuite(
  preflight: CanvasValidationPreflight,
): Promise<CanvasValidationSuiteCommit> {
  if (
    preflight.version !== 1
    || preflight.templateId !== "canvas-core-8"
    || !preflight.applyAllowed
    || !/^[0-9a-f]{64}$/.test(preflight.blueprintSha256)
    || preflight.summary.blocked > 0
  ) {
    return {
      outcome: "invalid",
      projects: [],
      message: "The Canvas validation Blueprint is not buildable.",
    };
  }
  return withLock(async () => {
    const db = await readDb();
    const source = db.projects.find(
      (project) => project.id === preflight.sourceProject.id,
    );
    if (!source) {
      return { outcome: "missing", projects: [], message: "Source project not found." };
    }
    if (source.updatedAt !== preflight.sourceProject.updatedAt) {
      return {
        outcome: "stale",
        projects: [],
        message: "The source project changed after preview. Refresh the exact preview.",
      };
    }
    const sourceSuites = db.projects.filter(
      (project) => project.validationSuite?.sourceProjectId === source.id,
    );
    const exact = sourceSuites.filter(
      (project) => project.validationSuite?.blueprintSha256 === preflight.blueprintSha256,
    );
    if (exact.length > 0) {
      return exactValidationReplay(exact, preflight)
        ? {
            outcome: "replayed",
            projects: exact,
            message: "This exact validation suite already exists; no duplicate was created.",
          }
        : {
            outcome: "conflict",
            projects: exact,
            message: "A partial or changed copy of this validation suite already exists.",
          };
    }
    if (sourceSuites.length > 0) {
      return {
        outcome: "conflict",
        projects: sourceSuites,
        message: "This source project already owns a different Canvas validation suite.",
      };
    }
    const timestamp = now();
    for (const batch of preflight.batches) {
      const project = validationProject(db, source, preflight, batch, timestamp);
      db.projects.push(project);
    }
    await writeDb(db);
    const committedDb = await readDb();
    const readback = committedDb.projects.filter(
      (project) => project.validationSuite?.sourceProjectId === source.id
        && project.validationSuite.blueprintSha256 === preflight.blueprintSha256,
    );
    if (!exactValidationReplay(readback, preflight)) {
      throw new StoreRefusalError(
        "Canvas validation suite write completed but exact readback verification failed.",
      );
    }
    return {
      outcome: "created",
      projects: readback,
      message: "Created the exact Canvas validation configuration. No render was queued.",
    };
  });
}

function studioSession(
  project: Project,
  sessionId: string,
): SceneBuilderStudioSessionV1 | null {
  const studio = project.sceneBuilderStudio?.version === 1
    ? project.sceneBuilderStudio
    : null;
  return studio?.sessions.find((session) => session.id === sessionId) ?? null;
}
const SCENE_BUILDER_PLANNING_STALE_MS = 10 * 60 * 1_000;

export class ProjectEditSourceChangedError extends Error {
  constructor() {
    super("The project settings or story source changed. Review the current project before applying this change.");
    this.name = "ProjectEditSourceChangedError";
  }
}

export async function updateProject(
  id: string,
  patch: ProjectPatch,
  expectedFinalCut?: FinalCutApprovalIdentity,
  expectedSource?: ProjectEditSource,
): Promise<Project | null> {
  const validationError = validateProjectPatch(patch);
  if (validationError) throw new StoreRefusalError(validationError);
  if (expectedFinalCut !== undefined && (!isFinalCutApprovalIdentity(expectedFinalCut) || patch.finalCutApproved === undefined)) {
    throw new StoreRefusalError("A final-cut approval precondition requires an exact master identity and an approval change.");
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === id);
    if (!project) return null;

    if (expectedSource && (project.updatedAt !== expectedSource.updatedAt
      || directorStorySourceSha(project) !== expectedSource.storySourceSha
      || (project.directorCastsLibrary !== false) !== expectedSource.directorCastsLibrary)) {
      throw new ProjectEditSourceChangedError();
    }

    // Export can finish between the browser's click and this queued write.
    // Compare inside the same lock that publishes a master, before any patch.
    if (expectedFinalCut && !matchesFinalCutApprovalIdentity(project.finalCut, expectedFinalCut)) {
      throw new FinalCutApprovalChangedError();
    }

    /*
     * NARROWING the cast policy must not strand cast that already exists.
     *
     * Widening is always safe -- nothing stored becomes illegal -- which is the
     * whole reason this field became patchable: a project made before the
     * "ensemble" answer existed could not reach the two-character lane, and the
     * refusal telling a producer to turn ensemble on had nowhere to turn it on.
     *
     * The other direction needs a guard, for the reason `projectCastPolicy`
     * already gives: evidence that already exists is not invalidated by a rule
     * invented afterwards. Refusing beats silently un-casting people from
     * finished, receipted shots.
     */
    if (patch.castPolicy !== undefined && patch.castPolicy !== project.castPolicy) {
      const limit = CAST_POLICY_LIMIT[patch.castPolicy];
      const over = project.shots.filter((shot) => (shot.castMemberIds?.length ?? 0) > limit);
      if (over.length > 0) {
        throw new CastPolicyError(
          limit === 0
            ? `${over.length} shot(s) already hold a character, so this piece cannot become one that holds no people. Un-cast them first.`
            : `${over.length} shot(s) already hold more than ${limit === 1 ? "one character" : `${limit} characters`}. Reduce them first, or leave the piece as it is.`,
        );
      }
    }

    Object.assign(project, patch);
    /**
     * Keep dimensions in sync with the chosen aspect ratio — AND carry the change
     * onto existing shots.
     *
     * This used to update the project only. Shots snapshot geometry at creation
     * (`makeShot`, `addShot`) and nothing ever rewrote it, so switching a project
     * 16:9 -> 9:16 left every existing shot rendering 16:9 forever, with no
     * surface able to correct it: the shot card shows width x height read-only,
     * and the render-resolution picker only changes the pixel BUDGET, taking the
     * aspect from `shot.width/height`.
     *
     * Shots with an in-flight or completed render are deliberately skipped. Their
     * geometry is bound into an admitted snapshot and re-checked at settlement;
     * rewriting it would make a correct Run fail its own drift check.
     */
    if (patch.aspect) {
      const dims = ASPECTS[patch.aspect];
      project.width = dims.width;
      project.height = dims.height;
      for (const shot of project.shots) {
        if (shot.promptId || shot.status === "queued" || shot.status === "rendering") continue;
        shot.width = dims.width;
        shot.height = dims.height;
      }
    }
    // Same reasoning for frame rate: `shot.fps` is what the 2.5 lane submits, so a
    // project-level change that never reaches shots changes nothing at all.
    if (patch.fps !== undefined && patch.fps !== null) {
      for (const shot of project.shots) {
        if (shot.promptId || shot.status === "queued" || shot.status === "rendering") continue;
        shot.fps = patch.fps;
      }
    }
    project.updatedAt = now();
    await writeDb(db);
    return project;
  });
}

/** The name a project gets when it is made without one. */
export const DEFAULT_PROJECT_NAME = "Untitled Project";

/**
 * A conversation may adopt only the exact story source the artist reviewed.
 *
 * THE ARTIST'S NAME STAYS (owner's film, 2026-11-19: "Bandwidth: Four Seasons", typed at Start a piece, became the
 * story's title "The Road That Remembers" on adoption). The story's title names the piece only while the piece has no
 * name of its own (`DEFAULT_PROJECT_NAME`). The brief is still emptied, deliberately: a Film's words are its treatment
 * and its brief together (`filmWordsSource`), so a brief kept beside the adopted story would have Film Notes read the
 * starting idea as part of the story, and the adoption is recognised only while the brief is empty
 * (`directorStoryAdoptionState`).
 *
 * THE REPLACED BRIEF IS KEPT WITH THE ADOPTION (story-identity U3, Director evaluation 2026-11-23, #7). The eval's brief
 * ("... About 30 seconds, six shots, two places.") was emptied with nothing said and kept nowhere on the project; a brief
 * written on the Brief step survived only inside a request record. So the same locked write records the exact text it
 * clears as the marker's `replacedBrief`, which the Brief step shows and the adopt reply mentions. An adoption that
 * clears no brief (a revised story adopted after the first) carries the earlier marker's words forward, so a revision
 * never loses them. The field is in no hash and no fence; the brief is still emptied, so every source sha is unchanged.
 */
export async function adoptProjectStoryIfCurrent(
  projectId: string, expectedSourceSha: string, story: { readonly title: string; readonly outline: string },
  decision?: { readonly proposalMessageId: string; readonly contentSha: string; readonly userMessageId: string; readonly requestId: string },
  assertCurrent?: () => void,
): Promise<{ readonly outcome: "saved"; readonly project: Project } | { readonly outcome: "stale" | "not-found" }> {
  const invalid = validateProjectPatch({ name: story.title, treatment: story.outline, brief: "" });
  if (invalid) throw new StoreRefusalError(invalid);
  return withLock(async () => {
    const db = await readDb(), project = db.projects.find(row => row.id === projectId);
    if (!project) return { outcome: "not-found" };
    if (directorStorySourceSha(project) !== expectedSourceSha) return { outcome: "stale" };
    assertCurrent?.();
    const named = !!project.name.trim() && project.name.trim() !== DEFAULT_PROJECT_NAME;
    const replacedBrief = project.brief?.trim() ? project.brief : project.directorStoryAdoption?.replacedBrief;
    Object.assign(project, { ...(named ? {} : { name: story.title }), treatment: story.outline, brief: "" }, { updatedAt: now() });
    if (decision) project.directorStoryAdoption = { version: 1, ...decision, sourceSha: directorStorySourceSha(project), adoptedAt: now(), planningJobId: null,
      ...(typeof replacedBrief === "string" && replacedBrief.trim() ? { replacedBrief } : {}) };
    await writeDb(db, assertCurrent);
    return { outcome: "saved", project };
  });
}

/**
 * Associate the existing planning job only while the source the caller read is still current and the marker names the
 * same adopted draft. The marker's own `sourceSha` is the source at adoption: a later name, length or cast-policy change
 * keeps the adoption (story-identity U1, 2026-11-23), so its Film Notes job can still be recorded on it.
 */
export async function recordDirectorStoryPlanningJob(projectId: string, sourceSha: string, proposalMessageId: string, planningJobId: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb(), project = db.projects.find(row => row.id === projectId), marker = project?.directorStoryAdoption;
    if (!project || !marker || directorStorySourceSha(project) !== sourceSha || marker.proposalMessageId !== proposalMessageId) return false;
    project.directorStoryAdoption = { ...marker, planningJobId };
    await writeDb(db);
    return true;
  });
}

function formatClockSec(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/**
 * The take length for an audio-derived shot: the real length of its slot.
 *
 * This used to be `Math.max(1, Math.min(MAX_SCENE_SECONDS, Math.round(end - start) || 6))`
 * — whole-second rounding plus a 10s clamp. Both were harmless on LTX 2.3, where
 * `durationSeconds` was INERT: the graph owned a fixed-length take and ignored
 * the field, so it was a timeline label and the export stretched the short clip to
 * fill the real slot ("cinematic stretch").
 *
 * On 2.5 the same field is a declared slot the graph turns into frames, so
 * rounding silently changes what renders: a 7.4s audio section became a 7s take,
 * and a 12s one became 10s. The producer was never told.
 *
 * Kept: the sub-second floor, because a take shorter than the model's own minimum
 * is not a shorter clip, it is a failure. Bounded by MAX_SHOT_SECONDS (the model's
 * 20s temporal horizon) rather than MAX_SCENE_SECONDS, which is an editorial
 * scene-planning preference from the WAN era and has no authority over a take.
 */
function sceneLen(start: number, end: number): number {
  const span = end - start;
  if (!Number.isFinite(span) || span <= 0) return LTX25_DEFAULT_SECONDS;
  // Three decimals: the planners already cut on sub-millisecond beat boundaries,
  // and the graph derives its own 8n+1 frame count from whatever it is given.
  return Math.min(MAX_SHOT_SECONDS, Math.max(1, Math.round(span * 1000) / 1000));
}


/** Build a full Shot from project defaults + scene-specific fields. */
/**
 * FREEZE A CAST SNAPSHOT ONTO THE PROJECT. Both shot writers must call this.
 *
 * CASTING AN ID IS ONLY HALF THE WRITE, and the other half is invisible until a
 * render. `composeShotPrompt` is pure and client-safe, so it weaves only
 * descriptors it finds ON the project -- with none, it weaves the NAME, and
 * "Bandwidth and Zero" rendered a `zbw` logotype and no people. The conditioned
 * Qwen lane is stricter still and refuses outright without
 * `sourceArtifact`.
 *
 * EXTRACTED 2026-08-27 (#76), because the second writer never did it at all.
 * `createShotsFromStoryboard` passed `castMemberIds` into `makeShot`, which
 * neither declared it nor set it, so cast parsed from a storyboard import
 * reached no stored Shot -- the call site's spread hid that from
 * excess-property checking. Fixing `makeShot` alone would have been WORSE: it
 * would have produced Shots carrying cast ids with no descriptors, which is the
 * silent-wrong-render failure above rather than a silent no-op.
 *
 * Duplicating this block instead of sharing it is the same defect one level up:
 * two copies that drift are how the two writers came to disagree in the first
 * place.
 *
 * Mutates `project.castDescriptors` in place; the caller owns the write.
 */
async function freezeCastDescriptors(
  project: Project,
  castMemberIds: readonly string[],
): Promise<void> {
  if (castMemberIds.length === 0) return;
  const snaps = { ...(project.castDescriptors ?? {}) };
  for (const id of castMemberIds) {
    const c = await getCharacter(id);
    if (!c) {
      throw new CharacterSourceAuthorityError(
        `Cast character ${id} no longer exists in the library.`,
      );
    }
    const source = await verifiedCharacterSource(c);
    snaps[id] = {
      name: c.name,
      description: c.description,
      image: source.ref,
      sourceArtifact: source,
      // Turnarounds frozen HERE, with the rest of the cast snapshot, because
      // the render path may not read the character store — a library edit
      // mid-flight must not change what an admitted Run renders. Re-casting
      // is the refresh command, exactly as for `sourceArtifact`.
      //
      // They exist so the reference sheet can show WARDROBE. Measured
      // 2026-08-17 (Ingredients arm A): a sheet built from the identity ref
      // alone is a pure face crop, carries identity better than any other
      // lane (identity_anchor 0.6732), and drops costume entirely.
      ...(characterTurnaroundRefs(c, source.ref).length > 0
        ? { turnarounds: characterTurnaroundRefs(c, source.ref) }
        : {}),
      ...(Object.keys(characterViewArtifacts(c)).length > 0
        ? { viewArtifacts: characterViewArtifacts(c) }
        : {}),
      /*
       * The composed motion reference (2026-09-15), frozen only while it still
       * matches the views it was composed from: a reference lane binds it
       * instead of the raw source, and a stale one would bind a picture of a
       * body the artist has since replaced. Re-casting refreshes it, as above.
       */
      ...(await frozenMotionReference(c)),
    };
  }
  project.castDescriptors = snaps;
}

/** The character's motion reference for a cast snapshot, when it matches the views it was composed from. */
async function frozenMotionReference(character: Character): Promise<{ motionReference?: { ref: ComfyRef; sha256: string; byteLength: number } }> {
  const record = character.motionReference ?? null;
  if (!record) return {};
  const { stale } = await motionReferenceStale(character);
  if (stale) return {};
  return { motionReference: { ref: record.ref, sha256: record.artifactSha256, byteLength: record.byteLength } };
}

export class SceneBuilderShotPlanningBusyError extends Error {
  constructor() {
    super("Shot planning is already active for this Scene Builder session.");
    this.name = "SceneBuilderShotPlanningBusyError";
  }
}

function recentSceneBuilderPlanning(progress: SceneBuilderShotPlanningV1 | undefined): boolean {
  if (progress?.status !== "planning") return false;
  const updatedAt = Date.parse(progress.updatedAt);
  return Number.isFinite(updatedAt) && Date.now() - updatedAt < SCENE_BUILDER_PLANNING_STALE_MS;
}

/** Persist one immutable Reference Pack analysis session. No render or Shot write. */
export async function commitSceneBuilderStudioSession(
  projectId: string,
  session: SceneBuilderStudioSessionV1,
): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === projectId);
    if (!project) return null;
    const state = project.sceneBuilderStudio?.version === 1
      ? project.sceneBuilderStudio
      : { version: 1 as const, sessions: [] };
    if (state.sessions.some((value) => value.id === session.id)) {
      throw new StoreRefusalError("Scene Builder Studio session id already exists.");
    }
    project.sceneBuilderStudio = {
      ...state,
      sessions: [...state.sessions, session].slice(-20),
      activeSessionId: session.id,
    };
    project.updatedAt = now();
    await writeDb(db);
    return project;
  });
}

/** Select one exact uploaded source as visual authority; never queues media. */
export async function selectSceneBuilderStudioStyleAnchor(input: {
  projectId: string;
  sessionId: string;
  sourceArtifactId: string;
  expectedSourceSetSha256: string;
  expectedConceptSetSha256: string;
}): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === input.projectId);
    if (!project) return null;
    const session = studioSession(project, input.sessionId);
    if (!session) throw new SceneBuilderStudioRefusalError("Scene Builder Studio session not found.");
    if (
      session.sourceSetSha256 !== input.expectedSourceSetSha256
      || session.conceptSetSha256 !== input.expectedConceptSetSha256
    ) {
      throw new SceneBuilderStudioRefusalError("The Reference Pack analysis changed before style-anchor selection.");
    }
    const source = session.sources.find(
      (value) => value.artifactId === input.sourceArtifactId,
    );
    if (!source || source.sha256 !== source.artifactId) {
      throw new SceneBuilderStudioRefusalError("Style anchor not found in this exact Reference Pack.");
    }
    const selectedAt = now();
    const anchor: SceneBuilderStyleAnchorV1 = {
      sourceArtifactId: source.artifactId,
      sourceSha256: source.sha256,
      selectedAt,
    };
    const changed = session.styleAnchor?.sourceSha256 !== anchor.sourceSha256;
    session.styleAnchor = anchor;
    if (changed) {
      delete session.selectedStyle;
      delete session.adoptedStyleProof;
      delete session.shotPlanning;
      delete session.shotPlan;
    }
    session.updatedAt = selectedAt;
    project.sceneBuilderStudio!.activeSessionId = session.id;
    project.updatedAt = selectedAt;
    await writeDb(db);
    return project;
  });
}

/** Explicitly select one exact style Candidate; changing it invalidates proof and Shot plans. */
export async function selectSceneBuilderStudioStyle(input: {
  projectId: string;
  sessionId: string;
  conceptId: string;
  expectedSourceSetSha256: string;
  expectedConceptSetSha256: string;
}): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === input.projectId);
    if (!project) return null;
    const session = studioSession(project, input.sessionId);
    if (!session) throw new SceneBuilderStudioRefusalError("Scene Builder Studio session not found.");
    if (
      session.sourceSetSha256 !== input.expectedSourceSetSha256
      || session.conceptSetSha256 !== input.expectedConceptSetSha256
    ) {
      throw new SceneBuilderStudioRefusalError("The Reference Pack analysis changed before style selection.");
    }
    const concept = session.styleConcepts.find((value) => value.id === input.conceptId);
    if (!concept) throw new SceneBuilderStudioRefusalError("Style concept not found in this exact analysis.");
    const selection: SceneBuilderStyleSelectionV1 = {
      conceptId: concept.id,
      conceptSha256: concept.sha256,
      selectedAt: now(),
    };
    const changed = session.selectedStyle?.conceptSha256 !== concept.sha256;
    session.selectedStyle = selection;
    if (changed) {
      delete session.adoptedStyleProof;
      delete session.shotPlanning;
      delete session.shotPlan;
    }
    session.updatedAt = selection.selectedAt;
    project.sceneBuilderStudio!.activeSessionId = session.id;
    project.updatedAt = selection.selectedAt;
    await writeDb(db);
    return project;
  });
}

/** Adopt one exact receipt-bound Style Proof after Human Review. */
export async function adoptSceneBuilderStyleProof(input: {
  projectId: string;
  sessionId: string;
  expectedSourceSetSha256: string;
  expectedConceptSetSha256: string;
  expectedConceptSha256: string;
  proof: SceneBuilderAdoptedStyleProofV1;
}): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === input.projectId);
    if (!project) return null;
    const session = studioSession(project, input.sessionId);
    if (!session) throw new SceneBuilderStudioRefusalError("Scene Builder Studio session not found.");
    if (
      session.sourceSetSha256 !== input.expectedSourceSetSha256
      || session.conceptSetSha256 !== input.expectedConceptSetSha256
    ) {
      throw new SceneBuilderStudioRefusalError("The Reference Pack analysis changed before proof adoption.");
    }
    const concept = session.styleConcepts.find((value) => value.sha256 === input.expectedConceptSha256);
    if (!concept) throw new SceneBuilderStudioRefusalError("The reviewed style concept is no longer exact.");
    const styleChanged = session.selectedStyle?.conceptSha256 !== concept.sha256;
    session.selectedStyle = {
      conceptId: concept.id,
      conceptSha256: concept.sha256,
      selectedAt: input.proof.adoptedAt,
    };
    const changed = styleChanged || session.adoptedStyleProof?.artifactSha256 !== input.proof.artifactSha256;
    session.adoptedStyleProof = input.proof;
    if (changed) {
      delete session.shotPlanning;
      delete session.shotPlan;
    }
    session.updatedAt = input.proof.adoptedAt;
    project.updatedAt = input.proof.adoptedAt;
    await writeDb(db);
    return project;
  });
}

/** Start one visible orchestrated planning attempt. Existing reviewed Shot plans stay active until replacement. */
export async function startSceneBuilderShotPlanning(input: {
  projectId: string;
  sessionId: string;
  expectedSourceSetSha256: string;
  expectedStyleConceptSha256: string;
  expectedStyleProofRunId: string;
  expectedStyleProofArtifactSha256: string;
  progress: SceneBuilderShotPlanningV1;
}): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === input.projectId);
    if (!project) return null;
    const session = studioSession(project, input.sessionId);
    if (!session) throw new SceneBuilderStudioRefusalError("Scene Builder Studio session not found.");
    const proof = session.adoptedStyleProof;
    if (
      session.sourceSetSha256 !== input.expectedSourceSetSha256
      || session.selectedStyle?.conceptSha256 !== input.expectedStyleConceptSha256
      || !proof
      || proof.runId !== input.expectedStyleProofRunId
      || proof.artifactSha256 !== input.expectedStyleProofArtifactSha256
    ) {
      throw new SceneBuilderStudioRefusalError("The approved style or Style Proof changed before Shot planning started.");
    }
    if (recentSceneBuilderPlanning(session.shotPlanning) && session.shotPlanning?.id !== input.progress.id) {
      throw new SceneBuilderShotPlanningBusyError();
    }
    session.shotPlanning = input.progress;
    session.updatedAt = input.progress.updatedAt;
    project.updatedAt = input.progress.updatedAt;
    await writeDb(db);
    return project;
  });
}

/** Checkpoint one exact planning attempt; stale/replaced requests cannot overwrite newer state. */
export async function updateSceneBuilderShotPlanning(input: {
  projectId: string;
  sessionId: string;
  runId: string;
  patch: Partial<Omit<SceneBuilderShotPlanningV1, "version" | "id" | "startedAt">>;
}): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === input.projectId);
    if (!project) return null;
    const session = studioSession(project, input.sessionId);
    if (!session) throw new StoreRefusalError("Scene Builder Studio session not found.");
    const current = session.shotPlanning;
    if (!current || current.id !== input.runId) {
      throw new StoreRefusalError("This Shot planning attempt is no longer current.");
    }
    if (current.status !== "planning") {
      throw new StoreRefusalError("This Shot planning attempt has already finished.");
    }
    const updatedAt = input.patch.updatedAt ?? now();
    session.shotPlanning = {
      ...current,
      ...input.patch,
      version: 1,
      id: current.id,
      startedAt: current.startedAt,
      updatedAt,
    };
    session.updatedAt = updatedAt;
    project.updatedAt = updatedAt;
    await writeDb(db);
    return project;
  });
}

/** Persist one source/style/proof-bound semantic Shot Candidate. */
export async function commitSceneBuilderShotPlan(input: {
  projectId: string;
  sessionId: string;
  plan: SceneBuilderShotPlanV1;
  planningRunId?: string;
}): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === input.projectId);
    if (!project) return null;
    const session = studioSession(project, input.sessionId);
    if (!session) throw new StoreRefusalError("Scene Builder Studio session not found.");
    const proof = session.adoptedStyleProof;
    if (
      session.sourceSetSha256 !== input.plan.sourceSetSha256
      || session.selectedStyle?.conceptSha256 !== input.plan.styleConceptSha256
      || !proof
      || proof.runId !== input.plan.styleProofRunId
      || proof.artifactSha256 !== input.plan.styleProofArtifactSha256
    ) {
      throw new StoreRefusalError("The approved style or Style Proof changed before Shot planning completed.");
    }
    if (input.planningRunId && session.shotPlanning?.id !== input.planningRunId) {
      throw new StoreRefusalError("This Shot planning attempt is no longer current.");
    }
    if (input.planningRunId && session.shotPlanning?.status !== "planning") {
      throw new StoreRefusalError("This Shot planning attempt has already finished.");
    }
    session.shotPlan = input.plan;
    if (input.planningRunId && session.shotPlanning) {
      session.shotPlanning = {
        ...session.shotPlanning,
        status: "completed",
        phase: "completed",
        completedScenes: session.shotPlanning.totalScenes,
        plannedShots: input.plan.items.length,
        currentSceneNumber: undefined,
        currentSceneTitle: undefined,
        updatedAt: input.plan.createdAt,
        completedAt: input.plan.createdAt,
        completedPlanId: input.plan.id,
        error: undefined,
      };
    }
    session.updatedAt = input.plan.createdAt;
    project.updatedAt = input.plan.createdAt;
    await writeDb(db);
    return project;
  });
}

export async function setSceneLook(
  id: string,
  sceneNumber: number,
  look: NonNullable<Project["sceneLooks"]>[string] | null,
): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === id);
    if (!project) return null;
    const map = { ...(project.sceneLooks ?? {}) };
    if (look) map[String(sceneNumber)] = look;
    else delete map[String(sceneNumber)];
    project.sceneLooks = map;
    project.updatedAt = now();
    await writeDb(db);
    return project;
  });
}

// ── Item migration (per-project designAssets → global item library) ──────────

/** Process-level guard so the migration check is O(1) after the first run. */
let itemsMigrated = false;

/*
 * `migrateItemsIfNeeded` and `projectWithItems` were deleted with #57
 * (2026-08-24), together with `lib/projects/item-migration.ts`.
 *
 * They existed to move a per-project `designAssets` array into the global item
 * library and then HYDRATE it back on read, so `shot.designAssetIds` kept
 * resolving through the transition. All three fields are gone: an item is a
 * prompt word now, and the global library at data/items.json is where a reusable
 * item lives.
 *
 * The migration had already run to completion -- 0 projects carried a legacy
 * `designAssets` entry when this was removed, so nothing is stranded. The
 * `db.__itemsMigrated` flag stays on stored records as inert residue; nothing
 * reads it, and rewriting every project to drop one boolean would be a worse
 * trade than leaving it.
 *
 * WORTH KEEPING FROM THE OLD NOTE: the hydration was a real divergence source.
 * `getProject` hydrated `designAssets` from `itemIds` while the server read the
 * UN-hydrated project, so a client-side policy could refuse a render the server
 * would have admitted -- a dead button for a Run that was actually allowed. Any
 * future read-time hydration should expect that failure mode.
 */

/**
 * LAY EVERY SHOT ON A SET OF SONG SLOTS — the writer for a beat-aligned cut.
 *
 * Assigned shots take the slot's timeline position, audio range, duration and
 * scene. Trusted server path: render bookkeeping (status, clips, takes,
 * keyframes, seeds, prompts) is untouched.
 *
 * ## This refuses three things it used to write, and each was a real hazard
 *
 * It had no callers from the day the first song lane was deleted until the beat
 * planner arrived, so hardening it costs no history.
 *
 * **A PARTIAL MAP.** It used to append unmapped shots with their range CLEARED,
 * which looks like a tidy fallback and is not: `planShotReorder` nulls the
 * range of any shot landing on a position whose slot is null, so in a
 * half-ranged project ONE drag or one nudge-arrow click destroys the placement
 * of every shot after the first unranged one. Every shot or none.
 *
 * **A DURATION OUTSIDE THE MODEL'S BOUNDS.** It wrote `round2(end - start)`
 * with no floor and no ceiling. `durationSeconds` is not a label: under 1 s or
 * over `MAX_SHOT_SECONDS` it makes the hashed keyframe snapshot UNREADABLE
 * rather than invalid, and a Run issued before the remap then fails adoption
 * with "the Project or Shot changed" — discarding an image the GPU already
 * produced.
 *
 * **AN ORDER WITH NO WAY BACK.** It rewrote `shot.index` without the
 * `originalShotOrder` snapshot every other index writer takes, so a remap was
 * the one reordering in this tree a producer could not undo. It now snapshots
 * exactly as `applyShotReorder` does. That restores ORDER, not timing — there
 * is no timing undo, and callers should say so rather than imply one.
 *
 * The active-render refusal is the CALLER'S: this is inside the store lock and
 * the project's timeline fence (`withProjectTimelineMutationMaintenance`, P3) is
 * the owner of "not while a shot of this project is working".
 *
 * The board's panels follow the Shots in the same write (`followShotsWithPanels`).
 */export async function remapShotsToSlots(
  projectId: string,
  mapped: {
    shotId: string;
    start: number;
    end: number;
    scene: number;
    method?: Shot["method"];
  }[],
): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;

    const bySlot = [...mapped].sort((a, b) => a.start - b.start);
    const mappedIds = new Set(bySlot.map((m) => m.shotId));
    /* EVERY SHOT OR NONE -- see the note above on what a partial map costs. */
    if (mappedIds.size !== bySlot.length) {
      throw new StoreRefusalError("The slot plan names the same shot twice.");
    }
    if (project.shots.some((shot) => !mappedIds.has(shot.id)) || mappedIds.size !== project.shots.length) {
      throw new StoreRefusalError("The slot plan must cover every shot in the project, or none of it is written.");
    }
    for (const m of bySlot) {
      const seconds = Math.round((m.end - m.start) * 1e6) / 1e6;
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > MAX_SHOT_SECONDS) {
        const shot = project.shots.find((s) => s.id === m.shotId);
        throw new StoreRefusalError(
          `The slot for \u201c${shot?.label ?? m.shotId}\u201d is ${seconds}s, outside the 1-${MAX_SHOT_SECONDS}s a take may be. `
          + "A duration outside those bounds makes this shot's hashed keyframe snapshot unreadable.",
        );
      }
      if (!Number.isFinite(m.start) || m.start < 0 || !(m.end > m.start)) {
        throw new StoreRefusalError(`The slot for shot ${m.shotId} is not a forward range inside the song.`);
      }
    }

    /* The same undo every other index writer takes, and for the same reason. */
    const currentOrder = [...project.shots].sort((a, b) => a.index - b.index).map((s) => s.id);
    if (!project.originalShotOrder?.length) project.originalShotOrder = currentOrder;

    let position = 0;
    for (const m of bySlot) {
      const shot = project.shots.find((s) => s.id === m.shotId);
      if (!shot) continue;
      shot.index = shotIndexAt(position++);
      /*
       * SIX DECIMALS, NOT TWO, AND IT IS NOT FUSSINESS.
       *
       * A slot length is only useful if the graph can render it exactly:
       * `(1 + 8k)/fps`, which at 24 fps is 3.041666... and at two decimals
       * becomes 3.04 — no longer a whole number of frames, so the clip arrives
       * a fraction short, the export passes it through under its own 0.15 s
       * tolerance, and the shortfall accumulates across the cut. That is what
       * put cuts up to 229 ms off the beat in the first version of this.
       *
       * Microseconds are far below anything audible or visible; what matters is
       * that the round trip preserves the frame count.
       */
      const round6 = (value: number) => Math.round(value * 1e6) / 1e6;
      shot.audioStart = round6(m.start);
      shot.audioEnd = round6(m.end);
      /*
       * THE SLOT IS THE RANGE; THE TAKE IS THE SLOT PLUS ITS HANDLE.
       *
       * A shot with a soft cut into it must be RENDERED longer than its slot,
       * because a dissolve overlaps two clips and eats that much. Re-planning
       * the cut without adding it back would silently reset the take to the
       * slot, the handle would vanish, and the next export's dissolve would
       * consume real content while every later cut slid earlier off the beat —
       * a regression with no error and no visible cause until someone watched
       * the film. `transitionInSeconds` is 0 or absent for a hard cut, which is
       * every shot until an artist says otherwise, so this is a no-op there.
       */
      /*
       * BOTH editorial controls need the take rendered longer than its slot,
       * and for the same reason: each one consumes media the slot does not pay
       * for. A dissolve of d overlaps the previous clip by d. A slip of s
       * throws away the first s seconds.
       *
       * MEASURED on a real export 2026-09-23 (§8bu): slipping a 5.375 s clip
       * 2 s into a 5.375 s slot left 3.375 s to fill 5.375 s, and the export
       * stretched it — the shot came back in 1.59x slow motion, frame-to-frame
       * motion falling from 0.00887 to 0.00522, with the end of the slot
       * showing the very end of the source. The cut stayed exact to 0.0 ms, so
       * nothing failed and nothing warned; the shot simply played slowly.
       */
      const dissolve = typeof shot.transitionInSeconds === "number" && shot.transitionInSeconds > 0
        ? shot.transitionInSeconds
        : 0;
      const slip = typeof shot.clipStartSeconds === "number" && shot.clipStartSeconds > 0
        ? shot.clipStartSeconds
        : 0;
      shot.durationSeconds = round6(m.end - m.start + dissolve + slip);
      shot.sceneNumber = m.scene;
      if (m.method) shot.method = m.method;
      shot.updatedAt = now();
    }
    project.updatedAt = now();
    followShotsWithPanels(project, project.updatedAt);
    await writeDb(db);
    return project;
  });
}

/**
 * ONE ORDER, ON ANY BOARD (spec §2.4, P3): the Shots and the board panels they were built from move together, in the same
 * write as the Shots, so the two orders never drift.
 *
 *   - On a FILM board the plan leads. Its panels stand in the plan's order (Film approval refuses any other), so they
 *     never move here; a change that would leave a built Film Shot off its plan place is refused (`ReorderError`), and
 *     the accepted Shot order proposal is the one way Shots take the plan's order (`filmShotOrderDrift` reads in order
 *     after it).
 *   - On any OTHER board the panels follow the Shots: the panels a Shot in the film was built from take the Shots'
 *     order, in the places those panels hold; every other panel stays where it is.
 *
 * In-lock and pure over the project; the caller writes once. Returns whether a panel moved.
 */
function followShotsWithPanels(project: Project, stamp: string): boolean {
  const board = project.storyboardBoard;
  if (!board) return false;
  const shots = [...project.shots].sort((a, b) => a.index - b.index);
  if (hasFilmBoardPanels(board)) {
    const drift = filmShotOrderDrift(board.panels, shots);
    if (drift && !drift.inOrder) {
      const move = drift.moves[0];
      throw new ReorderError(`On a Film each built Shot plays in its plan's place, so “${move.label}” cannot stand at ${move.from}; the plan has it at ${move.to}. Rearrange the plan on the Board, and its Shots follow with one proposal.`);
    }
    return false;
  }
  const panels = [...board.panels].sort((a, b) => a.order - b.order), ids = new Set(panels.map((panel) => panel.id));
  const follow = shots.map((shot) => shot.storyboardPanelId).filter((id, at, all): id is string => !!id && ids.has(id) && all.indexOf(id) === at);
  const followers = new Set(follow);
  let next = 0;
  const ordered = panels.map((panel) => followers.has(panel.id) ? follow[next++] : panel.id);
  if (ordered.every((id, index) => id === panels[index].id)) return false;
  setBoardPanelOrder(project, ordered, stamp);
  return true;
}

/**
 * THE PANEL ORDER'S ONE WRITER (`storyboard-board/panels/reorder` and the Shot order's panels): a full permutation of
 * the board, each panel's `order` its place. In-lock; the caller writes.
 */
function setBoardPanelOrder(project: Project, orderedIds: readonly string[], timestamp: string): void {
  const board = project.storyboardBoard!;
  /*
   * A reorder must be a PERMUTATION of what is on the board. Accepting a
   * partial list would silently drop panels, which is data loss disguised as
   * a drag gesture.
   */
  const known = new Set(board.panels.map((panel) => panel.id));
  /*
   * A TRUE PERMUTATION, not merely the right length. `[a, a]` on a two-panel
   * board has the correct count and every id is known -- and it would render
   * panel `a` twice and drop `b` entirely. Data loss wearing a drag gesture's
   * clothes, caught by a test rather than by review.
   */
  const unique = new Set(orderedIds);
  if (unique.size !== orderedIds.length || orderedIds.length !== known.size || orderedIds.some((id) => !known.has(id))) {
    throw new StoryboardBoardConflictError(
      "The new panel order must list every panel on the board exactly once.",
    );
  }
  const byId = new Map(board.panels.map((panel) => [panel.id, panel]));
  const panels = orderedIds.map((id, index) => ({
    ...byId.get(id)!,
    order: index,
    updatedAt: timestamp,
  }));
  project.storyboardBoard = { ...board, panels, updatedAt: timestamp };
  project.updatedAt = timestamp;
}

/**
 * Drag-reorder: re-flow shots through the timeline's fixed slots in the given
 * order (see planShotReorder). The pre-drag order is snapshotted once into
 * originalShotOrder so the user can always find their way back. The board's
 * panels follow in the same write (`followShotsWithPanels`).
 */
export async function reorderShots(
  projectId: string,
  orderedIds: string[],
): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;

    const stamp = now();
    if (!applyShotReorder(project, orderedIds, stamp)) return project;
    followShotsWithPanels(project, stamp);
    await writeDb(db);
    return project;
  });
}

/** One mutator for direct reorders and confirmed proposals, always inside the project store lock. */
function applyShotReorder(project: Project, orderedIds: string[], stamp: string): boolean {
  const currentOrder = [...project.shots].sort((a, b) => a.index - b.index).map(s => s.id);
  const patches = planShotReorder(project.shots, orderedIds, project.timelineEditMode);
  if (orderedIds.every((id, i) => id === currentOrder[i])) return false;
  if (!project.originalShotOrder?.length) project.originalShotOrder = currentOrder;
  for (const patch of patches) {
    const shot = project.shots.find(s => s.id === patch.shotId)!;
    shot.index = shotIndexAt(patch.index);
    shot.audioStart = patch.audioStart;
    shot.audioEnd = patch.audioEnd;
    shot.durationSeconds = patch.durationSeconds;
    shot.sceneNumber = patch.sceneNumber;
    shot.updatedAt = stamp;
  }
  project.updatedAt = stamp;
  return true;
}

/** Whether the cut on Edit (any version of it, or an export) uses one of this Shot's takes: such a Shot stays in the film. */
function shotUsedByCut(project: Project, shot: Shot): boolean {
  if (!project.editor) return false;
  const refs = [shot.clip, shot.originalClip, ...(shot.takes ?? []).map((take) => take.clip)].filter((ref): ref is ComfyRef => !!ref);
  return refs.some((ref) => editSequenceReferences(project.editor, ref));
}

/**
 * AN ACCEPTED SHOT ORDER PROPOSAL, APPLIED (spec §2.4, P3), inside the store lock, in the caller's ONE write: the Shots
 * leaving the film go to the "Out of the film" bin whole (every still, clip, take and Run id as they were), the Shots put
 * back come out of it whole, the new Shots are born as `addShot` makes them (a copy and a split's second half with their
 * source's words and settings, no media), and every Shot takes its previewed place, slot, hold and scene. The board's
 * panels follow on any board but a Film's; on a Film each built Shot takes its panel's plan address (`Shot.film`).
 * Nothing else on a Shot changes, and no media is touched, copied or deleted.
 */
function applyShotOrderProposal(project: Project, proposal: ShotOrderProposal, stamp: string): void {
  const before = [...project.shots].sort((a, b) => a.index - b.index).map((shot) => shot.id);
  const pool = new Map(project.shots.map((shot) => [shot.id, shot]));
  const binned = new Map((project.outOfFilm ?? []).map((row) => [row.shot.id, row]));
  const inFilm = new Set(proposal.preview.shots.map((row) => row.id));
  const leaving = project.shots.filter((shot) => !inFilm.has(shot.id));
  const shots: Shot[] = [];
  for (const row of proposal.preview.shots) {
    let shot = pool.get(row.id) ?? binned.get(row.id)?.shot;
    if (!shot) {
      if (!row.made) throw new DirectorProposalError("The accepted preview names a Shot that is no longer in the project.");
      const fromId = row.made.from, from = fromId ? pool.get(fromId) ?? binned.get(fromId)?.shot : undefined;
      const id = randomUUID();
      shot = freshShotRecord(project, {
        label: row.label,
        section: from?.section,
        energy: from?.energy,
        prompt: from?.prompt ?? "",
        motionPrompt: from?.motionPrompt ?? null,
        sceneNumber: row.sceneNumber ?? undefined,
        durationSeconds: row.durationSeconds,
        fps: from?.fps,
        width: from?.width,
        height: from?.height,
        ...(from?.ltxPackageId ? { ltxPackageId: from.ltxPackageId } : {}),
      }, id, row.index, stamp);
      /* A copy carries its source's creative settings, never its acceptance, its seed, its media or its review. */
      if (from) {
        const settings = ["stillEngine", "conditionedReferenceView", "useProjectNegative", "negativeOverride", "mode", "method", "motionEngine", "ltxRenderBudgetId",
          "ltxKeyframeStrength", "ltxInputCompression", "ltxSpeed", "ltxAudio", "renderQuality", "promptEnhance", "cameraMove", "direction", "castMemberIds"] as const;
        for (const key of settings) if (from[key] !== undefined) (shot as unknown as Record<string, unknown>)[key] = structuredClone(from[key]);
      }
    }
    /* The preview records the 0-based place (`row.index === at`); the Shot stores the 1-based key a build gives. */
    shot.index = shotIndexAt(row.index);
    shot.audioStart = row.audioStart;
    shot.audioEnd = row.audioEnd;
    shot.durationSeconds = row.durationSeconds;
    if (row.sceneNumber === null) delete shot.sceneNumber; else shot.sceneNumber = row.sceneNumber;
    shot.updatedAt = stamp;
    shots.push(shot);
  }
  const places = new Map(before.map((id, at) => [id, at + 1]));
  const leftNow = leaving.map((shot): OutOfFilmShot => ({ version: 1, shot, leftAt: stamp, proposalId: proposal.id, place: places.get(shot.id) ?? shots.length + 1 }));
  project.outOfFilm = [...(project.outOfFilm ?? []).filter((row) => !inFilm.has(row.shot.id)), ...leftNow];
  if (!project.outOfFilm.length) delete project.outOfFilm;
  /* The record keeps its array order (only `index` orders the film); a Shot made or put back joins the end of it. */
  const kept = project.shots.filter((shot) => inFilm.has(shot.id)), keptIds = new Set(kept.map((shot) => shot.id));
  project.shots = [...kept, ...shots.filter((shot) => !keptIds.has(shot.id))];
  const after = shots.map((shot) => shot.id);
  if (!project.originalShotOrder?.length && (after.length !== before.length || after.some((id, at) => id !== before[at]))) project.originalShotOrder = before;
  const board = project.storyboardBoard;
  if (board && proposal.preview.panels && hasFilmBoardPanels(board)) {
    const panels = new Map(board.panels.map((panel) => [panel.id, panel]));
    for (const id of proposal.preview.filmCarried) {
      const shot = shots.find((entry) => entry.id === id), metadata = shot?.storyboardPanelId ? parseFilmPanelMetadata(panels.get(shot.storyboardPanelId)?.film) : null;
      if (!shot || !metadata) throw new DirectorProposalError("A Film Shot's panel changed after this preview. Request a new proposal.");
      shot.film = structuredClone(metadata);
    }
  } else if (board && proposal.preview.panels && proposal.preview.panels.some((id, at) => id !== proposal.source.panels?.[at])) {
    setBoardPanelOrder(project, proposal.preview.panels, stamp);
  }
  project.updatedAt = stamp;
}

function directorReorderRecords(db: Db): DirectorReorderProposal[] {
  if (db.directorProposals === undefined) return [];
  if (!Array.isArray(db.directorProposals)) throw new DirectorProposalError("Director proposal journal is malformed.");
  const records = db.directorProposals.map(parseDirectorReorderProposal);
  if (records.some(p => p === null) || new Set(records.map(p => p?.id)).size !== records.length) {
    throw new DirectorProposalError("Director proposal journal is malformed.");
  }
  return records as DirectorReorderProposal[];
}

export async function readDirectorReorderProposals(projectId: string): Promise<DirectorReorderProposal[]> {
  const db = await readDb();
  if (!db.projects.some(p => p.id === projectId)) throw new DirectorProposalError("Project not found.", 404);
  return directorReorderRecords(db).filter(p => p.projectId === projectId);
}

export async function readDirectorReorderProposal(proposalId: string): Promise<DirectorReorderProposal> {
  const proposal = directorReorderRecords(await readDb()).find(p => p.id === proposalId);
  if (!proposal) throw new DirectorProposalError("Director proposal not found.", 404);
  return proposal;
}

/** The Director's earlier/later: a Shot order proposal of one move (version 2). */
export async function issueDirectorReorderProposal(projectId: string, requested: DirectorReorderRequest): Promise<DirectorReorderProposal> {
  const project = await getProject(projectId);
  if (!project) throw new DirectorProposalError("Project not found.", 404);
  return issueShotOrderProposal(projectId, directorReorderOps(project, requested), "director");
}

/**
 * ISSUE A SHOT ORDER PROPOSAL (P3): planned against the project as it stands and kept in the journal for the artist's
 * decision. Issuing a preview deliberately does not touch a project or shot revision. The same pending request against
 * the same unchanged project returns the proposal already waiting.
 */
export async function issueShotOrderProposal(projectId: string, ops: readonly ShotOrderOp[], origin: ShotOrderOrigin): Promise<ShotOrderProposal> {
  return withLock(async () => {
    const db = await readDb();
    const records = directorReorderRecords(db);
    const project = db.projects.find(p => p.id === projectId);
    if (!project) throw new DirectorProposalError("Project not found.", 404);
    const context = { usedByCut: (shot: Shot) => shotUsedByCut(project, shot) };
    const existing = records.find((p): p is ShotOrderProposal => p.projectId === projectId && p.version === 2 && p.decision === null
      && p.origin === origin && JSON.stringify(p.ops) === JSON.stringify(ops) && shotOrderProposalMatches(project, p, context));
    if (existing) return existing;
    const stamp = now();
    const proposal = createShotOrderProposal(project, ops, origin, randomUUID(), stamp, context);
    /* The same request made earlier against a project that has moved on is superseded, said and kept (never deleted). */
    for (const earlier of records) if (earlier.projectId === projectId && earlier.version === 2 && earlier.decision === null
      && earlier.origin === origin && JSON.stringify(earlier.ops) === JSON.stringify(ops)) {
      earlier.decision = { kind: "stale", actor: "system", at: stamp, reason: "The project changed after this preview, and a newer preview of the same change replaced it." };
    }
    db.directorProposals = [...records, proposal];
    await writeDb(db);
    return proposal;
  });
}

export async function decideDirectorReorderProposal(proposalId: string, decision: "accept" | "refuse"): Promise<{ proposal: DirectorReorderProposal; project: Project }> {
  return withLock(async () => {
    const db = await readDb();
    const records = directorReorderRecords(db);
    const proposal = records.find(p => p.id === proposalId);
    if (!proposal) throw new DirectorProposalError("Director proposal not found.", 404);
    const project = db.projects.find(p => p.id === proposal.projectId);
    if (!project) throw new DirectorProposalError("Project not found.", 404);
    // A recorded accept is execution truth, including after subsequent manual edits.
    if (proposal.decision !== null) {
      if (proposal.decision.kind !== "stale" && proposal.decision.kind !== (decision === "accept" ? "accepted" : "refused")) {
        throw new DirectorProposalError(`This proposal is already ${proposal.decision.kind}.`);
      }
      return { proposal, project };
    }
    const stamp = now();
    if (decision === "refuse") {
      proposal.decision = { kind: "refused", actor: "producer", at: stamp };
    } else {
      assertNoActiveRunOwners(project.id, project.shots);
      const stale = { kind: "stale" as const, actor: "system" as const, at: stamp, reason: "The project changed after this preview. Request a new proposal before changing the cut." };
      if (proposal.version === 2) {
        if (!shotOrderProposalMatches(project, proposal, { usedByCut: (shot) => shotUsedByCut(project, shot) })) proposal.decision = stale;
        else {
          applyShotOrderProposal(project, proposal, stamp);
          proposal.decision = { kind: "accepted", actor: "producer", at: stamp };
        }
      } else if (!directorReorderProposalMatches(project, proposal)) {
        proposal.decision = stale;
      } else {
        /* A version-1 preview knew nothing of the board: on a Film it cannot move a Shot off its plan place. */
        const trial = structuredClone(project);
        applyShotReorder(trial, proposal.preview.shots.map(s => s.id), stamp);
        try { followShotsWithPanels(trial, stamp); } catch (error) {
          if (!(error instanceof ReorderError)) throw error;
          proposal.decision = { ...stale, reason: `${error.message} This earlier preview did not know that; request a new proposal.` };
        }
        if (proposal.decision === null) {
          applyShotReorder(project, proposal.preview.shots.map(s => s.id), stamp);
          followShotsWithPanels(project, stamp);
          proposal.decision = { kind: "accepted", actor: "producer", at: stamp };
        }
      }
    }
    db.directorProposals = records;
    // Decision and source edit share this ONE atomic JSON replacement.
    await writeDb(db);
    return { proposal, project };
  });
}

/**
 * Reorder SCENES. `orderedSceneNumbers` = the existing scene numbers in their new order (e.g.
 * [2,1,3]). Renumbers every shot's sceneNumber, re-flows the shot timeline so scenes play in the
 * new order (keeping the EXPLICIT renumber, not the slot's scene), and re-keys the per-scene
 * cast/location/look maps so a scene's assignments follow it. No-op if already in order. The
 * board's panels follow the Shots in the same write (`followShotsWithPanels`).
 */
export async function reorderScenes(
  projectId: string,
  orderedSceneNumbers: number[],
): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const { remap, orderedShotIds } = planSceneReorder(project.shots, orderedSceneNumbers); // throws ReorderError
    if ([...remap.entries()].every(([oldN, newN]) => oldN === newN)) return project; // already in order

    const stamp = now();
    // 1) renumber each shot's scene
    for (const shot of project.shots) {
      const sn = shot.sceneNumber ?? 0;
      if (sn > 0 && remap.has(sn)) shot.sceneNumber = remap.get(sn)!;
    }
    // 2) re-flow the timeline through the new order — take index/timing from planShotReorder but
    //    KEEP the renumbered sceneNumber (the slot's scene is the pre-move label).
    for (const patch of planShotReorder(project.shots, orderedShotIds, project.timelineEditMode)) {
      const shot = project.shots.find((s) => s.id === patch.shotId);
      if (!shot) continue;
      shot.index = shotIndexAt(patch.index);
      shot.audioStart = patch.audioStart;
      shot.audioEnd = patch.audioEnd;
      shot.durationSeconds = patch.durationSeconds;
      shot.updatedAt = stamp;
    }
    // 3) a scene's cast and looks follow it to its new number. `sceneLocations`
    //    left with #57 -- a place is prompt words and does not need remapping.
    project.sceneLooks = remapSceneRecord(project.sceneLooks, remap);
    project.sceneLocationLooks = remapSceneRecord(project.sceneLocationLooks, remap);
    project.updatedAt = stamp;
    // 4) the panels the Shots were built from follow them (a Film's Shots cannot leave the plan's order).
    followShotsWithPanels(project, stamp);
    await writeDb(db);
    return project;
  });
}

/** Put shots back into the order saved before the first drag-reorder; the board's panels follow. */
export async function restoreShotOrder(projectId: string): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;
    if (!project.originalShotOrder?.length) return project;

    const stamp = now();
    const orderedIds = planRestoreOrder(project.shots, project.originalShotOrder);
    const patches = planShotReorder(project.shots, orderedIds, project.timelineEditMode);
    for (const patch of patches) {
      const shot = project.shots.find((s) => s.id === patch.shotId);
      if (!shot) continue;
      shot.index = shotIndexAt(patch.index);
      shot.audioStart = patch.audioStart;
      shot.audioEnd = patch.audioEnd;
      shot.durationSeconds = patch.durationSeconds;
      shot.sceneNumber = patch.sceneNumber;
      shot.updatedAt = stamp;
    }
    project.updatedAt = stamp;
    followShotsWithPanels(project, stamp);
    await writeDb(db);
    return project;
  });
}

/** Record the produced master on the project (a fresh cut clears approval). */
/**
 * The song's writer for attach, replace and detach. The one other writer is
 * `updateProjectSongIfCurrent`, which changes the attached song IN PLACE (a
 * reading, its overrides, the beat source) and only while it is still the song
 * its caller read. No busy refusal: nothing that renders reads the song
 * (it is in no source snapshot), and export reads it once, at export time.
 * `null` DELETES the field rather than storing null, so a project that never
 * had a song and one that lost it are byte-identical on disk.
 */
export async function setProjectSong(
  projectId: string,
  song: ProjectSong | null,
  slot: "song" | "voiceover" = "song",
): Promise<
  | { outcome: "saved"; project: Project; previous: ProjectSong | null }
  | { outcome: "missing" }
> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing" };
    const previous = project[slot] ?? null;
    if (song) project[slot] = song;
    else delete project[slot];
    project.updatedAt = now();
    await writeDb(db);
    return { outcome: "saved", project, previous };
  });
}

/**
 * CHANGE THE ATTACHED SONG IN PLACE — only if it is still the song the caller
 * read, decided under the store lock.
 *
 * The Song Reader measures for seconds and then writes, and an artist can swap
 * the track inside that window. `beat-measure-server` guards the same race by
 * re-reading and comparing before `setProjectSong`; that leaves a gap between
 * its compare and its write. Here the compare and the write are one locked
 * step, so a reading of the old file can never land on the new one, and a
 * spread of a stale snapshot can never put the old song back.
 */
export async function updateProjectSongIfCurrent(
  projectId: string,
  expected: { ref: ComfyRef; attachedAt: string },
  update: (song: ProjectSong) => ProjectSong,
): Promise<{ outcome: "saved"; project: Project } | { outcome: "missing" } | { outcome: "stale" }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing" };
    const song = project.song;
    if (!song || !sameComfyRef(song.ref, expected.ref) || song.attachedAt !== expected.attachedAt) {
      return { outcome: "stale" };
    }
    project.song = update(song);
    project.updatedAt = now();
    await writeDb(db);
    return { outcome: "saved", project };
  });
}

/** Publish only against the exact cut and prior master observed before encoding. */
export async function setProjectFinalCut(
  projectId: string,
  cut: {
    ref: import("./types").ComfyRef;
    enhanced: boolean;
    /** The fps the finishing pass used. Absent on records written before 2026-08-23. */
    enhancedFps?: number;
    clipCount: number;
    timeline?: { shotId: string; start: number; seconds: number }[];
  },
  expectedSource: import("./export-source").ProjectExportSource,
): Promise<{ outcome: "saved"; project: Project } | { outcome: "missing" | "stale" }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing" };
    const { projectExportSourceMatches } = await import("./export-source");
    if (!projectExportSourceMatches(project, expectedSource)) return { outcome: "stale" };
    project.finalCut = { ...cut, createdAt: now() };
    project.finalCutApproved = false;
    project.updatedAt = now();
    await writeDb(db);
    return { outcome: "saved", project };
  });
}

export async function deleteProject(id: string): Promise<ProjectDeletionCommit> {
  return withLock(async () => {
    const db = await readDb();
    const index = db.projects.findIndex((project) => project.id === id);
    if (index < 0) {
      return { outcome: "not-found", project: null, activeShotIds: [] };
    }
    const project = db.projects[index];
    const activeShotIds = project.shots
      .filter(shotHasActiveRender)
      .map((shot) => shot.id);
    if (activeShotIds.length > 0) {
      return { outcome: "busy", project, activeShotIds };
    }
    db.projects.splice(index, 1);
    // Deleting the LAST project is the one legitimate zero-project write.
    if (db.projects.length === 0) db.__allowEmpty = true;
    await writeDb(db);
    return { outcome: "deleted", project, activeShotIds: [] };
  });
}

/**
 * Run a synchronous write that lives OUTSIDE db.json (a planning artifact in
 * SQLite) only while `projectId` exists, inside this store's write lock, so a
 * `deleteProject` cannot land between the check and the write. Without the
 * lock, a check by `getProject` then an insert lost the race in ten of ten
 * trials: the artifact was written for a project that was already being
 * deleted (review, 2026-09-24). `write` must not await; it holds the lock.
 */
export async function whileProjectExists<T>(
  projectId: string,
  write: () => T,
): Promise<{ readonly exists: false } | { readonly exists: true; readonly value: T }> {
  return withLock(async () => {
    const db = await readDbFile();
    if (!db.projects.some((project) => project.id === projectId)) return { exists: false } as const;
    return { exists: true, value: write() } as const;
  });
}

// ── Shot mutations ───────────────────────────────────────────────────────────

/**
 * A NEW SHOT RECORD, as `addShot` makes one: the project's defaults, this machine's still engine, fresh seeds, no
 * media. Shared with the Shot order proposal's accept (P3), whose insert, copy and split are born exactly like a Shot
 * added by hand, so the two cannot drift apart. Pure: the caller pushes it, inside its own lock and write.
 */
function freshShotRecord(
  project: Project,
  input: Omit<AddShotInput, "prompt" | "motionPrompt" | "sceneNumber"> & { readonly sceneNumber?: number; readonly prompt: string; readonly motionPrompt: string | null },
  id: string,
  index: number,
  timestamp: string,
): Shot {
  const { sceneNumber, prompt, motionPrompt } = input;
  return {
    id,
    /* Born with this machine's still engine rather than falling through to the
     * historical Qwen default. Set HERE, at creation, because the engine is part
     * of the hashed artist source snapshot: defaulting it at admission would
     * change what an already-accepted shot draws. See `defaultStillEngineOn`. */
    ...((): { stillEngine?: StillEngine } => {
      const engine = defaultStillEngineOn(currentRuntimePolicy().id);
      return engine ? { stillEngine: engine } : {};
    })(),
    index,
    label: input.label?.trim() || `Shot ${String(index).padStart(2, "0")}`,
    section: input.section?.trim() ?? "",
    ...(sceneNumber !== undefined ? { sceneNumber } : {}),
    /*
     * Provenance, written only when the caller has it. Omitted rather than
     * null so a hand-made Shot carries no key at all, exactly as
     * `sceneBuilderProvenance` behaves.
     */
    ...(typeof input.storyboardPanelId === "string" && input.storyboardPanelId
      ? { storyboardPanelId: input.storyboardPanelId }
      : {}),
    audio: null,
    energy: input.energy ?? "medium",
    prompt,
    motionPrompt,
    useProjectNegative: true,
    negativeOverride: "",
    seed: randomSeed(),
    refineSeed: randomSeed(),
    // An explicit value wins; the project default is the FALLBACK, not an
    // override. It used to be the only path, so a caller could send
    // durationSeconds: 6, get 201, and find an 8-second shot — the project
    // default silently substituted for what was asked. The route validates
    // these by the same rules PATCH uses, so anything arriving here is legal.
    durationSeconds: input.durationSeconds ?? project.defaultDurationSeconds,
    // A pin sent at creation is a pin, not a suggestion (2026-09-02).
    ...(input.ltxPackageId ? { ltxPackageId: input.ltxPackageId } : {}),
    fps: input.fps ?? project.fps,
    width: input.width ?? project.width,
    height: input.height ?? project.height,
    mode: project.defaultMode,
    method: "motion",
    promptEnhance: project.promptEnhance,
    referenceImage: null,
    status: "draft",
    promptId: null,
    output: null,
    error: null,
    stage: "idle",
    keyframe: null,
    keyframeRunId: null,
    clip: null,
    clipRunId: null,
    audioStart: null,
    audioEnd: null,
    keyframePromptId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export async function addShot(
  projectId: string,
  input: AddShotInput,
  options: {readonly filmBoard?: FilmBoardWriteExpectation} = {},
): Promise<Shot | null> {
  const inputError = validateAddShotInput(input);
  if (inputError) throw new StoreRefusalError(inputError);
  assertLtxPackagePinRunsHere(input.ltxPackageId);
  const prompt = input.prompt ?? "";
  // Null, not "", when absent: `resolvedLtxMotionPrompt` treats null as "fall
  // back to the keyframe prompt" and an empty string as "the producer chose
  // silence". Those are different intents and the lane reads them differently.
  const motionPrompt = input.motionPrompt?.trim() ? input.motionPrompt : null;

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;

    const linkedPanel = input.storyboardPanelId ? project.storyboardBoard?.panels.find(panel => panel.id === input.storyboardPanelId) : undefined;
    const fromFilm = linkedPanel?.film !== undefined || linkedPanel?.plan?.timing === "frames";
    let filmWrite: Awaited<ReturnType<typeof import("./planning/film-shot-write-server").prepareFilmShotWrite>> | undefined;
    if (fromFilm || options.filmBoard) {
      if (fromFilm && !options.filmBoard) throw new FilmPanelShotError();
      if (!fromFilm || !options.filmBoard || input.storyboardPanelId !== options.filmBoard.panelId) throw new StoreRefusalError("A Film Shot must be built from its exact reviewed board projection.");
      filmWrite = await (await import("./planning/film-shot-write-server")).prepareFilmShotWrite(project, options.filmBoard, true);
      const planned = filmWrite.planned;
      if (prompt !== planned.prompt || (motionPrompt ?? "") !== planned.motionPrompt || input.sceneNumber !== planned.sceneNumber
        || (input.durationSeconds ?? project.defaultDurationSeconds) !== planned.durationSeconds || (input.fps ?? project.fps) !== planned.film!.fps) {
        throw new StoreRefusalError("The Film Shot input differs from its exact recorded instruction or frame draft.");
      }
      const existing = project.shots.find(shot => shot.storyboardPanelId === planned.panelId);
      if (existing) throw new StoreRefusalError("This Film panel already has a Shot. Refresh it instead of building a duplicate.");
      assertProjectAllowsCast(project, planned.castMemberIds);
      assertLtxPackagePinRunsHere(planned.ltxPackageId);
      if (planned.castMemberIds.length > 0) await freezeCastDescriptors(project, planned.castMemberIds);
    }

    const timestamp = now();
    /*
     * A FILM SHOT TAKES ITS PLACE IN THE PLAN (spec §9.4, P1). It used to take the end of the film, so a panel built
     * after its neighbours (rebuilt after a delete, or a slot the plan added) played last. It now goes right after the
     * Shot built from the plan's nearest earlier panel, and the Shots after it move up one: only `index` and
     * `updatedAt`, in this same write, never a duration, a range, a scene or media, so no Shot changes its order
     * relative to another. A full build appends in plan order exactly as before.
     */
    const placed = filmWrite ? filmShotInsertion(project.storyboardBoard?.panels ?? [], project.shots, filmWrite.planned.panelId) : null;
    const index = placed?.index ?? project.shots.reduce((max, s) => Math.max(max, s.index), 0) + 1;

    // Scene grouping is derived from sceneNumber; only accept a clean
    // non-negative integer so a bad payload can't strand a shot in a phantom scene.
    const sceneNumber =
      typeof input.sceneNumber === "number" && Number.isInteger(input.sceneNumber) && input.sceneNumber >= 0
        ? input.sceneNumber
        : undefined;

    const shot = freshShotRecord(project, { ...input, sceneNumber, prompt, motionPrompt }, randomUUID(), index, timestamp);

    if (filmWrite) {
      const planned = filmWrite.planned;
      // Same patch/cast descriptor owners as updateShot, before the new Shot becomes visible.
      /* The planned seed is the clip's too (motionSeed null): a new Shot's random seed is not one to keep. */
      applyShotPatchWithEditorial(shot, {motionPrompt:planned.motionPrompt,seed:planned.seed,motionSeed:null,castMemberIds:[...planned.castMemberIds],...(planned.ltxPackageId ? {ltxPackageId:planned.ltxPackageId} : {})});
      shot.film = structuredClone(planned.film!);
    }
    if (placed?.shift) for (const later of project.shots) if (later.index >= index) { later.index += 1; later.updatedAt = timestamp; }
    project.shots.push(shot);
    project.updatedAt = timestamp;
    await writeDb(db, filmWrite?.assertCurrent);
    return shot;
  });
}

export interface GuardedReferenceClipAdoption {
  outcome: "adopted" | "already-adopted" | "stale" | "diverged";
  /** The shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
  /** Present only when adoption displaced a different active clip. */
  supersededClip: ComfyRef | null;
  /** Enqueue-time declared inputs that no longer match, when outcome is diverged. */
  divergence: string[];
}

export interface GuardedReferenceClipFailure {
  outcome: "applied" | "already-applied" | "stale";
  /** The shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
}

export interface ShotApprovalCommit {
  outcome: "approved" | "already-approved" | "busy" | "stale" | "missing";
  /** The shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
}

export interface ShotKeyframeAdoptionCommit {
  outcome: "adopted" | "busy" | "missing";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface ProjectKeyframeRenderClaimResult {
  outcome: "claimed" | "already-owned" | "busy" | "diverged" | "missing";
  /** The shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
}

export interface ProjectKeyframeRenderAdoptionResult {
  outcome: "adopted" | "already-adopted" | "stale" | "diverged" | "missing";
  /** The shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
}

export interface ProjectKeyframeCandidateSettlementResult {
  outcome: "settled" | "already-settled" | "stale" | "diverged" | "missing";
  /** The Shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
}

export interface ProjectKeyframeReviewedAdoptionResult {
  outcome:
    | "adopted"
    | "already-adopted"
    | "busy"
    | "stale"
    | "diverged"
    | "missing";
  /** The Shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
}

export interface ProjectKeyframeRenderFailureResult {
  outcome: "failed" | "stale" | "missing";
  /** The shot exactly as observed after the locked compare-and-swap. */
  shot: Shot | null;
}

export interface ShotTakeMutationCommit {
  outcome: "applied" | "busy" | "shot-not-found";
  project: Project | null;
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface ShotTakeRestoreCommit {
  outcome: "restored" | "busy" | "take-not-found" | "shot-not-found";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface OwnedRenderPatchCommit {
  outcome: "applied" | "stale" | "missing";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface RenderEnqueueClaimCommit {
  outcome: "claimed" | "busy" | "stale" | "missing";
  /** The shot exactly as observed after the locked admission decision. */
  shot: Shot | null;
}

export interface PlayableClipFailureCommit {
  outcome: "applied" | "stale" | "missing";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface OwnerlessRenderFailureCommit {
  outcome: "applied" | "stale" | "missing";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface BatchArtifactPatchCommit {
  outcome: "applied" | "stale" | "missing";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface EnhancedClipPreviewCommit {
  outcome: "applied" | "stale" | "missing";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface EnhancedClipClearCommit {
  outcome: "cleared" | "already-clear" | "busy" | "missing";
  /** The shot exactly as observed after the locked operation. */
  shot: Shot | null;
}

export interface JoinQaCommit {
  outcome: "applied" | "stale" | "missing";
  /** Both shots exactly as observed after the locked operation. */
  prevShot: Shot | null;
  shot: Shot | null;
}

function sameComfyRef(
  left: ComfyRef | null | undefined,
  right: ComfyRef | null | undefined,
): boolean {
  return (
    !!left &&
    !!right &&
    left.filename === right.filename &&
    left.subfolder === right.subfolder &&
    left.type === right.type
  );
}

function sameOptionalComfyRef(
  left: ComfyRef | null | undefined,
  right: ComfyRef | null | undefined,
): boolean {
  if (!left || !right) return !left && !right;
  return sameComfyRef(left, right);
}

function assertProjectKeyframeRunId(runId: string): void {
  if (typeof runId !== "string" || !runId.trim() || runId.length > 200) {
    throw new StoreRefusalError("A project keyframe Run id must be a non-empty string.");
  }
}

function assertProjectKeyframeSourceSha256(sourceSha256: string): void {
  if (!/^[a-f0-9]{64}$/.test(sourceSha256)) {
    throw new StoreRefusalError(
      "A project keyframe source SHA-256 must be 64 lowercase hexadecimal characters.",
    );
  }
}

function assertProjectKeyframeOutput(output: ComfyRef): void {
  if (
    badRef(output)
    || output.type !== "output"
    || !/\.(png|jpe?g|webp)$/i.test(output.filename)
  ) {
    throw new StoreRefusalError(
      "A project keyframe result must be a valid image output reference.",
    );
  }
}

function currentProjectKeyframeSourceSha256(
  project: Project,
  shot: Shot,
  sourceKind: ProjectKeyframeWorkflowPackageSourceKind,
): string | null {
  try {
    if (sourceKind === "artist-intent") {
      return projectKeyframeArtistSourceSha256(createProjectKeyframeArtistSourceSnapshot(project, shot));
    }
    if (sourceKind === "plain") {
      return projectKeyframeWorkflowPackageSourceSha256(
        createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot),
      );
    }
    if (sourceKind === "from-sketch") {
      /* Store facts only: the panel's art ref, run id and source hash. No file is read here. */
      return projectKeyframeSketchWorkflowPackageSourceSha256(
        createProjectKeyframeSketchSourceSnapshot(project, shot),
      );
    }
    return projectKeyframeConditionedWorkflowPackageSourceSha256(
      createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot),
    );
  } catch {
    // Becoming ineligible after snapshot issuance is source divergence, not a
    // reason to guess which current fields the plain Recipe should consume.
    return null;
  }
}

function shotHasActiveRender(shot: Pick<Shot, "promptId" | "status">): boolean {
  return (
    (shot.promptId !== null && shot.promptId !== undefined)
    || shot.status === "queued"
    || shot.status === "rendering"
  );
}

function assertNoActiveRunOwners(projectId: string, shots: Shot[]): void {
  const activeShotIds = shots.filter(shotHasActiveRender).map((shot) => shot.id);
  if (activeShotIds.length > 0) {
    throw new ActiveRunOwnershipError(projectId, activeShotIds);
  }
}

function assertReferenceVideoOutput(output: ComfyRef): void {
  if (
    badRef(output) ||
    output.type !== "output" ||
    !/\.(mp4|webm|mov|mkv|m4v|gif)$/i.test(output.filename)
  ) {
    throw new StoreRefusalError("A guarded LTX reference result must be a valid video output reference.");
  }
}

function assertExpectedJobId(expectedJobId: string): void {
  if (!expectedJobId.trim()) {
    throw new StoreRefusalError("A guarded LTX reference result requires an expected job id.");
  }
}

function isTerminalOwnedRenderState(
  status: Shot["status"],
  stage: Shot["stage"],
): boolean {
  return (
    (status === "failed" && stage === "failed")
    || (status === "completed" && (stage === "keyframe_ready" || stage === "done"))
    || (status === "approved" && stage === "done")
  );
}

/**
 * Claim a shot for a newly-created durable Run only if the exact shot snapshot
 * used to make the enqueue decision is still current. Job admission lives in
 * SQLite while shot state lives in db.json, so this compare-and-swap closes the
 * short cross-store window where a user could select a take/keyframe after the
 * Run row was created and have the stale enqueue overwrite that newer choice.
 */
export async function commitRenderEnqueueClaim(
  projectId: string,
  shotId: string,
  expectedShot: Shot,
  expectedJobId: string,
  patch: ShotPatch,
): Promise<RenderEnqueueClaimCommit> {
  return commitRenderEnqueueClaimWhere(
    projectId,
    shotId,
    (_project, shot) => JSON.stringify(shot) === JSON.stringify(expectedShot),
    expectedJobId,
    patch,
  );
}

/**
 * Replayable guarded-LTX admission CAS. The durable snapshot is the complete
 * executable input contract, so planning-only Direction remains isolated while
 * route and crash reconciler make the same locked ownership decision.
 */
export async function commitLtxReferenceEnqueueClaim(
  projectId: string,
  shotId: string,
  expectedSnapshot: LtxReferenceJobSnapshot,
  expectedJobId: string,
  patch: ShotPatch,
): Promise<RenderEnqueueClaimCommit> {
  return commitRenderEnqueueClaimWhere(
    projectId,
    shotId,
    (project, shot) => (
      ltxReferenceAdmissionDivergence(expectedSnapshot, project, shot).length === 0
    ),
    expectedJobId,
    patch,
  );
}

async function commitRenderEnqueueClaimWhere(
  projectId: string,
  shotId: string,
  expectedMatches: (project: Project, shot: Shot) => boolean,
  expectedJobId: string,
  patch: ShotPatch,
): Promise<RenderEnqueueClaimCommit> {
  assertExpectedJobId(expectedJobId);
  if (
    patch.stage === "keyframe"
    && patch.keyframe === null
    && patch.keyframeRunId === undefined
  ) {
    // Legacy keyframe lanes clear the existing still at admission. They cannot
    // retain provenance for bytes they just removed.
    patch = { ...patch, keyframeRunId: null };
  }
  if (patch.promptId !== expectedJobId) {
    throw new StoreRefusalError("A render enqueue claim must bind the shot to its exact Run id.");
  }
  if (patch.status !== "queued" && patch.status !== "rendering") {
    throw new StoreRefusalError("A render enqueue claim must leave the shot active.");
  }
  const validationError = validateShotPatch(patch);
  if (validationError) {
    throw new StoreRefusalError(`Refusing invalid render enqueue claim: ${validationError}`);
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (shotHasActiveRender(shot)) return { outcome: "busy", shot };

    // Both values came from the same JSON store/serializer. Comparing the full
    // shot deliberately treats any intervening edit as divergence; retrying is
    // cheap, while guessing which edits are render-relevant is how stale takes
    // used to get silently replaced.
    if (!expectedMatches(project, shot)) {
      return { outcome: "stale", shot };
    }

    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "claimed", shot };
  });
}

/**
 * Apply a render-state patch only while the exact durable Run still owns the
 * shot. The ownership check and write share the project-store lock, so a late
 * poll, worker catch, or chain finalizer cannot pass a stale read and overwrite
 * a successor Run.
 */
export async function commitOwnedRenderPatch(
  projectId: string,
  shotId: string,
  expectedJobId: string,
  patch: ShotPatch,
  expectedStages?: readonly Shot["stage"][],
): Promise<OwnedRenderPatchCommit> {
  assertExpectedJobId(expectedJobId);
  if (
    patch.promptId !== undefined
    && patch.promptId !== null
    && patch.promptId !== expectedJobId
  ) {
    throw new StoreRefusalError("An owned render patch cannot transfer the shot to another Run.");
  }
  const validationError = validateShotPatch(patch);
  if (validationError) {
    throw new StoreRefusalError(`Refusing invalid owned render patch: ${validationError}`);
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      shot.promptId !== expectedJobId
      || (shot.status !== "queued" && shot.status !== "rendering")
      || (expectedStages && !expectedStages.includes(shot.stage))
    ) {
      return { outcome: "stale", shot };
    }

    const nextPromptId = patch.promptId === undefined ? shot.promptId : patch.promptId;
    const nextStatus = patch.status ?? shot.status;
    const nextStage = patch.stage ?? shot.stage;
    if (
      (nextStatus === "queued" || nextStatus === "rendering")
      && nextPromptId !== expectedJobId
    ) {
      throw new StoreRefusalError("An active owned render patch must retain its exact prompt owner.");
    }
    if (nextPromptId === null && !isTerminalOwnedRenderState(nextStatus, nextStage)) {
      throw new StoreRefusalError(
        "An owned render patch can clear its prompt owner only into a terminal status and stage.",
      );
    }

    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", shot };
  });
}

/**
 * Fail a decoded-video QA probe only for the exact terminal clip it inspected.
 * A take swap, approval, or successor render that wins while ffmpeg is probing
 * makes the result stale instead of letting the late probe poison new state.
 */
export async function commitPlayableClipFailure(
  projectId: string,
  shotId: string,
  expectedClip: ComfyRef,
  expectedClipRunId: string | null,
  error: string,
): Promise<PlayableClipFailureCommit> {
  if (badRef(expectedClip)) throw new StoreRefusalError("Cannot fail an invalid clip reference.");
  if (expectedClipRunId !== null && !expectedClipRunId.trim()) {
    throw new StoreRefusalError("Cannot compare an invalid clip Run id.");
  }
  const message = error.trim() || "Rendered clip has no decodable video.";

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      shotHasActiveRender(shot)
      || shot.status !== "completed"
      || shot.stage !== "done"
      || !sameComfyRef(shot.clip, expectedClip)
      || (shot.clipRunId ?? null) !== expectedClipRunId
    ) {
      return { outcome: "stale", shot };
    }

    const patch: ShotPatch = { status: "failed", error: message };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid clip probe failure: ${validationError}`);
    }
    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", shot };
  });
}

/**
 * Release only the exact ownerless busy state inspected by the queue sweep.
 * A successor Run that claims the shot after the sweep's read makes this stale
 * under the same project-store lock instead of being failed by a late cleanup.
 */
export async function commitOwnerlessRenderFailure(
  projectId: string,
  shotId: string,
  expectedStatus: "queued" | "rendering",
  expectedStage: Shot["stage"],
  error: string,
): Promise<OwnerlessRenderFailureCommit> {
  const message = error.trim() || "Released because no render owner was present.";
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      shot.promptId !== null
      || shot.status !== expectedStatus
      || shot.stage !== expectedStage
    ) {
      return { outcome: "stale", shot };
    }

    const patch: ShotPatch = {
      status: "failed",
      stage: "failed",
      error: message,
      promptId: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid ownerless render failure: ${validationError}`);
    }
    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", shot };
  });
}

/**
 * Apply one delayed batch keyframe-QA transition only to the exact keyframe and
 * seed that were inspected. QA can spend minutes in Python/VLM work after the
 * render owner has released the shot, so prompt ownership is intentionally not
 * reused here: the immutable artifact tuple is the authority.
 */
export async function commitKeyframeQaPatch(
  projectId: string,
  shotId: string,
  expectedKeyframe: ComfyRef | null,
  expectedSeed: number,
  patch: Pick<ShotPatch, "keyframe" | "seed" | "qa" | "status" | "stage" | "error">,
): Promise<BatchArtifactPatchCommit> {
  if (expectedKeyframe !== null && (!expectedKeyframe || badRef(expectedKeyframe))) {
    throw new StoreRefusalError("Cannot compare an invalid keyframe reference.");
  }
  if (validateShotPatch({ seed: expectedSeed })) {
    throw new StoreRefusalError("Cannot compare an invalid keyframe seed.");
  }
  const unexpected = Object.keys(patch).filter(
    (key) =>
      key !== "keyframe"
      && key !== "seed"
      && key !== "qa"
      && key !== "status"
      && key !== "stage"
      && key !== "error",
  );
  if (unexpected.length > 0) {
    throw new StoreRefusalError(`A keyframe QA patch cannot write ${unexpected.join(", ")}.`);
  }
  const writesLifecycle =
    Object.hasOwn(patch, "status")
    || Object.hasOwn(patch, "stage")
    || Object.hasOwn(patch, "error");
  if (
    writesLifecycle
    && (
      patch.status !== "completed"
      || patch.stage !== "keyframe_ready"
      || patch.error !== null
    )
  ) {
    throw new StoreRefusalError(
      "A keyframe QA lifecycle transition may only restore a failed retake to keyframe_ready.",
    );
  }
  const validationError = validateShotPatch(patch);
  if (validationError) {
    throw new StoreRefusalError(`Refusing invalid keyframe QA patch: ${validationError}`);
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      shotHasActiveRender(shot)
      || shot.seed !== expectedSeed
      || !sameOptionalComfyRef(shot.keyframe, expectedKeyframe)
    ) {
      return { outcome: "stale", shot };
    }

    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", shot };
  });
}

/**
 * Apply one delayed clip-retake transition only to the exact active clip,
 * originating Run, and clip seed (`motionSeedOf`) that the batch inspected. A seed-only transition
 * starts the retake; a clip transition must replace clip, Run provenance, and
 * output as a single coherent tuple.
 */
export async function commitClipRetakePatch(
  projectId: string,
  shotId: string,
  expectedClip: ComfyRef,
  expectedClipRunId: string | null,
  expectedSeed: number,
  patch: Pick<ShotPatch, "seed" | "clip" | "clipRunId" | "output">,
): Promise<BatchArtifactPatchCommit> {
  if (!expectedClip || badRef(expectedClip)) {
    throw new StoreRefusalError("Cannot compare an invalid clip reference.");
  }
  if (expectedClipRunId !== null && !expectedClipRunId.trim()) {
    throw new StoreRefusalError("Cannot compare an invalid clip Run id.");
  }
  if (validateShotPatch({ seed: expectedSeed })) {
    throw new StoreRefusalError("Cannot compare an invalid clip seed.");
  }
  const allowed = new Set(["seed", "clip", "clipRunId", "output"]);
  const unexpected = Object.keys(patch).filter((key) => !allowed.has(key));
  if (unexpected.length > 0) {
    throw new StoreRefusalError(`A clip retake patch cannot write ${unexpected.join(", ")}.`);
  }
  const writesArtifact =
    Object.hasOwn(patch, "clip")
    || Object.hasOwn(patch, "clipRunId")
    || Object.hasOwn(patch, "output");
  if (
    writesArtifact
    && (
      !Object.hasOwn(patch, "clip")
      || !Object.hasOwn(patch, "clipRunId")
      || !Object.hasOwn(patch, "output")
      || !patch.clip
      || !patch.output
      || !sameComfyRef(patch.clip, patch.output)
    )
  ) {
    throw new StoreRefusalError("A clip retake transition must write clip, Run provenance, and matching output together.");
  }
  const validationError = validateShotPatch(patch);
  if (validationError) {
    throw new StoreRefusalError(`Refusing invalid clip retake patch: ${validationError}`);
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      shotHasActiveRender(shot)
      || motionSeedOf(shot) !== expectedSeed
      || !sameComfyRef(shot.clip, expectedClip)
      || (shot.clipRunId ?? null) !== expectedClipRunId
    ) {
      return { outcome: "stale", shot };
    }

    /* A clip retake's seed is the clip's own (2026-12-01): it never moves the seed the next still is drawn from. */
    const { seed: clipSeed, ...clipPatch } = patch;
    applyShotPatchWithEditorial(shot, { ...clipPatch, ...(clipSeed !== undefined ? { motionSeed: clipSeed } : {}) });
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", shot };
  });
}

/**
 * Attach a slow CPU enhance result only to the exact source take it processed.
 * A newer take or active render makes the ffmpeg result stale rather than
 * allowing a preview of old pixels to appear on the current clip.
 */
export async function commitEnhancedClipPreview(
  projectId: string,
  shotId: string,
  expectedClip: ComfyRef,
  expectedClipRunId: string | null,
  enhancedClip: NonNullable<Shot["enhancedClip"]>,
): Promise<EnhancedClipPreviewCommit> {
  if (!expectedClip || badRef(expectedClip)) {
    throw new StoreRefusalError("Cannot compare an invalid enhance source clip.");
  }
  if (expectedClipRunId !== null && !expectedClipRunId.trim()) {
    throw new StoreRefusalError("Cannot compare an invalid enhance source Run id.");
  }
  const validationError = validateShotPatch({ enhancedClip });
  if (validationError) {
    throw new StoreRefusalError(`Refusing invalid enhanced preview: ${validationError}`);
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      shotHasActiveRender(shot)
      || !sameComfyRef(shot.clip, expectedClip)
      || (shot.clipRunId ?? null) !== expectedClipRunId
    ) {
      return { outcome: "stale", shot };
    }

    shot.enhancedClip = enhancedClip;
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", shot };
  });
}

/** Clear an enhanced preview only while no render owns or transitions the shot. */
export async function clearEnhancedClipPreview(
  projectId: string,
  shotId: string,
): Promise<EnhancedClipClearCommit> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (shotHasActiveRender(shot)) return { outcome: "busy", shot };
    if (shot.enhancedClip == null) return { outcome: "already-clear", shot };

    shot.enhancedClip = null;
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "cleared", shot };
  });
}

/**
 * Atomically adopt an already-verified LTX reference clip. The ownership check
 * and write happen under the project store's single write lock, so a late job A
 * cannot pass a stale read and overwrite a shot that job B has since claimed.
 *
 * This is deliberately lower-level than the server facade: activity logging and
 * cancellation are side effects and must happen only after this commit releases
 * the db lock.
 */
export async function commitVerifiedReferenceClip(
  projectId: string,
  shotId: string,
  expectedJobId: string,
  output: ComfyRef,
  expectedSnapshot: LtxReferenceJobSnapshot,
): Promise<GuardedReferenceClipAdoption> {
  assertExpectedJobId(expectedJobId);
  assertReferenceVideoOutput(output);

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) {
      return { outcome: "stale", shot, supersededClip: null, divergence: [] };
    }

    if (
      shot.promptId === null &&
      shot.status === "completed" &&
      shot.stage === "done" &&
      shot.clipRunId === expectedJobId &&
      sameComfyRef(shot.clip, output) &&
      sameComfyRef(shot.output, output)
    ) {
      return { outcome: "already-adopted", shot, supersededClip: null, divergence: [] };
    }

    const divergence = ltxReferenceSnapshotDivergence(expectedSnapshot, project, shot);
    if (divergence.length > 0) {
      return { outcome: "diverged", shot, supersededClip: null, divergence };
    }

    if (
      shot.promptId !== expectedJobId ||
      (shot.status !== "queued" && shot.status !== "rendering") ||
      shot.stage !== "clip"
    ) {
      return { outcome: "stale", shot, supersededClip: null, divergence: [] };
    }

    const supersededClip = shot.clip && !sameComfyRef(shot.clip, output) ? shot.clip : null;
    const patch: ShotPatch = {
      ...(supersededClip
        ? {
            takes: appendShotTake(shot.takes, {
              clip: supersededClip,
              clipRunId: shot.clipRunId ?? null,
              createdAt: now(),
            }),
          }
        : {}),
      clip: output,
      clipRunId: expectedJobId,
      /*
       * A BRIDGE TAKE REMEMBERS ITS LANDING. The snapshot's `bridgeEndSource`
       * is read before adoption only; recorded on the adopted take, it lets the
       * shot, the batch and the verbs see a landing still retaken, cleared or
       * deleted AFTER the clip was kept (`bridgeClipLandingChange`). Written
       * null for every other take, so a bridge's record never outlives it.
       */
      clipLanding: expectedSnapshot.bridgeEndSource
        ? {
          clipRunId: expectedJobId,
          shotId: expectedSnapshot.bridgeEndSource.shotId,
          keyframe: { ...expectedSnapshot.bridgeEndSource.keyframe },
        }
        : null,
      output,
      enhancedClip: null,
      status: "completed",
      stage: "done",
      error: null,
      promptId: null,
    };
    /*
     * A FILM TAKE REMEMBERS ITS LEAD (owner 2026-12-06). The Run asked for its lead (`shotClipRequestSeconds`) only when
     * the snapshot it rendered from recorded that request; recorded against this Run, the cut starts the clip past it
     * (`shotClipInSeconds`). A take rendered without one records nothing and plays from its first frame, and a shot
     * that never had a lead keeps no field at all.
     */
    const lead = filmClipLeadSeconds(shot);
    if (lead > 0 && expectedSnapshot.timeline.requestedDurationSeconds === shotClipRequestSeconds(shot)) {
      patch.clipLeads = { ...(shot.clipLeads ?? {}), [expectedJobId]: lead };
    }
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid guarded LTX reference adoption: ${validationError}`);
    }

    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "adopted", shot, supersededClip, divergence: [] };
  });
}

/**
 * Atomically fail and release an owned LTX reference clip render. Replaying the
 * same failure is idempotent; a different prompt owner or terminal state is
 * stale and remains untouched.
 */
export async function commitReferenceClipFailure(
  projectId: string,
  shotId: string,
  expectedJobId: string,
  error: string,
): Promise<GuardedReferenceClipFailure> {
  assertExpectedJobId(expectedJobId);
  const message = error.trim() || "Render failed.";

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "stale", shot };

    if (
      shot.promptId === null &&
      shot.status === "failed" &&
      shot.stage === "failed" &&
      shot.error === message
    ) {
      return { outcome: "already-applied", shot };
    }

    if (
      shot.promptId !== expectedJobId ||
      (shot.status !== "queued" && shot.status !== "rendering") ||
      shot.stage !== "clip"
    ) {
      return { outcome: "stale", shot };
    }

    const patch: ShotPatch = {
      status: "failed",
      stage: "failed",
      error: message,
      promptId: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid guarded LTX reference failure: ${validationError}`);
    }

    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", shot };
  });
}

/**
 * Save a producer's optional remarks on a rendered take.
 *
 * Unlike approval this makes no render-state transition and has no preconditions
 * beyond the shot existing — a review is an opinion, not a gate, and a producer
 * may record one at any time, including while a re-render is queued.
 */
export async function saveShotReview(
  projectId: string,
  shotId: string,
  review: ShotReview,
  options: { expectedTake?: ShotApprovalTake } = {},
): Promise<Shot | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return null;
    // Legacy note-only callers can still review a historical take during a
    // render. A displayed-take decision opts into the same locked source/busy
    // checks as approval so a replacement never inherits that decision.
    if (options.expectedTake) {
      if (shotHasActiveRender(shot)) {
        throw new StoreRefusalError("Wait for the current render to finish before reviewing a take.");
      }
      if (!matchesShotApprovalTake(shot, options.expectedTake)) {
        throw new StoreRefusalError("The active clip changed. Review the current take and decide again.");
      }
    }
    shot.review = { ...review };
    project.updatedAt = now();
    await writeDb(db);
    return shot;
  });
}

/**
 * Approve only the exact clip the caller inspected. Receipt verification can
 * take long enough for another render/take restore to win; this locked CAS
 * prevents that newer clip from inheriting the earlier clip's approval.
 */
export async function commitShotApproval(
  projectId: string,
  shotId: string,
  expectedClip: ComfyRef,
  expectedClipRunId: string | null,
): Promise<ShotApprovalCommit> {
  if (badRef(expectedClip)) throw new StoreRefusalError("Cannot approve an invalid clip reference.");
  if (expectedClipRunId !== null && !expectedClipRunId.trim()) {
    throw new StoreRefusalError("Cannot approve an invalid clip Run id.");
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };

    if (shotHasActiveRender(shot)) {
      return { outcome: "busy", shot };
    }

    if (!matchesShotApprovalTake(shot, { clip: expectedClip, clipRunId: expectedClipRunId })) {
      return { outcome: "stale", shot };
    }
    if (shot.status === "approved") {
      return { outcome: "already-approved", shot };
    }

    shot.status = "approved";
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "approved", shot };
  });
}

/**
 * Claim the plain project-keyframe Recipe without hiding the last good media.
 * The source hash is recomputed under the project-store lock; ownership and
 * queued/keyframe state become visible in the same atomic file replacement.
 */
export async function claimProjectKeyframeRender(
  projectId: string,
  shotId: string,
  runId: string,
  expectedSourceSha256: string,
): Promise<ProjectKeyframeRenderClaimResult> {
  return claimProjectKeyframeRenderForSource(
    projectId,
    shotId,
    runId,
    expectedSourceSha256,
    "plain",
  );
}

/** Recipe-aware CAS used by the closed project-keyframe Workflow Package union. */
export async function claimProjectKeyframeRenderForSource(
  projectId: string,
  shotId: string,
  runId: string,
  expectedSourceSha256: string,
  sourceKind: ProjectKeyframeWorkflowPackageSourceKind,
): Promise<ProjectKeyframeRenderClaimResult> {
  assertProjectKeyframeRunId(runId);
  assertProjectKeyframeSourceSha256(expectedSourceSha256);

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (shot.promptId !== null && shot.promptId !== runId) {
      return { outcome: "busy", shot };
    }
    if (
      currentProjectKeyframeSourceSha256(project, shot, sourceKind)
      !== expectedSourceSha256
    ) {
      return { outcome: "diverged", shot };
    }
    if (shot.promptId === runId) {
      return shot.status === "queued" && shot.stage === "keyframe"
        ? { outcome: "already-owned", shot }
        : { outcome: "busy", shot };
    }

    const patch: ShotPatch = {
      promptId: runId,
      status: "queued",
      stage: "keyframe",
      error: null,
      keyframePromptId: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid project keyframe claim: ${validationError}`);
    }
    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "claimed", shot };
  });
}

/**
 * Adopt one verified Workflow Package image only while its exact Run still
 * owns the Shot and the pre-admission source remains unchanged. The previous
 * clip stays visible throughout generation and is invalidated only here, at
 * the verified replacement's atomic commit point.
 */
export async function adoptProjectKeyframeRender(
  projectId: string,
  shotId: string,
  runId: string,
  expectedSourceSha256: string,
  output: ComfyRef,
  assertLive?: () => void,
): Promise<ProjectKeyframeRenderAdoptionResult> {
  return adoptProjectKeyframeRenderForSource(
    projectId,
    shotId,
    runId,
    expectedSourceSha256,
    output,
    "plain",
    assertLive,
  );
}

/** Recipe-aware adoption CAS; the legacy export remains the plain wrapper. */
/** The Shot's past takes once a new still clears its clip: the clip joins them (once; a record already holding it is not doubled). */
function keptPastTakes(shot: Shot): ShotTakeRecord[] {
  const takes = [...(shot.takes ?? [])];
  if (!shot.clip) return takes;
  const held = takes.some((take) => (take.clipRunId ?? null) === (shot.clipRunId ?? null) && sameComfyRef(take.clip, shot.clip));
  return held ? takes : appendShotTake(takes, { clip: shot.clip, clipRunId: shot.clipRunId ?? null, createdAt: now() });
}

export async function adoptProjectKeyframeRenderForSource(
  projectId: string,
  shotId: string,
  runId: string,
  expectedSourceSha256: string,
  output: ComfyRef,
  sourceKind: ProjectKeyframeWorkflowPackageSourceKind,
  assertLive?: () => void,
): Promise<ProjectKeyframeRenderAdoptionResult> {
  assertProjectKeyframeRunId(runId);
  assertProjectKeyframeSourceSha256(expectedSourceSha256);
  assertProjectKeyframeOutput(output);

  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };

    // A crash after the file rename but before job settlement must be a pure
    // replay. Check exact adopted artifact identity before the pre-adoption source
    // hash: priorMedia intentionally changed when this image won. The artifact
    // tuple alone is authoritative here; later animation, QA, or Shot edits may
    // legally change every lifecycle field without changing who made the still.
    if (
      shot.keyframeRunId === runId
      && sameComfyRef(shot.keyframe, output)
    ) {
      return { outcome: "already-adopted", shot };
    }

    if (
      currentProjectKeyframeSourceSha256(project, shot, sourceKind)
      !== expectedSourceSha256
    ) {
      return { outcome: "diverged", shot };
    }
    if (
      shot.promptId !== runId
      || (shot.status !== "queued" && shot.status !== "rendering")
      || shot.stage !== "keyframe"
    ) {
      return { outcome: "stale", shot };
    }

    const patch: ShotPatch = {
      keyframe: output,
      keyframeRunId: runId,
      keyframeSource: "generated",
      clip: null,
      clipRunId: null,
      originalClip: null,
      originalClipRunId: null,
      /*
       * THE CLIP THIS STILL CLEARS IS KEPT AS A PAST TAKE (owner, 2026-12-01: "preserve previous takes"), as putting back
       * an earlier still and a Lab still already do (`adoptKeyframe`): it was animated from the old still, so it leaves
       * the Shot's current media, but "Use this take" can bring it back (the take stack marks it as made from an earlier
       * still). Until then a rendered still dropped every past take from the record and only the ledger still showed them.
       */
      takes: keptPastTakes(shot),
      output: null,
      qa: null,
      enhancedClip: null,
      joinQa: null,
      status: "completed",
      stage: "keyframe_ready",
      error: null,
      promptId: null,
      keyframePromptId: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid project keyframe adoption: ${validationError}`);
    }
    applyShotPatchWithEditorial(shot, patch);
    /*
     * THE SKETCH THE STILL WAS MADE FROM (2026-09-03), kept beside the still so
     * the artist is reminded what was used and can redo the sketch, then the
     * still, then the take. The CAS above proved the panel's art is the one
     * the Run bound, so the live panel IS the lineage. A still from any other
     * lane clears it: it was made from words, not from a sketch.
     */
    const artistDrawing = sourceKind === "artist-intent"
      ? shot.stillDirection?.inputs.find(input => input.origin.kind === "drawing")?.origin
      : null;
    const lineagePanelId = sourceKind === "from-sketch" ? shot.storyboardPanelId
      : artistDrawing?.kind === "drawing" ? artistDrawing.panelId : null;
    const lineagePanel = lineagePanelId
      ? project.storyboardBoard?.panels.find((panel) => panel.id === lineagePanelId) ?? null
      : null;
    shot.keyframeSketch = lineagePanel?.art
      ? {
        panelId: lineagePanel.id,
        ref: { ...lineagePanel.art.ref },
        runId: lineagePanel.art.runId ?? null,
        sourceSha256: lineagePanel.art.sourceSha256,
      }
      : null;
    shot.keyframeFromSketchInstructionSha256 = sourceKind === "from-sketch"
      ? projectKeyframeSketchCurrentInstructionSha256(project, shot)
      : null;
    /*
     * A LANDING'S STILL REMEMBERS ITS OPENING (§8bw). The CAS above proved the
     * accepted direction is the one the Run froze, and its landing input the
     * opening's still as it was bound, so that input IS the lineage. Recorded
     * only on a landing (and cleared from a shot that was one), so no other
     * shot's record gains a key; read by `landingStillOpeningChange`.
     */
    const landingInput = sourceKind === "artist-intent"
      ? shot.stillDirection?.inputs.find(input => input.origin.kind === "landing")
      : undefined;
    if (landingInput?.origin.kind === "landing") {
      shot.keyframeOpening = {
        keyframeRunId: runId,
        shotId: landingInput.origin.shotId,
        runId: landingInput.origin.runId,
        keyframe: { ...landingInput.ref },
      };
    } else if (shot.keyframeOpening) {
      shot.keyframeOpening = null;
    }
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db, assertLive);
    return { outcome: "adopted", shot };
  });
}

/**
 * Finish a conditioned Candidate Run without adopting its generated image.
 * The exact pre-claim lifecycle is restored while every prior media field is
 * left untouched. Receipt-bound output bytes remain owned by the Run until a
 * later artifact-bound Human Review and explicit adoption command.
 */
export async function settleProjectKeyframeConditionedCandidateRun(
  projectId: string,
  shotId: string,
  runId: string,
  expectedSourceSha256: string,
  priorClaimState: ProjectKeyframeClaimState,
  assertLive?: () => void,
): Promise<ProjectKeyframeCandidateSettlementResult> {
  assertProjectKeyframeRunId(runId);
  assertProjectKeyframeSourceSha256(expectedSourceSha256);

  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      currentProjectKeyframeSourceSha256(project, shot, "conditioned-qwen")
        !== expectedSourceSha256
    ) {
      return { outcome: "diverged", shot };
    }

    const lifecycleRestored =
      shot.promptId === priorClaimState.promptId
      && shot.keyframePromptId === priorClaimState.keyframePromptId
      && shot.status === priorClaimState.status
      && shot.stage === priorClaimState.stage
      && shot.error === priorClaimState.error;
    if (lifecycleRestored) return { outcome: "already-settled", shot };
    if (
      shot.promptId !== runId
      || (shot.status !== "queued" && shot.status !== "rendering")
      || shot.stage !== "keyframe"
    ) {
      return { outcome: "stale", shot };
    }

    const patch: ShotPatch = {
      promptId: priorClaimState.promptId,
      keyframePromptId: priorClaimState.keyframePromptId,
      status: priorClaimState.status,
      stage: priorClaimState.stage,
      error: priorClaimState.error,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(
        `Refusing invalid conditioned project keyframe Candidate settlement: ${validationError}`,
      );
    }
    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db, assertLive);
    return { outcome: "settled", shot };
  });
}

/**
 * The only project-store transition allowed to adopt a reviewed conditioned
 * keyframe Candidate. Generation settlement and Human Review cannot call this
 * implicitly: the separate adoption service must first revalidate the exact
 * Run, output receipt, artifact bytes, passing Human Verdict, and explicit
 * adoption command.
 *
 * The source hash is recomputed under the project lock. A later project/Shot
 * edit therefore makes the command stale instead of granting old evidence new
 * mutation authority. Downstream clip state is invalidated only at this final
 * atomic commit point.
 */
export async function commitReviewedProjectKeyframeConditionedOutput(
  projectId: string,
  shotId: string,
  runId: string,
  expectedSourceSha256: string,
  output: ComfyRef,
  assertLive?: () => void,
): Promise<ProjectKeyframeReviewedAdoptionResult> {
  assertProjectKeyframeRunId(runId);
  assertProjectKeyframeSourceSha256(expectedSourceSha256);
  assertProjectKeyframeOutput(output);

  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };

    // A JSON-store write may complete immediately before the append-only
    // adoption record. Exact Run + artifact identity makes that narrow crash
    // window replayable without clearing downstream state twice.
    if (
      shot.keyframeRunId === runId
      && sameComfyRef(shot.keyframe, output)
    ) {
      return { outcome: "already-adopted", shot };
    }

    if (shotHasActiveRender(shot)) {
      return { outcome: "busy", shot };
    }
    if (
      currentProjectKeyframeSourceSha256(project, shot, "conditioned-qwen")
        !== expectedSourceSha256
    ) {
      return { outcome: "diverged", shot };
    }
    // Candidate settlement must have restored the pre-admission lifecycle.
    // A failed or otherwise non-settled Run is never adoptable through this
    // reviewed boundary even if a caller presents a valid-looking artifact.
    if (shot.stage === "keyframe" || shot.keyframePromptId !== null) {
      return { outcome: "stale", shot };
    }

    const patch: ShotPatch = {
      keyframe: output,
      keyframeRunId: runId,
      keyframeSource: "generated",
      clip: null,
      clipRunId: null,
      originalClip: null,
      originalClipRunId: null,
      /*
       * THE CLIP THIS STILL CLEARS IS KEPT AS A PAST TAKE (owner, 2026-12-01: "preserve previous takes"), as putting back
       * an earlier still and a Lab still already do (`adoptKeyframe`): it was animated from the old still, so it leaves
       * the Shot's current media, but "Use this take" can bring it back (the take stack marks it as made from an earlier
       * still). Until then a rendered still dropped every past take from the record and only the ledger still showed them.
       */
      takes: keptPastTakes(shot),
      output: null,
      qa: null,
      enhancedClip: null,
      joinQa: null,
      status: "completed",
      stage: "keyframe_ready",
      error: null,
      promptId: null,
      keyframePromptId: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(
        `Refusing invalid reviewed conditioned project keyframe adoption: ${validationError}`,
      );
    }
    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db, assertLive);
    return { outcome: "adopted", shot };
  });
}

/**
 * Release a failed project-keyframe Run only while it remains the exact Shot
 * owner. Previous media and its provenance are deliberately untouched.
 */
export async function failProjectKeyframeRender(
  projectId: string,
  shotId: string,
  runId: string,
  error: string,
  assertLive?: () => void,
): Promise<ProjectKeyframeRenderFailureResult> {
  assertProjectKeyframeRunId(runId);
  const message = error.trim() || "Project keyframe render failed.";

  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (
      shot.promptId !== runId
      || (shot.status !== "queued" && shot.status !== "rendering")
      || shot.stage !== "keyframe"
    ) {
      return { outcome: "stale", shot };
    }

    const patch: ShotPatch = {
      status: "failed",
      stage: "failed",
      error: message,
      promptId: null,
      keyframePromptId: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid project keyframe failure: ${validationError}`);
    }
    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db, assertLive);
    return { outcome: "failed", shot };
  });
}

/** Atomically adopt a picked keyframe only when no render owns the shot. */
/**
 * A cast character's managed turnarounds, ordered full-body first.
 *
 * Full-body leads because it is the only view showing the whole costume, and
 * wardrobe is precisely what a face-only reference sheet loses; side and back
 * follow for silhouette. The identity ref is excluded so it cannot occupy two
 * panels — the sheet composer already gives panel 0 the hero region.
 */
/**
 * The turnarounds a still lane can BIND: a view whose reviewed adoption left
 * provenance (artifact sha and length) beside the ref. The reference-sheet
 * lane only shows wardrobe and takes refs; a Run input takes bytes by hash,
 * so an unreviewed upload in a view slot is not offered here — unless that
 * upload is the identity Source Artifact bound to Full Body.
 */
export function characterViewArtifacts(
  character: Pick<Character, "views" | "viewProvenance" | "sourceArtifact">,
): Partial<Record<"body" | "side" | "back", { ref: ComfyRef; sha256: string; byteLength: number }>> {
  const out: Partial<Record<"body" | "side" | "back", { ref: ComfyRef; sha256: string; byteLength: number }>> = {};
  for (const view of ["body", "side", "back"] as const) {
    const ref = character.views?.[view] ?? null;
    const provenance = character.viewProvenance?.[view] ?? null;
    if (!ref || badRef(ref) || !provenance || !/^[a-f0-9]{64}$/.test(provenance.artifactSha256) || !Number.isSafeInteger(provenance.byteLength) || provenance.byteLength <= 0) continue;
    out[view] = { ref: { ...ref }, sha256: provenance.artifactSha256, byteLength: provenance.byteLength };
  }
  if (!out.body) {
    const bound = identityBoundBodyArtifact(character.sourceArtifact);
    if (bound) out.body = bound;
  }
  return out;
}

function characterTurnaroundRefs(
  character: Character,
  identityRef: ComfyRef | null,
): ComfyRef[] {
  const views = character.views;
  if (!views) return [];
  const sameAsIdentity = (ref: ComfyRef) =>
    !!identityRef
    && ref.filename === identityRef.filename
    && (ref.subfolder ?? "") === (identityRef.subfolder ?? "");
  return (["body", "side", "back"] as const)
    .map((view) => views[view] ?? null)
    .filter((ref): ref is ComfyRef => !!ref && !badRef(ref) && !sameAsIdentity(ref));
}

export async function commitShotKeyframeAdoption(
  projectId: string,
  shotId: string,
  keyframe: ComfyRef,
  seed?: number,
  /**
   * A still sent from the R&D Lab ("Send to shot", 2026-09-27): its Lab
   * provenance is recorded on the shot in this same locked write, with what
   * the shot held before its first Lab still (`nextShotKeyframeLabOrigin`).
   * Every other caller passes nothing and the adoption is unchanged.
   */
  options: {
    readonly labOrigin?: ShotKeyframeLabOriginInput;
    /**
     * An EARLIER STILL PUT BACK from its Run (`restore-still`, 2026-11-18): the caller has checked that the file's bytes
     * are exactly the output that Run recorded, so the shot names that Run again as its still's, and every reader that
     * follows `keyframeRunId` (its receipt, a landing, the film's thread) reads that still's own evidence. Every other
     * caller passes nothing and the still is adopted with no Run, as before.
     */
    readonly runId?: string;
  } = {},
): Promise<ShotKeyframeAdoptionCommit> {
  if (badRef(keyframe)) throw new StoreRefusalError("Cannot adopt an invalid keyframe reference.");
  if (options.runId !== undefined) assertExpectedJobId(options.runId);

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (shotHasActiveRender(shot)) return { outcome: "busy", shot };

    /* Read from the shot BEFORE the adoption replaces its still and clears its clip. */
    const labOrigin = options.labOrigin ? nextShotKeyframeLabOrigin(shot, keyframe, options.labOrigin) : null;
    const next = adoptKeyframe(shot, keyframe, seed, now());
    const patch: ShotPatch = {
      /* The clip the new still clears moves into the past takes (`adoptKeyframe`); nothing else about them changes. */
      ...(next.takes !== shot.takes ? { takes: next.takes } : {}),
      keyframe: next.keyframe,
      keyframeRunId: options.runId ?? next.keyframeRunId,
      ...(seed !== undefined ? { seed: next.seed } : {}),
      stage: next.stage,
      status: next.status,
      clip: next.clip,
      clipRunId: next.clipRunId,
      output: next.output,
      error: next.error,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid keyframe adoption: ${validationError}`);
    }
    applyShotPatchWithEditorial(shot, patch);
    if (labOrigin) shot.keyframeLabOrigin = labOrigin;
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "adopted", shot };
  });
}

export interface ShotKeyframeLabRevertCommit {
  outcome: "restored" | "busy" | "missing" | "not-from-lab";
  shot: Shot | null;
}

/**
 * PUT THE PREVIOUS STILL BACK: the inverse of a Lab send. Restores exactly
 * what the shot held before its first Lab still (the still and its Run, the
 * clip and its Run, the trim, the stage and status) and drops the record.
 * Refused unless the Lab still is still the shot's keyframe: a still any
 * other lane adopted since is never replaced by this. Nothing is deleted;
 * the Lab still's file stays on disk like every replaced still.
 *
 * A clip made on the Lab still since the send is displaced the way
 * `restoreShotTake` displaces one: it moves, with its Run and trim, into the
 * shot's past takes (and a Motion Polish preview of it is cleared), so the
 * put-back can itself be undone from the take history and no clip becomes
 * unreachable from the shot.
 */
export async function revertShotKeyframeFromLab(
  projectId: string,
  shotId: string,
): Promise<ShotKeyframeLabRevertCommit> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "missing", shot };
    if (shotHasActiveRender(shot)) return { outcome: "busy", shot };
    const previous = shotKeyframeLabRecordIsLive(shot) ? shot.keyframeLabOrigin!.previous : null;
    if (!previous) return { outcome: "not-from-lab", shot };
    const displaced = clipDisplacedByLabRevert(shot);
    const patch: ShotPatch = {
      ...(displaced
        ? {
            takes: appendShotTake(shot.takes, { clip: displaced.clip, clipRunId: displaced.clipRunId, createdAt: now() }),
            enhancedClip: null,
          }
        : {}),
      keyframe: previous.keyframe ? { ...previous.keyframe } : null,
      keyframeRunId: previous.keyframeRunId,
      clip: previous.clip ? { ...previous.clip } : null,
      clipRunId: previous.clipRunId,
      clipEdit: previous.clipEdit,
      output: previous.output ? { ...previous.output } : null,
      stage: previous.stage,
      status: previous.status,
      error: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid previous-still restore: ${validationError}`);
    }
    applyShotPatchWithEditorial(shot, patch);
    shot.keyframeLabOrigin = null;
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "restored", shot };
  });
}

/** Atomically swap a past take into place with its matching Run provenance. */
export async function restoreShotTake(
  projectId: string,
  shotId: string,
  createdAt: string,
): Promise<ShotTakeRestoreCommit> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const shot = project?.shots.find((candidate) => candidate.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "shot-not-found", shot };
    if (shotHasActiveRender(shot)) {
      return { outcome: "busy", shot };
    }

    const take = (shot.takes ?? []).find((candidate) => candidate.createdAt === createdAt);
    if (!take) return { outcome: "take-not-found", shot };
    const rest = (shot.takes ?? []).filter((candidate) => candidate.createdAt !== createdAt);
    const takes = shot.clip
      ? appendShotTake(rest, {
          clip: shot.clip,
          clipRunId: shot.clipRunId ?? null,
          createdAt: now(),
        })
      : rest;
    const patch: ShotPatch = {
      ...activeClipPatch(take.clip, take.clipRunId),
      clipEdit: take.clipEdit ?? null,
      takes,
      enhancedClip: null,
      status: "completed",
      stage: "done",
      error: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) {
      throw new StoreRefusalError(`Refusing invalid past-take restore: ${validationError}`);
    }

    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "restored", shot };
  });
}

export interface ClipCandidateUseCommit {
  outcome: "used" | "already-used" | "busy" | "shot-not-found";
  shot: Shot | null;
}

/**
 * Use a finished clip candidate (a Creative Lab effect's result) as the Shot's
 * clip. The same transition as restoring a past take: the clip it replaces,
 * with its Run, moves into past takes, so using a candidate is always
 * reversible. The caller proves the candidate is this Shot's settled output;
 * this commit only owns the Shot's side of the swap.
 */
export async function useClipCandidateAsShotClip(
  projectId: string,
  shotId: string,
  /* A joined windowed result is a derivative of several Runs, so it names none (null). */
  candidate: { readonly video: ComfyRef; readonly runId: string | null },
): Promise<ClipCandidateUseCommit> {
  if (badRef(candidate.video)) throw new StoreRefusalError("Refusing an invalid clip candidate video.");
  if (candidate.runId !== null) assertExpectedJobId(candidate.runId);
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const shot = project?.shots.find((s) => s.id === shotId) ?? null;
    if (!project || !shot) return { outcome: "shot-not-found", shot };
    if (shotHasActiveRender(shot)) return { outcome: "busy", shot };
    if (sameComfyRef(shot.clip, candidate.video) && (shot.clipRunId ?? null) === candidate.runId) {
      return { outcome: "already-used", shot };
    }
    const takes = shot.clip
      ? appendShotTake(shot.takes, { clip: shot.clip, clipRunId: shot.clipRunId ?? null, createdAt: now() })
      : (shot.takes ?? []);
    const patch: ShotPatch = {
      ...activeClipPatch(candidate.video, candidate.runId),
      takes,
      enhancedClip: null,
      status: "completed",
      stage: "done",
      error: null,
    };
    const validationError = validateShotPatch(patch);
    if (validationError) throw new StoreRefusalError(`Refusing invalid clip candidate use: ${validationError}`);
    applyShotPatchWithEditorial(shot, patch);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "used", shot };
  });
}

export class ShotReferenceSheetConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShotReferenceSheetConflictError";
  }
}

/** A package pin this machine cannot run (a Spark-only package off the Spark). */
export class LtxPackageHardwareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LtxPackageHardwareError";
  }
}

/** A shot asked for directly on a Film board panel, whose shot only Build writes from the reviewed board. */
export class FilmPanelShotError extends Error {
  constructor() {
    super("This panel belongs to a Film board, so its shot is built from the reviewed board. Use “Build the shots” on the board instead of adding it here.");
    this.name = "FilmPanelShotError";
  }
}

/**
 * A lane that cannot hear, chosen for a shot that speaks a line (§8ck). Refused
 * by name rather than stored: the next render would refuse it anyway, and the
 * artist would learn it from a failed take instead of from the control.
 */
export class ShotVoiceLineLaneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShotVoiceLineLaneError";
  }
}

/** A still model this machine cannot draw with (a Spark-only model off the Spark, #165). */
export class StillEngineHardwareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StillEngineHardwareError";
  }
}

/**
 * Refuse a NEW pin to a package this machine cannot run. A stored pin that the
 * patch leaves unchanged still saves, so other edits to that Shot are not
 * blocked; render admission refuses it instead of rewriting it here.
 */
function assertLtxPackagePinRunsHere(
  nextPackageId: string | null | undefined,
  storedPackageId: string | null | undefined = undefined,
): void {
  if (nextPackageId == null || nextPackageId === storedPackageId) return;
  const refusal = ltxPackageHardwareRefusal(nextPackageId, currentRuntimePolicy().id);
  if (refusal) throw new LtxPackageHardwareError(refusal);
}

export async function updateShot(
  projectId: string,
  shotId: string,
  patch: ShotPatch,
  options: {readonly filmBoard?: FilmBoardWriteExpectation & {readonly shotUpdatedAt: string}} = {},
): Promise<Shot | null> {
  const validationError = validateShotPatch(patch);
  if (validationError) throw new StoreRefusalError(validationError);

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const shot = project.shots.find((s) => s.id === shotId);
    if (!shot) return null;
    let filmWrite: Awaited<ReturnType<typeof import("./planning/film-shot-write-server").prepareFilmShotWrite>> | undefined;
    if (options.filmBoard) {
      if (shot.storyboardPanelId !== options.filmBoard.panelId || shot.updatedAt !== options.filmBoard.shotUpdatedAt) throw new StoreRefusalError("This Film Shot changed after its refresh preview. Read it again before refreshing.");
      if (shotHasActiveRender(shot)) throw new StoreRefusalError("This Film Shot is rendering; refresh it after that Run settles.");
      filmWrite = await (await import("./planning/film-shot-write-server")).prepareFilmShotWrite(project, options.filmBoard, false);
      const planned = filmWrite.planned;
      const owned: ShotPatch = {prompt:planned.prompt,motionPrompt:planned.motionPrompt,durationSeconds:planned.durationSeconds,
        fps:planned.film!.fps,seed:planned.seed,castMemberIds:[...planned.castMemberIds],...(planned.ltxPackageId ? {ltxPackageId:planned.ltxPackageId} : {})};
      for (const [key,value] of Object.entries(patch)) if (!Object.hasOwn(owned,key) || JSON.stringify(value) !== JSON.stringify(owned[key as keyof ShotPatch])) throw new StoreRefusalError("The Film refresh differs from its exact recorded draft.");
      // An explicit Film refresh restores the complete recorded draft, including its seed; ordinary music refresh is unchanged.
      patch = Object.fromEntries(Object.entries(owned).filter(([key,value]) => JSON.stringify(value) !== JSON.stringify(shot[key as keyof Shot]))) as ShotPatch;
      /* The recorded draft has one seed, the still's and the clip's (2026-12-01): a refresh restores the clip's to it too. */
      if (Object.hasOwn(patch, "seed") || typeof shot.motionSeed === "number") patch = {...patch, motionSeed: null};
      const invalid = validateShotPatch(patch); if (invalid) throw new StoreRefusalError(invalid);
    }
    if (Object.hasOwn(patch, "ltxPackageId")) {
      assertLtxPackagePinRunsHere(patch.ltxPackageId, shot.ltxPackageId);
      const speaks = Object.hasOwn(patch, "voiceLine") ? patch.voiceLine : shot.voiceLine;
      const next = patch.ltxPackageId ?? null;
      if (speaks && next !== (shot.ltxPackageId ?? null) && !(isLtxPackageId(next) && ltxPackageBindsAudio(next))) {
        throw new ShotVoiceLineLaneError(
          `“${shot.label}” speaks a line, and only the audio-to-video lane can hear one. Take the line off before choosing another lane.`,
        );
      }
    }
    /* A new still model this machine cannot draw with is refused; re-saving the stored one, or clearing it, is not a new choice. */
    if (Object.hasOwn(patch, "stillEngine") && patch.stillEngine && patch.stillEngine !== shot.stillEngine) {
      const refusal = stillEngineHardwareRefusal(patch.stillEngine, currentRuntimePolicy().id);
      if (refusal) throw new StillEngineHardwareError(refusal);
    }

    // Admission claims use this same lock. A sheet prepared while a render
    // starts must not replace the input the artist already submitted.
    if (Object.hasOwn(patch, "ingredientsReferenceSheet")) {
      if (shotHasActiveRender(shot)) {
        throw new ShotReferenceSheetConflictError("A render owns this Shot; wait before changing its reference sheet.");
      }
      if (patch.ingredientsReferenceSheet) {
        const geometry = ltxClipDims(shot.width, shot.height, LTX_RENDER_BUDGETS.native.targetPixels);
        if (resolveLtxRenderBudget({ pinnedBudgetId: shot.ltxRenderBudgetId, projectBudgetId: project.ltxRenderBudgetId }).id !== "native"
          || patch.ingredientsReferenceSheet.width !== geometry.width
          || patch.ingredientsReferenceSheet.height !== geometry.height) {
          throw new ShotReferenceSheetConflictError("The Shot geometry changed; prepare its reference sheet again at Native size.");
        }
      }
    }

    /*
     * The project's cast policy is checked BEFORE the auto-flip below, and that
     * order matters.
     *
     * The auto-flip turns `includeCharacter` on whenever cast is patched in,
     * which is correct for a project that may hold people and is exactly how a
     * silent-visual project acquired a cast without anything objecting: the one
     * per-shot "is anyone in this" flag FOLLOWED the cast instead of governing
     * it. Refusing first means the flip never runs on a shot that should not
     * have people in the first place.
     */
    if (Array.isArray(patch.castMemberIds)) {
      assertProjectAllowsCast(project, patch.castMemberIds);
    }

    // Library cast must reach the PROMPT, not just the resolver/LoRA binding:
    // composeShotPrompt is pure (client-safe) and weaves only descriptors it
    // finds ON the project. Snapshot each cast member / picked location from
    // the global library here (refreshed on every re-cast so edits propagate).
    if (Array.isArray(patch.castMemberIds) && patch.castMemberIds.length > 0) {
      await freezeCastDescriptors(project, patch.castMemberIds);
    }
    // Existing unavailable selections remain editable; render admission still
    // refuses them. Only choosing this source now requires its frozen body.
    if (patch.conditionedReferenceView === "body" && shot.conditionedReferenceView !== "body") {
      const reference = resolveProjectKeyframeConditionedReference(project, { ...shot, ...patch });
      if (!reference.eligible) {
        throw new CharacterSourceAuthorityError(reference.reason ?? "The Full Body reference is unavailable.");
      }
    }
    applyShotPatchWithEditorial(shot, patch);
    if (filmWrite) shot.film = structuredClone(filmWrite.planned.film!);
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db, filmWrite?.assertCurrent);
    return shot;
  });
}

/**
 * Promote an LTX Retake take into the shot's clip, non-destructively: the current
 * clip is stashed in `originalClip` the FIRST time (so revert always works), then
 * `clip` becomes the take's video. Returns the hydrated project.
 */
export async function useShotTake(
  projectId: string,
  shotId: string,
  video: ComfyRef,
  clipRunId: string | null = null,
): Promise<ShotTakeMutationCommit> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const shot = project?.shots.find((s) => s.id === shotId);
    if (!project || !shot) return { outcome: "shot-not-found", project: null, shot: null };
    if (shotHasActiveRender(shot)) return { outcome: "busy", project: null, shot };
    if (shot.originalClip == null && shot.clip) {
      shot.originalClip = shot.clip;
      shot.originalClipRunId = shot.clipRunId ?? null;
      shot.originalClipEdit = shot.clipEdit ?? null;
    }
    applyShotPatchWithEditorial(shot, activeClipPatch(video, clipRunId));
    shot.updatedAt = now();
    project.updatedAt = shot.updatedAt;
    await writeDb(db);
    return { outcome: "applied", project: await project, shot };
  });
}

/** Revert the shot's clip back to the pre-Retake original (no-op if none). */
export async function revertShotClip(
  projectId: string,
  shotId: string,
): Promise<ShotTakeMutationCommit> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const shot = project?.shots.find((s) => s.id === shotId);
    if (!project || !shot) return { outcome: "shot-not-found", project: null, shot: null };
    if (shotHasActiveRender(shot)) return { outcome: "busy", project: null, shot };
    if (shot.originalClip) {
      applyShotPatchWithEditorial(shot, { ...activeClipPatch(shot.originalClip, shot.originalClipRunId), clipEdit: shot.originalClipEdit ?? null });
      shot.originalClip = null;
      shot.originalClipRunId = null;
      shot.originalClipEdit = null;
      shot.updatedAt = now();
      project.updatedAt = shot.updatedAt;
      await writeDb(db);
    }
    return { outcome: "applied", project: await project, shot };
  });
}

/** Batch-apply patches (e.g. lyric enrichment across a storyboard) in ONE write. */
export async function applyShotPatches(
  projectId: string,
  patches: { shotId: string; patch: ShotPatch }[],
): Promise<Project | null> {
  for (const { patch } of patches) {
    const validationError = validateShotPatch(patch);
    if (validationError) throw new StoreRefusalError(validationError);
  }

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const stamp = now();
    for (const { shotId, patch } of patches) {
      const shot = project.shots.find((s) => s.id === shotId);
      if (!shot) continue;
      applyShotPatchWithEditorial(shot, patch);
      shot.updatedAt = stamp;
    }
    project.updatedAt = stamp;
    await writeDb(db);
    return project;
  });
}

export async function deleteShot(
  projectId: string,
  shotId: string,
): Promise<ShotDeletionCommit> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const shotIndex = project?.shots.findIndex((shot) => shot.id === shotId) ?? -1;
    if (!project || shotIndex < 0) return { outcome: "not-found", shot: null };
    const shot = project.shots[shotIndex];
    if (shotHasActiveRender(shot)) return { outcome: "busy", shot };
    project.shots.splice(shotIndex, 1);
    project.updatedAt = now();
    await writeDb(db);
    return { outcome: "deleted", shot };
  });
}

/* ========================================================================== *
 * STORYBOARD BOARD
 *
 * The sketch board is a PLANNING record. It lives on `Project` because nothing
 * hashes a whole Project -- every source snapshot enumerates the Project fields
 * it reads by hand -- so a new key is structurally invisible to every receipt.
 * `tests/storyboard-board-sha-invariance.test.mjs` proves that against real
 * digests rather than asserting it.
 *
 * The render slot uses the same CAS triple as the item lane
 * (`item-store.ts` claim/adopt/fail), copied deliberately rather than
 * reinvented: outcome ladders instead of throws, the exact-Run ownership test,
 * and `assertLive` threaded into `writeDb` on the two mutators a durable worker
 * calls.
 * ========================================================================== */

/** A Run id must be a real id, not an empty string that would match "unowned". */
function assertBoardRunId(runId: string): void {
  if (typeof runId !== "string" || runId.trim().length === 0) {
    throw new StoreRefusalError("Storyboard panel Run id must be a non-empty string.");
  }
}

function assertBoardSourceSha256(sourceSha256: string): void {
  if (!/^[a-f0-9]{64}$/.test(sourceSha256)) {
    throw new StoreRefusalError("Storyboard panel source SHA-256 must be 64 lowercase hexadecimal characters.");
  }
}

/** Producer-facing refusal. Routes map this to 409, never to 500. */
export class StoryboardBoardConflictError extends Error {
  readonly code = "STORYBOARD_BOARD_CONFLICT";
}

function findBoardPanel(
  project: Project,
  panelId: string,
): StoryboardPanelV1 | null {
  return project.storyboardBoard?.panels.find((panel) => panel.id === panelId) ?? null;
}

/**
 * Rewrite one panel inside the board, preserving panel order and stamping both
 * the panel and the board. Panels are `readonly` in the type, so every mutation
 * replaces rather than edits -- which is also what keeps a stale reference held
 * by a caller from looking updated.
 */
function withPanelReplaced(
  project: Project,
  panelId: string,
  replace: (panel: StoryboardPanelV1) => StoryboardPanelV1,
): StoryboardPanelV1 | null {
  const board = project.storyboardBoard;
  if (!board) return null;
  const index = board.panels.findIndex((panel) => panel.id === panelId);
  if (index < 0) return null;
  const next = replace(board.panels[index]);
  const panels = [...board.panels];
  panels[index] = next;
  const timestamp = now();
  project.storyboardBoard = { ...board, panels, updatedAt: timestamp };
  project.updatedAt = timestamp;
  return next;
}

export async function getStoryboardBoard(
  projectId: string,
): Promise<StoryboardBoardV1 | null> {
  const db = await readDb();
  return db.projects.find((p) => p.id === projectId)?.storyboardBoard ?? null;
}

export async function createStoryboardBoard(
  projectId: string,
  title: string,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;
    // Idempotent: opening the board twice must not discard the first one.
    if (project.storyboardBoard) return project.storyboardBoard;
    const timestamp = now();
    const bornSketchEngine = storyboardSketchEngineBornOn(currentRuntimePolicy().id);
    const board: StoryboardBoardV1 = {
      version: STORYBOARD_BOARD_VERSION,
      id: randomUUID(),
      title: title.trim().slice(0, STORYBOARD_MAX_TITLE_CHARS) || "Storyboard",
      panels: [],
      /*
       * SEEDED FROM THE PROJECT'S LOCKED LOOK, ONCE, HERE.
       *
       * This is the only place the project-level contract is ever read. After
       * this the board owns its look and `saveStoryboardBoardStyleContract` is
       * the only writer, so composition has exactly one contract to hash and
       * the two cannot drift (rule 8a).
       *
       * Seeding at creation rather than falling back at compose time is the
       * whole design: a fallback would mean the bytes a panel composes depend
       * on a field OUTSIDE the board, and editing the project's look would
       * silently invalidate every rendered panel.
       */
      ...(project.styleContract ? { styleContract: project.styleContract } : {}),
      /*
       * THE MACHINE'S SKETCH ENGINE, AT BIRTH (2026-09-28): klein base on the
       * DGX Spark, nothing stored elsewhere (the read-time default, quick).
       * See `storyboardSketchEngineBornOn`.
       */
      ...(bornSketchEngine ? { sketchEngine: bornSketchEngine } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    project.storyboardBoard = board;
    project.updatedAt = timestamp;
    await writeDb(db);
    return board;
  });
}

/**
 * Save the board's style contract.
 *
 * UNLIKE THE TITLE, THIS IS A HASHED FIELD, and the difference is the whole
 * reason this is a separate mutator rather than one more key on that one.
 *
 * The contract composes into every panel's prompt, so writing it moves every
 * panel's source SHA at once. `adoptStoryboardPanelRender` re-derives that SHA
 * from the CURRENT project, and the workflow-package worker treats any adopt
 * outcome that is not adopted/already-adopted as TERMINAL. So saving a contract
 * while N panels are mid-render does not merely invalidate them: it drives each
 * one into `failStoryboardPanelRender` and throws away a PNG the GPU already
 * finished producing.
 *
 * Hence the guard, and hence its shape. It is a BOARD-SCOPED check on the
 * board's own panels -- not the global mutex, not a ComfyUI queue probe, not a
 * watcher renewal. AGENTS.md section 2 is explicit that a source mutation takes
 * the scoped active-job check ONLY, and that conflating the two once froze
 * every edit route for the duration of any render. Editing a board is a source
 * mutation; it frees no memory and queues no prompt.
 *
 * Returns "busy" rather than throwing, so the route can name which panels are
 * rendering instead of failing with a bare 409.
 */
/**
 * Approve the board, or withdraw approval.
 *
 * NO ACTIVE-RUN GUARD, and that is deliberate rather than an omission. The
 * style-contract mutator next to this one refuses while panels are rendering
 * because saving a contract moves every panel's source SHA and would drive an
 * in-flight adopt to a TERMINAL failure, discarding a finished PNG. Approval
 * moves no SHA and reaches no prompt: a board can be approved while its last
 * panels are still sketching, and nothing downstream notices.
 *
 * REVOCABLE. Approval is plain project state, not a receipt-bound settlement,
 * so a producer who spots a bad panel after approving can withdraw, fix and
 * approve again. What it does NOT do is reach back into a project already built
 * from it -- Shots, once written, are the producer's to edit or delete. Silently
 * un-building them would discard real work on the strength of a checkbox.
 */
/**
 * Declare who is in one scene band, or clear it.
 *
 * NO ACTIVE-RUN GUARD, unlike the style contract two functions down, and the
 * difference is worth stating rather than looking like an omission: a scene
 * cast changes NO sketch. Panels draw whatever their own words describe, so
 * this reaches no panel source snapshot and moves no digest. What it changes is
 * the built Shot's cast and its keyframe prompt, neither of which exists yet.
 *
 * An empty list CLEARS the band rather than storing an empty array, so "nobody
 * declared" has one representation instead of two.
 */
/**
 * Drop scene-cast bands no panel occupies any more.
 *
 * A band is only ever SETTABLE for a scene that has panels -- the board renders
 * one toggle per scene number derived from the panels themselves -- so an entry
 * whose scene has emptied is unreachable state, not a producer's intent.
 *
 * Leaving them behind is not inert. Cast is scene-band UNION names-in-prose,
 * keyed purely off `String(sceneNumber)`, so a vacated band silently re-applies
 * to the next panel numbered into that scene. That matters more since the
 * framing advisory started telling producers to "move the panel to a scene with
 * nobody in it": doing so leaves the old band behind, and renumbering anything
 * back into it re-casts a panel nobody cast.
 */
function prunedSceneCast(
  board: StoryboardBoardV1,
  panels: readonly StoryboardPanelV1[],
): StoryboardBoardV1["sceneCast"] {
  const existing = board.sceneCast;
  if (!existing) return existing;
  const occupied = new Set(panels.map((panel) => String(panel.sceneNumber)));
  const kept = Object.fromEntries(
    Object.entries(existing).filter(([sceneNumber]) => occupied.has(sceneNumber)),
  );
  /* Same object when nothing changed, so an untouched board writes no diff. */
  return Object.keys(kept).length === Object.keys(existing).length ? existing : kept;
}

/** The setting half of the band, pruned by the same rule as the cast half. */
function prunedSceneSetting(
  board: StoryboardBoardV1,
  panels: readonly StoryboardPanelV1[],
): StoryboardBoardV1["sceneSetting"] {
  const existing = board.sceneSetting;
  if (!existing) return existing;
  const occupied = new Set(panels.map((panel) => String(panel.sceneNumber)));
  const kept = Object.fromEntries(
    Object.entries(existing).filter(([sceneNumber]) => occupied.has(sceneNumber)),
  );
  return Object.keys(kept).length === Object.keys(existing).length ? existing : kept;
}

export async function setStoryboardSceneCast(
  projectId: string,
  sceneNumber: number,
  characterIds: readonly string[],
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return null;
    const key = String(sceneNumber);
    const next = { ...(project.storyboardBoard.sceneCast ?? {}) };
    const cleaned = [...new Set(characterIds.filter((id) => typeof id === "string" && id))];
    if (cleaned.length === 0) delete next[key];
    else next[key] = cleaned;

    const timestamp = now();
    project.storyboardBoard = {
      ...project.storyboardBoard,
      sceneCast: next,
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/**
 * Declare WHERE one scene band is, as prompt words (#58).
 *
 * HASHED, so it takes the contract's refusal and not the cast's pass-through:
 * the setting is inside every panel's composed prompt in the band, and saving
 * it while one of those panels is sketching would drive that Run to a
 * permanent `diverged` and discard art the GPU had already produced. Refused
 * with the panels named, so the producer knows exactly what to wait for. Only
 * the BAND's panels count -- a panel sketching in scene 3 does not block a
 * setting on scene 1, because its prompt does not carry it.
 *
 * An empty or whitespace text clears the band rather than storing "", so the
 * absent-is-the-norm shape survives and an older build reads no field at all.
 */
/**
 * Record that a reviewed Scene Builder plan was adopted onto the board (#61).
 * The panels themselves are written through the public panel writers by
 * `scene-builder-adopt-server`; this marks the plan, so the studio can say
 * "adopted" and the reconciler can tell a planned session from an applied one.
 */
export async function markSceneBuilderShotPlanApplied(input: {
  projectId: string;
  sessionId: string;
  shotPlanId: string;
}): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((value) => value.id === input.projectId);
    if (!project) return null;
    const session = studioSession(project, input.sessionId);
    const plan = session?.shotPlan;
    if (!session || !plan || plan.id !== input.shotPlanId) {
      throw new SceneBuilderStudioRefusalError("Reviewed Scene Builder Shot plan not found.");
    }
    const timestamp = now();
    plan.appliedAt = timestamp;
    session.updatedAt = timestamp;
    project.sceneBuilderStudio!.activeSessionId = session.id;
    project.updatedAt = timestamp;
    await writeDb(db);
    return project;
  });
}

export async function setStoryboardSceneSetting(
  projectId: string,
  sceneNumber: number,
  text: string,
): Promise<
  | { outcome: "saved"; board: StoryboardBoardV1 }
  | { outcome: "missing"; board: null }
  | { outcome: "busy"; board: StoryboardBoardV1; renderingPanelIds: readonly string[] }
> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return { outcome: "missing", board: null };
    const board = project.storyboardBoard;

    const rendering = board.panels
      .filter((panel) => panel.sceneNumber === sceneNumber && panel.artRunId !== null)
      .map((panel) => panel.id);
    if (rendering.length) return { outcome: "busy", board, renderingPanelIds: rendering };

    const key = String(sceneNumber);
    const next = { ...(board.sceneSetting ?? {}) };
    const cleaned = text.trim().slice(0, STORYBOARD_SCENE_SETTING_MAX_CHARS).trim();
    if (!cleaned) delete next[key];
    else next[key] = cleaned;

    const timestamp = now();
    project.storyboardBoard = {
      ...board,
      ...(Object.keys(next).length ? { sceneSetting: next } : { sceneSetting: undefined }),
      updatedAt: timestamp,
    };
    if (project.storyboardBoard.sceneSetting === undefined) {
      /* Absent on disk, not `undefined` on disk: JSON drops it either way, but
       * an in-memory board compared by a test should look like a stored one. */
      const { sceneSetting: _dropped, ...rest } = project.storyboardBoard;
      project.storyboardBoard = rest as StoryboardBoardV1;
    }
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "saved", board: project.storyboardBoard };
  });
}

/** The animatic pointer's one writer. No busy refusal: it renders nothing and is in no snapshot. */
export async function setStoryboardAnimatic(
  projectId: string,
  animatic: StoryboardAnimaticV1,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return null;
    const timestamp = now();
    project.storyboardBoard = { ...project.storyboardBoard, animatic, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/**
 * THE SHEET'S TEXT (#110): merged field by field, a blank field deleted. No
 * busy check, because nothing here reaches a sketch or a render -- it is the
 * rail and the strip on the printed page and nothing else reads it.
 */
export async function setStoryboardSheet(
  projectId: string,
  patch: Partial<StoryboardSheetV1>,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const next: Record<string, string> = { ...(board.sheet ?? {}) } as Record<string, string>;
    for (const key of STORYBOARD_SHEET_FIELDS) {
      const value = patch[key];
      if (value === undefined) continue;
      const trimmed = value.trim();
      if (trimmed.length === 0) delete next[key];
      else next[key] = trimmed;
    }
    const timestamp = now();
    project.storyboardBoard = {
      ...board,
      sheet: Object.keys(next).length > 0 ? (next as StoryboardSheetV1) : null,
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/**
 * Approval refused: BLOCK findings are open and nobody acknowledged them.
 * Routes map this to 409 and return `openBlocks` so the artist can answer each.
 */
export class StoryboardBoardApprovalBlockedError extends Error {
  readonly code = "STORYBOARD_APPROVAL_BLOCKED";
  readonly openBlocks: readonly StoryboardBoardFinding[];
  readonly findings: readonly StoryboardBoardFinding[];
  constructor(openBlocks: readonly StoryboardBoardFinding[], findings: readonly StoryboardBoardFinding[]) {
    super(
      `This board has ${openBlocks.length} open problem${openBlocks.length === 1 ? "" : "s"} that stop approval: `
      + openBlocks.map((finding) => finding.message).join(" ")
      + " Fix them, or acknowledge each with a note saying why it is meant.",
    );
    this.name = "StoryboardBoardApprovalBlockedError";
    this.openBlocks = openBlocks;
    this.findings = findings;
  }
}

/** Refused before anything is read: an approval not given by the artist, or a recorded one missing its review binding. */
export class StoryboardApprovalAuthorityError extends Error {
  readonly code = "STORYBOARD_APPROVAL_AUTHORITY";
}

/**
 * Approve the board, or withdraw approval (#175; design §10.4, rules A1/A2).
 *
 * APPROVING binds the approval to what is approved: the board's content sha,
 * the findings the approver was shown, and the BLOCKs they answered with a
 * note. It is refused while any BLOCK finding is open and unacknowledged, with
 * the findings, so the refusal names what to fix. Both `approvedAt` (for its
 * existing readers) and `approval` are written; the store's write path clears
 * both on the board's next content edit.
 *
 * ONLY THE ARTIST WRITES AN APPROVAL (2026-11-23). The one writer of
 * `by: "autopilot"` was the one-shot lane, which approved boards nobody had
 * reviewed; it was retired with its route (`one-shot/route.ts` answers 410).
 * A stored autopilot approval still READS (`StoryboardBoardApprovalV1.by`,
 * `storyboardApprovalState`, the build panel's "approved by a one-shot run")
 * and is never rewritten. Any other `by` is refused here, before anything is
 * read, rather than recorded as the artist's: a caller that names itself as a
 * machine must not be relabelled as a person. Untyped callers (an .mjs or a
 * JSON body passed through) reach this too, so the narrowing is enforced and
 * not only typed. Acknowledging a BLOCK is the artist's as well (design §10.3
 * "May never").
 *
 * WITHDRAWING clears both fields. It never un-builds shots already built.
 */
export async function setStoryboardBoardApproval(
  projectId: string,
  approved: boolean,
  options: {
    /** Who approves: only ever the artist. Stored "autopilot" records are read, never written. */
    readonly by?: "artist";
    readonly acknowledge?: readonly StoryboardApprovalAcknowledgementInput[];
    /** Optional displayed-review CAS; legacy manual callers keep their current behavior. */
    readonly expectedContentSha256?: string;
    readonly expectedFindingsSha256?: string;
    readonly decisionSource?: { readonly actor: "human" | "agent"; readonly requestId: string; readonly userMessageId: string };
  } = {},
): Promise<StoryboardBoardV1 | null> {
  const requestedBy: unknown = options.by;
  if (requestedBy !== undefined && requestedBy !== "artist") {
    throw new StoryboardApprovalAuthorityError(
      "Only the artist approves a board; a one-shot run's approval is retired. Approve it in the board's build panel.",
    );
  }
  const by = "artist" as const;
  const acknowledge = options.acknowledge ?? [];
  const decisionSource = options.decisionSource;
  if (decisionSource && (!approved || !options.expectedContentSha256 || !options.expectedFindingsSha256
    || decisionSource.actor !== "human" && decisionSource.actor !== "agent"
    || typeof decisionSource.requestId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(decisionSource.requestId)
    || typeof decisionSource.userMessageId !== "string" || !decisionSource.userMessageId || decisionSource.userMessageId.length > 300)) {
    throw new StoryboardApprovalAuthorityError("Recorded Board approval needs its exact displayed source and actual conversation reviewer.");
  }
  /*
   * LIBRARY NAMES, AS THE BUILD PREVIEW THE APPROVER WAS SHOWN READ THEM. Only
   * W22 reads them and W22 never refuses, so the refusal set is unchanged; but
   * the record's findings sha is meant to bind "the findings the approver was
   * shown", and without them it bound a set nobody was shown (review
   * 2026-09-24). Read before the lock: the character library is its own store.
   */
  const libraryNames = approved ? (await listCharacters()).map((character) => character.name) : [];
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return null;
    if (options.expectedContentSha256 !== undefined && storyboardBoardContentSha256(project) !== options.expectedContentSha256) {
      throw new StoryboardBoardConflictError("The board changed after its displayed review. Review the current board before approving it.");
    }
    let assertFilmCurrent: (() => void) | undefined;
    if (approved && hasFilmBoardPanels(project.storyboardBoard)) {
      try { assertFilmCurrent = await (await import("./planning/film-board-projection-server")).prepareFilmBoardProjection(project); }
      catch (error) { throw new StoryboardBoardConflictError(error instanceof Error ? error.message : "The Film board cannot be verified."); }
    }
    const timestamp = now();
    let judged: readonly StoryboardBoardFinding[] | null = null;
    if (!approved) {
      project.storyboardBoard = {
        ...project.storyboardBoard,
        approvedAt: null,
        approval: null,
        updatedAt: timestamp,
      };
    } else {
      const filmErrors = filmBoardProjectErrors(project);
      if (filmErrors.length) throw new StoryboardBoardConflictError(filmErrors.map((entry) => entry.reason).join(" "));
      /* Every panel is sketched first (owner, 2026-12-08); no acknowledgement answers it. */
      const undrawn = storyboardUndrawnRefusal(project.storyboardBoard.panels, "approved");
      if (undrawn) throw new StoryboardBoardConflictError(undrawn);
      const findings = storyboardBoardFindingsNow(project, { libraryNames });
      if (options.expectedFindingsSha256 !== undefined && storyboardFindingsSnapshotSha256(findings) !== options.expectedFindingsSha256) {
        throw new StoryboardBoardConflictError("The board findings changed after review. Review the current findings before approving the board.");
      }
      judged = findings;
      const blocks = new Map(
        findings.filter((finding) => finding.severity === "block")
          .map((finding) => [storyboardFindingTarget(finding), finding] as const),
      );
      /*
       * Only acknowledgements that answer a BLOCK on this board are recorded,
       * each with what that finding observed as the artist read it, so the note
       * answers that finding and not a wider one on the same panel later.
       */
      const acknowledged = acknowledge
        .filter((ack) => ack.note.trim() && blocks.has(storyboardAcknowledgementTarget(ack)))
        .map((ack) => ({
          code: ack.code,
          panelId: ack.panelId,
          note: ack.note.trim(),
          observed: blocks.get(storyboardAcknowledgementTarget(ack))?.observed ?? null,
          by: "artist",
        }));
      const open = openStoryboardBlocks(findings, acknowledged);
      if (open.length > 0) {
        /* A refused approval is still a judgement of this content: it is recorded, and nothing is answered by it. */
        recordStoryboardBoardFindingsForProject(project, findings);
        throw new StoryboardBoardApprovalBlockedError(open, findings);
      }
      const contentSha256 = storyboardBoardContentSha256(project);
      if (!contentSha256) return null;
      project.storyboardBoard = {
        ...project.storyboardBoard,
        approvedAt: timestamp,
        approval: {
          at: timestamp,
          by,
          ...(decisionSource ? {decisionSource:{...decisionSource}} : {}),
          contentSha256,
          ...(hasFilmBoardPanels(project.storyboardBoard) ? { contentVersion: "film-board@1" as const } : {}),
          findingsSnapshotSha256: storyboardFindingsSnapshotSha256(findings),
          acknowledged,
        },
        updatedAt: timestamp,
      };
    }
    project.updatedAt = timestamp;
    await writeDb(db, assertFilmCurrent);
    /* The findings this approval was granted on, with the notes that answered them, as the snapshot for this content. */
    if (judged) recordStoryboardBoardFindingsForProject(project, judged);
    return project.storyboardBoard;
  });
}

/** The board's engine cannot draw on this machine; the message names the engine and what to choose instead. */
export class StoryboardSketchEngineHardwareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoryboardSketchEngineHardwareError";
  }
}

export async function updateStoryboardBoardStyleContract(
  projectId: string,
  contract: StoryboardStyleContractV1,
  /*
   * SAVED TOGETHER, because both are sketch-layer and both are HASHED: each
   * changes what every panel would render, so each needs the guard below and
   * both are edited from the same panel. Two mutators would mean two chances to
   * forget the guard.
   */
  fidelity?: StoryboardSketchFidelity,
  /* Same contract as `fidelity`: sketch-layer, hashed, edited on the same panel. */
  medium?: StoryboardSketchMedium,
  /** THE ENGINE (2026-09-04) rides under the same guard: it is inside every sketch's source token, so it cannot move while a panel sketches. */
  engine?: StoryboardSketchEngine,
  /** HOW FIGURES ARE DRAWN (#165): inside every sketch's composed prompt, so the same guard. */
  figures?: StoryboardSketchFigures,
  options?: {readonly filmStyleArtifactId:string;readonly confirm:readonly string[]},
): Promise<
  | { outcome: "saved"; board: StoryboardBoardV1 }
  | { outcome: "missing"; board: null }
  | { outcome: "busy"; board: StoryboardBoardV1; renderingPanelIds: readonly string[] }
> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return { outcome: "missing", board: null };
    const filmStyle=options ? await (await import("./planning/film-style-projection-server")).prepareFilmStyleProjection(project,options.filmStyleArtifactId,options.confirm) : null;
    if(filmStyle){contract=filmStyle.contract;fidelity=filmStyle.sketch.fidelity;medium=filmStyle.sketch.medium;engine=filmStyle.sketch.engine;figures=filmStyle.sketch.figures;}

    /*
     * A SPARK-ONLY ENGINE IS NOT CHOSEN OFF THE SPARK (#165): its weights exist
     * only there, so choosing it here would leave a board that cannot draw.
     * Re-saving the engine the board already has is not a choice, exactly as
     * with an LTX package pin; admission refuses that board by name instead.
     */
    if (engine && engine !== storyboardBoardSketchEngine(project.storyboardBoard)) {
      const hardwareRefusal = storyboardSketchEngineHardwareRefusal(engine, currentRuntimePolicy().id);
      if (hardwareRefusal) throw new StoryboardSketchEngineHardwareError(hardwareRefusal);
    }

    const rendering = project.storyboardBoard.panels
      .filter((panel) => panel.artRunId !== null)
      .map((panel) => panel.id);
    if (rendering.length) {
      return {
        outcome: "busy",
        board: project.storyboardBoard,
        renderingPanelIds: rendering,
      };
    }

    const timestamp = now();
    /*
     * Parsed on the way in, so what is STORED is already capped and trimmed.
     * `storyboardBoardStyleContract` parses again on the way out, and the two
     * must agree: a contract that changed shape between write and read would
     * compose differently at admission than at claim, which is the permanent
     * `diverged` this whole design is built to avoid.
     */
    const parsed = parseStoryboardStyleContract(contract);
    project.storyboardBoard = {
      ...project.storyboardBoard,
      styleContract: storyboardStyleContractIsEmpty(parsed) ? null : parsed,
      ...(fidelity ? { sketchFidelity: fidelity } : {}),
      /*
       * Stored only when chosen, so a board on the default carries NO field and
       * is byte-identical on disk to one written before the medium existed --
       * the same discipline `sketchFidelity` above uses, and the reason nothing
       * stored went stale when this shipped.
       */
      ...(medium ? { sketchMedium: medium } : {}),
      ...(engine ? { sketchEngine: engine } : {}),
      ...(figures ? { sketchFigures: figures } : {}),
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db,filmStyle?.assertCurrent);
    return { outcome: "saved", board: project.storyboardBoard };
  });
}

/**
 * THE ANCHOR (2026-09-04): the artist's own sheet panel, already written into
 * ComfyUI's input tree by the route and named by its hash, recorded on the
 * board. HASHED: the reference engine binds it into every sketch's source
 * token, so it takes the style contract's in-flight refusal. Null clears it.
 */
export async function setStoryboardSketchAnchor(
  projectId: string,
  anchor: StoryboardSketchAnchorV1 | null,
): Promise<
  | { outcome: "saved"; board: StoryboardBoardV1 }
  | { outcome: "missing"; board: null }
  | { outcome: "busy"; board: StoryboardBoardV1; renderingPanelIds: readonly string[] }
> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return { outcome: "missing", board: null };
    const rendering = project.storyboardBoard.panels.filter((panel) => panel.artRunId !== null).map((panel) => panel.id);
    if (rendering.length) return { outcome: "busy", board: project.storyboardBoard, renderingPanelIds: rendering };
    const parsed = anchor ? parseStoryboardSketchAnchor(anchor) : null;
    if (anchor && !parsed) throw new StoreRefusalError("The sketch anchor record is malformed.");
    const timestamp = now();
    project.storyboardBoard = { ...project.storyboardBoard, sketchAnchor: parsed, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "saved", board: project.storyboardBoard };
  });
}

/**
 * The three creative directions this board was offered, and which one was
 * confirmed (#80, pipeline stages 3-4).
 *
 * A SEPARATE MUTATOR FROM THE CONTRACT WRITER, deliberately. That one carries
 * the hashed sketch layer and refuses while a panel renders, because everything
 * it writes changes what every panel would draw. None of this does: candidates
 * are an offer and the confirmation is a record, so neither reaches a composed
 * prompt and neither can strand a run in flight. Folding them in would inherit
 * a `busy` refusal for writes that cannot conflict with anything.
 *
 * `confirmedCandidate` is the candidate's TITLE, because that is what the
 * producer saw and what the ledger row will read. It is not an id -- the brain
 * writes these, and a title is the only handle a producer can point at.
 */
export async function updateStoryboardBoardStyleCandidates(
  projectId: string,
  input: {
    readonly candidates?: readonly StoryboardStyleCandidate[];
    /** Pass a title to confirm a direction; pass null to withdraw it. */
    readonly confirmedCandidate?: string | null;
  },
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return null;

    const timestamp = now();
    const confirming = Object.hasOwn(input, "confirmedCandidate");
    /*
     * A NEW SET OF DIRECTIONS WITHDRAWS A CONFIRMATION IT NO LONGER CONTAINS.
     *
     * Caught on the live board: proposing again replaced the trio and left
     * `styleConfirmedCandidate: "Living Colour"` standing, a confirmation
     * naming a direction that is no longer offered anywhere. Nothing on screen
     * shows it -- the badge is drawn by matching a candidate's title, and none
     * matched -- so the board reported a confirmed direction that a producer
     * could neither see nor withdraw, and stage 4's gate would have read it as
     * settled.
     *
     * By TITLE, because that is what the confirmation stores and what the badge
     * compares. A re-proposal that happens to return the same title is the same
     * direction as far as every reader is concerned, so it survives -- which is
     * the common case here, since the brain names candidates after the catalog
     * looks they came from.
     *
     * Only when candidates are actually being replaced: a bare confirmation
     * write must not go looking at a list it was not given.
     */
    const replacing = input.candidates
      && project.storyboardBoard.styleConfirmedCandidate
      && !input.candidates.some(
        (candidate) => candidate.title === project.storyboardBoard?.styleConfirmedCandidate,
      );
    project.storyboardBoard = {
      ...project.storyboardBoard,
      ...(input.candidates ? { styleCandidates: input.candidates } : {}),
      ...(replacing ? { styleConfirmedCandidate: null, styleConfirmedAt: null } : {}),
      /*
       * Recorded the way `approvedAt` records the storyboard confirm: the click
       * that said go has to survive itself, or a later stage has no way to tell
       * a chosen direction from an untouched default.
       */
      ...(confirming
        ? {
          styleConfirmedCandidate: input.confirmedCandidate,
          styleConfirmedAt: input.confirmedCandidate ? timestamp : null,
        }
        : {}),
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

export async function updateStoryboardBoardTitle(
  projectId: string,
  title: string,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project?.storyboardBoard) return null;
    const timestamp = now();
    project.storyboardBoard = {
      ...project.storyboardBoard,
      title: title.trim().slice(0, STORYBOARD_MAX_TITLE_CHARS) || "Storyboard",
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

export interface AddStoryboardPanelInput {
  readonly beat: string;
  readonly sketchPrompt: string;
  /** The motion line (#110); blank means none. */
  readonly motion?: string;
  readonly sceneNumber?: number;
  readonly camera?: StoryboardCameraMoveId;
  readonly seed?: number;
  readonly holdSeconds?: number;
  readonly shotSize?: StoryboardShotSize;
  readonly subjectPlacement?: StoryboardSubjectPlacement;
  readonly subjectPosture?: StoryboardSubjectPosture;
  readonly castExcluded?: boolean;
}

export async function addStoryboardPanel(
  projectId: string,
  input: AddStoryboardPanelInput,
): Promise<StoryboardPanelV1 | null> {
  /*
   * VALIDATED IN THE WRITER, not only at the route.
   *
   * `validateStoryboardPanelInput` ran in the two panel ROUTES and nowhere
   * else, so every other caller -- the markdown importer, the board generator
   * -- reached the store unchecked. That was invisible while the importer wrote
   * SHOTS, because `makeShot` validated its own prompt text; routing the
   * importer through panels moved it onto the unguarded writer and a NUL in a
   * pasted document would have ridden into the composed prompt and into the
   * hashed source token.
   *
   * Put the rule in the writer and every caller gets it, which is the whole of
   * AGENTS.md 8a. The routes still validate first so they can answer 400 with a
   * producer-facing message; this is the backstop, and it throws.
   */
  const invalid = validateStoryboardPanelInput(input, { require: true });
  if (invalid) throw new StoryboardBoardConflictError(invalid);

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    if (board.panels.length >= STORYBOARD_MAX_PANELS) {
      throw new StoryboardBoardConflictError(
        `A board holds at most ${STORYBOARD_MAX_PANELS} panels. Split the piece into more boards.`,
      );
    }
    const timestamp = now();
    const panel: StoryboardPanelV1 = {
      id: randomUUID(),
      // Dense and 0-based: `storyboardPanelCaption` renders `order + 1`, so a
      // gap here would show as a gap in the producer's numbering.
      order: board.panels.length,
      sceneNumber:
        typeof input.sceneNumber === "number" && Number.isInteger(input.sceneNumber) && input.sceneNumber >= 1
          ? input.sceneNumber
          : 1,
      beat: input.beat.trim(),
      sketchPrompt: input.sketchPrompt.trim(),
      ...(typeof input.motion === "string" && input.motion.trim().length > 0 ? { motion: input.motion.trim() } : {}),
      seed: typeof input.seed === "number" && Number.isInteger(input.seed) ? input.seed : randomSeed(),
      camera: input.camera ?? "static",
      /*
       * Written ONLY when given, so an unset hold stays absent rather than
       * being frozen at today's default. `storyboardPanelHoldSeconds` supplies
       * the default at read time, which means changing it later moves every
       * panel that never had an opinion -- and does not touch one that did.
       */
      ...(typeof input.holdSeconds === "number" ? { holdSeconds: input.holdSeconds } : {}),
      ...(input.shotSize && input.shotSize !== "unset" ? { shotSize: input.shotSize } : {}),
      /*
       * "unset" is stored as ABSENT, not as the string, so a panel that made no
       * choice is byte-identical on disk to one written before the axis
       * existed. That is what keeps every stored digest still valid.
       */
      ...(input.subjectPlacement && input.subjectPlacement !== "unset"
        ? { subjectPlacement: input.subjectPlacement } : {}),
      ...(input.subjectPosture && input.subjectPosture !== "unset"
        ? { subjectPosture: input.subjectPosture } : {}),
      /* Stored only when true, so a panel that casts normally is byte-identical
       * on disk to one written before this existed. */
      ...(input.castExcluded ? { castExcluded: true as const } : {}),
      subjectArrows: [],
      art: null,
      artRunId: null,
      lastRunId: null,
      renderError: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    project.storyboardBoard = {
      ...board,
      panels: [...board.panels, panel],
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db);
    return panel;
  });
}

export interface StoryboardPanelPatch {
  readonly castExcluded?: boolean;
  readonly beat?: string;
  readonly sketchPrompt?: string;
  /** The motion line (#110); an empty string clears it. */
  readonly motion?: string;
  readonly sceneNumber?: number;
  readonly camera?: StoryboardCameraMoveId;
  readonly seed?: number;
  readonly subjectArrows?: readonly StoryboardSubjectArrowV1[];
  readonly holdSeconds?: number;
  readonly shotSize?: StoryboardShotSize;
  readonly subjectPlacement?: StoryboardSubjectPlacement;
  readonly subjectPosture?: StoryboardSubjectPosture;
  /** What the camera ends on (§8bo); an empty string clears it, like `motion`. */
  readonly cameraDestination?: string;
}

export interface StoryboardPanelUpdateOptions {
  /**
   * A check of the panel AS STORED, run under the store lock just before the
   * write, with no await between them. A reason refuses the write with
   * `StoryboardBoardConflictError` and nothing is written.
   *
   * Exists for the Director's accepted panel changes (#156): the artist accepts
   * a change against the words they were shown, so an edit that landed in
   * between must refuse the write rather than be overwritten, and a check made
   * before taking the lock could be beaten by a write already queued for it.
   */
  readonly precondition?: (panel: StoryboardPanelV1) => string | null;
}

/* The panel fields a person edits; a change to any of them on a planned panel is recorded in `plan.artistEdits`. */
const STORYBOARD_PANEL_ARTIST_FIELDS = [
  "beat", "sketchPrompt", "sceneNumber", "camera", "seed", "holdSeconds", "subjectArrows", "shotSize",
  "subjectPlacement", "subjectPosture", "castExcluded", "motion", "cameraDestination",
] as const;

/**
 * Set or clear one cast person's outfit for this film (`Project.filmOutfits`). A JSON field the still step reads when it
 * composes a still's words for the artist to review; it changes no accepted direction, Run or receipt, so no render
 * fence applies. The route validates who and what; this writes under the store lock.
 */
export async function setFilmOutfit(
  projectId: string,
  characterId: string,
  outfit: { readonly text: string; readonly source: import("./types").FilmOutfitV1["source"] } | null,
  /* One place of the film (`Project.filmPlaceOutfits`); absent or null, the film-wide outfit. */
  placeId: string | null = null,
): Promise<Project | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    if (!project) return null;
    const timestamp = now();
    const written = outfit ? { version: 1 as const, text: outfit.text, source: outfit.source, updatedAt: timestamp } : null;
    if (placeId) {
      const all = { ...(project.filmPlaceOutfits ?? {}) }, mine = { ...(all[characterId] ?? {}) };
      if (written) mine[placeId] = written; else delete mine[placeId];
      if (Object.keys(mine).length) all[characterId] = mine; else delete all[characterId];
      project.filmPlaceOutfits = all;
    } else {
      const next = { ...(project.filmOutfits ?? {}) };
      if (written) next[characterId] = written; else delete next[characterId];
      project.filmOutfits = next;
    }
    project.updatedAt = timestamp;
    await writeDb(db);
    return project;
  });
}

type FilmOutfitPreview = import("./types").FilmOutfitPreviewV1;
type FilmOutfitPreviewSlot = { readonly characterId: string; readonly placeId: string; readonly previewId: string };
function filmOutfitPreviewAt(project: Project, slot: FilmOutfitPreviewSlot): FilmOutfitPreview | null {
  const preview = project.filmOutfitPreviews?.[slot.characterId]?.[slot.placeId] ?? null;
  return preview && preview.id === slot.previewId ? preview : null;
}
function writeFilmOutfitPreview(project: Project, preview: FilmOutfitPreview): void {
  const all = { ...(project.filmOutfitPreviews ?? {}) };
  all[preview.characterId] = { ...(all[preview.characterId] ?? {}), [preview.placeId]: preview };
  project.filmOutfitPreviews = all;
}

/**
 * AN OUTFIT PREVIEW TAKES ITS PLACE'S SLOT under the Run that draws it (`FilmOutfitPreviewV1`). The newest preview for a
 * person at a place replaces the one before; admission refuses while one is still drawing, so a Run in flight is never
 * replaced. Writes nothing a shot, a still direction or a receipt reads.
 */
export async function claimFilmOutfitPreview(projectId: string, input: {
  readonly id: string; readonly characterId: string; readonly placeId: string; readonly text: string; readonly words: string;
  readonly sourceSha256: string; readonly runId: string;
}): Promise<{ readonly outcome: "claimed" | "already-owned" | "busy" | "missing"; readonly preview: FilmOutfitPreview | null }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    if (!project) return { outcome: "missing", preview: null };
    const existing = project.filmOutfitPreviews?.[input.characterId]?.[input.placeId] ?? null;
    if (existing?.id === input.id) return existing.runId === input.runId ? { outcome: "already-owned", preview: existing } : { outcome: "busy", preview: existing };
    const timestamp = now();
    const preview: FilmOutfitPreview = { version: 1, id: input.id, characterId: input.characterId, placeId: input.placeId, text: input.text,
      words: input.words, sourceSha256: input.sourceSha256, runId: input.runId, image: null, imageSha256: null, imageByteLength: null,
      error: null, createdAt: timestamp, updatedAt: timestamp };
    writeFilmOutfitPreview(project, preview);
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "claimed", preview };
  });
}

/** The worker's check that this Run still owns its preview: never a write. */
export async function readFilmOutfitPreviewOwner(projectId: string, slot: FilmOutfitPreviewSlot, runId: string, sourceSha256: string):
  Promise<"already-owned" | "diverged" | "missing"> {
  const project = (await readDb()).projects.find((candidate) => candidate.id === projectId);
  const preview = project ? filmOutfitPreviewAt(project, slot) : null;
  if (!preview) return "missing";
  return preview.runId === runId && preview.sourceSha256 === sourceSha256 ? "already-owned" : "diverged";
}

/** Lands the drawn picture on the preview that owns it, with the bytes its receipt recorded. */
export async function adoptFilmOutfitPreview(projectId: string, slot: FilmOutfitPreviewSlot, runId: string, sourceSha256: string,
  output: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number }, assertLive?: () => void):
  Promise<{ readonly outcome: "adopted" | "already-adopted" | "stale" | "diverged" | "missing" }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const preview = project ? filmOutfitPreviewAt(project, slot) : null;
    if (!project || !preview) return { outcome: "missing" };
    if (preview.runId !== runId) return { outcome: "stale" };
    if (preview.sourceSha256 !== sourceSha256) return { outcome: "diverged" };
    if (preview.image && preview.imageSha256 === output.sha256) return { outcome: "already-adopted" };
    assertLive?.();
    const timestamp = now();
    writeFilmOutfitPreview(project, { ...preview, image: { ...output.ref }, imageSha256: output.sha256, imageByteLength: output.byteLength, error: null, updatedAt: timestamp });
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "adopted" };
  });
}

/** A preview that could not be drawn says why; a newer preview in its slot is left alone. */
export async function failFilmOutfitPreview(projectId: string, slot: FilmOutfitPreviewSlot, runId: string, reason: string, assertLive?: () => void):
  Promise<{ readonly outcome: "failed" | "already-failed" | "stale" | "missing"; readonly preview: FilmOutfitPreview | null }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    const preview = project ? filmOutfitPreviewAt(project, slot) : null;
    if (!project || !preview) return { outcome: "missing", preview: null };
    if (preview.runId !== runId) return { outcome: "stale", preview };
    if (preview.error) return { outcome: "already-failed", preview };
    assertLive?.();
    const failed = { ...preview, error: reason.slice(0, 600), updatedAt: now() };
    writeFilmOutfitPreview(project, failed);
    project.updatedAt = failed.updatedAt;
    await writeDb(db);
    return { outcome: "failed", preview: failed };
  });
}

export async function updateStoryboardPanel(
  projectId: string,
  panelId: string,
  patch: StoryboardPanelPatch,
  options: StoryboardPanelUpdateOptions = {},
): Promise<StoryboardPanelV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const existing = findBoardPanel(project, panelId);
    if (!existing) return null;
    /*
     * THE SCOPED ACTIVE-JOB CHECK, AND NOTHING MORE.
     *
     * AGENTS.md section 2: "A source mutation is not a destructive one. Editing
     * a shot, character, item or location takes the SCOPED active-job check
     * only. The global mutex, ComfyUI queue probe and watcher renewal belong to
     * deletion, which frees real memory. Conflating them froze every edit route
     * for the duration of any render."
     *
     * So this refuses only while THIS panel's own Run owns it. A render of some
     * other panel, or of a shot, is none of this panel's business.
     */
    if (existing.artRunId !== null) {
      throw new StoryboardBoardConflictError(
        "This panel is being sketched right now. Wait for that Run to finish before editing it.",
      );
    }
    const refusal = options.precondition?.(existing) ?? null;
    if (refusal) throw new StoryboardBoardConflictError(refusal);
    const timestamp = now();
    const updated = withPanelReplaced(project, panelId, (panel) => {
      const next = {
        ...panel,
        ...(patch.beat !== undefined ? { beat: patch.beat.trim() } : {}),
        ...(patch.sketchPrompt !== undefined ? { sketchPrompt: patch.sketchPrompt.trim() } : {}),
        ...(patch.sceneNumber !== undefined ? { sceneNumber: patch.sceneNumber } : {}),
        ...(patch.camera !== undefined ? { camera: patch.camera } : {}),
        ...(patch.seed !== undefined ? { seed: patch.seed } : {}),
        ...(patch.holdSeconds !== undefined ? { holdSeconds: patch.holdSeconds } : {}),
        ...(patch.subjectArrows !== undefined ? { subjectArrows: patch.subjectArrows } : {}),
        updatedAt: timestamp,
      };
      /*
       * "unset" IS ABSENT, AND THIS WRITER DID NOT KNOW THAT.
       *
       * `addStoryboardPanel` filters `!== "unset"` on all three picture axes so
       * a panel that made no choice is byte-identical on disk to one written
       * before the axis existed. This writer spread `patch.shotSize` straight
       * through, so it stored the literal string -- and the panel editor sends
       * all three on EVERY save, defaulting to "unset". So any panel a producer
       * had ever opened and saved carried `shotSize: "unset"`.
       *
       * That string is TRUTHY, which killed the one thing that depended on the
       * key being absent: `!panel.shotSize` in `storyboard-shot-plan.ts` is the
       * gate for the prose fallback behind `cast-staged-too-wide`. So opening a
       * panel and pressing save silently disabled the 46px warning for it, on a
       * board whose staging did say "wide". Two writers of one rule, and the
       * copy without the rule was the one the UI used (AGENTS.md 8a).
       *
       * DELETED rather than skipped, because these are also how a producer
       * CLEARS an axis: skipping would leave the old value in place and make
       * "unset" the one choice the editor could not apply.
       */
      if (patch.shotSize !== undefined) {
        if (!patch.shotSize || patch.shotSize === "unset") delete next.shotSize;
        else next.shotSize = patch.shotSize;
      }
      if (patch.subjectPlacement !== undefined) {
        if (!patch.subjectPlacement || patch.subjectPlacement === "unset") delete next.subjectPlacement;
        else next.subjectPlacement = patch.subjectPlacement;
      }
      if (patch.subjectPosture !== undefined) {
        if (!patch.subjectPosture || patch.subjectPosture === "unset") delete next.subjectPosture;
        else next.subjectPosture = patch.subjectPosture;
      }
      /* DELETED when false, for the same reason "unset" is: absent is the norm,
       * and a stored `false` would be a second way to say the same thing. */
      if (patch.castExcluded !== undefined) {
        if (patch.castExcluded) next.castExcluded = true;
        else delete next.castExcluded;
      }
      if (patch.motion !== undefined) {
        /* Blank clears: the sheet's motion column is optional per panel. */
        const motion = patch.motion.trim();
        if (motion.length === 0) delete next.motion;
        else next.motion = motion;
      }
      /*
       * THE CAMERA DESTINATION WAS DECLARED, VALIDATED, WRITTEN BY THE DP AND
       * NEVER STORED (wire-through audit 2026-09-22). This writer copies fields
       * by name, so a key added to the type, the validator, the DP and the
       * composer arrived here and fell on the floor: the DP reported the
       * destination as applied (reading it back off a panel that never had it),
       * the route returned 200, and the shot plan composed the generic phrase
       * §8an measured collapsing. Same shape as the speed slot and the bridge's
       * end image — every unit test green, the caller never supplying the
       * value. Held by tests/camera-destination-reaches-the-clip-text.test.mjs.
       * Blank clears, like the motion line; the contract and the DP validate.
       */
      if (patch.cameraDestination !== undefined) {
        const destination = patch.cameraDestination.trim();
        if (destination.length === 0) delete next.cameraDestination;
        else next.cameraDestination = destination;
      }
      /*
       * A PLANNED PANEL REMEMBERS WHAT A PERSON CHANGED ON IT (design §7.4, R7).
       * The words' hash says whether the words are still the composer's; it
       * says nothing about an arrow, a motion line or a hold, and a recompose
       * compared only the words, so it replaced those silently (review
       * 2026-09-24). Stamped here, by the store, from what actually changed:
       * a browser never writes `plan`.
       */
      if (panel.plan) {
        const changed = STORYBOARD_PANEL_ARTIST_FIELDS.filter((field) =>
          JSON.stringify((panel as unknown as Record<string, unknown>)[field] ?? null)
            !== JSON.stringify((next as unknown as Record<string, unknown>)[field] ?? null));
        if (changed.length > 0) {
          next.plan = { ...panel.plan, artistEdits: [...new Set([...(panel.plan.artistEdits ?? []), ...changed])].sort() };
        }
      }
      return next;
    });
    if (!updated) return null;
    /*
     * Renumbering the last panel out of a scene empties that band. Pruning here
     * matters because the framing advisory now tells a producer to "move the
     * panel to a scene with nobody in it": without this the vacated band stays,
     * and moving anything back into that number re-casts a panel nobody cast.
     */
    const board = project.storyboardBoard;
    if (board) {
      const pruned = prunedSceneCast(board, board.panels);
      const prunedSetting = prunedSceneSetting(board, board.panels);
      if (pruned !== board.sceneCast || prunedSetting !== board.sceneSetting) {
        project.storyboardBoard = { ...board, sceneCast: pruned, sceneSetting: prunedSetting };
      }
    }
    await writeDb(db);
    return updated;
  });
}

export async function reorderStoryboardPanels(
  projectId: string,
  orderedIds: readonly string[],
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    setBoardPanelOrder(project, orderedIds, now());
    await writeDb(db);
    return project.storyboardBoard!;
  });
}

export async function deleteStoryboardPanel(
  projectId: string,
  panelId: string,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const existing = findBoardPanel(project, panelId);
    if (!existing) return null;
    if (existing.artRunId !== null) {
      throw new StoryboardBoardConflictError(
        "This panel is being sketched right now. Stop or finish that Run before deleting it.",
      );
    }
    const timestamp = now();
    // Re-densify: order is what the caption prints, so a hole would renumber
    // every later panel in the producer's view without their asking.
    const panels = board.panels
      .filter((panel) => panel.id !== panelId)
      .map((panel, index) => (panel.order === index ? panel : { ...panel, order: index, updatedAt: timestamp }));
    project.storyboardBoard = {
      ...board,
      panels,
      /* Deleting the last panel of a scene empties that band; see prunedSceneCast. */
      sceneCast: prunedSceneCast(board, panels),
      sceneSetting: prunedSceneSetting(board, panels),
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

function withoutArtistEdits(plan: StoryboardPanelPlanV1): StoryboardPanelPlanV1 {
  const { artistEdits: _artistEdits, ...rest } = plan;
  return rest;
}

/* A plan compared by content, whatever order its keys were written in. */
function planKey(plan: StoryboardPanelPlanV1 | undefined): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
    }
    return value;
  };
  return JSON.stringify(canonical(plan ?? null));
}

/** Everything a panel's drawing and its built shot are made from, besides the plan (which is outside every hash). */
function sameStoryboardComposition(a: StoryboardPanelV1, b: StoryboardPanelV1): boolean {
  return a.beat === b.beat && a.sketchPrompt === b.sketchPrompt && (a.motion ?? "") === (b.motion ?? "")
    && a.seed === b.seed && a.camera === b.camera && a.holdSeconds === b.holdSeconds
    && (a.shotSize ?? "unset") === (b.shotSize ?? "unset")
    && (a.subjectPlacement ?? "unset") === (b.subjectPlacement ?? "unset")
    && (a.subjectPosture ?? "unset") === (b.subjectPosture ?? "unset")
    && (a.castExcluded === true) === (b.castExcluded === true)
    && (a.subjectArrows ?? []).length === 0;
}

export interface ReplaceStoryboardSectionPanelInput extends AddStoryboardPanelInput {
  /** Exact frame/source/dialogue metadata; current accepted authority is checked inside the store lock. */
  readonly film?: FilmPanelMetadataV1;
  /** What the Director composed this panel from (design §7.4); written only here. */
  readonly plan?: StoryboardPanelPlanV1;
}

export interface ReplaceStoryboardSectionOptions {
  /** Internal Film scene-plan projection; clearing only, checked again under the project lock. */
  readonly filmScenePlanArtifactId?: string;
  /**
   * Panels in the scene that a PERSON wrote or edited -- made by hand, or
   * planned and then edited so their words no longer hash to the composer's
   * (R7) -- which the caller has confirmed, one by one, may be replaced.
   * Anything the artist wrote and did not confirm refuses the whole write.
   */
  readonly replaceArtistPanelIds?: readonly string[];
  /**
   * THE ARTIST'S REARRANGED PLAN (spec P2): a Film panel recomposed because its shot moved or its hold changed keeps
   * its drawing. The sketch's own source hash says whether it still matches (a moved shot's words and seed do not
   * change), and a stale one reads "redraw" on the board; nothing is cleared. Only the plan-draft accept sets it.
   */
  readonly keepFilmDrawings?: boolean;
}

/**
 * REPLACE ONE SCENE'S PANELS, ALL OR NOTHING (design §7.4, F12).
 *
 * A Director section is written as a unit: every panel of `sceneNumber` goes,
 * the new panels take their place in board order, and the order is
 * re-densified -- except that a planned slot keeps its panel's id (and, when
 * nothing it is drawn from changed, the panel whole), and a write that would
 * change nothing writes nothing. ONE `withLock`, ONE `writeDb`: until now a section could only
 * be written as a run of adds, deletes and reorders, each locking and writing
 * on its own, so a failure half way left a scene with some of its panels --
 * the shape the board generator shipped when it dropped scenes at warnings:0.
 * Here every panel is validated before the lock is taken and every refusal is
 * decided before anything is replaced, so a refusal writes nothing.
 *
 * REFUSES, with `StoryboardBoardConflictError`, when:
 *   - the board moved since the caller read it (`expectedUpdatedAt`, the
 *     board's `updatedAt`): a plan composed against an older board must not
 *     land on a newer one;
 *   - any panel of the scene is being sketched (`artRunId`): the same scoped
 *     active-run check a single panel edit or delete takes, applied to every
 *     panel the write would remove;
 *   - a panel of the scene is the artist's and was not confirmed (see
 *     `replaceArtistPanelIds`);
 *   - a panel the write removes has a built shot, unconfirmed (the same list);
 *   - a new panel is invalid, names another scene, carries a plan that is not
 *     one, or a plan whose `composedSha256` is not the sha of its own words --
 *     which would make a freshly composed panel read as hand-edited;
 *   - the board would exceed its panel cap.
 *
 * The approval reset needs nothing here: it lives in `writeDb` (#175), so a
 * replaced section clears an approval like any other content edit.
 */
export async function replaceStoryboardSection(
  projectId: string,
  sceneNumber: number,
  suppliedPanels: readonly ReplaceStoryboardSectionPanelInput[],
  expectedUpdatedAt: string,
  options: ReplaceStoryboardSectionOptions = {},
): Promise<StoryboardBoardV1 | null> {
  // Film input is snapshotted before the first await; caller mutation cannot change verified words later.
  const film = suppliedPanels.some((panel) => panel?.film !== undefined || panel?.plan?.timing === "frames");
  const panels = film ? structuredClone(Array.from(suppliedPanels)) : suppliedPanels;
  if (!Number.isInteger(sceneNumber) || sceneNumber < 1) {
    throw new StoryboardBoardConflictError("Scene number must be a whole number of 1 or more.");
  }
  panels.forEach((input, index) => {
    const invalid = validateStoryboardPanelInput(input, { require: true });
    if (invalid) throw new StoryboardBoardConflictError(`Panel ${index + 1} of the section: ${invalid}`);
    if (input.sceneNumber !== undefined && input.sceneNumber !== sceneNumber) {
      throw new StoryboardBoardConflictError(`Panel ${index + 1} of the section names scene ${input.sceneNumber}, not ${sceneNumber}.`);
    }
    if (input.plan !== undefined) {
      if (!parseStoryboardPanelPlan(input.plan)) {
        throw new StoryboardBoardConflictError(`Panel ${index + 1} of the section carries a plan that is not a valid plan.`);
      }
      if (input.plan.composedSha256 !== sha256Hex(input.film ? input.sketchPrompt : input.sketchPrompt.trim())) {
        throw new StoryboardBoardConflictError(
          `Panel ${index + 1} of the section: its plan's composedSha256 is not the sha of its words, so it would read as edited by hand.`,
        );
      }
    }
  });

  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    if (board.updatedAt !== expectedUpdatedAt) {
      throw new StoryboardBoardConflictError(
        "The board changed since this section was composed. Read it again and recompose the section.",
      );
    }
    let assertFilmCurrent: (() => void) | undefined;
    if (options.filmScenePlanArtifactId) {
      if (panels.length) throw new StoryboardBoardConflictError("A Film scene removal cannot supply replacement panels.");
      assertFilmCurrent = await (await import("./planning/film-scenes-projection-server")).prepareFilmSceneRemoval(project, options.filmScenePlanArtifactId, sceneNumber);
      assertFilmCurrent();
    }
    if (film) {
      // Validate actual incoming panel values with the full recorded reader while this project is locked.
      const candidates = panels.map((input, at) => ({ ...input, id: `incoming-${at}`, order: at, sceneNumber,
        subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "" })) as StoryboardPanelV1[];
      try { assertFilmCurrent = await (await import("./planning/film-board-projection-server")).prepareFilmSectionProjection(project, sceneNumber, candidates); }
      catch (error) { throw new StoryboardBoardConflictError(error instanceof Error ? error.message : "The Film section cannot be verified."); }
    }
    const outgoing = board.panels.filter((panel) => panel.sceneNumber === sceneNumber);
    const timestamp = now();
    /*
     * A SLOT KEEPS ITS PANEL (review 2026-09-24). Replacing every panel with a
     * new id discarded every sketch in the scene when one beat changed, and cut
     * the built shots loose from their panels, so a rebuild doubled them. A
     * planned panel of the same slot now keeps its id: whole, with its drawing,
     * when a person has not touched it and nothing it is drawn from changed; as
     * a fresh composition of the same id otherwise, so its built shot still
     * finds it and the refresh brings the shot to the new words.
     */
    const priorBySlot = new Map<number, StoryboardPanelV1>();
    for (const panel of outgoing) if (panel.plan && !priorBySlot.has(panel.plan.slot)) priorBySlot.set(panel.plan.slot, panel);
    /*
     * A FILM SHOT KEEPS ITS PANEL WHEREVER IT MOVES (spec P2). A Film panel is first the panel of the same plan shot id,
     * then of the same slot. Until a shot list stores its ids, an id IS its slot (derived from it), so this is the slot
     * rule exactly; once the artist moves a shot, its panel (and the Shot built from it) follows the shot, not the slot.
     */
    const priorByShot = new Map<string, StoryboardPanelV1>();
    for (const panel of outgoing) { const shotId = parseFilmPanelMetadata(panel.film)?.shotId; if (shotId && !priorByShot.has(shotId)) priorByShot.set(shotId, panel); }
    const claimed = new Set<string>();
    const priorFor = (fresh: StoryboardPanelV1): StoryboardPanelV1 | undefined => {
      const byShot = fresh.film ? priorByShot.get(fresh.film.shotId) : undefined;
      const prior = byShot && !claimed.has(byShot.id) ? byShot : fresh.plan ? priorBySlot.get(fresh.plan.slot) : undefined;
      if (!prior || claimed.has(prior.id)) return undefined;
      claimed.add(prior.id);
      return prior;
    };
    const keptWhole = new Set<string>();
    const incoming: StoryboardPanelV1[] = panels.map((input) => {
      const fresh: StoryboardPanelV1 = {
        id: randomUUID(),
        order: 0,
        sceneNumber,
        beat: input.film ? input.beat : input.beat.trim(),
        sketchPrompt: input.film ? input.sketchPrompt : input.sketchPrompt.trim(),
        ...(typeof input.motion === "string" && (input.film ? input.motion.length > 0 : input.motion.trim().length > 0)
          ? { motion: input.film ? input.motion : input.motion.trim() } : {}),
        seed: typeof input.seed === "number" && Number.isInteger(input.seed) ? input.seed : randomSeed(),
        camera: input.camera ?? "static",
        /* Stored as given: a planned hold is bars x bar length, exact (design §5.7). */
        ...(typeof input.holdSeconds === "number" ? { holdSeconds: input.holdSeconds } : {}),
        /* "unset" and false stay ABSENT, exactly as `addStoryboardPanel` stores them. */
        ...(input.shotSize && input.shotSize !== "unset" ? { shotSize: input.shotSize } : {}),
        ...(input.subjectPlacement && input.subjectPlacement !== "unset" ? { subjectPlacement: input.subjectPlacement } : {}),
        ...(input.subjectPosture && input.subjectPosture !== "unset" ? { subjectPosture: input.subjectPosture } : {}),
        ...(input.castExcluded ? { castExcluded: true as const } : {}),
        /* A fresh composition: nobody has edited it yet, whatever the caller's object carried. */
        ...(input.plan ? { plan: withoutArtistEdits(input.plan) } : {}),
        ...(input.film ? { film: input.film } : {}),
        subjectArrows: [],
        art: null,
        artRunId: null,
        lastRunId: null,
        renderError: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      const prior = fresh.plan ? priorFor(fresh) : undefined;
      if (!prior) return fresh;
      if (!storyboardPanelArtistTouched(prior) && sameStoryboardComposition(prior, fresh)) {
        keptWhole.add(prior.id);
        return planKey(prior.plan) === planKey(fresh.plan) && JSON.stringify(prior.film) === JSON.stringify(fresh.film) ? prior
          : { ...prior, plan: fresh.plan, ...(fresh.film ? { film: fresh.film } : { film: undefined }), updatedAt: timestamp };
      }
      return { ...fresh, id: prior.id, createdAt: prior.createdAt,
        ...(options.keepFilmDrawings && fresh.film && prior.art ? { art: prior.art, lastRunId: prior.lastRunId } : {}) };
    });
    const kept = new Set(incoming.map((panel) => panel.id));
    const reused = new Map(outgoing.filter((panel) => kept.has(panel.id)).map((panel) => [panel.id, panel]));
    /* The write replaces or removes every outgoing panel except the slots kept whole. */
    const touched = outgoing.filter((panel) => !keptWhole.has(panel.id));
    const busy = touched.filter((panel) => panel.artRunId !== null);
    if (busy.length > 0) {
      throw new StoryboardBoardConflictError(
        `${busy.length === 1 ? "A panel" : `${busy.length} panels`} of scene ${sceneNumber} ${busy.length === 1 ? "is" : "are"} being sketched right now. `
        + "Wait for those Runs to finish before replacing the section.",
      );
    }
    const confirmed = new Set(options.replaceArtistPanelIds ?? []);
    const artists = touched.filter((panel) => (!panel.plan || storyboardPanelArtistTouched(panel)) && !confirmed.has(panel.id));
    if (artists.length > 0) {
      throw new StoryboardBoardConflictError(
        `${artists.length} panel${artists.length === 1 ? "" : "s"} of scene ${sceneNumber} ${artists.length === 1 ? "was" : "were"} written or edited by hand `
        + `(${artists.map((panel) => `panel ${panel.order + 1}`).join(", ")}). Confirm each one before the section replaces it.`,
      );
    }
    /*
     * A PANEL WITH A BUILT SHOT IS NOT REMOVED UNCONFIRMED. Its shot (and any
     * still or clip on it) would be left pointing at nothing and a rebuild would
     * add another (review 2026-09-24); the artist confirms it, knowing the shot
     * stays in the project, unplanned, for them to keep or delete.
     */
    const built = new Set(project.shots.map((shot) => shot.storyboardPanelId).filter((id): id is string => typeof id === "string"));
    const orphaning = outgoing.filter((panel) => !reused.has(panel.id) && built.has(panel.id) && !confirmed.has(panel.id));
    if (orphaning.length > 0) {
      throw new StoryboardBoardConflictError(
        `${orphaning.length} panel${orphaning.length === 1 ? "" : "s"} of scene ${sceneNumber} that this write removes ${orphaning.length === 1 ? "has" : "have"} a built shot `
        + `(${orphaning.map((panel) => `panel ${panel.order + 1}`).join(", ")}). Confirm each one: its shot stays in the project without a panel.`,
      );
    }
    /* Nothing would change: no write, so an approval of this board stands. (A Film section also checks its place below.) */
    const unchanged = touched.length === 0 && incoming.length === outgoing.length
      && incoming.every((panel) => reused.get(panel.id) === panel);
    if (unchanged && !film) {
      assertFilmCurrent?.();
      return board;
    }
    const remaining = board.panels.length - outgoing.length;
    if (remaining + panels.length > STORYBOARD_MAX_PANELS) {
      throw new StoryboardBoardConflictError(
        `A board holds at most ${STORYBOARD_MAX_PANELS} panels. Split the piece into more boards.`,
      );
    }
    /*
     * WHERE THE SECTION GOES: where its first panel was; with none, before the
     * first panel of a later scene; with none of those, at the end. Scenes are
     * grouping, not position, so this keeps a board's scenes in the order they
     * were in rather than moving a replaced section to the bottom.
     *
     * A FILM SECTION GOES WHERE THE PLAN PUTS IT (spec §9.4, P1): its band is
     * its story unit's number, so it goes before the first panel of a later
     * unit wherever it stood before. Film approval refuses panels off the
     * plan's order, so re-projecting a section mends one a hand reorder moved,
     * and a section that is already in place writes nothing, as above.
     */
    const ordered = [...board.panels].sort((a, b) => a.order - b.order);
    const firstOutgoing = ordered.findIndex((panel) => panel.sceneNumber === sceneNumber);
    const others = ordered.filter((panel) => panel.sceneNumber !== sceneNumber);
    let at = others.length;
    if (firstOutgoing >= 0 && !film) at = ordered.slice(0, firstOutgoing).filter((panel) => panel.sceneNumber !== sceneNumber).length;
    else {
      const later = others.findIndex((panel) => panel.sceneNumber > sceneNumber);
      if (later >= 0) at = later;
    }
    const next = [...others.slice(0, at), ...incoming, ...others.slice(at)]
      .map((panel, index) => (panel.order === index && !incoming.includes(panel) ? panel : { ...panel, order: index, ...(incoming.includes(panel) ? {} : { updatedAt: timestamp }) }));
    if (unchanged && next.every((panel, index) => ordered[index]?.id === panel.id && panel.order === ordered[index].order)) {
      assertFilmCurrent?.();
      return board;
    }
    project.storyboardBoard = {
      ...board,
      panels: next,
      /* An emptied scene loses its band; see prunedSceneCast. */
      sceneCast: prunedSceneCast(board, next),
      sceneSetting: prunedSceneSetting(board, next),
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db, assertFilmCurrent);
    /* A Director write is a new board: what the checks find on it is recorded now, not at the next approval. */
    recordStoryboardBoardFindingsForProject(project, storyboardBoardFindingsNow(project));
    return project.storyboardBoard;
  });
}

/* ── World concepts on the board (#118) ─────────────────────────────────── */

export interface AddStoryboardConceptInput {
  readonly title: string;
  readonly tags: readonly string[];
  readonly target: readonly string[];
  readonly design: string;
  readonly style: readonly string[];
  readonly thinking: string;
  readonly angle: string;
  readonly words: string;
  /** How much of the source `words` are (#151); recorded by the route that cut them. */
  readonly sourceRead?: StoryboardSourceReadV1;
}

/** A recorded read, kept only when both counts are whole, non-negative numbers; anything else stays unrecorded. */
function storyboardSourceRead(read: StoryboardSourceReadV1 | null | undefined): StoryboardSourceReadV1 | null {
  if (!read) return null;
  const whole = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (!whole(read.readChars) || !whole(read.totalChars) || read.readChars > read.totalChars) return null;
  return { readChars: read.readChars, totalChars: read.totalChars };
}


/**
 * THE ENGINE A WORLD CONCEPT OR A CASTING PROOF IS BORN WITH (2026-09-28).
 * These were stored with no engine, which reads as Z-Image Turbo, on every
 * machine: all five world concepts the DGX Spark drew were Z-Image, while its
 * direction frames and casting candidates already took the machine's concept
 * default (FLUX.2 klein where it runs). Now both are born with that default;
 * Z-Image stays stored as no engine, so the 5090's records are byte-identical,
 * and a concept that already exists keeps the engine it was drawn with.
 */
function conceptEngineAtBirth(): { engine?: StoryboardConceptEngine } {
  const engine = storyboardConceptEngineDefault(currentRuntimePolicy().id);
  return engine === "z-image-turbo" ? {} : { engine };
}

/**
 * THE WORLDS, REPLACED AS A SET. Asking the Director again replaces the
 * three; a concept with a picture in flight cannot be replaced, because the
 * worker would settle onto a concept that no longer exists.
 */
export async function setStoryboardConcepts(
  projectId: string,
  inputs: readonly AddStoryboardConceptInput[],
): Promise<StoryboardBoardV1 | null> {
  if (inputs.length > STORYBOARD_MAX_CONCEPTS) {
    throw new StoryboardBoardConflictError(`A board holds at most ${STORYBOARD_MAX_CONCEPTS} concepts at a time.`);
  }
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    /* The worlds are replaced; a casting proof (#130) on the same list is another card's and stays. */
    const proofs = (board.concepts ?? []).filter((concept) => !storyboardConceptIsWorld(concept));
    const rendering = (board.concepts ?? []).filter((concept) => storyboardConceptIsWorld(concept) && concept.artRunId !== null);
    if (rendering.length > 0) {
      throw new StoryboardBoardConflictError(
        `${rendering.length === 1 ? "A concept is" : `${rendering.length} concepts are`} being drawn right now. Wait for that to finish before asking for new ones.`,
      );
    }
    const timestamp = now();
    const concepts: StoryboardConceptV1[] = inputs.map((input) => ({
      id: randomUUID(),
      title: input.title.trim().slice(0, 60),
      tags: input.tags.map((t) => t.trim()).filter(Boolean).slice(0, 6),
      target: input.target.map((t) => t.trim()).filter(Boolean).slice(0, 8),
      design: input.design.trim().slice(0, 900),
      style: input.style.map((t) => t.trim()).filter(Boolean).slice(0, 12),
      thinking: input.thinking.trim().slice(0, 900),
      angle: input.angle.trim().slice(0, 200),
      /*
       * THE WORDS THE WORLD WAS READ FROM, WHOLE (#151). This kept the first
       * 1,000 of up to 6,000 characters the designer was handed, so the
       * record of what the world came from was itself a silent cut. The
       * route already bounds them at the planning cap.
       */
      words: input.words.trim().slice(0, STORYBOARD_PLANNING_WORDS_MAX_CHARS),
      ...(storyboardSourceRead(input.sourceRead) ? { sourceRead: storyboardSourceRead(input.sourceRead)! } : {}),
      ...conceptEngineAtBirth(),
      seed: randomSeed(),
      art: null,
      artRunId: null,
      lastRunId: null,
      renderError: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
    project.storyboardBoard = { ...board, concepts: [...concepts, ...proofs], updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/* ── The treatment card on the board (2026-09-02) ─────────────────────── */

/**
 * THE CARD, REPLACED WHOLE. Asking the Director again replaces it; null
 * clears it. A planning write: no job, no receipt, nothing queued.
 */
/**
 * One section of the Project Bible read (#166). Refused when the section is
 * no longer in the treatment as it stands (it was edited while the brain
 * read), so an entry always describes words that are there. Entries for
 * sections that changed are pruned on every write.
 */
export async function setProjectBibleEntry(
  projectId: string,
  entry: Omit<ProjectBibleEntryV1, "readAt">,
): Promise<{ readonly outcome: "saved" | "no-project" | "section-changed"; readonly project: Project | null }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "no-project", project: null };
    const current = new Set(projectBibleSections(projectBibleSource(project)).map((section) => section.sha256));
    if (!current.has(entry.sectionSha256)) return { outcome: "section-changed", project };
    const kept = (project.bible?.entries ?? []).filter((old) => current.has(old.sectionSha256) && old.sectionSha256 !== entry.sectionSha256);
    project.bible = { version: 1, entries: [...kept, { ...entry, readAt: now() }] };
    project.updatedAt = now();
    await writeDb(db);
    return { outcome: "saved", project };
  });
}

/**
 * DIRECTION A / B / C (#167): a new set of options replaces the last. A
 * choice made from the old set is withdrawn from the set (its card and look
 * stay until another is chosen), and the old options' frame concepts that are
 * not drawing are removed with them.
 */
export async function setStoryboardDirections(
  projectId: string,
  input: { readonly options: readonly StoryboardDirectionOptionV1[]; readonly note: string; readonly bibleSha256: string },
  admitted: (conceptId: string) => boolean = () => false,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const timestamp = now();
    const keep = new Set(input.options.map((option) => option.id));
    const concepts = (board.concepts ?? []).filter((concept) =>
      concept.role !== "direction" || keep.has(concept.directionOptionId ?? "") || concept.artRunId !== null || admitted(concept.id));
    const directions: StoryboardDirectionsV1 = {
      version: 1,
      options: input.options,
      note: input.note.slice(0, 1_000),
      bibleSha256: input.bibleSha256,
      createdAt: timestamp,
      chosenOptionId: null,
      chosenAt: null,
    };
    project.storyboardBoard = { ...board, directions, concepts, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/**
 * An option's four key frames as concepts on the concept lane, created once;
 * the ids come back in frame order. Drawing each is the concept lane's own
 * admission, one Run per frame.
 */
export async function ensureStoryboardDirectionFrames(
  projectId: string,
  optionId: string,
  /**
   * The model that draws them (2026-09-15), and whether to draw again. A
   * frame not drawn yet takes the engine; asked again, every frame with no Run
   * in flight takes it with a fresh seed and loses its old picture. Z-Image
   * is stored as no engine, as every earlier concept is.
   */
  drawing: { readonly engine: StoryboardConceptEngine; readonly redraw: boolean; readonly admitted: (conceptId: string) => boolean } = { engine: "z-image-turbo", redraw: false, admitted: () => false },
): Promise<{ readonly board: StoryboardBoardV1; readonly conceptIds: readonly string[] } | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    const directions = board?.directions;
    const option = directions?.options.find((candidate) => candidate.id === optionId);
    if (!project || !board || !directions || !option) return null;
    const timestamp = now();
    const concepts = [...(board.concepts ?? [])];
    const withEngine = <T extends { engine?: StoryboardConceptEngine }>(concept: T): T => {
      const { engine: _previous, ...rest } = concept;
      return (drawing.engine === "z-image-turbo" ? rest : { ...rest, engine: drawing.engine }) as T;
    };
    const frames = option.frames.map((frame, frameIndex) => {
      const at = frame.conceptId ? concepts.findIndex((concept) => concept.id === frame.conceptId) : -1;
      if (at >= 0) {
        const existing = concepts[at];
        const inFlight = existing.artRunId !== null || drawing.admitted(existing.id);
        if (!inFlight && (drawing.redraw || (!existing.art && (existing.engine ?? "z-image-turbo") !== drawing.engine))) {
          concepts[at] = withEngine({ ...existing, ...(drawing.redraw ? { seed: randomSeed(), art: null } : {}), renderError: null, updatedAt: timestamp });
        }
        return frame;
      }
      const blocks = directionFrameBlocks(option, frameIndex);
      const concept: StoryboardConceptV1 = {
        id: randomUUID(),
        title: blocks.title,
        tags: blocks.tags,
        target: blocks.target,
        design: blocks.design,
        style: blocks.style,
        thinking: option.thinking.slice(0, 900),
        angle: `direction ${option.letter}`,
        words: option.logline.slice(0, 1_000),
        seed: randomSeed(),
        art: null,
        artRunId: null,
        lastRunId: null,
        renderError: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        role: "direction",
        castingCardId: null,
        directionOptionId: option.id,
        directionFrameIndex: frameIndex,
      };
      concepts.push(withEngine(concept));
      return { ...frame, conceptId: concept.id };
    });
    const options = directions.options.map((candidate) => (candidate.id === optionId ? { ...candidate, frames } : candidate));
    project.storyboardBoard = { ...board, concepts, directions: { ...directions, options }, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { board: project.storyboardBoard, conceptIds: frames.map((frame) => frame.conceptId!) };
  });
}

/**
 * ONE KEY FRAME AGAIN (owner, 2026-09-15: "preview the images and also
 * regenerate it easier or take a new direction with prompt controls"). One
 * frame of one option is drawn again: on a fresh seed, with the chosen engine,
 * and with new words when the artist gave them. New words land on the option's
 * frame and, when that option is the chosen direction, on the treatment card's
 * frame too, so the card, the concept and the picture never disagree. Refused
 * while that frame has a Run in flight.
 */
export async function redrawStoryboardDirectionFrame(
  projectId: string,
  optionId: string,
  frameIndex: number,
  input: {
    readonly engine: StoryboardConceptEngine;
    readonly words?: { readonly subject: string; readonly picture: string };
    readonly admitted: (conceptId: string) => boolean;
  },
): Promise<
  | { readonly outcome: "ready"; readonly board: StoryboardBoardV1; readonly conceptId: string }
  | { readonly outcome: "missing" | "drawing"; readonly board: StoryboardBoardV1 | null }
> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    const directions = board?.directions;
    const option = directions?.options.find((candidate) => candidate.id === optionId);
    const frame = option?.frames[frameIndex];
    if (!project || !board || !directions || !option || !frame) return { outcome: "missing", board: board ?? null };
    const timestamp = now();
    const frames = option.frames.map((entry, index) => (index === frameIndex && input.words
      ? { ...entry, subject: input.words.subject.trim().slice(0, 160), picture: input.words.picture.trim().slice(0, 900) }
      : entry));
    const updated = { ...option, frames };
    const concepts = [...(board.concepts ?? [])];
    const at = frame.conceptId ? concepts.findIndex((concept) => concept.id === frame.conceptId) : -1;
    if (at >= 0 && (concepts[at].artRunId !== null || input.admitted(concepts[at].id))) return { outcome: "drawing", board };
    const blocks = directionFrameBlocks(updated, frameIndex);
    const base: StoryboardConceptV1 = at >= 0
      ? { ...concepts[at], tags: blocks.tags, target: blocks.target, design: blocks.design, style: blocks.style, seed: randomSeed(), art: null, renderError: null, updatedAt: timestamp }
      : {
        id: randomUUID(), title: blocks.title, tags: blocks.tags, target: blocks.target, design: blocks.design, style: blocks.style,
        thinking: option.thinking.slice(0, 900), angle: `direction ${option.letter}`, words: option.logline.slice(0, 1_000),
        seed: randomSeed(), art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: timestamp, updatedAt: timestamp,
        role: "direction", castingCardId: null, directionOptionId: option.id, directionFrameIndex: frameIndex,
      };
    const { engine: _previous, ...rest } = base;
    const concept: StoryboardConceptV1 = input.engine === "z-image-turbo" ? rest : { ...rest, engine: input.engine };
    if (at >= 0) concepts[at] = concept; else concepts.push(concept);
    const withConcept = frames.map((entry, index) => (index === frameIndex ? { ...entry, conceptId: concept.id } : entry));
    const options = directions.options.map((candidate) => (candidate.id === optionId ? { ...updated, frames: withConcept } : candidate));
    const chosen = directions.chosenOptionId === optionId && board.treatmentCard && input.words;
    const treatmentCard = chosen
      ? { ...board.treatmentCard!, frames: board.treatmentCard!.frames.map((entry, index) => (index === frameIndex ? { title: entry.title, picture: withConcept[frameIndex].picture.slice(0, 700) } : entry)) }
      : board.treatmentCard;
    project.storyboardBoard = { ...board, concepts, directions: { ...directions, options }, treatmentCard, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "ready", board: project.storyboardBoard, conceptId: concept.id };
  });
}

/**
 * A DIRECTOR PITCH'S FOUR KEY-FRAME PROOFS (design §4.8, S7; 2026-09-25) as
 * concepts on the concept lane; the ids come back in frame order. Nothing is
 * queued: drawing each is the concept lane's own admission, one Run a frame.
 *
 * A frame reuses the proof already drawn from exactly its blocks (the same
 * letter, frame and four blocks; `pitchProofConceptMatches`), so the same
 * words on the draft and on the accepted look are one picture. Asked to draw
 * again, a frame with no Run in flight takes a fresh seed and loses its
 * picture; a frame not drawn yet takes the engine named. Z-Image is stored as
 * no engine, as every earlier concept is.
 *
 * A proof whose words no longer match any key frame of a draft or accepted
 * look (`live`) is removed, unless a Run is drawing it: the worker would
 * settle onto a concept that no longer exists.
 */
export async function ensureStoryboardPitchProofs(
  projectId: string,
  input: {
    readonly letter: "A" | "B" | "C";
    readonly filmLookArtifactId?:string;
    /** The four key frames' blocks, composed by `pitchProofBlocks`, in frame order. */
    readonly frames: readonly PitchProofBlocks[];
    /** The artist's words the pitch stands on (its logline), kept as the concept's words. */
    readonly words: string;
    readonly engine: StoryboardConceptEngine;
    readonly redraw: boolean;
    readonly admitted: (conceptId: string) => boolean;
    /** Every key frame of every draft and accepted look version, composed: a proof matching none of them is pruned. */
    readonly live: readonly { readonly letter: string; readonly frameIndex: number; readonly blocks: PitchProofBlocks }[];
  },
): Promise<{ readonly board: StoryboardBoardV1; readonly conceptIds: readonly string[] } | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const role=input.filmLookArtifactId?"film-pitch":"pitch";
    const filmProof=input.filmLookArtifactId?await (await import("./planning/film-look-proof-server")).prepareFilmLookProof(project,input.filmLookArtifactId,input.letter):null;
    if(filmProof){if(JSON.stringify(filmProof.frames)!==JSON.stringify(input.frames))throw new StoreRefusalError("The Film proof blocks differ from the current recorded choice.");}
    const timestamp = now();
    const withEngine = (concept: StoryboardConceptV1): StoryboardConceptV1 => {
      const { engine: _previous, ...rest } = concept;
      return input.engine === "z-image-turbo" ? rest : { ...rest, engine: input.engine };
    };
    const inFlight = (concept: StoryboardConceptV1) => concept.artRunId !== null || input.admitted(concept.id);
    let concepts = [...(board.concepts ?? [])];
    const conceptIds = input.frames.map((blocks, frameIndex) => {
      const matching = concepts
        .map((concept, at) => ({ concept, at }))
        .filter(({ concept }) => pitchProofConceptMatches(concept, input.letter, frameIndex, blocks, role))
        .sort((a, b) => Number(Boolean(b.concept.art)) - Number(Boolean(a.concept.art)));
      const found = matching[0];
      if (found) {
        const existing = found.concept;
        if (!inFlight(existing) && (input.redraw || (!existing.art && (existing.engine ?? "z-image-turbo") !== input.engine))) {
          concepts[found.at] = withEngine({ ...existing, ...(input.redraw ? { seed: randomSeed(), art: null } : {}), renderError: null, updatedAt: timestamp });
        }
        return existing.id;
      }
      const concept: StoryboardConceptV1 = {
        id: randomUUID(),
        title: blocks.title,
        tags: [...blocks.tags],
        target: [...blocks.target],
        design: blocks.design,
        style: [...blocks.style],
        thinking: "",
        angle: `pitch ${input.letter}`,
        words: input.words.slice(0, 1_000),
        seed: randomSeed(),
        art: null,
        artRunId: null,
        lastRunId: null,
        renderError: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        role,
        castingCardId: null,
        pitchLetter: input.letter,
        pitchFrameIndex: frameIndex,
      };
      concepts.push(withEngine(concept));
      return concept.id;
    });
    const kept = new Set(conceptIds);
    concepts = concepts.filter((concept) => concept.role !== role
      || kept.has(concept.id)
      || inFlight(concept)
      || input.live.some((entry) => pitchProofConceptMatches(concept, entry.letter, entry.frameIndex, entry.blocks, role)));
    project.storyboardBoard = { ...board, concepts, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db,filmProof?.assertCurrent);
    return { board: project.storyboardBoard, conceptIds };
  });
}

/**
 * CHOOSING A DIRECTION (#167): the artist's act. Writes, together, the
 * treatment card (logline, the four frames, the arc, the palette), the look
 * contract (world, staging, light, film look, tags) and the confirmation, and
 * marks the option chosen. Refused while a panel sketches, as every look
 * change is, and refused against a set that was replaced after it was read.
 */
export async function chooseStoryboardDirection(
  projectId: string,
  optionId: string,
  expectedCreatedAt: string,
): Promise<
  | { readonly outcome: "chosen"; readonly board: StoryboardBoardV1 }
  | { readonly outcome: "missing" | "stale"; readonly board: StoryboardBoardV1 | null }
  | { readonly outcome: "busy"; readonly board: StoryboardBoardV1; readonly renderingPanelIds: readonly string[] }
> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return { outcome: "missing", board: null };
    const directions = board.directions;
    const option = directions?.options.find((candidate) => candidate.id === optionId);
    if (!directions || !option) return { outcome: "missing", board };
    if (directions.createdAt !== expectedCreatedAt) return { outcome: "stale", board };
    const rendering = board.panels.filter((panel) => panel.artRunId !== null).map((panel) => panel.id);
    if (rendering.length) return { outcome: "busy", board, renderingPanelIds: rendering };
    const timestamp = now();
    const current = board.styleContract ? parseStoryboardStyleContract(board.styleContract) : null;
    const contract = parseStoryboardStyleContract({
      world: option.world.world,
      staging: option.world.staging,
      light: option.world.light,
      filmLook: option.world.filmLook,
      tags: option.world.tags,
      styleTags: "",
      ...(current ? { finish: current.finish } : {}),
    });
    const treatmentCard: StoryboardTreatmentCardV1 = {
      version: 1,
      logline: option.logline.slice(0, 240),
      frames: option.frames.map((frame) => ({ title: frame.title.slice(0, 60), picture: frame.picture.slice(0, 700) })),
      arc: option.arc.slice(0, 12),
      palette: option.palette.slice(0, 6),
      thinking: `Direction ${option.letter}, ${option.title}: ${option.structure.name}. ${option.thinking}`.slice(0, 900),
      sourceSha256: directions.bibleSha256,
      createdAt: timestamp,
    };
    project.storyboardBoard = {
      ...board,
      styleContract: contract,
      styleConfirmedCandidate: `Direction ${option.letter} · ${option.title}`.slice(0, 120),
      styleConfirmedAt: timestamp,
      treatmentCard,
      directions: { ...directions, chosenOptionId: option.id, chosenAt: timestamp },
      updatedAt: timestamp,
    };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "chosen", board: project.storyboardBoard };
  });
}

export async function setStoryboardTreatmentCard(
  projectId: string,
  card: Omit<StoryboardTreatmentCardV1, "version" | "createdAt"> | null,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const timestamp = now();
    const treatmentCard: StoryboardTreatmentCardV1 | null = card
      ? {
        version: 1,
        logline: card.logline.trim().slice(0, 240),
        frames: card.frames.slice(0, 4).map((frame) => ({ title: frame.title.trim().slice(0, 60), picture: frame.picture.trim().slice(0, 700) })),
        arc: card.arc.slice(0, 12).map((beat) => ({ movement: beat.movement.trim().slice(0, 80), emotion: beat.emotion.trim().slice(0, 120), seconds: beat.seconds })),
        palette: card.palette.slice(0, 6).map((entry) => ({ hex: entry.hex.trim().toLowerCase().slice(0, 7), role: entry.role.trim().slice(0, 100) })),
        thinking: card.thinking.trim().slice(0, 900),
        sourceSha256: card.sourceSha256,
        ...(storyboardSourceRead(card.sourceRead) ? { sourceRead: storyboardSourceRead(card.sourceRead)! } : {}),
        createdAt: timestamp,
      }
      : null;
    project.storyboardBoard = { ...board, treatmentCard, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/* ── The casting cards on the board (#130) ─────────────────────────────── */

export interface SetStoryboardCastingInput {
  readonly kind: "character" | "place";
  readonly name: string;
  readonly role: string;
  readonly description: string;
  readonly picture: string;
  /** #169: what the picture is of, without the name; the direction's form; the manifest's quote. */
  readonly subject?: string;
  readonly form?: string | null;
  readonly bibleQuote?: string | null;
}

/**
 * THE CARDS, REPLACED AS A SET, like the worlds. A card that is already
 * official (`officialId` set) survives a re-proposal by name, so asking the
 * Director again never orphans a character the artist already created.
 */
export async function setStoryboardCasting(
  projectId: string,
  inputs: readonly SetStoryboardCastingInput[],
  thinking: string,
  /** How much of the treatment the set was read from (#151); omitted by a caller that did not cut. */
  read?: StoryboardSourceReadV1 | null,
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const timestamp = now();
    const official = (board.casting ?? []).filter((card) => card.officialId !== null);
    const officialNames = new Set(official.map((card) => card.name.toLowerCase()));
    /*
     * A DRAWN PROOF SURVIVES A RE-PROPOSAL (owner, 2026-09-04: "why do you keep
     * changing them in generation"). The words on a card may be rewritten by
     * the next proposal; the picture the artist has already looked at is not
     * thrown away with them. A fresh card takes the proof of the previous card
     * of the same name (by name, the way official cards are matched), so the
     * face keeps showing what was drawn and Draw again is still one click.
     */
    const previousProofs = new Map((board.casting ?? [])
      .filter((card) => card.officialId === null && card.proofConceptId !== null)
      .map((card) => [card.name.toLowerCase(), card.proofConceptId as string]));
    /* The candidates drawn and the talk had survive with the proof, by name (#169). */
    const previousDesign = new Map((board.casting ?? [])
      .filter((card) => card.officialId === null && ((card.candidateConceptIds?.length ?? 0) > 0 || (card.conversation?.length ?? 0) > 0))
      .map((card) => [card.name.toLowerCase(), card]));
    const fresh: StoryboardCastingCardV1[] = inputs
      .filter((input) => !officialNames.has(input.name.trim().toLowerCase()))
      .map((input) => {
        const previous = previousDesign.get(input.name.trim().toLowerCase());
        return {
          id: randomUUID(),
          kind: input.kind,
          name: input.name.trim().slice(0, 60),
          role: input.role.trim().slice(0, 200),
          description: input.description.trim().slice(0, 1_200),
          picture: input.picture.trim().slice(0, 700),
          status: "proposed",
          proofConceptId: previousProofs.get(input.name.trim().toLowerCase()) ?? null,
          officialId: null,
          createdAt: timestamp,
          updatedAt: timestamp,
          ...(input.subject?.trim() ? { subject: input.subject.trim().slice(0, 160) } : {}),
          ...(input.form !== undefined ? { form: input.form } : {}),
          ...(input.bibleQuote !== undefined ? { bibleQuote: input.bibleQuote } : {}),
          ...(previous?.candidateConceptIds?.length ? { candidateConceptIds: previous.candidateConceptIds } : {}),
          ...(previous?.conversation?.length ? { conversation: previous.conversation } : {}),
        };
      });
    project.storyboardBoard = { ...board, casting: [...official, ...fresh], castingThinking: thinking.trim().slice(0, 900) || null, castingRead: storyboardSourceRead(read), updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/**
 * A CASTING CARD'S PROOF (#130): one concept on the concept lane, composed
 * from the card's own words under the locked look -- tags name what kind of
 * picture it is, the target is the subject, the design is the card's picture
 * prompt with its description behind it, the style is the look's film look
 * and tags. Created once per card and linked; asked again with a proof that
 * is not being drawn, it takes a NEW SEED so the lane draws it afresh (the
 * concept's snapshot hashes the seed, so the old picture cannot be mistaken
 * for the new one). Never counts toward the world cap.
 */
export async function ensureStoryboardCastingProof(
  projectId: string,
  cardId: string,
  look: { readonly filmLook: string; readonly tags: string; readonly world: string },
  /**
   * Whether a Run for this concept is admitted in the ledger but not yet
   * claimed (artRunId is set at the claim, not the admission). A second click
   * in that window reseeded the concept under the admitted Run, so the
   * picture that landed carried a seed the record no longer had; the route
   * passes the ledger's own predicate and this answers "drawing" instead.
   */
  admitted: (conceptId: string) => boolean = () => false,
): Promise<{ board: StoryboardBoardV1; conceptId: string; outcome: "created" | "reseeded" | "drawing" } | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const card = (board.casting ?? []).find((entry) => entry.id === cardId);
    if (!card) return null;
    const timestamp = now();
    const existing = card.proofConceptId ? (board.concepts ?? []).find((concept) => concept.id === card.proofConceptId) ?? null : null;
    if (existing && (existing.artRunId !== null || admitted(existing.id))) return { board, conceptId: existing.id, outcome: "drawing" };
    const blocks = composeCastingProofDirection(card, board, look);
    if (existing) {
      const reseeded = withConceptReplaced(project, existing.id, (current) => ({
        ...current, ...blocks, seed: randomSeed(), art: null, renderError: null, updatedAt: timestamp,
      }));
      if (!reseeded) return null;
      await writeDb(db);
      return { board: project.storyboardBoard!, conceptId: existing.id, outcome: "reseeded" };
    }
    const concept: StoryboardConceptV1 = {
      id: randomUUID(),
      ...blocks,
      thinking: card.role.slice(0, 900),
      angle: card.kind,
      words: card.name.slice(0, 1_000),
      ...conceptEngineAtBirth(),
      seed: randomSeed(),
      art: null,
      artRunId: null,
      lastRunId: null,
      renderError: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      role: card.kind,
      castingCardId: card.id,
    };
    const casting = (board.casting ?? []).map((entry) => (entry.id === cardId ? { ...entry, proofConceptId: concept.id, updatedAt: timestamp } : entry));
    project.storyboardBoard = { ...board, concepts: [...(board.concepts ?? []), concept], casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { board: project.storyboardBoard, conceptId: concept.id, outcome: "created" };
  });
}

/**
 * A CARD'S WORDS, CHANGED (#169): by the artist's own hand, or by the
 * Director after the artist spoke, with the talk appended. Refused for an
 * official or dropped card: its words are a record's now, or gone. When the
 * caller read the card before a long brain call, `expectedUpdatedAt` refuses a
 * rewrite of words that changed meanwhile, so the Director never writes over
 * the artist's own edit.
 */
export async function reviseStoryboardCastingCard(
  projectId: string,
  cardId: string,
  words: { readonly role?: string; readonly subject?: string; readonly description?: string; readonly picture?: string },
  options: { readonly turns?: readonly StoryboardCastingTurnV1[]; readonly expectedUpdatedAt?: string } = {},
): Promise<{ readonly outcome: "revised"; readonly board: StoryboardBoardV1; readonly card: StoryboardCastingCardV1 } | { readonly outcome: "missing" | "official" | "dropped" | "stale" }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    const card = board?.casting?.find((entry) => entry.id === cardId);
    if (!project || !board || !card) return { outcome: "missing" };
    if (card.officialId !== null) return { outcome: "official" };
    if (card.status === "dropped") return { outcome: "dropped" };
    if (options.expectedUpdatedAt !== undefined && card.updatedAt !== options.expectedUpdatedAt) return { outcome: "stale" };
    const timestamp = now();
    const text = (value: string | undefined, max: number, current: string) => (value === undefined ? current : value.trim().replace(/\s+/g, " ").slice(0, max));
    const conversation = [...(card.conversation ?? []), ...(options.turns ?? [])].slice(-STORYBOARD_CASTING_TURNS_KEPT);
    const revised: StoryboardCastingCardV1 = {
      ...card,
      role: text(words.role, 200, card.role),
      subject: text(words.subject, 160, card.subject ?? ""),
      description: text(words.description, 1_200, card.description),
      picture: text(words.picture, 700, card.picture),
      ...(conversation.length > 0 ? { conversation } : {}),
      updatedAt: timestamp,
    };
    const casting = (board.casting ?? []).map((entry) => (entry.id === cardId ? revised : entry));
    project.storyboardBoard = { ...board, casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "revised", board: project.storyboardBoard, card: revised };
  });
}

/**
 * THREE CANDIDATES (#169): a card's candidate proofs on the concept lane,
 * created once and kept in order, each on its own seed, in the locked look. A
 * person is drawn portrait, so the whole figure fills the height. Asked again
 * with `redraw`, every candidate with no Run in flight takes a fresh seed and
 * the card's current words; `index` asks for that one alone. A candidate drawn
 * from words the card no longer has is drawn again with the new ones. A
 * picked candidate that is drawn again is no longer the pick.
 */
export async function ensureStoryboardCastingCandidates(
  projectId: string,
  cardId: string,
  look: { readonly filmLook: string; readonly tags: string },
  drawing: { readonly engine: StoryboardConceptEngine; readonly redraw: boolean; readonly index?: number; readonly admitted: (conceptId: string) => boolean },
): Promise<
  | { readonly outcome: "ready"; readonly board: StoryboardBoardV1; readonly conceptIds: readonly string[]; readonly toDraw: readonly string[] }
  | { readonly outcome: "missing" | "official" | "dropped" }
> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    const card = board?.casting?.find((entry) => entry.id === cardId);
    if (!project || !board || !card) return { outcome: "missing" };
    if (card.officialId !== null) return { outcome: "official" };
    if (card.status === "dropped") return { outcome: "dropped" };
    const timestamp = now();
    const blocks = composeCastingCandidateDirection(card, board, look);
    const concepts = [...(board.concepts ?? [])];
    const withEngine = (concept: StoryboardConceptV1): StoryboardConceptV1 => {
      const { engine: _previous, ...rest } = concept;
      return drawing.engine === "z-image-turbo" ? rest : { ...rest, engine: drawing.engine };
    };
    const ids: string[] = [];
    const toDraw: string[] = [];
    let proofConceptId = card.proofConceptId;
    for (let index = 0; index < STORYBOARD_CASTING_CANDIDATES; index += 1) {
      const existingId = card.candidateConceptIds?.[index] ?? null;
      const at = existingId ? concepts.findIndex((concept) => concept.id === existingId) : -1;
      if (at >= 0) {
        const existing = concepts[at];
        ids.push(existing.id);
        const inFlight = existing.artRunId !== null || drawing.admitted(existing.id);
        if (inFlight || (drawing.index !== undefined && drawing.index !== index)) continue;
        const again = drawing.redraw || drawing.index === index || castingCandidateFromEarlierWords(existing, blocks) || (!existing.art && (existing.engine ?? "z-image-turbo") !== drawing.engine);
        if (again) {
          concepts[at] = withEngine({ ...existing, ...blocks, seed: randomSeed(), art: null, renderError: null, updatedAt: timestamp });
          if (proofConceptId === existing.id) proofConceptId = null;
          toDraw.push(existing.id);
        } else if (!existing.art) {
          toDraw.push(existing.id);
        }
        continue;
      }
      if (drawing.index !== undefined && drawing.index !== index) continue;
      const concept = withEngine({
        id: randomUUID(),
        ...blocks,
        thinking: card.role.slice(0, 900),
        angle: card.kind,
        words: card.name.slice(0, 1_000),
        seed: randomSeed(),
        art: null,
        artRunId: null,
        lastRunId: null,
        renderError: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        role: card.kind,
        castingCardId: card.id,
        ...(card.kind === "character" ? { raster: "portrait" as const } : {}),
      });
      concepts.push(concept);
      ids.push(concept.id);
      toDraw.push(concept.id);
    }
    const casting = (board.casting ?? []).map((entry) => (entry.id === cardId ? { ...entry, candidateConceptIds: ids, proofConceptId, updatedAt: timestamp } : entry));
    project.storyboardBoard = { ...board, concepts, casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "ready", board: project.storyboardBoard, conceptIds: ids, toDraw };
  });
}

/** The artist's pick among a card's candidates: drawn, settled, and one of this card's own. */
export async function pickStoryboardCastingCandidate(
  projectId: string,
  cardId: string,
  conceptId: string,
): Promise<{ readonly outcome: "picked"; readonly board: StoryboardBoardV1 } | { readonly outcome: "missing" | "official" | "not-a-candidate" | "not-drawn" }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    const card = board?.casting?.find((entry) => entry.id === cardId);
    if (!project || !board || !card) return { outcome: "missing" };
    if (card.officialId !== null) return { outcome: "official" };
    if (!(card.candidateConceptIds ?? []).includes(conceptId)) return { outcome: "not-a-candidate" };
    const concept = (board.concepts ?? []).find((entry) => entry.id === conceptId);
    if (!concept?.art || concept.artRunId !== null) return { outcome: "not-drawn" };
    const timestamp = now();
    const casting = (board.casting ?? []).map((entry) => (entry.id === cardId ? { ...entry, proofConceptId: conceptId, updatedAt: timestamp } : entry));
    project.storyboardBoard = { ...board, casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "picked", board: project.storyboardBoard };
  });
}

/** The Director's read of a library record in the chosen world, kept on its card (#169). */
export async function setStoryboardCastingFitNote(projectId: string, cardId: string, fitNote: string): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board || !(board.casting ?? []).some((card) => card.id === cardId)) return null;
    const timestamp = now();
    const casting = (board.casting ?? []).map((card) => (card.id === cardId ? { ...card, fitNote: fitNote.slice(0, 700) } : card));
    project.storyboardBoard = { ...board, casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return project.storyboardBoard;
  });
}

/**
 * NOT THIS ONE (#169): the artist designs a new character or place instead of
 * the library record the piece cast. The card leaves the library record (which
 * stays in the library, untouched) and becomes a proposal with the record's
 * words to start from.
 */
export async function redesignStoryboardCastingCard(
  projectId: string,
  cardId: string,
): Promise<{ readonly outcome: "redesigning"; readonly board: StoryboardBoardV1 } | { readonly outcome: "missing" | "not-from-library" }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    const card = board?.casting?.find((entry) => entry.id === cardId);
    if (!project || !board || !card) return { outcome: "missing" };
    if (card.officialId === null || card.proofConceptId !== null || (card.candidateConceptIds?.length ?? 0) > 0) return { outcome: "not-from-library" };
    const timestamp = now();
    const { fitNote: _fit, ...rest } = card;
    /* The library's labels and the Director's Presence label said where the record came from; a new design is neither. */
    const libraryLabel = card.role.startsWith("From the library") || card.role === DIRECTOR_PRESENCE_CAST_ROLE;
    const casting = (board.casting ?? []).map((entry) => (entry.id === cardId ? { ...rest, officialId: null, status: "proposed" as const, role: libraryLabel ? "" : card.role, updatedAt: timestamp } : entry));
    project.storyboardBoard = { ...board, casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    await writeDb(db);
    return { outcome: "redesigning", board: project.storyboardBoard };
  });
}

type FrozenLocationDescriptor = NonNullable<Project["locationDescriptors"]>[string];

export interface StoryboardCastingLocationImageExpectation {
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}

function locationImageSelectionConflict(): StoryboardBoardConflictError {
  return new StoryboardBoardConflictError("The selected location image changed or is unavailable. Review the current location image before placing it on the board.");
}

/**
 * The library's KEPT angles a frozen descriptor does not hold yet, each frozen
 * with its byte identity, hashed exactly as the wide is (2026-11-17). Reads
 * only. A slot the descriptor already holds is never replaced: an accepted
 * still bound to it stays bound to those bytes. Only an angle kept through the
 * angles lane counts (its provenance names the Run and the bytes kept), only
 * when the file still has those bytes, and an edit only when it was made from
 * the very picture this project froze as the place's wide: an edit of another
 * picture of the place is another room. A reverse is drawn from words and
 * edits no picture.
 */
async function frozenLocationViewAdditions(
  loc: Location,
  frozen: Pick<FrozenLocationDescriptor, "artifactSha256" | "views">,
): Promise<NonNullable<FrozenLocationDescriptor["views"]>> {
  const added: Partial<Record<LocationAngleView, FrozenLocationAngleView>> = {};
  /* Which slots, by their records: the one rule the Director's preview reads too (`locationViewsToFreeze`, wave 2 PT4). */
  for (const slot of locationViewsToFreeze(loc, frozen).slots) {
    const ref = loc.views?.[slot] ?? null;
    const made = loc.viewProvenance?.[slot];
    if (!ref || !made) continue;
    try {
      const identity = await identifyLocalArtifact(ref);
      if (identity.sha256 !== made.artifactSha256 || identity.byteLength !== made.byteLength) continue;
      added[slot] = { ref: { ...ref }, artifactSha256: identity.sha256, byteLength: identity.byteLength, runId: made.runId };
    } catch {
      continue;
    }
  }
  return added;
}

/** The descriptor with these views added after the ones it holds; the same descriptor when there are none. */
function withFrozenLocationViews(descriptor: FrozenLocationDescriptor, added: NonNullable<FrozenLocationDescriptor["views"]>): FrozenLocationDescriptor {
  return Object.keys(added).length ? { ...descriptor, views: { ...(descriptor.views ?? {}), ...added } } : descriptor;
}

/**
 * The library's kept COVERAGE views a frozen descriptor does not hold yet
 * (2026-11-18), in the library's order, each frozen by its byte identity
 * exactly as a slot view is (`frozenLocationViewAdditions`): only a view kept
 * through the angles lane (its provenance names the Run and the bytes), with
 * an id a still direction can name, only while the file still holds those
 * bytes, and an edit only when it was made from the very picture this project
 * froze as the place's wide. One the descriptor holds (by id) is never
 * replaced, and one the library has since let go stays frozen.
 */
async function frozenLocationCoverageAdditions(
  loc: Location,
  frozen: Pick<FrozenLocationDescriptor, "artifactSha256" | "coverage">,
): Promise<FrozenLocationCoverageView[]> {
  const held = new Set((frozen.coverage ?? []).map((entry) => entry.id));
  const added: FrozenLocationCoverageView[] = [];
  /*
   * Which entries, by their records: the one rule the Director's preview reads too (`locationViewsToFreeze`, wave 2 PT4).
   * Each qualifying entry in order, duplicates of an id included, and an id counts as held only once its bytes matched,
   * exactly as before that owner existed (fix round part 2, finding 6).
   */
  for (const { index } of locationViewsToFreeze(loc, frozen).coverage) {
    const entry = loc.coverage?.[index], made = entry?.provenance;
    if (!entry || held.has(entry.id) || !entry.ref || !made) continue;
    try {
      const identity = await identifyLocalArtifact(entry.ref);
      if (identity.sha256 !== entry.artifactSha256 || identity.byteLength !== entry.byteLength) continue;
      added.push({ id: entry.id, kind: entry.kind, toward: entry.toward, from: entry.from, ref: { ...entry.ref },
        artifactSha256: identity.sha256, byteLength: identity.byteLength, runId: made.runId });
      held.add(entry.id);
    } catch {
      continue;
    }
  }
  return added;
}

/** The descriptor with these coverage views appended after the ones it holds; the same descriptor when there are none. */
function withFrozenLocationCoverage(descriptor: FrozenLocationDescriptor, added: readonly FrozenLocationCoverageView[]): FrozenLocationDescriptor {
  return added.length ? { ...descriptor, coverage: [...(descriptor.coverage ?? []), ...added] } : descriptor;
}

/**
 * What freezing one library place would ADD to the project. Reads only.
 *
 * A frozen descriptor is an old record: its name, description and image are
 * never replaced by current library values. Only three things are added: a
 * descriptor for a place that has none, a verified establishing image on a
 * descriptor that was frozen without any image (the library had none then),
 * and a verified kept angle in a view slot the descriptor does not hold yet,
 * beside a frozen image (`frozenLocationViewAdditions`). An image is only ever
 * frozen together with its byte identity. Returns null when nothing would
 * change.
 */
async function frozenLocationDescriptorAddition(
  existing: FrozenLocationDescriptor | undefined,
  locationId: string,
  expectedImage?: StoryboardCastingLocationImageExpectation | null,
): Promise<FrozenLocationDescriptor | null> {
  if (existing?.image != null) {
    if (expectedImage !== undefined) {
      if (!expectedImage || !sameComfyRef(existing.image, expectedImage.ref)
        || existing.artifactSha256 !== expectedImage.sha256 || existing.byteLength !== expectedImage.byteLength) throw locationImageSelectionConflict();
      try {
        const actual = await identifyLocalArtifact(existing.image);
        if (actual.sha256 !== expectedImage.sha256 || actual.byteLength !== expectedImage.byteLength) throw locationImageSelectionConflict();
      } catch { throw locationImageSelectionConflict(); }
    }
    /* A descriptor frozen with an image keeps all of it; only a kept angle or coverage view it does not hold yet is added. */
    const library = await getLocation(locationId);
    if (!library) return null;
    const added = await frozenLocationViewAdditions(library, existing);
    const coverage = await frozenLocationCoverageAdditions(library, existing);
    return Object.keys(added).length || coverage.length ? withFrozenLocationCoverage(withFrozenLocationViews(existing, added), coverage) : null;
  }
  const loc = await getLocation(locationId);
  if (!loc) {
    if (expectedImage !== undefined) throw locationImageSelectionConflict();
    return null;
  }
  let frozenImage: Pick<FrozenLocationDescriptor, "image" | "artifactSha256" | "byteLength"> | null = null;
  if (loc.image && !badRef(loc.image)) {
    try {
      const identity = await identifyLocalArtifact(loc.image);
      frozenImage = { image: { ...loc.image }, artifactSha256: identity.sha256, byteLength: identity.byteLength };
    } catch {
      if (expectedImage !== undefined) throw locationImageSelectionConflict();
      frozenImage = null;
    }
  }
  if (expectedImage !== undefined) {
    const matches = expectedImage === null ? loc.image == null
      : frozenImage !== null && sameComfyRef(frozenImage.image, expectedImage.ref)
        && frozenImage.artifactSha256 === expectedImage.sha256 && frozenImage.byteLength === expectedImage.byteLength;
    if (!matches) throw locationImageSelectionConflict();
  }
  /* Kept angles are frozen only beside a frozen image: the still's place options start from the wide. */
  const views = frozenImage ? await frozenLocationViewAdditions(loc, { artifactSha256: frozenImage.artifactSha256, views: existing?.views }) : {};
  const coverage = frozenImage ? await frozenLocationCoverageAdditions(loc, { artifactSha256: frozenImage.artifactSha256, coverage: existing?.coverage }) : [];
  if (existing) return frozenImage ? withFrozenLocationCoverage(withFrozenLocationViews({ ...existing, ...frozenImage }, views), coverage) : null;
  return withFrozenLocationCoverage(withFrozenLocationViews({ name: loc.name, description: loc.description, ...(frozenImage ?? {}) }, views), coverage);
}

/** The descriptors every official board place would add, keyed by location id. Reads only. */
async function boardLocationDescriptorAdditions(project: Project): Promise<Record<string, FrozenLocationDescriptor>> {
  const ids = [...new Set(
    (project.storyboardBoard?.casting ?? [])
      .filter((card) => card.kind === "place" && typeof card.officialId === "string" && card.officialId)
      .map((card) => card.officialId as string),
  )];
  const additions: Record<string, FrozenLocationDescriptor> = {};
  for (const id of ids) {
    const addition = await frozenLocationDescriptorAddition(project.locationDescriptors?.[id], id);
    if (addition) additions[id] = addition;
  }
  return additions;
}

/** Freeze a board place's establishing bytes onto the project, like cast snapshots. Explicit write paths only. */
async function attachFrozenLocationDescriptor(project: Project, locationId: string): Promise<void> {
  const addition = await frozenLocationDescriptorAddition(project.locationDescriptors?.[locationId], locationId);
  if (!addition) return;
  project.locationDescriptors = { ...(project.locationDescriptors ?? {}), [locationId]: addition };
}

/**
 * The project as a still direction sees it, WITHOUT writing: official board
 * places that have no frozen descriptor yet are shown as they would be frozen.
 * A read observes; `freezeBoardLocationDescriptors` persists the same additions
 * on an explicit write path, so an accept that persists them sees the same
 * options, and the same source proof, the read showed.
 */
export async function withBoardLocationDescriptorsView(project: Project): Promise<Project> {
  const additions = await boardLocationDescriptorAdditions(project);
  if (Object.keys(additions).length === 0) return project;
  return { ...project, locationDescriptors: { ...(project.locationDescriptors ?? {}), ...additions } };
}

/**
 * Persist frozen establishing images for every official place on the board.
 * Place-from-library writes them at add time; an explicit write (accepting a
 * still direction) backfills boards that gained a place before that freeze
 * existed. Never replaces a descriptor that is already frozen.
 */
export async function freezeBoardLocationDescriptors(projectId: string): Promise<void> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((candidate) => candidate.id === projectId);
    if (!project) return;
    const additions = await boardLocationDescriptorAdditions(project);
    if (Object.keys(additions).length === 0) return;
    project.locationDescriptors = { ...(project.locationDescriptors ?? {}), ...additions };
    project.updatedAt = now();
    await writeDb(db);
  });
}

/** A card made official (#130): the record's id on the card, kept through every re-proposal. */
/**
 * A LIBRARY RECORD ON THE BOARD, OFFICIAL FROM THE START (2026-09-06). The
 * casting room makes a person or a place official by creating a record from a
 * proof, and the proposal drops a name the library already holds, so a piece
 * remade after its people were built (Zero, with four reviewed views) had no
 * way to cast them: "hold the identity of that for the other shots" has to
 * hold across projects too. The card carries the record's own name and
 * description, no proof (the record's picture is its proof), `officialId` the
 * record's id, status kept. Refused when the record is on the board already.
 *
 * `sameNameStands` (the Director's Presence, 2026-09-25): a writer the artist
 * did not point at this card only ADDS. A card of the same kind and name that
 * is not dropped stands and nothing is added (`name-on-the-board`): above all
 * a redesign ("Design a new one instead"), which keeps the library's name,
 * gives up the record's id and holds the artist's candidates and talk. Left
 * out, the artist's own add replaces a same-named proposal, as it always has.
 */
export async function addStoryboardCastingCardFromLibrary(
  projectId: string,
  input: {
    readonly kind: StoryboardCastingCardV1["kind"];
    readonly officialId: string;
    readonly name: string;
    readonly description: string;
    readonly role: string;
    readonly sameNameStands?: boolean;
    readonly expectedLocationImage?: StoryboardCastingLocationImageExpectation | null;
    readonly assertCurrent?: (project: Project) => void;
  },
): Promise<{ readonly outcome: "no-project" | "already-on-the-board" | "name-on-the-board" | "added"; readonly cardId: string | null; readonly board: StoryboardBoardV1 | null }> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return { outcome: "no-project", cardId: null, board: null };
    const assertCurrent = () => input.assertCurrent?.(project);
    assertCurrent();
    const locationAddition = input.kind === "place" && input.expectedLocationImage !== undefined
      ? await frozenLocationDescriptorAddition(project.locationDescriptors?.[input.officialId], input.officialId, input.expectedLocationImage)
      : undefined;
    assertCurrent();
    const existing = (board.casting ?? []).find((card) => card.officialId === input.officialId);
    if (existing) return { outcome: "already-on-the-board", cardId: existing.id, board };
    const name = input.name.trim().slice(0, 60);
    if (input.sameNameStands) {
      const standing = storyboardCastingCardNamed(board.casting, input.kind, name);
      if (standing) return { outcome: "name-on-the-board", cardId: standing.id, board };
    }
    const timestamp = now();
    const card: StoryboardCastingCardV1 = {
      id: randomUUID(),
      kind: input.kind,
      name,
      role: input.role.trim().slice(0, 200),
      description: input.description.trim().slice(0, 1_200),
      picture: "",
      status: "kept",
      proofConceptId: null,
      officialId: input.officialId,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    // A proposed card of the same name gives way: the library's record is the one the artist made. Not for a writer that only adds.
    const kept = input.sameNameStands
      ? board.casting ?? []
      : (board.casting ?? []).filter((entry) => entry.officialId !== null || entry.name.trim().toLowerCase() !== card.name.toLowerCase());
    const casting = [...kept, card];
    project.storyboardBoard = { ...board, casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    if (input.kind === "place") {
      if (locationAddition === undefined) await attachFrozenLocationDescriptor(project, input.officialId);
      else if (locationAddition) project.locationDescriptors = { ...(project.locationDescriptors ?? {}), [input.officialId]: locationAddition };
    }
    await writeDb(db, assertCurrent);
    return { outcome: "added", cardId: card.id, board: project.storyboardBoard };
  });
}

export async function markStoryboardCastingCardOfficial(
  projectId: string,
  cardId: string,
  officialId: string,
  expected?: { readonly proofConceptId: string; readonly updatedAt: string },
): Promise<StoryboardBoardV1 | null> {
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    const board = project?.storyboardBoard;
    if (!project || !board) return null;
    const currentCard = (board.casting ?? []).find(card => card.id === cardId);
    if (!currentCard || expected && (currentCard.proofConceptId !== expected.proofConceptId || currentCard.updatedAt !== expected.updatedAt)) return null;
    const timestamp = now();
    const casting = (board.casting ?? []).map((card) => (card.id === cardId ? { ...card, status: "kept" as const, officialId, updatedAt: timestamp } : card));
    project.storyboardBoard = { ...board, casting, updatedAt: timestamp };
    project.updatedAt = timestamp;
    const marked = casting.find((card) => card.id === cardId);
    if (marked?.kind === "place") await attachFrozenLocationDescriptor(project, officialId);
    await writeDb(db);
    return project.storyboardBoard;
  });
}

function findBoardConcept(project: Project, conceptId: string): StoryboardConceptV1 | null {
  return project.storyboardBoard?.concepts?.find((concept) => concept.id === conceptId) ?? null;
}

function withConceptReplaced(
  project: Project,
  conceptId: string,
  replace: (concept: StoryboardConceptV1) => StoryboardConceptV1,
): StoryboardConceptV1 | null {
  const board = project.storyboardBoard;
  const concepts = board?.concepts ?? null;
  if (!board || !concepts) return null;
  const index = concepts.findIndex((concept) => concept.id === conceptId);
  if (index < 0) return null;
  const next = replace(concepts[index]);
  const replaced = [...concepts];
  replaced[index] = next;
  const timestamp = now();
  project.storyboardBoard = { ...board, concepts: replaced, updatedAt: timestamp };
  project.updatedAt = timestamp;
  return next;
}

export interface StoryboardConceptClaimResult {
  readonly outcome: StoryboardPanelClaimOutcome;
  readonly concept: StoryboardConceptV1 | null;
}

export async function claimStoryboardConceptRender(
  projectId: string,
  conceptId: string,
  runId: string,
  expectedSourceSha256: string,
): Promise<StoryboardConceptClaimResult> {
  assertBoardRunId(runId);
  assertBoardSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing", concept: null };
    const concept = findBoardConcept(project, conceptId);
    if (!concept) return { outcome: "missing", concept: null };
    if (concept.artRunId !== null && concept.artRunId !== runId) return { outcome: "busy", concept };
    const observed = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(projectId, concept));
    if (observed !== expectedSourceSha256) return { outcome: "diverged", concept };
    if (concept.artRunId === runId) return { outcome: "already-owned", concept };
    const claimed = withConceptReplaced(project, conceptId, (current) => ({
      ...current, artRunId: runId, lastRunId: runId, renderError: null, updatedAt: now(),
    }));
    await writeDb(db);
    return { outcome: "claimed", concept: claimed };
  });
}

export interface StoryboardConceptAdoptResult {
  readonly outcome: StoryboardPanelAdoptOutcome;
  readonly concept: StoryboardConceptV1 | null;
}

export async function adoptStoryboardConceptRender(
  projectId: string,
  conceptId: string,
  runId: string,
  expectedSourceSha256: string,
  art: Omit<StoryboardConceptArtV1, "runId" | "sourceSha256" | "settledAt">,
  assertLive?: () => void,
): Promise<StoryboardConceptAdoptResult> {
  assertBoardRunId(runId);
  assertBoardSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing", concept: null };
    const concept = findBoardConcept(project, conceptId);
    if (!concept) return { outcome: "missing", concept: null };
    const observed = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(projectId, concept));
    if (observed !== expectedSourceSha256) return { outcome: "diverged", concept };
    if (concept.artRunId === null && concept.art?.runId === runId && sameComfyRef(concept.art.ref, art.ref)) {
      return { outcome: "already-adopted", concept };
    }
    if (concept.artRunId !== runId) return { outcome: "stale", concept };
    const timestamp = now();
    const adopted = withConceptReplaced(project, conceptId, (current) => ({
      ...current,
      art: { ...art, runId, sourceSha256: expectedSourceSha256, settledAt: timestamp },
      artRunId: null,
      renderError: null,
      updatedAt: timestamp,
    }));
    await writeDb(db, assertLive);
    return { outcome: "adopted", concept: adopted };
  });
}

export interface StoryboardConceptFailResult {
  readonly outcome: StoryboardPanelFailOutcome;
  readonly concept: StoryboardConceptV1 | null;
}

export async function failStoryboardConceptRender(
  projectId: string,
  conceptId: string,
  runId: string,
  error: string,
  assertLive?: () => void,
): Promise<StoryboardConceptFailResult> {
  assertBoardRunId(runId);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing", concept: null };
    const concept = findBoardConcept(project, conceptId);
    if (!concept) return { outcome: "missing", concept: null };
    if (concept.artRunId === null && concept.lastRunId === runId && concept.renderError !== null) {
      return { outcome: "already-failed", concept };
    }
    if (concept.artRunId !== runId) return { outcome: "stale", concept };
    const failed = withConceptReplaced(project, conceptId, (current) => ({
      ...current, artRunId: null, renderError: error, updatedAt: now(),
    }));
    await writeDb(db, assertLive);
    return { outcome: "failed", concept: failed };
  });
}

export type StoryboardPanelClaimOutcome =
  | "missing"
  | "busy"
  | "diverged"
  | "already-owned"
  | "claimed";

export interface StoryboardPanelClaimResult {
  readonly outcome: StoryboardPanelClaimOutcome;
  readonly panel: StoryboardPanelV1 | null;
}

/** Atomically claim one panel's sketch slot for one durable Run. */
/**
 * THE CHARACTER A REFERENCE RUN WAS PREPARED WITH (2026-09-04). The store
 * cannot look a character up (that store is another module), so the caller
 * hands in what it resolved and the store verifies everything else it holds:
 * the anchor's hash, the panel's words and seed, the contract, the band's
 * setting, the engine. The admission passes what it staged; the worker's
 * adapter passes what the payload's snapshot carries.
 */
export interface StoryboardPanelClaimOptions {
  readonly referenceCast?: { readonly characterId: string; readonly name: string; readonly sha256: string; readonly byteLength: number; readonly extension: string } | null;
  /**
   * A FILM PANEL'S SKETCH FACTS (`film-sketch@N`, issue #255): the place's picture and the people its plan puts in
   * frame, which this store cannot read either. Handed in the same way; the store composes the rest from the panel and
   * the board it holds, under the facts' own composer version, so a changed plan size, seed or medium still diverges
   * and a Run admitted under an earlier version still claims and adopts under it.
   */
  readonly film?: FilmPanelSketchFactsV1 | null;
}

/**
 * The sha this panel would be drawn under now, by the board's engine; null when
 * the reference engine has no anchor. The contract's one fingerprint, which the
 * staleness read calls too (#165).
 */
function observedStoryboardPanelSourceSha256(
  project: Project,
  panel: StoryboardPanelV1,
  options: StoryboardPanelClaimOptions,
): string | null {
  return storyboardPanelSketchSourceSha256Now({
    project,
    projectNobody: projectCastPolicy(project) === "none",
    board: project.storyboardBoard ?? null,
    panel,
    referenceCast: options.referenceCast ?? null,
    film: options.film ?? null,
  });
}

export async function claimStoryboardPanelRender(
  projectId: string,
  panelId: string,
  runId: string,
  expectedSourceSha256: string,
  options: StoryboardPanelClaimOptions = {},
): Promise<StoryboardPanelClaimResult> {
  assertBoardRunId(runId);
  assertBoardSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing", panel: null };
    const panel = findBoardPanel(project, panelId);
    if (!panel) return { outcome: "missing", panel: null };
    if (panel.artRunId !== null && panel.artRunId !== runId) {
      return { outcome: "busy", panel };
    }
    const observed = observedStoryboardPanelSourceSha256(project, panel, options);
    if (observed !== expectedSourceSha256) return { outcome: "diverged", panel };
    if (panel.artRunId === runId) return { outcome: "already-owned", panel };

    const claimed = withPanelReplaced(project, panelId, (current) => ({
      ...current,
      artRunId: runId,
      lastRunId: runId,
      renderError: null,
      updatedAt: now(),
    }));
    await writeDb(db);
    return { outcome: "claimed", panel: claimed };
  });
}

export type StoryboardPanelAdoptOutcome =
  | "missing"
  | "diverged"
  | "already-adopted"
  | "stale"
  | "adopted";

export interface StoryboardPanelAdoptResult {
  readonly outcome: StoryboardPanelAdoptOutcome;
  readonly panel: StoryboardPanelV1 | null;
}

/** Atomically adopt settled art while the exact Run still owns the panel. */
export async function adoptStoryboardPanelRender(
  projectId: string,
  panelId: string,
  runId: string,
  expectedSourceSha256: string,
  art: Omit<StoryboardPanelArtV1, "runId" | "sourceSha256" | "settledAt">,
  assertLive?: () => void,
  options: StoryboardPanelClaimOptions = {},
): Promise<StoryboardPanelAdoptResult> {
  assertBoardRunId(runId);
  assertBoardSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing", panel: null };
    const panel = findBoardPanel(project, panelId);
    if (!panel) return { outcome: "missing", panel: null };
    const observed = observedStoryboardPanelSourceSha256(project, panel, options);
    if (observed !== expectedSourceSha256) return { outcome: "diverged", panel };
    if (panel.artRunId === null && panel.art?.runId === runId && sameComfyRef(panel.art.ref, art.ref)) {
      return { outcome: "already-adopted", panel };
    }
    if (panel.artRunId !== runId) return { outcome: "stale", panel };

    const timestamp = now();
    const adopted = withPanelReplaced(project, panelId, (current) => ({
      ...current,
      art: { ...art, runId, sourceSha256: expectedSourceSha256, settledAt: timestamp },
      artRunId: null,
      renderError: null,
      updatedAt: timestamp,
    }));
    await writeDb(db, assertLive);
    return { outcome: "adopted", panel: adopted };
  });
}

export type StoryboardPanelFailOutcome = "missing" | "already-failed" | "stale" | "failed";

export interface StoryboardPanelFailResult {
  readonly outcome: StoryboardPanelFailOutcome;
  readonly panel: StoryboardPanelV1 | null;
}

/** Clear only the matching failed Run, preserving any last good art. */
export async function failStoryboardPanelRender(
  projectId: string,
  panelId: string,
  runId: string,
  error: string,
  assertLive?: () => void,
): Promise<StoryboardPanelFailResult> {
  assertBoardRunId(runId);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return { outcome: "missing", panel: null };
    const panel = findBoardPanel(project, panelId);
    if (!panel) return { outcome: "missing", panel: null };
    if (panel.artRunId === null && panel.lastRunId === runId && panel.renderError !== null) {
      return { outcome: "already-failed", panel };
    }
    if (panel.artRunId !== runId) return { outcome: "stale", panel };

    const failed = withPanelReplaced(project, panelId, (current) => ({
      ...current,
      artRunId: null,
      renderError: error,
      updatedAt: now(),
    }));
    await writeDb(db, assertLive);
    return { outcome: "failed", panel: failed };
  });
}


type TimelineEditCommit = { outcome: "saved"; project: Project } | { outcome: "missing" | "busy" | "stale"; project: null };

/** One acceptance writer. Generic Shot edits cannot fabricate review evidence. */
export async function commitStillDirection(projectId:string,shotId:string,expected:string,
  value:StillDirection,verify?:()=>Promise<void>):Promise<TimelineEditCommit>{
  const direction=parseStillDirection(value);
  if(!direction || stillDirectionRevision(direction)!==direction.revision) throw new StoreRefusalError("Invalid accepted still direction.");
  return withLock(async()=>{
    const db=await readDb();const project=db.projects.find(p=>p.id===projectId);
    const shot=project?.shots.find(s=>s.id===shotId);
    if(!project||!shot) return {outcome:"missing",project:null};
    if(shotHasActiveRender(shot)) return {outcome:"busy",project:null};
    if(stillDirectionExpected(project,shot)!==expected || stillDirectionInputConflict(project,shot,direction)) return {outcome:"stale",project:null};
    await verify?.();
    // Freezing legacy motion first prevents accepting a still from rewriting a clip.
    if(!shot.motionPrompt?.trim()) shot.motionPrompt=resolvedLtxMotionPrompt(shot);
    shot.stillDirection=structuredClone(direction);
    shot.prompt=direction.exactInstruction;
    shot.updatedAt=now();project.updatedAt=shot.updatedAt;
    await writeDb(db);return {outcome:"saved",project};
  });
}
/** Exact take/edit CAS. The server supplies the verified-media check, executed
 * inside this same lock after comparing the displayed source. */
export async function commitShotTimelineEdit(projectId: string, shotId: string, expected: string,
  value: TimelineEdit, verify?: () => Promise<void>): Promise<TimelineEditCommit> {
  const edit = parseTimelineEdit(value);
  if (!edit) throw new StoreRefusalError("Invalid timeline edit.");
  return withLock(async () => {
    const db = await readDb(); const project = db.projects.find(p => p.id === projectId);
    const shot = project?.shots.find(s => s.id === shotId);
    if (!project || !shot) return { outcome: "missing", project: null };
    if (shotHasActiveRender(shot)) return { outcome: "busy", project: null };
    if (!project.timelineEditMode || shotTimelineEditExpected(shot, project.timelineEditMode) !== expected
      || edit.outputFps !== project.timelineEditMode.fps || !timelineEditMatchesTake(edit, shot.clip, shot.clipRunId)) return { outcome: "stale", project: null };
    const ordered = [...project.shots].sort((a, b) => a.index - b.index);
    const index = ordered.findIndex(row => row.id === shotId);
    // Only the changed join and its successor can lose handles. An unrelated
    // unfinished Shot must not prevent editing this verified selected take.
    for (const join of [index, index + 1]) {
      const nextEdit = join === index ? edit : parseTimelineEdit(ordered[join]?.clipEdit);
      if (!nextEdit) continue;
      const previous = join === index + 1 ? edit : parseTimelineEdit(ordered[join - 1]?.clipEdit);
      const message = join === 0 && timelineEditHandleFrames(nextEdit) > 0
        ? "The first Shot has no previous Shot to overlap. Set its video and audio overlaps to zero."
        : timelineEditHandleError(nextEdit, previous ? timelineEditDurationFrames(previous) : 0);
      if (message) throw new StoreRefusalError(message);
    }
    await verify?.();
    shot.clipEdit = edit; shot.updatedAt = now(); project.updatedAt = shot.updatedAt;
    await writeDb(db); return { outcome: "saved", project };
  });
}

export async function commitProjectTimelineEdits(projectId: string, expected: string,
  values: { shotId: string; edit: TimelineEdit }[], requestedMode: TimelineEditMode,
  verify?: () => Promise<void>): Promise<TimelineEditCommit> {
  const mode = parseTimelineEditMode(requestedMode);
  if (!mode || !Array.isArray(values) || values.some(v => !v || !parseTimelineEdit(v.edit))) throw new StoreRefusalError("Invalid timeline edit conversion.");
  return withLock(async () => {
    const db = await readDb(); const project = db.projects.find(p => p.id === projectId);
    if (!project) return { outcome: "missing", project: null };
    if (project.shots.some(shotHasActiveRender)) return { outcome: "busy", project: null };
    if (projectTimelineEditExpected(project) !== expected || values.length !== project.shots.length
      || new Set(values.map(v => v.shotId)).size !== values.length || values.length === 0
      || values.some(v => { const shot = project.shots.find(s => s.id === v.shotId); return !shot || v.edit.outputFps !== mode.fps || !timelineEditMatchesTake(v.edit, shot.clip, shot.clipRunId); })) return { outcome: "stale", project: null };
    const edits = new Map(values.map(value => [value.shotId, value.edit]));
    planEditedTimeline([...project.shots].sort((a, b) => a.index - b.index).map(shot => ({ ...shot, clipEdit: edits.get(shot.id)! })), mode);
    await verify?.();
    project.timelineEditMode = mode;
    const stamp = now();
    for (const value of values) { const shot = project.shots.find(s => s.id === value.shotId)!; shot.clipEdit = parseTimelineEdit(value.edit)!; shot.updatedAt = stamp; }
    project.updatedAt = stamp; await writeDb(db); return { outcome: "saved", project };
  });
}

export async function commitProjectBeatGrid(projectId: string, expectedSong: { ref: ComfyRef; attachedAt: string },
  grid: NonNullable<Project["song"]>["beatGrid"] | null): Promise<TimelineEditCommit> {
  if (grid !== null && (!grid || Object.keys(grid).sort().join(",") !== "bpm,offsetSeconds,version" || grid.version !== 1
    || !Number.isFinite(grid.bpm) || grid.bpm < 20 || grid.bpm > 400 || !Number.isFinite(grid.offsetSeconds)
    || grid.offsetSeconds < 0)) throw new StoreRefusalError("Invalid manual beat grid.");
  return withLock(async () => {
    const db = await readDb(); const project = db.projects.find(p => p.id === projectId);
    if (!project) return { outcome: "missing", project: null };
    if (!project.song || !expectedSong || !sameComfyRef(project.song.ref, expectedSong.ref)
      || project.song.attachedAt !== expectedSong.attachedAt) return { outcome: "stale", project: null };
    if (grid && grid.offsetSeconds > project.song.durationSeconds) throw new StoreRefusalError("The first beat must be within the song.");
    if (grid) project.song.beatGrid = grid; else delete project.song.beatGrid;
    project.updatedAt = now(); await writeDb(db); return { outcome: "saved", project };
  });
}
