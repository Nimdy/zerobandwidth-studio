import type { CharacterCastFormV1, ComfyRef } from "@/lib/projects/types";
import type { StoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";

/** Exact accepted story, direction and style that the asset phase develops. */
export interface DirectorAssetBinding {
  readonly projectId: string;
  readonly storyMessageId: string;
  readonly storyContentSha: string;
  readonly sourceSha: string;
  readonly lookArtifactId: string;
  readonly lookContentSha: string;
  readonly lookInputsSha: string;
  readonly styleArtifactId: string;
  readonly styleContentSha: string;
  readonly styleInputsSha: string;
}

export type DirectorAssetCommand =
  | { readonly kind: "prepare-assets"; readonly binding: DirectorAssetBinding }
  | { readonly kind: "authorize-asset-candidates"; readonly binding: DirectorAssetBinding; readonly cardId: string; readonly cardSha: string; readonly maxNewRuns: number; readonly engine?: StoryboardConceptEngine }
  | { readonly kind: "authorize-asset-batch"; readonly binding: DirectorAssetBinding; readonly cards: readonly { readonly cardId: string; readonly cardSha: string; readonly candidateCount: number }[]; readonly maxNewRuns: number; readonly engine?: StoryboardConceptEngine }
  | { readonly kind: "pick-asset-candidate"; readonly binding: DirectorAssetBinding; readonly cardId: string; readonly cardSha: string; readonly conceptId: string; readonly artSha256: string }
  | { readonly kind: "make-asset-official"; readonly binding: DirectorAssetBinding; readonly cardId: string; readonly cardSha: string; readonly conceptId: string; readonly artSha256: string; readonly castForm?: CharacterCastFormV1; readonly pitchNeedIndex?: number }
  | { readonly kind: "cancel-asset-candidates"; readonly authorizationId: string }
  | { readonly kind: "carry-forward-asset-cast"; readonly binding: DirectorAssetBinding }
  /** A library character the look cannot carry, drawn in its medium FROM her own approved pictures (GPU, an exact budget). */
  | { readonly kind: "draw-asset-variant"; readonly binding: DirectorAssetBinding; readonly variantId: string; readonly variantSha: string; readonly maxNewRuns: number }
  /** One short clip from each drawn candidate, before anything is picked (GPU, an exact budget). */
  | { readonly kind: "animate-asset-variant"; readonly binding: DirectorAssetBinding; readonly variantId: string; readonly variantSha: string; readonly maxNewRuns: number }
  | { readonly kind: "pick-asset-variant"; readonly binding: DirectorAssetBinding; readonly variantId: string; readonly variantSha: string; readonly runId: string; readonly artSha256: string }
  | { readonly kind: "make-asset-variant-official"; readonly binding: DirectorAssetBinding; readonly variantId: string; readonly variantSha: string; readonly runId: string; readonly artSha256: string };

export type DirectorAssetRunStatus = "idle" | "queued" | "rendering" | "completed" | "failed";

/** One drawn candidate of a variant: its exact words, its Lab Run, and its clip when one was made. */
export interface DirectorAssetVariantCandidateReading {
  readonly index: number;
  readonly label: string;
  readonly instruction: string;
  readonly motion: string;
  readonly runId: string | null;
  readonly status: DirectorAssetRunStatus;
  readonly ref: ComfyRef | null;
  readonly artSha256: string | null;
  readonly error: string | null;
  readonly clip: { readonly runId: string; readonly status: DirectorAssetRunStatus; readonly error: string | null } | null;
}

/** Whether this machine offers the lane, in plain words when it does not. Nothing is substituted. */
export interface DirectorAssetVariantLane {
  readonly offered: boolean;
  readonly label: string;
  readonly packageId: string | null;
  readonly refusal: string | null;
}

/**
 * A VARIANT (owner, 2026-11-16: "make a drawn Bandwidth"): an open need of the chosen look that is a library
 * character whose recorded form the look's medium cannot carry. Drawn from her own approved pictures in the look's
 * medium; the artist's pick becomes a new official Canvas character that records whom it was drawn from.
 */
export interface DirectorAssetVariantReading {
  readonly variantId: string;
  /** Null until the phase is prepared. Before a drawing: the words and today's picture; after one: what was drawn (pick, clips, official). */
  readonly variantSha: string | null;
  /** After a drawing: what "Draw again" binds (the words and today's picture). */
  readonly redrawSha: string | null;
  readonly needIndex: number;
  readonly needs: string;
  readonly why: string;
  /** "Bandwidth (drawn)". */
  readonly name: string;
  readonly sourceName: string;
  readonly sourceCharacterId: string;
  readonly letter: string;
  readonly family: string;
  readonly medium: string;
  readonly castForm: CharacterCastFormV1;
  /** The approved picture she is drawn from; null until prepared or when she has none. */
  readonly source: { readonly view: string; readonly authority: string; readonly sha256: string; readonly ref: ComfyRef } | null;
  readonly stills: DirectorAssetVariantLane;
  readonly clips: DirectorAssetVariantLane;
  readonly candidates: readonly DirectorAssetVariantCandidateReading[];
  readonly selectedRunId: string | null;
  readonly officialId: string | null;
  readonly error: string | null;
}

export interface DirectorAssetCandidateReading {
  readonly conceptId: string;
  readonly index: number;
  readonly runId: string | null;
  readonly status: "idle" | "queued" | "rendering" | "completed" | "failed";
  readonly ref: ComfyRef | null;
  readonly sourceSha: string;
  readonly artSha256: string | null;
  readonly byteLength: number | null;
  readonly error: string | null;
}

export interface DirectorAssetCardReading {
  readonly cardId: string;
  readonly cardSha: string;
  readonly kind: "character" | "place";
  readonly name: string;
  readonly role: string;
  /** Exact form proposed by the adopted story; confirmation is still required. */
  readonly proposedCastForm?: CharacterCastFormV1 | null;
  readonly description: string;
  readonly picture: string;
  readonly officialId: string | null;
  readonly selectedConceptId: string | null;
  readonly reviewed: boolean;
  /** Explicit form/need review recorded separately from the saved image choice. */
  readonly castLinked?: boolean;
  readonly sourceArtifactSha256: string | null;
  readonly candidates: readonly DirectorAssetCandidateReading[];
}

export interface DirectorAssetAuthorizationReading {
  readonly authorizationId: string;
  readonly authorizationSha?: string;
  readonly cardId: string;
  readonly cards: readonly { readonly cardId: string; readonly candidateCount: number }[];
  readonly status: string;
  readonly maxNewRuns: number;
  readonly usedRuns: number;
  readonly additionalNewRuns?: number;
  readonly effectiveMaxNewRuns?: number;
  readonly remainingNewRuns?: number;
  readonly completedImages: number;
  readonly reusedImages: number;
  readonly activeRunIds: readonly string[];
  readonly error: string | null;
}

export interface DirectorAssetReading {
  /** Presentation only: an earlier source phase alongside existing footage or a cut. */
  readonly historicalSource?: boolean;
  /** Read-only current handoff, derived from this validated asset phase. */
  readonly nextStep?: string;
  /** Exact accepted cast-link choice; the original phase remains readable history. */
  readonly completedHandoff?: { readonly artifactId: string; readonly version: number };
  readonly binding: DirectorAssetBinding | null;
  readonly phaseId: string | null;
  readonly cards: readonly DirectorAssetCardReading[];
  /** `linkedTo`: the official character this need was given in this phase (absent on an older reading). */
  readonly castNeeds: readonly { readonly index: number; readonly needs: string; readonly why: string; readonly embodiment: string; readonly linkedTo?: string | null }[];
  readonly authorizations: readonly DirectorAssetAuthorizationReading[];
  readonly carryForwardArtifactId: string | null;
  readonly error: string | null;
  /** Library characters the chosen look needs in its own medium (absent on an older reading: none). */
  readonly variants?: readonly DirectorAssetVariantReading[];
  /** Why nothing can be prepared yet, when the look has open needs (a plain reason; the reading is otherwise empty). */
  readonly unavailable?: string | null;
}
