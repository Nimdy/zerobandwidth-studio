/**
 * THE AUTHORITY OF TYPED WORDS (r17, owner decision 2026-11-30), as one shared, client-safe record: the route enforces it
 * (`app/api/projects/[projectId]/director/route.ts`) and the Director Brain's routing explorer shows it, from this module,
 * so the two can never disagree.
 *
 * A write a legacy closed parser reads from typed words is offered as its card and runs only on the artist's press, EXCEPT
 * the kinds below: confirmations bound to an exact proposal the artist has on screen (the parser refuses without the
 * displayed review's sha, and the review card itself asks for those words), and the artist's own recorded verdicts (their
 * authority is the artist's recorded words). Those still run from typed words. Reads, previews and drafts run directly, as
 * they do for the semantic reading. The rule holds only with `ZB_DIRECTOR_SEMANTIC=on`; with it off there are no cards and
 * the typed grammar runs as it did before round 17.
 *
 * OWNER DECISION 2026-12-01: the typed Board decisions (change a panel's picture words, approve the Board and build its
 * Shots, authorize a panel sketch, accept a picture change) and the typed motion save follow the same explicit
 * confirmation as every other write. Typed Board words are offered as that decision's card (each has one, rebuilt from
 * the records and re-checked by sha at the press); typed words naming a motion save are pointed at the revised motion
 * instruction's own Save button, which stays the one way to save it, and run nothing. The UI's own controls are unchanged.
 */

export interface DirectorTypedBoundKind {
  readonly kind: string;
  /** What the typed words must be bound to for the parser to accept them. */
  readonly boundTo: string;
  /** What running it does, in plain words (resource use included), so the exception is visible, not hidden. */
  readonly effect: string;
}

export const DIRECTOR_TYPED_BOUND: readonly DirectorTypedBoundKind[] = [
  { kind: "enable-exact-cut", boundTo: "the cut review on screen (its sha)", effect: "puts the shown cut in use" },
  { kind: "export-exact-cut", boundTo: "the cut review on screen (its sha)", effect: "exports the shown cut (a CPU export job)" },
  { kind: "trim-exact-take", boundTo: "the cut review on screen (its sha)", effect: "trims one take in the shown cut" },
  { kind: "save-still-direction", boundTo: "the still instruction preview on screen (its sha)", effect: "saves the previewed words as the Shot's opening still instruction" },
  { kind: "review-character-reference", boundTo: "the reference candidate on screen", effect: "records a reference review" },
  { kind: "authorize-character-reference", boundTo: "the reference preparation on screen", effect: "admits one reference image on the GPU" },
  { kind: "adopt-character-reference", boundTo: "the reviewed reference on screen", effect: "adopts the reference for the character" },
  { kind: "authorize-production-clip", boundTo: "the take proposal on screen (its message and sha; the card's own Authorize button sends it)", effect: "admits one clip run on the GPU" },
  { kind: "record-clip-verdict", boundTo: "the clip on screen (its Run and artifact sha)", effect: "records the artist's verdict on that clip" },
  { kind: "correct-clip-review-attribution", boundTo: "the clip on screen (its Run and artifact sha)", effect: "corrects who recorded a clip verdict" },
  { kind: "record-image-verdict", boundTo: "the Shot named, its current image Run and sha (re-checked when it runs)", effect: "records the artist's verdict on that image" },
  { kind: "apply-edit-sequence-review", boundTo: "the Editor edit proposal on screen (its message and source sha)", effect: "applies the proposed edit to the cut" },
];

/** The kinds a typed confirmation may still run directly (`DIRECTOR_TYPED_BOUND`). */
export const DIRECTOR_TYPED_BOUND_KINDS: ReadonlySet<string> = new Set(DIRECTOR_TYPED_BOUND.map(row => row.kind));

/** The legacy closed parsers the route runs over typed words, with the module that owns each and where the route runs it. */
export const DIRECTOR_TYPED_PARSERS: readonly { readonly name: string; readonly module: string; readonly path?: string }[] = [
  { name: "typedDirectorCutCommand", module: "lib/director/cut-commands.ts" },
  { name: "typedDirectorStillDirectionCommand", module: "lib/director/still-direction-commands.ts" },
  { name: "typedDirectorBoardProductionCommand", module: "lib/director/board-production-commands.ts" },
  { name: "typedDirectorFilmIntakeCommand", module: "lib/director/film-intake-server.ts" },
  { name: "typedDirectorMultishotCommand", module: "lib/director/multishot-commands.ts" },
  { name: "typedDirectorCharacterReferenceCommand", module: "lib/director/character-reference-commands.ts" },
  { name: "typedDirectorMotionCommand", module: "lib/director/motion-commands.ts" },
  { name: "typedDirectorProductionCommand", module: "lib/director/production-commands.ts" },
  { name: "typedDirectorAssetCommand", module: "lib/director/asset-development-server.ts" },
  { name: "typedDirectorStoryCommand", module: "lib/director/story-development-server.ts" },
  { name: "typedDirectorPlanningCommand", module: "lib/director/project-conversation-server.ts" },
  /* Outside the closed chain: the Editor's own confirmation (bound to its proposal) and the read-only quality review. */
  { name: "typedDirectorEditSequenceCommand", module: "lib/director/edit-sequence-conversation.ts", path: "the Editor's proposal confirmation" },
  { name: "typedDirectorQualityReviewCommand", module: "lib/director/quality-review-intent.ts", path: "the read-only quality review" },
];

/**
 * Typed words a legacy parser reads as a write that has NO card of its own (its card is the proposal it would save): the
 * route points the artist at that proposal's own button and runs nothing, whether or not the proposal is on screen
 * (owner decision 2026-12-01; until then a typed save bound to the displayed proposal ran directly).
 */
export const DIRECTOR_TYPED_POINTED: readonly { readonly kind: string; readonly needsBinding: string; readonly reply: string }[] = [
  { kind: "save-motion-candidate", needsBinding: "the revised motion instruction on screen (body.motionCandidate)",
    reply: "Typed words do not save a motion instruction. Press “Save” on the revised motion instruction's own card when you want it saved; nothing was saved." },
];
