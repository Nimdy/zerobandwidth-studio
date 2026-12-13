"use client";
import type { ProjectBibleView } from "@/lib/projects/project-bible";
import type { DirectionsProgressV1 } from "@/lib/projects/directions";
import type { StillIdentityLegibilityProjection } from "@/lib/projects/still-identity-legibility-server";
import type { FilmStillPeopleCheck } from "@/lib/projects/film-still-people";
import type { StillProvenance } from "@/lib/projects/still-provenance";
import { isShippedAsset, type StyleAsset, type StyleEntry } from "@/lib/projects/style-input";
import type { StylePick, StylePickSource } from "@/lib/projects/style-picks";
import type { DpChangeSubmission, DpPassPanelChange, DpPassProposal } from "@/lib/projects/dp-pass";
import type { HueRevisionApplied, HueRevisionProposal, HueRevisionSubmission } from "@/lib/projects/hue-revision";
import type { NegationRevisionApplied, NegationRevisionProposal, NegationRevisionSubmission } from "@/lib/projects/negation-revision";
import type { PanelRevisionRefusal } from "@/lib/projects/panel-revision";
import type { StyleDemoReview, StyleDemoState } from "@/lib/projects/style-demo-contract";
import type { DirectorConversationExecution, DirectorConversationMessage, DirectorConversationPostInput, DirectorConversationSnapshot } from "@/lib/director/conversation-types";
import { applyDirectorReadingDelta, DIRECTOR_HELD_READING_HEADER, DIRECTOR_READ_VIEW_HEADER, isDirectorExecutionReading, isDirectorReadingDelta } from "@/lib/director/conversation-delta";

import type {
  StoryboardCastingCardV1,
  StoryboardConceptEngine,
  StoryboardDirectionsV1,
  StoryboardBoardV1,
  StoryboardPanelV1,
  StoryboardSketchFidelity,
  StoryboardSketchEngine,
  StoryboardSketchFigures,
  StoryboardSketchMedium,
  StoryboardAnimaticV1,
  StoryboardSheetV1,
  StoryboardConceptV1,
  StoryboardTreatmentCardV1,
} from "@/lib/projects/storyboard-board-types";
import type {
  StoryboardStyleCandidate,
  StoryboardStyleContractV1,
} from "@/lib/projects/storyboard-style-contract";
import type {
  StoryboardShotPlanV1,
  StoryboardShotPlanWarning,
} from "@/lib/projects/storyboard-shot-plan";
import type { StoryboardPanelEdit } from "@/lib/projects/storyboard-board-contracts";
import type { StoryboardApprovalAcknowledgementInput, StoryboardBoardFinding } from "@/lib/projects/board-lint";
import type { StoryboardApprovalState } from "@/lib/projects/board-approval";
import type { FilmShotOrderDrift } from "@/lib/projects/film-shot-order";
import type { FilmPanelSketchDescription } from "@/lib/projects/film-board-sketch";
import type { FilmDraftOp } from "@/lib/projects/film-plan-draft";
import type { FilmPlanReview } from "@/lib/projects/planning/film-structure-edit";
import type { StoryboardPanelSketchProjection } from "@/lib/projects/storyboard-panel-workflow-package-server";
import type { PlanningArtifact, PlanningJob, PlanningStaleReason } from "@/lib/projects/planning/staleness";
import type { FilmLibraryChange, FilmLibraryCharacterEntry, FilmLibraryLocationEntry } from "@/lib/projects/planning/film-library";
import type { FilmImpactChange, FilmLibraryImpact } from "@/lib/projects/planning/film-library-impact";
import type { FilmLibraryPicks } from "@/lib/projects/types";
import type { PlanningKeyStatus } from "@/lib/projects/planning/planning-route-server";
import type { DirectorStillBindResult, DirectorStillEngineChoices } from "@/lib/projects/planning/director-stills-server";
import type { StillEngine } from "@/lib/projects/still-engine";
import type { TakeReceiptReading, TakeStackPiece, TakeStackRun } from "@/lib/projects/take-stack";
import type { ShotClipEffectsProjection } from "@/lib/projects/shot-clip-effect-workflow-package-server";
import type { ShotExtendTakeProjection } from "@/lib/projects/shot-extend-take-server";
import type { FilmMultishotProjection } from "@/lib/projects/film-multishot-take-server";
import type { ShotRetakeTakeProjection } from "@/lib/projects/shot-retake-take-server";
import type { ClipEffectId } from "@/lib/projects/clip-effects";
import type {
  AddShotInput,
  CreateProjectInput,
  ProjectPatch,
  ShotEdit,
} from "@/lib/projects/contracts";
import type {
  Voice,
  VoiceRecipe,
  Character,
  CharacterConfig,
  CharacterLook,
  CharacterCastFormV1,
  CharacterPose,
  CharacterReferenceVersion,
  CharacterSourceView,
  CharacterUploadView,
  CharacterView,
  ComfyRef,
  DesignAsset,
  DirectorMessage,
  DirectorRunSettingsEvidence,
  Location,
  LocationAngleCandidate,
  LocationAngleReading,
  LocationPicturesReading,
  LocationAngleView,
  LocationConfig,
  LocationView,
  Motion,
  Project,
  RenderLane,
  RenderStatus,
  Shot,
} from "@/lib/projects/types";
import type { ParsedStoryboard } from "@/lib/projects/storyboard";
import type { LocationAngleKind, LocationAngleSetting, LocationAngleSide } from "@/lib/projects/location-angles";
import type {
  SceneBuilderReferenceRole,
  SceneBuilderShotPlanV1,
} from "@/lib/projects/scene-builder-studio-types";
import type { SceneBuilderStyleProofSetProjection } from "@/lib/projects/scene-builder-style-proof-types";
import type {
  CanvasValidationBuildResponse,
  CanvasValidationPreflight,
} from "@/lib/projects/canvas-validation-blueprint";
import type { DirectorPlan } from "@/lib/projects/director-intent";
import type {
  RenderBatchMode,
  RenderBatchState,
} from "@/lib/projects/render-batch-plan";
import type {
  WorkflowCatalogDetailResponse,
  WorkflowCatalogListResponse,
  WorkflowPublicationResult,
  WorkflowPublicationSnapshot,
} from "@/lib/comfy/workflow-catalog-types";
import type { LtxReferenceGraphContract } from "@/lib/projects/ltx-recovery-lane";
import { characterReferenceVersionKey } from "@/lib/projects/character-source";
import {
  promptCandidateAcceptanceInput,
  type AcceptPromptCandidateResult,
  type IssueLtxI2vPromptCandidateInput,
  type IssueLtxI2vPromptCandidateResult,
  type LtxI2vPromptCandidate,
} from "@/lib/projects/prompt-authorship";
import {
  characterSideProfileAcceptanceProof,
  type AcceptCharacterSideProfileCandidateResponse,
  type CharacterSideProfileCandidate,
  type CharacterSideProfileCandidateAcceptance,
  type CharacterSideProfileProjection,
  type IssueCharacterSideProfileCandidateResponse,
} from "@/lib/projects/character-side-profile-candidate";
import {
  characterSideProfileRunAuthorizationProof,
} from "@/lib/projects/character-side-profile-run-authorization";
import {
  characterSideProfileHumanReviewInput,
  type CharacterSideProfileReviewAnswers,
} from "@/lib/projects/character-side-profile-review-contract";
import type {
  CharacterSideProfileRunOutputProjection,
} from "@/lib/projects/character-side-profile-run-output";
import {
  CHARACTER_SIDE_PROFILE_ADOPTION_COMMAND_VERSION,
  characterSideProfileAdoptionProof,
  type CharacterSideProfileAdoptionResponse,
} from "@/lib/projects/character-side-profile-adoption-contract";
import {
  characterManagedReferenceAcceptanceProof,
  characterHeadshotAcceptanceProof,
  type AcceptCharacterManagedReferenceCandidateResponse,
  type AcceptCharacterHeadshotCandidateResponse,
  type CharacterManagedReferenceCandidate,
  type CharacterManagedReferenceCandidateAcceptance,
  type CharacterManagedReferenceProjection,
  type CharacterHeadshotCandidate,
  type CharacterHeadshotCandidateAcceptance,
  type CharacterHeadshotProjection,
  type IssueCharacterManagedReferenceCandidateResponse,
  type IssueCharacterHeadshotCandidateResponse,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  characterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceTargetLabel,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterManagedReferenceHumanReviewInput,
  characterHeadshotHumanReviewInput,
  type CharacterManagedReferenceReviewAnswers,
  type CharacterHeadshotReviewAnswers,
} from "@/lib/projects/character-managed-reference-review-contract";
import type {
  CharacterManagedReferenceRunOutputProjection,
  CharacterHeadshotRunOutputProjection,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION,
  CHARACTER_HEADSHOT_ADOPTION_COMMAND_VERSION,
  characterManagedReferenceAdoptionProof,
  characterHeadshotAdoptionProof,
  type CharacterManagedReferenceAdoptionResponse,
  type CharacterHeadshotAdoptionResponse,
} from "@/lib/projects/character-managed-reference-adoption-contract";
import {
  projectKeyframeConditionedHumanReviewInput,
  type ProjectKeyframeConditionedReviewAnswers,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";
import type {
  ProjectKeyframeConditionedRunOutputProjection,
} from "@/lib/projects/project-keyframe-conditioned-run-output";
import {
  PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION,
  createProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  PROJECT_KEYFRAME_CONDITIONED_QUALIFICATION_INPUT_VERSION,
  projectKeyframeConditionedQualificationInput,
  type ProjectKeyframeConditionedQualificationIssueResult,
  type ProjectKeyframeConditionedQualificationProjection,
} from "@/lib/projects/project-keyframe-conditioned-qualification-contract";

export interface ApiErrorDetails {
  status: number;
  activeShotIds?: string[];
  activeJobs?: Array<{
    id: string;
    kind: string;
    status: string;
    resourceType: string | null;
    shotId: string | null;
    updatedAt: string;
  }>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly details: ApiErrorDetails;

  constructor(message: string, details: ApiErrorDetails) {
    super(message);
    this.name = "ApiError";
    this.status = details.status;
    this.details = details;
  }
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value
    : undefined;
}

function activeJobs(value: unknown): ApiErrorDetails["activeJobs"] {
  if (!Array.isArray(value)) return undefined;
  const jobs = value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    if (
      typeof row.id !== "string"
      || typeof row.kind !== "string"
      || typeof row.status !== "string"
      || !(typeof row.resourceType === "string" || row.resourceType === null)
      || !(typeof row.shotId === "string" || row.shotId === null)
      || typeof row.updatedAt !== "string"
    ) return [];
    return [{
      id: row.id,
      kind: row.kind,
      status: row.status,
      resourceType: row.resourceType,
      shotId: row.shotId,
      updatedAt: row.updatedAt,
    }];
  });
  return jobs.length === value.length ? jobs : undefined;
}

/** Parse a JSON response, throwing a useful message on error. */
async function jsonOrThrow<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (body && typeof body === "object" && "error" in body
        ? (body as { error: string }).error
        : null) ?? `Request failed (${res.status})`;
    const objectBody = body && typeof body === "object" && !Array.isArray(body)
      ? body as Record<string, unknown>
      : {};
    throw new ApiError(message, {
      status: res.status,
      activeShotIds: stringArray(objectBody.activeShotIds),
      activeJobs: activeJobs(objectBody.activeJobs),
    });
  }
  return body as T;
}

// ── Signal Lab ────────────────────────────────────────────────────────────────

export async function listSignalTracks(): Promise<
  import("@/lib/signal/types").SignalTrack[]
> {
  const res = await fetch("/api/signal");
  return (
    await jsonOrThrow<{ tracks: import("@/lib/signal/types").SignalTrack[] }>(
      res,
    )
  ).tracks;
}

export async function composeSignalTrack(
  name: string,
  controls: Partial<import("@/lib/signal/types").SignalControls>,
  audition = true,
  useBrain = false,
  blank = false,
): Promise<{
  track: import("@/lib/signal/types").SignalTrack;
  auditionNote: string | null;
}> {
  const res = await fetch("/api/signal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, controls, audition, useBrain, blank }),
  });
  return jsonOrThrow(res);
}

export async function patchSignalTrack(
  trackId: string,
  patch: {
    name?: string;
    controls?: Partial<import("@/lib/signal/types").SignalControls>;
    regenerateLaneId?: string;
    variation?: number;
    lane?: {
      id: string;
      muted?: boolean;
      locked?: boolean;
      gain?: number;
      pan?: number;
      voice?: string;
    };
    pattern?: {
      laneId: string;
      sectionId: string;
      events: import("@/lib/signal/types").StepEvent[];
    };
    section?: Record<string, unknown>;
    fades?: { inSec?: number; outSec?: number };
    sweep?: {
      laneId: string;
      sectionId: string;
      param?: "lowpass" | "highpass";
      fromHz?: number;
      toHz?: number;
      clear?: boolean;
    };
    laneSection?: { laneId: string; sectionId: string; muted: boolean };
    cellFade?: {
      laneId: string;
      sectionId: string;
      fade: "in" | "out" | null;
      bars?: number;
    };
    soloLane?: { laneId: string } | { clear: true };
    sample?: Record<string, unknown>;
    restore?: boolean;
  },
): Promise<import("@/lib/signal/types").SignalTrack> {
  const res = await fetch(`/api/signal/${trackId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (
    await jsonOrThrow<{ track: import("@/lib/signal/types").SignalTrack }>(res)
  ).track;
}

export async function deleteSignalTrack(trackId: string): Promise<void> {
  const res = await fetch(`/api/signal/${trackId}`, { method: "DELETE" });
  await jsonOrThrow<{ ok: boolean }>(res);
}

export async function renderSignalTrack(
  trackId: string,
  loudness: "streaming" | "club" = "streaming",
): Promise<{
  track: import("@/lib/signal/types").SignalTrack;
  warnings: string[];
}> {
  const res = await fetch(`/api/signal/${trackId}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ loudness }),
  });
  return jsonOrThrow(res);
}

/** Render N candidate-seed excerpts for ear-comparison (variation browser). */
export async function signalVariations(
  trackId: string,
  count = 4,
): Promise<
  { seed: number; filename: string; score: number; seconds: number }[]
> {
  const res = await fetch(`/api/signal/${trackId}/variations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ count }),
  });
  return (
    await jsonOrThrow<{
      variations: {
        seed: number;
        filename: string;
        score: number;
        seconds: number;
      }[];
    }>(res)
  ).variations;
}

/** Browse audio files under public/ (stems, songs) for the layer picker. */
export async function listPublicAudioFiles(): Promise<
  { path: string; name: string; sizeMB: number }[]
> {
  const res = await fetch("/api/signal/audio-files");
  return (
    await jsonOrThrow<{
      files: { path: string; name: string; sizeMB: number }[];
    }>(res)
  ).files;
}

/** Render every audible lane solo as a 24-bit stem WAV (take-to-DAW path). */
export async function exportSignalStems(
  trackId: string,
): Promise<
  { laneId: string; name: string; filename: string; seconds: number }[]
> {
  const res = await fetch(`/api/signal/${trackId}/stems`, { method: "POST" });
  return (
    await jsonOrThrow<{
      stems: {
        laneId: string;
        name: string;
        filename: string;
        seconds: number;
      }[];
    }>(res)
  ).stems;
}

/** Director-style tweak: "make the drop harder" → brain-mapped bounded ops. */
export async function directSignalTrack(
  trackId: string,
  instruction: string,
): Promise<{ track: import("@/lib/signal/types").SignalTrack; note: string }> {
  const res = await fetch(`/api/signal/${trackId}/direct`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ instruction }),
  });
  return jsonOrThrow(res);
}

export async function fetchProjects(): Promise<Project[]> {
  const res = await fetch("/api/projects");
  return (await jsonOrThrow<{ projects: Project[] }>(res)).projects;
}

export async function fetchProject(projectId: string): Promise<Project> {
  const res = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
  return (await jsonOrThrow<{ project: Project }>(res)).project;
}

export async function getCanvasValidationPreflight(
  projectId: string,
): Promise<CanvasValidationPreflight> {
  const res = await fetch(`/api/projects/${projectId}/validation-suite`, {
    cache: "no-store",
  });
  return (await jsonOrThrow<{ preflight: CanvasValidationPreflight }>(res)).preflight;
}

export async function buildCanvasValidationSuite(
  projectId: string,
  blueprintSha256: string,
): Promise<CanvasValidationBuildResponse> {
  const res = await fetch(`/api/projects/${projectId}/validation-suite`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ blueprintSha256 }),
  });
  return jsonOrThrow<CanvasValidationBuildResponse>(res);
}

export async function createProject(
  input: CreateProjectInput,
): Promise<Project> {
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await jsonOrThrow<{ project: Project }>(res)).project;
}

/** What the Director has read of the manifest, section by section (#166). */
export async function fetchProjectBible(projectId: string): Promise<ProjectBibleView> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/bible`, { cache: "no-store" });
  return (await jsonOrThrow<{ bible: ProjectBibleView }>(res)).bible;
}

/** Read one section on the local brain: the one named, else the first not read. */
export async function readProjectBibleSection(
  projectId: string,
  sectionIndex?: number,
): Promise<{ bible: ProjectBibleView; readSection: number | null }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/bible`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sectionIndex === undefined ? {} : { sectionIndex }),
  });
  return jsonOrThrow<{ bible: ProjectBibleView; readSection: number | null }>(res);
}

/** Direction A / B / C (#167): write three from the Project Bible on the local brain, replacing the last set. */
export async function writeStoryboardDirections(
  projectId: string,
  note?: string,
): Promise<{ directions: StoryboardDirectionsV1; dropped: readonly { what: string; reason: string }[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/directions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(note ? { note } : {}),
  });
  return jsonOrThrow(res);
}

/**
 * The directions as the Look stage reads them: the set, how much of the
 * manifest is read, the models this machine draws frames with, and the writing
 * pass as it runs (null before the first).
 */
export async function fetchStoryboardDirectionsState(projectId: string): Promise<{
  directions: StoryboardDirectionsV1 | null;
  bible: { read: number; total: number; complete: boolean };
  engines: readonly StoryboardConceptEngine[];
  defaultEngine: StoryboardConceptEngine;
  progress: DirectionsProgressV1 | null;
}> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/directions`, { cache: "no-store" });
  const body = await jsonOrThrow<Awaited<ReturnType<typeof fetchStoryboardDirectionsState>>>(res);
  return { ...body, progress: body.progress ?? null };
}

/** An option's four key frames as concepts, created once; drawing each is the concept lane's own admission. */
export async function prepareStoryboardDirectionFrames(
  projectId: string,
  optionId: string,
  drawing: { readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean } = {},
): Promise<{ directions: StoryboardDirectionsV1; conceptIds: readonly string[]; engine: StoryboardConceptEngine }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/directions/frames`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ optionId, ...(drawing.engine ? { engine: drawing.engine } : {}), ...(drawing.redraw ? { redraw: true } : {}) }),
  });
  return jsonOrThrow(res);
}

/** One key frame, ready to draw again: a fresh seed, the engine, and new words when both are given. */
export async function redrawStoryboardDirectionFrame(
  projectId: string,
  frame: { readonly optionId: string; readonly frameIndex: number; readonly engine?: StoryboardConceptEngine; readonly subject?: string; readonly picture?: string },
): Promise<{ directions: StoryboardDirectionsV1; conceptId: string; engine: StoryboardConceptEngine }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/directions/frames/redraw`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(frame),
  });
  return jsonOrThrow(res);
}

/** The artist chooses a direction: it becomes the treatment card and the look. */
export async function chooseStoryboardDirection(
  projectId: string,
  optionId: string,
  expectedCreatedAt: string,
): Promise<{ board: StoryboardBoardV1 }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/directions/choose`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ optionId, expectedCreatedAt }),
  });
  return jsonOrThrow(res);
}

export async function patchProject(
  projectId: string,
  patch: ProjectPatch,
  expectedFinalCut?: Pick<NonNullable<Project["finalCut"]>, "ref" | "createdAt">,
): Promise<Project> {
  const res = await fetch(`/api/projects/${projectId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...patch, ...(expectedFinalCut === undefined ? {} : { expectedFinalCut }) }),
  });
  return (await jsonOrThrow<{ project: Project }>(res)).project;
}

/**
 * THE FILM'S LIBRARY, as `GET /api/projects/[id]/film-library` answers it
 * (read by `components/workspace/use-film-library.ts`; the picks are written
 * with `patchProject({ filmLibrary })`): the existing places/worlds and
 * characters this film uses -- the adopted story's library bindings and the
 * artist's picks, each with its `source` -- every place with the colours
 * MEASURED from its picture by code (`palette`, empty without a readable image;
 * `paletteMeasurement` says how and from which image bytes). A read only.
 */
export interface FilmLibraryView {
  readonly picks: FilmLibraryPicks;
  readonly locations: readonly FilmLibraryLocationEntry[];
  readonly characters: readonly FilmLibraryCharacterEntry[];
  /** Picked or adopted ids no longer in the library. */
  readonly missing: { readonly locationIds: readonly string[]; readonly characterIds: readonly string[] };
  /** Why the adopted story's bindings could not be read, when they could not; the picks are still listed. */
  readonly adoptedError: string | null;
  readonly limits: { readonly locations: number; readonly characters: number };
  /** The swaps and removals this film made (`filmLibrary.overrides`), resolved by name; empty when none. */
  readonly changed: readonly FilmLibraryChange[];
}

/**
 * WHAT A CHANGE TO YOUR WORLD WOULD PUT OUT OF DATE, before it is saved
 * (`POST /api/projects/[id]/film-library/preview`). A read: nothing is written.
 */
export async function previewFilmLibraryChange(projectId: string, filmLibrary: FilmLibraryPicks): Promise<{ impact: FilmLibraryImpact; changes: FilmImpactChange[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/film-library/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filmLibrary }),
  });
  return jsonOrThrow(res);
}

/**
 * "Update · keeps your choices": a DRAFT of the look or the cast design that copies the accepted version with only
 * the swapped or removed library binding replaced (`POST /api/projects/[id]/film-library/carry-forward`). Nothing is
 * accepted; the artist accepts the draft with one press (`acceptPlanningStage`, with `choice` on the look).
 */
export async function carryFilmLibraryForward(projectId: string, stage: string): Promise<{ artifact: PlanningArtifact; diff: string[]; choice: string | null }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/film-library/carry-forward`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stage }),
  });
  return jsonOrThrow(res);
}

/** "Use the pictures from my look": each place takes its look's picture and is written again from it. */
export async function takeFilmLookPictures(projectId: string): Promise<{ places: string[]; failed: string | null }> {
  return jsonOrThrow(await fetch(`/api/projects/${encodeURIComponent(projectId)}/film-library/look-pictures`, { method: "POST" }));
}

export async function deleteProject(projectId: string): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
  await jsonOrThrow(res);
}

/** Stitch the project's clips + song into one MP4. Long-running (ffmpeg). */

export async function restoreShotTake(
  projectId: string,
  shotId: string,
  createdAt: string,
): Promise<Shot> {
  const res = await fetch(
    `/api/projects/${projectId}/shots/${shotId}/restore-take`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ createdAt }),
    },
  );
  return (await jsonOrThrow<{ shot: Shot }>(res)).shot;
}

/** Which Creative Lab clip effects this machine runs; empty everywhere but the DGX Spark. */
export async function fetchClipEffectsOnThisMachine(): Promise<readonly ClipEffectId[]> {
  const res = await fetch("/api/clip-effects", { cache: "no-store" });
  return (await jsonOrThrow<{ effects: ClipEffectId[] }>(res)).effects;
}

export async function fetchShotClipEffects(projectId: string, shotId: string): Promise<ShotClipEffectsProjection> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/clip-effects`, { cache: "no-store" });
  return jsonOrThrow<ShotClipEffectsProjection>(res);
}

/** Admit one Creative Lab effect on the Shot's current clip with the artist's exact accepted instruction. */
export async function runShotClipEffect(
  projectId: string,
  shotId: string,
  request: { effectId: ClipEffectId; instruction: string; seed: number; shortSide: number; loraStrength: number },
): Promise<ShotClipEffectsProjection> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/clip-effects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  return jsonOrThrow<ShotClipEffectsProjection>(res);
}

/** Use a finished effect result as the Shot's clip (op use, which also returns the Shot), stop a running one (op stop), or carry on a stalled windowed one (op resume). */
export async function changeShotClipEffect(
  projectId: string,
  shotId: string,
  candidateId: string,
  op: "use" | "stop" | "resume",
): Promise<ShotClipEffectsProjection & { shot?: Shot }> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/clip-effects/${candidateId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op }),
  });
  return jsonOrThrow<ShotClipEffectsProjection & { shot?: Shot }>(res);
}

/** What making this Shot's take longer offers here, and its longer takes so far. */
export async function fetchShotExtendTakes(projectId: string, shotId: string): Promise<ShotExtendTakeProjection> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/extend`, { cache: "no-store" });
  return jsonOrThrow<ShotExtendTakeProjection>(res);
}

/** Carry the Shot's clip on past its last frame by one offered length, with the artist's exact words and a seed. */
export async function runShotExtendTake(
  projectId: string,
  shotId: string,
  request: { extendSeconds: number; instruction: string; seed: number },
): Promise<ShotExtendTakeProjection> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/extend`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  return jsonOrThrow<ShotExtendTakeProjection>(res);
}

/** Use a finished longer take as the Shot's take (op use, which also returns the Shot), or stop a running one (op stop). */
export async function changeShotExtendTake(
  projectId: string,
  shotId: string,
  candidateId: string,
  op: "use" | "stop",
): Promise<ShotExtendTakeProjection & { shot?: Shot }> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/extend/${candidateId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op }),
  });
  return jsonOrThrow<ShotExtendTakeProjection & { shot?: Shot }>(res);
}

/** Shooting this Shot with the next shots of its scene as one take: the groups it can be in, and its multi-shot takes so far. */
export async function fetchFilmMultishot(projectId: string, shotId: string): Promise<FilmMultishotProjection> {
  const res = await fetch(`/api/projects/${projectId}/film/multishot?shot=${encodeURIComponent(shotId)}`, { cache: "no-store" });
  return jsonOrThrow<FilmMultishotProjection>(res);
}

/** Draw 2-4 consecutive shots of one scene as one take, with the artist's exact paragraph and a seed. */
export async function shootFilmMultishot(
  projectId: string,
  request: { shotIds: readonly string[]; paragraph: string; seed: number },
): Promise<FilmMultishotProjection> {
  const res = await fetch(`/api/projects/${projectId}/film/multishot`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "shoot", ...request }),
  });
  return jsonOrThrow<FilmMultishotProjection>(res);
}

/** Use one shot's piece as its take (returns the Shot too), cut a finished take into its pieces again, or stop one. */
export async function changeFilmMultishot(
  projectId: string,
  shotId: string,
  candidateId: string,
  action: "use" | "cut" | "stop",
): Promise<FilmMultishotProjection & { shot?: Shot }> {
  const res = await fetch(`/api/projects/${projectId}/film/multishot`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, shotId, candidateId }),
  });
  return jsonOrThrow<FilmMultishotProjection & { shot?: Shot }>(res);
}

/** What retaking a stretch of this Shot's take offers here, and its retakes so far. */
export async function fetchShotRetakeTakes(projectId: string, shotId: string): Promise<ShotRetakeTakeProjection> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/retake`, { cache: "no-store" });
  return jsonOrThrow<ShotRetakeTakeProjection>(res);
}

/**
 * Redraw one stretch of the Shot's clip, pictures only: a "fix" inside the take with the shot's own words, or an "end"
 * that runs to the take's end with the artist's words; the seed shown before the press.
 */
export async function runShotRetakeTake(
  projectId: string,
  shotId: string,
  request:
    | { intent: "fix"; startSeconds: number; endSeconds: number; instruction: string; seed: number }
    | { intent: "end"; startSeconds: number; instruction: string; seed: number },
): Promise<ShotRetakeTakeProjection> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/retake`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  return jsonOrThrow<ShotRetakeTakeProjection>(res);
}

/** Use a finished retake as the Shot's take (op use, which also returns the Shot), stop a running one, or discard a settled one. */
export async function changeShotRetakeTake(
  projectId: string,
  shotId: string,
  candidateId: string,
  op: "use" | "stop" | "discard",
): Promise<ShotRetakeTakeProjection & { shot?: Shot }> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}/retake/${candidateId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op }),
  });
  return jsonOrThrow<ShotRetakeTakeProjection & { shot?: Shot }>(res);
}

export async function motionPolishShotClip(
  projectId: string,
  shotId: string,
  fps: number,
): Promise<Shot> {
  const res = await fetch(
    `/api/projects/${projectId}/shots/${shotId}/enhance`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fps }),
    },
  );
  return (await jsonOrThrow<{ shot: Shot }>(res)).shot;
}

/** Cancel active Motion Polish; if none is running, clear the stored preview. */
export async function cancelShotMotionPolish(
  projectId: string,
  shotId: string,
): Promise<Shot | null> {
  const res = await fetch(
    `/api/projects/${projectId}/shots/${shotId}/enhance`,
    {
      method: "DELETE",
    },
  );
  const data = await jsonOrThrow<{ shot?: Shot; cancelled?: boolean }>(res);
  return data.shot ?? null;
}

/** @deprecated Stored endpoint/name compatibility; use motionPolishShotClip. */
export const enhanceShotClip = motionPolishShotClip;
/** @deprecated Stored endpoint/name compatibility; use cancelShotMotionPolish. */
export const cancelShotEnhance = cancelShotMotionPolish;

export async function stopShotRender(
  projectId: string,
  shotId: string,
): Promise<{ stopped: boolean; stopRequested?: boolean; reason?: string }> {
  const res = await fetch(
    `/api/projects/${projectId}/shots/${shotId}/render-stop`,
    {
      method: "POST",
    },
  );
  return jsonOrThrow(res);
}

/** The shot's still and clip Runs, newest first, as takes (`takeStack` joins them to the shot). A read. */
export async function fetchShotTakeRuns(projectId: string, shotId: string): Promise<TakeStackRun[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/takes`, { cache: "no-store" });
  return (await jsonOrThrow<{ runs: TakeStackRun[] }>(res)).runs;
}

/** The same read with the shot's multi-shot pieces (`takeStack`'s `pieces`): each names the take and Run it was cut from. */
export async function fetchShotTakes(projectId: string, shotId: string): Promise<{ runs: TakeStackRun[]; pieces: TakeStackPiece[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/takes`, { cache: "no-store" });
  const body = await jsonOrThrow<{ runs: TakeStackRun[]; pieces?: TakeStackPiece[] }>(res);
  return { runs: body.runs, pieces: body.pieces ?? [] };
}

/** What the compared takes' receipts say: the words each bound, a recorded head angle, a recorded verdict. A read. */
export async function fetchTakeReceipts(projectId: string, shotId: string, runIds: readonly string[]): Promise<TakeReceiptReading[]> {
  const query = new URLSearchParams(runIds.map((runId) => ["run", runId]));
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/takes/receipts?${query}`, { cache: "no-store" });
  return (await jsonOrThrow<{ receipts: TakeReceiptReading[] }>(res)).receipts;
}

/**
 * Make an earlier still the shot's still again, from the Run that drew it (`restore-still`): the server checks the file's
 * bytes against that Run's recorded digest first, and refuses while the shot renders.
 */
export async function restoreShotStill(projectId: string, shotId: string, runId: string): Promise<Shot> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/restore-still`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId }),
  });
  return (await jsonOrThrow<{ shot: Shot }>(res)).shot;
}

/* The timeline's drag and its Restore order make Shot order proposals (P3, `proposeShotOrder`); `shots/reorder`
 * stays a route for scripts and the live suite, with no browser caller. */

/** Reorder scenes: `order` = the existing scene numbers in their new order (e.g. [2,1,3]). */
export async function reorderScenes(
  projectId: string,
  order: number[],
): Promise<{ project: Project }> {
  const res = await fetch(`/api/projects/${projectId}/scenes/reorder`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order }),
  });
  return jsonOrThrow(res);
}

export async function exportProject(
  projectId: string,
  aspect?: "16:9" | "9:16" | "1:1",
  crossfade = 0,
  enhance = false,
  enhanceFps?: number,
): Promise<{ ref: ComfyRef; clips: number; project?: Project }> {
  const res = await fetch(`/api/projects/${projectId}/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(aspect ? { aspect } : {}),
      crossfade,
      enhance,
      enhanceFps,
    }),
  });
  return jsonOrThrow<{ ref: ComfyRef; clips: number; project?: Project }>(res);
}

/** Auto-storyboard the whole song from a one-line concept (local, no LLM). */

/** Snap all shots' cuts to the song's beat grid. */

export interface RenderBatchResponse {
  batch: RenderBatchState;
  project: Project;
}

export async function getRenderBatch(
  projectId: string,
): Promise<RenderBatchResponse> {
  const res = await fetch(`/api/projects/${projectId}/render-batch`, {
    cache: "no-store",
  });
  return jsonOrThrow<RenderBatchResponse>(res);
}

export async function startRenderBatch(
  projectId: string,
  mode: RenderBatchMode,
): Promise<RenderBatchResponse> {
  const res = await fetch(`/api/projects/${projectId}/render-batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  return jsonOrThrow<RenderBatchResponse>(res);
}

/** Explicitly resume a persisted batch; ordinary status GETs are read-only. */
export async function resumeRenderBatch(
  projectId: string,
): Promise<RenderBatchResponse> {
  const res = await fetch(`/api/projects/${projectId}/render-batch`, {
    method: "PATCH",
  });
  return jsonOrThrow<RenderBatchResponse>(res);
}

export async function stopRenderBatch(
  projectId: string,
): Promise<RenderBatchResponse> {
  const res = await fetch(`/api/projects/${projectId}/render-batch`, {
    method: "DELETE",
  });
  return jsonOrThrow<RenderBatchResponse>(res);
}

/** AI Director: parse a storyboard without creating shots (for preview). */
export async function previewStoryboard(
  projectId: string,
  text: string,
): Promise<ParsedStoryboard> {
  const res = await fetch(`/api/projects/${projectId}/storyboard`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, preview: true }),
  });
  return (await jsonOrThrow<{ parsed: ParsedStoryboard }>(res)).parsed;
}

/** AI Director: parse a storyboard and auto-build the full scene list. */
/**
 * A pasted storyboard becomes PANELS on the board, not shots.
 *
 * Renamed from `buildShotsFromStoryboard` on 2026-08-29 with the route it
 * calls. The old name described a second door into the shot list that skipped
 * approval, the locked look, per-panel shot size and the framing warnings; the
 * producer now sketches, approves, and builds through the one processor.
 */
export async function importStoryboardPanels(
  projectId: string,
  text: string,
  replace = false,
): Promise<{ board: StoryboardBoardV1; count: number; warnings?: string[] }> {
  const res = await fetch(`/api/projects/${projectId}/storyboard`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, replace }),
  });
  return jsonOrThrow<{ board: StoryboardBoardV1; count: number; warnings?: string[] }>(res);
}

/** Admit a producer-declared Reference Pack analysis; worker progress is polled separately. */
export async function analyzeSceneBuilderReferencePack(
  projectId: string,
  sources: Array<{ file: File; role: SceneBuilderReferenceRole }>,
  scope: { kind: "project" } | { kind: "scene"; sceneNumber: number },
  options: { batchId: string; baseSessionId?: string },
): Promise<{ batchId: string }> {
  const form = new FormData();
  for (const source of sources) {
    form.append("files", source.file);
    form.append("roles", source.role);
  }
  form.set("scope", scope.kind);
  if (scope.kind === "scene") form.set("sceneNumber", String(scope.sceneNumber));
  form.set("batchId", options.batchId);
  if (options.baseSessionId) form.set("baseSessionId", options.baseSessionId);
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio`, {
    method: "POST",
    body: form,
  }));
}

/** Read the durable operational ledger for one Reference Pack analysis. */
export async function getSceneBuilderAnalysisProgress(
  projectId: string,
  batchId: string,
): Promise<import("@/lib/projects/scene-builder-studio-types").SceneBuilderAnalysisProgressV1> {
  return jsonOrThrow(await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/scene-builder/studio/analysis/${encodeURIComponent(batchId)}`,
    { cache: "no-store" },
  ));
}

/** Check the CPU-VLM prerequisite without opening an analysis Run. */
export async function getSceneBuilderAnalysisReadiness(
  projectId: string,
): Promise<{
  service: {
    id: "vlm";
    name: string;
    running: boolean;
    port: number;
    requiredFor: string;
    startup: string;
    hostMemory?: {
      ok: boolean;
      availableGb: number | null;
      minAvailableGb: number;
      message?: string;
    };
  };
}> {
  return jsonOrThrow(await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/scene-builder/studio`,
    { cache: "no-store" },
  ));
}

/** Cancel the exact in-flight CPU Reference Pack analysis. */
export async function cancelSceneBuilderAnalysis(
  projectId: string,
  batchId: string,
): Promise<import("@/lib/projects/scene-builder-studio-types").SceneBuilderAnalysisProgressV1> {
  return jsonOrThrow(await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/scene-builder/studio/analysis/${encodeURIComponent(batchId)}`,
    { method: "DELETE" },
  ));
}

/** Select exactly one analyzed style concept; never queues media. */
export async function selectSceneBuilderStyle(
  projectId: string,
  sessionId: string,
  input: { conceptId: string; sourceSetSha256: string; conceptSetSha256: string },
): Promise<{ project: Project }> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/style`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }));
}

/** Bind one reviewed Reference Pack source as exact visual authority; CPU-only. */
export async function selectSceneBuilderStyleAnchor(
  projectId: string,
  sessionId: string,
  input: { sourceArtifactId: string; sourceSetSha256: string; conceptSetSha256: string },
): Promise<{ project: Project }> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/style-anchor`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }));
}

export async function getSceneBuilderStyleProof(
  projectId: string,
  sessionId: string,
): Promise<SceneBuilderStyleProofSetProjection> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/style-proof/runs`, {
    cache: "no-store",
  }));
}

/** Admit one guarded, fixed-Recipe visual comparison batch. */
export async function generateSceneBuilderStyleProof(
  projectId: string,
  sessionId: string,
): Promise<SceneBuilderStyleProofSetProjection> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/style-proof/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }));
}

export async function decideSceneBuilderStyleProof(
  projectId: string,
  sessionId: string,
  runId: string,
  decision: "use-new" | "discard",
  note?: string,
): Promise<{ project: Project | null; projection: SceneBuilderStyleProofSetProjection }> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/style-proof/runs/${runId}/decision`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, note: note?.trim() || null }),
  }));
}

/** Plan semantic, LTX-sized Shots through the orchestrated local VLM lane after a Style Proof is approved. */
export async function planSceneBuilderShots(
  projectId: string,
  sessionId: string,
  scope?: { kind: "all" } | { kind: "batch"; count: number } | { kind: "scene"; sceneId: string },
): Promise<{ project: Project; planningJobId: string; status: string; plan?: SceneBuilderShotPlanV1 }> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/shot-plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scope ? { scope } : {}),
  }));
}

/** Stop the active durable semantic Shot planning Run. */
export async function cancelSceneBuilderShotPlanning(
  projectId: string,
  sessionId: string,
): Promise<{ project: Project | null; stopped: boolean; planningJobId?: string }> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/shot-plan`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
  }));
}

/** Adopt the exact reviewed semantic plan as draft Shot configuration only. */
export async function adoptSceneBuilderShotPlan(
  projectId: string,
  sessionId: string,
  shotPlanId: string,
  replaceProject: boolean,
): Promise<{ board: StoryboardBoardV1; count: number; notes: string[] }> {
  return jsonOrThrow(await fetch(`/api/projects/${projectId}/scene-builder/studio/${sessionId}/adopt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shotPlanId, replaceProject }),
  }));
}

// ── Character library ─────────────────────────────────────────────────────────

export interface CharacterRenderStatus {
  phase: "idle" | "queued" | "rendering" | "completed" | "failed" | "unknown";
  character: Character | null;
  error?: string | null;
  /** How many views failed this poll (multi-view generation). */
  failed?: number;
}

export interface CharacterLookRunProjection {
  id: string;
  status: "admitting" | "queued" | "claimed" | "running" | "succeeded" | "failed" | "stopped";
  promptId: string | null;
  recipeId: string;
  recipeVersion: string;
  packageId: string;
  revisionId: string;
  bindings: readonly { slotId: string; value: unknown }[];
  seed: number;
  sourceSha256: string;
  planSha256: string;
  headshotSha256: string;
  fullBodySha256: string;
  currentImageSha256: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  receiptPath: string;
}

export interface CharacterLookWorkflowProjection {
  phase:
    | "idle"
    | "admitting"
    | "queued"
    | "rendering"
    | "finalizing"
    | "completed"
    | "adopted"
    | "discarded"
    | "failed"
    | "held";
  character: Character;
  look: CharacterLook;
  run: CharacterLookRunProjection | null;
  candidate: {
    runId: string;
    href: string;
    sha256: string;
    byteLength: number;
    outputReceiptEventId: string;
  } | null;
  decision: {
    decision: "use-new" | "discard";
    eventId: string;
    actor: string;
    note: string | null;
    recordedAt: string;
  } | null;
  sourceCurrent: boolean;
  error: string | null;
  /** What Generate would do on this machine: the lane and the exact words it binds for the plan as saved (2026-09-29). */
  lane?: {
    engine: "qwen-image-edit" | "flux2-klein-base";
    label: string;
    recipeId: string;
    words: string;
    pictures: readonly ["full body" | "headshot", "full body" | "headshot"];
    canvas: { width: number; height: number } | null;
  };
}

export async function listCharacters(): Promise<Character[]> {
  const res = await fetch("/api/characters", { cache: "no-store" });
  return (await jsonOrThrow<{ characters: Character[] }>(res)).characters;
}

export async function newCharacter(input: {
  name: string;
  description: string;
  config?: CharacterConfig;
}): Promise<Character> {
  const res = await fetch("/api/characters", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await jsonOrThrow<{ character: Character }>(res)).character;
}

export async function editCharacter(
  id: string,
  patch: {
    name?: string;
    description?: string;
    config?: CharacterConfig;
    /** Pose-wireframe settings; null clears them from the record. */
    pose?: CharacterPose | null;
    /** What the character IS for casting (the Director casts by it); null clears it. */
    castForm?: CharacterCastFormV1 | null;
  },
): Promise<Character> {
  const res = await fetch(`/api/characters/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (await jsonOrThrow<{ character: Character }>(res)).character;
}

export async function removeCharacter(id: string): Promise<void> {
  await jsonOrThrow(await fetch(`/api/characters/${id}`, { method: "DELETE" }));
}

/**
 * Render character reference angles. Pass `views` to regenerate only those
 * (per-view fix); omit to render all four. `pose` carries per-view mannequin
 * PNGs (from the pose editor) + the guidance denoise; views with an image
 * render pose-guided. Returns the character.
 */
/**
 * Start one packaged character reference Run.
 *
 * REPLACED the legacy `renderCharacter` on 2026-08-18 along with the route it
 * called. That route compiled through `getTemplate` + `buildKeyframe` and queued
 * ComfyUI directly, creating no `cockpit_jobs` row — and because
 * `generation_receipt_events` carries
 * `FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id)`, a receipt for a character
 * view was structurally impossible. Every other library kind had one.
 *
 * ONE VIEW PER CALL, not an array. The packaged lane keys its Run on the
 * character, so one Run is active at a time and a pack is four sequential Runs —
 * which is what the guardian permits anyway, since it admits one heavy model at
 * a time. Both callers already passed a single view.
 *
 * Returns the refreshed character rather than the Run projection, because the
 * claim has already written `pending` and the caller's job is to redraw the
 * card.
 */
export async function renderCharacterReference(
  id: string,
  view: CharacterView,
): Promise<Character> {
  const res = await fetch(`/api/characters/${id}/reference-render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ view }),
  });
  await jsonOrThrow<unknown>(res);
  const refreshed = await fetch(`/api/characters/${id}`);
  return (await jsonOrThrow<{ character: Character }>(refreshed)).character;
}

/** Character ids with an active, shipped z-image LoRA record. This reports
 * configuration state only; it is not an identity-quality claim. */

/**
 * Poll a character's reference Run.
 *
 * Retargeted 2026-08-18 with the lane. It polled the legacy render route's GET,
 * which was deleted along with its POST. The packaged route's GET is a pure Run
 * projection — ADR-003 keeps a GET from settling anything — so the character
 * itself is fetched alongside it and the two are composed into the shape the
 * card already consumes.
 *
 * `failed` stays 0: the legacy route reported per-view failures because it
 * queued several views at once. The packaged lane runs one view per Run, so a
 * failure is the Run's own error rather than a count.
 */
export async function pollCharacter(
  id: string,
): Promise<CharacterRenderStatus> {
  const [runRes, characterRes] = await Promise.all([
    fetch(`/api/characters/${id}/reference-render`, { cache: "no-store" }),
    fetch(`/api/characters/${id}`, { cache: "no-store" }),
  ]);
  const run = await jsonOrThrow<{
    phase: "idle" | "admitting" | "queued" | "rendering" | "completed" | "failed";
    run: { error: string | null } | null;
  }>(runRes);
  const { character } = await jsonOrThrow<{ character: Character }>(characterRes);
  return {
    // `admitting` is a durable pre-GPU state the card has no word for; it reads
    // as queued, which is what it is from the producer's side.
    phase: run.phase === "admitting" ? "queued" : run.phase,
    character,
    error: run.run?.error ?? null,
    failed: run.phase === "failed" ? 1 : 0,
  };
}

/**
 * Returns the character AND anything the quality guard had to say about the
 * bytes that were just accepted.
 *
 * This returned only `.character` and dropped the advisory on the floor. The
 * route puts it on the SUCCESS response, with a comment saying it "must reach
 * the producer, so it rides the same response rather than being logged
 * somewhere nobody reads" -- and then nobody read it, because the client threw
 * it away. An upload that is accepted but will be upscaled or centre-cropped
 * said nothing at all.
 *
 * Shaped exactly like `selectCharacterSource` below, which got this right.
 */
// ---- Storyboard sketch board ------------------------------------------------
//
// Every one of these is `export async function`, not `export const x = async`:
// `scan-ui-api-calls.mjs` matches only the function-declaration form, so an
// arrow-function export is invisible to it and silently never checked.

/** The project's one sketch board, or null when it has never been opened. */
export async function fetchStoryboardBoard(
  projectId: string,
): Promise<{
  board: StoryboardBoardV1 | null;
  staleSketchPanelIds: readonly string[];
  staleStillShotIds: readonly string[];
  /** The sketch engines this machine draws with (#165); null from a server that does not say. */
  sketchEngines: readonly StoryboardSketchEngine[] | null;
  /** Planned panels whose words a person edited, by the server's hash: their clip moves from the panel's own fields. */
  handEditedPanelIds: readonly string[];
  /** The library's names, which the build keeps out of clip text; empty from a server that does not say. */
  libraryNames: readonly string[];
}> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    cache: "no-store",
  });
  const body = await jsonOrThrow<{
    board: StoryboardBoardV1 | null;
    staleSketchPanelIds?: readonly string[];
    staleStillShotIds?: readonly string[];
    sketchEngines?: readonly StoryboardSketchEngine[];
    handEditedPanelIds?: readonly string[];
    libraryNames?: readonly string[];
  }>(res);
  return {
    board: body.board,
    staleSketchPanelIds: body.staleSketchPanelIds ?? [],
    staleStillShotIds: body.staleStillShotIds ?? [],
    sketchEngines: body.sketchEngines ?? null,
    handEditedPanelIds: body.handEditedPanelIds ?? [],
    libraryNames: body.libraryNames ?? [],
  };
}

/** Open the board. Idempotent: a second call returns the first board, not a new one. */
export async function openStoryboardBoard(
  projectId: string,
  title = "Storyboard",
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

export async function renameStoryboardBoard(
  projectId: string,
  title: string,
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/**
 * Save the board's style contract.
 *
 * This is the one board mutation that can be REFUSED for a reason the producer
 * has to act on: the contract composes into every panel's prompt, so it cannot
 * be written while any panel is still sketching without discarding art the GPU
 * already finished. `jsonOrThrow` surfaces the route's message, which names how
 * many panels to wait for.
 */
/**
 * PERSIST THE THREE PROPOSED DIRECTIONS, and optionally which one was taken.
 *
 * Separate from `saveStoryboardBoardStyleContract` because they are separate
 * writes with separate rules: a contract change restyles every panel and is
 * refused while one is rendering, while candidates and a confirmation reach no
 * composed prompt at all and cannot conflict with anything in flight.
 *
 * Both can travel in ONE call, because adopting a direction is one producer
 * action -- take this contract, and record that it was confirmed -- and the
 * route reads the candidate arm before the contract arm for exactly that.
 */
export async function saveStoryboardBoardStyleCandidates(
  projectId: string,
  input: {
    candidates?: readonly StoryboardStyleCandidate[];
    /** The confirmed direction's title, or null to withdraw a confirmation. */
    confirmed?: string | null;
  },
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(input.candidates ? { styleCandidates: input.candidates } : {}),
      ...(input.confirmed !== undefined ? { styleConfirmed: input.confirmed } : {}),
    }),
  });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

export async function saveStoryboardBoardStyleContract(
  projectId: string,
  styleContract: StoryboardStyleContractV1,
  sketchFidelity?: StoryboardSketchFidelity,
  sketchMedium?: StoryboardSketchMedium,
  /**
   * The proposed direction this contract came from, when it came from one.
   *
   * Rides on the SAME PATCH rather than a following one, because confirming a
   * creative direction is one producer action -- this contract, chosen from
   * those three -- and the route reads the confirmation arm before the contract
   * arm so that a single body can carry both. Split across two calls, a failure
   * between them leaves a board styled by a direction it does not record having
   * confirmed, which is the state stage 4 exists to make impossible.
   */
  styleConfirmed?: string | null,
  /** THE ENGINE (2026-09-04): quick sketch on z-image or the sketch from the reference sheet on Qwen; rides under the same hashed guard as the contract. */
  sketchEngine?: StoryboardSketchEngine,
  /** HOW FIGURES ARE DRAWN (#165): people, silhouettes or wisps; rides under the same guard. */
  sketchFigures?: StoryboardSketchFigures,
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      styleContract,
      sketchFidelity,
      sketchMedium,
      ...(sketchEngine !== undefined ? { sketchEngine } : {}),
      ...(sketchFigures !== undefined ? { sketchFigures } : {}),
      ...(styleConfirmed !== undefined ? { styleConfirmed } : {}),
    }),
  });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/**
 * THE ANCHOR (2026-09-04): one panel of the artist's own reference sheet,
 * uploaded once, hash-bound into every reference-engine sketch as Image 1.
 * Multipart, field "image". Refused while a panel is sketching, like the
 * contract, because it is inside every sketch's source token.
 */
export async function uploadStoryboardSketchAnchor(projectId: string, file: File): Promise<StoryboardBoardV1> {
  const form = new FormData();
  form.append("image", file, file.name);
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/sketch-anchor`, { method: "POST", body: form });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/** Clears the anchor; the reference engine then refuses to draw until another is uploaded. */
export async function clearStoryboardSketchAnchor(projectId: string): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/sketch-anchor`, { method: "DELETE" });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/**
 * Ask the local brain for style-contract candidates. Writes nothing.
 *
 * Slow enough to need a spinner and fast enough not to need a job: measured
 * 2026-08-27, three candidates come back in about 11 seconds warm, because the
 * route fans them out across the llama-server's four slots.
 */
export async function proposeStoryboardStyleContracts(
  projectId: string,
  concept: string,
  /* Named looks to adapt. Omitted means the catalog's three defaults. */
  catalogIds?: readonly string[],
  /** `fresh`: three creative directions developed from the words, each matched to a look (#118). */
  options: { readonly fresh?: boolean } = {},
): Promise<{
  readonly candidates: readonly StoryboardStyleCandidate[];
  /** True when the directions were developed fresh rather than read off the catalog. */
  readonly fresh: boolean;
  /*
   * Set only when EVERY candidate fell back to its authored seed, i.e. the
   * brain is unreachable. The looks are still valid, so this is shown beside
   * them rather than thrown -- see the route's own comment.
   */
  readonly brainWarning: string | null;
  /** False when the three looks are the authored trio rather than a match (#80). */
  readonly looksMatchedToConcept?: boolean;
}> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/style-candidates`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        concept,
        ...(catalogIds ? { catalogIds } : {}),
        ...(options.fresh ? { fresh: true } : {}),
      }),
    },
  );
  const body = await jsonOrThrow<{
    candidates: readonly StoryboardStyleCandidate[];
    fresh?: boolean;
    brainWarning?: string | null;
    looksMatchedToConcept?: boolean;
  }>(res);
  /*
   * `looksMatchedToConcept` is forwarded, not dropped. The build preview lost a
   * field exactly here once -- the route returned it and the client destructured
   * past it, so the surface read zero built panels on a fully built board. A
   * field the route computes and the client silently discards is invisible in
   * every test that stops at the route.
   */
  return {
    candidates: body.candidates,
    fresh: body.fresh === true,
    brainWarning: body.brainWarning ?? null,
    looksMatchedToConcept: body.looksMatchedToConcept ?? false,
  };
}

/**
 * Declare who is in one scene band, or clear it with an empty list.
 *
 * Not hashed: a scene cast changes no sketch, only the built Shot's cast and its
 * keyframe prompt. So unlike the style contract this is never refused mid-render.
 */
/**
 * STYLE PICKS (#118): which library styles suit this piece, or the words the
 * artist typed. A read; nothing is written until a card is locked.
 */
export async function proposeStylePicks(
  projectId: string,
  input: { concept: string; count?: number } | { all: true },
): Promise<{ picks: readonly StylePick[]; matched: boolean; source: StylePickSource; all: boolean }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/style-picks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return jsonOrThrow<{ picks: readonly StylePick[]; matched: boolean; source: StylePickSource; all: boolean }>(res);
}

/**
 * WORLD CONCEPTS (#118): the Director designs three worlds from the artist's
 * words, for this piece, in the four blocks the image lane composes. A read;
 * never a style-library entry.
 */
export async function proposeWorldConcepts(
  projectId: string,
  words: string,
): Promise<{ board: StoryboardBoardV1; concepts: readonly StoryboardConceptV1[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/concepts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ words }),
  });
  return jsonOrThrow<{ board: StoryboardBoardV1; concepts: readonly StoryboardConceptV1[] }>(res);
}

/**
 * THE TREATMENT CARD (2026-09-02): the Director reads the treatment back as a
 * logline, four key frames, the arc and the palette with roles, onto the
 * board. A planning write; the board's writers read it afterwards.
 */
export async function designTreatmentCard(
  projectId: string,
  words?: string,
): Promise<{ board: StoryboardBoardV1; card: StoryboardTreatmentCardV1 | null }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/treatment-card`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(words ? { words } : {}),
  });
  return jsonOrThrow<{ board: StoryboardBoardV1; card: StoryboardTreatmentCardV1 | null }>(res);
}

/**
 * THE DP PASS (2026-09-02): the director of photography reads every scene and
 * rewrites a weak motion line or a repeated camera; picture words untouched.
 */
export async function runStoryboardDpPass(
  projectId: string,
): Promise<{ read: number; changed: readonly { panelId: string; sceneNumber: number; beat: string; motion?: string; camera?: string; note: string }[]; notes: readonly string[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/dp-pass`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return jsonOrThrow(res);
}

/** The machine's half of a character's turnaround: issue, accept and run every view still missing (Full Body, Side, Back); the review stays the artist's, in the studio. */
export async function makeCharacterTurnaround(
  characterId: string,
): Promise<{ outcome: "complete" | "advanced"; present: readonly string[]; queued: readonly { view: string; runId: string; candidateId: string }[]; waiting: readonly { view: string; reason: string }[] }> {
  const res = await fetch(`/api/characters/${encodeURIComponent(characterId)}/turnaround`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return jsonOrThrow(res);
}

/** The reviser takes the colour out of a monochrome board's picture words (#128 step 4); verified by code, one retake per miss. */
export async function reviseStoryboardPanelHues(
  projectId: string,
): Promise<{ outcome: string; read: number; revised: readonly { panelId: string; sceneNumber: number; beat: string; hues: readonly string[]; attempts: number }[]; notes: readonly string[]; refused: readonly { what: string; reason: string }[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/revise-hues`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return jsonOrThrow(res);
}

/**
 * THE DP PASS AS A PROPOSAL (#156): the brain reads every scene and nothing is
 * written. Each change carries the panel's values as read; the artist accepts
 * panels one by one with `applyStoryboardDpChanges`.
 */
export type StoryboardDpPreview = Omit<DpPassProposal, "outcome"> & { readonly mode: "preview"; readonly outcome: "read" };

export async function previewStoryboardDpPass(projectId: string): Promise<StoryboardDpPreview> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/dp-pass`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "preview" }),
  });
  return jsonOrThrow<StoryboardDpPreview>(res);
}

/** What an accept wrote and what it refused, per panel, with the board as it now stands. */
export interface StoryboardPanelRevisionApplyResult<Applied> {
  readonly applied: readonly Applied[];
  readonly refused: readonly PanelRevisionRefusal[];
  readonly board: StoryboardBoardV1 | null;
}

/** Write only the accepted DP changes, each with the values the DP read; a panel that moved since is refused, not overwritten. */
export async function applyStoryboardDpChanges(
  projectId: string,
  changes: readonly DpChangeSubmission[],
): Promise<StoryboardPanelRevisionApplyResult<DpPassPanelChange>> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/dp-pass/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ changes }),
  });
  return jsonOrThrow<StoryboardPanelRevisionApplyResult<DpPassPanelChange>>(res);
}

/** The hue reviser as a proposal (#156): verified rewrites beside the words they would replace; nothing written. */
export type StoryboardHuePreview = HueRevisionProposal & { readonly mode: "preview" };

export async function previewStoryboardHueRevision(projectId: string): Promise<StoryboardHuePreview> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/revise-hues`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "preview" }),
  });
  return jsonOrThrow<StoryboardHuePreview>(res);
}

/** Write only the accepted hue rewrites, each with the words it was made from; changed or no-longer-valid words are refused. */
export async function applyStoryboardHueRevisions(
  projectId: string,
  changes: readonly HueRevisionSubmission[],
): Promise<StoryboardPanelRevisionApplyResult<HueRevisionApplied>> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/revise-hues/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ changes }),
  });
  return jsonOrThrow<StoryboardPanelRevisionApplyResult<HueRevisionApplied>>(res);
}

/**
 * THE NEGATION RETAKE (MEASURED_REFERENCE §8bb): verified positive rewrites
 * beside the words they would replace. Nothing is written by this call.
 *
 * It has no write mode on purpose. The hue pass carries one and the 2026-09-21
 * audit found it has no UI caller at all, alongside a server lane composing
 * §8k's measured-harmful lines and accepting them itself. A pass that exists to
 * clean up prompting has no business being another unattended writer.
 */
export type StoryboardNegationPreview = NegationRevisionProposal & { readonly mode: "preview" };

export async function previewStoryboardNegationRevision(projectId: string): Promise<StoryboardNegationPreview> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/revise-negations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  return jsonOrThrow<StoryboardNegationPreview>(res);
}

/**
 * Write only the accepted rewrites, each with the words it was made from and the
 * field it belongs to. The server re-runs the reviser's own verification against
 * the panel as stored, so a field edited meanwhile, or a rewrite that still
 * negates, is refused rather than written.
 *
 * `styleChanges` from the preview are NOT sent here and have no apply path: the
 * style contract is the artist's look and they change it in its own editor.
 */
export async function applyStoryboardNegationRevisions(
  projectId: string,
  changes: readonly NegationRevisionSubmission[],
): Promise<StoryboardPanelRevisionApplyResult<NegationRevisionApplied>> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/revise-negations/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ changes }),
  });
  return jsonOrThrow<StoryboardPanelRevisionApplyResult<NegationRevisionApplied>>(res);
}

/**
 * THE CASTING ROOM (#130): the Director proposes the people the piece names
 * and the places it needs, under the locked look, as cards on the board.
 */
export async function proposeStoryboardCasting(
  projectId: string,
): Promise<{ board: StoryboardBoardV1; people: number; places: number }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return jsonOrThrow<{ board: StoryboardBoardV1; people: number; places: number }>(res);
}

/**
 * A CASTING CARD'S PROOF (#130): the card's picture, drawn once on the concept
 * lane under the locked look; asked again, a fresh seed. Returns the concept
 * to poll through the preview projection.
 */
export async function drawStoryboardCastingProof(
  projectId: string,
  cardId: string,
): Promise<{ board: StoryboardBoardV1; conceptId: string; runId: string | null; outcome: "created" | "reseeded" | "drawing" }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/${encodeURIComponent(cardId)}/proof`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return jsonOrThrow(res);
}

/** The artist tells the Director what a card should be (#169); the Director rewrites its words and answers. Nothing is drawn. */
export async function talkToStoryboardCastingCard(
  projectId: string,
  cardId: string,
  message: string,
): Promise<{ board: StoryboardBoardV1; card: StoryboardCastingCardV1; reply: string; dropped: readonly { what: string; reason: string }[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/${encodeURIComponent(cardId)}/talk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  return jsonOrThrow(res);
}

/** The artist's own words on a casting card (#169). */
export async function editStoryboardCastingCardWords(
  projectId: string,
  cardId: string,
  words: { readonly role?: string; readonly subject?: string; readonly description?: string; readonly picture?: string },
): Promise<{ board: StoryboardBoardV1; card: StoryboardCastingCardV1 }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/${encodeURIComponent(cardId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(words),
  });
  return jsonOrThrow(res);
}

/** A card's three candidates as concepts (#169); drawing each is the concept lane's own admission. */
export async function prepareStoryboardCastingCandidates(
  projectId: string,
  cardId: string,
  drawing: { readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean; readonly index?: number } = {},
): Promise<{ board: StoryboardBoardV1; conceptIds: readonly string[]; toDraw: readonly string[]; engine: StoryboardConceptEngine }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/${encodeURIComponent(cardId)}/candidates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(drawing),
  });
  return jsonOrThrow(res);
}

/** The artist's pick among a card's drawn candidates (#169). */
export async function pickStoryboardCastingCandidate(projectId: string, cardId: string, conceptId: string): Promise<{ board: StoryboardBoardV1 }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/${encodeURIComponent(cardId)}/pick`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conceptId }),
  });
  return jsonOrThrow(res);
}

/** Design a new one instead of the library record the piece cast (#169). */
export async function redesignStoryboardCastingCard(projectId: string, cardId: string): Promise<{ board: StoryboardBoardV1 }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/${encodeURIComponent(cardId)}/redesign`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return jsonOrThrow(res);
}

/** Official, on the artist's word (#130): the card's proof becomes a canvas character's headshot source, or a location's establishing view. */
export async function createStoryboardCastingOfficial(
  projectId: string,
  cardId: string,
): Promise<{ outcome: "created" | "already-official"; kind: "character" | "place"; officialId: string; name: string; board: StoryboardBoardV1 }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/${encodeURIComponent(cardId)}/official`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return jsonOrThrow(res);
}

export interface StoryboardConceptPreviewProjection {
  readonly phase: "idle" | "queued" | "rendering" | "completed" | "failed";
  readonly concept: StoryboardConceptV1;
  readonly runId: string | null;
  readonly error: string | null;
  /** The active Run, else the latest; absent from a projection written before 2026-09-15. */
  readonly run?: {
    readonly id: string;
    readonly promptId: string | null;
    readonly status: "admitting" | "queued" | "claimed" | "running" | "succeeded" | "failed" | "stopped";
    readonly createdAt: string;
    readonly startedAt: string | null;
    readonly finishedAt: string | null;
  } | null;
  /** While queued: the GPU jobs ahead in the one-at-a-time ledger. */
  readonly waiting?: { readonly ahead: number; readonly rendering: boolean } | null;
}

/** Draw one world concept from its own four blocks; a receipted Run on the board (#118). */
export async function renderStoryboardConceptPreview(
  projectId: string,
  conceptId: string,
): Promise<StoryboardConceptPreviewProjection> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/concepts/${encodeURIComponent(conceptId)}/preview`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
  );
  return jsonOrThrow<StoryboardConceptPreviewProjection>(res);
}

/** Poll one concept's Run. A pure read; only the worker settles anything. */
export async function fetchStoryboardConceptPreview(
  projectId: string,
  conceptId: string,
): Promise<StoryboardConceptPreviewProjection> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/concepts/${encodeURIComponent(conceptId)}/preview`,
    { cache: "no-store" },
  );
  return jsonOrThrow<StoryboardConceptPreviewProjection>(res);
}

/**
 * Put one library record on the board as an official casting card (#148):
 * a character or a place the artist already made, with no proof to draw. The
 * route freezes a place's image for stills; the caller re-reads the project.
 */
export async function placeLibraryRecordOnBoard(
  projectId: string,
  record: { readonly characterId: string } | { readonly locationId: string },
): Promise<{ board: StoryboardBoardV1 | null }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/casting/from-library`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
  return jsonOrThrow<{ board: StoryboardBoardV1 | null }>(res);
}

export async function setStoryboardSceneCast(
  projectId: string,
  sceneNumber: number,
  characterIds: readonly string[],
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sceneCast: { sceneNumber, characterIds } }),
  });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/**
 * Declare WHERE one scene band is, as prompt words (#58). An empty string
 * clears it. Hashed: the server refuses with 409 while a panel of that band is
 * sketching, and the message names the panels.
 */
/** The sheet's rail and strip (#110): a partial patch, blank clears a field. */
export async function saveStoryboardSheet(
  projectId: string,
  sheet: Partial<StoryboardSheetV1>,
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheet }),
  });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

export async function setStoryboardSceneSetting(
  projectId: string,
  sceneNumber: number,
  text: string,
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sceneSetting: { sceneNumber, text } }),
  });
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/** Render the board as an mp4 (sketches held for their holds, the song underneath). CPU only. */
export async function exportStoryboardAnimatic(
  projectId: string,
): Promise<{ board: StoryboardBoardV1; animatic: StoryboardAnimaticV1 }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/animatic`, {
    method: "POST",
  });
  return jsonOrThrow<{ board: StoryboardBoardV1; animatic: StoryboardAnimaticV1 }>(res);
}

/**
 * Approval refused because BLOCK findings are open (#175). Carries them, so the
 * surface can show each one and ask the artist to fix or acknowledge it.
 */
export class StoryboardApprovalBlockedError extends Error {
  readonly openBlocks: readonly StoryboardBoardFinding[];
  constructor(message: string, openBlocks: readonly StoryboardBoardFinding[]) {
    super(message);
    this.name = "StoryboardApprovalBlockedError";
    this.openBlocks = openBlocks;
  }
}

/** The hashes of one build preview (`previewStoryboardBuild().review`): what an approval of it binds to. */
export interface StoryboardBoardReview {
  readonly contentSha256: string;
  readonly findingsSha256: string;
}

/**
 * Approve the board, or withdraw approval. Revocable, and bound to the board's
 * content: the server clears it on the next content edit, and refuses it with
 * `StoryboardApprovalBlockedError` while a BLOCK finding is unacknowledged.
 *
 * AN APPROVAL CARRIES THE REVIEW IT WAS GIVEN (P0 #5, 2026-11-27): `review` is the
 * preview the artist read, and the server refuses the approval (409) when the board
 * or its findings no longer hash to it, and (428) when none is sent. Withdrawing
 * sends none.
 */
export async function setStoryboardBoardApproval(
  projectId: string,
  approved: boolean,
  /** BLOCK findings the artist answered, each with a note. */
  acknowledge: readonly StoryboardApprovalAcknowledgementInput[] = [],
  review: StoryboardBoardReview | null = null,
): Promise<StoryboardBoardV1> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      approval: approved,
      ...(acknowledge.length > 0 ? { acknowledge } : {}),
      ...(approved && review ? { expectedContentSha256: review.contentSha256, expectedFindingsSha256: review.findingsSha256 } : {}),
    }),
  });
  if (res.status === 409) {
    const body = await res.clone().json().catch(() => null) as { error?: unknown; openBlocks?: unknown } | null;
    if (body && Array.isArray(body.openBlocks)) {
      throw new StoryboardApprovalBlockedError(
        typeof body.error === "string" ? body.error : "This board has open problems that stop approval.",
        body.openBlocks as StoryboardBoardFinding[],
      );
    }
  }
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/** What building this board WOULD produce. Writes nothing. */
export async function previewStoryboardBuild(
  projectId: string,
): Promise<{
  plan: StoryboardShotPlanV1;
  approved: boolean;
  /** Panels that already became Shots -- the preview must not promise these. */
  builtPanelIds?: readonly string[];
  /** The approval by the server's one validity rule (#175). */
  approval?: StoryboardApprovalState;
  findings?: readonly StoryboardBoardFinding[];
  /** The findings that would refuse a build now. */
  buildRefusals?: readonly StoryboardBoardFinding[];
  /** What an approval of this preview binds to; sent back with the Approve press. */
  review?: StoryboardBoardReview;
}> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/build`,
    { cache: "no-store" },
  );
  return jsonOrThrow<{
    plan: StoryboardShotPlanV1;
    approved: boolean;
    builtPanelIds?: readonly string[];
    approval?: StoryboardApprovalState;
    findings?: readonly StoryboardBoardFinding[];
    buildRefusals?: readonly StoryboardBoardFinding[];
    review?: StoryboardBoardReview;
  }>(res);
}

/**
 * Build the project's Shots from the approved board.
 *
 * Sends NO body. Everything the processor needs is already stored, which is what
 * makes the preview trustworthy: a build cannot differ from the plan it showed.
 */
export async function buildProjectFromStoryboard(
  projectId: string,
): Promise<{ shots: readonly Shot[]; warnings: readonly StoryboardShotPlanWarning[] }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/build`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    },
  );
  return jsonOrThrow<{ shots: readonly Shot[]; warnings: readonly StoryboardShotPlanWarning[] }>(res);
}

/**
 * Write the board's panels from a concept, using the local brain.
 *
 * Slow enough to need a spinner: scenes are fanned out at the brain's four-slot
 * width, so a 5-scene board is roughly two scenes' latency rather than five. On
 * the DGX Spark the 4B runs one slot (MEASURED_REFERENCE §8dr) and its scenes
 * are written one at a time, so there a board takes about one scene's latency
 * per scene, plus the outline.
 */
export async function generateStoryboardBoard(
  projectId: string,
  /** `append`: write after the panels already there (the story card, #118) instead of refusing a non-empty board. */
  input: { concept: string; sceneCount: number; panelsPerScene: number; append?: boolean },
): Promise<{ panels: readonly StoryboardPanelV1[]; notes: readonly string[] }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/generate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return jsonOrThrow<{ panels: readonly StoryboardPanelV1[]; notes: readonly string[] }>(res);
}

export interface HostMemoryReading {
  readonly totalGB: number;
  readonly usedPct: number;
  readonly availableGB: number | null;
  readonly swapUsedGB: number | null;
}

/**
 * Host memory, for a pass that is about to take a long time.
 *
 * A pure read of the system route. Worth checking before a render queue because
 * host RAM is the second wall on this rig and the failure it produces looks
 * exactly like a hang.
 */
export async function fetchHostMemory(): Promise<HostMemoryReading | null> {
  try {
    const res = await fetch("/api/system", { cache: "no-store" });
    if (!res.ok) return null;
    const body = await res.json() as { hardware?: { ram?: HostMemoryReading } };
    return body.hardware?.ram ?? null;
  } catch {
    /* A gauge, not a gate: failing to read it must never stop a render. */
    return null;
  }
}

export async function addStoryboardPanel(
  projectId: string,
  draft: StoryboardPanelEdit,
): Promise<{ panel: StoryboardPanelV1; board: StoryboardBoardV1 | null }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft),
  });
  return jsonOrThrow<{ panel: StoryboardPanelV1; board: StoryboardBoardV1 | null }>(res);
}

export async function updateStoryboardPanel(
  projectId: string,
  panelId: string,
  patch: StoryboardPanelEdit,
): Promise<{ panel: StoryboardPanelV1; board: StoryboardBoardV1 | null }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels/${encodeURIComponent(panelId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  return jsonOrThrow<{ panel: StoryboardPanelV1; board: StoryboardBoardV1 | null }>(res);
}

export async function reorderStoryboardPanels(
  projectId: string,
  orderedIds: readonly string[],
): Promise<StoryboardBoardV1> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels/reorder`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedIds }),
    },
  );
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

export async function deleteStoryboardPanel(
  projectId: string,
  panelId: string,
): Promise<StoryboardBoardV1> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels/${encodeURIComponent(panelId)}`,
    { method: "DELETE" },
  );
  return (await jsonOrThrow<{ board: StoryboardBoardV1 }>(res)).board;
}

/**
 * Admit one sketch Run for a panel.
 *
 * Sends NO body: the prompt, seed and raster all come from the stored panel,
 * because all three are inside the source SHA the server's CAS re-derives. A
 * client-supplied value would produce a payload that can never be claimed.
 */
export async function renderStoryboardPanel(
  projectId: string,
  panelId: string,
): Promise<StoryboardPanelSketchProjection> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels/${encodeURIComponent(panelId)}/render`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
  );
  return jsonOrThrow<StoryboardPanelSketchProjection>(res);
}

/**
 * Record that a producer adopted one look over the others they compared.
 *
 * Advisory telemetry, never on the path of the save that matters: it is called
 * AFTER the board contract is already stored, and its failure is ignored by the
 * caller. A lost observation costs a row in the Glass Box; a failed save would
 * cost the producer their choice.
 */
export async function recordStyleAdoption(
  projectId: string,
  adoptedId: string,
  comparedIds: readonly string[],
  panelBeat: string | null,
): Promise<void> {
  await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/style-adopted`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adoptedId, comparedIds, panelBeat }),
    },
  );
}

/** One settled sketch of a panel, as the ledger recorded it. */
export interface StoryboardPanelHistoryEntry {
  readonly runId: string;
  readonly ref: ComfyRef;
  readonly composedPrompt: string | null;
  readonly seed: number | null;
  readonly settledAt: string | null;
  /** Whether the panel is showing this one right now. */
  readonly current: boolean;
}

/**
 * EVERY sketch this panel has ever had, newest first.
 *
 * `StoryboardPanelV1.art` is singular and a re-render overwrites it, so without
 * this the only way to compare two sketches of one panel is to have kept the
 * first open in a tab. The ledger kept them all along.
 */
export async function fetchStoryboardPanelHistory(
  projectId: string,
  panelId: string,
): Promise<readonly StoryboardPanelHistoryEntry[]> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels/${encodeURIComponent(panelId)}/history`,
    { cache: "no-store" },
  );
  return (await jsonOrThrow<{ entries: readonly StoryboardPanelHistoryEntry[] }>(res)).entries;
}

/** Poll one panel's sketch Run. A pure read; only the worker settles anything. */
export async function fetchStoryboardPanelSketch(
  projectId: string,
  panelId: string,
): Promise<StoryboardPanelSketchProjection> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels/${encodeURIComponent(panelId)}/render`,
    { cache: "no-store" },
  );
  return jsonOrThrow<StoryboardPanelSketchProjection>(res);
}

/**
 * What a Film panel's sketch is drawn from now (issue #255): over its place's picture or from its words, with the exact
 * words the model is given and the composer a new sketch records, and what its drawn sketch planned
 * (`FilmPanelSketchDescription`); null for any other panel. Read once by a panel, never polled.
 */
export async function describeStoryboardPanelSketch(
  projectId: string,
  panelId: string,
): Promise<FilmPanelSketchDescription | null> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/storyboard-board/panels/${encodeURIComponent(panelId)}/render?describe=1`,
    { cache: "no-store" },
  );
  const body = await jsonOrThrow<{ filmSketch?: FilmPanelSketchDescription | null }>(res);
  return body.filmSketch ?? null;
}

export async function uploadCharacterRef(
  id: string,
  file: File,
  view: CharacterUploadView,
): Promise<{ character: Character; advisory: string | null }> {
  const form = new FormData();
  form.append("image", file);
  form.append("view", view);
  const res = await fetch(`/api/characters/${id}/upload`, {
    method: "POST",
    body: form,
  });
  const body = await jsonOrThrow<{ character: Character; advisory?: string }>(res);
  return { character: body.character, advisory: body.advisory ?? null };
}

/**
 * Returns the character AND any advisory warning about what was just bound.
 *
 * The route runs an OCR probe over the selected image and reports when it looks
 * like a character sheet rather than a photograph. That is advisory — the
 * selection has already succeeded — but it must reach the producer, so it rides
 * the same response rather than being logged somewhere nobody reads.
 */
export async function selectCharacterSource(
  id: string,
  view: CharacterSourceView,
  expectedRef: ComfyRef,
  expectedSourceSha256: string | null,
): Promise<{ character: Character; warning: string | null }> {
  const res = await fetch(`/api/characters/${id}/source`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ view, expectedRef, expectedSourceSha256 }),
  });
  const body = await jsonOrThrow<{ character: Character; warning?: string }>(res);
  return { character: body.character, warning: body.warning ?? null };
}

export async function restoreCharacterReference(
  id: string,
  view: CharacterUploadView,
  version: CharacterReferenceVersion,
  expectedCurrent: ComfyRef | null,
): Promise<Character> {
  const res = await fetch(`/api/characters/${id}/references/restore`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      view,
      versionKey: characterReferenceVersionKey(version),
      expectedCurrent,
    }),
  });
  return (await jsonOrThrow<{ character: Character }>(res)).character;
}

/** Read-only evidence projection for the bounded Side-profile candidate lane. */
export async function getCharacterSideProfileProjection(
  id: string,
): Promise<CharacterSideProfileProjection> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/side`,
    { cache: "no-store" },
  );
  return jsonOrThrow<CharacterSideProfileProjection>(res);
}

/** Issue one exact immutable preview. This prepares no Run and queues no render. */
export async function issueCharacterSideProfileCandidate(
  id: string,
  request: { readonly seed?: "another" | number } = {},
): Promise<IssueCharacterSideProfileCandidateResponse> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/side/candidates`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
  );
  return jsonOrThrow<IssueCharacterSideProfileCandidateResponse>(res);
}

/** Accept only the hashes of the displayed immutable preview; prompt text is omitted. */
export async function acceptCharacterSideProfileCandidate(
  id: string,
  candidate: CharacterSideProfileCandidate,
): Promise<AcceptCharacterSideProfileCandidateResponse> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/side/candidates/${encodeURIComponent(candidate.id)}/accept`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(characterSideProfileAcceptanceProof(candidate)),
    },
  );
  return jsonOrThrow<AcceptCharacterSideProfileCandidateResponse>(res);
}

export interface CharacterSideProfileRunAdmissionResponse {
  readonly runId: string;
  readonly status: "admitting" | "queued" | "claimed" | "running";
  readonly characterId: string;
  readonly candidateId: string;
  readonly acceptanceId: string;
  readonly receiptPath: string;
}

/** Admit one fixed-Recipe Run using immutable ids and hashes only. */
export async function runCharacterSideProfileCandidate(
  id: string,
  candidate: CharacterSideProfileCandidate,
  acceptance: CharacterSideProfileCandidateAcceptance,
): Promise<CharacterSideProfileRunAdmissionResponse> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/side/candidates/${encodeURIComponent(candidate.id)}/run`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        characterSideProfileRunAuthorizationProof(candidate, acceptance),
      ),
    },
  );
  return jsonOrThrow<CharacterSideProfileRunAdmissionResponse>(res);
}

/** Read receipt-bound output and Human Review state; never returns a Comfy ref. */
export async function getCharacterSideProfileRunOutput(
  characterId: string,
  candidateId: string,
  runId: string,
): Promise<CharacterSideProfileRunOutputProjection> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(characterId)}/references/side/candidates/${encodeURIComponent(candidateId)}/runs/${encodeURIComponent(runId)}`,
    { cache: "no-store" },
  );
  return jsonOrThrow<CharacterSideProfileRunOutputProjection>(res);
}

/** Append one explicit six-answer Human Review; this does not adopt Side. */
export async function reviewCharacterSideProfileRun(input: {
  readonly output: CharacterSideProfileRunOutputProjection;
  readonly reviewerId: string;
  readonly answers: CharacterSideProfileReviewAnswers;
  readonly note: string | null;
}): Promise<{
  readonly result: Readonly<{
    eventId: string;
    eventKey: string;
    inserted: boolean;
    outputSha256: string;
    verdict: "pass" | "partial" | "fail";
    disposition: "approved" | "inconclusive" | "rejected";
  }>;
  readonly projection: CharacterSideProfileRunOutputProjection;
}> {
  const { output } = input;
  const body = characterSideProfileHumanReviewInput({
    characterId: output.characterId,
    candidateId: output.candidateId,
    runId: output.runId,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    humanAttestation: true,
    reviewerId: input.reviewerId,
    answers: input.answers,
    note: input.note,
  });
  const res = await fetch(
    `/api/characters/${encodeURIComponent(output.characterId)}/references/side/candidates/${encodeURIComponent(output.candidateId)}/runs/${encodeURIComponent(output.runId)}/review`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return jsonOrThrow(res);
}

/** Explicitly adopt one separately reviewed output into managed Side. */
export async function adoptCharacterSideProfileRun(input: {
  readonly candidate: CharacterSideProfileCandidate;
  readonly output: CharacterSideProfileRunOutputProjection;
  readonly adopterId: string;
}): Promise<CharacterSideProfileAdoptionResponse> {
  const { candidate, output } = input;
  const review = output.review;
  if (
    !review
    || review.verdict !== "pass"
    || review.disposition !== "approved"
    || output.characterId !== candidate.characterId
    || output.candidateId !== candidate.id
    || output.candidateSha256 !== candidate.candidateSha256
    || output.acceptanceId !== review.acceptanceId
    || output.acceptanceSha256 !== review.acceptanceSha256
  ) {
    throw new Error(
      "Character Side adoption requires this exact candidate and an approved Human Review.",
    );
  }
  const proof = characterSideProfileAdoptionProof({
    version: CHARACTER_SIDE_PROFILE_ADOPTION_COMMAND_VERSION,
    characterId: candidate.characterId,
    characterRevision: candidate.characterRevision,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: output.acceptanceId,
    acceptanceSha256: output.acceptanceSha256,
    runId: output.runId,
    outputCandidateSha256: output.outputCandidateSha256,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true,
    adopterId: input.adopterId,
  });
  const res = await fetch(
    `/api/characters/${encodeURIComponent(candidate.characterId)}/references/side/candidates/${encodeURIComponent(candidate.id)}/runs/${encodeURIComponent(output.runId)}/adopt`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(proof),
    },
  );
  return jsonOrThrow<CharacterSideProfileAdoptionResponse>(res);
}

/** Candidate-scoped media URL that serves bytes only after digest validation. */
export function characterSideProfileCandidateMediaUrl(
  characterId: string,
  candidateId: string,
  role: "source" | "supporting" | "target",
): string {
  return `/api/characters/${encodeURIComponent(characterId)}/references/side/candidates/${encodeURIComponent(candidateId)}/artifacts/${role}`;
}

/** Read-only evidence projection for the bounded Headshot candidate lane. */
export async function getCharacterHeadshotProjection(
  id: string,
): Promise<CharacterHeadshotProjection> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/headshot`,
    { cache: "no-store" },
  );
  return jsonOrThrow<CharacterHeadshotProjection>(res);
}

/** Issue one exact immutable Headshot preview without preparing a Run. */
export async function issueCharacterHeadshotCandidate(
  id: string,
): Promise<IssueCharacterHeadshotCandidateResponse> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/headshot/candidates`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  return jsonOrThrow<IssueCharacterHeadshotCandidateResponse>(res);
}

/** Accept only the hashes of the displayed Headshot preview. */
export async function acceptCharacterHeadshotCandidate(
  id: string,
  candidate: CharacterHeadshotCandidate,
): Promise<AcceptCharacterHeadshotCandidateResponse> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/headshot/candidates/${encodeURIComponent(candidate.id)}/accept`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(characterHeadshotAcceptanceProof(candidate)),
    },
  );
  return jsonOrThrow<AcceptCharacterHeadshotCandidateResponse>(res);
}

export interface CharacterHeadshotRunAdmissionResponse {
  readonly runId: string;
  readonly status: "admitting" | "queued" | "claimed" | "running";
  readonly characterId: string;
  readonly targetView: "headshot";
  readonly candidateId: string;
  readonly acceptanceId: string;
  readonly receiptPath: string;
}

/** Admit one fixed-Recipe Headshot Run using immutable ids and hashes only. */
export async function runCharacterHeadshotCandidate(
  id: string,
  candidate: CharacterHeadshotCandidate,
  acceptance: CharacterHeadshotCandidateAcceptance,
): Promise<CharacterHeadshotRunAdmissionResponse> {
  const authorization = characterManagedReferenceRunAuthorizationProof(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    candidate,
    acceptance,
  );
  const res = await fetch(
    `/api/characters/${encodeURIComponent(id)}/references/headshot/candidates/${encodeURIComponent(candidate.id)}/run`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(authorization),
    },
  );
  return jsonOrThrow<CharacterHeadshotRunAdmissionResponse>(res);
}

/** Read one receipt-bound Headshot output candidate; this never mutates Character. */
export async function getCharacterHeadshotRunOutput(
  characterId: string,
  candidateId: string,
  runId: string,
): Promise<CharacterHeadshotRunOutputProjection> {
  const res = await fetch(
    `/api/characters/${encodeURIComponent(characterId)}/references/headshot/candidates/${encodeURIComponent(candidateId)}/runs/${encodeURIComponent(runId)}`,
    { cache: "no-store" },
  );
  return jsonOrThrow<CharacterHeadshotRunOutputProjection>(res);
}

/** Append one explicit Headshot Human Review; this never adopts Character state. */
export async function reviewCharacterHeadshotRun(input: {
  readonly output: CharacterHeadshotRunOutputProjection;
  readonly reviewerId: string;
  readonly answers: CharacterHeadshotReviewAnswers;
  readonly note: string | null;
}): Promise<Readonly<{
  result: Readonly<{
    eventId: string;
    eventKey: string;
    inserted: boolean;
    outputSha256: string;
    verdict: "pass" | "partial" | "fail";
    disposition: "approved" | "inconclusive" | "rejected";
  }>;
  projection: CharacterHeadshotRunOutputProjection;
}>> {
  const { output } = input;
  const body = characterHeadshotHumanReviewInput({
    characterId: output.characterId,
    candidateId: output.candidateId,
    runId: output.runId,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    humanAttestation: true,
    reviewerId: input.reviewerId,
    answers: input.answers,
    note: input.note,
  });
  const res = await fetch(
    `/api/characters/${encodeURIComponent(output.characterId)}/references/headshot/candidates/${encodeURIComponent(output.candidateId)}/runs/${encodeURIComponent(output.runId)}/review`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return jsonOrThrow(res);
}

/** Explicitly adopt one separately approved Headshot output into Character. */
export async function adoptCharacterHeadshotRun(input: {
  readonly candidate: CharacterHeadshotCandidate;
  readonly output: CharacterHeadshotRunOutputProjection;
  readonly adopterId: string;
}): Promise<CharacterHeadshotAdoptionResponse> {
  const { candidate, output } = input;
  const review = output.review;
  if (
    !review
    || review.verdict !== "pass"
    || review.disposition !== "approved"
    || output.characterId !== candidate.characterId
    || output.candidateId !== candidate.id
    || output.candidateSha256 !== candidate.candidateSha256
    || output.acceptanceId !== review.acceptanceId
    || output.acceptanceSha256 !== review.acceptanceSha256
  ) {
    throw new Error(
      "Character Headshot adoption requires this exact candidate and an approved Human Review.",
    );
  }
  const proof = characterHeadshotAdoptionProof({
    version: CHARACTER_HEADSHOT_ADOPTION_COMMAND_VERSION,
    characterId: candidate.characterId,
    characterRevision: candidate.characterRevision,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: output.acceptanceId,
    acceptanceSha256: output.acceptanceSha256,
    runId: output.runId,
    outputCandidateSha256: output.outputCandidateSha256,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true,
    adopterId: input.adopterId,
  });
  const res = await fetch(
    `/api/characters/${encodeURIComponent(candidate.characterId)}/references/headshot/candidates/${encodeURIComponent(candidate.id)}/runs/${encodeURIComponent(output.runId)}/adopt`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(proof),
    },
  );
  return jsonOrThrow<CharacterHeadshotAdoptionResponse>(res);
}

/** Candidate-scoped Headshot media URL; the route validates exact digests. */
export function characterHeadshotCandidateMediaUrl(
  characterId: string,
  candidateId: string,
  role: "source" | "supporting" | "target",
): string {
  return `/api/characters/${encodeURIComponent(characterId)}/references/headshot/candidates/${encodeURIComponent(candidateId)}/artifacts/${role}`;
}

export interface CharacterManagedReferenceRunAdmissionResponse<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly runId: string;
  readonly status: "admitting" | "queued" | "claimed" | "running";
  readonly characterId: string;
  readonly targetView: TDefinition["targetView"];
  readonly candidateId: string;
  readonly acceptanceId: string;
  readonly receiptPath: string;
}

function registeredCharacterManagedReferenceBaseUrl(
  definition: CharacterManagedReferenceRecipe,
  characterId: string,
): string {
  return `/api/characters/${encodeURIComponent(characterId)}/references/${encodeURIComponent(definition.targetView)}`;
}

export async function getRegisteredCharacterManagedReferenceProjection<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  id: string,
): Promise<CharacterManagedReferenceProjection<TDefinition>> {
  const res = await fetch(
    registeredCharacterManagedReferenceBaseUrl(definition, id),
    { cache: "no-store" },
  );
  return jsonOrThrow(res);
}

export async function issueRegisteredCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  id: string,
  // `exactPrompt` only when the artist edited the words (a klein lane); an unedited issue sends exactly what it always did.
  request: { readonly seed?: "another" | number; readonly exactPrompt?: string } = {},
): Promise<IssueCharacterManagedReferenceCandidateResponse<TDefinition>> {
  const res = await fetch(
    `${registeredCharacterManagedReferenceBaseUrl(definition, id)}/candidates`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
  );
  return jsonOrThrow(res);
}

export async function acceptRegisteredCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  id: string,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
): Promise<AcceptCharacterManagedReferenceCandidateResponse<TDefinition>> {
  const res = await fetch(
    `${registeredCharacterManagedReferenceBaseUrl(definition, id)}/candidates/${encodeURIComponent(candidate.id)}/accept`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(characterManagedReferenceAcceptanceProof(candidate)),
    },
  );
  return jsonOrThrow(res);
}

export async function runRegisteredCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  id: string,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>,
): Promise<CharacterManagedReferenceRunAdmissionResponse<TDefinition>> {
  const authorization = characterManagedReferenceRunAuthorizationProof(
    definition,
    candidate,
    acceptance,
  );
  const res = await fetch(
    `${registeredCharacterManagedReferenceBaseUrl(definition, id)}/candidates/${encodeURIComponent(candidate.id)}/run`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(authorization),
    },
  );
  return jsonOrThrow(res);
}

export async function getRegisteredCharacterManagedReferenceRunOutput<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  candidateId: string,
  runId: string,
): Promise<CharacterManagedReferenceRunOutputProjection<TDefinition>> {
  const res = await fetch(
    `${registeredCharacterManagedReferenceBaseUrl(definition, characterId)}/candidates/${encodeURIComponent(candidateId)}/runs/${encodeURIComponent(runId)}`,
    { cache: "no-store" },
  );
  return jsonOrThrow(res);
}

export async function reviewRegisteredCharacterManagedReferenceRun<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: {
    readonly output: CharacterManagedReferenceRunOutputProjection<TDefinition>;
    readonly reviewerId: string;
    readonly answers: CharacterManagedReferenceReviewAnswers<TDefinition>;
    readonly note: string | null;
  },
): Promise<Readonly<{
  result: Readonly<{
    eventId: string;
    eventKey: string;
    inserted: boolean;
    outputSha256: string;
    verdict: "pass" | "partial" | "fail";
    disposition: "approved" | "inconclusive" | "rejected";
  }>;
  projection: CharacterManagedReferenceRunOutputProjection<TDefinition>;
}>> {
  const { output } = input;
  const body = characterManagedReferenceHumanReviewInput(definition, {
    characterId: output.characterId,
    candidateId: output.candidateId,
    runId: output.runId,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    humanAttestation: true,
    reviewerId: input.reviewerId,
    answers: input.answers,
    note: input.note,
  });
  const res = await fetch(
    `${registeredCharacterManagedReferenceBaseUrl(definition, output.characterId)}/candidates/${encodeURIComponent(output.candidateId)}/runs/${encodeURIComponent(output.runId)}/review`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return jsonOrThrow(res);
}

export async function adoptRegisteredCharacterManagedReferenceRun<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: {
    readonly candidate: CharacterManagedReferenceCandidate<TDefinition>;
    readonly output: CharacterManagedReferenceRunOutputProjection<TDefinition>;
    readonly adopterId: string;
  },
): Promise<CharacterManagedReferenceAdoptionResponse> {
  const { candidate, output } = input;
  const review = output.review;
  if (
    !review
    || review.verdict !== "pass"
    || review.disposition !== "approved"
    || output.characterId !== candidate.characterId
    || output.candidateId !== candidate.id
    || output.candidateSha256 !== candidate.candidateSha256
    || output.acceptanceId !== review.acceptanceId
    || output.acceptanceSha256 !== review.acceptanceSha256
  ) {
    throw new Error(
      `Character ${characterManagedReferenceTargetLabel(definition)} adoption requires this exact candidate and an approved Human Review.`,
    );
  }
  const proof = characterManagedReferenceAdoptionProof(definition, {
    version: CHARACTER_MANAGED_REFERENCE_ADOPTION_COMMAND_VERSION,
    characterId: candidate.characterId,
    characterRevision: candidate.characterRevision,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: output.acceptanceId,
    acceptanceSha256: output.acceptanceSha256,
    runId: output.runId,
    outputCandidateSha256: output.outputCandidateSha256,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true,
    adopterId: input.adopterId,
  });
  const res = await fetch(
    `${registeredCharacterManagedReferenceBaseUrl(definition, candidate.characterId)}/candidates/${encodeURIComponent(candidate.id)}/runs/${encodeURIComponent(output.runId)}/adopt`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(proof),
    },
  );
  return jsonOrThrow(res);
}

export function registeredCharacterManagedReferenceCandidateMediaUrl(
  definition: CharacterManagedReferenceRecipe,
  characterId: string,
  candidateId: string,
  role: "source" | "supporting" | "target",
  supportingIndex = 0,
): string {
  const base = `${registeredCharacterManagedReferenceBaseUrl(definition, characterId)}/candidates/${encodeURIComponent(candidateId)}/artifacts/${role}`;
  return role === "supporting"
    ? `${base}?supportingIndex=${supportingIndex}`
    : base;
}

// ── Voice Library (per-character voice samples — epic #43) ───────────────────

export async function listVoices(characterId?: string): Promise<Voice[]> {
  const qs = characterId
    ? `?characterId=${encodeURIComponent(characterId)}`
    : "";
  const res = await fetch(`/api/voices${qs}`, { cache: "no-store" });
  return (await jsonOrThrow<{ voices: Voice[] }>(res)).voices;
}

/* ── The project song: one track per project, measured, never analysed ───── */

export interface RadioTrack {
  /** File name on the shelf; what `attachProjectSongFromRadio` sends. */
  file: string;
  title: string;
  url: string;
}

export async function listRadioTracks(): Promise<RadioTrack[]> {
  const res = await fetch("/api/radio", { cache: "no-store" });
  return (await jsonOrThrow<{ tracks: RadioTrack[] }>(res)).tracks;
}

/** The two audio slots a project carries; `/song` and `/voiceover` are the same route body. */
export type ProjectAudioSlot = "song" | "voiceover";

/** Copy a shelf track under the project and measure it. Returns the project with the slot set. */
export async function attachProjectSongFromRadio(projectId: string, file: string, slot: ProjectAudioSlot = "song"): Promise<Project> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/${slot}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ radio: file }),
  });
  return (await jsonOrThrow<{ project: Project }>(res)).project;
}

/** Upload the producer's own track into the slot (the song, or the voiceover). */
export async function attachProjectSongUpload(projectId: string, file: File, slot: ProjectAudioSlot = "song"): Promise<Project> {
  const form = new FormData();
  form.append("audio", file, file.name);
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/${slot}`, { method: "POST", body: form });
  return (await jsonOrThrow<{ project: Project }>(res)).project;
}

/** How loud kept clip audio sits under the song, 0..1. */
export async function setProjectSongAmbienceGain(projectId: string, ambienceGain: number): Promise<Project> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/song`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ambienceGain }),
  });
  return (await jsonOrThrow<{ project: Project }>(res)).project;
}

/** Detach the slot's track; the project's copy of the file goes with it. */
export async function detachProjectSong(projectId: string, slot: ProjectAudioSlot = "song"): Promise<Project> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/${slot}`, { method: "DELETE" });
  return (await jsonOrThrow<{ project: Project }>(res)).project;
}

/**
 * Speak a line in a designed voice's recipe and keep it in that character's
 * Voice Library (the Voice Designer, `/api/voices/design` with `save`).
 */
export async function speakVoiceLine(input: {
  readonly characterId: string;
  readonly text: string;
  readonly recipe: VoiceRecipe;
  readonly label?: string;
}): Promise<Voice> {
  const res = await fetch("/api/voices/design", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: input.text,
      blend: input.recipe.blend,
      speed: input.recipe.speed,
      save: { characterId: input.characterId, label: input.label ?? `line: ${input.text.slice(0, 60)}` },
    }),
  });
  return (await jsonOrThrow<{ voice: Voice }>(res)).voice;
}

/** This shot speaks that Voice Library sample, from `offsetSeconds` into the take (§8ck). */
export async function setShotVoiceLine(
  projectId: string,
  shotId: string,
  body: { readonly voiceId: string; readonly offsetSeconds?: number },
): Promise<{ shot: Shot; project: Project }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/voice-line`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return jsonOrThrow<{ shot: Shot; project: Project }>(res);
}

/** The shot speaks nothing and gets back the lane it had before its line. */
export async function clearShotVoiceLine(projectId: string, shotId: string): Promise<{ shot: Shot; project: Project }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/voice-line`, {
    method: "DELETE",
  });
  return jsonOrThrow<{ shot: Shot; project: Project }>(res);
}

export async function uploadVoice(
  characterId: string,
  file: File,
  label?: string,
): Promise<Voice> {
  const form = new FormData();
  form.append("audio", file, file.name);
  form.append("characterId", characterId);
  if (label) form.append("label", label);
  const res = await fetch("/api/voices", { method: "POST", body: form });
  return (await jsonOrThrow<{ voice: Voice }>(res)).voice;
}

export async function renameVoice(id: string, label: string): Promise<Voice> {
  const res = await fetch(`/api/voices/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label }),
  });
  return (await jsonOrThrow<{ voice: Voice }>(res)).voice;
}

export async function deleteVoice(id: string): Promise<void> {
  const res = await fetch(`/api/voices/${id}`, { method: "DELETE" });
  await jsonOrThrow(res);
}

// ── Character looks (wardrobe variants) ───────────────────────────────────────

/** Add a look (wardrobe variant) to a character. Returns the updated character. */
export async function newLook(
  characterId: string,
  input: { name: string; description: string; config?: CharacterConfig },
): Promise<Character> {
  const res = await fetch(`/api/characters/${characterId}/looks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await jsonOrThrow<{ character: Character }>(res)).character;
}

/** Edit a look. Returns the updated character. */
export async function editLook(
  characterId: string,
  lookId: string,
  patch: { name?: string; description?: string; config?: CharacterConfig },
): Promise<Character> {
  const res = await fetch(`/api/characters/${characterId}/looks/${lookId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (await jsonOrThrow<{ character: Character }>(res)).character;
}

/** Delete a look. Returns the updated character. */
export async function deleteLook(
  characterId: string,
  lookId: string,
): Promise<Character> {
  const res = await fetch(`/api/characters/${characterId}/looks/${lookId}`, {
    method: "DELETE",
  });
  return (await jsonOrThrow<{ character: Character }>(res)).character;
}

/*
 * renderLook and pollLook were deleted on 2026-12-02. Both fetched
 * /api/characters/[id]/looks/[lookId]/render, which is not in the tree, and
 * neither had a caller: a Look renders through its packaged Runs
 * (/looks/[lookId]/runs, below).
 */

/** Pure latest durable Run projection for one Character Look Plan. */
export async function getCharacterLookWorkflow(
  characterId: string,
  lookId: string,
): Promise<CharacterLookWorkflowProjection> {
  const res = await fetch(
    `/api/characters/${characterId}/looks/${lookId}/runs`,
    { cache: "no-store" },
  );
  return jsonOrThrow<CharacterLookWorkflowProjection>(res);
}

/** Admit one fresh-seed, two-baseline, receipt-bound Look option. */
export async function generateCharacterLookWorkflow(
  characterId: string,
  lookId: string,
): Promise<CharacterLookWorkflowProjection> {
  const res = await fetch(
    `/api/characters/${characterId}/looks/${lookId}/runs`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  return jsonOrThrow<CharacterLookWorkflowProjection>(res);
}

/** Explicit Human Discard or Use New for the exact receipt-bound output. */
export async function decideCharacterLookWorkflow(input: {
  characterId: string;
  lookId: string;
  runId: string;
  decision: "use-new" | "discard";
  note?: string;
}): Promise<CharacterLookWorkflowProjection> {
  const res = await fetch(
    `/api/characters/${input.characterId}/looks/${input.lookId}/runs/${input.runId}/decision`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision: input.decision,
        ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      }),
    },
  );
  return (await jsonOrThrow<{
    projection: CharacterLookWorkflowProjection;
  }>(res)).projection;
}

export interface ComfyCapabilities {
  /** Is ComfyUI answering at all? */
  online: boolean;
  /**
   * Can the live ComfyUI run the reference-sheet lane — IC-LoRA nodes
   * registered, adapter on disk, and the app's patch contract still holding?
   *
   * This carried four more fields (`sam3`, `sam3Track`, `poseControl` and a
   * per-effect map). Every one named a template the LTX 2.3 purge deleted, and
   * nothing but the Director panel ever read any of them.
   */
  ltxIngredients: boolean;
}

/** Optional ComfyUI capabilities. Any failure reads as "not available". */
export async function getCapabilities(): Promise<ComfyCapabilities> {
  try {
    const res = await fetch("/api/comfy/capabilities", { cache: "no-store" });
    const caps = await jsonOrThrow<Partial<ComfyCapabilities>>(res);
    return { online: !!caps.online, ltxIngredients: !!caps.ltxIngredients };
  } catch {
    return { online: false, ltxIngredients: false };
  }
}

// ── Location library ──────────────────────────────────────────────────────────

export interface LocationRenderStatus {
  phase: string;
  location: Location | null;
  run: {
    id: string;
    status: string;
    promptId: string | null;
    packageId: string | null;
    revisionId: string | null;
    recipeId: string | null;
    recipeVersion: string | null;
    bindings: readonly { slotId: string; value: unknown }[];
    error: string | null;
    createdAt: string;
    updatedAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    receiptPath: string;
  } | null;
  runId: string | null;
  error: string | null;
}

export interface LocationRenderSettings {
  prompt: string;
  /*
   * OPTIONAL since 2026-08-23, and that is the whole fix.
   *
   * The panel held `useState(0)` and sent `seed: 0` on every render. The server
   * resolves `input.intent.seed ?? dependencies.randomSeed()`, and `0 ?? x` is
   * `0` — `??` only falls through on null/undefined — so `randomSeed()` was
   * unreachable and every establishing image for a given location came back
   * byte-identical. "Render establishing again" was a guaranteed no-op that
   * still spent a z-image render and the location's active-run 409 window.
   *
   * Omit it for a fresh seed; send a number to reproduce one. The sibling
   * `renderItem` already POSTs no body and reaches `randomSeed()`, so this makes
   * the two lanes agree rather than inventing a rule.
   */
  seed?: number;
  width: number;
  height: number;
}

interface LegacyLocationRenderStatus {
  phase: "idle" | "queued" | "rendering" | "completed" | "failed" | "unknown" | "held";
  location: Location | null;
  error?: string | null;
}

export async function listLocations(): Promise<Location[]> {
  const res = await fetch("/api/locations", { cache: "no-store" });
  return (await jsonOrThrow<{ locations: Location[] }>(res)).locations;
}

export async function newLocation(input: {
  name: string;
  description: string;
  config?: LocationConfig;
  /** Make it a place in this world (a top-level Location). */
  parentId?: string;
}): Promise<Location> {
  const res = await fetch("/api/locations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await jsonOrThrow<{ location: Location }>(res)).location;
}

/** One picture a location's establishing Run produced (GET /api/locations/[id]/renders). */
export interface LocationRenderEntry {
  runId: string;
  ref: ComfyRef;
  prompt: string | null;
  seed: number | null;
  width: number | null;
  height: number | null;
  settledAt: string;
  current: boolean;
  sameWords: boolean;
}

/** Every render this location has had, newest first. Read-only. */
export async function listLocationRenders(id: string): Promise<LocationRenderEntry[]> {
  const res = await fetch(`/api/locations/${encodeURIComponent(id)}/renders`, { cache: "no-store" });
  return (await jsonOrThrow<{ entries: LocationRenderEntry[] }>(res)).entries;
}

/** Make an earlier render this location's image again. */
export async function chooseLocationRenderAsImage(id: string, runId: string): Promise<Location> {
  const res = await fetch(`/api/locations/${encodeURIComponent(id)}/image`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId }),
  });
  return (await jsonOrThrow<{ location: Location }>(res)).location;
}

export async function editLocation(
  id: string,
  patch: { name?: string; description?: string; config?: LocationConfig; worldLook?: string | null },
): Promise<Location> {
  const res = await fetch(`/api/locations/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (await jsonOrThrow<{ location: Location }>(res)).location;
}

export async function removeLocation(id: string): Promise<void> {
  await jsonOrThrow(await fetch(`/api/locations/${id}`, { method: "DELETE" }));
}

export async function renderLocation(
  id: string,
  settings: LocationRenderSettings,
): Promise<LocationRenderStatus> {
  const res = await fetch(`/api/locations/${id}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  return jsonOrThrow<LocationRenderStatus>(res);
}

export async function pollLocation(id: string): Promise<LocationRenderStatus> {
  const res = await fetch(`/api/locations/${id}/render`, { cache: "no-store" });
  return jsonOrThrow<LocationRenderStatus>(res);
}

/**
 * ONE ANGLE OF A LIBRARY LOCATION (2026-11-17, lib/projects/location-angles.ts): side and closer are edits of its
 * picture, reverse is drawn from its words and its world's look. `from` names the wall for a side only (null
 * otherwise); `seed` is omitted for a fresh one. Refused with the vocabulary's reason for a low or high angle, a
 * relation or camera equipment.
 */
export interface LocationAngleDrawRequest {
  kind: LocationAngleKind;
  toward: string;
  from: LocationAngleSide | null;
  /** Where the viewpoint stands, stated by the artist; omitted is the measured room wording. */
  setting?: LocationAngleSetting;
  seed?: number;
  /** How many drawings of this intent, one Lab Run each (1 to 8; omitted is 1). A seed asked for is the first; the rest follow it. */
  count?: number;
  /** The artist's own words for the drawing, in place of the composed ones. */
  words?: string;
}

/** What one draw press admitted: the first drawing (`draw`), all of them in order (`draws`), and why a later one was refused. */
export interface LocationAngleDrawResult {
  location: Location;
  draw: LocationAngleCandidate;
  draws: LocationAngleCandidate[];
  /** Null when every drawing asked for was admitted. */
  refused: string | null;
}

/**
 * Every view of a location in one reading: its wide and words, every kept view (legacy slot views marked), every
 * drawing newest first with its pick, how many picks wait for the GPU, the drawing on the GPU now (`progress.runId` is
 * the `prompt_id` of its `/api/comfy/events` progress), each kind's newest kept picture, and the lanes. Picks waiting
 * for the GPU are applied by this read when the GPU is free; nothing is queued.
 */
export async function listLocationAngles(id: string): Promise<LocationAngleReading> {
  const res = await fetch(`/api/locations/${encodeURIComponent(id)}/angles`, { cache: "no-store" });
  return jsonOrThrow<LocationAngleReading>(res);
}

/** Draw one angle `count` times (default once): ONE Lab Run each on the GPU, recorded as candidates. Nothing is kept; that is a pick or `keepLocationAngle`. */
export async function drawLocationAngle(
  id: string,
  angle: LocationAngleDrawRequest,
): Promise<LocationAngleDrawResult> {
  const res = await fetch(`/api/locations/${encodeURIComponent(id)}/angles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(angle),
  });
  return jsonOrThrow<LocationAngleDrawResult>(res);
}

/**
 * Keep one finished drawing as one of the location's views (appended to its coverage): the artist's press, by the
 * drawing's Run and the digest shown. Refused (409) while a GPU job is active; `pickLocationAngle` is not.
 */
export async function keepLocationAngle(
  id: string,
  drawing: { runId: string; sha256: string },
): Promise<{ location: Location; view: LocationAngleView; outcome: "kept" | "already-kept"; coverageId: string }> {
  const res = await fetch(`/api/locations/${encodeURIComponent(id)}/angles`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: drawing.runId, sha256: drawing.sha256 }),
  });
  return jsonOrThrow<{ location: Location; view: LocationAngleView; outcome: "kept" | "already-kept"; coverageId: string }>(res);
}

/** What a pick did: the pick is recorded; `inCoverage` says whether the location's kept views follow it yet. */
export interface LocationAnglePickResult {
  outcome: "picked" | "unpicked" | "unchanged";
  runId: string;
  picked: boolean;
  inCoverage: boolean;
  /** Recorded, and waiting for the GPU to be free before the kept views follow it; read again later. */
  waitingForGpu: boolean;
  /** The location's whole reading after the pick, as `listLocationAngles` returns it. */
  reading: LocationAngleReading;
}

/** A location's new main pictures, newest first, and the words to start from. */
export async function readLocationPictures(id: string): Promise<LocationPicturesReading> {
  return jsonOrThrow<LocationPicturesReading>(await fetch(`/api/locations/${encodeURIComponent(id)}/pictures`, { cache: "no-store" }));
}
/** Draws new main pictures for a location from exactly these words; its picture does not change. */
export async function drawLocationPictures(id: string, body: { prompt: string; count: number }): Promise<LocationPicturesReading> {
  return jsonOrThrow<LocationPicturesReading>(await fetch(`/api/locations/${encodeURIComponent(id)}/pictures`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
}
/** Makes one drawn picture the location's picture: its Run and the digest of the picture shown. */
export async function chooseLocationPicture(id: string, body: { runId: string; sha256: string }): Promise<LocationPicturesReading> {
  return jsonOrThrow<LocationPicturesReading>(await fetch(`/api/locations/${encodeURIComponent(id)}/pictures`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
}

/** Moves a drawing to the Lab's Trash, or brings it back. Nothing is deleted. */
export async function trashLabDrawing(runId: string, op: "trash" | "restore"): Promise<void> {
  const res = await fetch("/api/lab/runs/trash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [runId], op }) });
  await jsonOrThrow<unknown>(res);
}

/**
 * Pick (or un-pick) one finished drawing, by its Run and the digest of the picture shown. Never blocked by the GPU:
 * the pick is recorded at once and the location's kept views follow it when the GPU is free.
 */
export async function pickLocationAngle(
  id: string,
  pick: { runId: string; sha256: string; picked: boolean },
): Promise<LocationAnglePickResult> {
  const res = await fetch(`/api/locations/${encodeURIComponent(id)}/angles/picks`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: pick.runId, sha256: pick.sha256, picked: pick.picked }),
  });
  return jsonOrThrow<LocationAnglePickResult>(res);
}

/**
 * Make one finished drawing its own place: a NEW library location in the same world, whose picture is the drawing's
 * exact bytes and whose words are the thing it looks toward and then this location's words.
 */
export async function promoteLocationAngle(
  id: string,
  drawing: { runId: string; sha256: string; name: string },
): Promise<{ location: Location; from: { locationId: string; runId: string } }> {
  const res = await fetch(`/api/locations/${encodeURIComponent(id)}/angles/promote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: drawing.runId, sha256: drawing.sha256, name: drawing.name }),
  });
  return jsonOrThrow<{ location: Location; from: { locationId: string; runId: string } }>(res);
}

/*
 * The location-look WRITE and RENDER lifecycle was removed on 2026-08-21:
 * newLocationLook, editLocationLook, deleteLocationLook, renderLocationLook
 * and pollLocationLook, with their three routes and the location-store trio
 * behind them.
 *
 * They had zero callers and were not 409 stubs: POST /looks, PATCH and DELETE
 * /looks/[lookId] were live and unfenced, so the only thing standing between
 * them and a real write to a producer's location store was that no UI asked.
 * The render half was already fenced by UNPACKAGED_GENERATION_ENABLED.
 *
 * The READ path stays: location.looks is rendered by LegacyLooksReview in
 * components/location-library.tsx, which labels itself "review only", and
 * tests/location-library-transparency.test.mjs pins that it stays read-only.
 */

export async function uploadLocationRef(
  id: string,
  file: File,
): Promise<Location> {
  const form = new FormData();
  form.append("image", file);
  const res = await fetch(`/api/locations/${id}/upload`, {
    method: "POST",
    body: form,
  });
  return (await jsonOrThrow<{ location: Location }>(res)).location;
}

// Design assets (Canvas board): the per-project design-asset endpoints were RETIRED —
// use the global item store below (/api/items) instead.

// ── Items (global canvas library) ─────────────────────────────────────────────

export interface ItemRenderStatus {
  phase: string;
  item: DesignAsset | null;
  run: {
    id: string;
    status: string;
    promptId: string | null;
    packageId: string | null;
    revisionId: string | null;
    recipeId: string | null;
    recipeVersion: string | null;
    bindings: readonly { slotId: string; value: unknown }[];
    error: string | null;
    createdAt: string;
    updatedAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    receiptPath: string;
  } | null;
  runId: string | null;
  error: string | null;
}

/** The global item library (props / wardrobe / style / motif). */
export async function listItems(): Promise<DesignAsset[]> {
  const res = await fetch(`/api/items`, { cache: "no-store" });
  return (await jsonOrThrow<{ items: DesignAsset[] }>(res)).items;
}

/** Create a global item. `type` is any string. */
export async function newItem(input: {
  type: string;
  name: string;
  description: string;
}): Promise<DesignAsset> {
  const res = await fetch(`/api/items`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await jsonOrThrow<{ item: DesignAsset }>(res)).item;
}

/** Edit a global item. Returns the updated item. */
export async function editItem(
  id: string,
  patch: { type?: string; name?: string; description?: string },
): Promise<DesignAsset> {
  const res = await fetch(`/api/items/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (await jsonOrThrow<{ item: DesignAsset }>(res)).item;
}

/** Delete a global item. */
export async function deleteItem(id: string): Promise<void> {
  const res = await fetch(`/api/items/${id}`, { method: "DELETE" });
  await jsonOrThrow<{ ok: true }>(res);
}

/** Admit one exact item-reference Workflow Package Run. */
/**
 * Admit one item reference Run. With `settings` the item studio sends the exact
 * prompt, optional seed and size it shows (the Recipe declares all four);
 * without them the server uses the stored description and its own defaults.
 */
export async function renderItem(
  id: string,
  settings?: { prompt: string; seed?: number; width: number; height: number },
): Promise<ItemRenderStatus> {
  /* `{}` without settings: the route reads an empty object exactly as it reads an empty body. */
  const res = await fetch(`/api/items/${id}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings ?? {}),
  });
  return jsonOrThrow<ItemRenderStatus>(res);
}

/** One picture an item's reference Run produced (GET /api/items/[id]/renders). */
export interface ItemRenderEntry {
  runId: string;
  ref: ComfyRef;
  prompt: string | null;
  seed: number | null;
  width: number | null;
  height: number | null;
  settledAt: string;
  current: boolean;
  sameWords: boolean;
}

/** Every render this item has had, newest first. Read-only. */
export async function listItemRenders(id: string): Promise<ItemRenderEntry[]> {
  const res = await fetch(`/api/items/${encodeURIComponent(id)}/renders`, { cache: "no-store" });
  return (await jsonOrThrow<{ entries: ItemRenderEntry[] }>(res)).entries;
}

/** Make an earlier render this item's image again. */
export async function chooseItemRenderAsImage(id: string, runId: string): Promise<DesignAsset> {
  const res = await fetch(`/api/items/${encodeURIComponent(id)}/image`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId }),
  });
  return (await jsonOrThrow<{ item: DesignAsset }>(res)).item;
}

/** Poll a global item's in-flight render. */
export async function pollItem(id: string): Promise<ItemRenderStatus> {
  const res = await fetch(`/api/items/${id}/render`, { cache: "no-store" });
  return jsonOrThrow<ItemRenderStatus>(res);
}

/** Upload your own reference image for a global item. Returns the item. */
export async function uploadItemImage(
  id: string,
  file: File,
): Promise<DesignAsset> {
  const form = new FormData();
  form.append("image", file);
  const res = await fetch(`/api/items/${id}/upload`, {
    method: "POST",
    body: form,
  });
  return (await jsonOrThrow<{ item: DesignAsset }>(res)).item;
}

// ── Motion Library (reusable driving clips for LTX Pose Transfer) ──────────────

export async function listMotions(): Promise<Motion[]> {
  const res = await fetch(`/api/motions`, { cache: "no-store" });
  return (await jsonOrThrow<{ motions: Motion[] }>(res)).motions;
}

/** Upload a driving clip once — it's bounded server-side and kept for reuse. */
export async function addMotion(file: File, label: string): Promise<Motion> {
  const form = new FormData();
  form.append("video", file);
  if (label.trim()) form.append("label", label.trim());
  const res = await fetch(`/api/motions`, { method: "POST", body: form });
  return (await jsonOrThrow<{ motion: Motion }>(res)).motion;
}

export async function renameMotion(id: string, label: string): Promise<Motion> {
  const res = await fetch(`/api/motions/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label }),
  });
  return (await jsonOrThrow<{ motion: Motion }>(res)).motion;
}

export async function deleteMotion(id: string): Promise<void> {
  const res = await fetch(`/api/motions/${id}`, { method: "DELETE" });
  await jsonOrThrow<{ ok: true }>(res);
}

// ── LTX Ingredients (compose a reference sheet from studio assets → video) ─────

export interface IngredientsRenderResult {
  promptId: string;
  sheet: ComfyRef;
  prompt: string;
  panels: number;
  /** Clip length actually rendered (server-clamped from the requested duration). */
  frames?: number;
}
export interface IngredientsPollResult {
  phase: string;
  video: ComfyRef | null;
  error?: string | null;
  queuePosition?: number;
  /** Historical field from the quarantined two-stage composer. */
  promptId?: string;
  recovery?: { active: true; state: "read-only" | "held" };
}

/** Poll an in-flight Ingredients video render. */
export async function pollIngredients(
  promptId: string,
): Promise<IngredientsPollResult> {
  const res = await fetch(
    `/api/canvas/ingredients?promptId=${encodeURIComponent(promptId)}`,
    {
      cache: "no-store",
    },
  );
  return jsonOrThrow<IngredientsPollResult>(res);
}

export interface IngredientsRenderRecord {
  id: string;
  lane?: "legacy-ingredients" | "legacy-effect" | "ltx-clip-candidate";
  candidateKind?: "v2v-retake" | "extend-previous-clip";
  promptId: string;
  prompt: string;
  sheet?: ComfyRef | null;
  sourceClip?: ComfyRef | null;
  effectId?: string;
  effectLabel?: string;
  shotId?: string | null;
  video: ComfyRef | null;
  status: "rendering" | "completed" | "failed";
  error?: string | null;
  characterName?: string | null;
  panels?: number;
  /** Rendered length (LTX frames) + fps — for the gallery's duration chip + faithful re-render. */
  frames?: number;
  fps?: number;
  /** The composer inputs behind this render — present on composes, drives "Edit". */
  compose?: {
    characterId?: string | null;
    itemIds?: string[];
    locationId?: string | null;
    action?: string;
    strength?: number;
  } | null;
  createdAt: string;
  updatedAt: string;
  /** Derived response metadata; never persisted into the legacy render store. */
  recovery?: { active: true; state: "held"; message: string };
}

/** List all Ingredients renders. This recovery endpoint is a read-only projection. */
export async function listIngredientsRenders(): Promise<
  IngredientsRenderRecord[]
> {
  const res = await fetch(`/api/canvas/ingredients`, { cache: "no-store" });
  return (await jsonOrThrow<{ renders: IngredientsRenderRecord[] }>(res))
    .renders;
}

/** Remove a render from the gallery. */
export async function deleteIngredientsRender(id: string): Promise<void> {
  const res = await fetch(
    `/api/canvas/ingredients?id=${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  await jsonOrThrow<{ ok: true }>(res);
}

// ── LTX per-shot Retake / effects (Water, Deblur, …) ──────────────────────────

/** This shot's Retake renders (settles in-flight ones). */

/** Promote a take into the shot's clip (non-destructive — original is kept). */

/** Promote a completed ledger-backed LTX clip candidate into the shot's clip. */

/** Revert the shot's clip back to the pre-Retake original. */

/** Delete a take render record. */

// ── Storage ───────────────────────────────────────────────────────────────────

export interface StorageInfo {
  disk: { totalBytes: number; freeBytes: number; usedBytes: number } | null;
  projectBytes: number;
  projects: {
    id: string;
    name: string;
    slug: string;
    shots: number;
    bytes: number;
    files: number;
    updatedAt: string;
  }[];
}

export async function getStorage(): Promise<StorageInfo> {
  const res = await fetch("/api/storage", { cache: "no-store" });
  return jsonOrThrow<StorageInfo>(res);
}

// ── Director Chat ─────────────────────────────────────────────────────────────

export async function getDirectorReorderProposals(projectId: string): Promise<import("@/lib/director/reorder-proposal").DirectorReorderProposalView[]> {
  const res = await fetch(`/api/projects/${projectId}/director/proposals`, { cache: "no-store" });
  return (await jsonOrThrow<{ proposals: import("@/lib/director/reorder-proposal").DirectorReorderProposalView[] }>(res)).proposals;
}

export async function proposeDirectorReorder(projectId: string, shotId: string, direction: "earlier" | "later"): Promise<import("@/lib/director/reorder-proposal").DirectorReorderProposalView> {
  const res = await fetch(`/api/projects/${projectId}/director/proposals`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shotId, direction }),
  });
  return jsonOrThrow(res);
}

/**
 * A SHOT ORDER PROPOSAL (P3): the artist's change to the film's built Shots (moves, the whole order, insert, copy, split,
 * merge, out of the film and back) or a Film's Shots following its plan, issued for review. Nothing changes until the
 * artist accepts it (`decideDirectorReorderProposal`).
 */
export async function proposeShotOrder(projectId: string, ops: readonly import("@/lib/director/reorder-proposal").ShotOrderOp[], origin: "artist" | "plan"): Promise<import("@/lib/director/reorder-proposal").DirectorReorderProposalView> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/director/proposals`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ops, origin }),
  });
  return jsonOrThrow(res);
}

export async function decideDirectorReorderProposal(proposalId: string, decision: "accept" | "refuse"): Promise<import("@/lib/director/reorder-proposal").DirectorReorderProposalView & { project: Project }> {
  const res = await fetch("/api/director/execute", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proposalId, decision }),
  });
  return jsonOrThrow(res);
}

export interface DirectorResponse {
  /** Observed reply phases; model phases are zero when the reply reads records directly. */
  answerTiming?: Readonly<Record<string,number|null>>;
  userMessage: DirectorConversationMessage;
  assistantMessage: DirectorConversationMessage;
  conversation?: DirectorConversationSnapshot;
  project?: Project;
  /** Always null in advisor mode; retained so old clients fail closed. */
  shot: Shot | null;
  /** Always empty in advisor mode; legacy mutation responses used this field. */
  shots?: Shot[];
  plan: DirectorPlan;
  /** Legacy mutation receipt; advisor-only responses never set it. */
  undone?: boolean;
  /** Exact immutable Run facts when the message asks what settings executed. */
  runSettingsEvidence?: DirectorRunSettingsEvidence;
}

/** One recorded brain call of a Director turn: the exact messages it was given and what came back (#154). */
export interface DirectorReadCall {
  passId: string;
  /** A Director turn's answer the turn did not deliver as written (S1 delivery): not read back; kept whole only in the Room Pass record. */
  answerHeld?: "withheld" | "replaced" | "trimmed" | "failed" | "undelivered";
  callIndex?: number;
  attempt?: number;
  model?: string | null;
  role?: string | null;
  finishReason?: string | null;
  truncated?: string | null;
  ts: string;
  status: string;
  ms: number;
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  answer: string | null;
  error: string | null;
  summary: string | null;
  result: Record<string, unknown> | null;
  dropped: { what: string; reason: string }[];
}

/** What the Director read for a turn: its room pass, read back whole. A read. */
export async function getDirectorRead(projectId: string, passId: string): Promise<DirectorReadCall[]> {
  const res = await fetch(`/api/projects/${projectId}/room-passes?passId=${encodeURIComponent(passId)}`, {
    cache: "no-store",
  });
  return (await jsonOrThrow<{ passes: DirectorReadCall[] }>(res)).passes;
}

export async function getDirectorMessages(
  projectId: string,
): Promise<DirectorMessage[]> {
  const res = await fetch(`/api/projects/${projectId}/director`, {
    cache: "no-store",
  });
  return (await jsonOrThrow<{ messages: DirectorMessage[] }>(res)).messages;
}

/**
 * The existing project transcript and grounded durable production projection. A read. `mediaEvidence: "omit"` is
 * the polled reading: no media bytes are identified, and the caller carries its last exact reading (see
 * carryDirectorMediaEvidence) or reads exactly again.
 */
export async function fetchDirectorConversation(projectId: string, options: { readonly mediaEvidence?: "omit" } = {}): Promise<DirectorConversationSnapshot> {
  const query = options.mediaEvidence === "omit" ? "?mediaEvidence=omit" : "";
  const result = await jsonOrThrow<DirectorConversationSnapshot>(await fetch(`/api/projects/${encodeURIComponent(projectId)}/director${query}`, { cache: "no-store" }));
  return directorConversationDefaults(result);
}
function directorConversationDefaults(result: DirectorConversationSnapshot): DirectorConversationSnapshot {
  return { ...result, question: result.question ?? null, summary: result.summary ?? "",
    state: result.state ?? { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null } };
}
/** The reading a poll was answered against, and the token that names it to the server. */
export interface DirectorHeldReading { readonly token: string; readonly reading: DirectorConversationSnapshot }
/**
 * The five-second poll (`?mediaEvidence=omit`), sent as only what changed since the held reading
 * (`lib/director/conversation-delta.ts`). Returns the whole reading, and the reading to hold for the next poll (null
 * when the server sent a whole reading). A delta that cannot apply to the held reading is read again against none.
 */
export async function pollDirectorConversation(projectId: string, held: DirectorHeldReading | null): Promise<{ readonly reading: DirectorConversationSnapshot; readonly held: DirectorHeldReading | null }> {
  const read = async (from: DirectorHeldReading | null) => jsonOrThrow<unknown>(await fetch(`/api/projects/${encodeURIComponent(projectId)}/director?mediaEvidence=omit`,
    { cache: "no-store", headers: { [DIRECTOR_HELD_READING_HEADER]: from?.token ?? "" } }));
  let result = await read(held);
  if (!isDirectorReadingDelta(result)) return { reading: directorConversationDefaults(result as DirectorConversationSnapshot), held: null };
  let reading: DirectorConversationSnapshot;
  try { reading = applyDirectorReadingDelta(held?.reading ?? null, result.delta); }
  catch {
    result = await read(null);
    if (!isDirectorReadingDelta(result)) return { reading: directorConversationDefaults(result as DirectorConversationSnapshot), held: null };
    reading = applyDirectorReadingDelta(null, result.delta);
  }
  reading = directorConversationDefaults(reading);
  return { reading, held: { token: result.delta.token, reading } };
}
/** The request progress alone (`x-director-read: execution`): what a poll shows while a command is pending. */
export async function fetchDirectorConversationExecution(projectId: string): Promise<DirectorConversationExecution | null> {
  const result = await jsonOrThrow<unknown>(await fetch(`/api/projects/${encodeURIComponent(projectId)}/director?mediaEvidence=omit`,
    { cache: "no-store", headers: { [DIRECTOR_READ_VIEW_HEADER]: "execution" } }));
  // A server that answers with the whole reading carries the same field.
  return isDirectorExecutionReading(result) ? result.execution : (result as DirectorConversationSnapshot | null)?.state?.execution ?? null;
}

/** Canonical conversation commands retain the existing planning, artist and GPU gates. */
export async function postDirectorConversation(projectId: string, input: DirectorConversationPostInput): Promise<DirectorResponse> {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/director`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  const result = await response.json() as DirectorResponse & { error?: string };
  // A grounded refusal is a recorded conversation turn, not an unrecorded transport failure.
  if (!response.ok && !(result.userMessage && result.assistantMessage && result.conversation)) throw new Error(result.error ?? `HTTP ${response.status}`);
  return result;
}

/** Project trace invalidates reads only; it never supplies creative or execution authority. */
export function subscribeDirectorConversation(projectId: string, callbacks: { onChange: () => void; onConnection: (state: "connected" | "reconnecting") => void }): () => void {
  const events = new EventSource(`/api/trace/events?${new URLSearchParams({ projectId, view: "changes" })}`);
  let previous = "";
  events.onopen = () => { callbacks.onConnection("connected"); callbacks.onChange(); };
  events.onerror = () => callbacks.onConnection("reconnecting");
  events.onmessage = event => {
    try {
      const result = JSON.parse(event.data) as { receipts?: { id?: string; ts?: string; projectId?: string | null }[] };
      if (!Array.isArray(result.receipts)) return;
      const identity = JSON.stringify(result.receipts.filter(row => row.projectId === projectId).map(row => [row.id, row.ts]));
      if (identity !== previous) { previous = identity; callbacks.onChange(); }
    } catch { /* Interrupted events recover from the durable GET. */ }
  };
  return () => events.close();
}

/** Send feedback to the advisor-only Director; change requests return unapplied recommendations. */
export async function sendDirectorMessage(
  projectId: string,
  text: string,
  shotId: string | null,
  runId: string | null = null,
): Promise<DirectorResponse> {
  const res = await fetch(`/api/projects/${projectId}/director`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, shotId, runId }),
  });
  return jsonOrThrow<DirectorResponse>(res);
}

export async function addShot(
  projectId: string,
  input: AddShotInput,
): Promise<Shot> {
  const res = await fetch(`/api/projects/${projectId}/shots`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await jsonOrThrow<{ shot: Shot }>(res)).shot;
}

/** Edit a shot's CONFIG (render state can't be set here — see approve/pickShotKeyframe). */
/**
 * Patch one Shot, and hand back the PROJECT the server saw afterwards.
 *
 * The project is returned because a shot patch can change project-level state:
 * casting a character freezes a descriptor — name, description and the
 * hash-bound source artifact — into `project.castDescriptors`. A caller that
 * updates only the shot keeps a stale project, and the cast chip then renders
 * its fallback name ("Unbound cast") for a character that is correctly cast.
 *
 * `shot` stays first in the tuple so the common caller reads
 * `const { shot } = await patchShot(...)` and ignores the rest.
 */
export async function patchShot(
  projectId: string,
  shotId: string,
  patch: ShotEdit,
): Promise<{ shot: Shot; project: Project | null }> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const body = await jsonOrThrow<{ shot: Shot; project?: Project }>(res);
  return { shot: body.shot, project: body.project ?? null };
}

/** Compile and issue a read-only Guided preview bound to the current Shot source. */
export async function issueShotPromptCandidate(
  projectId: string,
  shotId: string,
  input: IssueLtxI2vPromptCandidateInput,
): Promise<IssueLtxI2vPromptCandidateResult> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/prompt-candidates`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return jsonOrThrow<IssueLtxI2vPromptCandidateResult>(res);
}

/** Explicitly adopt the exact immutable preview; no replacement text is sent. */
export async function acceptShotPromptCandidate(
  projectId: string,
  shotId: string,
  candidate: LtxI2vPromptCandidate,
): Promise<AcceptPromptCandidateResult> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/prompt-candidates/${encodeURIComponent(candidate.id)}/accept`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(promptCandidateAcceptanceInput(candidate)),
    },
  );
  return jsonOrThrow<AcceptPromptCandidateResult>(res);
}

/** Approve a shot's completed clip (trusted render-state transition). */
/**
 * Approve a take, optionally with the producer's note.
 *
 * The note is bound to the output's exact bytes in the Generation Receipt and
 * scoped to the Run's qualification scope, so an observation stays attached to the
 * configuration that earned it and survives a base-model change.
 */
export async function approveShot(
  projectId: string,
  displayedShot: Pick<Shot, "id" | "clip" | "clipRunId"> | string,
  note?: string | null,
): Promise<Shot> {
  // Keep the legacy ID-only API usable; every producer control supplies its
  // displayed Shot so a delayed click cannot approve an unseen replacement.
  const shotId = typeof displayedShot === "string" ? displayedShot : displayedShot.id;
  if (typeof displayedShot !== "string" && !displayedShot.clip) {
    throw new Error("Nothing to approve. Render the clip first.");
  }
  const expectedTake = typeof displayedShot === "string" ? undefined : {
    clip: displayedShot.clip,
    clipRunId: displayedShot.clipRunId ?? null,
  };
  const res = await fetch(
    `/api/projects/${projectId}/shots/${shotId}/approve`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ note: note ?? null, expectedTake }),
    },
  );
  return (await jsonOrThrow<{ shot: Shot }>(res)).shot;
}

/**
 * Upload the producer's own opening frame for a shot (#59's frame drawer). The
 * server measures it, refuses an off-aspect or under-sized image with the clip
 * lane's own rule, and adopts it exactly as a picked keyframe is adopted.
 */
export async function uploadShotKeyframe(projectId: string, shotId: string, file: File): Promise<Shot> {
  const form = new FormData();
  form.append("image", file, file.name);
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/keyframe/upload`,
    { method: "POST", body: form },
  );
  return (await jsonOrThrow<{ shot: Shot }>(res)).shot;
}

/** Adopt a picked keyframe (variations grid): sets keyframe + seed, resets to keyframe_ready. */
export async function pickShotKeyframe(
  projectId: string,
  shotId: string,
  keyframe: ComfyRef,
  seed?: number,
): Promise<Shot> {
  const res = await fetch(
    `/api/projects/${projectId}/shots/${shotId}/keyframe`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyframe, seed }),
    },
  );
  return (await jsonOrThrow<{ shot: Shot }>(res)).shot;
}

export async function deleteShot(
  projectId: string,
  shotId: string,
): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}/shots/${shotId}`, {
    method: "DELETE",
  });
  await jsonOrThrow(res);
}

export interface ProjectKeyframeWorkflowPackageAttempt {
  runId: string;
  status: string;
  receiptPath: string;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface ProjectKeyframeWorkflowPackageProjectionResponse {
  phase: "idle" | "admitting" | "queued" | "rendering" | "completed" | "failed" | "held";
  projectId: string;
  shot: Shot;
  runId: string | null;
  /** Existing durable identity projection; older responses can omit it. */
  run?: { readonly id: string; readonly recipeId: string | null; readonly recipeVersion: string | null } | null;
  latestAttempt: ProjectKeyframeWorkflowPackageAttempt | null;
  error: string | null;
}

export interface ProjectKeyframeWorkflowPackageResponse
  extends ProjectKeyframeWorkflowPackageProjectionResponse {
  runId: string;
  /** Null when a concurrent worker already adopted this durable Run. */
  promptId: string | null;
}

export class ProjectKeyframeWorkflowPackageRequestError extends Error {
  readonly runId: string | null;
  readonly receiptPath: string | null;

  constructor(message: string, runId: string | null, receiptPath: string | null) {
    super(message);
    this.name = "ProjectKeyframeWorkflowPackageRequestError";
    this.runId = runId;
    this.receiptPath = receiptPath;
  }
}

/**
 * ADVISORY: can this still's face carry its character into a clip?
 *
 * Resolves to null on any failure. The reading is a note for the artist, never
 * a gate, so a cold or absent probe must leave the panel quiet rather than
 * showing an error over something nobody asked for.
 */
export async function readStillIdentityLegibility(
  projectId: string,
  shotId: string,
): Promise<StillIdentityLegibilityProjection | null> {
  try {
    const res = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/still-legibility`,
    );
    if (!res.ok) return null;
    return (await res.json()) as StillIdentityLegibilityProjection;
  } catch {
    return null;
  }
}

/**
 * ADVISORY: how many people the picture reader counted in each Film shot's current still, beside how many the shot
 * plans (`/api/projects/[id]/still-people`). Resolves to null on any failure: a note for the artist, never a gate.
 */
export async function readFilmStillPeople(projectId: string): Promise<Record<string, FilmStillPeopleCheck> | null> {
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/still-people`, { cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { checks?: Record<string, FilmStillPeopleCheck> }).checks ?? null;
  } catch {
    return null;
  }
}

/**
 * What package actually drew the still on this shot.
 *
 * Reads the keyframe Run's receipt, not the `stillEngine` selector — that
 * selector is a choice about the NEXT render, and was measured null beside a
 * real Qwen-drawn picture. Resolves to null on any failure: a caption must
 * never break the panel it sits in.
 */
export async function readStillProvenance(
  projectId: string,
  shotId: string,
): Promise<StillProvenance | null> {
  try {
    const res = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/still-provenance`,
    );
    if (!res.ok) return null;
    return ((await res.json()) as { provenance: StillProvenance | null }).provenance;
  } catch {
    return null;
  }
}

/** Admit the exact stored Shot through the pinned five-slot Z-Image package. */
export async function renderProjectKeyframe(
  projectId: string,
  shotId: string,
): Promise<ProjectKeyframeWorkflowPackageResponse> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/keyframe/render`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const runId = typeof body?.runId === "string" ? body.runId : null;
    const receiptPath = typeof body?.receiptPath === "string"
      ? body.receiptPath
      : runId
        ? `/runs/${encodeURIComponent(runId)}`
        : null;
    throw new ProjectKeyframeWorkflowPackageRequestError(
      typeof body?.error === "string" ? body.error : `Request failed (${res.status})`,
      runId,
      receiptPath,
    );
  }
  return body as unknown as ProjectKeyframeWorkflowPackageResponse;
}

/** The still made FROM the panel's sketch: the Qwen edit package with the sketch as its reference (2026-09-03). */
export async function renderProjectKeyframeFromSketch(
  projectId: string,
  shotId: string,
): Promise<ProjectKeyframeWorkflowPackageResponse> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/keyframe/render/from-sketch`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
  );
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw new Error(String(body?.error ?? `HTTP ${res.status}`));
  return body as unknown as ProjectKeyframeWorkflowPackageResponse;
}

/** Explicitly admit the one-character Qwen keyframe Candidate/Experiment. */
export async function renderProjectKeyframeConditioned(
  projectId: string,
  shotId: string,
): Promise<ProjectKeyframeWorkflowPackageResponse> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/keyframe/render/conditioned`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const runId = typeof body?.runId === "string" ? body.runId : null;
    const receiptPath = typeof body?.receiptPath === "string"
      ? body.receiptPath
      : runId
        ? `/runs/${encodeURIComponent(runId)}`
        : null;
    throw new ProjectKeyframeWorkflowPackageRequestError(
      typeof body?.error === "string" ? body.error : `Request failed (${res.status})`,
      runId,
      receiptPath,
    );
  }
  return body as unknown as ProjectKeyframeWorkflowPackageResponse;
}

/** Read one receipt-bound conditioned output Candidate and review/adoption state. */
export async function getProjectKeyframeConditionedRunOutput(
  projectId: string,
  shotId: string,
  runId: string,
): Promise<ProjectKeyframeConditionedRunOutputProjection> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/keyframe/conditioned/runs/${encodeURIComponent(runId)}`,
    { cache: "no-store" },
  );
  return jsonOrThrow<ProjectKeyframeConditionedRunOutputProjection>(res);
}

/** Read the fail-closed exact-scope qualification state for one conditioned Run. */
export async function getProjectKeyframeConditionedQualification(
  projectId: string,
  shotId: string,
  runId: string,
): Promise<ProjectKeyframeConditionedQualificationProjection> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/keyframe/conditioned/runs/${encodeURIComponent(runId)}/qualification`,
    { cache: "no-store" },
  );
  return jsonOrThrow<ProjectKeyframeConditionedQualificationProjection>(res);
}

/**
 * Explicitly promote one pass/approved output under its exact immutable scope.
 * This appends evidence only; it never adopts the output or queues a render.
 */
export async function qualifyProjectKeyframeConditionedRun(input: {
  readonly output: ProjectKeyframeConditionedRunOutputProjection;
  readonly issuerId: string;
  readonly humanQualificationAttestation: true;
}): Promise<ProjectKeyframeConditionedQualificationIssueResult> {
  const { output } = input;
  const review = output.review;
  if (
    !review
    || review.verdict !== "pass"
    || review.disposition !== "approved"
  ) {
    throw new Error(
      "Conditioned keyframe qualification requires an approved Human Review.",
    );
  }
  const proof = projectKeyframeConditionedQualificationInput({
    version: PROJECT_KEYFRAME_CONDITIONED_QUALIFICATION_INPUT_VERSION,
    projectId: output.projectId,
    shotId: output.shotId,
    runId: output.runId,
    resourceSourceSha256: output.sourceSha256,
    sourceArtifactSha256: output.source.artifactSha256,
    outputCandidateSha256: output.outputCandidateSha256,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    outputByteLength: output.outputReceipt.byteLength,
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    humanQualificationAttestation: input.humanQualificationAttestation,
    issuerId: input.issuerId,
  });
  const res = await fetch(
    `/api/projects/${encodeURIComponent(output.projectId)}/shots/${encodeURIComponent(output.shotId)}/keyframe/conditioned/runs/${encodeURIComponent(output.runId)}/qualification`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(proof),
    },
  );
  return jsonOrThrow<ProjectKeyframeConditionedQualificationIssueResult>(res);
}

/** Append one exact six-answer Human Review; this never adopts the Shot. */
export async function reviewProjectKeyframeConditionedRun(input: {
  readonly output: ProjectKeyframeConditionedRunOutputProjection;
  readonly reviewerId: string;
  readonly answers: ProjectKeyframeConditionedReviewAnswers;
  readonly note: string | null;
}): Promise<ProjectKeyframeConditionedRunOutputProjection> {
  const { output } = input;
  const body = projectKeyframeConditionedHumanReviewInput({
    projectId: output.projectId,
    shotId: output.shotId,
    runId: output.runId,
    sourceSha256: output.sourceSha256,
    outputCandidateSha256: output.outputCandidateSha256,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    humanAttestation: true,
    reviewerId: input.reviewerId,
    answers: input.answers,
    note: input.note,
  });
  const res = await fetch(
    `/api/projects/${encodeURIComponent(output.projectId)}/shots/${encodeURIComponent(output.shotId)}/keyframe/conditioned/runs/${encodeURIComponent(output.runId)}/review`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  return jsonOrThrow<ProjectKeyframeConditionedRunOutputProjection>(res);
}

export interface ProjectKeyframeConditionedAdoptionResponse {
  readonly outcome: "adopted" | "already-adopted";
  readonly repaired: boolean;
  readonly adoption: Readonly<{
    recordSha256: string;
    commandId: string;
    commandSha256: string;
    adopterId: string;
    adoptedAt: string;
  }>;
  readonly shot: Shot;
}

/** Explicitly adopt one separately reviewed conditioned output as the Shot keyframe. */
export async function adoptProjectKeyframeConditionedRun(input: {
  readonly output: ProjectKeyframeConditionedRunOutputProjection;
  readonly adopterId: string;
}): Promise<ProjectKeyframeConditionedAdoptionResponse> {
  const { output } = input;
  const review = output.review;
  if (
    !review
    || review.verdict !== "pass"
    || review.disposition !== "approved"
    || output.adoption
  ) {
    throw new Error(
      "Conditioned keyframe adoption requires an approved Human Review and an unadopted output Candidate.",
    );
  }
  const command = await createProjectKeyframeConditionedAdoptionCommand({
    version: PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_VERSION,
    projectId: output.projectId,
    shotId: output.shotId,
    runId: output.runId,
    sourceSha256: output.sourceSha256,
    outputCandidateSha256: output.outputCandidateSha256,
    outputReceiptEventId: output.outputReceipt.eventId,
    outputSha256: output.outputReceipt.sha256,
    outputByteLength: output.outputReceipt.byteLength,
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    humanAdoptionAttestation: true,
    adopterId: input.adopterId,
  });
  const res = await fetch(
    `/api/projects/${encodeURIComponent(output.projectId)}/shots/${encodeURIComponent(output.shotId)}/keyframe/conditioned/runs/${encodeURIComponent(output.runId)}/adopt`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
    },
  );
  return jsonOrThrow<ProjectKeyframeConditionedAdoptionResponse>(res);
}

/*
 * applyLtxEffect, pollLtxEffect, applyInpaint and applyPose were deleted on
 * 2026-08-21. All four fetched routes that are not in the tree:
 * /shots/[shotId]/ltx-effect, /shots/[shotId]/inpaint and
 * /shots/[shotId]/pose-transfer went with the IC-LoRA effect, inpaint and pose
 * graphs in ab87ed5. Each had zero callers, so each was a client for a 404.
 *
 * Worth naming as a closed-set gap: `scripts/scan-ui-api-calls.mjs` proves that
 * a UI control reaches a real endpoint. It cannot see a client function that no
 * UI calls, so a fetch to a deleted route is invisible to it in both directions.
 * That is how these survived the purge that removed their routes.
 */

/** Pure durable projection, including an explicitly non-authoritative last-attempt cursor. */
export async function getProjectKeyframeWorkflowPackage(
  projectId: string,
  shotId: string,
): Promise<ProjectKeyframeWorkflowPackageProjectionResponse> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/keyframe/render`,
  );
  return jsonOrThrow<ProjectKeyframeWorkflowPackageProjectionResponse>(res);
}

/** Admit one Shot stage through Cockpit's guarded render route. Clips use LTX 2.5. */
export async function renderStage(
  projectId: string,
  shotId: string,
  stage: "keyframe" | "clip",
  skipFree = false,
  lane?: RenderLane,
): Promise<{
  promptId: string;
  stage: string;
  lane?: RenderLane;
  templateContract?: LtxReferenceGraphContract;
  notice?: string;
}> {
  const res = await fetch("/api/comfy/render", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, shotId, stage, skipFree, lane }),
  });
  return jsonOrThrow<{
    promptId: string;
    stage: string;
    lane?: RenderLane;
    templateContract?: LtxReferenceGraphContract;
    notice?: string;
  }>(res);
}

/**
 * Persist a "gave up on a lost render" failure. Fire-and-forget; the server
 * only applies it when this promptId is still the shot's in-flight render, so a
 * stale call can't clobber a newer one. Keeps the DB from resurrecting a
 * queued/rendering shot on reload after the client synthesized a failure.
 */
export async function markRenderFailed(
  projectId: string,
  shotId: string,
  promptId: string,
): Promise<void> {
  try {
    await fetch(`/api/projects/${projectId}/shots/${shotId}/render-failed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promptId }),
    });
  } catch {
    /* best-effort persistence */
  }
}

export async function getRenderStatus(
  promptId: string,
  projectId: string,
  shotId: string,
): Promise<RenderStatus> {
  const params = new URLSearchParams({ projectId, shotId });
  const res = await fetch(`/api/comfy/status/${promptId}?${params.toString()}`);
  return jsonOrThrow<RenderStatus>(res);
}

/** Status for a prompt without persisting it onto any shot (for variations). */
export async function getRenderStatusRaw(
  promptId: string,
): Promise<RenderStatus> {
  return jsonOrThrow<RenderStatus>(
    await fetch(`/api/comfy/status/${promptId}`),
  );
}

/** Queue N keyframe variations for a shot; returns their prompt ids + seeds. */
export async function renderVariations(
  projectId: string,
  shotId: string,
  count = 4,
): Promise<{ variations: { promptId: string; seed: number }[] }> {
  const res = await fetch("/api/comfy/render/variations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, shotId, count }),
  });
  return jsonOrThrow<{ variations: { promptId: string; seed: number }[] }>(res);
}

/** Best-effort cancel for queued/running variation prompts. */
export async function cancelVariations(promptIds: string[]): Promise<void> {
  await fetch("/api/comfy/render/variations", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ promptIds }),
  }).catch(() => {});
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface PollResult {
  phase: "completed" | "failed" | "stopped";
  output: ComfyRef | null;
  error: string | null;
}

/**
 * Poll a render to a terminal state (for batch orchestration). Distinguishes a
 * cooperative Stop from a real failure so the batch doesn't mark stopped shots
 * as failed.
 */
export async function pollUntilTerminal(
  projectId: string,
  shotId: string,
  promptId: string,
  opts: {
    shouldStop?: () => boolean;
    intervalMs?: number;
    maxMs?: number;
  } = {},
): Promise<PollResult> {
  const interval = opts.intervalMs ?? 3000;
  const maxMs = opts.maxMs ?? 30 * 60 * 1000;
  const start = Date.now();
  let unknowns = 0;
  while (Date.now() - start < maxMs) {
    if (opts.shouldStop?.())
      return { phase: "stopped", output: null, error: null };
    let s: RenderStatus;
    try {
      s = await getRenderStatus(promptId, projectId, shotId);
    } catch {
      await sleep(interval);
      continue;
    }
    if (s.phase === "completed")
      return { phase: "completed", output: s.output, error: null };
    if (s.phase === "failed")
      return { phase: "failed", output: null, error: s.error };
    unknowns = s.phase === "unknown" ? unknowns + 1 : 0;
    if (unknowns > 40) {
      // Persist the give-up so a reload doesn't resurrect the stale in-flight state.
      await markRenderFailed(projectId, shotId, promptId);
      return { phase: "failed", output: null, error: "Lost track of render." };
    }
    await sleep(interval);
  }
  await markRenderFailed(projectId, shotId, promptId);
  return { phase: "failed", output: null, error: "Render timed out." };
}

export async function uploadReference(file: File): Promise<ComfyRef> {
  const form = new FormData();
  form.append("image", file);
  const res = await fetch("/api/comfy/upload", { method: "POST", body: form });
  return (await jsonOrThrow<{ ref: ComfyRef }>(res)).ref;
}

// ── Immutable Workflow Catalog ──────────────────────────────────────────────

export async function listWorkflowCatalog(): Promise<WorkflowCatalogListResponse> {
  const res = await fetch("/api/workflows", { cache: "no-store" });
  return jsonOrThrow<WorkflowCatalogListResponse>(res);
}

export async function getWorkflowCatalogArtifact(
  id: string,
): Promise<WorkflowCatalogDetailResponse> {
  const res = await fetch(`/api/workflows/${encodeURIComponent(id)}`, {
    cache: "no-store",
  });
  return jsonOrThrow<WorkflowCatalogDetailResponse>(res);
}

export function workflowCatalogSourceUrl(id: string): string {
  return `/api/workflows/${encodeURIComponent(id)}/source`;
}

export async function getWorkflowPublications(): Promise<WorkflowPublicationSnapshot> {
  const res = await fetch("/api/workflows/publications", { cache: "no-store" });
  return jsonOrThrow<WorkflowPublicationSnapshot>(res);
}

export async function publishWorkflowRevision(
  id: string,
  expectedRevisionId: string,
): Promise<WorkflowPublicationResult> {
  const res = await fetch(
    `/api/workflows/${encodeURIComponent(id)}/publication`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "publish", expectedRevisionId }),
    },
  );
  return jsonOrThrow<WorkflowPublicationResult>(res);
}

/** Build a same-origin URL to stream a ComfyUI media ref through our proxy. */
/**
 * The URL for a style's picture or clip, whichever kind of asset it is.
 *
 * ONE RESOLVER, because the alternative is every call site knowing whether an
 * entry shipped with the app or was rendered on this machine -- and getting it
 * wrong renders a broken image at the one moment somebody looks. A shipped
 * asset is served straight out of `public/`; a render goes through the ComfyUI
 * view route as it always has.
 */
export function styleAssetUrl(asset: StyleAsset): string {
  return isShippedAsset(asset) ? `/${asset.shipped}` : viewUrl(asset);
}

/** The built shots follow their panels again (prompt, motion prompt, duration, cast); never the seed or a render. */
export async function refreshStoryboardShots(
  projectId: string,
  shotIds?: readonly string[],
): Promise<{
  refreshed: Shot[];
  unchanged: number;
  refused: { shotId: string; label: string; reason: string }[];
  warnings: { panelId: string | null; code: string; message: string }[];
  /** A Film board's Shots against the plan's order, and the order that would fix them; proposed, never applied. */
  order?: FilmShotOrderDrift | null;
  /** What else stands between a Film's Shots and its plan (P3). */
  follow?: import("@/lib/projects/film-shot-order").FilmShotsFollowPlan | null;
  /** The fix, offered as one Shot order proposal for the artist's review (P3); null when nothing needs it. */
  orderProposal?: import("@/lib/director/reorder-proposal").DirectorReorderProposalView | null;
}> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/storyboard-board/refresh-shots`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(shotIds ? { shotIds } : {}),
  });
  return jsonOrThrow(res);
}

/**
 * GENERATE ALL STILLS / ANIMATE ALL (#111): one request admits every target
 * shot through its own admission and the ledger owns the rest. `shotIds`
 * makes it a per-shot Regenerate or Re-animate.
 */
export async function renderAllShots(
  projectId: string,
  phase: "keyframes" | "clips",
  shotIds?: readonly string[],
  /**
   * Stills only: for every shot in `shotIds`, the revision of the accepted direction the artist was shown. The server
   * draws each shot only from that direction and refuses, with its reason, a shot whose direction has moved (P0 #5).
   */
  expectedDirectionRevisions?: Readonly<Record<string, string>>,
): Promise<{
  phase: "keyframes" | "clips";
  admitted: { shotId: string; label: string; runId: string | null }[];
  refused: { shotId: string; label: string; reason: string; waitsFor?: string }[];
  project: Project | null;
}> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shots/render-all`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(shotIds ? { phase, shotIds, ...(expectedDirectionRevisions ? { expectedDirectionRevisions } : {}) } : { phase }),
  });
  return jsonOrThrow(res);
}

/** A picture's or clip's URL; `width` asks for a WebP thumbnail no wider than that (320, 480, 640, 960 or 1280). */
export function viewUrl(ref: ComfyRef, options: { readonly width?: 320 | 480 | 640 | 960 | 1280 } = {}): string {
  const params = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder ?? "",
    type: ref.type ?? "output",
    ...(options.width ? { w: String(options.width) } : {}),
  });
  return `/api/comfy/view?${params.toString()}`;
}

/**
 * The latest take's reading for one Shot: identity, face size and motion, judged
 * by `readTake` against the controls measured on this machine.
 *
 * Returns null when nothing has rendered. The panel shows the judgement, never
 * a raw number it interprets itself -- the thresholds live in one place.
 */
export interface ShotTakeReading {
  readonly runId: string;
  readonly durationSeconds: number | null;
  readonly verdict: {
    readonly level: string;
    readonly headline: string;
    readonly lines: readonly {
      readonly label: string;
      readonly level: string;
      readonly reading: string | null;
      readonly because: string;
    }[];
  };
}

export async function getShotTakeReading(
  projectId: string,
  shotId: string,
): Promise<{ reading: ShotTakeReading | null }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/shots/${encodeURIComponent(shotId)}/take-reading`,
    { cache: "no-store" },
  );
  if (!res.ok) return { reading: null };
  return (await res.json()) as { reading: ShotTakeReading | null };
}

/**
 * Which of a project's shots have GPU work in flight, per the job LEDGER.
 *
 * The board only knew about work IT started, from the response to its own
 * click. Anything queued elsewhere -- a second tab, a batch, a direct API call
 * -- stayed invisible until a reload, so a producer who queued several
 * keyframes saw idle cards and reasonably thought the queue was broken.
 */
export async function getProjectActiveWork(
  projectId: string,
): Promise<{ shots: { shotId: string; stage: string | null; status: string; runId: string }[] }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/active-work`,
    { cache: "no-store" },
  );
  if (!res.ok) return { shots: [] };
  return (await res.json()) as Awaited<ReturnType<typeof getProjectActiveWork>>;
}

/* ---------------------------------------------------------------- styles --- */

/**
 * The style library.
 *
 * `proofStale` is computed by the route rather than the client, so the rule for
 * "does this picture still show what this entry says" lives in one place. A
 * second copy in the browser is the shape that drifts and then disagrees with
 * the server about whether a producer's proof is trustworthy.
 */
export interface StyleLibraryEntry extends StyleEntry {
  readonly proofStale: boolean;
}

/** Whatever heavy work is running right now, in words, or null when nothing is. */
export async function fetchGpuBusy(): Promise<string | null> {
  const res = await fetch("/api/gpu/busy", { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json() as { busy: string | null }).busy;
}

export interface StylePreviewProjection {
  readonly phase: "idle" | "queued" | "rendering" | "completed" | "failed" | "held";
  readonly style: StyleLibraryEntry;
  readonly runId: string | null;
  readonly error: string | null;
}

/**
 * Admit one preview Run for a style. 202 and then poll -- the render is durable,
 * so a closed tab loses the polling and never the picture.
 */
export async function renderStylePreview(
  id: string,
  seed: number | null,
  subject?: { target: string; design: string },
): Promise<StylePreviewProjection> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(seed === null ? {} : { seed }),
      ...(subject ?? {}),
    }),
  });
  return jsonOrThrow<StylePreviewProjection>(res);
}

export async function fetchStylePreview(id: string): Promise<StylePreviewProjection> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}/preview`, { cache: "no-store" });
  return jsonOrThrow<StylePreviewProjection>(res);
}

/**
 * Make one remembered render this style's proof.
 *
 * The route re-fetches the ref from ComfyUI before storing it, so a picture
 * that will not display is refused rather than saved as a broken image.
 */
export async function adoptStyleProof(
  id: string,
  preview: { ref: ComfyRef; prompt: string; seed: number },
): Promise<StyleLibraryEntry> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}/proof`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: preview.ref.filename,
      subfolder: preview.ref.subfolder,
      type: preview.ref.type,
      prompt: preview.prompt,
      seed: preview.seed,
    }),
  });
  return (await jsonOrThrow<{ style: StyleLibraryEntry }>(res)).style;
}

export type StyleDemoProjection = Omit<StyleDemoState, "style"> & { style: StyleLibraryEntry };

/** Read durable status without attaching or starting work. */
export async function fetchStyleDemo(id: string): Promise<StyleDemoProjection> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}/demo`, { cache: "no-store" });
  return jsonOrThrow<StyleDemoProjection>(res);
}

/** Hash one explicitly selected image and exact instruction without rendering. */
export async function previewStyleDemo(id: string, openingId: string, motionPrompt: string): Promise<StyleDemoReview> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}/demo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview", openingId, motionPrompt }),
  });
  return (await jsonOrThrow<{ review: StyleDemoReview }>(res)).review;
}

/** Admit only the explicitly reviewed image and instruction. */
export async function renderStyleDemo(
  id: string,
  review: StyleDemoReview,
): Promise<StyleDemoProjection> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}/demo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "generate", review }),
  });
  return jsonOrThrow<StyleDemoProjection>(res);
}

/** Attach the finished clip. Takes no ref — the server reads it off the shot. */
export async function settleStyleDemo(id: string, runId: string): Promise<StyleLibraryEntry> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}/demo`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId }),
  });
  return (await jsonOrThrow<{ style: StyleLibraryEntry }>(res)).style;
}

export async function listStyles(): Promise<StyleLibraryEntry[]> {
  const res = await fetch("/api/styles", { cache: "no-store" });
  return (await jsonOrThrow<{ styles: StyleLibraryEntry[] }>(res)).styles;
}

export async function createStyle(input: {
  name: string;
  tags: string | readonly string[];
  styleTags: string | readonly string[];
  note?: string;
}): Promise<StyleEntry> {
  const res = await fetch("/api/styles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await jsonOrThrow<{ style: StyleEntry }>(res)).style;
}

export async function updateStyle(
  id: string,
  patch: Partial<{ name: string; tags: string | readonly string[]; styleTags: string | readonly string[]; note: string }>,
): Promise<StyleLibraryEntry> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (await jsonOrThrow<{ style: StyleLibraryEntry }>(res)).style;
}

/**
 * Forget one remembered render. The route refuses the one the library shows,
 * with the remedy in its message, so the caller surfaces that rather than
 * guessing which of its own buttons was wrong.
 */
export async function forgetStylePreview(
  styleId: string,
  runId: string,
): Promise<StyleLibraryEntry> {
  const res = await fetch(
    `/api/styles/${encodeURIComponent(styleId)}/previews/${encodeURIComponent(runId)}`,
    { method: "DELETE" },
  );
  return (await jsonOrThrow<{ style: StyleLibraryEntry }>(res)).style;
}

/** Drop the demo clip. The mp4 stays on disk; only the entry stops claiming it. */
export async function forgetStyleDemo(styleId: string): Promise<StyleLibraryEntry> {
  const res = await fetch(`/api/styles/${encodeURIComponent(styleId)}/demo`, { method: "DELETE" });
  return (await jsonOrThrow<{ style: StyleLibraryEntry }>(res)).style;
}

export async function deleteStyle(id: string): Promise<void> {
  const res = await fetch(`/api/styles/${encodeURIComponent(id)}`, { method: "DELETE" });
  await jsonOrThrow<{ ok: true }>(res);
}

/* ------------------------------------------------------ Director planning --- */

/** Recorded live observation of the existing planning job, never a creative decision. */
export interface PlanningExecutionProgress {
  readonly version: 1;
  readonly stage: string;
  readonly key: string;
  /** Durable worker recovery attempt; distinct from the model's draft/retake attempt. */
  readonly jobAttempt?: number;
  readonly roomPassId: string | null;
  readonly page: number | null;
  readonly pageCount: number | null;
  readonly attempt: number | null;
  readonly callIndex: number | null;
  readonly calls: number;
  readonly retakes: number;
  readonly repair: boolean;
  readonly phase: "preparing" | "reading" | "thinking" | "writing" | "validating" | "retrying" | "settling" | "complete" | "failed" | "cancelled";
  readonly answerPieces: number;
  readonly thinkingPieces: number;
  readonly answerChars: number;
  readonly answerPreview: string;
  readonly answerPreviewTruncated: boolean;
  readonly model: string | null;
  readonly updatedAt: string;
  readonly findings?: { readonly block: number; readonly gate: number; readonly report: number };
  readonly validationError?: string | null;
  readonly retryReason?: string | null;
  /** How many written answers this page may take (1 + its retakes); `attempt` counts up to it. */
  readonly maxAttempts?: number;
  /**
   * Film look only: every pitch object the CURRENT call's answer has closed so
   * far, read from the streaming text by code (`film-look-provisional.ts`), so
   * a screen can fill its A/B/C placeholders as each one completes. Present
   * (possibly empty) only on a stage that reads them. UNVALIDATED and never
   * acceptable: a pitch here may still be refused, repaired or retaken, and is
   * reset to [] when the next call (a retake or a repair) starts. The draft the
   * artist reviews is the stored artifact, never this.
   */
  readonly provisionalPitches?: readonly PlanningProvisionalPitch[];
  /**
   * WHAT THE PLANNER IS THINKING, LIVE (owner, 2026-11-16: "its okay to show if possible the aucal thoughts and
   * processes firing off"). The newest 4,000 characters, at most, of the CURRENT call's `reasoning_content`, as the
   * stream carries it; "" before it thinks, on a call with thinking off (a repair), and from the moment the next call
   * (a retake or a repair) starts. Published with the rest of this progress and kept only as long as the trace keeps
   * its rows (`lib/trace/retention.ts`). Ephemeral by contract: never copied into an artifact, a receipt or an
   * accepted record; the room pass records the whole reasoning as it always did.
   */
  readonly thinkingPreview?: string;
  /** Every reasoning character the current call has streamed, of which `thinkingPreview` is the newest window. */
  readonly thinkingChars?: number;
  readonly provisional: true;
}

/**
 * One closed, UNVALIDATED pitch from a Film look answer still being written.
 * Colour hex comes from the shared named-colour table by name, never from the
 * model; a colour name outside the vocabulary is left out. `locationId` is kept
 * only when it names one of the film's library places, else null.
 */
export interface PlanningProvisionalPitch {
  readonly letter: "A" | "B" | "C";
  readonly title: string;
  readonly logline: string;
  readonly medium: { readonly phrase: string };
  readonly palette: readonly { readonly name: string; readonly hex: string; readonly role: string }[];
  readonly places: readonly { readonly name: string; readonly locationId: string | null }[];
  readonly keyFrameTitles: readonly string[];
  readonly unvalidated: true;
}

export interface PlanningExecutionTraceReceipt {
  readonly id: string;
  readonly ts: string;
  readonly source: string;
  readonly kind: string;
  readonly message: string;
  readonly projectId: string | null;
  readonly jobId: string | null;
  readonly meta: Record<string, unknown>;
}

export interface PlanningExecutionTraceSnapshot {
  readonly receipts: readonly PlanningExecutionTraceReceipt[];
}

function planningExecutionTraceUrl(projectId: string, jobId: string, events = false): string {
  return `/api/trace${events ? "/events" : ""}?${new URLSearchParams({ projectId, jobId })}`;
}

/** Durable trace recovery uses the same scoped receipt history as the trace SSE. */
export async function fetchPlanningExecutionTrace(projectId: string, jobId: string): Promise<PlanningExecutionTraceSnapshot> {
  return jsonOrThrow(await fetch(planningExecutionTraceUrl(projectId, jobId), { cache: "no-store" }));
}

/** Only observes; disconnecting this browser never cancels the job. */
export function subscribePlanningExecutionTrace(projectId: string, jobId: string, callbacks: {
  onSnapshot: (snapshot: PlanningExecutionTraceSnapshot) => void;
  onConnection: (state: "connected" | "reconnecting") => void;
}): () => void {
  const events = new EventSource(planningExecutionTraceUrl(projectId, jobId, true));
  events.onopen = () => callbacks.onConnection("connected");
  events.onerror = () => callbacks.onConnection("reconnecting");
  events.onmessage = (event) => {
    try {
      const snapshot = JSON.parse(event.data) as PlanningExecutionTraceSnapshot;
      if (Array.isArray(snapshot.receipts)) callbacks.onSnapshot(snapshot);
    } catch { /* An interrupted snapshot is recovered by the next event/read. */ }
  };
  return () => events.close();
}

/** The existing queue owner cancels and fences the held planner call. It stops a Director quality review too, by its work id. */
export async function stopPlanningJob(jobId: string): Promise<{ killed: boolean }> {
  return jsonOrThrow(await fetch("/api/queue", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "kill", jobId }),
  }));
}

/**
 * THE DIRECTOR'S PLANNING STAGES (ARTIST_DIRECTOR_DESIGN §3.2), as the
 * planning card reads and drives them. Every status here is DERIVED by the
 * server on each read (`readPlanningStageTable`); the card never computes one
 * of its own, so a stage cannot read "accepted" in the browser while the
 * server holds it stale.
 */
export interface PlanningJobView extends PlanningJob {
  /** The job linked an earlier answer to the same inputs rather than running the pass again. */
  readonly linkedExisting: boolean;
  /** A running pass written in parts: the part it is on (0-based) and how many; absent otherwise. */
  readonly pages?: { readonly page: number; readonly pageCount: number };
}

export interface PlanningStageKeyRow {
  readonly key: string;
  readonly label?: string;
  readonly sceneNumber?: number;
  readonly status: PlanningKeyStatus;
  readonly acceptedId: string | null;
  readonly acceptedVersion: number | null;
  readonly acceptedOrigin: string | null;
  readonly draftIds: readonly string[];
  readonly locked: boolean;
  readonly stale: boolean;
  readonly staleReasons: readonly PlanningStaleReason[];
  readonly staleSummary: readonly string[];
  readonly findingCounts: { readonly accepted: number; readonly drafts: number };
  readonly missingInputs: readonly string[] | null;
  readonly missingSummary: string | null;
  readonly inputsError: string | null;
  /** A missing picture reading or listing failed: starting this step reads or lists it again (no GPU). */
  readonly missingRetry?: boolean;
  readonly orphaned: boolean;
  readonly chosen: string | null;
  readonly jobs: readonly PlanningJobView[];
  /** Out of date only because of a swap or removal in Your world ("library"), or for anything else ("other"); absent when current. */
  readonly staleCause?: "library" | "other";
  /** For a library cause: Update copies the accepted version with only the binding replaced ("carry-forward"), or runs the Director on just this key ("pass"). */
  readonly update?: "carry-forward" | "pass";
  /** The newest draft Update carried forward: what it changed, and on the look the letter to accept it with. */
  readonly carriedForward?: { readonly draftId: string; readonly version: number; readonly fromVersion: number | null; readonly choice: string | null; readonly diff: readonly string[] };
  /**
   * A press kept until its pictures are read (wave 2 corr-9): the place design waits for its picture's listing, the
   * blocking for its places' readings; the reader starts it by itself once they land. `words` are theirs. `what` is the
   * press in the artist's words: a fix (it revises a version), a new take or a refresh; accepting drops any of them.
   */
  readonly waitingRun?: { readonly for: "listing" | "readings"; readonly requestedAt: string; readonly words: string; readonly placeNames: readonly string[];
    readonly what?: "fix" | "new take" | "refresh" };
}

export interface PlanningStageRow {
  readonly stage: string;
  /** Inactive mode history stays readable; it is not a current proposal. */
  readonly applicable?: boolean;
  readonly kind: string;
  readonly passVersion: string;
  readonly schemaVersion: number;
  readonly order: number | null;
  readonly keyed: boolean;
  readonly choosable: boolean;
  /** Accepting writes onto the board: the card offers to write an accepted version again. */
  readonly projects?: boolean;
  readonly keysError: string | null;
  readonly keys: readonly PlanningStageKeyRow[];
}

export interface PlanningVersionView extends PlanningArtifact {
  readonly stale: boolean;
  readonly staleReasons: readonly PlanningStaleReason[];
}

export interface PlanningProjectionOutcome {
  readonly status: "none" | "done" | "failed" | "unchanged";
  readonly error?: string;
  /** What the projection wrote, one plain sentence each (wave 2 PT5); absent from a hook that says nothing. */
  readonly writes?: readonly string[];
  /** A failed projection's words for a person (its own refusal, never an internal failure's text). */
  readonly refusal?: string;
}

/** The derived stage table: every registered Director stage and key, in the server's words. */
export async function fetchPlanningTable(projectId: string): Promise<{ projectId: string; stages: PlanningStageRow[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning`, { cache: "no-store" });
  return jsonOrThrow(res);
}

/** Every version of one stage's artifact for one key, newest first, with findings, metrics and staleness. */
export async function fetchPlanningStage(
  projectId: string,
  stage: string,
  key: string,
): Promise<{ stage: string; kind: string; key: string; versions: PlanningVersionView[]; jobs: PlanningJobView[] }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/planning/${encodeURIComponent(stage)}?key=${encodeURIComponent(key)}`,
    { cache: "no-store" },
  );
  return jsonOrThrow(res);
}

/** Queue one pass on the planner brain (CPU, not the GPU). 202 with the job id; refusals carry their reason. */
/** A queued pass, or a press kept until its pictures are listed or read (`planningJobId: null`, `waiting` in its own words). */
export interface PlanningRunAnswer {
  readonly planningJobId: string | null;
  readonly waiting?: { readonly for: "listing" | "readings"; readonly placeId: string | null; readonly placeName: string | null; readonly placeNames: readonly string[]; readonly words: string };
}
export async function runPlanningStage(projectId: string, stage: string, key: string, options: { fresh?: boolean; note?: string | null; baseArtifactId?: string } = {}): Promise<PlanningRunAnswer> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${encodeURIComponent(stage)}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    /* `fresh`: a new take, even when a version already answers these exact inputs. `baseArtifactId`: the recorded version it revises. */
    body: JSON.stringify({ key, ...(options.fresh ? { fresh: true } : {}), ...(options.note !== undefined ? { note: options.note } : {}),
      ...(options.baseArtifactId !== undefined ? { baseArtifactId: options.baseArtifactId } : {}) }),
  });
  return jsonOrThrow(res);
}

/** What one press of "Run all" queued, and what it left alone and why (`queuePlanningStageRemaining`). */
export interface PlanningRunAllAnswer {
  readonly queued: readonly { readonly key: string; readonly label: string; readonly planningJobId: string }[];
  readonly kept: readonly { readonly key: string; readonly label: string; readonly words: string }[];
  readonly waiting: readonly { readonly key: string; readonly label: string; readonly words: string }[];
  readonly active: readonly { readonly key: string; readonly label: string }[];
  readonly review: readonly { readonly key: string; readonly label: string }[];
  readonly accepted: readonly { readonly key: string; readonly label: string }[];
}
/** Queue every part of a stage that nothing answers yet; they run one after another. Nothing is accepted. */
export async function runAllPlanningStage(projectId: string, stage: string): Promise<PlanningRunAllAnswer> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${encodeURIComponent(stage)}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ all: true }),
  });
  return jsonOrThrow(res);
}
/** Stop several passes, in the order given, through the queue's own stop; how many it stopped. */
export async function stopPlanningJobs(jobIds: readonly string[]): Promise<number> {
  let stopped = 0;
  for (const jobId of jobIds) if ((await stopPlanningJob(jobId)).killed) stopped += 1;
  return stopped;
}

/**
 * The gate for one draft. `choice` names the pitch on the look; `confirm`
 * names board panels a person wrote that the section's projection may replace.
 */
export async function acceptPlanningStage(
  projectId: string,
  stage: string,
  input: { artifactId: string; choice?: string; confirm?: readonly string[]; acknowledge?: string },
): Promise<{ artifact: PlanningArtifact; projection: PlanningProjectionOutcome; stale: boolean; staleSummary: string[]; droppedKept?: string | null }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${encodeURIComponent(stage)}/accept`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return jsonOrThrow(res);
}

/** Validated artist version; explicit Film Pitches mode:"draft" leaves acceptance and locking untouched. */
export async function savePlanningArtistEdit(
  projectId: string,
  stage: string,
  input: { key: string; content: unknown; baseArtifactId?: string; confirm?: readonly string[]; mode?: "draft" },
): Promise<{ artifact: PlanningArtifact; projection: PlanningProjectionOutcome }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${encodeURIComponent(stage)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return jsonOrThrow(res);
}

/** Read-only Film shot edit recomposition. The next Save must carry this exact displayed result. */
export async function previewPlanningArtistEdit(projectId: string, stage: string, input: { key: string; content: unknown; baseArtifactId: string }): Promise<{ baseArtifactId: string; key: string; content: unknown }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${encodeURIComponent(stage)}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, previewOnly: true }),
  });
  return jsonOrThrow(res);
}

/**
 * THE ARTIST'S PLAN DRAFT (spec P2): the accepted versions it was made against and its operations, or `undo: true` to
 * restore the versions the last plan change replaced. Review is read-only; accept records every version at once or
 * none, and both answer 409 when a base version moved since the draft.
 */
export type FilmPlanDraftStructure = { readonly base: FilmPlanDraftBase; readonly ops: readonly FilmDraftOp[] } | { readonly base: FilmPlanDraftBase; readonly undo: true };
export interface FilmPlanDraftBase {
  readonly scenes: { readonly artifactId: string; readonly contentSha: string };
  readonly shots: Readonly<Record<string, { readonly artifactId: string; readonly contentSha: string }>>;
}
export async function reviewFilmPlanDraft(projectId: string, structure: FilmPlanDraftStructure, confirm: readonly string[] = []): Promise<{ review: FilmPlanReview; minted: Record<string, string> }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/film-scenes`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ structure, previewOnly: true, ...(confirm.length ? { confirm } : {}) }),
  });
  return jsonOrThrow(res);
}
export async function acceptFilmPlanDraft(projectId: string, structure: FilmPlanDraftStructure, confirm: readonly string[] = []): Promise<{ scenes: PlanningArtifact; shots: PlanningArtifact[]; projection: PlanningProjectionOutcome; review: FilmPlanReview }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/film-scenes`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ structure, ...(confirm.length ? { confirm } : {}) }),
  });
  return jsonOrThrow(res);
}

/** Lock or unlock the accepted version: a locked version is never replaced by a pass. */
export async function lockPlanningStage(projectId: string, stage: string, key: string, locked: boolean): Promise<{ artifact: PlanningArtifact }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${encodeURIComponent(stage)}/lock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, locked }),
  });
  return jsonOrThrow(res);
}

/**
 * A Director pitch's four key-frame proofs as concepts on the board, composed
 * from the pitch's own words; nothing is queued. Drawing each is the concept
 * lane's own admission (`renderStoryboardConceptPreview`).
 */
export async function preparePitchProofs(
  projectId: string,
  input: { readonly artifactId: string; readonly letter: string; readonly stage?: "look" | "film-look"; readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean },
): Promise<{ conceptIds: readonly string[]; engine: StoryboardConceptEngine; board: StoryboardBoardV1 }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${input.stage ?? "look"}/proofs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ artifactId: input.artifactId, letter: input.letter, ...(input.engine ? { engine: input.engine } : {}), ...(input.redraw ? { redraw: true } : {}) }),
  });
  return jsonOrThrow(res);
}

/** The models this machine draws pitch proofs with, and the one used when none is named. */
export async function fetchPitchProofEngines(projectId: string, stage: "look" | "film-look" = "look"): Promise<{ engines: readonly StoryboardConceptEngine[]; defaultEngine: StoryboardConceptEngine }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/planning/${stage}/proofs`, { cache: "no-store" });
  return jsonOrThrow(res);
}

/**
 * Bind the Director's still directions from the board's planned panels (S27):
 * text and bindings through the existing preview and accept, nothing rendered.
 */
export async function bindDirectorStillsFromBoard(
  projectId: string,
  input: { shotIds?: readonly string[]; confirmShotIds?: readonly string[]; stillEngine?: StillEngine } = {},
): Promise<DirectorStillBindResult> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/director/stills/bind`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return jsonOrThrow(res);
}

/** The still models this machine binds the Director's stills with, and the one used when none is named. */
export async function fetchDirectorStillEngines(projectId: string): Promise<DirectorStillEngineChoices> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/director/stills/bind`, { cache: "no-store" });
  return jsonOrThrow(res);
}
