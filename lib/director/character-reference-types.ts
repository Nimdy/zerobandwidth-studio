import type { ComfyRef } from "@/lib/projects/types";
import type { CharacterManagedReferenceCandidate, CharacterManagedReferenceProjection } from "@/lib/projects/character-managed-reference-candidate";
import type { CharacterManagedReferenceRecipe } from "@/lib/projects/character-managed-reference-recipe";
import type { CharacterManagedReferenceRunOutputProjection } from "@/lib/projects/character-managed-reference-run-output";

export type DirectorCharacterReferenceView = "headshot" | "body";
export type DirectorManagedReferenceCandidate = CharacterManagedReferenceCandidate<CharacterManagedReferenceRecipe>;
export type DirectorManagedReferenceProjection = CharacterManagedReferenceProjection<CharacterManagedReferenceRecipe>;
export type DirectorManagedReferenceOutput = CharacterManagedReferenceRunOutputProjection<CharacterManagedReferenceRecipe>;

/** Immutable displayed instruction, with a reserved identity for its sole possible Run. */
export interface DirectorCharacterReferencePreview {
  readonly schema: "director-character-reference-v1";
  readonly projectId: string;
  readonly messageId: string;
  readonly characterId: string;
  readonly name: string;
  readonly targetView: DirectorCharacterReferenceView;
  readonly runId: string;
  readonly candidate: DirectorManagedReferenceCandidate;
  readonly previewSha: string;
}
export interface DirectorCharacterReferenceBinding {
  readonly messageId: string;
  readonly previewSha: string;
  /** Required when judging the actual displayed output, never inferred after sending. */
  readonly outputSha256?: string;
  readonly outputReceiptEventId?: string;
}
/** Explicitly reviewed existing source bytes reused as inventory, never a generated managed Run. */
export interface DirectorCharacterSourceReuse {
  readonly schema: "director-character-source-reuse-v1";
  readonly reuseId: string;
  readonly projectId: string;
  readonly requestId: string;
  readonly userMessageId: string;
  readonly characterId: string;
  readonly characterRevision: string;
  readonly sourceSha256: string;
  readonly sourceRunId: string;
  readonly sourceRef: ComfyRef;
  readonly byteLength: number;
  readonly expectedBody: ComfyRef | null;
  readonly actor: "human" | "agent";
  readonly note: string;
  readonly status: "pending" | "complete";
  readonly bodyRef?: ComfyRef;
  readonly createdAt: string;
}
export type DirectorCharacterReferenceCommand =
  | { readonly kind: "inspect-character-references" }
  | { readonly kind: "reuse-character-source-full-body"; readonly characterId: string; readonly characterRevision: string; readonly sourceSha256: string; readonly sourceRunId: string }
  | { readonly kind: "prepare-character-reference"; readonly characterId: string; readonly targetView: DirectorCharacterReferenceView; readonly characterRevision: string; readonly sourceSha256: string; readonly exactPrompt?: string }
  | { readonly kind: "authorize-character-reference"; readonly binding: DirectorCharacterReferenceBinding; readonly maxNewRuns: 1 }
  | { readonly kind: "review-character-reference"; readonly binding: DirectorCharacterReferenceBinding; readonly adopt: boolean; readonly verdict?: "pass" | "fail" }
  | { readonly kind: "adopt-character-reference"; readonly binding: DirectorCharacterReferenceBinding };

export interface DirectorCharacterReferenceReading {
  readonly projectId: string;
  /** The canonical conversation identified this exact error as earlier asset-source history. */
  readonly historicalSource?: boolean;
  readonly error: string | null;
  readonly characters: readonly {
    readonly characterId: string;
    readonly name: string;
    readonly characterRevision: string;
    readonly sourceSha256: string;
    readonly sourceReviewed: boolean;
    readonly sourceRunId: string | null;
    readonly castable: boolean;
    readonly baselineInventoryReady: boolean;
    readonly baselineIdentityConfirmed: boolean;
    readonly managedViewsReady: boolean;
    readonly missing: readonly DirectorCharacterReferenceView[];
    readonly required: readonly DirectorCharacterReferenceView[];
    readonly views: readonly {
      readonly targetView: DirectorCharacterReferenceView;
      readonly projection: DirectorManagedReferenceProjection | null;
      readonly preview: DirectorCharacterReferencePreview | null;
      readonly run: { readonly id: string; readonly status: string; readonly createdAt: string; readonly startedAt: string | null; readonly finishedAt: string | null; readonly error: string | null } | null;
      readonly output: DirectorManagedReferenceOutput | null;
      readonly adopted: boolean;
      readonly reusedSource?: DirectorCharacterSourceReuse;
      readonly actor: "human" | "agent" | null;
      readonly error: string | null;
    }[];
  }[];
}
