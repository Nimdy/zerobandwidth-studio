import type { CharacterCastFormV1 } from "@/lib/projects/types";
/** Persisted proposals and explicit decisions share the existing project conversation. */
export interface DirectorStoryContent {
  readonly title: string;
  readonly outline: string;
  /**
   * `libraryId` (absent on every proposal recorded before 2026-11-16, so their hashes are unchanged) names the
   * existing Canvas record the artist's own words cast by name. Asset development binds it instead of creating
   * a duplicate; its design text is the story role only, never an appearance.
   */
  readonly characters: readonly { readonly name: string; readonly role: string; readonly design: string; readonly castForm?: CharacterCastFormV1; readonly libraryId?: string }[];
  readonly locations: readonly { readonly name: string; readonly description: string; readonly libraryId?: string }[];
}
export interface DirectorStoryBinding {
  readonly projectId: string;
  readonly messageId: string;
  readonly revision: number;
  readonly contentSha: string;
  readonly sourceSha: string;
}
export interface DirectorStoryProposal {
  readonly binding: DirectorStoryBinding;
  readonly content: DirectorStoryContent;
  readonly roomPassId: string | null;
  /** Absent on historical model proposals. Formatting never invents an inference receipt. */
  readonly origin?: "artist-formatting";
  readonly formatting?: {
    readonly parent: DirectorStoryBinding;
    readonly userMessageId: string;
    readonly actor: "human" | "agent";
    readonly anchor: string;
    readonly insertion: "\n\n";
  };
}
export interface DirectorStoryDecision {
  readonly kind: "adopt";
  readonly proposalMessageId: string;
  readonly contentSha: string;
  readonly sourceSha: string;
  readonly planningJobId: string | null;
}
/**
 * Why a recorded adoption no longer counts (`directorStoryAdoptionState`, story-adoption-server.ts): the film's story
 * text no longer equals the adopted outline, a brief was written beside it, or the adoption's own record cannot be
 * checked against its pinned draft. A name, length or cast-policy change is not one of them (wave 2, 2026-11-23).
 */
export type DirectorStoryLapseCause = "story-text" | "brief" | "record";
export interface DirectorStoryReading {
  /** The project's story source now (`directorStorySourceSha`): the fence a pending draft is held to. */
  readonly sourceSha: string;
  readonly proposal: DirectorStoryProposal | null;
  readonly adoption: DirectorStoryDecision | null;
  readonly adoptedProposal: DirectorStoryProposal | null;
  readonly stale: boolean;
  /** Present only while an adoption is recorded on the project and none is current; computed on read, never stored. */
  readonly lapsed?: { readonly proposalMessageId: string; readonly cause: DirectorStoryLapseCause };
}
export type DirectorStoryCommand =
  | { readonly kind: "propose-story"; readonly sourceSha: string; readonly note: string }
  | { readonly kind: "revise-story"; readonly binding: DirectorStoryBinding; readonly note: string }
  | { readonly kind: "adopt-story"; readonly binding: DirectorStoryBinding }
  | { readonly kind: "start-film-planning"; readonly sourceSha: string }
  | { readonly kind: "create-film"; readonly name: string; readonly targetSeconds: number };
