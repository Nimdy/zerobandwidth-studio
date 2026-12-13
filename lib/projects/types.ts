import type {FilmPanelMetadataV1} from "./film-board-types";
import type { TimelineEdit, TimelineEditMode } from "./timeline-edit";
import type { ProjectEditor } from "./edit-sequence-state";
import type { StoryboardBoardV1 } from "@/lib/projects/storyboard-board-types";
import type { ProjectBibleV1 } from "@/lib/projects/project-bible";
import type { StoryboardStyleContractV1 } from "@/lib/projects/storyboard-style-contract";
import type { ShotDirectionV1 } from "./shot-direction";
import type { SongBeatSource, SongReadingOverridesV1, SongReadingV1 } from "./song-reading";
import type { SceneBuilderStateV1 } from "./scene-builder-types";
import type {
  SceneBuilderShotProvenanceV1,
  SceneBuilderStudioStateV1,
} from "./scene-builder-studio-types";
import type { LocationAngleKind, LocationAngleSetting, LocationAngleSide } from "./location-angles";

/** Shared domain types for the cockpit. Safe to import from client + server. */

export type RenderMode = "t2v" | "i2v";

/**
 * Explicit execution lanes that intentionally bypass the managed render path.
 * When absent, renders use the legacy/managed cockpit behavior.
 */
export type RenderLane = "ltx-template-reference";

/** How a shot's clip is animated from its keyframe. */
export type ShotMethod =
  | "motion" // image->video on the sole clip lane
  /*
   * "lipsync" has READERS and no writer, and stays for exactly that reason.
   *
   * It described WAN 2.2 S2V-14B, a lane deleted in ab87ed5 and closed as dead
   * on 2026-08-19 (issue #23) — there is no audio driver, no planner and no
   * template. Nothing can create a lipsync Shot any more. But two badges render
   * the label for a Shot that already carries it, and a stored Shot that stops
   * parsing is worse than one that renders an honest historical label.
   */
  | "lipsync";

/**
 * Which model renders a MOTION shot. One can be WRITTEN; two can be READ.
 *
 * "ltx" is the sole clip engine — LTX 2.5, not the 2.3 22B this comment used to
 * name. "wan" was TI2V-5B, the other lane, carried while 2.3 could not reach a
 * long take in one graph. Its templates went in ab87ed5 and its selector left
 * the Shot panel on 2026-08-19; `validateShotPatch` now REFUSES the value, so
 * nothing can create a WAN-pinned Shot.
 *
 * "wan" STAYS IN THE TYPE, and the attempt to remove it is instructive. Narrowing
 * to `"ltx"` looked free — 90 stored receipts carry `motionEngine` and every one
 * is `null`, so no evidence contains the string. But six admission tests
 * construct a stored WAN Shot on purpose, to prove it FAILS CLOSED. Narrowing
 * made `resolveMotionEngine` answer "ltx" for it, which would have silently
 * reinterpreted a stored pin as the sovereign lane and rendered it.
 *
 * That is the "readers outlive writers" rule with the reader being a FENCE. A
 * value nothing can write still has to be nameable by the thing that refuses it.
 */
export type MotionEngine = "wan" | "ltx";

/**
 * LTX joint-audio mode. "off" = VIDEO-ONLY (the audio branch is rewired out of
 * the preserved legacy managed graph). "generate" keeps LTX's jointly-generated
 * soundtrack in that preview clip. The sovereign public-alpha graph owns joint
 * audio independently of this legacy override. At export, a project song is
 * authoritative; without one, generated clip audio is preserved.
 *
 * RETIRED 2026-11-23 (owner decision A): no compiler ever read it, and every
 * clip keeps its sound; whether that sound belongs in the film is chosen in the
 * cut (its A1 item's gain). A PATCH naming either field is refused
 * (`LTX_VIDEO_ONLY_RETIRED`); the type stays because stored records and hashed
 * keyframe snapshots carry it.
 */
export type LtxAudioMode = "off" | "generate";

export type Energy = "low" | "medium" | "high" | "peak";

export type ShotBoundaryMode =
  | "hard-cut"
  | "match-cut"
  | "continue-from-last-frame"
  | "extend-previous-clip";

export type ShotStatus =
  | "draft" // configured but never rendered
  | "queued" // accepted by ComfyUI, waiting in queue
  | "rendering" // currently executing
  | "completed" // render finished, clip available
  | "failed" // ComfyUI reported an error
  | "approved"; // a completed clip the director signed off on

export type NegativePresetId = "abstract" | "performance" | "custom";

/**
 * The speed↔quality ladder, fastest → slowest. Old records only ever hold
 * "draft" | "high", which remain valid tiers. Tier numbers (pixel budgets,
 * sampler steps, time estimates) live in lib/projects/quality-tiers.ts.
 */
export type RenderQuality = "turbo" | "draft" | "balanced" | "high" | "max";

export type AspectId = "16:9" | "9:16" | "1:1";

/**
 * Where a shot is in the 2-stage local pipeline:
 * keyframe (Z-Image, or the conditioned Qwen lane when the shot carries cast)
 * → clip (LTX 2.5, animated from that keyframe).
 */
export type PipelineStage =
  | "idle" // nothing rendered yet
  | "keyframe" // keyframe rendering
  | "keyframe_ready" // keyframe done, ready to animate
  | "clip" // clip rendering
  | "done" // clip done
  | "failed";

/** A media reference returned by ComfyUI (upload result or render output). */
export interface IngredientsReferenceSheet {
  readonly version: 1;
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
  readonly panels?: readonly { readonly label: string; readonly ref: ComfyRef; readonly sha256: string }[];
  /**
   * How this sheet came to exist. Absent on every sheet saved before 2026-09-18,
   * which is why it is optional rather than defaulted: an old sheet's provenance
   * is genuinely unknown, and calling it an upload would be inventing a fact.
   */
  readonly origin?: "cast" | "upload";
  /**
   * The cast this sheet was BUILT from, in cast order, when `origin` is "cast".
   *
   * Recorded so re-casting a shot can be detected: a sheet built for one cast
   * shows people the shot no longer has. An uploaded sheet has no recorded cast
   * because nothing about the image says who is on it -- which is exactly how a
   * render of Bandwidth's wisp came to serve as Zero's reference sheet.
   */
  readonly castMemberIds?: readonly string[];
}

export interface ComfyRef {
  filename: string;
  subfolder: string;
  type: string; // "output" | "input" | "temp"
}

/** Receipt link proving which prior Run produced a Motion Polish source. */
export interface MotionPolishReceiptBinding {
  runId: string;
  bindingId: string;
  artifactId: string;
}

/** Exact source bytes frozen before a deterministic Motion Polish pass. */
export interface MotionPolishSourceArtifact {
  ref: ComfyRef;
  runId: string | null;
  sha256: string;
  byteLength: number;
  receiptBinding: MotionPolishReceiptBinding | null;
}

/** Validated output identity and media facts from a Motion Polish pass. */
export interface MotionPolishOutputArtifact {
  ref: ComfyRef;
  sha256: string;
  byteLength: number;
  durationSeconds: number;
  width: number;
  height: number;
  fps: number;
  /** SHA-256 of decoded PCM, or null when both source and output are silent. */
  audioSha256: string | null;
}

/** Legacy three-field records remain readable but make no receipt claim. */
export interface LegacyEnhancedClipPreview {
  ref: ComfyRef;
  fps: number;
  createdAt: string;
}

/** Current deterministic derivative with an inspectable Generation Receipt. */
export interface MotionPolishPreview extends LegacyEnhancedClipPreview {
  kind: "motion-polish-v1";
  runId: string;
  recipeRevisionId: string;
  source: MotionPolishSourceArtifact;
  output: MotionPolishOutputArtifact;
}

/**
 * A reusable DRIVING clip for Pose Transfer — uploaded once, bounded (downscaled +
 * trimmed + fps-capped), and cast on any shot/character. Global, like items.
 */
export interface Motion {
  id: string;
  label: string;
  /** Bounded driving clip, persisted in output/video/motions/. */
  video: ComfyRef;
  /** First-frame preview (PNG). */
  thumb: ComfyRef | null;
  durationSec: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * ONE SONG PER PROJECT. A file and a measured duration; optionally measured
 * beats, and a Song Reader measurement (`reading`, with the artist's
 * `readingOverrides` on top) of its sections, tempo octave, layers and tag.
 * See `Project.song` for why it is in no snapshot, and
 * `lib/projects/project-song.ts` / `lib/projects/song-reading.ts` for the rules.
 */
/** One sound file imported for the cut (P6): its exact bytes' identity and what the decoder measured. */
export interface ProjectEditorAudio {
  readonly id: string;
  /** The file's name as the artist had it, for the source bin. */
  readonly name: string;
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
  readonly durationSeconds: number;
  readonly importedAt: string;
}

export interface ProjectSong {
  /** The audio file, copied under ComfyUI output `songs/<projectId>/` so the project owns its bytes. */
  ref: ComfyRef;
  /** What the producer sees: the radio shelf title, or the upload's file name. */
  name: string;
  /** Decoded length, measured by ffmpeg when the song was attached. Never typed, never guessed. */
  durationSeconds: number;
  /** "radio" = the local ZeroBandwidth_Radio shelf; "upload" = the producer's own file. */
  source: "radio" | "upload";
  attachedAt: string;
  /**
   * How loud the clips' own audio sits under the song for shots that opted in
   * (`Shot.keepAmbience`), 0..1 as a linear gain. Absent = the default in
   * `projectSongAmbienceGain`. 0 = song only, whatever the shots say.
   */
  ambienceGain?: number;
  /** Manually entered tempo, bound to this attached song; never inferred analysis. */
  beatGrid?: { version: 1; bpm: number; offsetSeconds: number };
  /**
   * BEATS MEASURED OFF THIS FILE, which is a different thing from the grid above
   * and exists because the grid above cannot describe most of this shelf.
   *
   * `beatGrid` is one tempo laid across the whole song. Measured 2026-09-22
   * (MEASURED_REFERENCE 8bt), 18 of the 24 radio tracks drift too far for that
   * to hold: Reality Bends accelerates 124.5 -> 129.0 BPM over its length, so a
   * constant grid — however precisely typed — is 1.07 s out at its worst, where
   * one frame at 24 fps is 0.042 s. Wild Free steps 120 -> 150 at 0:30 and is
   * 4.51 s out. No number the artist can type fixes either.
   *
   * So the beats are measured and stored as TIMES. `projectBeatTimes` prefers
   * these when they are here, which is the whole of the wiring: every planner
   * already consumes an array of seconds.
   *
   * `steady` is not advice, it is the measured answer to "would a constant grid
   * have worked" — the worst residual of the best-fitting constant grid, in
   * seconds, is `constantGridWorstErrorSeconds`. The artist may still type a
   * grid; this says what it will cost.
   */
  measuredBeats?: {
    version: 1;
    /** Ascending seconds from the start of the file. Capped at MAX_BEAT_GRID_POINTS. */
    times: readonly number[];
    /** Median tempo, or the whole-song regression when `steady`. For display. */
    bpm: number;
    steady: boolean;
    constantGridWorstErrorSeconds: number;
    /** Share of onset energy on the beat against chance; 1.0 is chance, ~3+ is locked. */
    confidence: number;
    /** "full mix" or "drums stem" — which signal the beats were read off. */
    trackedFrom: string;
    measuredAt: string;
  };
  /**
   * WHAT IS IN THE SONG, READ OFF THE FILE (`lib/qa/song_reader.py`): tempo
   * octave, grid, downbeat, sections with their layers, whole-song
   * descriptors, and the Suno tag's headers and lyrics. An immutable
   * MEASUREMENT; see `lib/projects/song-reading.ts`. Read through
   * `parseSongReading`/`effectiveSongReading`, which treat anything malformed
   * as "not read yet" rather than throwing.
   */
  reading?: SongReadingV1;
  /**
   * The artist's corrections on top of `reading` — moved, split, merged or
   * named sections, the tempo octave, the downbeat, a lock. Anchored in
   * seconds and bound to the audio's sha256, so they survive re-measurement
   * of the same file and are reported stale, not applied, against other bytes.
   */
  readingOverrides?: SongReadingOverridesV1;
  /**
   * Which beats the cut follows. ABSENT ON EVERY EXISTING PROJECT, and absent
   * keeps today's rule exactly: measured beats over the typed grid
   * (`projectBeatTimes`). Set, it names the source — and falls back to that
   * same rule when the named source has no beats.
   */
  beatSource?: SongBeatSource;
}

export interface Voice {
  id: string;
  /** The character this voice sample belongs to. */
  characterId: string;
  label: string;
  /** The audio file (wav/mp3), persisted in output/audio/voices/. */
  audio: ComfyRef;
  durationSec: number;
  /** Free-text receipt: which take/song, quality notes — voice data is a durable asset. */
  note: string | null;
  /**
   * The words this sample says, when the Voice Designer spoke them (2026-09-29).
   * Absent on uploads, recordings and every sample saved before it existed.
   */
  text?: string | null;
  /**
   * HOW this voice was made, so another line can be spoken in it
   * (2026-09-29). Before this the blend survived only as prose in `note`.
   * Absent on uploads and recordings, which have no recipe.
   */
  recipe?: VoiceRecipe | null;
  createdAt: string;
  updatedAt: string;
}

/** The Voice Designer's recipe: Kokoro base voices, weighted and summed, at a speed. */
export interface VoiceRecipe {
  engine: "kokoro-82m";
  blend: { voice: string; weight: number }[];
  speed: number;
}

/**
 * A SHOT THAT SPEAKS A LINE (2026-09-29, MEASURED_REFERENCE §8ck). The line is
 * a Voice Library sample; the clip renders on the audio-to-video lane against
 * it instead of the song, and the export keeps it over the song with the song
 * ducked under it. Set only by `PUT …/shots/[shotId]/voice-line`, never by a
 * shot PATCH: the route checks the sample exists, fits the take and runs on
 * this machine, none of which a synchronous patch validator can see.
 */
export interface ShotVoiceLine {
  /** The Voice Library sample this shot speaks. */
  voiceId: string;
  /** Where in the take the line starts, in seconds. */
  offsetSeconds: number;
  /** The shot's own lane pin before the line pinned it to audio-to-video, restored when the line is removed. */
  priorLtxPackageId: string | null;
  /**
   * The Runs admitted with THIS line (newest last). The export treats a clip as
   * speaking the line only when its `clipRunId` is one of them, so a clip
   * rendered before the line was set, whose audio the model invented, is never
   * mixed over the song as dialogue. Reset whenever the line changes.
   */
  runIds: string[];
}

// ── Audio analysis (librosa) ─────────────────────────────────────────────────

/**
 * A structured "director's read" attached to an assistant turn — either an
 * unapplied per-shot RECOMMENDATION, a legacy MUTATION receipt, or a whole-video
 * RUNDOWN (energy arc, coverage, runtime, advisories). Generated deterministically
 * from shot attributes + song analysis (no LLM). Persisted on the DirectorMessage
 * as a SNAPSHOT so a reload re-renders it identically — never recomputed on read.
 */
export type DirectorReportKind = "recommendation" | "mutation" | "rundown";

/** One row of a director report — a shot with its role, note, and (mutation) change. */
export interface DirectorRow {
  shotId: string;
  index: number;
  label: string;
  section: string;
  energy: Energy;
  method: ShotMethod;
  status: ShotStatus;
  durationSeconds: number;
  /** Recommendation/mutation: proposed or completed change; rundown: its status word. */
  change: string;
  /** Persisted report label; active factual rundowns do not infer a narrative role. */
  role: string;
  /** Persisted per-shot note. Active factual rundowns report stored state only. */
  note: string;
  /** Audio-lock read when the shot has an audio range + song analysis. */
  beatNote?: string | null;
  /** Accent tone for the note bar. */
  tone?: "accent" | "warm" | "good" | "muted" | "danger";
}

/** Whole-video aggregate stats for a rundown report. */
export interface RundownArc {
  shotCount: number;
  runtimeSeconds: number;
  songSeconds: number | null;
  /** runtime − song (− under / + over); null when there's no song. */
  runtimeDeltaSeconds: number | null;
  coverage: {
    rendered: number;
    approved: number;
    failed: number;
    draft: number;
    total: number;
  };
  methodMix: { motion: number; lipsync: number };
  energyMix: Record<Energy, number>;
  /** Energy per shot in index order — drives the arc bar row. */
  energyArc: Energy[];
  /** Indices of peak-energy shots. */
  peaks: number[];
  bpm: number | null;
  keyLabel: string | null;
}

export interface DirectorReport {
  kind: DirectorReportKind;
  /** One authored headline (mirrors/extends the text one-liner). */
  headline: string;
  /** Header chips. */
  stats: {
    label: string;
    value: string;
    tone?: "warm" | "good" | "danger" | "muted";
  }[];
  /** Table header, in render order. */
  columns: string[];
  rows: DirectorRow[];
  /** Rundown only. */
  arc?: RundownArc;
  /** Explicit proposal caveats or factual stored-state flags, capped ~6. */
  flags?: string[];
}

export type DirectorEvidenceJsonValue =
  | string
  | number
  | boolean
  | null
  | DirectorEvidenceJsonValue[]
  | { [key: string]: DirectorEvidenceJsonValue };

export type DirectorRunSettingsEvidenceState =
  | "complete"
  | "run-not-linked"
  | "run-not-found"
  | "legacy-unreceipted"
  | "receipt-corrupt"
  | "receipt-incomplete"
  | "run-scope-mismatch"
  | "run-evidence-unavailable";

/** Immutable Run evidence attached to a deterministic settings answer. */
export interface DirectorRunSettingsEvidence {
  schema: "director-run-settings-evidence-v1";
  state: DirectorRunSettingsEvidenceState;
  reason: string;
  runId: string | null;
  receiptPath: string | null;
  selection: "explicit-run" | "shot-keyframe" | "shot-clip" | null;
  receiptStatus: "available" | "legacy-unreceipted" | "unavailable" | "not-read";
  receiptUnavailableReason: string | null;
  run: {
    kind: string;
    status: string;
    projectId: string;
    shotId: string | null;
    stage: string | null;
    promptId: string | null;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
  } | null;
  workflowPackage: {
    packageId: string;
    revisionId: string;
    rawSourceSha256: string;
    sourceGraphSha256: string;
    recipeId: string | null;
    recipeVersion: string | null;
    engine: string | null;
    resource: {
      type: string;
      id: string;
      sourceSha256: string;
    } | null;
  } | null;
  settings: {
    name: string;
    path: (string | number)[];
    value: DirectorEvidenceJsonValue;
    sourceEventId: string;
    sourcePayloadSha256: string;
  }[];
  graphs: {
    candidateSha256: string | null;
    submittedSha256: string | null;
    executedSha256: string | null;
  };
  artifacts: {
    direction: "input" | "output";
    bindingId: string;
    role: string | null;
    artifactId: string;
    sha256: string;
    byteLength: number;
    mediaKind: string;
    eventId: string;
    payloadSha256: string;
  }[];
  sources: {
    evidenceEpoch: string | null;
    events: {
      sequence: number;
      link: string;
      state: string;
      eventKey: string;
      eventId: string;
      payloadSha256: string;
    }[];
  };
}

/** One turn in a project's Director Chat transcript. */
export interface DirectorMessage {
  id: string;
  ts: string;
  role: "user" | "assistant";
  shotId: string | null;
  shotLabel: string | null;
  text: string;
  /** For assistant turns: recommendation/reply, or a legacy action receipt. */
  action?: string;
  /** Shots this turn targeted (multi-shot commands). */
  targetIds?: string[];
  /** Legacy pre-mutation snapshot. Advisor-only turns never create this. */
  undo?: { shotId: string; prompt: string; seed: number; method: ShotMethod }[];
  /** Structured director's read (mutation table or whole-video rundown). */
  report?: DirectorReport;
  /** Exact immutable Run facts for a settings/provenance answer. */
  runSettingsEvidence?: DirectorRunSettingsEvidence;
  /**
   * The room pass that recorded the Director's reading for this turn (#154):
   * the context pack it was given and the answer, whole. Absent on scripted
   * turns that made no call, and on every turn written before it existed.
   */
  roomPassId?: string | null;
}

/**
 * The reference angles the z-image lane generates.
 *
 * `body` is the Front Full-Body. `front` predates it and carries the SAME
 * framing — "full-body character reference, standing front view … head to feet"
 * — because before the 2026-07-06 Qwen push `front` WAS the full-body front.
 * The Studio later renamed the producer-facing slot to `body` and repurposed
 * `front` as the imported-source compatibility slot, which left the full body
 * renderable only through the ~30 GB Qwen lane. `body` is first-class here so
 * the four-panel pack renders entirely on z-image.
 */
export type CharacterView = "front" | "side" | "back" | "headshot" | "body";
/**
 * The recovery runner still manages only CharacterView. These additional view
 * ids are preserved evidence from the prior Actor overhaul and are read-only
 * until each write/render path has an explicit contract.
 */
export type CharacterReferenceView = CharacterView | "3q-left" | "3q-right";
/** Replaceable uploads accepted by Character Studio. Body is promoted here
 * specifically because it is one of the two mandatory setup baselines. */
export type CharacterUploadView = CharacterView;
/** The two user-approved references required before actor tools unlock. */
export type CharacterBaselineView = "headshot" | "body";
/** Managed views eligible to become an explicit identity Source Artifact. */
/**
 * The views an identity Source Artifact may be selected from. `body` joined
 * on 2026-09-05: a being's Side and Back turned only the head from a
 * headshot and lost his construction, while the adopted Full Body is the
 * picture that has the look; selecting it as the source hands the turn
 * recipes that picture.
 */
export type CharacterSourceView = "front" | "headshot" | "body";
/** Slots the recovery runner may write or settle. */
export type ManagedCharacterViews = Partial<
  Record<CharacterView, ComfyRef | null>
>;
/** Managed slots plus dormant evidence that must survive ordinary writes. */
export type CharacterViews = ManagedCharacterViews &
  Partial<
    Record<Exclude<CharacterReferenceView, CharacterView>, ComfyRef | null>
  >;

/**
 * Exact authority for a managed reference that was adopted from a reviewed
 * Workflow Package Run. Byte equality alone is never enough to reconstruct
 * this provenance or to treat a later adoption command as a replay.
 */
export interface CharacterManagedReferenceProvenance {
  version: 1;
  kind: "reviewed-workflow-package-adoption";
  adoptionId: string;
  runId: string;
  candidateId: string;
  acceptanceId: string;
  outputCandidateSha256: string;
  outputReceiptEventId: string;
  artifactSha256: string;
  byteLength: number;
  humanReviewEventId: string;
  adopterId: string;
  adoptedAt: string;
}

export interface CharacterReferenceVersion {
  /** New archive entries have a durable handle; legacy entries remain readable. */
  id?: string;
  view: CharacterReferenceView;
  ref: ComfyRef;
  uploaded: boolean;
  at: string;
  /** Exact bytes when known. Legacy entries are explicitly unhashed. */
  artifactSha256?: string | null;
  byteLength?: number | null;
  archivedBecause?: "upload" | "render" | "restore" | "reviewed-adoption";
  /** Provenance travels with a restored historical managed reference. */
  provenance?: CharacterManagedReferenceProvenance | null;
  /** Crash-replay marker for the adoption that created this archive entry. */
  archivedByAdoptionId?: string;
}

/** Explicit operator-selected identity authority; inventory is not authority. */
export interface CharacterSourceArtifact {
  ref: ComfyRef;
  /** Content-addressed durable identity for receipts and snapshots. */
  artifactId: `sha256:${string}`;
  artifactSha256: string;
  byteLength: number;
  provenance:
    | "source-upload"
    | "generated-derivative"
    | "legacy-preserved";
  selectedFrom: { kind: "managed-view"; view: CharacterSourceView };
  selectedAt: string;
}

/**
 * THE MOTION REFERENCE (2026-09-15): one image per character, at a clip's
 * shape, holding the reviewed views side by side for a reference lane (MSR) to
 * read. Composed by `composeMotionReference` from the views named in `panels`;
 * a view adopted since makes it stale, and the artist composes it again.
 */
export interface CharacterMotionReferenceV1 {
  ref: ComfyRef;
  artifactId: `sha256:${string}`;
  artifactSha256: string;
  byteLength: number;
  width: number;
  height: number;
  backdrop: "own" | "black";
  /** The exact views it was composed from, in panel order, by their bytes. */
  panels: { view: "body" | "headshot" | "back"; sha256: string }[];
  composedAt: string;
}

/** Structured, game-like character configuration (compiled into the description). */
export interface CharacterConfig {
  gender?: string;
  age?: string;
  build?: string;
  skinTone?: string;
  hairStyle?: string;
  hairColor?: string;
  eyeColor?: string;
  top?: string;
  bottom?: string;
  footwear?: string;
  accessories?: string;
  vibe?: string;
}

/**
 * Normalized joint coordinates keyed by joint id (see lib/projects/pose-presets
 * for the skeleton). Kept structural here so types.ts stays dependency-free.
 */
export type PoseJointMap = Record<string, [number, number]>;

/**
 * Persisted pose-planning metadata. A qualified Recipe may consume the stored
 * mannequin later; persistence alone does not guarantee reproduced blocking.
 */
export interface CharacterPose {
  /** Operator intent to include this plan in a future qualified Recipe. */
  enabled: boolean;
  /** When true the front pose auto-adapts to side/back/headshot. */
  samePoseAllViews: boolean;
  /** Structural-guidance img2img denoise, 0.6–0.9. LOWER = stronger pose. */
  denoise: number;
  /** The posed mannequin joints per view. */
  views: Partial<Record<CharacterView, PoseJointMap>>;
}

/**
 * Reusable wardrobe/styling plan assignable per scene. It records intended
 * clothing/hair/vibe changes; it does not guarantee fixed face/body identity.
 * `image`, when present, is a historical preview artifact.
 */
export interface CharacterLook {
  id: string;
  name: string;
  /** Structured wardrobe/styling plan compiled into `description`. */
  config?: CharacterConfig;
  /** Natural-language look plan; a qualified Recipe may consume it later. */
  description: string;
  /** Optional reference render of this look (front view) — preview only. */
  image: ComfyRef | null;
  /** In-flight render prompt id for the look's reference. */
  promptId?: string | null;
  /** Receipt-bound origin of the currently adopted Look image. */
  imageProvenance?: CharacterLookImageProvenance | null;
  /** Reversible prior adopted Look images; newest first. */
  versions?: CharacterLookImageVersion[];
}

export interface CharacterLookImageProvenance {
  version: 1;
  kind: "reviewed-character-look-adoption";
  runId: string;
  sourceSha256: string;
  outputReceiptEventId: string;
  artifactSha256: string;
  byteLength: number;
  humanVerdictEventId: string;
  adopterId: string;
  adoptedAt: string;
}

export interface CharacterLookImageVersion {
  id: string;
  image: ComfyRef;
  provenance: CharacterLookImageProvenance | null;
  archivedAt: string;
}

/** A historical freeform character-shot artifact beyond the managed four views.
 * Conditioning and likeness require receipt/evidence review; `train` is a legacy
 * curation flag, not a readiness claim. */
export type ShotFraming =
  "close-up" | "portrait" | "medium" | "full-body" | "wide";
export type ShotAngle = "front" | "3q-left" | "3q-right" | "profile" | "back";
export type ShotExpression =
  "neutral" | "smile" | "laughing" | "serious" | "sultry";

export interface CharacterShotSpec {
  framing: ShotFraming;
  angle: ShotAngle;
  expression: ShotExpression;
  /** Free-text: any pose / action / lighting / wardrobe detail. */
  prompt?: string;
}

export interface CharacterShot {
  id: string;
  spec: CharacterShotSpec;
  /** The composed prompt actually rendered (receipts + gallery caption). */
  prompt: string;
  seed: number;
  image: ComfyRef | null;
  /** In-flight render prompt id (null once settled). */
  promptId?: string | null;
  /** Historical training-candidate flag; new training curation is paused. */
  train?: boolean;
  createdAt: string;
}

/**
 * WHAT A LIBRARY CHARACTER IS, FOR CASTING (the owner, 2026-09-24: cast
 * follows the look). A photoreal or cinema look casts human characters, an
 * anime or cartoon look casts drawn ones, a light-being look casts light
 * beings -- so the Director's look pass can only cast a character whose form
 * the library records. `form` is the indefinite noun phrase render text uses
 * in place of the name ("a man", "a small being of light"); names never enter
 * render text. Recorded by the artist on the character; absent on every
 * record written before it existed, which then cannot be cast by a pass.
 */
export interface CharacterCastFormV1 {
  embodiment: "human" | "drawn" | "light-being" | "other";
  form: string;
  pronoun: "he" | "she" | "they" | "it";
}

/**
 * WHO A CAST VARIANT WAS DRAWN FROM (2026-11-16, "Bandwidth (drawn)"): the source character, the exact approved
 * picture the candidates were drawn from, the look's medium, the film it was made for, and the picked candidate's Run
 * and bytes. The variant is its own character with its own Source Artifact; this is provenance, never identity.
 */
export interface CharacterDerivedFromV1 {
  version: 1;
  characterId: string;
  name: string;
  reference: { view: string; sha256: string };
  medium: string;
  family: string;
  projectId: string;
  labRunId: string;
  artifactSha256: string;
  createdAt: string;
}

/** A reusable character in the global library (linkable into any project). */
export interface Character {
  id: string;
  name: string;
  description: string;
  /** Legacy display projection; mirrors Source Artifact when one is selected. */
  image: ComfyRef | null;
  /** Preserved explicit upload from the previous Actor model; read-only in recovery. */
  master?: ComfyRef | null;
  /** Explicit, hash-bound identity source. Never written by render settlement. */
  sourceArtifact?: CharacterSourceArtifact | null;
  /** The composed reference a clip's reference lane binds for this character (2026-09-15). */
  motionReference?: CharacterMotionReferenceV1 | null;
  /** Append-only superseded evidence; only hash-bound archive entries are restorable. */
  versions?: CharacterReferenceVersion[];
  /** The managed four-view set plus dormant read-only overhaul views. */
  views?: CharacterViews;
  /** Reviewed Run provenance for receipt-bound managed slots. */
  viewProvenance?: Partial<
    Record<CharacterReferenceView, CharacterManagedReferenceProvenance>
  >;
  /** Structured builder config (optional; compiles into `description`). */
  config?: CharacterConfig;
  /** Legacy managed-render seed retained for record compatibility. */
  seed?: number;
  /** What the character is, for casting by form (the Director's look pass). Absent: not recorded, cannot be cast by a pass. */
  castForm?: CharacterCastFormV1 | null;
  /** Drawn from another character in a look's medium (a cast variant). Absent on every other character. */
  derivedFrom?: CharacterDerivedFromV1 | null;
  /** Wardrobe/styling plans that can be assigned per scene. */
  looks?: CharacterLook[];
  /** Explicit default wardrobe link; null when no look is authoritative. */
  defaultLookId?: string | null;
  /** Historical freeform shot artifacts beyond the managed four views. */
  shots?: CharacterShot[];
  /** Persisted pose plan; no recovery generation lane currently consumes it. */
  pose?: CharacterPose;
  /** In-flight renders (one per view) while generating. */
  pending?: { view: CharacterView; promptId: string }[];
  /** Legacy single in-flight prompt id. */
  promptId: string | null;
  /**
   * Durable Run bookkeeping for the packaged reference lane.
   *
   * `Location` (:682-686) and `Item` (:718-722) have carried these since their
   * own promotions; `Character` had only `pending[]` and a legacy `promptId`,
   * because its renders were never Runs. No migration is needed — the store
   * parser tolerates absent keys, so existing records read as null.
   */
  lastRenderRunId?: string | null;
  /** The Run that produced the currently adopted reference image. */
  imageRunId?: string | null;
  /** Terminal error from the most recent matching render attempt. */
  renderError?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The lead character reference for a project (reused across shots). */
/*
 * `ProjectCharacter` -- the project-level "lead" cast snapshot -- was DELETED on
 * 2026-09-01 with #58's one-owner half, together with `Project.character`,
 * `Project.sceneCharacters` and `Shot.includeCharacter`. Cast has exactly one
 * owner now: `Shot.castMemberIds`, written by Build (from the storyboard band
 * and the panel's own words) and by the cast strip, both freezing
 * `Project.castDescriptors`. See the note on `castMemberIds`.
 */

/** Structured, game-like location configuration (compiled into the description). */
export interface LocationConfig {
  place?: string;
  timeOfDay?: string;
  weather?: string;
  lighting?: string;
  mood?: string;
  palette?: string;
  elements?: string;
}

/**
 * The four coverage angles generated for a location — a real scout shoots a
 * master, a performance-distance frame, a texture close-up, and a reverse.
 */
export type LocationView = "establishing" | "medium" | "detail" | "alternate";
export type LocationViews = Partial<Record<LocationView, ComfyRef | null>>;

/** The three slots a location's angles are kept in (lib/projects/location-angles.ts LOCATION_ANGLE). */
export type LocationAngleView = Exclude<LocationView, "establishing">;

/**
 * ONE ANGLE A LOCATION ASKED THE LAB TO DRAW (2026-11-17). A CANDIDATE: its
 * picture is the Lab Run's output and never a view until the artist keeps it
 * (`views[view]`, with `viewProvenance[view]`). Written when the Run is
 * admitted; the Run's own receipt (`/runs/<runId>`) is its evidence.
 */
export interface LocationAngleDraw {
  /** The Lab Run (`lab-run` resource) that draws it. */
  readonly runId: string;
  readonly kind: LocationAngleKind;
  /** The thing the angle looks toward, as asked. */
  readonly toward: string;
  /** Side only: the wall it stands beside. */
  readonly from: LocationAngleSide | null;
  /**
   * Where the viewpoint was asked to stand (`LOCATION_ANGLE_SETTINGS`, 2026-11-19), when the request stated it. Absent
   * on every drawing made before, and on any drawing asked without one: both are the measured room wording.
   */
  readonly setting?: LocationAngleSetting;
  readonly view: LocationAngleView;
  /** An edit of the location's picture, or a drawing from its words. */
  readonly method: "edit" | "draw";
  /** The exact words the Run binds. */
  readonly prompt: string;
  readonly seed: number;
  readonly packageId: string;
  readonly revisionId: string;
  readonly width: number;
  readonly height: number;
  /** An edit: the location's picture it edits, by its bytes, and the Run that drew that picture (null for an upload). */
  readonly picture: { readonly sha256: string; readonly byteLength: number; readonly imageRunId: string | null } | null;
  /** A drawing: the SHA-256 of the place lane's words it was drawn from, before the angle's clause. */
  readonly wordsSha256: string | null;
  readonly createdAt: string;
  /**
   * THE ARTIST'S PICK (2026-11-18, the owner: "picks never blocked by the GPU"). Recorded the moment the artist
   * presses it, while anything renders, because no render reads it: a drawing is copied into the location's
   * `coverage` only when the GPU is free (`PUT /api/locations/[id]/angles/picks`). False is an un-pick, which takes
   * the drawing out of coverage the same way. Absent on every drawing nobody picked.
   */
  readonly picked?: boolean;
  /** When the pick (or un-pick) was pressed. */
  readonly pickedAt?: string;
  /** The digest of the picture the artist picked: the Run's output, checked again when it is copied. */
  readonly pickedSha256?: string;
}

/** What a kept angle was made from: the draw, and the exact bytes kept (copied from the Run's output). */
export interface LocationViewProvenance extends Omit<LocationAngleDraw, "createdAt" | "picked" | "pickedAt" | "pickedSha256"> {
  readonly schema: "location-angle-keep-v1";
  /** The kept picture's SHA-256 and size, equal to the Run's recorded output. */
  readonly artifactSha256: string;
  readonly byteLength: number;
  readonly drawnAt: string;
  readonly keptAt: string;
}

/**
 * ONE KEPT VIEW OF A LOCATION, OF MANY (2026-11-18, the owner: "what if I want them all... and maybe more?").
 * `Location.coverage` is an ordered list of these, any number of each kind, appended when the artist keeps or picks a
 * drawing and removed when they un-pick it. The picture is the drawing's Run output, copied byte for byte under the
 * location's own folder and hashed again, exactly as a slot view was kept (`location-angle-keep-v1`).
 */
export interface LocationCoverageView {
  /** The drawing's Lab Run: one drawing is kept once. */
  readonly id: string;
  readonly kind: LocationAngleKind;
  readonly toward: string;
  readonly from: LocationAngleSide | null;
  readonly ref: ComfyRef;
  readonly artifactSha256: string;
  readonly byteLength: number;
  readonly keptAt: string;
  readonly provenance: LocationViewProvenance;
}

/**
 * Where a location made from another location's drawing came from ("make a view its own place", 2026-11-18): the
 * drawing, and the exact bytes adopted as its picture.
 */
export interface LocationPromotionProvenance extends Omit<LocationViewProvenance, "schema" | "keptAt"> {
  readonly schema: "location-view-promote-v1";
  /** The location the drawing was drawn of. */
  readonly locationId: string;
  readonly locationName: string;
  readonly promotedAt: string;
}

/**
 * One kept angle frozen onto a project's location descriptor
 * (`Project.locationDescriptors[id].views[slot]`): the picture a still binds,
 * its bytes, and the Lab Run that drew it (its kept provenance's `runId`).
 */
export interface FrozenLocationAngleView {
  readonly ref: ComfyRef;
  readonly artifactSha256: string;
  readonly byteLength: number;
  readonly runId: string;
}

/**
 * One of a location's kept COVERAGE views frozen onto a project's descriptor
 * (`Project.locationDescriptors[id].coverage`), by its exact bytes, with what it
 * looks toward so a still can say which it is (2026-11-18).
 */
export interface FrozenLocationCoverageView {
  /** The coverage view's id: the Lab Run that drew it. A still names it as its location input's `view`. */
  readonly id: string;
  readonly kind: LocationAngleKind;
  readonly toward: string;
  readonly from: LocationAngleSide | null;
  readonly ref: ComfyRef;
  readonly artifactSha256: string;
  readonly byteLength: number;
  readonly runId: string;
}

/** What this machine draws one kind of angle with (`GET /api/locations/[id]/angles`). */
export interface LocationAngleLane {
  readonly offered: boolean;
  readonly label: string;
  readonly packageId: string | null;
  readonly revisionId: string | null;
  /** Why this machine cannot draw it, in plain words; null when it can. */
  readonly refusal: string | null;
}

/** One drawing of an angle, as its Lab Run stands now. */
export interface LocationAngleCandidate {
  readonly runId: string;
  readonly kind: LocationAngleKind;
  readonly toward: string;
  readonly from: LocationAngleSide | null;
  /** Where its viewpoint was asked to stand, when stated (`LocationAngleDraw.setting`). */
  readonly setting?: LocationAngleSetting;
  readonly view: LocationAngleView;
  readonly method: "edit" | "draw";
  readonly prompt: string;
  readonly seed: number;
  readonly packageId: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
  readonly status: "drawing" | "drawn" | "failed" | "gone";
  readonly error: string | null;
  readonly output: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number } | null;
  /** This drawing is the slot's kept picture. */
  readonly kept: boolean;
  /** Why it cannot be kept now, in plain words; null when Keep is open. */
  readonly keepRefusal: string | null;
  readonly receiptPath: string;
  readonly labHref: string;
}

/** One angle of a location: its kept picture and its drawings. */
export interface LocationAngleSlot {
  readonly kind: LocationAngleKind;
  readonly label: string;
  readonly plain: string;
  readonly view: LocationAngleView;
  readonly method: "edit" | "draw";
  /** The slot's picture: kept here (with what it was made from), or stored before angles existed (provenance null). */
  readonly kept: { readonly ref: ComfyRef; readonly provenance: LocationViewProvenance | null; readonly stale: string | null } | null;
  /** Newest first. */
  readonly candidates: readonly LocationAngleCandidate[];
  readonly drawing: boolean;
}

/**
 * One kept view of a location as the studio reads it: a `coverage` entry, or a picture kept in a slot before a
 * location held many (`legacy`, read exactly as stored and never rewritten).
 */
export interface LocationCoverageReadingEntry {
  /** A coverage view: its id (the drawing's Run). A legacy view: its slot (medium, detail or alternate). */
  readonly id: string;
  readonly legacy: boolean;
  readonly kind: LocationAngleKind;
  /** The slot this kind's legacy view lives in. */
  readonly view: LocationAngleView;
  readonly method: "edit" | "draw";
  /** Null only for a legacy view stored before angles existed. */
  readonly toward: string | null;
  readonly from: LocationAngleSide | null;
  readonly ref: ComfyRef;
  readonly artifactSha256: string | null;
  readonly byteLength: number | null;
  readonly keptAt: string | null;
  /** The Lab Run that drew it; null for a legacy view stored before angles existed. */
  readonly runId: string | null;
  /** Why it no longer matches what the location is now (an earlier picture, earlier words); null when it does. */
  readonly stale: string | null;
  readonly provenance: LocationViewProvenance | null;
  readonly receiptPath: string | null;
}

/** One drawing of a location's views, as its Lab Run stands now (`GET /api/locations/[id]/angles`, `drawings`). */
export interface LocationAngleDrawing {
  readonly runId: string;
  readonly kind: LocationAngleKind;
  readonly toward: string;
  readonly from: LocationAngleSide | null;
  /** Where its viewpoint was asked to stand, when stated (`LocationAngleDraw.setting`). */
  readonly setting?: LocationAngleSetting;
  readonly view: LocationAngleView;
  readonly method: "edit" | "draw";
  readonly prompt: string;
  readonly seed: number;
  readonly packageId: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
  readonly status: LocationAngleCandidate["status"];
  /** The Lab Run's own state (admitting, queued, claimed, running, succeeded, ...); null when the Run is gone. */
  readonly runStatus: string | null;
  readonly error: string | null;
  readonly output: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number } | null;
  /** The artist picked it (`PUT .../angles/picks`). */
  readonly picked: boolean;
  /** Its picture is one of the location's kept views (coverage, or a legacy slot it was kept in). */
  readonly inCoverage: boolean;
  /** Picked, not in coverage yet: it is copied in when the GPU is free. */
  readonly pickWaiting: boolean;
  /** Un-picked by the artist, still kept: it is taken out when the GPU is free. */
  readonly unpickWaiting: boolean;
  /** Why it cannot be picked now, or why its pick cannot be applied, in plain words; null when nothing stands in the way. */
  readonly pickRefusal: string | null;
  /** Why it no longer matches what the location is now; null when it does. */
  readonly stale: string | null;
  readonly receiptPath: string;
  readonly labHref: string;
}

/** The drawing the GPU is on now, so a studio can attach `/api/comfy/events` sampler progress (its `prompt_id` is the runId). */
export interface LocationAngleProgress {
  readonly runId: string;
  readonly status: string;
  readonly startedAt: string | null;
}

/** A location's angles (`GET /api/locations/[id]/angles`). */
export interface LocationAngleReading {
  readonly locationId: string;
  readonly name: string;
  /** The location's own picture: the Wide every angle sits beside. */
  readonly wide: ComfyRef | null;
  /** The picture's own words, split into phrases a view can look toward (a chip each). */
  readonly words: readonly string[];
  /** Every kept view: legacy slot pictures first (marked `legacy`), then coverage in the order it was kept. */
  readonly coverage: readonly LocationCoverageReadingEntry[];
  /** Every drawing remembered, newest first. */
  readonly drawings: readonly LocationAngleDrawing[];
  /** Picks waiting for the GPU to be free before they are copied into coverage. */
  readonly pendingPicks: number;
  /** Un-picks waiting for the GPU to be free before they leave coverage. */
  readonly pendingUnpicks: number;
  /** Something is waiting and the GPU is busy now; the next read or pick that finds it free applies it. */
  readonly waitingForGpu: boolean;
  /** The drawing being drawn now, or null. */
  readonly progress: LocationAngleProgress | null;
  /** Per kind (side, closer, reverse): the newest kept picture and that kind's drawings (the References card reads these). */
  readonly angles: readonly LocationAngleSlot[];
  readonly lanes: { readonly edit: LocationAngleLane; readonly draw: LocationAngleLane };
  /**
   * THE LOCATION'S OWN PICTURE, WHILE IT HAS NONE (owner's film, 2026-11-19: "Draw the suggested views" was refused
   * "has no picture to edit yet", and the only way on was Canvas › Locations). A side or a closer is an edit of this
   * picture, so it is drawn first. Null once the location has its picture; absent on a reading from before it existed.
   */
  readonly picture?: LocationPictureNeed | null;
  /** The words another part of this place is drawn from, before its clause; null when they do not fit the slot. */
  readonly placeWords?: string | null;
  /** The words its main picture was drawn from where it was drawn here (the kept draw's), else its description (owner, 2026-12-05: ideas named a rock pass under a picture of a lake). */
  readonly pictureWords?: string;
  /** How its own picture was made: the Lab take it was chosen from, or the record of the Run that drew it, where known. */
  readonly wideMade?: { readonly labRun: string | null; readonly receipt: string | null } | null;
}

/**
 * What drawing a location's missing picture takes: the exact request its studio in Canvas › Locations sends by default
 * (`POST /api/locations/[id]/render`: the place's words, its world's look, the establishing clauses, this machine's
 * place size), whether one is being drawn now, and why the last one did not finish.
 */
export interface LocationPictureNeed {
  /** An establishing Run of this location is admitted and not yet settled. */
  readonly drawing: boolean;
  /** The request a press sends; null when the place's words do not fit the picture's prompt (`refusal` says why). */
  readonly request: { readonly prompt: string; readonly width: number; readonly height: number } | null;
  readonly refusal: string | null;
  /** The last establishing Run's failure, in its own words; null when none failed. */
  readonly error: string | null;
}

/**
 * A lighting/time-of-day variant of a location (a "look") — the same place
 * shot under different light (golden hour, night neon, …). The description is
 * a lighting fragment ONLY (light quality/color/mood); it never changes the
 * place itself. Text drives the render; `image` is this look's own reference.
 */
export interface LocationLook {
  id: string;
  label: string;
  /** Lighting fragment woven after the location description in shot prompts. */
  description: string;
  /** Reference render of the location under this light. */
  image: ComfyRef | null;
  /** In-flight render prompt id for the look's reference. */
  promptId?: string | null;
}

/**
 * The artist's explicit picks of existing library records for one film
 * (`Project.filmLibrary`). A type alias, not an interface, so a reader may view
 * it as a plain record (`components/workspace/use-film-library.ts` does).
 */
export type FilmLibraryPicks = {
  locationIds: string[];
  characterIds: string[];
  /**
   * SWAP OR REMOVE ANYTHING IN YOUR WORLD WITHOUT STARTING OVER (owner,
   * 2026-11-16: "if I removed bandwidth because it was the wrong one... make it
   * optional but also make sure it doesnt impact anything down the road"). A
   * film-level change to a record the film uses, adopted or picked, by the
   * record's id: a replacement library id of the same kind ("Swap for…"), or
   * null ("Remove from this film"). The adopted story's text and every pick
   * stay exactly as stored; `filmLibrarySelection` applies these. Absent on
   * every project made before it existed, and whenever nothing was changed.
   */
  overrides?: FilmLibraryOverrides;
};

/** Per kind: the changed record's id, to its replacement's id or null (removed). */
export type FilmLibraryOverrides = {
  locations?: Record<string, string | null>;
  characters?: Record<string, string | null>;
};

/** A reusable location/scene setting in the global library. */
export interface Location {
  id: string;
  name: string;
  description: string;
  config?: LocationConfig;
  /**
   * The world this place belongs to (2026-09-29): a top-level Location's id.
   * Absent on a world, and on every Location made before places existed. One
   * level only: a place holds no places. Deliberately NOT in the establishing
   * source snapshot, so no Run's source hash moves.
   */
  parentId?: string | null;
  /**
   * A world's look (2026-09-29): material, light and mood words that every
   * place inside it carries after its own words in its default prompt. Never
   * the world's layout, which drew every place as the world's own room
   * (MEASURED_REFERENCE §8cl). Only a world holds one. Not in the establishing
   * source snapshot: it feeds a PLACE's prompt, which its Run records verbatim.
   */
  worldLook?: string | null;
  /** Primary reference (the establishing view); kept for backward compat + linking. */
  image: ComfyRef | null;
  /** The 4-angle coverage set. */
  views?: LocationViews;
  /**
   * What each KEPT angle was made from (2026-11-17). A view with no entry is a
   * picture stored before angles existed, read exactly as before.
   */
  viewProvenance?: Partial<Record<LocationAngleView, LocationViewProvenance>>;
  /** The angles drawn for it, oldest first: candidates until kept (2026-11-17). */
  angleDraws?: LocationAngleDraw[];
  /** New main pictures drawn for it, newest last (owner, 2026-12-05: "we should have some control on those generations"). */
  pictureDraws?: LocationPictureDraw[];
  /** The drawing its picture came from, when it came from one of `pictureDraws`. */
  pictureDrawRunId?: string;
  /**
   * Its kept views, in the order they were kept: any number of each kind (2026-11-18). A slot view above
   * (`views[slot]`) is a picture kept before a location held many; it stays as stored and reads beside these.
   */
  coverage?: LocationCoverageView[];
  /** Made from another location's drawing ("make a view its own place"); absent on every other location. */
  promotedFrom?: LocationPromotionProvenance;
  /**
   * Made for a film's place from the picture its chosen look drew of it (2026-12-04), which the place is then written from.
   * Absent on every other location. Not in the establishing source snapshot.
   */
  filmPlace?: { readonly projectId: string; readonly placeId: string; readonly conceptId: string; readonly pictureSha256: string };
  /** Lighting/time-of-day variants that can be assigned per scene. */
  looks?: LocationLook[];
  /** In-flight renders (one per view) while generating coverage. */
  pending?: { view: LocationView; promptId: string }[];
  /** Legacy single in-flight prompt id. */
  promptId: string | null;
  /** Most recent durable Run admitted for the establishing reference. */
  lastRenderRunId: string | null;
  /** Durable Run that produced the currently adopted establishing image. */
  imageRunId: string | null;
  /** Terminal error for the most recent matching establishing attempt. */
  renderError: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Exact location fields frozen before one establishing-reference Run. */
export interface LocationEstablishingSourceSnapshot {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly config: Readonly<LocationConfig> | null;
}

/**
 * A tagged reference card on the project's Canvas board (director's reference
 * board): a style frame, prop, wardrobe piece, motif — or anything the user
 * invents next. `type` is a FREE string on purpose: the suggested types ship as
 * data (see design-board.ts DESIGN_ASSET_TYPES), so a custom type is exactly as
 * first-class as a built-in one. Text drives the render; `image` is a preview.
 */
export interface DesignAsset {
  id: string;
  /** Free-form type tag ("style", "prop", … or any custom string). */
  type: string;
  name: string;
  /** Natural-language description — woven into shot prompts by prompt role. */
  description: string;
  /** Reference render for the card (Z-Image). */
  image: ComfyRef | null;
  /** In-flight render prompt id for the card's reference. */
  promptId: string | null;
  /** Most recent durable Run admitted for this item's reference render. */
  lastRenderRunId: string | null;
  /** Durable Run that produced the currently adopted reference image. */
  imageRunId: string | null;
  /** Terminal error for the most recent matching render attempt. */
  renderError: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Exact item fields frozen into a reference-render Run before admission. */
export interface ItemRenderSourceSnapshot {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly description: string;
}

/** A song attached to a project + its analysis. */
/** A time-aligned sung line from local Whisper transcription. */

/** Locally transcribed lyrics — the ground truth for where singing happens. */

/** Verdict from the post-render QA gate (keyframe inspection + retakes). */
/**
 * A PRODUCER's note on a rendered take: what worked, what did not.
 *
 * Deliberately separate from `ShotQa`, which is an automated measurement
 * (sharpness/contrast/face-height/text-area with a pass/fail) built when every
 * LTX 2.3 take had to be scored against a WAN one. That comparison is over, and
 * its gate had no live writer, so it froze every project at a permanent BLOCK.
 *
 * This replaces the gate's PURPOSE, not its mechanism. It is optional, never
 * blocks the pipeline, and is written only by the person who watched the clip.
 * It is bound to the exact artifact reviewed, so a re-render does not inherit
 * last week's opinion — the same trap the automated gate documented and then
 * fell into by matching on shot id alone.
 *
 * Every saved review also appends to the preference ledger
 * (data/preferences.jsonl), which already exists to collect exactly this: the
 * accept/reject signal that funds a future look-LoRA and makes the pipeline a
 * glass box after the fact.
 */
export interface ShotReview {
  /** The producer's call on this take. "undecided" is a real, storable answer. */
  verdict: "keep" | "reshoot" | "undecided";
  /** Free text: what worked, what did not. May be empty when a verdict is enough. */
  notes: string;
  /** ISO timestamp of the review. */
  at: string;
  /**
   * The exact clip filename reviewed. A review whose filename no longer matches
   * the shot's current clip is STALE and must be shown as such rather than
   * silently vouching for a take nobody watched.
   */
  clipFilename: string | null;
}

export interface ShotQa {
  verdict: "pass" | "fail";
  /** Composite 0..1 — used to keep the best take when all retries fail. */
  score: number;
  reasons: string[];
  retries: number;
  measured: {
    sharpness: number;
    contrast: number;
    faceHeightRatio: number;
    textAreaRatio: number;
  };
  at: string;
  /** Receipt contract and exact artifact binding; absent on legacy QA rows. */
  gateVersion?: string | null;
  keyframeFilename?: string | null;
  phash?: string | null;
}

/**
 * The last server-issued Guided candidate explicitly accepted as exact Shot
 * text. The candidate itself is immutable project-store evidence; this small
 * pointer lets later manual edits remain legal while provenance becomes
 * modified-after-guidance instead of being erased.
 */
export interface AcceptedPromptCandidatePointer {
  readonly version: 1;
  readonly authorship: "guided";
  readonly candidateId: string;
  readonly candidateSha256: string;
  readonly acceptedPromptSha256: string;
  readonly acceptedAt: string;
}

/** The still a landing's still was edited from: see `Shot.keyframeOpening`. */
export interface ShotKeyframeOpening {
  /** The Run that drew THIS shot's still: the record is read only while it is the shot's `keyframeRunId`. */
  readonly keyframeRunId: string;
  /** The shot before it in its scene, whose still this one edits. */
  readonly shotId: string;
  /** The Run that drew that shot's still, as the landing's accepted direction bound it. */
  readonly runId: string;
  /** That shot's still, as the landing's accepted direction bound it. */
  readonly keyframe: ComfyRef;
}

/** What in the R&D Lab a still sent to a shot was: see `Shot.keyframeLabOrigin`. */
export type ShotKeyframeLabSource =
  /** A Lab Run's own picture: a still or an edit. */
  | { readonly kind: "lab-run-output" }
  /** One frame of a Lab take, decoded from the take's own file ("Use this frame"). */
  | { readonly kind: "take-frame"; readonly frame: number; readonly ptsSeconds: number | null; readonly takeSha256: string }
  /** A picture in the Lab's input store with no Lab-made origin recorded (an upload). */
  | { readonly kind: "lab-input" };

/** The shot as it was before its first Lab still: what "Put the previous still back" restores. */
export interface ShotKeyframeLabPrevious {
  readonly keyframe: ComfyRef | null;
  readonly keyframeRunId: string | null;
  readonly clip: ComfyRef | null;
  readonly clipRunId: string | null;
  readonly clipEdit: TimelineEdit | null;
  readonly output: ComfyRef | null;
  readonly stage: PipelineStage;
  readonly status: ShotStatus;
}

/** A still sent from the R&D Lab: see `Shot.keyframeLabOrigin`. */
export interface ShotKeyframeLabOrigin {
  readonly version: 1;
  /** The keyframe file this record belongs to: it is read only while this is the shot's `keyframe`. */
  readonly keyframe: ComfyRef;
  /** The picture's bytes, which the keyframe file holds unchanged. */
  readonly sha256: string;
  readonly byteLength: number;
  /** The Lab Run behind the picture: the Run that drew it, or the take a frame was saved from. Null for an upload. */
  readonly labRunId: string | null;
  readonly from: ShotKeyframeLabSource;
  readonly sentAt: string;
  /** The shot before its FIRST Lab still (a second send keeps it); null only on a record that never had one. */
  readonly previous: ShotKeyframeLabPrevious | null;
}

/** The picture an adopted bridge take ends on: see `Shot.clipLanding`. */
export interface ShotClipLanding {
  /** The take this belongs to: the Run that rendered it, equal to the shot's `clipRunId` while it is the clip. */
  readonly clipRunId: string;
  /** The shot the take lands on. */
  readonly shotId: string;
  /** That shot's keyframe when the take was admitted. */
  readonly keyframe: ComfyRef;
}

export interface Shot {
  /** Explicitly accepted next-still instruction and frozen image roles. Historical Runs retain their own sources. */
  stillDirection?: import("./artist-still-direction").StillDirection | null;
  /**
   * Which model draws this Shot's next still (#165). Absent or null is the
   * default every machine uses (Qwen-Image-Edit with images, Z-Image with
   * words); a FLUX.2 klein choice is DGX Spark only. Inside the artist still's
   * source snapshot, so it cannot change under a queued still.
   */
  stillEngine?: import("./still-engine").StillEngine | null;
  id: string;
  index: number;
  label: string;
  section: string;
  energy: Energy;
  /** Legacy opening-frame text and compatibility draft. Artist-intent Runs bind stillDirection.exactInstruction. */
  prompt: string;
  /**
   * Exact continuous-action prompt used by the sovereign LTX I2V workflow.
   * Absent on legacy Shots, which continue to use `prompt` for both stages.
   */
  motionPrompt?: string | null;
  /** Image 1 for the explicit conditioned still action; absent keeps the selected source. */
  conditionedReferenceView?: "source" | "body";
  /** Absent on legacy/Exact Shots. Not writable through the public edit list. */
  promptAuthorship?: AcceptedPromptCandidatePointer | null;
  /** When true, the shot inherits the project's resolved negative prompt. */
  useProjectNegative: boolean;
  /** Only used when useProjectNegative is false. */
  negativeOverride: string;
  /** The still's seed (and, on a Shot with no `motionSeed`, its clip's too). */
  seed: number;
  /**
   * The clip's own seed (2026-12-01). Absent or null: the clip is animated with `seed`, as every Shot recorded before.
   * Read it through `motionSeedOf` (`lib/projects/shot-seeds.ts`); a change to `seed` pins it first.
   */
  motionSeed?: number | null;
  refineSeed: number;
  durationSeconds: number;
  fps: number;
  width: number;
  height: number;
  mode: RenderMode;
  /** Which engine animates the keyframe into a clip. */
  method: ShotMethod;
  /**
   * Motion-engine choice for method="motion". null/absent = Automatic, which
   * resolves to LTX at any length. The old "LTX to a fixed length, WAN beyond"
   * split was the 2.3 engine's fixed-length VRAM ceiling, not a property of the
   * shot, and it also sent long unpinned shots to a fenced lane and failed them.
   *
   * An explicit "wan" pin is REFUSED, not honoured -- that lane was deleted in
   * ab87ed5, templates and weights included. It is still RESOLVED as stored (see
   * `MotionEngine` above for why narrowing the type was tried and reverted) so
   * that a stored pin reaches the refusal instead of silently rendering on the
   * shipping lane. No stored Shot carries one today; 0 of 10 as of 2026-08-30.
   */
  motionEngine?: MotionEngine | null;
  /**
   * Which LTX Workflow Package renders this shot ("ltx-i2v" | "ltx25-i2v").
   * Absent = inherit the project default, which itself falls back to the
   * qualified 2.3 lane. Pinning "ltx25-i2v" opts this shot into the unqualified
   * 2.5 candidate lane — a deliberate producer choice to generate evidence, not
   * a quality setting.
   */
  ltxPackageId?: string | null;
  /** Per-shot override of the project's LTX render budget. Absent = inherit. */
  ltxRenderBudgetId?: string | null;
  /**
   * How firmly the keyframe governs the take (LTX 2.5 `LTXVImgToVideoInplace.strength`,
   * template default 0.7). Higher holds the still's composition and identity;
   * lower frees the model to move away from it. null/absent = template default.
   * 2.3 has no equivalent slot and ignores this.
   */
  ltxKeyframeStrength?: number | null;
  /**
   * Compression applied to the keyframe before conditioning (LTX 2.5
   * `LTXVPreprocess.img_compression`, template default 18). Softens a too-crisp
   * still so the model does not fight it. null/absent = template default.
   */
  ltxInputCompression?: number | null;
  /**
   * Motion speed for the Slow Motion Control lane (`ltx25-i2v-speed`), template
   * default 0.2. The graph derives the model's motion rate as `fps / speed` and
   * feeds it to the conditioning alone, so the take keeps its length and normal
   * playback while the action renders as though filmed faster. 1.0 is real time,
   * 0.5 is 2x slow, 0.2 is 5x slow. null/absent = template default. Every other
   * package declares no speed slot and ignores this.
   */
  ltxSpeed?: number | null;
  /**
   * Superseded clip takes, newest last (capped) — every re-render used to
   * overwrite the only ref while the old file still existed on disk, making
   * "the previous take was better" a one-way door.
   */
  takes?: { clip: ComfyRef; clipRunId?: string | null; createdAt: string; clipEdit?: TimelineEdit | null }[];
  /**
   * Per-shot pose wireframe: the posed skeleton drives the KEYFRAME through
   * the structure-only ControlNet (z-image-pose) — blocking locked, prompt
   * keeps owning identity. imageName = the control PNG in ComfyUI's input
   * dir; joints kept for re-editing.
   */
  pose?: { joints: PoseJointMap; strength: number; imageName: string } | null;
  /**
   * Per-shot Motion Polish PREVIEW (deterministic interpolation + light
   * sharpening on this clip). The field name is retained for stored-record
   * and API compatibility. Legacy records have no receipt; current records do.
   * Cleared automatically when a new take lands.
   */
  enhancedClip?: LegacyEnhancedClipPreview | MotionPolishPreview | null;
  /** Legacy managed-path prompt rewrite. Retained for record compatibility;
   * excluded from the trusted untouched-template baseline. */
  ltxProse?: string | null;
  /** Legacy source text used by the rewrite cache. */
  ltxProseSource?: string | null;
  /**
   * Preserved legacy managed-path audio override. "off" renders VIDEO-ONLY —
   * cleaner previews, faster, and LOWER peak VRAM (no audio tokens at the sampler
   * peak, the OOM class). Absent = inherit the legacy project default. This does
   * not mutate the sovereign public-alpha graph, whose joint audio is template-
   * owned. Clip audio is preserved at export.
   *
   * CORRECTED 2026-08-19: this used to read "At export, a project song replaces
   * clip audio" while THERE WAS NO PROJECT SONG — `Project.audio` and its readers
   * were removed in `5ef86bd`, and the audio analysis lane (`lib/audio/`) in
   * `efeeade`. The line described a lane that did not exist, which is precisely
   * how a myth regenerates six months later.
   *
   * CORRECTED AGAIN 2026-09-02: there is a song lane now, and it is `Project.song`
   * -- a measured file, no analysis. When a project carries one, export muxes it
   * over the clips (`projectSongRef`); without one, clip audio is preserved.
   *
   * The `[[ltx-nvfp4-freeze-fix]]` reference is also dead — the LTX_BASE=nvfp4
   * swap and the 20 GiB VRAM floor it unlocked were deleted with 2.3 and must
   * never return (the 2.5 int8 transformer needs ~24 GiB).
   *
   * RETIRED 2026-11-23 (owner decision A): read by no compiler, and now refused
   * at the PATCH (`LTX_VIDEO_ONLY_RETIRED`). A stored value stays readable and
   * stays in the keyframe snapshots that recorded it; it changes no render.
   */
  ltxAudio?: LtxAudioMode;
  /**
   * KEEP THIS CLIP'S OWN AUDIO UNDER THE SONG (#18, 2026-09-02). LTX renders
   * joint audio -- rain, room tone, traffic -- and when a project carries a
   * song that audio used to be dropped whole. Opting in per shot mixes it
   * under the song bed at the song's `ambienceGain`, ducked by the song. Per
   * shot and default OFF, because generated ambience is never auto-mixed
   * without the producer choosing it (#18's rule). Without a song this does
   * nothing: the clips' audio is already the master's. Not in any snapshot.
   */
  keepAmbience?: boolean;
  /** The line this shot speaks (`ShotVoiceLine`). Absent or null: the shot speaks nothing. Not in any snapshot. */
  voiceLine?: ShotVoiceLine | null;
  /** Per-shot quality override — null/absent inherits the project tier. */
  renderQuality?: RenderQuality | null;
  promptEnhance: boolean;
  /** Camera-move id (see CAMERA_MOVES) injected into the render prompt. "" = auto. */
  cameraMove?: string;
  /** Storyboard/Director intent only. Render Recipes do not consume this field. */
  direction?: ShotDirectionV1 | null;
  /**
   * Producer boundary intent before this shot. Recipe/capability layers decide
   * whether a mode is executable; the UI never hard-codes a template node.
   */
  boundaryMode?: ShotBoundaryMode | null;
  /** Which scene (musical section) this shot belongs to, for By-Scene grouping. */
  sceneNumber?: number;
  /** Exact reviewed Scene Builder plan item that created this draft Shot. */
  sceneBuilderProvenance?: SceneBuilderShotProvenanceV1;
  /**
   * The storyboard panel this Shot was built from, when it was.
   *
   * PLANNING ONLY, and modelled on `sceneBuilderProvenance` directly above,
   * which is the proven pattern for a Shot field no hashed snapshot reads. Both
   * keyframe snapshot builders enumerate the Shot fields they read by hand
   * rather than hashing the record, so an unlisted key moves no digest --
   * asserted against the real builders in
   * `tests/storyboard-board-sha-invariance.test.mjs` rather than assumed.
   *
   * It buys two things. The processor's idempotence becomes PRECISE -- it can
   * skip panels already built instead of refusing any project that has shots --
   * and a Shot with no keyframe yet can SHOW its sketch, which is the first half
   * of "shown but not allowed to animate". The second half is already free,
   * because the clip lane refuses a Shot with no keyframe.
   *
   * Not in the public edit list: a browser must not be able to fabricate
   * provenance.
   */
  storyboardPanelId?: string | null;
  /**
   * Snapshot of the accepted Film planning projection; still words remain a draft until image preview/accept. Dialogue
   * remains unvoiced. `film.sceneId` is the STORY UNIT; the Director's scene is `film.directorSceneId` (with
   * `film.shotId`, the Shot's `{sceneId, planShotId}` on the timeline), present when the timing stores scene ids.
   */
  film?: FilmPanelMetadataV1;
  /**
   * What seeded this shot's LAST motion render: its own generated keyframe, a
   * journey handoff (previous shot's final frame), or a handoff that drifted
   * past the blur threshold and was re-ground through Z-Image img2img.
   */
  keyframeSource?: "generated" | "handoff" | "handoff-reground";
  /**
   * THE SKETCH THE STILL WAS MADE FROM (2026-09-03), server-set on adoption
   * by the sketch lane and cleared by any other still lane. Kept so the
   * artist sees the sketch beside the still and can redo the sketch, then the
   * still, then the take; when the panel's art no longer names this run id,
   * the still is from an older sketch and the table says so.
   */
  keyframeSketch?: {
    readonly panelId: string;
    readonly ref: ComfyRef;
    readonly runId: string | null;
    readonly sourceSha256: string;
  } | null;
  /**
   * SHA-256 of the from-sketch INSTRUCTION this still was adopted under.
   * Server-set beside `keyframeSketch`. Compared to the live composer so a
   * still goes stale when the words, the look, or the finish move. The full
   * source SHA cannot be used: it includes `priorMedia.keyframe`, which is
   * the still we just adopted, so every still would look stale the moment it
   * landed. Sketch redraws are a different tell (`keyframeSketch.runId`).
   * Unlisted in the keyframe snapshot builders. Cleared when any other still
   * lane adopts.
   */
  keyframeFromSketchInstructionSha256?: string | null;
  /**
   * Join QA verdict for the boundary INTO this shot (vs the previous shot's
   * clip), cached by the exact clip pair so re-checks are free until a take
   * changes. Server-set by the continuity analyzer.
   */
  joinQa?: {
    pair: string;
    ssim: number | null;
    msad: number | null;
    verdict: "continuous" | "suspect" | "broken";
    at: string;
  } | null;
  referenceImage: ComfyRef | null;
  status: ShotStatus;
  promptId: string | null;
  output: ComfyRef | null;
  error: string | null;
  // ── 2-stage pipeline (keyframe → LTX 2.5 clip) ──
  stage: PipelineStage;
  /** Generated storyboard keyframe (Z-Image output). */
  keyframe: ComfyRef | null;
  /** Explicit reference-only video input. It is never an opening keyframe. */
  ingredientsReferenceSheet?: IngredientsReferenceSheet | null;
  /** Durable Workflow Package Run that produced `keyframe`; null on legacy/manual stills. */
  keyframeRunId?: string | null;
  /**
   * WHICH STILL THIS LANDING'S STILL WAS EDITED FROM (MEASURED_REFERENCE
   * §8bw), written when a still is adopted from an accepted direction whose
   * composition is a landing: the shot before it and that shot's still as the
   * direction bound them. It belongs to the still named by `keyframeRunId` and
   * is read only while that still is the shot's, so a still swapped in by any
   * other path is never judged by it. What lets a landing's still go stale
   * when its opening's still is redrawn, cleared or moved
   * (`landingStillOpeningChange`); absent on every other still. Server-set,
   * optional on read, and in no source snapshot.
   */
  keyframeOpening?: ShotKeyframeOpening | null;
  /**
   * WHERE THIS STILL CAME FROM WHEN THE R&D LAB SENT IT (2026-09-27, "Send
   * to shot"): the Lab Run and the picture's SHA-256, a saved frame's index
   * and time, and what the shot held before its first Lab still, so that
   * still (with the clip it had) can be put back. It belongs to the keyframe
   * file it names and is read only while that file is the shot's `keyframe`
   * (`shotKeyframeLabRecordIsLive`), so a still adopted by any other lane is
   * never described by it. Server-set by `commitShotKeyframeAdoption`,
   * optional on read, and in no source snapshot.
   */
  keyframeLabOrigin?: ShotKeyframeLabOrigin | null;
  /** Final animated clip (WAN S2V output). */
  clip: ComfyRef | null;
  /** Durable render-run id that produced `clip`; absent/null on legacy clips. */
  clipRunId?: string | null;
  /**
   * WHICH PICTURE THIS SHOT'S BRIDGE CLIP ENDS ON (#172), written when a
   * bridge take is adopted: the shot it landed on and that shot's keyframe as
   * the Run froze it (the snapshot's `bridgeEndSource`). It belongs to the take
   * named by `clipRunId` and is read only while that take is the shot's clip,
   * so a take swapped in by any other path is never judged by it. What lets an
   * ADOPTED bridge go stale when its landing still is retaken, cleared or
   * deleted (`bridgeClipLandingChange`); absent on every other clip.
   */
  clipLanding?: ShotClipLanding | null;
  /**
   * THE LEAD EACH OF THIS SHOT'S TAKES WAS RENDERED WITH, by the Run that rendered it (owner, 2026-12-06: the still 0.6 s
   * before anything moves; `film-clip-handle`). Written at adoption for a Film clip asked for with a lead; the cut starts
   * the current clip that far in (`shotClipInSeconds`) only while its Run is the one recorded, so a take put back keeps
   * its own start, and a clip rendered before (no entry) plays from its first frame as it always did. Server-written.
   */
  clipLeads?: Readonly<Record<string, number>> | null;
  /** Editorial source selection for this exact take. Does not change generation intent. */
  clipEdit?: TimelineEdit | null;
  /** The clip before any LTX Retake take was promoted into `clip` — so "use this
   * take" is non-destructive and "revert to original" always works. */
  originalClip?: ComfyRef | null;
  /** Originating Run for `originalClip`; null/absent means legacy/unreceipted. */
  originalClipRunId?: string | null;
  originalClipEdit?: TimelineEdit | null;
  /** Per-shot audio slice that drives the clip (input ref in ComfyUI). */
  audio: ComfyRef | null;
  /** Slice range (seconds) into the project song, for the lip-sync method. */
  audioStart: number | null;
  audioEnd: number | null;
  /**
   * SLIP: play the rendered take from this many seconds in.
   *
   * The owner's request, 2026-09-22: a generated take often does not settle
   * immediately — "shot two drifts a bit and doesn't lock until 4 seconds into
   * the shot" — and the settled part is the part worth cutting to.
   *
   * It changes WHICH FRAMES PLAY and nothing else. The shot keeps its index,
   * its slot on the timeline and its length, so a cut planned onto a beat stays
   * on that beat. That separation is the point: the beat cut owns WHERE the cut
   * lands, this owns WHAT is playing when it does.
   *
   * Absent or 0 means play from the first frame. Clamped at export against the
   * clip's real length, which is the only place that length is known.
   */
  clipStartSeconds?: number | null;
  /**
   * SOFT CUT INTO THIS SHOT: dissolve length in seconds from the previous shot.
   * Absent or 0 is a hard cut, which is what every shot is until an artist says
   * otherwise (owner, 2026-09-23: "some should be soft cuts, hard cuts").
   *
   * THIS SHOT MUST BE RENDERED THAT MUCH LONGER THAN ITS SLOT. A dissolve
   * overlaps two clips, so the film SHORTENS by its length and every later cut
   * slides earlier — which on a beat-cut film is the entire feature lost, at
   * ~12 ms of accuracy. Carrying the handle on the incoming clip and ending the
   * dissolve ON the planned cut keeps the film exactly the sum of its slots.
   * `ltxClipSecondsForRender` is the one place that adds it.
   */
  transitionInSeconds?: number | null;
  /** Last QA-gate verdict for the current keyframe (server-written). */
  qa?: ShotQa | null;
  /** The producer's optional note on the rendered take. Never gates a render. */
  review?: ShotReview | null;
  /** ComfyUI prompt id of the in-flight keyframe render. */
  keyframePromptId: string | null;
  /**
   * THE ONE OWNER OF A SHOT'S CAST (global character library ids), since
   * 2026-09-01 (#58). Absent reads as [] -- there is nothing left to inherit
   * from: `project.sceneCharacters`, `project.character` and the per-shot
   * `includeCharacter` toggle were deleted with the resolution chain that ran
   * shot -> scene -> project lead. Six writers of "who is in this shot" became
   * two: Build, which writes the storyboard band's declared cast united with
   * the names in a panel's own words, and the cast strip. Both go through
   * `updateShot`, which freezes `project.castDescriptors` for every id, so the
   * conditioned keyframe lane always finds the identity it binds.
   *
   * The first id is the PRIMARY: it is the identity image 1 binds.
   */
  castMemberIds?: string[];
  /** Configuration-only Canvas validation case; never grants render authority. */
  validationCase?: {
    version: 1;
    blueprintSha256: string;
    testId: string;
    objective: string;
    readiness: "ready" | "planning-only" | "blocked";
    animationReadiness?: "after-keyframe" | "planning-only" | "blocked";
    blockers: Array<{ code: string; message: string }>;
    animationBlockers?: Array<{ code: string; message: string }>;
  };
  createdAt: string;
  updatedAt: string;
}

/** One cast person's outfit for one film (`Project.filmOutfits`). */
export interface FilmOutfitV1 {
  readonly version: 1;
  /** The garments, in the artist's words or the chosen Canvas look's: "ripped black denim jacket, faded green band tee". */
  readonly text: string;
  readonly source: { readonly kind: "artist" } | { readonly kind: "canvas-look"; readonly lookId: string };
  readonly updatedAt: string;
}

/**
 * ONE STILL OF A CAST PERSON IN AN OUTFIT AT ONE PLACE OF THE FILM (`Project.filmOutfitPreviews`, owner 2026-12-06: "based
 * on the location make a recommendation for the outfit... and show the preview"). A preview, never a shot's still: it is
 * drawn by the guarded worker from the place's picture and her reference with the outfit's words, receipted, and shown on
 * the Still step's outfit card. Approving the outfit saves this picture as the Look's picture on her Canvas.
 */
export interface FilmOutfitPreviewV1 {
  readonly version: 1;
  /** The Run's resource id. */
  readonly id: string;
  readonly characterId: string;
  readonly placeId: string;
  /** The garments the preview was drawn with. */
  readonly text: string;
  /** The exact words the still was drawn from. */
  readonly words: string;
  readonly sourceSha256: string;
  readonly runId: string | null;
  readonly image: ComfyRef | null;
  readonly imageSha256: string | null;
  readonly imageByteLength: number | null;
  readonly error: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Project {
  /** Written atomically with an explicit Director story adoption; never public PATCH input. */
  directorStoryAdoption?: {
    version: 1;
    proposalMessageId: string;
    contentSha: string;
    sourceSha: string;
    userMessageId: string;
    requestId: string;
    adoptedAt: string;
    planningJobId: string | null;
    /**
     * The artist's brief this adoption replaced, kept word for word (story-identity U3, 2026-11-23): adoption empties
     * the brief so the story is the film's one source of words, and the eval found the replaced idea kept nowhere on
     * the project. Absent on markers written before then, and when no brief was replaced. A later adoption that
     * replaces no brief carries it forward. Read for display only: no hash, fence or source digest includes it.
     */
    replacedBrief?: string;
  };
  /** Explicitly confirmed contiguous frame edit mode; absent retains legacy slots. */
  timelineEditMode?: TimelineEditMode;
  id: string;
  slug: string;
  name: string;
  /**
   * What drives the edit: a song ("music-video", the default) or pure visuals
   * ("visual" — silent scenes now, audio added later or never). Optional so
   * pre-feature records read as music videos.
   */
  kind?: "music-video" | "visual";
  /**
   * Whether this piece may hold people, asked at creation.
   *
   * ASKED rather than derived, and the reason is a bug this field exists to fix.
   * `projectCastPolicy` originally derived the answer from `kind`: "visual" meant
   * no people, anything else meant one. That was true of the old three-step
   * wizard, where "visual" was literally labelled "Silent visual".
   *
   * The Studio door overloads it. Both "Film" and "Visual piece" store
   * `kind: "visual"` (lib/studio/kernel/piece.ts), so deriving would have given
   * every FILM a no-people contract — the most people-centric option on the
   * screen refusing all cast. `kind` cannot carry this because it answers a
   * different question.
   *
   * Absent on every project created before 2026-08-19, which is why
   * `projectCastPolicy` still falls back to the `kind` derivation: a legacy row
   * that already holds cast resolves to "single" regardless, so no finished work
   * becomes retroactively illegal.
   */
  castPolicy?: "none" | "single" | "ensemble";
  /**
   * Project-wide default LTX Workflow Package, overridden per shot by
   * `Shot.ltxPackageId`. Absent resolves to the 2.5 default lane (owner decision
   * 2026-08-14) — set this to pin a whole project to a specific package rather
   * than pinning every shot.
   */
  ltxPackageId?: string | null;
  /**
   * The model weights this project's clips render with (owner, 2026-12-09): "int8" or "bf16"
   * (`LtxModelWeights`). Absent or null is INT8, what every project before it rendered with. BF16 is the
   * DGX Spark's official BF16 transformer and Gemma, and moves only shots on the two-stage lane
   * (`ltxPackageForWeights`); a take says which it got from the package its Run froze.
   */
  ltxModelWeights?: string | null;
  /**
   * Project-wide LTX render pixel budget (`LtxRenderBudgetId`), chosen at project
   * setup and overridable per shot. The shot canvas sets the ASPECT; this sets
   * how many pixels the render is allowed, so the two together decide the output
   * size. Absent = the validated Native budget.
   */
  ltxRenderBudgetId?: string | null;
  /**
   * How long the finished video should run (seconds, ≤ MAX_VIDEO_SECONDS).
   * Drives silent-project planning; music videos inherit the song's length.
   */
  targetDurationSeconds?: number;
  songTitle: string;
  genre: string;
  mood: string;
  colorWorld: string;
  visualRule: string;
  negativePreset: NegativePresetId;
  customNegative: string;
  aspect: AspectId;
  width: number;
  height: number;
  fps: number;
  defaultDurationSeconds: number;
  defaultMode: RenderMode;
  promptEnhance: boolean;
  /** Render resolution tier for this project's clips. Defaults to "draft". */
  renderQuality: RenderQuality;
  /**
   * Legacy managed keyframe selector. "z-image" uses the base keyframe graph,
   * "qwen-edit" adds a character reference image, and "ingredients" builds a
   * reference sheet and runs the Ingredients graph before extracting frame 0.
   * These are routing mechanics, not identity guarantees. The managed selector
   * remains outside the trusted untouched-template baseline until its graph
   * deltas are declared and receipted.
   */
  keyframeEngine?: "z-image" | "qwen-edit" | "ingredients";
  /**
   * Legacy managed-path LTX audio selector. Absent historically meant "off";
   * this default is not inherited by the untouched-template reference lane.
   * Retired 2026-11-23 with `Shot.ltxAudio` (`LtxAudioMode`): refused at the
   * PATCH, still readable where stored.
   */
  ltxAudioDefault?: LtxAudioMode;
  /**
   * Legacy managed-path journey selector. It changes graph inputs and may add
   * transforms; it is off by default and excluded from the trusted baseline.
   */
  continuity?: "off" | "journey";
  /**
   * Long-form creative brief shown on the Canvas board — the written north
   * star for the whole video. Optional: pre-feature records simply have none.
   */
  brief?: string;
  /**
   * THE TREATMENT: the whole document the artist pasted to the Director at the
   * start (2026-09-02), kept verbatim so every stage can read it. The owner:
   * "if I gave the AI Director this prompt from the very start ... the AI
   * director needs to have good context about what is going on." The brief is
   * the short north star; this is the source it was read from.
   */
  treatment?: string;
  /**
   * WHETHER THE DIRECTOR MAY CAST FROM THE CHARACTER LIBRARY (owner,
   * 2026-09-25: "a music video with no official characters or locations; the
   * storyboard, sketches and animations are whatever the AI Director thinks").
   *
   * `false` hides the existing library from the Director's casting: the look
   * and presence passes may cast only the characters made official for THIS
   * piece (a non-dropped casting card on this project's board carrying the
   * record's id), and with none they cast by need or cast nobody. Absent or
   * `true` is every project before the switch existed: the whole library.
   * Planning words only, reaching no render; it rides the words digest only
   * when `false`, so no existing project's recorded sha moves.
   */
  directorCastsLibrary?: boolean;
  /**
   * THE FILM'S LIBRARY PICKS (owner, 2026-11-16: "if people already have
   * locations like I do... I should be able to add them so it knows"): the
   * existing library places/worlds and characters the artist explicitly chose
   * for this film, by id, in the artist's order. In addition to whatever an
   * adopted story bound by `libraryId`; `filmLibrarySelection` resolves the
   * union. Planning words only, reaching no render: the Film look records them
   * (`source.library-picks:`), and a picked character joins who this piece may
   * cast while the library switch is off (`planningCastableDigest`). Absent on
   * every project made before it existed, which reads as no picks.
   */
  filmLibrary?: FilmLibraryPicks;
  /** What the Director has read of the treatment, section by section (#166). Server-set only. */
  bible?: ProjectBibleV1;
  /** The produced master (stitch/finishing-pass output). Server-set only. */
  finalCut?: {
    ref: ComfyRef;
    createdAt: string;
    enhanced: boolean;
    /**
     * The fps the finishing pass actually interpolated to. Optional: records
     * written before 2026-08-23 do not carry it, and the card omits the number
     * rather than guessing when it is absent. It was guessing before -- the
     * label hard-coded "32fps", which is only the default, so a producer who
     * chose 48 or 60 was shown the wrong number on their own master.
     */
    enhancedFps?: number;
    clipCount: number;
    /**
     * Frozen seek map recorded at export: where each shot's clip sits in THIS
     * master (setpts/crossfade-exact, missing files excluded). The timeline UI
     * uses it so master seeks stay right even after shots are reordered.
     */
    timeline?: { shotId: string; start: number; seconds: number; edit?: TimelineEdit; fps?: number; startFrame?: number; frameCount?: number }[];
  } | null;
  /** Director sign-off on the current final cut ("final release mode"). */
  finalCutApproved?: boolean;
  /**
   * THE PROJECT'S SONG: one audio file, measured, never analysed.
   *
   * The first song lane (`Project.audio`, deleted in `5ef86bd`) carried a
   * librosa analysis, stems, lyrics and four planners that read them, and it
   * was scaffolding for a video model that could not hold a take. This one is
   * what the owner asked for on 2026-09-01: what LTX 2.5 does natively, plus
   * ffmpeg. It is a file and a duration. The duration is measured by decoding
   * the file at attach time (`probeAudioSeconds`), so it is never a guess and
   * never stale; the file is copied under `songs/<projectId>/` so the project
   * owns its bytes and a project delete reclaims them.
   *
   * Server-set only, by the song route; not in `ProjectPatch`. Absent on every
   * record written before 2026-09-02, and deliberately in NO hashed source
   * snapshot: a song changes no pixel of any keyframe or panel.
   *
   * WHO READS IT: export (the song is authoritative over the clips' joint
   * audio -- `stitchProject` implemented that for a lane that then vanished),
   * the animatic (the board's clock and fit-to-track), the timeline (waveform
   * and clock), and `projectTargetDurationSeconds` (a song's measured length is
   * the project's target; a typed target yields to it).
   */
  song?: ProjectSong | null;
  /**
   * THE VOICEOVER: the brief's stage 7 in the form the owner's rule allows --
   * an uploaded narration, the same measured-file record as the song, never a
   * TTS model. Mixed OVER the bed at export with the bed ducked under the
   * voice (the song, or the clips' own audio when there is no song). One per
   * project, from the top, in this cut. Same route family as the song
   * (`/voiceover`), same storage, same invariants: server-set, in no snapshot.
   */
  voiceover?: ProjectSong | null;
  /** Optional non-destructive edit history. Production Shots and the original master remain independent. */
  editor?: ProjectEditor;
  /**
   * SOUNDS IMPORTED FOR THE CUT (P6, spec §4.5 "A4 SFX"): each file the artist brought in, stored once by its exact bytes
   * under a name that is its SHA-256 and never changed, so it enters the edit's source bin like a take. Server-set by
   * `POST …/edit-sequence/audio`; absent on every project that has none. In no snapshot; nothing renders from it.
   */
  editorAudio?: ProjectEditorAudio[];
  /**
   * Shot-id order snapshotted before the FIRST manual drag-reorder — the
   * "restore original order" escape hatch. Absent until the user reorders.
   */
  originalShotOrder?: string[] | null;
  /*
   * HISTORY, NOT CURRENT BEHAVIOUR. READ THE DATE.
   *
   * `location`, `sceneLocations`, `itemIds`, `designAssets`, `Shot.locationId`
   * and `Shot.designAssetIds` were deleted with #57 on 2026-08-24, and the note
   * that stood here said "a place and a prop are PROMPT WORDS now". **That
   * stopped being true on 2026-09-14** and the note was not updated, so it
   * spent five weeks telling readers the product could not do something it
   * could.
   *
   * What is true today:
   *
   *   - `Project.locationDescriptors` is live (below), and a location IS bound
   *     by library id — `resource-kinds.ts:131` declares
   *     `descriptorField: "locationDescriptors"` and `boundByLibraryId: true`.
   *   - Its `establishing` reference is `isIdentitySource`, and `3dac51a`
   *     (2026-09-14, "Wire Spark location stills") makes a board place's
   *     establishing image **Image 1 for the still**. A place is pixels again,
   *     not only words.
   *   - Items are bound by id too (`resource-kinds.ts`, ITEM).
   *   - The freeze happens on ACCEPT of a still direction, never on a read:
   *     `tests/still-direction-location-freeze.test.mjs` holds that a GET and a
   *     preview show the place without writing, and that an existing frozen
   *     descriptor is never silently rewritten.
   *
   * What #57 actually removed was one ID-ATTACHMENT MODEL that made three
   * keyframe blockers fireable, and its own stated cause — those blockers —
   * had already been dropped on 2026-08-19, five days before the deletion.
   *
   * AND IT PREDATES THE DGX. Anything in this tree older than about two weeks
   * describes a 5090-era product. This note cost a session real time on
   * 2026-09-23: it was read as current, a 37-shot film was written with the
   * place as free text, and the owner caught it.
   */
  /**
   * WHAT EACH CAST PERSON WEARS IN THIS FILM (owner, 2026-11-19: shot 2 drew her in jeans and bare feet after shot 1's
   * skirt and heels). Keyed by character id; the artist's words, or a look from the character's Canvas entry chosen as
   * the film's. The Director's still step adds it as the last sentence of a still's words where that person is the
   * shot's one cast member, shown before the press; accepted still directions are never rewritten. Absent = none set.
   */
  filmOutfits?: Record<string, FilmOutfitV1>;
  /**
   * WHAT EACH CAST PERSON WEARS AT EACH PLACE OF THIS FILM (owner, 2026-12-06: "creating outfits based on the location").
   * Keyed by character id, then by the chosen pitch's place id. Where a shot's place has one for its one cast person it is
   * the outfit the still names; `filmOutfits` stays the outfit everywhere else. Absent = none set.
   */
  filmPlaceOutfits?: Record<string, Record<string, FilmOutfitV1>>;
  /** The latest outfit preview per cast person and place (`FilmOutfitPreviewV1`); never a shot's still. */
  filmOutfitPreviews?: Record<string, Record<string, FilmOutfitPreviewV1>>;
  /**
   * Per-scene character look (wardrobe) overrides, keyed by sceneNumber →
   * look snapshot. When set, the look's description replaces the character's
   * for that scene's shots, so the artist changes outfits scene by scene.
   */
  sceneLooks?: Record<
    string,
    {
      characterId: string;
      lookId: string;
      name: string;
      description: string;
      image: ComfyRef | null;
    }
  >;
  /**
   * Descriptor snapshots for characters cast onto SHOTS from the global
   * library (the ＋Cast picker), keyed by characterId. composeShotPrompt is
   * pure/client-safe and can only weave descriptions it finds ON the project —
   * without a snapshot, a library-cast shot rendered only the characters'
   * NAMES ("Bandwidth and Zero" → a 'zbw' logotype, no people). Written by
   * updateShot whenever castMemberIds is patched; refreshed on every re-cast.
   */
  castDescriptors?: Record<
    string,
    {
      name: string;
      description: string;
      image?: ComfyRef | null;
      /** Frozen at explicit shot casting; re-casting is the refresh command. */
      sourceArtifact?: CharacterSourceArtifact;
      /**
       * Managed turnarounds (body / side / back), frozen with the rest of this
       * snapshot so the reference-sheet lane can show WARDROBE without the render
       * path reading the live library. Same freshness contract as
       * `sourceArtifact`: re-casting refreshes them.
       */
      turnarounds?: ComfyRef[];
      /**
       * The same turnarounds HASH-BOUND (2026-09-04), from each view's reviewed
       * adoption provenance, so a still lane can bind one of them as a Run
       * input by its exact bytes: the sketch still takes the side view for a
       * profile panel and the body view for a wide one, and a receipt needs
       * the sha. Only views with provenance appear; an upload has none and
       * stays in `turnarounds` alone. Same freshness contract: re-casting
       * refreshes them.
       */
      viewArtifacts?: Partial<Record<"body" | "side" | "back", { ref: ComfyRef; sha256: string; byteLength: number }>>;
      /**
       * The character's composed motion reference, frozen with the rest of this
       * snapshot (2026-09-15). A reference lane binds it instead of the raw
       * source: measured on the DGX Spark, the composed reference held identity
       * where the raw full body did not. Frozen only while it matches the views
       * it was composed from; re-casting is the refresh command, as above.
       */
      motionReference?: { ref: ComfyRef; sha256: string; byteLength: number };
    }
  >;
  /** Same, for per-shot locations picked from the global library. */
  locationDescriptors?: Record<string, {
    name: string;
    description: string;
    image?: ComfyRef | null;
    artifactSha256?: string;
    byteLength?: number;
    /**
     * The location's KEPT angle pictures, frozen beside its wide (2026-11-17):
     * each by its exact bytes, hashed as `image` is, and the Lab Run its
     * provenance names. Added to a descriptor that holds a wide, one slot at a
     * time, and never replaced (`frozenLocationDescriptorAddition`). Absent on
     * every descriptor frozen before angles existed, which reads as before.
     */
    views?: Partial<Record<LocationAngleView, FrozenLocationAngleView>>;
    /**
     * The location's kept COVERAGE views, frozen beside its wide the same way
     * (2026-11-18): appended by id in the library's order, each by its exact
     * bytes, and never replaced or removed (an un-pick in the library leaves a
     * project's frozen copy as it is). Absent on every descriptor frozen before.
     */
    coverage?: FrozenLocationCoverageView[];
  }>;
  /**
   * Per-scene location lighting looks, keyed by sceneNumber → look snapshot.
   * When set (and its location is still the scene's active one), the look's
   * lighting fragment is woven after the location description — same place,
   * different light, scene by scene.
   */
  sceneLocationLooks?: Record<
    string,
    {
      locationId: string;
      lookId: string;
      label: string;
      description: string;
      image: ComfyRef | null;
    }
  >;
  /** Provenance for a configuration-only Canvas validation suite project. */
  validationSuite?: {
    version: 1;
    templateId: "canvas-core-8";
    blueprintSha256: string;
    sourceProjectId: string;
    batchId: "plain-control" | "character" | "composite";
    createdAt: string;
  };
  /** Uploaded storyboard images and their planning-only, CPU-inspected Scene plans. */
  sceneBuilder?: SceneBuilderStateV1;
  /** Staged Reference Pack → style approval → proof → semantic Shot planning. */
  sceneBuilderStudio?: SceneBuilderStudioStateV1;
  /*
   * The storyboard sketch board. PLANNING ONLY: no Recipe, prompt composer or
   * snapshot reads it, and no snapshot ENUMERATES it — both keyframe source SHAs
   * list their Project fields by hand rather than hashing the whole record, so
   * this key is structurally invisible to them. It is also absent from
   * `PROJECT_EDIT_FIELDS`, so no generic PATCH can write it; the board has its
   * own routes.
   */
  /**
   * THE LOOK, LOCKED AT SETUP -- a SEED for boards, never a second read site.
   *
   * The owner's rule: "all of this should be setup during the Wizard and locked
   * into before the user goes and creates storyboards or projects." Before this
   * existed the style contract could only be authored INSIDE a board, so the
   * first board in a project was always drawn before anyone had said what the
   * piece looks like -- which is how five panels of one board came back in five
   * different media.
   *
   * Composition still reads the BOARD's contract and only the board's. This one
   * is copied into a board at creation and never consulted again, so there is
   * exactly one contract in the hashed path and no way for two to drift (rule
   * 8a). Changing it later re-seeds nothing; the board owns its look from the
   * moment it exists.
   *
   * `styleCatalogId` is provenance, not authority: which named look this started
   * from, for display. The contract is what composes.
   */
  styleContract?: StoryboardStyleContractV1 | null;
  styleCatalogId?: string | null;
  storyboardBoard?: StoryboardBoardV1 | null;
  createdAt: string;
  updatedAt: string;
  shots: Shot[];
  /**
   * THE "OUT OF THE FILM" BIN (spec §2.4, P3). A Shot the artist took out of the film through an accepted Shot order
   * proposal, kept whole: its stills, clips, takes and Run ids exactly as they were, never deleted. It is not in `shots`,
   * so nothing that plays, renders, exports or edits the film sees it; a later proposal puts it back. Absent on every
   * project made before P3, which simply has an empty bin.
   */
  outOfFilm?: OutOfFilmShot[];
}

/** One Shot in the "Out of the film" bin: the record as it left, and when and by which accepted proposal. */
export interface OutOfFilmShot {
  readonly version: 1;
  readonly shot: Shot;
  readonly leftAt: string;
  /** The accepted Shot order proposal that took it out. */
  readonly proposalId: string;
  /** Its place in the film (1-based) when it left, so Put back can offer the same place. */
  readonly place: number;
}

/** Live render state returned by the status endpoint. */
export type RenderPhase =
  "queued" | "rendering" | "completed" | "candidate-ready" | "failed" | "unknown";

export interface RenderStatus {
  phase: RenderPhase;
  output: ComfyRef | null;
  error: string | null;
  /** Position 0 = currently running; >0 = waiting; -1 = not in queue. */
  queuePosition: number;
  /** Durable authority for client-side provenance; absent on legacy/raw polls. */
  provenance?: {
    kind: "workflow-package";
    runId: string;
    resourceType: string;
  };
}

/** One new main picture drawn for a location from words: a Lab Run, offered beside the picture it has. */
export interface LocationPictureDraw {
  readonly runId: string;
  /** The exact words the Run binds. */
  readonly prompt: string;
  readonly seed: number;
  readonly packageId: string;
  readonly revisionId: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
}
/** A new main picture as the place's studio shows it. */
export interface LocationPictureCandidate {
  readonly runId: string;
  readonly prompt: string;
  readonly createdAt: string;
  readonly status: "drawing" | "drawn" | "failed";
  readonly error: string | null;
  readonly output: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number } | null;
  /** It is the location's picture now. */
  readonly current: boolean;
}
export interface LocationPicturesReading {
  readonly locationId: string;
  /** The words to start from: the location's own. */
  readonly words: string;
  /** What draws them here, or why nothing can. */
  readonly lane: { readonly offered: boolean; readonly label: string; readonly refusal: string | null };
  /** Newest first. A picture moved to the Lab's Trash is not offered. */
  readonly pictures: readonly LocationPictureCandidate[];
}
