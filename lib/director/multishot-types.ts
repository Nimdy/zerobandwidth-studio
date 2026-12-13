/**
 * SHOOT SHOTS AS ONE TAKE, ASKED IN THE DIRECTOR'S CONVERSATION (owner, 2026-12-10: "wire it into the director chat").
 * The command is a read: it names the 2-4 shots, and the reply carries the Editor's own card for them
 * (`components/editor/film-multishot-take.tsx`), whose press is the only thing that queues the take, through the one
 * multi-shot route. Client-safe types only.
 */
export type DirectorMultishotCommand = { readonly kind: "shoot-shots-as-one-take"; readonly shotIds: readonly string[] };

/** What the reply recorded, as the plan stood when it was offered; the card itself reads the shots again before its press. */
export interface DirectorMultishotTakeReview {
  readonly version: 1;
  readonly projectId: string;
  readonly shotIds: readonly string[];
  /** "01", "02": the numbers the Editor shows. */
  readonly numbers: readonly string[];
  /** The proposed words: each shot's own clip words, in order, joined by the cut sentence (editable on the card). */
  readonly paragraph: string;
  readonly durationSeconds: number;
  readonly frames: number;
  readonly fps: number;
  /** One line per still: where it lands and the piece its shot gets. */
  readonly stills: readonly string[];
}
