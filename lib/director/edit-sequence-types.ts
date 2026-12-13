import type { EditSequence, EditSequenceCommand } from "@/lib/projects/edit-sequence";
import type { EditSequenceFilmCompletionSummary } from "@/lib/projects/edit-sequence-state";
import type { ComfyRef } from "@/lib/projects/types";

/** The existing Editor's view selection, bound to its last canonical read. */
export interface DirectorEditSequenceContext {
  readonly version: 1;
  readonly sequenceId: string;
  readonly revision: number;
  readonly entryId: string;
  readonly expected: string;
  readonly frame: number;
  readonly selectedInstanceId: string | null;
  readonly sourceSelection: string | null;
}
/** A read-only projection of the current sequence; never an edit proposal. */
export interface DirectorCurrentEditReview {
  readonly version: 1;
  readonly projectId: string;
  readonly expected: string;
  readonly revision: number;
  readonly entryId: string;
  readonly sequence: EditSequence;
  readonly sequenceSha256: string;
  readonly context: DirectorEditSequenceContext | null;
  readonly exportCount: number;
  readonly currentExport: {
    readonly id: string;
    readonly entryId: string;
    readonly sequenceSha256: string;
    readonly ref: ComfyRef;
    readonly sha256: string;
    readonly byteLength: number;
    readonly createdAt: string;
  } | null;
  /** The artist's verdict on `currentExport`, read from the cut (P0 #7); the Director never records one. */
  readonly releaseApproval: "not-recorded" | "approved" | "rejected";
  /**
   * The artist's "Mark film complete" (owner decision D), read from the cut: which master is the finished film and
   * whether that still stands. Absent when the artist has made no such decision, or reopened the film. The Director has
   * no command that records or withdraws one.
   */
  readonly filmComplete?: EditSequenceFilmCompletionSummary;
}

export interface DirectorEditSequenceBinding {
  readonly messageId: string;
  readonly sourceSha256: string;
}
/** An immutable review on the existing Director message, never another sequence store. */
export interface DirectorEditSequenceReview extends DirectorEditSequenceBinding {
  readonly version: 1;
  readonly projectId: string;
  readonly requestId: string;
  readonly userMessageId: string;
  readonly requestText: string;
  readonly expected: string;
  readonly sequence: EditSequence;
  readonly commands: readonly EditSequenceCommand[];
  readonly proposedSequenceSha256: string;
  readonly before: { readonly frames: number; readonly instances: number };
  readonly after: { readonly frames: number; readonly instances: number };
  readonly changes: readonly string[];
  /**
   * What the result changes that the request did not name (a gap opened, clips moved by a ripple) and linked material it
   * leaves out of step (a picture faded without its sound), in plain words (E3, `edit-sequence-request.ts`). Inside the
   * hash, so the confirmation binds what was said. Absent when there is nothing to say and on every review made before.
   * Since E4b (2026-11-27) it opens with a "Not resolved: …" line for each clause whose target the request's words do not
   * resolve, with the changes the draft makes for it; the reply says those lines before the proposal.
   */
  readonly consequences?: readonly string[];
}
export type DirectorEditSequenceCommand = {
  readonly kind: "apply-edit-sequence-review";
  readonly reviewMessageId: string;
  readonly sourceSha256: string;
};
export interface DirectorEditSequenceApplied extends DirectorEditSequenceBinding {
  /** Exact saved history entry; absent on historical acknowledgements. */
  readonly entryId?: string;
  readonly sequenceSha256: string;
  readonly replayed: boolean;
}
