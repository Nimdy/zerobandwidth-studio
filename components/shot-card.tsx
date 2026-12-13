"use client";
import { studioArchiveHref } from "@/lib/riemann/integrations/studio-ref";
import { useEffect, useMemo, useRef, useState } from "react";
import { ShotClipEffects } from "@/components/shot-clip-effects";
import { storyboardGuidedMotionSeed } from "@/lib/projects/storyboard-board-types";
import { motionSeedOf } from "@/lib/projects/shot-seeds";
import {
  Badge,
  Button,
  buttonClass,
  CONTROL_SURFACE,
  Field,
  Heading,
  Panel,
  PANEL_1,
  PANEL_2,
  panelSurface,
  SectionLabel,
  Select,
  Spinner,
  STICKY_MEDIA,
  Textarea,
  TextInput,
  Toggle,
  WELL,
} from "@/components/ui/primitives";
import { VideoPreview } from "@/components/video-preview";
import { LiveDot, ProductionScreen, shotProductionState } from "@/components/production/production-kit";
import { RenderCostChip } from "@/components/production/render-cost-chip";
import { ShotTakeStack } from "@/components/production/take-stack";
import { VariationsModal } from "@/components/variations-modal";
import { ProjectKeyframeConditionedSourcePicker, ProjectKeyframeConditionedWorkbench } from "@/components/project-keyframe-conditioned-workbench";
import { CastStrip } from "@/components/cast/cast-strip";
import { motionPromptNameLeak } from "@/lib/projects/motion-prompt-policy";
import { applyAdvisories, COMPOSITION_RULES, MOTION_PROMPT_RULES } from "@/lib/projects/prompt-advisories";
import { confirmDialog } from "@/components/confirm";
import { useRenderPolling } from "@/components/use-render-polling";
import {
  approveShot,
  deleteShot as apiDeleteShot,
  fetchProject,
  getProjectKeyframeConditionedRunOutput,
  getProjectKeyframeWorkflowPackage,
  patchShot,
  ProjectKeyframeWorkflowPackageRequestError,
  renderProjectKeyframe,
  renderProjectKeyframeConditioned,
  renderProjectKeyframeFromSketch,
  renderStage,
  restoreShotTake,
  stopShotRender,
  uploadShotKeyframe,
  viewUrl,
} from "@/lib/api-client";
import {
  ENERGY_OPTIONS,
  negativeNegatesPeople,
  resolveNegative,
} from "@/lib/projects/presets";
import { applyRenderStatus, beginStage } from "@/lib/projects/render-result";
import {
  composeShotPrompt,
  promptDescribesPerson,
  shotCastCharacterIds,
} from "@/lib/projects/prompt";
import { projectCastPolicy } from "@/lib/projects/cast-policy";
import { msrCastReferences } from "@/lib/projects/ingredients-plan";
import { filmShotRecordedAdapter } from "@/lib/projects/film-adapter-lane";
import { offerableScenePresets, scenePresetDraft } from "@/lib/projects/scene-presets";
import {
  projectKeyframePlainEligibility,
} from "@/lib/projects/project-keyframe-plain-policy";
import { projectKeyframeConditionedEligibility } from "@/lib/projects/project-keyframe-conditioned-policy";
import { shotStillActions } from "@/lib/projects/render-queue-order";
import { engineFor, lintPrompt } from "@/lib/comfy/prompt-contracts";
import {
  LTX25_MEASURED_SAFE_SECONDS,
  LTX25_UNMEASURED_WARN_SECONDS,
  ltx25TakeSeconds,
  resolveMotionEngine,
} from "@/lib/comfy/ltx-timing";
import {
  decideRecoveryRenderLane,
  LTX25_GRAPH_CONTRACT,
} from "@/lib/projects/ltx-recovery-lane";
import {
  projectLtxShotConfiguration,
  type LtxShotWorkflowPackages,
} from "@/lib/projects/ltx-shot-configuration";
import { cn, formatTakeSeconds, randomSeed, shortenUuids } from "@/lib/utils";
import { LtxShotConfigurationPanel } from "@/components/ltx-shot-configuration";
import { MotionPolishButton } from "@/components/enhance-button";
import { SuggestButton } from "@/components/brain-suggest";
import { RenderProgress } from "@/components/render-progress";
import { getShotTakeReading, type ShotTakeReading } from "@/lib/api-client";
import { readShotDirectionV1 } from "@/lib/projects/shot-direction";
import { journeyPredecessor, journeySuccessor, shouldUseJourneyHandoff } from "@/lib/continuity/plan";
import { shotVisualAuthority } from "@/lib/projects/shot-visual-authority";
import {
  MULTI_PROMPT_RENDERING_ENABLED,
  PUBLIC_ALPHA_LEGACY_MOTION_ENABLED,
  PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";
import type { ShotEdit } from "@/lib/projects/contracts";
import type { MotionEngine, Project, RenderQuality, Shot, ShotBoundaryMode } from "@/lib/projects/types";
import { shotNumber, shotNumberLabel } from "@/lib/projects/shot-number";
import { ltxClipDims, LTX_KEYFRAME_RESIZE_FLOOR } from "@/lib/comfy/clip-dims";
import { previousSameSceneShot as previousSameSceneShotRule } from "@/lib/projects/shot-readiness";
import { ShotReadinessDot } from "@/components/shot-readiness-dot";
import { LtxMotionCapabilities } from "@/components/ltx-motion-capabilities";
import { FilmShotScript } from "@/components/director/film-shot-script";
import { ShotVoiceLine } from "@/components/shot-voice-line";
import type { LtxMotionCapability } from "@/lib/comfy/ltx-package-selection";
import { MAX_SHOT_SECONDS } from "@/lib/projects/presets";
import {
  LTX_RENDER_BUDGETS,
  LTX_OFFERED_RENDER_BUDGET_IDS,
  isLtxRenderBudgetId,
  ltxBudgetForPackage,
  ltxPackageForBudget,
  ltxRenderSizeChoice,
  ltxRenderSizeRefusal,
  resolveLtxRenderBudget,
  resolveLtxTargetPixels,
} from "@/lib/projects/ltx-render-budget";
import { LTX25_I2V_BLUEPRINT_DEFAULTS } from "@/lib/comfy/ltx25-i2v-package";
import {
  LTX_INGREDIENTS_PACKAGE_ID,
  LTX_OFFERED_PACKAGE_IDS,
  LTX_TWO_STAGE_PACKAGE_ID,
  LTX_PACKAGE_LABELS,
  ltxMotionConfigurationForPackage,
  ltxPackageRetirementReason,
  ltxPackageUsesReferenceSheet,
  ltxPackageUsesReferenceOnly,
  ltxShotUsesSeparatedPrompts,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { IngredientsReferenceSheet } from "@/components/ingredients-reference-sheet";

type Tone = "muted" | "warm" | "accent" | "good" | "danger";

/** The Motion room's tabs, in the order an artist changes a take: what happens, how it moves, the shot, the exact run. */
type MotionTab = "words" | "movement" | "shot" | "run";
const MOTION_TABS: readonly { readonly id: MotionTab; readonly title: string; readonly blurb: string }[] = [
  { id: "words", title: "The words", blurb: "What happens in the clip, in your own words" },
  { id: "movement", title: "Movement", blurb: "How it is made, how long it runs, where it starts" },
  { id: "shot", title: "The shot", blurb: "Its script, name, energy and still hold" },
  { id: "run", title: "Technical", blurb: "The exact run: package, seed and every input" },
];

/** Badge label/tone derived from the shot's pipeline stage + live render status. */
/**
 * What a shot shows while it is QUEUED but not yet running.
 *
 * The slot used to mount `RenderProgress`, which streams the unfiltered global
 * relay -- so a waiting shot painted another shot's sampler percentage as its
 * own and claimed its model was warming up.
 *
 * This deliberately promises no queue POSITION. `statusForRenderJob` answers
 * `queuePosition: -1` for every pre-run state and `statusForWorkflowPackageJob`
 * answers -1/0, so the "· #N" chip cannot paint; the real FIFO order lives in
 * `cockpit_jobs` and no projection exposes an ordinal yet. Saying "waiting" and
 * nothing more is the honest shape until one does. Stop stays available, since
 * the whole point of a queue is being able to leave it.
 */
function WaitingForWorkstation({
  label,
  aspect,
  onStop,
}: {
  label: string;
  aspect: number;
  onStop: () => void;
}) {
  return (
    <div
      className={cn(panelSurface(2, "dashed"), "mx-auto flex w-full max-w-full flex-col items-center justify-center gap-2 p-6")}
      style={{ aspectRatio: String(aspect) }}
    >
      <Spinner />
      <div className="text-xs font-medium text-fg">{label}</div>
      <p className="max-w-xs text-center text-meta leading-relaxed text-muted">
        Waiting for the workstation. One heavy job runs at a time, so this starts
        when the work ahead of it finishes.
      </p>
      <Button variant="subtle" size="sm" onClick={onStop}>
        Leave the queue
      </Button>
    </div>
  );
}

function stageDisplay(shot: Shot): { label: string; tone: Tone; spin: boolean } {
  if (shot.status === "queued")
    return { label: "Queued", tone: "warm", spin: true };
  if (shot.status === "rendering")
    return {
      label: shot.stage === "clip" ? "Animating" : "Rendering keyframe",
      tone: "accent",
      spin: true,
    };
  if (shot.status === "approved") return { label: "✓ Approved", tone: "good", spin: false };
  if (shot.stage === "failed" || shot.status === "failed")
    return { label: "Failed", tone: "danger", spin: false };
  if (shot.clip) return { label: "Clip ready", tone: "good", spin: false };
  if (shot.keyframe) return { label: "Keyframe ready", tone: "warm", spin: false };
  return { label: "Draft", tone: "muted", spin: false };
}

interface DraftFields {
  label: string;
  section: string;
  energy: Shot["energy"];
  prompt: string;
  motionPrompt: string;
  conditionedReferenceView: "source" | "body";
  durationSeconds: number;
  /** The still's seed. */
  seed: number;
  /** The clip's own seed (`motionSeedOf`): Motion's variation and its seed box write this, never the still's. */
  motionSeed: number;
  mode: Shot["mode"];
  method: Shot["method"];
  motionEngine: MotionEngine | null;
  /** null = inherit the project default (which itself defaults to LTX 2.5). */
  ltxPackageId: string | null;
  ltxRenderBudgetId: string | null;
  ltxKeyframeStrength: number | null;
  ltxSpeed: number | null;
  ltxInputCompression: number | null;
  boundaryMode: ShotBoundaryMode | null;
  ltxProse: string;
  renderQuality: "inherit" | RenderQuality;
  promptEnhance: boolean;
  cameraMove: string;
  useProjectNegative: boolean;
  negativeOverride: string;
}

function draftFromShot(shot: Shot): DraftFields {
  return {
    label: shot.label,
    section: shot.section,
    energy: shot.energy,
    prompt: shot.prompt,
    motionPrompt: shot.motionPrompt ?? shot.prompt,
    conditionedReferenceView: shot.conditionedReferenceView ?? "source",
    durationSeconds: shot.durationSeconds,
    seed: shot.seed,
    motionSeed: motionSeedOf(shot),
    mode: shot.mode,
    method: shot.method ?? "motion",
    // `null` is the intentional Automatic route; never turn it into a WAN pin
    // merely because the user opened or saved this card.
    motionEngine: shot.motionEngine ?? null,
    // Absent means inherit, not 2.3 — do not resolve it here, or opening a card
    // would silently pin every shot to whatever the default happened to be that day.
    ltxPackageId: shot.ltxPackageId ?? null,
    ltxRenderBudgetId: shot.ltxRenderBudgetId ?? null,
    ltxKeyframeStrength: shot.ltxKeyframeStrength ?? null,
    ltxSpeed: shot.ltxSpeed ?? null,
    ltxInputCompression: shot.ltxInputCompression ?? null,
    boundaryMode: shot.boundaryMode ?? null,
    ltxProse: shot.ltxProse ?? "",
    renderQuality: shot.renderQuality ?? "inherit",
    promptEnhance: shot.promptEnhance,
    cameraMove: shot.cameraMove ?? "",
    useProjectNegative: shot.useProjectNegative,
    negativeOverride: shot.negativeOverride,
  };
}

function fullDraftEdit(draft: DraftFields): ShotEdit {
  return {
    label: draft.label,
    section: draft.section,
    energy: draft.energy,
    prompt: draft.prompt,
    motionPrompt: draft.motionPrompt.trim() ? draft.motionPrompt : null,
    conditionedReferenceView: draft.conditionedReferenceView,
    durationSeconds: draft.durationSeconds,
    seed: draft.seed,
    motionSeed: draft.motionSeed,
    mode: draft.mode,
    method: draft.method,
    /*
     * A legacy pin is cleared on save rather than sent back.
     *
     * `validateShotPatch` accepts only "ltx" or null, so posting a stored "wan"
     * straight from the draft made EVERY save of that shot fail -- a producer
     * editing its prompt got "motionEngine must be 'ltx' or null." and no way
     * out, because the Animate-with select that could have changed it was
     * deleted on 2026-08-21. Refusing to render a deleted lane is correct;
     * refusing to let the producer edit their way off it is a dead end.
     *
     * Null, not "ltx": null means unpinned, which is what a new Shot is, and it
     * resolves to the same lane. This is an explicit action -- the producer
     * pressed Save -- and the panel says so above the button.
     */
    motionEngine: draft.motionEngine === "ltx" ? "ltx" : null,
    ltxPackageId: draft.ltxPackageId,
    ltxRenderBudgetId: draft.ltxRenderBudgetId,
    ltxKeyframeStrength: draft.ltxKeyframeStrength,
    ltxSpeed: draft.ltxSpeed,
    ltxInputCompression: draft.ltxInputCompression,
    boundaryMode: draft.boundaryMode,
    ltxProse: draft.ltxProse.trim() ? draft.ltxProse : null,
    renderQuality: draft.renderQuality === "inherit" ? null : draft.renderQuality,
    promptEnhance: draft.promptEnhance,
    cameraMove: draft.cameraMove,
    useProjectNegative: draft.useProjectNegative,
    negativeOverride: draft.negativeOverride,
  };
}

function boundaryModeLabel(value: ShotBoundaryMode | null | undefined): string {
  switch (value) {
    case "hard-cut":
      return "Hard cut";
    case "match-cut":
      return "Match cut";
    case "continue-from-last-frame":
      return "Use previous final frame";
    case "extend-previous-clip":
      return "Extend previous clip · unavailable";
    default:
      return "Plan / project default";
  }
}

const LTX_EXTENSION_UNAVAILABLE_MESSAGE =
  "True clip extension is not available yet: no extension-capable LTX Workflow Package declares the required start/end-frame slots. Use previous final frame as the opening authority, then Animate through the guarded LTX lane.";

/** Only explicit edits cross the PATCH seam; hidden defaults remain absent. */
function editedDraftPatch(
  draft: DraftFields,
  edited: ReadonlySet<keyof DraftFields>,
): ShotEdit {
  const full = fullDraftEdit(draft) as Record<keyof DraftFields, unknown>;
  return Object.fromEntries([...edited].map((key) => [key, full[key]])) as ShotEdit;
}

export function ShotCard({
  project,
  shot,
  ltxWorkflowPackages,
  ltxMotionCapabilities,
  onUpdated,
  onDeleted,
  onProjectUpdated,
  artistMotionOnly = false,
  onAskDirector,
}: {
  artistMotionOnly?: boolean;
  /** "Revise with Director" beside the take (2026-12-01): the start of a request in the Director's box, never sent. */
  onAskDirector?: (text: string) => void;
  project: Project;
  shot: Shot;
  ltxWorkflowPackages: LtxShotWorkflowPackages;
  /** The motion methods this machine renders, from the page; absent means only the methods every machine renders. */
  ltxMotionCapabilities?: readonly LtxMotionCapability[];
  onUpdated: (shot: Shot) => void;
  onDeleted: (shotId: string) => void;
  /*
   * Casting freezes descriptors on the PROJECT, so without this the cast chip
   * goes stale and reads as a broken binding.
   *
   * REQUIRED, not optional, since 2026-08-25. Optional is what let the default
   * By-shot view omit it while the By-scene branch four lines away passed it:
   * the server fix had already landed
   * (`shots/[shotId]/route.ts` returns the refreshed project on every patch) and
   * only one of the two call sites was wired. On a new project every shot has a
   * null sceneNumber, so By-shot IS the default view -- the one a producer casts
   * from first, with an empty `castDescriptors`, where the fallback fires every
   * time. Making it required means the compiler catches the next call site
   * instead of a producer seeing "Unbound cast" on a correctly bound character.
   */
  onProjectUpdated: (project: Project) => void;
}) {
  const [draft, setDraft] = useState<DraftFields>(() => draftFromShot(shot));
  /* The number every surface shows for this Shot: its place in the film, never its stored order key. */
  const displayNumber = shotNumber(shot, project.shots);
  // Which fields the USER actually touched — server-side changes (Director,
  // brain, renders) flow into everything else instead of being clobbered by a
  // stale draft on the next Save.
  const editedKeys = useRef<Set<keyof DraftFields>>(new Set());
  const [expanded, setExpanded] = useState(() => artistMotionOnly || (!shot.keyframe && !shot.clip));
  /* The Motion room's open tab (owner, 2026-12-07: one long form left a new artist scrolling without knowing what to change). */
  const [motionTab, setMotionTab] = useState<MotionTab>("words");
  const [busy, setBusy] = useState<null | "saving" | "queueing" | "review">(null);
  /** Optional producer observation recorded with the approval verdict. */
  const [approvalNote, setApprovalNote] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewNotes, setReviewNotes] = useState(shot.review?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [attemptReceipt, setAttemptReceipt] = useState<{
    runId: string;
    receiptPath: string;
  } | null>(null);
  const [queuePos, setQueuePos] = useState(-1);
  const [showVariations, setShowVariations] = useState(false);
  /*
   * THE READING FOR THIS SHOT'S LATEST TAKE.
   *
   * These numbers have been recorded on every render since the instruments
   * existed and no surface a producer uses showed them, so takes were judged by
   * eye while `identity_anchor` sat in sqlite. `/studio/takes` showed them on a
   * page of its own; that page was deleted on 2026-08-25 as a second door onto
   * data that belongs beside the clip it describes.
   *
   * `readTake` on the server owns the judgement and its measured controls, so
   * this renders a verdict and never interprets a number itself.
   */
  const [takeReading, setTakeReading] = useState<ShotTakeReading | null>(null);
  const [conditionedRunId, setConditionedRunId] = useState<string | null>(null);
  const [showConditionedWorkbench, setShowConditionedWorkbench] = useState(false);
  // Armed animate: clicking Animate/Re-animate opens a confirm row (tier +
  // fresh-seed choice + ETA) instead of firing a multi-minute render blind.
  const [armClip, setArmClip] = useState(false);
  /* "Compare takes" beside the take (2026-12-01): opens the clip stack's side-by-side comparison. */
  const [compareSignal, setCompareSignal] = useState(0);
  const [clipTakes, setClipTakes] = useState<number | null>(null);
  const [armFresh, setArmFresh] = useState(true);
  const [showEnhanced, setShowEnhanced] = useState(true);
  // Motion Polish reads shot.clip from disk — block actions that swap it.
  const [enhancing, setEnhancing] = useState(false);

  const isRendering = shot.status === "queued" || shot.status === "rendering";
  /* The guided motion panel starts from the words Build wrote for this Shot's board panel, not an empty action and a static camera. */
  const boardPanel = shot.storyboardPanelId ? project.storyboardBoard?.panels.find((panel) => panel.id === shot.storyboardPanelId) ?? null : null;
  const guidedBoardSeed = boardPanel
    ? storyboardGuidedMotionSeed({
        panel: boardPanel,
        castNames: (shot.castMemberIds ?? []).map((id) => project.castDescriptors?.[id]?.name ?? "").filter((name) => name.length > 0),
      })
    : null;
  /*
   * QUEUED IS NOT RENDERING, and the live telemetry panel must tell them apart.
   *
   * `RenderProgress` subscribes to the UNFILTERED global relay, on the premise
   * its own header states: "The job ledger single-flights the GPU, so the global
   * SSE feed IS this shot's render". True of the RUNNING shot -- and only that
   * one. Every mount was gated on `isRendering`, which includes "queued", so a
   * shot waiting its turn painted the sampler percentage, pass counter and node
   * trace of a DIFFERENT shot's render inside its own media slot, and told the
   * producer its model was warming up.
   */
  const isActivelyRendering = shot.status === "rendering";
  const isQueuedNotStarted = shot.status === "queued";
  const direction = readShotDirectionV1(shot.direction);
  // A "Lyric evidence" block stood here, showing the timed words that fell inside
  // the Shot's slot and labelling them "not submitted". Lyric transcription was
  // deleted with the project song lane on 2026-08-18, so there are no timed words.

  // Scenes are derived from shots' sceneNumber (no separate scenes array). Offer the existing
  // scenes + a "new scene" so a shot can be MOVED (instant patch) — previously there was no way
  // to assign an existing shot to a scene.
  const sceneNums = Array.from(
    new Set(project.shots.map((s) => s.sceneNumber ?? 0).filter((n) => n > 0)),
  ).sort((a, b) => a - b);
  const nextScene = (sceneNums[sceneNums.length - 1] ?? 0) + 1;
  async function moveToScene(n: number) {
    try {
      onUpdated((await patchShot(project.id, shot.id, { sceneNumber: n })).shot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't move the shot to that scene.");
    }
  }

  // Live elapsed + warmup note so the model-load wait isn't silent.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!isRendering) {
      setElapsed(0);
      return;
    }
    const start = Date.now();
    const iv = setInterval(() => setElapsed(Math.round((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [isRendering]);
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  const pollOwner = useRef({ projectId: project.id, shot, onUpdated });
  pollOwner.current = { projectId: project.id, shot, onUpdated };
  const pollMounted = useRef(true);
  useEffect(() => {
    pollMounted.current = true;
    return () => { pollMounted.current = false; };
  }, []);

  function currentPollOwner(runId: string | null) {
    if (!runId) return null;
    const current = pollOwner.current;
    return pollMounted.current && current.projectId === project.id
      && current.shot.id === shot.id && current.shot.promptId === runId
      ? current : null;
  }

  // Polls observe lifecycle. Workers own durable media and receipt provenance;
  // terminal reads must recover that canonical Shot instead of reconstructing it.
  useRenderPolling(project.id, shot.id, shot.promptId, isRendering, (status) => {
    setQueuePos(status.queuePosition);
    /*
     * A finished conditioned keyframe no longer OPENS anything.
     *
     * This branch fired on `candidate-ready` and forced the review workbench in
     * front of the producer, because until 2026-08-25 the Shot had no keyframe
     * until a human finished a review-and-adopt ceremony. The run now adopts
     * directly and reports `completed`, so the keyframe is simply there. The
     * receipt is still captured. The recovery effect verifies the adopted
     * Run's dedicated conditioned projection before offering optional review;
     * a generic project-keyframe completion may also be plain or from-sketch.
     */
    if (
      status.phase === "completed"
      && status.provenance?.kind === "workflow-package"
      && status.provenance.resourceType === "project-keyframe"
    ) {
      setAttemptReceipt({
        runId: status.provenance.runId,
        receiptPath: `/runs/${encodeURIComponent(status.provenance.runId)}`,
      });
      void getProjectKeyframeWorkflowPackage(project.id, shot.id)
        .then((projection) => currentPollOwner(shot.promptId)?.onUpdated(projection.shot))
        .catch(() => {
          // The immutable Run receipt remains the recovery cursor.
        });
      return;
    }
    if (shot.stage === "clip" && (status.phase === "completed" || status.phase === "failed")) {
      const observedRunId = shot.promptId;
      void fetchProject(project.id).then((canonical) => {
        const owner = currentPollOwner(observedRunId);
        const saved = canonical.shots.find((candidate) => candidate.id === shot.id);
        if (!owner || !saved || canonical.id !== project.id) return;
        if (saved.promptId && saved.promptId !== observedRunId) return;
        if (status.phase === "completed" && saved.clipRunId && saved.clipRunId !== observedRunId) return;
        owner.onUpdated(saved);
      }).catch(() => {
        // Keep the active cursor: project refresh retries after the ledger goes
        // idle, including when this first canonical read was unavailable.
      });
      return;
    }
    const next = applyRenderStatus(shot, status);
    if (next !== shot) onUpdated(next);
  });

  useEffect(() => {
    if (!shot.clip || !shot.clipRunId) {
      setTakeReading(null);
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /*
     * THE SEMANTIC PASS LANDS AFTER THE RENDER DOES.
     *
     * Measured 2026-08-25: a clip finished at 22:04:26 and its identity,
     * composition and motion profiles were written at 22:04:50. This effect is
     * keyed on `clipRunId`, which does not change when they arrive -- so a
     * producer looking at a fresh take saw "Not measured" and would have kept
     * seeing it forever, on a take that was measured 24 seconds later.
     *
     * So an unmeasured answer is retried a few times rather than believed. It
     * stops as soon as a reading appears, and gives up quietly: a take the
     * instruments genuinely never measured is a real state, and saying so is
     * correct once it is actually true.
     */
    let attempt = 0;
    const poll = () => {
      void getShotTakeReading(project.id, shot.id)
        .then((body) => {
          if (!live) return;
          setTakeReading(body.reading);
          const settled = body.reading && body.reading.verdict.level !== "unmeasured";
          if (!settled && attempt < 4) {
            attempt += 1;
            timer = setTimeout(poll, 10_000);
          }
        })
        .catch(() => {
          // A missing reading is silence, never an error: the clip is still there.
        });
    };
    poll();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [project.id, shot.id, shot.clipRunId, shot.clip]);

  const dirty = useMemo(() => {
    const base = draftFromShot(shot);
    return (Object.keys(base) as (keyof DraftFields)[]).some(
      (k) => base[k] !== draft[k],
    );
  }, [draft, shot]);

  /**
   * A negative that forbids people, on a shot that casts one.
   *
   * Inert today because the guarded lane runs cfg 1, where guidance is a no-op —
   * but the UI presents this text as bound and producer-set, so a producer has no
   * way to know it both (a) is not applied and (b) contradicts their cast. Both
   * facts are surfaced below rather than left to be discovered when someone drives
   * LTXVDualCFGGuider's scales apart and the character stops appearing.
   */
  const negativeFightsCast =
    shotCastCharacterIds({ ...shot, ...draft } as Shot).length > 0
    && negativeNegatesPeople(
      draft.useProjectNegative
        ? resolveNegative(project.negativePreset, project.customNegative)
        : draft.negativeOverride,
    );
  const resolvedNegative = draft.useProjectNegative
    ? resolveNegative(project.negativePreset, project.customNegative)
    : draft.negativeOverride;
  /*
   * PICKING A RECIPE, AND THE BUDGET THAT COMES WITH IT.
   *
   * The seam used to be one-way: the budget picker carried the Recipe, the
   * Recipe picker carried nothing back. So pinning "LTX 2.5" -- the only option
   * in that list not labelled "(candidate)" -- beside the default upscale budget
   * left every slot green, the caption reading 1920x1088 and Start render
   * ENABLED, on a combination the durable worker refuses. The Run was admitted,
   * the keyframe frozen into ComfyUI input, the GPU slot claimed, and the shot
   * landed in `failed` with a 409 telling the producer to pin two-stage or set
   * the budget back to Native -- neither of which the panel said beforehand.
   *
   * ONE HANDLER, because the Recipe select is rendered TWICE: once in the armed
   * clip row and once in the `!shot.keyframe` arm where a cast Shot actually
   * stands. Fixing one and not the other is the failure this project keeps
   * paying for, and the UI-control scanner caught exactly that on the first
   * attempt at this fix -- the two copies hash separately, so the untouched one
   * showed up as an unregistered control.
   *
   * The producer chose the LANE, so the budget is what yields.
   */
  const chooseLtxPackage = (nextPackage: string | null) => {
    update("ltxPackageId", nextPackage);
    const resolved = resolveLtxPackageId({
      shotPackageId: nextPackage,
      projectPackageId: project.ltxPackageId,
    });
    const budget = resolveLtxRenderBudget({
      pinnedBudgetId: draft.ltxRenderBudgetId,
      projectBudgetId: project.ltxRenderBudgetId,
    });
    // Non-null means the budget in force does not fit the lane just chosen.
    if (budget.id !== ltxBudgetForPackage(resolved))
      update("ltxRenderBudgetId", ltxBudgetForPackage(resolved));
  };

  const usesLtxReference =
    draft.method !== "lipsync" &&
    resolveMotionEngine(draft.motionEngine, draft.durationSeconds) === "ltx";
  /**
   * Which LTX package will actually render this shot. The UI used to describe the
   * LTX lane with constants baked into JSX ("fixed-length take", "four
   * declared slots") that were only ever true of the 2.3 graph. They are now
   * derived, because 2.5 exposes duration and geometry as real declared slots and
   * a hardcoded caption becomes a lie the moment the lane changes underneath it.
   */
  // RESOLVED, not hardcoded. `ltxPackageId` has been in SHOT_EDIT_FIELDS, carried
  // on the draft and persisted for a while, and this line discarded it — so the
  // producer could store a pin the store kept and every render ignored. Resolving
  // it here is what makes the control below mean something, and it is the same
  // resolver the render path uses, so the card cannot describe a different lane
  // than the one that will run.
  // Read from the DRAFT cast, so the panel names the lane the render will
  // actually take the moment a character is added — not after a round trip.
  //
  // This no longer feeds `resolveLtxPackageId`: since 2026-08-25 an unpinned Shot
  // resolves to the two-stage lane whether or not it carries cast. It still
  // decides which pins are OFFERED, which is a different question.
  const shotHasCast =
    shotCastCharacterIds({ ...shot, ...draft } as Shot).length > 0;
  const ltxPackageId = resolveLtxPackageId({
    shotPackageId: draft.ltxPackageId,
    projectPackageId: project.ltxPackageId ?? null,
  });
  const referenceOnly = ltxPackageUsesReferenceOnly(ltxPackageId);
  const usesReferenceSheet = ltxPackageUsesReferenceSheet(ltxPackageId);
  const retirementReason = ltxPackageRetirementReason(ltxPackageId);
  // Legacy readers preserve their fallback. The artist must resolve a displayed
  // unknown package explicitly before this UI can submit that fallback.
  const artistMotionPackageIssue = artistMotionOnly && !ltxMotionConfigurationForPackage(
    draft.ltxPackageId ?? project.ltxPackageId ?? resolveLtxPackageId({}),
  ) ? "Choose a supported motion method or recognized project defaults before rendering."
    : null;
  /**
   * Which packages this Shot may actually be pinned to.
   *
   * `ltx25-ingredients` conditions on a reference sheet BUILT FROM THE CAST, and
   * `render-stage-server.ts` refuses it with a 400 when the shot resolves no
   * panels: "This lane conditions on a reference sheet and the Shot has no cast
   * to build one from."
   *
   * Offering it anyway on a person-free shot cost a producer a whole keyframe
   * render before the dead end, because pinning it flips the PLAIN lane to
   * eligible — so the keyframe succeeds, and only Animate refuses. The ordinary
   * establishing shot (a room, a landscape, nobody in it) is exactly the case
   * that walks into it, and the box offering the first picker says its blockers
   * are "the ones the Recipe picker above can actually clear".
   *
   * Both pickers use this: the keyframe-refusal one and the arm-clip one. The
   * clip picker is if anything the worse of the two, since a pin made there is
   * only discovered at the moment of animating.
   *
   * Filtered rather than disabled-with-a-reason: the reason belongs to a lane the
   * producer has not chosen and would read as a fault in their shot. What they
   * need is the blocker text below, which now names the control that clears it.
   */
  const offeredLtxPackageIds = shotHasCast
    ? LTX_OFFERED_PACKAGE_IDS
    : LTX_OFFERED_PACKAGE_IDS.filter((id) => id !== LTX_INGREDIENTS_PACKAGE_ID);
  /**
   * On a sheet lane the shot prompt is used TWICE with opposite requirements.
   *
   * The clip wants the character described; the KEYFRAME must contain no competing
   * face, because the plain keyframe Recipe binds `rawPrompt` verbatim and declares
   * no character — so "her head and shoulders filling the frame" renders a stranger
   * at that framing and the sheet spends the whole take fighting a full-frame face.
   *
   * Measured on a three-shot sequence, prompt the only variable: an empty-place
   * prompt scored identity_anchor 0.512, a person-describing one 0.218 — BELOW the
   * 0.343 stranger floor, with identity_self 0.650, i.e. confidently the wrong
   * person for ten seconds. Nothing warned, which is why this exists.
   */
  const keyframeMayHoldStranger =
    ltxPackageUsesReferenceSheet(ltxPackageId)
    && !shot.keyframe
    && promptDescribesPerson(draft.prompt);

  /**
   * Separation is STRUCTURAL on a reference-sheet lane, not an opt-in.
   *
   * This used to be `motionPrompt != null` alone, which is a closed loop: the
   * two prompt boxes only appear once the field is set, and the only surface
   * that sets it is the box you cannot see. Every one of the ten Shots in the
   * store had `motionPrompt: null` as a result, so every sheet-pinned render
   * submitted its keyframe text to the clip lane as well.
   *
   * That single field cannot serve both consumers, and the failure is symmetric:
   * describe the person and the plain keyframe Recipe — which binds `rawPrompt`
   * verbatim and declares no character — renders a STRANGER the sheet then
   * fights for the whole take (measured identity_anchor 0.218, below the 0.343
   * stranger floor). Say "no people" to protect the keyframe and the clip gets
   * the sheet's person inserted with no placement, action or light, which reads
   * as a composite pasted onto the plate. No single text satisfies both, so a
   * warning is the wrong shape of fix: the panel must not offer one box.
   *
   * Legacy Shots keep working unchanged — `resolvedLtxMotionPrompt` still falls
   * back to `prompt`, and the draft seeds the motion box from it, so a producer
   * who edits neither box renders exactly what they rendered before.
   */
  const hasSeparatedMotionPrompt = artistMotionOnly || ltxShotUsesSeparatedPrompts({
    motionPrompt: shot.motionPrompt,
    ltxPackageId,
    // Read from the DRAFT cast, like the lane label above: the second box must
    // appear the moment a character is added, not after a round trip.
    shotHasCast,
  });
  const exactLtxPrompt = hasSeparatedMotionPrompt ? draft.motionPrompt : draft.prompt;
  const legacyMotionPaused =
    !PUBLIC_ALPHA_LEGACY_MOTION_ENABLED && !usesLtxReference;
  // `legacyMotionSelectionLabel` went with the "Animate with" select — it named
  // a stored WAN or S2V pin inside a disabled option, and there is no option
  // left to disable. `legacyMotionPaused` below is NOT dead: it still gates the
  // render button, so a shot that carries such a pin refuses rather than queuing
  // a graph whose templates ab87ed5 deleted.

  /**
   * A review is bound to the clip filename it was written against. When the shot
   * has since re-rendered, say so instead of letting an old opinion vouch for a
   * take nobody watched — the exact trap the old automated gate documented and
   * then fell into by matching on shot id alone.
   */
  const reviewIsStale = Boolean(
    shot.review && shot.clip && shot.review.clipFilename !== shot.clip.filename,
  );
  const reviewBadge = !shot.review
    ? "◇ Review"
    : reviewIsStale
      ? "◇ Review (earlier take)"
      : shot.review.verdict === "keep"
        ? "◆ Kept"
        : shot.review.verdict === "reshoot"
          ? "◆ Reshoot"
          : "◆ Undecided";

  const draftShot = useMemo(
    () => ({ ...shot, ...fullDraftEdit(draft) }) as Shot,
    [draft, shot],
  );
  /**
   * The geometry the graph is actually sent. The shot canvas is a framing
   * reference and can exceed the render budget — a 1536x864 canvas is 1.33Mpx
   * against a ~0.52Mpx budget — so wiring it straight into the 2.5 latent is how
   * a render OOMs. Same call the builder makes, so the panel cannot claim a size
   * the render did not use.
   */
  const ltxRenderDims = useMemo(
    () =>
      ltxClipDims(
        shot.width,
        shot.height,
        resolveLtxTargetPixels({
          // The DRAFT value, so the size shown updates as the producer changes the
          // picker rather than only after a save.
          pinnedBudgetId: draft.ltxRenderBudgetId,
          projectBudgetId: project.ltxRenderBudgetId,
        }),
      ),
    [draft.ltxRenderBudgetId, project.ltxRenderBudgetId, shot.height, shot.width],
  );
  /*
   * Does this shot open on the PREVIOUS clip's final frame rather than a
   * keyframe of its own?
   *
   * Both helpers are pure and shared with the server, so this asks the same
   * question `prepareJourneyReference` asks at admission: the boundary resolves
   * to `continue-from-last-frame`, and the immediate same-scene predecessor has
   * a rendered clip. When that is true the shot needs no keyframe - the handoff
   * supplies the start frame and WINS over a keyframe if both exist.
   */
  const opensFromHandoff =
    shouldUseJourneyHandoff(project, shot) && journeyPredecessor(project, shot) !== null;

  const ltxConfiguration = useMemo(
    () =>
      // The shot's OWN package, not the sovereign one. This read was
      // unconditionally `ltx25-i2v`, so an ingredients-pinned shot showed that
      // package's displayName, revision hash, graph facts, capability audit and
      // slot list over a render it never described.
      projectLtxShotConfiguration(ltxWorkflowPackages[ltxPackageId], {
        projectSlug: project.slug,
        shotLabel: draft.label,
        prompt: exactLtxPrompt,
        seed: draft.motionSeed,
        keyframe: shot.keyframe,
        ingredientsReferenceSheet: shot.ingredientsReferenceSheet,
        msrReferences: msrCastReferences(project, draftShot),
        /*
         * THE BRIDGE'S LANDING FRAME, which this panel has been reporting as
         * absent since the lane shipped.
         *
         * `LtxShotBindingInput.endImage` was declared, read by the panel's own
         * `endImage` case and passed by NOBODY, so a bridge shot always read
         * "no following shot to land on" — even with a keyframed successor in
         * the same scene. The render was never affected, because
         * `render-job-server` resolves `journeySuccessor` itself; only the
         * producer was told the wrong thing.
         *
         * Resolved with the SAME function the render uses, for the reason the
         * field's own doc gives: this projection is deliberately not handed the
         * project, so it cannot disagree with the worker about which shot comes
         * next. `journeySuccessor` already returns null across a scene boundary
         * and null when the next shot has no keyframe, which is exactly the two
         * cases the panel's message names.
         */
        endImage: journeySuccessor(project, shot)?.keyframe ?? null,
        opensFromPreviousClip: opensFromHandoff,
        /* The trained adapter the shot's recorded Film words were composed for, which admission freezes (#181 Phase 9). */
        adapter: filmShotRecordedAdapter(shot),
        ltx25: {
          renderWidth: ltxRenderDims.width,
          renderHeight: ltxRenderDims.height,
          canvasWidth: shot.width,
          canvasHeight: shot.height,
          fps: shot.fps,
          durationSeconds: ltx25TakeSeconds(draft.durationSeconds),
          negativePrompt: resolvedNegative,
          // Unset controls render at the blueprint value, so that is the
          // effective value to show — a blank field would read as "off".
          keyframeStrength:
            draft.ltxKeyframeStrength ?? LTX25_I2V_BLUEPRINT_DEFAULTS.keyframeStrength,
          inputCompression:
            draft.ltxInputCompression ?? LTX25_I2V_BLUEPRINT_DEFAULTS.inputCompression,
          /*
           * DERIVED FROM THE RENDER GEOMETRY, not read off the blueprint.
           *
           * The lane binds `max(LTX_KEYFRAME_RESIZE_FLOOR, timing.width,
           * timing.height)` (`ltx-reference-lane.ts`), so at the default budget
           * it submits 1920 while this panel printed the frozen constant 1536 --
           * a number the render never used, on the slot that decides how much of
           * the producer's keyframe survives into the clip.
           */
          referenceLongestSide: Math.max(
            LTX_KEYFRAME_RESIZE_FLOOR,
            ltxRenderDims.width,
            ltxRenderDims.height,
          ),
        },
      }),
    [
      draft.label,
      draft.durationSeconds,
      draft.ltxInputCompression,
      draft.ltxKeyframeStrength,
      draft.motionSeed,
      exactLtxPrompt,
      ltxPackageId,
      ltxRenderDims,
      ltxWorkflowPackages,
      project.slug,
      project.castDescriptors,
      draftShot,
      resolvedNegative,
      shot.fps,
      shot.height,
      shot.keyframe,
      shot.ingredientsReferenceSheet,
      opensFromHandoff,
      shot.width,
      shot,
    ],
  );
  const ltxDecision = useMemo(
    () =>
      usesLtxReference
        ? decideRecoveryRenderLane({
            project,
            shot: draftShot,
            stage: "clip",
            requestedLane: "ltx-template-reference",
          })
        : null,
    [draftShot, project, usesLtxReference],
  );
  /*
   * WHY the Run is blocked, in one place.
   *
   * This sentence existed in THREE copies - the click handler, the Start-render
   * button title, and the red banner beside it - and every copy said only
   * "Complete every declared LTX slot before starting the Run.", which names
   * neither the slot nor the reason. Fixing one left the other two, which is
   * exactly what happened on 2026-08-21: the handler was corrected and the
   * producer kept seeing the old sentence from the banner.
   *
   * The blocking slot already carries a `note` that explains itself. This reads
   * the same `ltxConfiguration` the panel renders, so the message, the tooltip
   * and the red slot cannot disagree.
   */
  const ltxBlockedReason = useMemo(() => {
    if (retirementReason) return retirementReason;
    if (artistMotionPackageIssue) return artistMotionPackageIssue;
    if (ltxConfiguration.state !== "ready") return ltxConfiguration.message;
    const unready = ltxConfiguration.slots.filter((slot) => !slot.binding.ready);
    if (!unready.length) return "Complete every declared LTX slot before starting the Run.";
    const note = unready
      .map((slot) => (slot.binding.mode === "system" ? slot.binding.note : null))
      .find((value): value is string => Boolean(value));
    return `${unready.map((slot) => slot.label ?? slot.id).join(" and ")}: ${
      note ?? "this declared slot has no value yet."
    }`;
  }, [ltxConfiguration, artistMotionPackageIssue, retirementReason]);

  const ltxCanQueue =
    !usesLtxReference ||
    (!retirementReason && !artistMotionPackageIssue && ltxConfiguration.state === "ready" &&
      ltxConfiguration.readyToQueue &&
      (ltxDecision?.blockers.length ?? 0) === 0 &&
      draft.boundaryMode !== "extend-previous-clip");

  function update<K extends keyof DraftFields>(key: K, value: DraftFields[K]) {
    editedKeys.current.add(key);
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function handleGuidedPromptAccepted(accepted: Shot): void {
    editedKeys.current.delete("prompt");
    setDraft((current) => ({ ...current, prompt: accepted.prompt }));
    onUpdated(accepted);
  }

  function clearLocalLtxBlocker(field: string): void {
    if (field === "cameraMove") update("cameraMove", "");
    else if (field === "promptEnhance") update("promptEnhance", false);
    else if (field === "ltxProse") update("ltxProse", "");
    else if (field === "renderQuality") update("renderQuality", "draft");
    else if (field === "negativeOverride") {
      update("useProjectNegative", true);
      update("negativeOverride", "");
    }
  }

  function canClearLocalLtxBlocker(field: string): boolean {
    return ["cameraMove", "promptEnhance", "ltxProse", "renderQuality", "negativeOverride"].includes(
      field,
    );
  }

  // Resync clean fields whenever the shot changes underneath us.
  const shotRef = useRef(shot);
  useEffect(() => {
    if (shotRef.current === shot) return;
    if (shotRef.current.id !== shot.id) {
      editedKeys.current.clear();
      setAttemptReceipt(null);
    }
    shotRef.current = shot;
    setDraft((prev) => {
      const base = draftFromShot(shot);
      const keep = <K extends keyof DraftFields>(k: K) => {
        base[k] = prev[k];
      };
      editedKeys.current.forEach(keep);
      return base;
    });
  }, [shot]);

  // A failed attempt is deliberately not relabelled as the current keyframe.
  // Read its separate audit cursor only when this Shot is failed or an existing
  // keyframe card is open, so a reload does not erase the Glass Box link.
  useEffect(() => {
    if (shot.status !== "failed" && !(expanded && shot.keyframe)) return;
    let cancelled = false;
    void getProjectKeyframeWorkflowPackage(project.id, shot.id)
      .then((projection) => {
        if (cancelled) return;
        const latest = projection.latestAttempt;
        setAttemptReceipt(
          latest ? { runId: latest.runId, receiptPath: latest.receiptPath } : null,
        );
      })
      .catch(() => {
        // The Shot remains usable; the read-only receipt projection can retry.
      });
    return () => { cancelled = true; };
  }, [expanded, project.id, shot.id, shot.keyframe, shot.status]);

  // Check the value the selected clip lane actually receives. Sovereign LTX
  // receives raw Prompt; managed lanes receive the composed prompt.
  const violations = useMemo(() => {
    const probe = {
      ...shot,
      prompt: draft.prompt,
      method: draft.method,
      motionEngine: draft.motionEngine,
      cameraMove: draft.cameraMove || null,
      promptEnhance: draft.promptEnhance,
    } as Shot;
    const composed = composeShotPrompt(project, probe);
    const resolvedEngine = resolveMotionEngine(draft.motionEngine, draft.durationSeconds);
    const seen = new Set<string>();
    const checked = usesLtxReference
      ? lintPrompt(exactLtxPrompt, "ltx-motion").violations
      : [
          ...lintPrompt(composed, engineFor("keyframe", draft.method, resolvedEngine)).violations,
          ...lintPrompt(composed, engineFor("clip", draft.method, resolvedEngine)).violations,
        ];
    return checked.filter(
      (violation) => !seen.has(violation.ruleId) && !!seen.add(violation.ruleId),
    );
  }, [draft.prompt, draft.method, draft.motionEngine, draft.durationSeconds, draft.cameraMove, draft.promptEnhance, exactLtxPrompt, project, shot, usesLtxReference]);
  const [showLint, setShowLint] = useState(false);
  const keyframeEligibility = useMemo(
    () => projectKeyframePlainEligibility(project, {
      ...shot,
      prompt: draft.prompt,
      promptEnhance: draft.promptEnhance,
      cameraMove: draft.cameraMove,
      // The pin decides whether the cast/authority/location blockers apply at
      // all, so eligibility must read the DRAFT value. Reading `shot` alone made
      // the picker below look inert until a store round-trip landed.
      ltxPackageId: draft.ltxPackageId,
    }),
    [
      project, shot, draft.prompt, draft.promptEnhance,
      draft.cameraMove, draft.ltxPackageId,
    ],
  );
  /*
   * Does this Shot carry a character that the PLAIN keyframe lane cannot render?
   *
   * `templates/z-image-turbo.json` declares no LoadImage node, so that Recipe
   * reads prompt text and nothing else. Cast it a hash-bound actor and it still
   * renders a stranger — which is exactly what a producer saw on 2026-08-19.
   *
   * The shared still ranking puts the drawing first when it exists, with the
   * character alongside it. Without a drawing, the conditioned Qwen lane leads.
   * The plain lane is only a composition plate when this Shot carries identity.
   */
  const castCarriesIdentity = shotCastCharacterIds({ ...shot, ...draft } as Shot).length > 0;

  /*
   * The panel this Shot was built from, when it was. A planning link only:
   * `Shot.storyboardPanelId` is read by no hashed snapshot, which
   * `tests/storyboard-board-sha-invariance.test.mjs` asserts against the real
   * builders rather than assuming.
   */
  const storyboardSketch = useMemo(() => {
    const panelId = shot.storyboardPanelId;
    if (!panelId) return null;
    return project.storyboardBoard?.panels.find((panel) => panel.id === panelId)?.art ?? null;
  }, [shot.storyboardPanelId, project.storyboardBoard]);

  const conditionedKeyframeEligibility = useMemo(
    () => projectKeyframeConditionedEligibility(project, {
      ...shot,
      conditionedReferenceView: draft.conditionedReferenceView,
      prompt: draft.prompt,
      promptEnhance: draft.promptEnhance,
      cameraMove: draft.cameraMove,
      // The pin decides whether the cast/authority/location blockers apply at
      // all, so eligibility must read the DRAFT value. Reading `shot` alone made
      // the picker below look inert until a store round-trip landed.
      ltxPackageId: draft.ltxPackageId,
    }),
    [
      project, shot, draft.prompt, draft.promptEnhance, draft.conditionedReferenceView,
      draft.cameraMove, draft.ltxPackageId,
    ],
  );
  /*
   * THE SAME RANKING Generate-all uses. A rule that lived on this card
   * alone made the Canvas workbench the primary still on a cast shot that
   * had a drawing (2026-09-06).
   */
  const stillActions = useMemo(
    () => shotStillActions(project, {
      ...shot,
      conditionedReferenceView: draft.conditionedReferenceView,
      prompt: draft.prompt,
      promptEnhance: draft.promptEnhance,
      cameraMove: draft.cameraMove,
      ltxPackageId: draft.ltxPackageId,
    }),
    [
      project, shot, draft.prompt, draft.promptEnhance, draft.conditionedReferenceView,
      draft.cameraMove, draft.ltxPackageId,
    ],
  );
  const fromSketchAction = stillActions.find((action) => action.lane === "keyframe-from-sketch") ?? null;
  const conditionedAction = stillActions.find((action) => action.lane === "keyframe-conditioned") ?? null;
  const plainAction = stillActions.find((action) => action.lane === "keyframe-plain") ?? null;

  // Recover the current conditioned Candidate after reload or a parent refresh
  // that settles the Shot before its local status poll. With no current image,
  // the latest succeeded attempt supplies a cursor. Known other recipe families
  // need no conditioned probe. Older cursors still use the dedicated projection
  // to prove review/adoption authority. This effect never queues work.
  const currentKeyframeRunId = shot.keyframe ? shot.keyframeRunId ?? null : null;
  // Once a still exists, clip status changes do not change its review cursor.
  const keyframeRecoveryStatus = shot.keyframe ? "current-still" : shot.status;
  useEffect(() => {
    setConditionedRunId(null);
    setShowConditionedWorkbench(false);
    let cancelled = false;
    void (async () => {
      let runId = currentKeyframeRunId;
      if (keyframeRecoveryStatus === "current-still" && !runId) return;
      const projection = await getProjectKeyframeWorkflowPackage(project.id, shot.id);
      if (cancelled) return;
      if (!runId) {
        const latest = projection.latestAttempt;
        if (!latest || latest.status !== "succeeded") return;
        runId = latest.runId;
      }
      if (projection.run?.id === runId && projection.run.recipeId
        && projection.run.recipeId !== "project-keyframe-character-qwen") return;
      await getProjectKeyframeConditionedRunOutput(project.id, shot.id, runId);
      if (!cancelled) setConditionedRunId(runId);
    })().catch(() => {
      // Absence or a non-conditioned current/latest attempt is not a UI error.
    });
    return () => {
      cancelled = true;
    };
  }, [project.id, shot.id, currentKeyframeRunId, keyframeRecoveryStatus]);

  async function persistDraft(): Promise<Shot> {
    const patch = editedDraftPatch(draft, editedKeys.current);
    if (Object.keys(patch).length === 0) return shot;
    const { shot: saved } = await patchShot(project.id, shot.id, patch);
    editedKeys.current.clear();
    onUpdated(saved);
    return saved;
  }

  async function restoreTake(take: NonNullable<Shot["takes"]>[number]) {
    setError(null);
    try {
      onUpdated(await restoreShotTake(project.id, shot.id, take.createdAt));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to restore the take.");
    }
  }

  async function handleStop() {
    setError(null);
    try {
      await stopShotRender(project.id, shot.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to stop the render.");
    }
  }

  async function handleSave() {
    setBusy("saving");
    setError(null);
    try {
      await persistDraft();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save.");
    } finally {
      setBusy(null);
    }
  }

  /*
   * UPLOAD A KEYFRAME (#109, moved here from the Board's frame drawer). The
   * artist's own drawing or photograph becomes the opening frame, judged by
   * the route with the clip lane's own start-frame shape check -- off-aspect
   * or under the latent's size is refused in the server's words. It needs no
   * lane and no policy: it is the one way onto a shot that no model touches,
   * which is the way an artist who distrusts models will take first.
   */
  async function handleUploadKeyframe(file: File | undefined) {
    if (!file) return;
    setBusy("queueing");
    setError(null);
    try {
      onUpdated(await uploadShotKeyframe(project.id, shot.id, file));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload the frame.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRenderStage(
    stage: "keyframe" | "clip",
    newSeed = false,
    tierOverride?: "inherit" | RenderQuality,
    boundaryModeOverride?: ShotBoundaryMode,
  ) {
    if (busy || isRendering) return;
    if (stage === "keyframe" && !keyframeEligibility.eligible) {
      setError(keyframeEligibility.blockers[0].message);
      return;
    }
    if (stage === "clip" && legacyMotionPaused) {
      setError(PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE);
      return;
    }
    if (stage === "clip" && draft.boundaryMode === "extend-previous-clip") {
      setError(LTX_EXTENSION_UNAVAILABLE_MESSAGE);
      return;
    }
    if (stage === "clip" && usesLtxReference && !ltxCanQueue) {
      /*
       * Name the slot that is actually blocking, and say why.
       *
       * This read "Complete every declared LTX slot before starting the Run."
       * whenever the decision carried no blocker - a sentence that tells a
       * producer there is a problem and nothing about which one. The slot's own
       * `note` already explains it and was rendered further down the Recipe
       * panel, so the information existed and simply did not reach the person
       * who had just pressed the button.
       *
       * Found 2026-08-21 on the two-stage lane, where the real answer is
       * "both axes must be multiples of 64, and this shot resolves to 960x544".
       */
      setError(ltxDecision?.blockers[0]?.message ?? ltxBlockedReason);
      return;
    }
    const tier = tierOverride ?? draft.renderQuality;
    if (tierOverride !== undefined && tierOverride !== draft.renderQuality) {
      update("renderQuality", tierOverride);
    }
    setBusy("queueing");
    setError(null);
    setAttemptReceipt(null);
    try {
      /* The still and the clip each have their own seed (2026-12-01): a new clip variation never moves the still's. */
      const seedKey = stage === "keyframe" ? "seed" : "motionSeed";
      const seed = newSeed ? randomSeed() : draft[seedKey];
      if (newSeed) update(seedKey, seed);
      // Persist only explicit edits plus render-time choices. This keeps absent
      // legacy controls absent and still guarantees the queued Run sees the UI.
      const patch = editedDraftPatch(draft, editedKeys.current);
      patch[seedKey] = seed;
      if (tierOverride !== undefined) {
        patch.renderQuality = tier === "inherit" ? null : tier;
      }
      if (boundaryModeOverride !== undefined) {
        patch.boundaryMode = boundaryModeOverride;
      }
      const { shot: base } = await patchShot(project.id, shot.id, patch);
      editedKeys.current.clear();
      onUpdated(base);
      if (stage === "keyframe") {
        const admitted = await renderProjectKeyframe(project.id, shot.id);
        setQueuePos(-1);
        // Server claim preserves the last verified keyframe/clip until this
        // candidate is itself verified. Never run beginStage's legacy erase.
        onUpdated(admitted.shot);
        setExpanded(false);
        return;
      }
      const lane =
        base.method !== "lipsync" &&
        resolveMotionEngine(base.motionEngine, base.durationSeconds) === "ltx"
          ? "ltx-template-reference"
          : undefined;
      const { promptId } = await renderStage(project.id, shot.id, stage, false, lane);
      setQueuePos(-1);
      onUpdated({ ...beginStage(base, stage), promptId });
    } catch (e) {
      if (e instanceof ProjectKeyframeWorkflowPackageRequestError) {
        setAttemptReceipt(
          e.runId && e.receiptPath
            ? { runId: e.runId, receiptPath: e.receiptPath }
            : null,
        );
      }
      setError(e instanceof Error ? e.message : "Failed to start render.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConditionedKeyframe() {
    if (busy || isRendering) return;
    if (!conditionedKeyframeEligibility.eligible) {
      setError(conditionedKeyframeEligibility.blockers[0].message);
      return;
    }
    setBusy("queueing");
    setError(null);
    setAttemptReceipt(null);
    try {
      const patch = editedDraftPatch(draft, editedKeys.current);
      patch.seed = draft.seed;
      const { shot: base } = await patchShot(project.id, shot.id, patch);
      editedKeys.current.clear();
      onUpdated(base);
      const admitted = await renderProjectKeyframeConditioned(project.id, shot.id);
      setQueuePos(-1);
      onUpdated(admitted.shot);
      setConditionedRunId(admitted.runId);
      // Deliberately NOT opening the workbench: a modal that appears the moment
      // a render is admitted is a gate wearing a different hat, and there is
      // nothing to review until the run finishes.
    } catch (e) {
      if (e instanceof ProjectKeyframeWorkflowPackageRequestError) {
        setAttemptReceipt(
          e.runId && e.receiptPath
            ? { runId: e.runId, receiptPath: e.receiptPath }
            : null,
        );
      }
      setError(e instanceof Error ? e.message : "Failed to start conditioned keyframe Run.");
    } finally {
      setBusy(null);
    }
  }

  async function handleFromSketchKeyframe() {
    if (!fromSketchAction) {
      setError("Draw the panel's sketch first; the still is made from it.");
      return;
    }
    setBusy("queueing");
    setError(null);
    setAttemptReceipt(null);
    try {
      const patch = editedDraftPatch(draft, editedKeys.current);
      patch.seed = shot.keyframe ? randomSeed() : draft.seed;
      const { shot: base } = await patchShot(project.id, shot.id, patch);
      editedKeys.current.clear();
      onUpdated(base);
      const admitted = await renderProjectKeyframeFromSketch(project.id, shot.id);
      setQueuePos(-1);
      onUpdated(admitted.shot);
    } catch (e) {
      if (e instanceof ProjectKeyframeWorkflowPackageRequestError) {
        setAttemptReceipt(
          e.runId && e.receiptPath
            ? { runId: e.runId, receiptPath: e.receiptPath }
            : null,
        );
      }
      setError(e instanceof Error ? e.message : "Failed to start the still from this sketch.");
    } finally {
      setBusy(null);
    }
  }

  /**
   * Producer remarks on a rendered take. OPTIONAL — this never gates anything.
   *
   * It replaces the purpose of the old automated QA gate, which scored each 2.3
   * take against a WAN one and, once render batches were paused, had no writer
   * at all — leaving every project frozen on a permanent BLOCK it could not
   * clear. What a producer writes here also lands in the preference ledger.
   */
  async function submitReview(verdict: "keep" | "reshoot" | "undecided") {
    setBusy("review");
    try {
      const res = await fetch(
        `/api/projects/${project.id}/shots/${shot.id}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ verdict, notes: reviewNotes }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Could not save the review.");
      if (data?.shot) onUpdated(data.shot as Shot);
      setReviewOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the review.");
    } finally {
      setBusy(null);
    }
  }

  async function handleApprove() {
    setBusy("saving");
    try {
      onUpdated(await approveShot(project.id, shot, approvalNote));
      setApprovalNote("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to approve.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete() {
    if (
      !(await confirmDialog({
        title: `Delete "${shot.label}"?`,
        body: "This removes the shot and its takes. This cannot be undone.",
        confirmLabel: "Delete shot",
        danger: true,
      }))
    )
      return;
    setBusy("saving");
    try {
      await apiDeleteShot(project.id, shot.id);
      onDeleted(shot.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete.");
      setBusy(null);
    }
  }

  const meta = stageDisplay(shot);
  /*
   * WHICH RECEIPT THE CHIP OPENS. Corrected 2026-08-23.
   *
   * This was `promptId ?? keyframeRunId ?? clipRunId`, and the chip's own title
   * promises "the exact generation receipt". Clip adoption nulls `promptId`
   * (lib/projects/store.ts) and nothing clears `keyframeRunId`, so on any shot
   * that had reached a clip the keyframe run always won -- the producer looking
   * at a finished take opened the receipt for the still it started from.
   *
   * The card shows the clip once there is one, so the receipt has to follow the
   * media on screen. `promptId` still leads: it is the run currently in flight,
   * and while something is rendering that IS the exact receipt.
   */
  const evidenceStage: "clip" | "keyframe" | null =
    shot.promptId ? null : shot.clip && shot.clipRunId ? "clip" : shot.keyframeRunId ? "keyframe" : null;
  const evidenceRunId =
    shot.promptId
    ?? (shot.clip ? shot.clipRunId : null)
    ?? shot.keyframeRunId
    ?? shot.clipRunId
    ?? null;
  const visualAuthority = shotVisualAuthority({
    ...shot,
    boundaryMode: draft.boundaryMode,
  });
  const clipPoster = visualAuthority.openingUsesPreviousFinalFrame ? null : shot.keyframe;
  // ONE RULE: `previousSameSceneShot` in lib/projects/shot-readiness.ts decides
  // which clip "previous" means. It was shared with the Board's frame drawer
  // (#59) until #109 removed the drawer, and stays extracted so the next
  // reader of "previous" cannot write a second answer.
  const previousSameSceneShot = previousSameSceneShotRule(project, shot);
  /*
   * A CONTINUATION SHOT'S KEYFRAME CANNOT CHANGE WHAT THE CLIP OPENS ON.
   *
   * The lane extracts the previous clip's final frame at admission, so a
   * keyframe rendered here is only the planning target. A producer who did not
   * know that spent two renders trying to make the keyframe "pull" the handoff
   * frame, which no number of attempts could do.
   *
   * So the keyframe controls are DISABLED while this shot is set to continue,
   * and the way out is the boundary control directly above them: switch to Fresh
   * cut and the shot opens on its own keyframe again. Disabling rather than
   * hiding, because a hidden button looks like a missing feature -- the producer
   * needs to see that the choice exists and what turns it back on.
   */
  const keyframeIsPlanningOnly = visualAuthority.openingUsesPreviousFinalFrame;
  const keyframeBlockedReason = keyframeIsPlanningOnly
    ? "This shot continues from the previous clip's final frame, so a keyframe here is only a planning target and cannot change what the clip opens on. Choose a hard cut under Boundary before this shot to open on this shot's own keyframe."
    : null;

  /*
   * THE MOTION CARD'S ACTIONS, BY NAME, SO EACH LAYOUT CAN PUT THEM BESIDE WHAT THEY ACT ON (2026-09-27). Laid as one
   * bar between the opening frame and the take, they wrapped to 209-225px and pushed the take (the clip the artist is
   * judging) out of the held column below 1080. On the artist's Motion (the motion room, below) Animate, Stop and Review
   * sit on the screen's own label line with their panels under it, and the reading, Approve, Motion Polish and Delete
   * follow the take. Advanced keeps its one bar under the card. Placement only: the same elements and handlers.
   */
  const qwenReview = conditionedRunId ? (
    <Button
      variant="warm"
      size="sm"
      onClick={() => setShowConditionedWorkbench(true)}
      disabled={!!busy}
      title="Inspect the exact Source, output, receipt, Human Review, and separate adoption boundary"
    >
      🔬 Review Qwen candidate
    </Button>
  ) : null;
  const conditionedNotice = conditionedAction?.role === "primary" ? (
    <div className="w-full rounded-md border border-accent/35 bg-accent/10 px-3 py-2 text-xs text-accent">
      <span className="font-medium">Conditioned Qwen keyframe Candidate available.</span>{" "}
      {/*
        The COUNT is read from the eligibility rather than stated, because it
        is one or two now (#69) and a fixed "one" was already wrong the day
        the two-character Recipe shipped. A caption that miscounts the cast
        is the same defect class as a blocker naming a control that is not
        on screen: the panel knows, and says otherwise.
      */}
      This explicit Experiment binds{" "}
      {conditionedKeyframeEligibility.secondCharacterId ? "two frozen Source Artifacts" : "one frozen Source Artifact"},
      the raw Shot prompt, seed, raster, and a Run-owned output path.
      It does not apply LoRA, pose, location, Canvas assets, prompt
      enhancement, or a hidden refine pass.
    </div>
  ) : null;
  const stopButton = isRendering ? (
    <Button
      variant="danger"
      size="sm"
      onClick={handleStop}
      title="Stop this render"
    >
      ■ Stop render
    </Button>
  ) : null;
  const animateButton = (
    <Button
      variant={shot.clip ? "subtle" : "primary"}
      size="sm"
      onClick={() => {
        // Arm instead of firing, so the producer confirms with a live ETA.
        if (retirementReason) return;
        // The tier pick went with the QUALITY ladder on 2026-08-18.
        setArmFresh(!!shot.clip); // re-animate = a NEW take by default
        setArmClip((v) => !v);
      }}
      disabled={!!busy || isRendering || enhancing || legacyMotionPaused || !!retirementReason}
      title={
        retirementReason ?? (enhancing
          ? "Wait for (or cancel) Motion Polish first"
          : legacyMotionPaused
            ? PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE
            : usesLtxReference
            ? "Review the declared slots, then run the pinned workflow package"
            : "Choose quality + seed, then animate the keyframe into a clip")
      }
    >
      {busy === "queueing" || isRendering ? <Spinner /> : "▶"}
      {/* Named for what it does (owner, 2026-12-01: "an immediately accessible new-variation action"): with a take on
          screen the artist's Motion arms a new seed by default, so it reads as a new variation; Advanced keeps its words. */}
      {referenceOnly ? shot.clip ? "Generate another take" : "Generate video" : shot.clip ? artistMotionOnly ? "New variation" : "Re-animate" : "Animate"}
    </Button>
  );
  const reviewButton = shot.clip ? (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => setReviewOpen((open) => !open)}
      disabled={!!busy}
      title="Leave remarks on this take. Optional, never blocks a render"
    >
      {reviewBadge}
    </Button>
  ) : null;
  /*
   * THE READING, at the moment a producer decides.
   *
   * It sits before the approve/reshoot controls because that is when
   * it changes what they do. Every number here was already recorded
   * on the render; nothing surfaced it, so takes were judged by eye
   * while `identity_anchor` sat unread in sqlite.
   *
   * The verdict comes from `readTake` on the server, which owns the
   * thresholds and the controls they are measured against. This
   * renders what it decided and interprets nothing: face similarity
   * has misread FRAMING six times on this project, which is why
   * composition gates identity rather than sitting beside it.
   */
  const takeReadingBox = takeReading ? (
    <div className={cn(PANEL_2, "w-full px-3 py-2")}>
      <div className="flex items-center gap-2">
        <Badge
          tone={
            takeReading.verdict.level === "good"
              ? "good"
              : takeReading.verdict.level === "bad"
                ? "danger"
                : takeReading.verdict.level === "watch"
                  ? "warm"
                  : "muted"
          }
        >
          {takeReading.verdict.headline}
        </Badge>
      </div>
      <div className="mt-1.5 flex flex-col gap-0.5">
        {takeReading.verdict.lines.map((line) => (
          <div
            key={line.label}
            className="flex flex-wrap items-baseline gap-x-2 text-2xs leading-relaxed"
          >
            <span className="w-20 shrink-0 uppercase tracking-wider text-muted">
              {line.label}
            </span>
            <span className="font-mono text-fg">{line.reading ?? "not measured"}</span>
            <span className="text-muted">{line.because}</span>
          </div>
        ))}
      </div>
    </div>
  ) : null;
  const approval = shot.clip && shot.status !== "approved" ? (
    <div className="flex items-center gap-1.5">
      {/* Optional, never a gate. The receipt has always accepted a note
          and bound it to the output's exact bytes; nothing asked for one,
          so every verdict on record says "approved" and nothing about
          why. The why is the only half that transfers to the next model. */}
      <input
        className={cn(CONTROL_SURFACE, "w-52 px-2 py-1 text-meta")}
        placeholder="What worked / what didn't (optional)"
        value={approvalNote}
        onChange={(event) => setApprovalNote(event.target.value)}
        aria-label="Approval note"
      />
      <Button
        variant="warm"
        size="sm"
        onClick={handleApprove}
        disabled={!!busy || isRendering}
      >
        ✓ Approve
      </Button>
    </div>
  ) : null;
  const notesPanel = reviewOpen && shot.clip ? (
    <div className={cn(PANEL_2, "w-full p-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-fg">Take notes</div>
        <span className="text-2xs text-muted">
          Optional · never blocks a render
        </span>
      </div>
      {reviewIsStale && (
        <p className="mt-1.5 text-meta leading-relaxed text-warm">
          Your last note was written against{" "}
          <span className="font-mono">{shot.review?.clipFilename}</span>, not the
          take showing now. Saving replaces it.
        </p>
      )}
      <Textarea
        rows={3}
        className="mt-2"
        value={reviewNotes}
        onChange={(event) => setReviewNotes(event.target.value)}
        placeholder="What worked, what didn't: motion, identity, pacing, artefacts."
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          onClick={() => void submitReview("keep")}
          disabled={busy === "review"}
        >
          Keep
        </Button>
        <Button
          variant="warm"
          size="sm"
          onClick={() => void submitReview("reshoot")}
          disabled={busy === "review"}
        >
          Reshoot
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void submitReview("undecided")}
          disabled={busy === "review"}
        >
          Undecided
        </Button>
        {shot.review && !reviewIsStale && (
          <span className="text-2xs text-muted">
            last saved {new Date(shot.review.at).toLocaleString()}
          </span>
        )}
      </div>
    </div>
  ) : null;
  const armPanel = armClip && !isRendering ? (
    <div className="w-full rounded-lg border border-accent/30 bg-accent/5 p-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(240px,340px)_1fr] sm:items-start">
        {usesLtxReference ? (
          <div className="rounded-md border border-good/30 bg-good/[0.025] px-3 py-2">
            {!artistMotionOnly && (
            <div className="flex items-center justify-between gap-2">
              <div className="text-2xs font-medium uppercase tracking-wider text-good">
                {LTX_PACKAGE_LABELS[ltxPackageId]} recipe
              </div>
              {/* The pin was persisted and editable everywhere EXCEPT here, so a
                  producer could not reach the one lane that renders a cast shot.
                  Selecting the sheet lane is what relaxes cast, character-authority
                  and location in `projectKeyframePlainEligibility` — without this
                  control that relaxation was unreachable from the UI. */}
              <Select
                aria-label="LTX workflow package"
                size="xs" inline
                value={draft.ltxPackageId ?? ""}
                /*
                  `update`, NOT `setDraft`. Only `update` records the key in
                  `editedKeys`, and every persist path builds its PATCH from
                  `editedDraftPatch(draft, editedKeys.current)` — so a plain
                  setDraft leaves the key out of the body, `persistDraft`
                  early-returns on the empty patch, and the resync effect
                  puts the old value back. The producer picked a Recipe, saw
                  it selected, and rendered the stored one. `ltxPackageId` was
                  already in SHOT_EDIT_FIELDS; the server would have taken it.
                */
                onChange={(event) => chooseLtxPackage(event.target.value || null)}
              >
                <option value="">Project default</option>
                {offeredLtxPackageIds.map((id) => (
                  <option key={id} value={id}>{LTX_PACKAGE_LABELS[id]}</option>
                ))}
              </Select>
            </div>
            )}
            {/* Read from the CONTRACT OF THE SELECTED PACKAGE. Printing 2.3's
                fixed-length take on a 2.5 shot told the producer their duration
                was ignored when it was honoured.

                The label used to be a ternary whose else-arm read "LTX 2.3
                fixed recipe" — unreachable from the moment LTX_PACKAGE_ID
                became a literal, and left behind when its sibling captions
                were removed. It is a lookup now, so a new package names
                itself instead of falling into another lane's caption. */}
            {/* CORRECTED 2026-08-23. This printed `shot.width`x`shot.height`
                -- the CANVAS -- immediately above the button that queues the
                Run. On the default 16:9 project that is 1536x864 while the
                graph renders 960x544, so the panel overstated the linear size
                of every take by 1.6x on the one number that decides how much
                of the start frame LTXVImgToVideoInplace crops.

                `ltxRenderDims` was already in scope and already shown honestly
                by the Render resolution row 900 lines up, so the panel was
                displaying two different sizes for one Run and the wrong one sat
                next to the button. clip-dims.ts records that this exact failure
                -- "the panel had no honest way to show the render size and
                simply printed the canvas instead" -- is why that module was
                split out client-safe. */}
            <p className="mt-1 text-meta leading-relaxed text-muted">
              {ltxRenderDims.width}×{ltxRenderDims.height} · {draft.durationSeconds}s at {shot.fps * (ltxMotionConfigurationForPackage(ltxPackageId)?.temporal2x ? 2 : 1)}fps ·
              joint audio. Rendered from your {shot.width}×{shot.height} canvas. Duration,
              geometry {referenceOnly ? "and the uploaded reference sheet" : "and the keyframe dials above"} are submitted with this Run; the
              sampler ladder is owned by the package.
            </p>
          </div>
        ) : (
          <div className="rounded-md border border-warm/40 bg-warm/5 px-3 py-2 text-meta text-warm">
            {PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Toggle checked={armFresh} onChange={setArmFresh} label="Fresh take (new seed)" />
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              if (legacyMotionPaused) return;
              if (usesLtxReference && !ltxCanQueue) return;
              setArmClip(false);
              // No tier argument: the five-rung QUALITY ladder was deleted
              // 2026-08-18. Every field on it fed WAN, and its own picker
              // rendered a paragraph explaining it changed nothing on LTX.
              void handleRenderStage("clip", armFresh);
            }}
            disabled={
              !!busy || enhancing
              || legacyMotionPaused
              || (usesLtxReference && !ltxCanQueue)
            }
            title={
              legacyMotionPaused
                ? PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE
                : draft.boundaryMode === "extend-previous-clip"
                  ? LTX_EXTENSION_UNAVAILABLE_MESSAGE
                  : usesLtxReference && !ltxCanQueue
                    ? ltxBlockedReason
                    : undefined
            }
          >
            ▶ Start render
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setArmClip(false)}>
            Cancel
          </Button>
          {usesLtxReference && <RenderCostChip medium="clip" lengthSeconds={draft.durationSeconds} />}
        </div>
      </div>
      {usesLtxReference && !ltxCanQueue && (
        <p className="mt-2 rounded-md border border-danger/40 bg-danger/10 px-2 py-1.5 text-2xs text-danger">
          {draft.boundaryMode === "extend-previous-clip"
            ? LTX_EXTENSION_UNAVAILABLE_MESSAGE
            : ltxDecision?.blockers[0]?.message ?? ltxBlockedReason}
        </p>
      )}
      {shot.clip && (
        <p className="mt-2 text-2xs text-muted" data-motion-variation-consequence="">
          {`The current take stays in Clip takes and can be put back; the cut keeps playing it until you update the cut in Edit.${armFresh ? " The new seed is the clip's own: the still and its seed stay as they are." : ""}`}
        </p>
      )}
      {!armFresh && shot.clip && (
        <p className="mt-2 text-2xs text-warm">
          Same seed = the exact same take. Keep “fresh take” on unless you only changed the prompt.
        </p>
      )}
      {violations.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-2xs text-warm">
          {violations.slice(0, 3).map((v) => (
            <li key={v.ruleId}>⚠ {v.reason}</li>
          ))}
        </ul>
      )}
    </div>
  ) : null;
  const polish = !isRendering ? (
    <MotionPolishButton
      project={project}
      shot={shot}
      onUpdated={onUpdated}
      onBusyChange={setEnhancing}
    />
  ) : null;
  const variations = MULTI_PROMPT_RENDERING_ENABLED && shot.prompt.trim() ? (
    <Button
      variant="subtle"
      size="sm"
      onClick={() => setShowVariations(true)}
      disabled={!!busy || isRendering || enhancing}
      title="Generate keyframe options and pick the winner"
    >
      ⧉ Variations
    </Button>
  ) : null;
  const deleteButton = (
    <div className="ml-auto">
      <Button
        variant="ghost"
        size="sm"
        onClick={handleDelete}
        disabled={!!busy || isRendering || enhancing}
        className="text-danger hover:bg-danger/10"
      >
        Delete
      </Button>
    </div>
  );
  /* Animate sits on the screen's own label line, with Stop while a render runs and Review once there is a take. The
     prefill names the Shot by its stored key, NOT `displayNumber`: the Director resolves "Shot N" by that key, and its
     records are keyed so (shot-number.ts). */
  const reviseButton = artistMotionOnly && onAskDirector ? <Button variant="ghost" size="sm" disabled={!!busy}
    title="Start a request to the Director about this shot's motion. It proposes revised words for you to review; nothing is saved or rendered until you press its cards."
    onClick={() => onAskDirector(`Shot ${shot.index}'s motion: `)}>Revise with Director</Button> : null;
  const compareButton = artistMotionOnly && shot.clip ? <Button variant="ghost" size="sm" disabled={clipTakes !== null && clipTakes < 2}
    title={clipTakes !== null && clipTakes < 2 ? "This shot has only one clip so far." : "Show an earlier clip beside this one, the same size. Looking changes nothing."}
    onClick={() => setCompareSignal(value => value + 1)}>Compare takes</Button> : null;
  const lineActions = <span className="ml-auto flex flex-wrap items-center justify-end gap-2 normal-case tracking-normal">{stopButton}{animateButton}{shot.clip ? reviewButton : null}{reviseButton}{compareButton}</span>;

  /*
   * THE PIECES BOTH LAYOUTS SHARE (2026-11-16). Advanced's shot list lays them out as the stacked card it always was;
   * the artist's Motion lays the same pieces out as the motion room below. Each control is written once, here.
   */
  const expandLabel = (
        <button
          onClick={() => setExpanded((v) => !v)}
          className="focusable flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="truncate text-sm font-medium">{shot.label}</span>
          {shot.section && (
            <span className="hidden truncate text-xs text-muted sm:inline">
              · {shot.section}
            </span>
          )}
          <span className="hidden shrink-0 rounded-full border border-line px-1.5 py-0.5 font-mono text-2xs text-muted md:inline" title={`A ${draft.durationSeconds} s take`}>
            {formatTakeSeconds(draft.durationSeconds)} ·{" "}
            {/*
              This printed "S2V" or "WAN" for a stored legacy pin -- a lane badge
              for something with no template, no weights and no worker, sitting
              in the header next to the duration as if it were a live choice.
              A deleted pin now reads as what it is, and the section further down
              explains it. Everything else is the one clip engine there is.
            */}
            {usesLtxReference ? "LTX" : "deleted lane"}
          </span>
          {shot.boundaryMode && (
            <span className="hidden shrink-0 rounded-full border border-line px-1.5 py-0.5 text-2xs text-muted md:inline">
              {boundaryModeLabel(shot.boundaryMode)}
            </span>
          )}
          {/* Where this shot stands, with the refusing policy's own code when it is blocked (#109). */}
          <ShotReadinessDot project={project} shot={shot} />
          {/*
            The 🔗 handoff chip was removed on 2026-08-21.

            It could only ever fire off a LEGACY row: every writer of
            `keyframeSource` in the tree sets "generated" (store.ts:3401, :3555,
            render-result.ts:84), and nothing has written "handoff" or
            "handoff-reground" since. One of its two states also advertised a
            re-ground through Z-Image, a lane deleted the same day.

            Removing the chip loses NO information about a legacy shot.
            `shotOpeningUsesPreviousFinalFrame` reads both handoff values
            directly, so such a shot still gets "Opening source: previous clip
            final frame" in words, and a modern continuation gets it from
            `boundaryMode` through the badge immediately above.

            The `keyframeSource` enum keeps both variants. They are legal in
            three hashed parsers and in the public PATCH validator, so removing a
            variant is the breaking direction. Filed for the single coordinated
            snapshot bump, not for a badge deletion.
          */}
        </button>
  );
  const expandChevron = (
        <button
          onClick={() => setExpanded((v) => !v)}
          className="focusable text-muted hover:text-fg"
          aria-label={expanded ? "Collapse" : "Expand"}
        >
          <span className={cn("inline-block transition-transform", expanded && "rotate-90")}>
            ▶
          </span>
        </button>
  );
  const evidenceLinks = (
    <>
        <a
          href={`/telemetry?shot=${shot.id}`}
          title="Open this shot's telemetry case file"
          className="focusable hidden shrink-0 rounded border border-line px-1.5 py-0.5 text-2xs text-muted hover:text-accent md:inline"
        >
          📈
        </a>
        {evidenceRunId && (
          <a
            href={`/runs/${encodeURIComponent(evidenceRunId)}`}
            title={
              evidenceStage === "clip"
                ? "Open the generation receipt for this take"
                : evidenceStage === "keyframe"
                  ? "Open the generation receipt for this keyframe"
                  : "Open the generation receipt for the run in flight"
            }
            className="focusable hidden shrink-0 rounded border border-line px-1.5 py-0.5 text-2xs text-muted hover:text-accent md:inline"
          >
            receipt
          </a>
        )}
        {attemptReceipt && attemptReceipt.runId !== evidenceRunId && (
          <a
            href={attemptReceipt.receiptPath}
            title="Open the latest project-keyframe attempt receipt; it is not attributed to the current media"
            className="focusable hidden shrink-0 rounded border border-warm/40 px-1.5 py-0.5 text-2xs text-warm hover:text-fg md:inline"
          >
            last attempt
          </a>
        )}
    </>
  );
  const statusBadge = (
    <>
        <Badge tone={meta.tone}>
          {isRendering && <Spinner />}
          {meta.label}
          {isRendering && ` · ${clock}`}
          {shot.status === "queued" && queuePos > 0 && ` · #${queuePos}`}
        </Badge>
        {/*
          * Only a shot that is actually RUNNING is loading a model. Gated on
          * `isRendering` this told a queued shot its VRAM was warming up, while
          * the truth was that some other shot held the card.
          */}
        {isActivelyRendering && elapsed < 90 && (
          <span className="hidden text-meta text-muted lg:inline">
            warming up, loading model into VRAM (first render up to ~3 min)
          </span>
        )}
        {isQueuedNotStarted && (
          <span className="hidden text-meta text-muted lg:inline">
            waiting for the workstation, one heavy job at a time
          </span>
        )}
    </>
  );
  const directionIntent = (
    <>
          {direction && (
            <details className={cn(PANEL_2, "px-3 py-2")}>
              <summary className="focusable cursor-pointer text-xs font-medium text-fg">
                Direction intent · {direction.beats.length} planning beat{direction.beats.length === 1 ? "" : "s"}
                <span className="ml-2 text-2xs font-normal text-accent">
                  {hasSeparatedMotionPrompt
                    ? "Compiled into the exact LTX motion prompt"
                    : "Planning only · not submitted"}
                </span>
              </summary>
              <div className="mt-2 space-y-2 border-t border-line pt-2">
                {direction.beats.map((beat) => (
                  <div key={beat.id} className="text-meta leading-relaxed text-muted">
                    <div className="font-mono text-2xs text-muted">
                      Beat {beat.order} · {Math.round(beat.timing.start * 100)}–{Math.round(beat.timing.end * 100)}%
                    </div>
                    {beat.actionText && <div><span className="text-fg">Action:</span> {beat.actionText}</div>}
                    {beat.cameraText && <div><span className="text-fg">Camera:</span> {beat.cameraText}</div>}
                    {beat.moodText && <div><span className="text-fg">Mood:</span> {beat.moodText}</div>}
                  </div>
                ))}
              </div>
            </details>
          )}
    </>
  );
  const labelFields = (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Shot label">
              <TextInput
                value={draft.label}
                onChange={(e) => update("label", e.target.value)}
                placeholder="Intro Shot"
              />
            </Field>
            <Field label="Section / beat">
              <TextInput
                value={draft.section}
                onChange={(e) => update("section", e.target.value)}
                placeholder="Chorus · vocal entry"
              />
            </Field>
            <Field label="Scene" hint="Group with other shots (shared cast + wardrobe). Moves instantly.">
              <Select
                value={String(shot.sceneNumber ?? 0)}
                disabled={isRendering}
                onChange={(e) => moveToScene(Number(e.target.value))}
              >
                <option value="0">Ungrouped</option>
                {sceneNums.map((n) => (
                  <option key={n} value={n}>Scene {n}</option>
                ))}
                <option value={nextScene}>+ New scene {nextScene}</option>
              </Select>
            </Field>
          </div>
  );
  const energyField = (
    <>
            {/*
              WHAT ENERGY ACTUALLY DOES, said where it is set.
              `trace:controls` (2026-09-21): varying it moves `composeShotPrompt`
              and NOT the clip text. composeShotPrompt feeds the legacy/recovery
              keyframe lane, the VLM critic, the Director's notes and telemetry —
              the sovereign keyframe lanes bind the artist's ACCEPTED still
              direction verbatim, and the clip binds motionPrompt.
              It is deliberately not woven into the bound instruction: §8k
              measured composed additions DOUBLING the defect rate, and AGENTS.md
              forbids hidden prompt text. So this is a planning value, and the
              hint now says so rather than leaving a producer to assume it steers
              the picture.
            */}
            <Field
              label="Energy"
              hint="Planning value. It steers the Director's notes, the critic and telemetry — not the bound instruction, which stays the artist's own words."
            >
              <Select
                value={draft.energy}
                onChange={(e) => update("energy", e.target.value as Shot["energy"])}
              >
                {ENERGY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
    </>
  );
  const durationField = (
            <Field
              label={usesLtxReference ? "Take length (s)" : "Timeline duration (s)"}
              hint={
                usesLtxReference
                  ? draft.durationSeconds > LTX25_UNMEASURED_WARN_SECONDS
                    ? `Rendered, not just planned. ${LTX25_MEASURED_SAFE_SECONDS}s is the longest take measured on this rig and it used 79% of the card, flat with duration, so there is no VRAM reason to expect a wall — past ${LTX25_UNMEASURED_WARN_SECONDS}s is simply unmeasured. ${MAX_SHOT_SECONDS}s is where the model stops telling frames apart.`
                    : "Rendered, not just planned. The graph derives its own frame count from this and the frame rate, so the take is exactly this long."
                  // Every LTX package on this lane declares durationSeconds as a
                  // real slot. The arm removed here said "Timeline metadata only.
                  // The LTX 2.3 lane renders its fixed-length take
                  // regardless." — guarded by a constant `true`, so unreachable,
                  // and untrue of anything the Cockpit can still render.
                  : "Stored timeline metadata remains editable. The WAN lane this shot is pinned to was deleted, so nothing renders from it until the pin is cleared."
              }
            >
              <TextInput
                type="number"
                min={1}
                max={MAX_SHOT_SECONDS}
                step={0.1}
                value={draft.durationSeconds}
                /**
                 * No silent clamp. This used to be
                 * `Math.max(4, Math.min(10, … || 4))`: typing 12 gave you 10 and
                 * typing 2 gave you 4, with no message — the field just showed a
                 * different number than you typed. The bound is now enforced by
                 * validate.ts, which REJECTS with text naming it, and the hint
                 * below says what is actually measured.
                 */
                onChange={(e) => update("durationSeconds", Number(e.target.value))}
              />
            </Field>
  );
  const keyframeDials = (
    <>
            {/*
              The "Render lane" picker lived here. It offered a choice between
              LTX 2.5 and a legacy 2.3 lane — and a chooser is a claim that the
              alternative exists and works. It does not: 2.3 is being removed
              outright, and keeping the selector was the visible face of the
              dual-package design whose shared code paths wedged every 2.5
              render twice over.
            */}
            {usesLtxReference && (
              <>
                {/*
                  ONE RUNG MEANS NO PICKER.
                  With the ladder collapsed, a Select offered "Project default ·
                  Native" and "Native · 960 x 544" — two options with identical
                  effect, and a producer reasonably asks which one they are
                  supposed to choose. A control whose options cannot differ is
                  not a choice, it is a quiz with one answer. Show the fact.
                  The Select returns the moment a second budget is offered.
                */}
                {!artistMotionOnly && (LTX_OFFERED_RENDER_BUDGET_IDS.length < 2 ? (
                  <Field
                    label="Render resolution"
                    hint="The vendor blueprint's own size. One geometry means one qualification surface: identity, VRAM and motion are measured here and nowhere else."
                  >
                    <div className={cn(PANEL_2, "px-3 py-2 text-sm text-fg")}>
                      {ltxRenderDims.width}×{ltxRenderDims.height}
                      <span className="ml-2 text-meta text-muted">
                        from your {shot.width}×{shot.height} canvas
                      </span>
                    </div>
                  </Field>
                ) : (
                <Field
                  label="Render resolution"
                  hint={`Inherits the project setting. This shot renders ${ltxRenderDims.width}×${ltxRenderDims.height}, the canvas aspect scaled into the chosen pixel budget. The budget and the Recipe move together: an upscale budget selects the two-stage Recipe, which samples half of it and upsamples, and a native budget selects the single-stage one.`}
                >
                  <Select
                    value={draft.ltxRenderBudgetId ?? ""}
                    onChange={(e) => {
                      const next = e.target.value === "" ? null : e.target.value;
                      try {
                        const chosen = next && isLtxRenderBudgetId(next) ? LTX_RENDER_BUDGETS[next] : null;
                        const required = ltxPackageForBudget({ budgetTargetPixels: chosen?.targetPixels ?? null, resolvedPackageId: resolveLtxPackageId({ shotPackageId: draft.ltxPackageId, projectPackageId: project.ltxPackageId }) });
                        /* The one size rule admission applies: a size the lane cannot render at this canvas is refused here, unchanged. */
                        const sizeRefusal = chosen ? ltxRenderSizeRefusal({ packageId: required ?? resolveLtxPackageId({ shotPackageId: draft.ltxPackageId, projectPackageId: project.ltxPackageId }), canvas: { width: shot.width, height: shot.height }, targetPixels: chosen.targetPixels }) : null;
                        if (sizeRefusal) throw new Error(sizeRefusal);
                        update("ltxRenderBudgetId", next);
                        if (required) update("ltxPackageId", required);
                        setError(null);
                      } catch (cause) { setError(cause instanceof Error ? cause.message : "This package cannot use that output size."); }
                    }}
                  >
                    <option value="">
                      Project default ·{" "}
                      {LTX_RENDER_BUDGETS[
                        resolveLtxRenderBudget({ projectBudgetId: project.ltxRenderBudgetId }).id
                      ].label}
                    </option>
                    {/*
                      SHOW EVERY BUDGET, AND SAY WHICH RECIPE ONE NEEDS.
                      Two wrong versions preceded this, and the pair is the lesson.
                      First it listed every budget regardless of package, so an
                      Ingredients shot was offered "Upscaled 2x" and got a 409 at
                      admission — a choice the machine could not honour. Then it
                      FILTERED by the selected lane, which was worse: the option
                      vanished until two-stage was already pinned, and the package
                      picker lives in the armed-clip row, ~900 lines and one panel
                      away. A producer could not get there from here.
                      A budget that needs a Recipe now says so in its own label and
                      brings that Recipe with it when chosen. The side effect is
                      declared BEFORE the click, which is the difference between a
                      control that does what it says and one that surprises.
                    */}
                    {LTX_OFFERED_RENDER_BUDGET_IDS
                      .map((id) => LTX_RENDER_BUDGETS[id])
                      .map((b) => {
                        /* Against the lane in force and this shot's canvas (deploy 212, 2026-11-27): a size that cannot
                         * render is marked unavailable, and a lane change is named in the option itself. */
                        const choice = ltxRenderSizeChoice({ budgetId: b.id, resolvedPackageId: resolveLtxPackageId({ shotPackageId: draft.ltxPackageId, projectPackageId: project.ltxPackageId }), canvas: { width: shot.width, height: shot.height } });
                        return (
                          <option key={b.id} value={b.id} disabled={!choice.ok && draft.ltxRenderBudgetId !== b.id} title={choice.ok ? undefined : choice.reason}>
                            {b.label} · {b.example}
                            {b.measured ? "" : " (unmeasured)"}
                            {!choice.ok ? " · unavailable on this lane" : choice.switchesTo ? ` · switches to ${LTX_PACKAGE_LABELS[choice.switchesTo]}` : ""}
                          </option>
                        );
                      })}
                  </Select>
                </Field>
                ))}
                {!referenceOnly && <><Field
                  label="Keyframe hold"
                  hint="How firmly the still governs the take. Higher keeps its composition and identity; lower lets the model move away from it. Blank = 0.7."
                >
                  <TextInput
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    placeholder="0.7"
                    value={draft.ltxKeyframeStrength ?? ""}
                    onChange={(e) =>
                      update(
                        "ltxKeyframeStrength",
                        e.target.value === ""
                          ? null
                          : Math.max(0, Math.min(1, Number(e.target.value))),
                      )
                    }
                  />
                </Field>
                <Field
                  label="Keyframe softening"
                  hint="Compression applied to the still before conditioning. Raise it when a very crisp keyframe makes the take fight itself. Blank = 18."
                >
                  <TextInput
                    type="number"
                    step={1}
                    min={0}
                    max={100}
                    placeholder="18"
                    value={draft.ltxInputCompression ?? ""}
                    onChange={(e) =>
                      update(
                        "ltxInputCompression",
                        e.target.value === ""
                          ? null
                          : Math.max(0, Math.min(100, Math.round(Number(e.target.value)))),
                      )
                    }
                  />
                </Field>
                {/*
                  THE SPEED DIAL, AND WHY ITS HINT IS WORDED LIKE THAT.
                  Only on the Slow Motion Control lane — no other package
                  declares the slot, so the lane drops it and a field here would
                  be a control that cannot move anything.

                  The hint refuses to call the number a multiplier. Measured on
                  a four-cell ladder at one seed (8bn): 1.0 renders like the
                  plain lane, and the response is monotonic but heavily
                  compressed — asking 0.2 (a fifth) delivers about half speed,
                  asking 0.5 delivers about seven tenths. Writing "0.2 = 5x
                  slower" here would be the kind of sentence a green test locks
                  in and a producer plans a cut around.
                */}
                {ltxPackageId === "ltx25-i2v-speed" && (
                  <Field
                    label="Motion speed"
                    hint="Lower is slower. The take keeps its length and plays at normal speed; only the action slows. Measured: 1.0 is real time, and lower values slow it far less than the number suggests (0.2 renders roughly half speed, not a fifth), so treat it as a direction. Do NOT write &quot;slow motion&quot; in the motion words. Blank = 0.2."
                  >
                    <TextInput
                      type="number"
                      step={0.05}
                      min={0.05}
                      max={1}
                      placeholder="0.2"
                      value={draft.ltxSpeed ?? ""}
                      onChange={(e) =>
                        update(
                          "ltxSpeed",
                          e.target.value === ""
                            ? null
                            : Math.max(0.05, Math.min(1, Number(e.target.value))),
                        )
                      }
                    />
                  </Field>
                )}</>}
              </>
            )}
    </>
  );
  const boundaryField = (
    <>
            {/*
              "ANIMATE WITH" IS GONE — it offered one reachable option.

              The select had four: LTX, an "automatic" router, WAN motion and
              WAN S2V lip-sync. The last three sit behind
              `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED`, a hardcoded `false`
              (lib/recovery/authority.ts:58), so the only value a producer could
              ever pick was the LTX one — and picking it wrote
              `motionEngine: "ltx"`, which is what an unpinned shot already
              resolves to.

              Under the design rule this fails plainly: if LTX 2.5 and ComfyUI
              were all we had ever known we would not have built an engine
              selector, because there is one clip engine. WAN is not a
              dependency of LTX 2.5 and never was — it was a second lane the
              cockpit carried while 2.3 could not do long takes.

              This is the fourth control removed today for the same reason, after
              the Signal room switcher, the project sidebar's Character/Location
              tabs and the Caster's tab strip. Nothing checks whether a CHOICE
              still has options once its alternatives die, which is why they all
              survived their own obsolescence.

              STILL PRESENT and deliberately not touched here: the `MotionEngine`
              type ("wan" | "ltx"), `resolveMotionEngine`'s explicit-pin arm, and
              `motionEngine` inside `planningFacts.runtime` in both keyframe
              snapshots. That last one is a HASHED surface — the frozen key set —
              so removing the field is a sized change, not a UI edit. No shot in
              the store carries the field at all today.
            */}
            <Field
              label="Boundary before this shot"
              hint="Producer intent. Previous-final-frame uses the prior same-scene clip as the animation opening authority. True clip extension is disabled until an extension package exists."
            >
              <Select
                value={draft.boundaryMode ?? "default"}
                onChange={(event) => {
                  const value = event.target.value;
                  update(
                    "boundaryMode",
                    value === "default" ? null : value as ShotBoundaryMode,
                  );
                }}
              >
                <option value="default">Plan / project default</option>
                <option value="hard-cut">Hard cut, new opening frame</option>
                {/*
                  "carry motif/framing rhythm" promised a behaviour no code
                  implements. Traced 2026-09-21: the only consumer of the
                  boundary is `shouldUseJourneyHandoff`, which asks
                  `=== "continue-from-last-frame"`, so match-cut and hard-cut
                  choose the SAME opening frame and nothing downstream separates
                  them. `npm run trace:controls` now reports the pair.

                  Kept, not deleted: the distinction is real editorial intent the
                  producer wants recorded, it rides in the scene-builder's
                  transitionIntent vocabulary, and the field hint already says
                  "Producer intent". Only the promise is gone.
                */}
                <option value="match-cut">Match cut · a note for the edit, same opening frame as a hard cut</option>
                <option value="continue-from-last-frame" disabled={referenceOnly}>Use previous final frame, animate from prior clip ending</option>
                <option value="extend-previous-clip" disabled>
                  Extend previous clip (unavailable until an extension package exists)
                </option>
              </Select>
            </Field>
            {draft.boundaryMode === "extend-previous-clip" && (
              <div className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-meta leading-relaxed text-danger">
                {LTX_EXTENSION_UNAVAILABLE_MESSAGE}
              </div>
            )}
    </>
  );
  const scenePresets = (
    <>
              {/*
                SCENE PRESETS — a starting pair of prompts, then they disappear.
                Nothing is stored: the producer edits what was written and from
                that moment the text is theirs. A preset that stayed attached
                would be a second owner of a prompt that already has one.

                Both boxes are filled, because a preset knows which of its parts
                describes the START FRAME and which describes the CLIP — the
                vendor's own "Key Elements" grouping. Writing one box would put
                framing and atmosphere into clip text, which is the defect the
                guide compiler was just fixed for.

                Only presets legal for this piece are offered: one that needs a
                person is not shown on a piece that holds none, because
                `assertProjectAllowsCast` would refuse the shot it describes.
              */}
              {!artistMotionOnly && <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-2xs uppercase tracking-[0.14em] text-muted">Scene preset</span>
                {offerableScenePresets(projectCastPolicy(project)).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={`${preset.summary} · ${preset.takeSeconds}s · ${preset.locksIdentity ? "holds the face" : "face is small at this framing"}`}
                    onClick={() => {
                      const drafted = scenePresetDraft(preset);
                      update("prompt", drafted.keyframePrompt);
                      update(
                        hasSeparatedMotionPrompt ? "motionPrompt" : "prompt",
                        hasSeparatedMotionPrompt
                          ? drafted.motionPrompt
                          : `${drafted.keyframePrompt} ${drafted.motionPrompt}`,
                      );
                      update("durationSeconds", drafted.takeSeconds);
                    }}
                    className={cn(CONTROL_SURFACE, "focusable px-2 py-1 text-meta text-fg transition-colors hover:border-accent hover:bg-accent/10")}
                  >
                    {preset.label}
                    <span className={`ml-1 text-3xs ${preset.locksIdentity ? "text-good" : "text-warm"}`}>
                      {preset.locksIdentity ? "holds face" : "face small"}
                    </span>
                  </button>
                ))}
              </div>}
    </>
  );
  const methodPicker = (
    <>
              {(artistMotionOnly || retirementReason) && <LtxMotionCapabilities packageId={draft.ltxPackageId} budgetId={draft.ltxRenderBudgetId} projectPackageId={project.ltxPackageId} projectBudgetId={project.ltxRenderBudgetId} canvas={{ width: shot.width, height: shot.height }} offered={ltxMotionCapabilities} disabled={!!busy || isRendering} onChange={change => { update("ltxPackageId", change.ltxPackageId); update("ltxRenderBudgetId", change.ltxRenderBudgetId); }} />}
    </>
  );
  const voiceLine = (
    <>
              {/* A line needs the audio-to-video lane, so it is offered where that lane runs; a shot that already has one can always take it off. */}
              {(ltxMotionCapabilities?.includes("audio-to-video") || shot.voiceLine) && (
                <ShotVoiceLine
                  project={project}
                  shot={shot}
                  disabled={!!busy || isRendering}
                  onUpdated={(next, nextProject) => { onUpdated(next); onProjectUpdated(nextProject); }}
                />
              )}
    </>
  );
  const referenceSheet = (
    <>
              {/*
                * The sheet lane's input. NOT required and NOT read by the render:
                * audited 2026-09-19, `render-stage-server.ts:598` recomposites its
                * own sheet from the cast and never reads the stored one, while
                * `ingredients-plan.ts:253` puts the STORED sheet's panel labels in
                * the prompt. Attaching one is offered; believing it steers the clip
                * is the trap. Gated on "this shot uses a
                * sheet" -- not on the retired package, which is what the
                * 2026-09-08 retirement left here and why `ltx25-ingredients`
                * could never receive a sheet from the UI. A retired shot still
                * renders, read-only, so its preserved input stays inspectable.
                */}
              {(referenceOnly || usesReferenceSheet) && <IngredientsReferenceSheet
                key={shot.id}
                projectId={project.id}
                shot={shot}
                readOnly={referenceOnly}
                disabled={!!busy || isRendering}
                hasUnsavedSettings={dirty}
                onUpdated={onUpdated}
                onBusyChange={(active) => setBusy(active ? "saving" : null)}
              />}
    </>
  );
  const configurationPanelPart = (part: "all" | "words" | "run") => (
              <LtxShotConfigurationPanel
                part={part}
                guidedBoardSeed={guidedBoardSeed}
                /* A camera verdict was measured on a particular being and governs
                 * nobody else, so the panel is told who is actually in this shot. */
                castNames={(shot.castMemberIds ?? [])
                  .map((id) => project.castDescriptors?.[id]?.name)
                  .filter((name): name is string => typeof name === "string" && name.length > 0)}
                hideKeyframeAuthoring={artistMotionOnly}
                referenceOnly={referenceOnly}
                configuration={ltxConfiguration}
                violations={violations}
                showLint={showLint}
                onToggleLint={() => setShowLint((value) => !value)}
                onPromptChange={(value) => update(hasSeparatedMotionPrompt ? "motionPrompt" : "prompt", value)}
                /*
                 * Computed from the DRAFT, not from `shot`, so it appears while
                 * the producer is typing the name rather than after they save
                 * and render it. Only on a separated shot: where one field
                 * serves both stages, the name in it is doing keyframe duty and
                 * is correct.
                 */
                motionPromptNameWarning={
                  hasSeparatedMotionPrompt && !referenceOnly
                    ? motionPromptNameLeak(project, { ...shot, motionPrompt: draft.motionPrompt })?.message ?? null
                    : null
                }
                /*
                 * From the DRAFT, same as the warning above: these have to reach
                 * the producer while the sentence is being typed, not after the
                 * render proves them. AGENTS.md carried the negation rule for a
                 * whole morning and the session that wrote it then wrote two
                 * negations into a shot plan that afternoon (MEASURED_REFERENCE
                 * 8ad) -- knowing a rule does not stop the sentence.
                 *
                 * WHICH RULE SET DEPENDS ON WHAT THIS FIELD IS, the same
                 * asymmetry motion-prompt-policy.ts documents for names: on a
                 * separated shot it is the clip text and wants the motion rules
                 * (a tripod gets drawn, breathing gets rendered); where one
                 * field serves both stages it is KEYFRAME text and wants the
                 * composition rules instead.
                 */
                promptAdvisories={applyAdvisories(
                  draft.motionPrompt,
                  hasSeparatedMotionPrompt ? MOTION_PROMPT_RULES : COMPOSITION_RULES,
                )}
                // Always `prompt`: on a separated shot that field IS the keyframe
                // text, while the clip lane submits `motionPrompt`.
                onKeyframePromptChange={(value) => update("prompt", value)}
                /* The configuration panel's seed is the clip's (2026-12-01), never the still's. */
                onSeedChange={(value) => update("motionSeed", value)}
                onRerollSeed={() => update("motionSeed", randomSeed())}
                negativeIsProjectDefault={draft.useProjectNegative}
                negativeFightsCast={negativeFightsCast}
                onNegativePromptChange={(value) => update("negativeOverride", value)}
                // Unticking seeds the override with the inherited text rather
                // than an empty box: a producer wants to EDIT the project
                // negative for this shot, and starting from blank silently
                // drops every exclusion the project had.
                onUseProjectNegativeChange={(useProjectNegative) => {
                  if (!useProjectNegative && !draft.negativeOverride.trim()) {
                    update("negativeOverride", resolveNegative(project.negativePreset, project.customNegative));
                  }
                  update("useProjectNegative", useProjectNegative);
                }}
                projectId={project.id}
                shotId={shot.id}
                exactPrompt={exactLtxPrompt}
                keyframePrompt={draft.prompt}
                separatedPromptStages={hasSeparatedMotionPrompt}
                sceneBuilderAuthored={!!shot.sceneBuilderProvenance}
                referenceSheetLane={ltxPackageUsesReferenceSheet(ltxPackageId)}
                keyframe={shot.keyframe ?? null}
                hasUnsavedDraft={dirty}
                sourceRevisionKey={JSON.stringify([shot.updatedAt, draft, shot.keyframe ?? null])}
                onGuidedPromptAccepted={handleGuidedPromptAccepted}
              />
  );
  const configurationPanel = configurationPanelPart("all");
  const ltxBlockers = (
    <>
              {(ltxDecision?.blockers.length ?? 0) > 0 && (
                <div className="rounded-md border border-danger/40 bg-danger/10 px-3 py-3">
                  <div className="text-xs font-medium text-danger">
                    LTX refused persisted managed settings
                  </div>
                  <p className="mt-1 text-meta leading-relaxed text-muted">
                    These settings are not Declared Slots. They stay out of the graph and must be
                    cleared explicitly before this shot can use the public-alpha LTX lane.
                  </p>
                  <ul className="mt-2 space-y-2 text-meta text-muted">
                    {ltxDecision!.blockers.map((blocker) => (
                      <li key={blocker.field} className={cn(PANEL_2, "px-2 py-1.5")}>
                        <span className="font-medium text-danger">{blocker.field}</span>: {blocker.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
    </>
  );
  const deletedEngine = (
            /*
              The reachable arm for a shot pinned to the deleted second engine.
              The 137-line `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED` branch that used
              to sit above it was removed on 2026-08-21: the flag is a hardcoded
              false (lib/recovery/authority.ts), so those WAN and lip-sync
              controls could not be reached, and the shot they configured could
              not render.

              The copy here was wrong too. It told the producer to "choose
              Sovereign LTX above and save", naming the Animate-with select that
              was deleted for offering one reachable option. Following that
              instruction was impossible.
            */
            <section className="rounded-lg border border-warm/40 bg-warm/5 p-3">
              <div className="text-xs font-medium text-warm">This shot is pinned to a deleted engine</div>
              <p className="mt-1 text-meta leading-relaxed text-muted">
                {PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE} Every prior take stays readable and
                the stored settings are untouched, but the graph this shot asks for is not in the
                tree, so it cannot render and nothing here will change that. Add a new shot for
                the same beat and copy the prompts across.
              </p>
            </section>
  );
  const shotMetadata = (
          <div className="flex items-center gap-2 text-meta text-muted">
            <span className="font-mono">
              {shot.width}×{shot.height} · {shot.fps}fps
            </span>
            <span>Shot/timeline metadata; inspect Workflow Configuration for submitted values.</span>
          </div>
  );
  const saveBar = (
    <>
          {dirty && (
            <div className="flex items-center gap-2">
              <Button variant="subtle" size="sm" onClick={handleSave} disabled={!!busy}>
                {busy === "saving" ? <Spinner /> : null}
                Save changes
              </Button>
              <span className="text-meta text-warm">Unsaved edits</span>
            </div>
          )}
    </>
  );
  const continuationNotice = (
    <>
          {visualAuthority.openingUsesPreviousFinalFrame && (
            <div className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-xs text-accent">
              <p>
                <span className="font-semibold">Opening frame authority: previous clip final frame.</span>{" "}
                This shot is a continuation take, so its generated keyframe is not the submitted opening image.
              </p>
              <p className="mt-1 text-accent/80">
                {visualAuthority.openingSourceLabel}. The generated keyframe below is the planning
                target for where this shot ends up; generating one is optional and does not change
                what the clip opens on.
              </p>
              {/*
                * SHOW THE FRAME THE CLIP WILL ACTUALLY OPEN ON.
                *
                * The panel used to say "previous clip final frame" and then
                * display this shot's own keyframe, which is the one image that
                * is NOT the opening. A producer reasonably read that as the
                * handoff having failed, re-rendered the keyframe to try to make
                * it "pull" the frame, and got the same screen.
                *
                * This is a PREVIEW, not an artifact. The lane re-extracts the
                * real frame at admission on every attempt, deliberately, so it
                * cannot become a stale drift anchor -- copying it into
                * `shot.keyframe` would both freeze it and overwrite the planning
                * target. Seeking the previous clip to its end costs nothing and
                * shows the truth.
                */}
              {previousSameSceneShot?.clip && (
                <div className="mt-2">
                  <div className="mb-1 text-2xs uppercase tracking-wider text-accent/70">
                    Opens on this frame
                  </div>
                  <video
                    src={viewUrl(previousSameSceneShot.clip)}
                    muted
                    playsInline
                    preload="metadata"
                    className="max-h-40 rounded border border-accent/30 bg-black"
                    onLoadedMetadata={(event) => {
                      const video = event.currentTarget;
                      if (Number.isFinite(video.duration) && video.duration > 0) {
                        // A hair before the end: seeking exactly to duration can
                        // land past the last decodable frame and paint nothing.
                        video.currentTime = Math.max(0, video.duration - 0.05);
                      }
                    }}
                  />
                </div>
              )}
            </div>
          )}
    </>
  );
  const enhancedToggle = (
    <>
                  {!isRendering && shot.clip && shot.enhancedClip && (
                    <span className="flex items-center gap-1">
                      <Button variant="chip" size="xs" selected={!showEnhanced} onClick={() => setShowEnhanced(false)}>
                        raw 24fps
                      </Button>
                      <Button variant="chip" size="xs" selected={showEnhanced} onClick={() => setShowEnhanced(true)}>
                        ✨ polished {shot.enhancedClip.fps}fps preview
                      </Button>
                    </span>
                  )}
    </>
  );
  const ambienceToggle = (
    <>
                      {project.song && (
                        /*
                         * The per-shot opt-in from #18: with a song attached the
                         * clip's own joint audio is dropped unless the producer
                         * keeps it here, in which case it is mixed under the song
                         * at the song's level and ducked by it. Never automatic.
                         */
                        <label className="flex cursor-pointer items-center gap-2 pt-1 text-meta text-muted">
                          <input
                            type="checkbox"
                            className="focusable"
                            checked={shot.keepAmbience === true}
                            disabled={enhancing}
                            onChange={async (e) => {
                              const keepAmbience = e.target.checked;
                              onUpdated((await patchShot(project.id, shot.id, { keepAmbience })).shot);
                            }}
                          />
                          Keep this clip's own audio under the song
                        </label>
                      )}
    </>
  );
  const pastTakesRow = (
    <>
                {!isRendering && (shot.takes?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-2xs uppercase tracking-wider text-muted">
                      past takes
                    </span>
                    {(shot.takes ?? [])
                      .slice(-4)
                      .reverse()
                      .map((t) => (
                        <button
                          key={t.clip.filename + t.createdAt}
                          type="button"
                          onClick={() => restoreTake(t)}
                          disabled={enhancing}
                          title={`${t.clip.filename}: restore this take (the current clip moves into past takes)`}
                          className="focusable rounded-full border border-line px-2 py-0.5 text-2xs text-muted hover:border-accent/50 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          ↺ {new Date(t.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </button>
                      ))}
                    {(shot.takes?.length ?? 0) > 4 && (
                      <span className="text-2xs text-muted">+{(shot.takes?.length ?? 0) - 4} older</span>
                    )}
                  </div>
                )}
    </>
  );
  const clipEffects = (
    <>
                {!isRendering && (
                  <ShotClipEffects projectId={project.id} shot={shot} disabled={enhancing} onShotUpdated={onUpdated} />
                )}
    </>
  );
  const overlays = (
    <>
      {showConditionedWorkbench && conditionedRunId && (
        <ProjectKeyframeConditionedWorkbench
          projectId={project.id}
          shotId={shot.id}
          runId={conditionedRunId}
          // The panel is the only side that can answer this: the run-output
          // projection reads the evidence ledger, never current Shot state.
          keyframeIsCurrent={!!shot.keyframe && shot.keyframeRunId === conditionedRunId}
          onClose={() => setShowConditionedWorkbench(false)}
          onAdopted={(adopted) => {
            onUpdated(adopted);
            setExpanded(true);
          }}
        />
      )}

      {MULTI_PROMPT_RENDERING_ENABLED && showVariations && (
        <VariationsModal
          project={project}
          shot={shot}
          onPicked={onUpdated}
          onClose={() => setShowVariations(false)}
        />
      )}
    </>
  );

  /*
   * THE MOTION ROOM (2026-11-16, the owner: "make this … thing cutting edge"). The take leads, large on its screen
   * and held in view from xl; before there is a take the opening still is on the screen and Animate sits on its label
   * line. The direction beside it is three numbered steps, what guides it, the exact instruction, then render, and
   * hiding the direction (the shot bar's chevron) gives the screen the whole width. Placement only: every control
   * below is one of the pieces above or the card's own action, with the same handler.
   */
  if (artistMotionOnly) {
    const aspect = shot.width > 0 && shot.height > 0 ? shot.width / shot.height : 16 / 9;
    const take = shot.clip ? (shot.enhancedClip && showEnhanced ? shot.enhancedClip.ref : shot.clip) : null;
    const clipBusy = isRendering && shot.stage === "clip";
    const keyframeBusy = isRendering && shot.stage === "keyframe";
    const hasOpening = Boolean(shot.keyframe) || opensFromHandoff || referenceOnly;
    const words = exactLtxPrompt.trim();
    const nextAction = isRendering ? clipBusy ? isQueuedNotStarted ? "Take queued: waiting for the workstation, one heavy job at a time." : "Animating the take now." : "The opening still is being drawn."
      : !hasOpening ? "Next: create or upload the opening still in Still."
      : !words ? "Next: write what happens in the clip, on The words tab."
      : dirty ? "Unsaved edits: Animate saves them first, or press Save changes."
      : !shot.clip ? "Next: press Animate to make the first take."
      : shot.status !== "approved" ? "Watch the take: approve it, leave a review, or re-animate."
      : "Kept. Re-animate for another take, or carry on to Edit.";
    const screen = clipBusy && isQueuedNotStarted ? <WaitingForWorkstation label="Take queued" aspect={aspect} onStop={handleStop} />
      : clipBusy && isActivelyRendering ? <RenderProgress key={shot.promptId} label={shot.method === "lipsync" ? "Animating · lip-sync take" : resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx" ? "Animating · LTX cinematic take" : "Animating · motion take"} onStop={handleStop} aspect={aspect} />
      : keyframeBusy && isQueuedNotStarted ? <WaitingForWorkstation label="Keyframe queued" aspect={aspect} onStop={handleStop} />
      : keyframeBusy && isActivelyRendering ? <RenderProgress key={shot.promptId} label="Rendering keyframe" onStop={handleStop} aspect={aspect} />
      : (() => {
        const playing = (
          <ProductionScreen number={displayNumber} label={shot.label} state={shotProductionState(shot)} aspect={aspect}>
            {take ? <video key={viewUrl(take)} src={viewUrl(take)} poster={clipPoster ? viewUrl(clipPoster) : undefined} controls loop playsInline preload="metadata" className="absolute inset-0 h-full w-full bg-black object-contain" />
              : shot.keyframe ? <img data-zoom src={viewUrl(shot.keyframe)} alt="keyframe" width={shot.width} height={shot.height} className="absolute inset-0 h-full w-full cursor-zoom-in object-contain" />
              : <div className="absolute inset-0 grid place-items-center bg-radial from-panel-2 to-black p-6 text-center"><div>{opensFromHandoff ? <p className="text-sm text-muted">This take opens on the previous shot's final frame.</p> : <><p className="text-lg font-semibold tracking-tight text-fg">No opening still yet</p><p className="mt-1 text-sm text-muted">Create or upload the opening image in Still before animating.</p></>}</div></div>}
          </ProductionScreen>
        );
        /* The take beside the still it was animated from, at one size (owner, 2026-11-19: "we need to see the still shot
           that was created verse what was animated"); it had been a 56-pixel thumbnail under the take. The take leads. */
        return take && shot.keyframe ? <div data-still-clip-pair="" className="grid min-w-0 gap-3 xl:grid-cols-2">
          {playing}
          <figure className="m-0 min-w-0 space-y-1.5">
            <div className="relative overflow-hidden rounded-2xl bg-black ring-1 ring-line-strong/50" style={{ aspectRatio: `${aspect}` }}>
              <img data-zoom src={viewUrl(shot.keyframe)} alt="keyframe" width={shot.width} height={shot.height} className="absolute inset-0 h-full w-full cursor-zoom-in object-contain" />
            </div>
            <figcaption className="text-meta text-muted"><span className="font-semibold text-fg">The still</span> · the picture this take was animated from</figcaption>
          </figure>
        </div> : playing;
      })();
    return (
      <div data-motion-room="" className="min-w-0 space-y-4">
        <div data-shot-bar="" className={cn(panelSurface(2, shot.status === "approved" ? "good" : "default"), "flex min-w-0 items-center gap-2 px-3 py-2")}>
          {expandLabel}
          {evidenceLinks}
          {statusBadge}
          {expandChevron}
        </div>
        <div className={cn("grid min-w-0 gap-6", expanded && "xl:grid-cols-[minmax(0,1.35fr)_minmax(22rem,1fr)] xl:items-start")}>
          <div data-motion-viewer="" className={cn("min-w-0 space-y-3", STICKY_MEDIA)}>
            <div className="flex min-h-[24px] flex-wrap items-center justify-between gap-2">
              <SectionLabel as="span">{shot.clip || clipBusy ? "Take" : referenceOnly ? "Existing still (not used)" : visualAuthority.keyframeRoleLabel}</SectionLabel>
              {hasOpening ? lineActions : stopButton}
            </div>
            {armPanel}
            {notesPanel}
            {screen}
            <p data-next-action="" className={cn(PANEL_2, "flex items-center gap-2 px-3 py-2 text-sm", isRendering ? "text-accent" : "text-fg")}>{isRendering ? <LiveDot /> : <span aria-hidden className="text-accent">▸</span>}{nextAction}</p>
            {!isRendering && shot.clip && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                {enhancedToggle}
                {ambienceToggle}
                {take && <a href={viewUrl(take)} download={take.filename} title={take.filename} className="ml-auto min-w-0 truncate text-meta text-accent hover:underline">Download take · {shortenUuids(take.filename)}</a>}
                {/* P11: an explicit, manual archive of this clip's exact bytes; the Riemann workbench copies, never moves. */}
                <a href={studioArchiveHref({ kind: "shot-clip", projectId: project.id, shotId: shot.id, runId: null })} data-zre-archive="shot-clip" title="Open the Riemann Exports workbench with this clip chosen. Nothing is copied or queued until you press there; the clip is never moved or changed." className="shrink-0 text-meta text-accent hover:underline">Archive with ZRE…</a>
              </div>
            )}
            {/* THE TAKE STACK (P4): every clip this shot has had, read from its Runs, where restoring one goes through
                restore-take. The screen above holds Stop, so the stack does not offer a second. */}
            <ShotTakeStack project={project} shot={shot} lens="motion" onShotUpdated={onUpdated} offerStop={false} compareSignal={compareSignal} onFinishedCount={setClipTakes} />
            {shot.clip && clipEffects}
            {shot.keyframe && (
              <div className="flex min-w-0 items-center gap-3">
                {!take && clipBusy && <img data-zoom src={viewUrl(shot.keyframe)} alt="keyframe" width={shot.width} height={shot.height} className="h-14 w-auto shrink-0 cursor-zoom-in rounded-md bg-black ring-1 ring-line" />}
                <div className="min-w-0 flex-1 text-meta text-muted">
                  <p className="text-2xs font-semibold uppercase tracking-wider">
                    {take || clipBusy ? referenceOnly ? "Existing still (not used)" : visualAuthority.keyframeRoleLabel : "Opening still file"}
                    {visualAuthority.openingUsesPreviousFinalFrame && <span title={visualAuthority.keyframeHelp} className="ml-2 normal-case tracking-normal text-accent">not clip opening</span>}
                  </p>
                  <p className="flex min-w-0 items-center gap-2"><span className="min-w-0 truncate font-mono" title={shot.keyframe.filename}>{shortenUuids(shot.keyframe.filename)}</span><a href={viewUrl(shot.keyframe)} download={shot.keyframe.filename} className="shrink-0 text-accent hover:underline">download</a><a href={studioArchiveHref({ kind: "shot-still", projectId: project.id, shotId: shot.id, runId: null })} data-zre-archive="shot-still" title="Open the Riemann Exports workbench with this still chosen. Nothing is copied or queued until you press there; the still is never moved or changed." className="shrink-0 text-accent hover:underline">Archive with ZRE…</a></p>
                </div>
              </div>
            )}
            {continuationNotice}
            {shot.stage === "failed" && shot.error && <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{shot.error}</p>}
            {error && (
              <div className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                <p>{error}</p>
                {attemptReceipt && <a href={attemptReceipt.receiptPath} className="mt-1 inline-block font-medium text-accent hover:underline">Inspect failed attempt receipt</a>}
              </div>
            )}
            <div data-take-actions="" className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              {qwenReview}
              {conditionedNotice}
              {takeReadingBox}
              {approval}
              {polish}
              {variations}
              {deleteButton}
            </div>
          </div>
          {expanded && (
            <Panel as="section" aria-label="Next take direction" data-motion-composer="" className="min-w-0 overflow-hidden">
              <div className="border-b border-line bg-linear-to-r from-accent/10 via-transparent to-transparent p-4 sm:p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Heading as="h2">Make the next take yours</Heading>
                  {isRendering && <span className="inline-flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-accent"><LiveDot /> {meta.label}</span>}
                </div>
                <p className="mt-1 text-xs text-muted">{hasOpening
                  ? "Change what happens, how it moves or any setting, one tab at a time. Nothing renders until you press Animate."
                  : "Create or upload the opening still in Still first; then change anything here and press Animate."}</p>
                {/* ONE TAB AT A TIME (owner, 2026-12-07): the three numbered steps were one long form. Each tab says what it
                    holds; every panel stays mounted (hidden), so a draft and its words box survive a tab change. */}
                <div role="tablist" aria-label="What to change in the next take" className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
                  {MOTION_TABS.map((tab, index) => {
                    const selected = motionTab === tab.id;
                    return <button key={tab.id} type="button" role="tab" id={`motion-tab-${shot.id}-${tab.id}`} aria-selected={selected}
                      aria-controls={`motion-panel-${shot.id}-${tab.id}`} data-motion-tab={tab.id} onClick={() => setMotionTab(tab.id)}
                      className={cn("focusable min-w-0 rounded-lg border px-3 py-2 text-left transition-colors",
                        selected ? "border-accent/60 bg-accent/15 shadow-[0_0_18px_-8px_var(--color-accent)]" : "border-line bg-bg/40 hover:border-accent/40")}>
                      <span className={cn("block text-sm font-semibold", selected ? "text-fg" : "text-muted")}>{index + 1} · {tab.title}</span>
                      <span className="mt-0.5 block text-2xs leading-snug text-muted">{tab.blurb}</span>
                    </button>;
                  })}
                </div>
              </div>
              <div className="p-4 sm:p-5">
                {usesLtxReference && ltxBlockers}
                <div role="tabpanel" id={`motion-panel-${shot.id}-words`} aria-labelledby={`motion-tab-${shot.id}-words`} hidden={motionTab !== "words"} className="space-y-4">
                  {usesLtxReference ? configurationPanelPart("words") : deletedEngine}
                </div>
                <div role="tabpanel" id={`motion-panel-${shot.id}-movement`} aria-labelledby={`motion-tab-${shot.id}-movement`} hidden={motionTab !== "movement"} className="space-y-4">
                  {usesLtxReference ? (
                    <>
                      {methodPicker}
                      <div className="grid gap-3 sm:grid-cols-2">
                        {durationField}
                        {boundaryField}
                      </div>
                      {voiceLine}
                      {referenceSheet}
                    </>
                  ) : deletedEngine}
                </div>
                <div role="tabpanel" id={`motion-panel-${shot.id}-shot`} aria-labelledby={`motion-tab-${shot.id}-shot`} hidden={motionTab !== "shot"} className="space-y-4">
                  {shot.film && <FilmShotScript film={shot.film} names={project.castDescriptors} />}
                  {directionIntent}
                  {labelFields}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {energyField}
                    {keyframeDials}
                  </div>
                  {shotMetadata}
                </div>
                <div role="tabpanel" id={`motion-panel-${shot.id}-run`} aria-labelledby={`motion-tab-${shot.id}-run`} hidden={motionTab !== "run"} className="space-y-4">
                  {usesLtxReference ? configurationPanelPart("run") : deletedEngine}
                </div>
              </div>
              {/* Saving is never in a tab: whichever tab is open, the edits and their Save are here. */}
              <div data-motion-save="" className="flex min-w-0 flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
                {saveBar}
                {!dirty && <p className="text-xs text-muted">No unsaved edits. Animate, beside the picture, starts the take and saves edits first.</p>}
              </div>
            </Panel>
          )}
        </div>
        {overlays}
      </div>
    );
  }

  return (
    <div
      className={cn(
        PANEL_1, "transition-colors",
        shot.status === "approved" ? "border-good/40" : "border-line",
      )}
    >
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3">
        <span className={cn(WELL, "grid size-8 shrink-0 place-items-center font-mono text-xs text-muted")}>
          {shotNumberLabel(displayNumber)}
        </span>
        {(shot.keyframe || (shot.clip && visualAuthority.openingUsesPreviousFinalFrame)) && (
          <div
            className="relative h-9 w-16 shrink-0 overflow-hidden rounded border border-line bg-black"
            title={
              visualAuthority.openingUsesPreviousFinalFrame
                ? "Continuation take: the clip opens from the previous shot’s final frame; the generated keyframe is only the planning target."
                : "Generated keyframe"
            }
          >
            {shot.clip && visualAuthority.openingUsesPreviousFinalFrame ? (
              <video
                src={viewUrl(shot.clip)}
                muted
                playsInline
                preload="metadata"
                className="h-full w-full object-cover opacity-90"
              />
            ) : shot.keyframe ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={viewUrl(shot.keyframe)}
                alt=""
                className="h-full w-full object-cover opacity-90"
              />
            ) : null}
            {visualAuthority.openingUsesPreviousFinalFrame && (
              <span className="absolute bottom-0 left-0 right-0 bg-black/70 px-1 py-0.5 text-center text-[8px] uppercase tracking-wider text-accent">
                clip start
              </span>
            )}
          </div>
        )}
        {expandLabel}
        {evidenceLinks}
        {statusBadge}
        {expandChevron}
      </div>

      <div>
      {/* Body */}
      {expanded && (
        <div className="space-y-4 border-t border-line px-4 py-4">
          {shot.film && <FilmShotScript film={shot.film} names={project.castDescriptors} />}
          {directionIntent}
          {/* Cast — per-shot characters / location / items (Phase 1). First block so a
              shot's who/where/what is visible + 1-2-click editable the moment you open it. */}
          {!artistMotionOnly && <div>
            <div className="mb-1.5 text-2xs font-medium uppercase tracking-wider text-muted">Cast</div>
            <CastStrip
              project={project}
              shot={shot}
              onShotChange={onUpdated}
              onProjectChange={onProjectUpdated}
            />
          </div>}
          {labelFields}

          <div>
            <div className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted">
              Shot plan &amp; timeline
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
            {energyField}
            {durationField}
            {keyframeDials}
            {boundaryField}
            </div>
          </div>

          {usesLtxReference ? (
            <>
              {scenePresets}
              {methodPicker}
              {voiceLine}
              {referenceSheet}
              {configurationPanel}
              {ltxBlockers}
            </>
          ) : deletedEngine}

          {shotMetadata}

          {saveBar}
        </div>
      )}

      {/* Preview: keyframe + clip. While a stage renders, its
          slot becomes a live telemetry panel (sampler %, passes, GPU stats). */}
      {(shot.keyframe || shot.clip || isRendering || shot.stage === "failed" || error) && (
        <div className="space-y-3 border-t border-line px-4 py-4">
          {continuationNotice}
          <div className="grid gap-3 sm:grid-cols-2">
            {(shot.keyframe || (isRendering && shot.stage === "keyframe")) && (
              <div className="space-y-1">
                <div className="flex min-h-[24px] items-center justify-between gap-2 text-meta font-medium uppercase tracking-wider text-muted">
                  <span>{referenceOnly ? "Existing still (not used)" : visualAuthority.keyframeRoleLabel}</span>
                  {visualAuthority.openingUsesPreviousFinalFrame && (
                    <span
                      className="normal-case tracking-normal text-accent"
                      title={visualAuthority.keyframeHelp}
                    >
                      not clip opening
                    </span>
                  )}
                </div>
                {isActivelyRendering && shot.stage === "keyframe" ? (
                  <RenderProgress key={shot.promptId} label="Rendering keyframe" onStop={handleStop} aspect={shot.width / shot.height} />
                ) : isQueuedNotStarted && shot.stage === "keyframe" ? (
                  <WaitingForWorkstation
                    label="Keyframe queued"
                    aspect={shot.width / shot.height}
                    onStop={handleStop}
                  />
                ) : (
                  <div className="mx-auto w-fit max-w-full overflow-hidden rounded-lg border border-line bg-black">
                    <img data-zoom
                      src={viewUrl(shot.keyframe!)}
                      alt="keyframe"
                      width={shot.width}
                      height={shot.height}
                      className="block max-h-[480px] w-auto max-w-full bg-black"
                      style={{ aspectRatio: `auto ${shot.width} / ${shot.height}` }}
                    />
                    <div className="flex w-0 min-w-full items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-meta text-muted">
                      <span className="min-w-0 truncate font-mono" title={shot.keyframe!.filename}>{shortenUuids(shot.keyframe!.filename)}</span>
                      <a
                        href={viewUrl(shot.keyframe!)}
                        download={shot.keyframe!.filename}
                        className="shrink-0 text-accent hover:underline"
                      >
                        download
                      </a>
                    </div>
                  </div>
                )}
              </div>
            )}
            {(shot.clip || (isRendering && shot.stage === "clip")) && (
              <div className="space-y-1">
                <div className="flex min-h-[24px] items-center justify-between gap-2">
                  <span className="text-meta font-medium uppercase tracking-wider text-muted">
                    Clip
                  </span>
                  {enhancedToggle}
                  {/*
                    "preview", and it is not decoration. `Shot.enhancedClip` is
                    documented in types.ts as a per-shot PREVIEW, and the export
                    reads `s.clip` -- the raw take -- for every shot in the
                    master. This pair of pills used to read "raw 24fps" beside
                    "✨ motion polished 48fps", which is the shape of a choice
                    that ships, so a producer could reasonably polish every shot
                    and expect the master to carry it.

                    The export DOES smooth by default, at its own fps across the
                    whole timeline, so the master is not unsmoothed -- what does
                    not survive is the per-shot fps chosen here. Saying "preview"
                    costs nothing and stops the toggle promising delivery.

                    Making it ship instead is a real option, and a bigger one:
                    export would prefer `enhancedClip` and skip the global pass
                    for those clips. That changes what a master CONTAINS, so it
                    is a product decision rather than a copy fix.
                  */}
                </div>
                {isQueuedNotStarted && shot.stage === "clip" ? (
                  <WaitingForWorkstation
                    label="Take queued"
                    aspect={shot.width / shot.height}
                    onStop={handleStop}
                  />
                ) : isActivelyRendering && shot.stage === "clip" ? (
                  <RenderProgress
                    key={shot.promptId}
                    label={
                      shot.method === "lipsync"
                        ? "Animating · lip-sync take"
                        : resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx"
                          ? "Animating · LTX cinematic take"
                          : "Animating · motion take"
                    }
                    onStop={handleStop}
                    aspect={shot.width / shot.height}
                  />
                ) : (
                  shot.clip && (
                    <>
                      <VideoPreview
                        output={
                          shot.enhancedClip && showEnhanced ? shot.enhancedClip.ref : shot.clip
                        }
                        poster={clipPoster}
                        aspect={shot.width / shot.height}
                      />
                      {ambienceToggle}
                    </>
                  )
                )}
                {pastTakesRow}
                {clipEffects}
              </div>
            )}
          </div>
          {shot.stage === "failed" && shot.error && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {shot.error}
            </p>
          )}
          {error && (
            <div className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              <p>{error}</p>
              {attemptReceipt && (
                <a
                  href={attemptReceipt.receiptPath}
                  className="mt-1 inline-block font-medium text-accent hover:underline"
                >
                  Inspect failed attempt receipt
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {/* Action bar — 2-stage pipeline: keyframe → animate → clip. In the held column Animate and Review are on the
          take's (or, before a take, the frame's) own label line, above, and the rest follows the take (`order`). A held
          column with nothing to animate yet lays the whole bar under the media, full width, stuck to the column's top
          and foot. */}
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        {!artistMotionOnly && (castCarriesIdentity || draft.conditionedReferenceView === "body") && (
          <ProjectKeyframeConditionedSourcePicker
            project={project}
            shot={{ ...shot, conditionedReferenceView: draft.conditionedReferenceView }}
            disabled={!!busy || isRendering}
            onChange={(view) => update("conditionedReferenceView", view)}
          />
        )}
        {qwenReview}
        {conditionedNotice}
        {!artistMotionOnly && stillActions.length === 0 && (
          <div className="w-full rounded-md border border-warm/35 bg-warm/10 px-3 py-2 text-xs text-warm">
            <span className="font-medium">Plain keyframe baseline paused for this Shot.</span>{" "}
            {keyframeEligibility.blockers[0]?.message}{" "}
            The configured controls remain saved; a conditioned sovereign package must own them before rendering,
            and no Recipe silently ignores them.
          </div>
        )}
        {stopButton}
        {/*
          THE SECOND boundaryMode EDITOR STOOD HERE until 2026-09-02 (#59, PR 2):
          three quick buttons -- previous final frame / fresh cut / match cut --
          that wrote the same field as the "Boundary before this shot" select in
          the configuration section below. One field, two editors, two chances to
          disagree about what a click does. The select is the one editor; the
          Board's frame drawer carried a second one for a day and went with #109.
        */}
        {/*
          A shot that opens from the previous clip's final frame reaches the
          Animate arm WITHOUT a keyframe of its own.

          This read `!shot.keyframe` alone, which put a continuation shot inside
          exactly the closed loop the comment below already describes for a cast
          Shot: no keyframe, therefore no Animate button, therefore no way to
          render the lane that does not need a keyframe in the first place. The
          producer's only escape was to generate a planning keyframe the handoff
          then overrides - paying for a render to unlock a button.

          Found on 2026-08-21 while validating the handoff end to end: the lane
          was reachable through the API and unreachable through the UI.
        */}
        {!shot.keyframe && !opensFromHandoff && !referenceOnly ? (
          <>
            {/*
              THE STORYBOARD SKETCH, while this Shot has no keyframe of its own.
              Display only, and labelled as a sketch.

              It closes the first half of the producer's rule -- "the storyboard
              sketch frame can be shown but not allowed to animate until an
              official qwen keyframe is created". The second half needs no code:
              the clip lane already refuses a Shot with no keyframe.

              What it must NEVER become is a start frame. The panel art is a
              graphite drawing at the board's own raster, and writing it into
              `keyframe` or `referenceImage` would overwrite a real start frame
              with a line drawing. Nothing here writes; it reads a planning link.
            */}
            {storyboardSketch && (
              /*
               * A THUMBNAIL, not a plate. This was `w-full` with no height cap,
               * so a 1184x880 drawing rendered at the full width of the panel
               * and pushed every control that matters below the fold -- on a
               * card that is already the densest surface in the product.
               *
               * It is planning context, not the shot's own artwork: the thing a
               * producer needs from it here is "yes, that is the beat I drew",
               * which a 112px thumbnail answers. `data-zoom` hands the full
               * drawing to the global lightbox already mounted in the root
               * layout, so clicking it opens full-scale with no new component
               * and no per-card wiring.
               */
              <div className={cn(PANEL_2, "mb-3 flex items-center gap-2 p-2")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  data-zoom
                  src={viewUrl(storyboardSketch.ref)}
                  alt="The storyboard sketch this shot was built from"
                  width={storyboardSketch.width}
                  height={storyboardSketch.height}
                  className="h-auto w-28 flex-none cursor-zoom-in rounded border border-line bg-black object-cover opacity-80 transition-opacity hover:opacity-100"
                  style={{ aspectRatio: `auto ${storyboardSketch.width} / ${storyboardSketch.height}` }}
                />
                <div className="min-w-0 text-2xs leading-relaxed text-muted">
                  Storyboard sketch, not a keyframe. Click to see it full size. Render a
                  keyframe below before this shot can animate.
                </div>
              </div>
            )}
            {conditionedKeyframeEligibility.advisories.map((advisory) => (
              /*
               * ADVISORY, not a blocker: the lane will render this Shot, and the
               * producer may have meant exactly what they typed.
               *
               * It exists because the template's own default prompt IS the shape
               * this lane needs -- "Preserve the exact person's identity and
               * appearance from image 1. Show the same person …" -- and the
               * moment a producer types their own prompt that shape is replaced
               * silently. A scene description then renders a correct, empty
               * scene from the one lane whose purpose is putting a specific
               * person in frame. Measured 2026-08-24; it cost a full render.
               *
               * Shown BEFORE the button, never as a disabled state.
               *
               * MOVED 2026-08-25, because it was not. The block sat after BOTH
               * buttons in the JSX while this sentence claimed otherwise, so the
               * warning that exists to prevent one specific wasted render
               * rendered underneath the button that starts it. It cost a render
               * the day it was found: a cast Shot prompted "a bare concrete
               * room ... nobody in it" produced exactly that, from the one lane
               * whose purpose is putting a named person in frame.
               */
              <p
                key={advisory.code}
                className="w-full rounded-md border border-warm/40 bg-warm/5 px-2 py-1.5 text-2xs leading-relaxed text-warm"
              >
                {advisory.message}
              </p>
            ))}
            {!artistMotionOnly && fromSketchAction && (
              <Button
                variant={fromSketchAction.role === "primary" ? "primary" : "subtle"}
                size="sm"
                onClick={() => void handleFromSketchKeyframe()}
                disabled={!!busy || isRendering || keyframeIsPlanningOnly}
                title="Finish this drawing. Image 1 is the panel; the character rides in the second picture when the shot is cast."
              >
                {busy === "queueing" || isRendering ? <Spinner /> : "✎"}
                Make still from this sketch
              </Button>
            )}
            {!artistMotionOnly && conditionedAction && (
              <Button
                variant={conditionedAction.role === "primary" ? "primary" : "subtle"}
                size="sm"
                onClick={() => void handleConditionedKeyframe()}
                disabled={!!busy || isRendering || keyframeIsPlanningOnly}
                title={
                  keyframeBlockedReason
                  ?? (conditionedAction.role === "override"
                    ? "Use the character reference as Image 1 and build the scene from this shot's picture words."
                    : "Make the still using this character's hash-bound reference image.")
                }
              >
                {busy === "queueing" || isRendering ? <Spinner /> : "🧬"}
                {castCarriesIdentity
                  ? "Generate keyframe with this character"
                  : "Run conditioned Qwen candidate"}
              </Button>
            )}
            {!artistMotionOnly && plainAction && (
              <Button
                /*
                 * DEMOTED, and renamed, when the Shot carries cast.
                 *
                 * `templates/z-image-turbo.json` declares ZERO LoadImage nodes:
                 * this lane physically cannot see a character's reference image.
                 * It renders from the prompt text alone. On a cast Shot it will
                 * therefore produce SOMEBODY ELSE — observed live on 2026-08-19,
                 * a stranger on a beach for a Shot cast with a hash-bound actor.
                 *
                 * It is still the right lane for a composition plate on the
                 * reference-sheet flow, where the keyframe supplies framing and
                 * the sheet carries the person at clip time. So it stays — it
                 * just stops being the primary action, and stops calling itself
                 * something a producer would read as "make my character".
                 */
                variant={plainAction.role === "primary" ? "primary" : "subtle"}
                size="sm"
                onClick={() => handleRenderStage("keyframe")}
                disabled={!!busy || isRendering || keyframeIsPlanningOnly}
                title={
                  keyframeBlockedReason
                    ? keyframeBlockedReason
                    : castCarriesIdentity
                    ? "Composition only. This Recipe binds prompt text and reads no reference image, so it will NOT render the cast character. The reference sheet carries them at clip time."
                    : visualAuthority.openingUsesPreviousFinalFrame
                      ? "Generate a planning/target keyframe. Continuation animation still opens from the previous clip's final frame."
                      : "Generate through the exact five-slot sovereign Z-Image package."
                }
              >
                {busy === "queueing" || isRendering ? <Spinner /> : "🎨"}
                {castCarriesIdentity
                  ? "Composition plate (no character)"
                  : visualAuthority.openingUsesPreviousFinalFrame
                    ? "Generate planning keyframe"
                    : "Generate plain keyframe"}
              </Button>
            )}
            <label
              className={buttonClass("subtle", "sm", cn("cursor-pointer", busy || isRendering ? "pointer-events-none opacity-40" : null))}
              title="Use your own image as this shot's opening frame. It must match the project's frame (16:9) and be at least the render's size; anything else is refused with the reason."
            >
              🖼 Upload keyframe
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                disabled={!!busy || isRendering}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  void handleUploadKeyframe(file);
                }}
              />
            </label>
            {!artistMotionOnly && stillActions.length === 0 && (
              /*
               * THE DEAD END THIS EXISTS TO OPEN.
               *
               * A Shot with cast is refused by the plain Recipe unless its clip
               * pin resolves to the reference-sheet package
               * (`project-keyframe-plain-policy.ts:165`, and again for character
               * authority at :171 and location at :238). The pin is what lifts
               * those three blockers.
               *
               * The pin's only other control lives in the Animate panel, behind
               * `armClip`, which is set only in the `shot.keyframe` arm of this
               * very branch. So a cast Shot had no keyframe, therefore no Animate
               * button, therefore no pin, therefore no eligible Recipe, therefore
               * no keyframe — a closed loop, and the whole premise of the product
               * sat inside it. The comment on that other control says the pin was
               * "editable everywhere EXCEPT here"; it was fixed in the one place a
               * cast Shot can never stand.
               *
               * So the picker is offered at the point of refusal, with the reason
               * shown rather than hidden in a `title`.
               */
              <div className="w-full rounded-md border border-warm/40 bg-warm/5 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-meta font-medium text-warm">
                    No eligible keyframe Recipe
                  </span>
                  <label className="ml-auto flex items-center gap-1.5 text-2xs text-muted">
                    Recipe
                    <Select
                      aria-label="LTX workflow package"
                      size="xs" inline
                      value={draft.ltxPackageId ?? ""}
                      /* `update`, not `setDraft`: only `update` records the key in
                         `editedKeys`, and every persist path builds its PATCH from
                         `editedDraftPatch`. A plain setDraft leaves the key out of
                         the body and the resync effect puts the old value back. */
                      onChange={(event) => chooseLtxPackage(event.target.value || null)}
                    >
                      <option value="">Project default</option>
                      {offeredLtxPackageIds.map((id) => (
                        <option key={id} value={id}>{LTX_PACKAGE_LABELS[id]}</option>
                      ))}
                    </Select>
                  </label>
                </div>
                {/*
                  The PLAIN lane's blocker first, then the conditioned one.
                  This was the other way round, and it told a producer with a
                  location-only Shot "requires exactly one effective cast
                  character; this Shot resolves 0" — the conditioned Qwen lane's
                  complaint about a Shot that was never headed there. The plain
                  lane is the default, and its blockers are the ones the Recipe
                  picker above can actually clear.
                */}
                <p className="mt-1 text-meta leading-relaxed text-muted">
                  {keyframeEligibility.blockers[0]?.message
                    ?? conditionedKeyframeEligibility.blockers[0]?.message}
                </p>
              </div>
            )}
          </>
        ) : (
          <>
            {animateButton}
            {!artistMotionOnly && fromSketchAction && (
              <Button
                variant={fromSketchAction.role === "primary" ? "primary" : "subtle"}
                size="sm"
                onClick={() => void handleFromSketchKeyframe()}
                disabled={!!busy || isRendering || enhancing || keyframeIsPlanningOnly}
                title="Finish this drawing again. Image 1 is the panel; the character rides in the second picture when the shot is cast."
              >
                {busy === "queueing" || isRendering ? <Spinner /> : "✎"}
                Remake still from this sketch
              </Button>
            )}
            {!artistMotionOnly && plainAction && (
            <Button
              variant={plainAction.role === "primary" ? "primary" : "subtle"}
              size="sm"
              onClick={() => handleRenderStage("keyframe", true)}
              disabled={
                !!busy
                || isRendering
                || enhancing
                || !keyframeEligibility.eligible
              }
              title={
                keyframeBlockedReason
                  ? keyframeBlockedReason
                  : !keyframeEligibility.eligible
                  ? keyframeEligibility.blockers[0].message
                  : castCarriesIdentity
                    ? "Composition only. This Recipe binds prompt text and reads no reference image, so it will NOT render the cast character."
                    : visualAuthority.openingUsesPreviousFinalFrame
                      ? "Generate a fresh planning/target keyframe. The next continuation animation still opens from the previous clip's final frame."
                      : "Generate a fresh opening keyframe (new seed)."
              }
            >
              {castCarriesIdentity ? "🎲 New composition plate" : "🎲 New keyframe"}
              {visualAuthority.openingUsesPreviousFinalFrame ? " target" : ""}
            </Button>
            )}
            {!artistMotionOnly && visualAuthority.openingUsesPreviousFinalFrame && (
              <Button
                variant="warm"
                size="sm"
                onClick={() => handleRenderStage("keyframe", true, undefined, "hard-cut")}
                disabled={
                  !!busy
                  || isRendering
                  || enhancing
                  || !keyframeEligibility.eligible
                }
                title={
                  keyframeEligibility.eligible
                    ? "Switch this shot to Fresh cut and generate a new keyframe that becomes the visible opening frame."
                    : keyframeEligibility.blockers[0].message
                }
              >
                🎬 Fresh cut keyframe
              </Button>
            )}
            {!artistMotionOnly && conditionedAction && (
              /*
               * The SAME correction as the no-keyframe arm, which this one was
               * missed out of. A producer with an existing keyframe pressed
               * "New keyframe", got z-image again, and asked whether they were
               * supposed to click "Qwen candidate" instead — which is exactly
               * the question a label should have already answered.
               *
               * Measured on the keyframe that prompted it: 0.0801 similarity to
               * the cast character's own headshot, against a 0.343 stranger
               * floor, with the face found at 70px so the number is judgeable.
               *
               * Ranked by shotStillActions: on a cast shot with a drawing this
               * is an override, not the primary still.
               */
              <Button
                variant={conditionedAction.role === "primary" ? "primary" : "subtle"}
                size="sm"
                onClick={() => void handleConditionedKeyframe()}
                disabled={!!busy || isRendering || enhancing || keyframeIsPlanningOnly}
                title={
                  keyframeBlockedReason
                    ? keyframeBlockedReason
                    : conditionedAction.role === "override"
                    ? "Use the character reference as Image 1 and build the scene from this shot's picture words."
                    : castCarriesIdentity
                    ? "Make the still using this character's hash-bound reference image."
                    : "Run a new explicit six-slot Qwen character keyframe Candidate"
                }
              >
                {castCarriesIdentity ? "🧬 New keyframe with this character" : "🧬 Qwen candidate"}
              </Button>
            )}
            {reviewButton}
            {takeReadingBox}
            {approval}
          </>
        )}

        {notesPanel}

        {armPanel}

        {polish}
        {variations}

        {/* Canvas board assets featured in this shot (woven into the prompt). */}

        {deleteButton}
      </div>
      </div>

      {overlays}
    </div>
  );
}
