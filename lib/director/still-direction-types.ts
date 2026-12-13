import type { StillDirectionPreview } from "@/lib/projects/artist-still-direction-server";

/**
 * WHO WROTE THE WORDS OF A STILL PREVIEW (r15). Three origins, never merged:
 *  - "current-instruction": the Shot's saved (or legacy) words, shown verbatim;
 *  - "artist-words": the filmmaker's own exact quoted words;
 *  - "director-proposal": words the Director (the local 35B) wrote from the filmmaker's request as its reading recorded
 *    it. They are the Director's everywhere they appear: the card, this review and the saved provenance.
 * Absent on reviews written before r15 (read as unrecorded).
 */
export type DirectorStillInstructionOrigin = "current-instruction" | "artist-words" | "director-proposal";

/** The Shot's current still direction a proposal revises, read from the records when the request is read (never displayed first). */
export interface DirectorStillProposalBasis {
  readonly shotId: string;
  /** The accepted direction's revision, or null when the Shot has none yet (its words then come from the Shot). */
  readonly revision: string | null;
  /** sha256 of the exact current instruction the proposal revises. */
  readonly instructionSha256: string;
}
/** What the filmmaker asked for, as the Director's reading recorded it: guidance, never the filmmaker's literal words. */
export interface DirectorStillProposalGuidance {
  readonly changes: readonly string[];
  readonly keep: readonly string[];
  /** r15 integration: the filmmaker's own message, verbatim, the authority the reading's lines were taken from. Input to the
      model only; never part of the instruction and never shown as the filmmaker's instruction. */
  readonly request?: string;
}
export interface DirectorStillProposalRequest extends DirectorStillProposalGuidance {
  readonly origin: "director-proposal";
  readonly basis: DirectorStillProposalBasis;
}
/** The Director's proposed instruction, recorded on the preview it was shown in. */
export interface DirectorStillProposal {
  readonly version: 1;
  readonly origin: "director-proposal";
  /** Who wrote the proposed words: always the Director, never the filmmaker. */
  readonly author: "director";
  readonly model: string | null;
  /** The Room Passes of every model call (draft, check, one rewrite and its check). */
  readonly roomPassIds: readonly string[];
  readonly basis: DirectorStillProposalBasis;
  readonly previousInstruction: string;
  readonly proposedInstruction: string;
  readonly guidance: DirectorStillProposalGuidance;
  /** What the Director says it changed, per requested change. */
  readonly changed: readonly { readonly asked: string; readonly edit: string }[];
  /** For each keep, the exact current words that carry it (kept word for word), or "" when the pictures carry it. */
  readonly kept: readonly { readonly keep: string; readonly words: string }[];
  readonly check: {
    /** "satisfies": the deterministic checks and the meaning check passed; "unverified": the meaning check gave no usable answer. */
    readonly verdict: "satisfies" | "unverified";
    readonly findings: readonly string[];
    readonly modelError: string | null;
    /** Why the first draft was rejected, when the offered words are the one focused rewrite. */
    readonly firstAttemptFailures: readonly string[] | null;
  };
  /** What the words cannot carry or promise, said beside them. */
  readonly limitations: readonly string[];
}

/** The exact manual-authority preview shown in a durable Director turn. */
export interface DirectorStillDirectionReview {
  readonly messageId: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly shotNumber: number;
  readonly label: string;
  readonly preview: StillDirectionPreview;
  /** Observed Shot facts; the shared preview remains the save authority. */
  readonly engine?: string;
  readonly seed?: number;
  readonly width?: number;
  readonly height?: number;
  readonly orderedInputLabels?: readonly string[];
  /** r15: who wrote the previewed words (absent on earlier reviews). */
  readonly instructionOrigin?: DirectorStillInstructionOrigin;
  /** r15: present only when the previewed words are the Director's proposal. */
  readonly proposal?: DirectorStillProposal;
  /**
   * r15 journey: present only when the previewed words are the filmmaker's exact words bound server-side to the Shot's
   * CURRENT direction (no preview shown first): the direction they replace, as read from the records, and its words.
   */
  readonly replaces?: { readonly basis: DirectorStillProposalBasis; readonly previousInstruction: string };
}
export interface DirectorStillDirectionBinding {
  readonly messageId: string;
  readonly shotId: string;
  readonly previewSha256: string;
}
/** r15: the record of a Save: who wrote the saved words and who accepted them (written on the Save's assistant turn). */
export interface DirectorStillDirectionProvenance {
  readonly version: 1;
  readonly instructionOrigin: DirectorStillInstructionOrigin | "unrecorded";
  /** "director" for a Director proposal; "artist" for the filmmaker's exact words; "unchanged" for the current words saved as they were. */
  readonly instructionAuthor: "director" | "artist" | "unchanged" | "unrecorded";
  /** The filmmaker accepted it, by the Save on their own turn. */
  readonly acceptedBy: "artist";
  readonly acceptedOnMessageId: string;
  readonly reviewMessageId: string;
  readonly previewSha256: string;
  readonly revision: string;
  readonly model?: string | null;
  readonly roomPassIds?: readonly string[];
}
export type DirectorStillDirectionCommand =
  | { readonly kind: "preview-still-direction"; readonly shotNumber: number; readonly locationName?: string; readonly identityNames?: readonly string[]; readonly exactInstruction?: string; readonly binding?: DirectorStillDirectionBinding;
      /** r15 journey: the filmmaker's exact words bound to the Shot's CURRENT direction read from the records (no displayed
          preview); with `exactInstruction` only, exclusive with `binding`, sources and `proposal`. */
      readonly basis?: DirectorStillProposalBasis;
      /** r15: the Director proposes the words from the filmmaker's guidance; exclusive with every other option. */
      readonly proposal?: DirectorStillProposalRequest }
  | { readonly kind: "save-still-direction"; readonly binding: DirectorStillDirectionBinding };
