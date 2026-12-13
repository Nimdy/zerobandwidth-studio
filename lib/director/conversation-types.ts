import type { DirectorRouteProvenance } from "./question-route";
import type { PlanningStageRow } from "@/lib/api-client";
import type { ComfyRef, DirectorMessage, Project } from "@/lib/projects/types";
import type { EditSequenceFilmCompletionSummary } from "@/lib/projects/edit-sequence-state";
import type { PlanningArtifact } from "@/lib/projects/planning/staleness";
import type { StoryboardConceptArtV1, StoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";
import type { DirectorStoryBinding, DirectorStoryCommand, DirectorStoryProposal, DirectorStoryDecision, DirectorStoryReading } from "./story-development-types";
import type { DirectorAssetCommand, DirectorAssetReading } from "./asset-development-types";
import type { DirectorFixLoopReading } from "./fix-loop";
import type { DirectorMotionCommand, DirectorMotionCandidateBinding } from "./motion-commands";
import type { DirectorMotionTestBinding, DirectorMotionTestProposal } from "./motion-render-proposal";
import type { DirectorProductionCommand, DirectorProductionStillRenderBinding } from "./production-commands";
import type { DirectorManualClipReviewReading } from "./clip-review-reading";
import type { DirectorFilmIntakeCommand } from "./film-intake-server";
import type { DirectorCharacterReferenceBinding, DirectorCharacterReferenceCommand, DirectorCharacterReferencePreview, DirectorCharacterReferenceReading } from "./character-reference-types";
import type { LtxI2vPromptCandidate } from "@/lib/projects/prompt-authorship";
import type { DirectorBoardProductionBinding, DirectorBoardProductionCommand, DirectorBoardProductionReview, DirectorBoardPictureEditBinding, DirectorBoardPictureEditReview } from "./board-production-types";
import type { DirectorStillDirectionCommand, DirectorStillDirectionBinding, DirectorStillDirectionProvenance, DirectorStillDirectionReview } from "./still-direction-types";
import type { DirectorCutCommand, DirectorCutReview, DirectorCutReviewBinding, DirectorCutExport } from "./cut-types";
import type { DirectorQualityReviewCommand } from "./quality-review-intent";
import type { DirectorQualityReviewOmission, DirectorQualityReviewReading } from "./quality-review-types";
import type { DirectorEditSequenceCommand, DirectorEditSequenceBinding, DirectorEditSequenceReview, DirectorEditSequenceApplied, DirectorEditSequenceContext, DirectorCurrentEditReview } from "./edit-sequence-types";
import type { DirectorMultishotCommand, DirectorMultishotTakeReview } from "./multishot-types";
import type { DirectorStarterAction } from "./first-conversation";
import type { RevisionScope } from "@/lib/projects/planning/revision-scope";
import type { DirectorAwarenessBinding } from "./awareness";
import type { DirectorTurnOutcome } from "./turn-outcome";
import type { DirectorReadingEvidence } from "./evidence-view";

/** A reply addresses the version the artist actually saw, never a newly guessed target. */
export interface DirectorDecisionBinding {
  readonly messageId: string;
  readonly projectId: string;
  readonly stage: string;
  readonly key: string;
  readonly artifactId: string;
  readonly artifactVersion: number;
  readonly contentSha: string;
  readonly inputsSha: string;
}
export type DirectorPitchLetter = "A" | "B" | "C";
export type DirectorPlanningCommand =
  | { readonly kind: "continue-text-planning"; readonly binding: DirectorDecisionBinding }
  | { readonly kind: "accept-notes"; readonly binding: DirectorDecisionBinding; readonly continueTextPlanning?: boolean }
  | { readonly kind: "accept-planning"; readonly binding: DirectorDecisionBinding; readonly continueTextPlanning?: boolean; /** The yes to the locations plan also draws its pictures. */ readonly drawAngles?: true }
  | { readonly kind: "choose-pitch"; readonly binding: DirectorDecisionBinding; readonly choice: DirectorPitchLetter; readonly continueTextPlanning?: boolean }
  /* `baseArtifactId`: the version the correction revises, which is the question's own (`binding.artifactId`); the planner
     reads it whole as the version being revised. EVERY DIRECTOR CORRECTION REVISES ITS VERSION (wave 2 corr-1,
     2026-11-24): absent (the panel's boxes, a typed correction), it defaults to the bound version where it is executed
     (`executeDirectorPlanningCommand`). `null` is an explicit "revise nothing", sent only by the card's two scene-timing
     presses ("Time them to …", "Set up the scenes first"), which restructure the timing rather than revise it. */
  | { readonly kind: "request-correction"; readonly binding: DirectorDecisionBinding; readonly note: string; readonly baseArtifactId?: string | null }
  | { readonly kind: "select-location"; readonly binding: DirectorDecisionBinding; readonly locationId: string; readonly sourceSha: string; readonly continueTextPlanning?: boolean }
  | { readonly kind: "create-location"; readonly binding: DirectorDecisionBinding; readonly parentId?: string; readonly parentSourceSha?: string; readonly continueTextPlanning?: boolean; /** The last place's press also draws every place without a picture. */ readonly drawPlaces?: true }
  | { readonly kind: "authorize-proofs"; readonly binding: DirectorDecisionBinding; readonly letters: readonly DirectorPitchLetter[]; readonly maxNewRuns: number; readonly engine?: StoryboardConceptEngine }
  | { readonly kind: "cancel-proofs"; readonly authorizationId: string }
  /* The page's two presses on the Look step (2026-12-04). Neither names a version: the server acts on the look that is
     chosen now, and on the story notes that are accepted now (`look-continuation-server.ts`). */
  | { readonly kind: "continue-from-look" }
  | { readonly kind: "new-looks" };
export type DirectorConversationCommand = DirectorPlanningCommand | DirectorStoryCommand | DirectorAssetCommand | DirectorProductionCommand | DirectorMotionCommand | DirectorFilmIntakeCommand | DirectorCharacterReferenceCommand | DirectorBoardProductionCommand | DirectorStillDirectionCommand | DirectorCutCommand | DirectorQualityReviewCommand | DirectorEditSequenceCommand | DirectorMultishotCommand;
export interface DirectorDecisionOption {
  readonly value: string;
  readonly label: string;
  readonly detail: string;
  readonly blockers: readonly string[];
}
export interface DirectorDecisionQuestion {
  readonly binding: DirectorDecisionBinding;
  readonly options: readonly DirectorDecisionOption[];
  readonly blocked: boolean;
  readonly status: "draft" | "accepted";
  readonly allowedCommands: readonly DirectorConversationCommand["kind"][];
  /** The current version's review, projected from its recorded fields. */
  readonly title?: string;
  readonly reviewSummary?: readonly { readonly label: string; readonly value: string }[];
  readonly nextStep?: string;
  /**
   * WHAT THIS VERSION CHANGED FROM THE ONE IT REVISED (wave 2 corr-3), read from the recorded versions by the one scope
   * owner (`planningRevisionScope`). Absent for a first version and a fresh take that revised nothing.
   */
  readonly revision?: DirectorQuestionRevision;
  /**
   * WHAT ACCEPTING ALSO WRITES (wave 2 PT4): one plain sentence per write its projection makes (the board created, the
   * style written, a place's picture and its earlier films' views frozen, the cast added, panels written or removed).
   * Absent when accepting writes nothing beside the decision. Disclosure only; the projection is unchanged.
   */
  readonly acceptWrites?: readonly string[];
  readonly locationChoice?: {
    readonly placeId: string;
    readonly name: string;
    readonly paragraph: string;
    readonly selected: DirectorLocationCandidate | null;
    readonly candidates: readonly DirectorLocationCandidate[];
    /**
     * The library's top-level locations a new location can be made in. `look`: whether it carries a world look (a new
     * place inside one without is drawn from its own words only, MEASURED_REFERENCE §8cl). `connected` (owner decision C,
     * 2026-11-23): it is, or holds, the library place of a place this design has a passage with, and such worlds come
     * first: an inside belongs in its building's world. Both are read-only hints; a command still names the id and sourceSha.
     */
    readonly worlds: readonly { readonly id: string; readonly name: string; readonly sourceSha: string; readonly look?: boolean; readonly connected?: boolean }[];
  };
}
/**
 * A version against the one it revised (`revisionPairOf`): a correction's recorded base (`how: "base"`, the only kind
 * read against what was asked), what an artist edit edited (`"edit"`), what Update's carry-forward copied (`"carried"`),
 * or, for a pass that read no version (a continuation, a refresh, an earlier correction recorded without its base), the
 * version before it (`"guidance"`, `readBase` false). `scope` is capped for the question (`capRevisionScope`); `sentence`
 * is the one plain line the card, the panel and the Planner's result line all say (`revisionScopeSentence`).
 */
export interface DirectorQuestionRevision {
  readonly baseId: string;
  readonly baseVersion: number;
  readonly readBase: boolean;
  readonly how: "base" | "edit" | "carried" | "guidance";
  readonly scope: RevisionScope;
  readonly sentence: string;
}
/** A real library record and its effective project image, never an inferred plate. */
export interface DirectorLocationCandidate {
  readonly id: string;
  readonly name: string;
  /** Existing Canvas world membership; it does not qualify connected geography. */
  readonly parentId?: string | null;
  readonly description: string;
  readonly image: ComfyRef | null;
  readonly sourceSha: string;
  readonly imageSha256: string | null;
  readonly byteLength: number | null;
  readonly reason: string;
  /**
   * The views kept for this location in the library (earlier films' included) that accepting a place bound to it would
   * freeze into this film beside its picture, by their records (`locationViewsToFreeze`, wave 2 PT4). Absent when unread.
   */
  readonly keptViews?: { readonly slots: readonly string[]; readonly coverageIds: readonly string[] };
}
export interface DirectorProofReading {
  readonly conceptId: string;
  readonly letter: DirectorPitchLetter;
  readonly frameIndex: number;
  readonly art: StoryboardConceptArtV1 | null;
  readonly runId: string | null;
  readonly status: "completed" | "pending" | "failed" | "idle";
  readonly error: string | null;
  /** This is the recorded intent hash, not the output image's byte hash. */
  readonly sourceSha256?: string | null;
  readonly current?: boolean;
}
export interface DirectorProofAuthorizationReading {
  readonly authorizationId: string;
  readonly authorizationSha?: string;
  readonly maxNewRuns: number;
  readonly additionalNewRuns?: number;
  readonly effectiveMaxNewRuns?: number;
  readonly remainingNewRuns?: number;
  readonly usedRuns: number;
  readonly status: string;
  readonly conceptIds?: readonly string[];
  readonly error?: string | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly letters?: readonly DirectorPitchLetter[];
  readonly artifactId?: string | null;
  readonly plannerJobId?: string | null;
  readonly completedImages?: number;
  readonly reusedImages?: number;
  readonly activeRunIds?: readonly string[];
  /** Pictures drawn with the looks (one of each): how many each look gets, and how many that is. Absent otherwise. */
  readonly framesPerLook?: number;
  readonly plannedImages?: number;
}
/**
 * A CHOSEN LOOK CARRYING ON BY ITSELF (2026-12-04, `look-continuation-server.ts`): its visual style, then the next text pass.
 * `text` is what it says to the artist now. `stopped` waits for the artist, with the reason in plain words; `ended` is a look
 * they chose away from. `continue-from-look` carries on from any of them.
 */
export interface DirectorLookContinuationReading {
  readonly continuationId: string;
  readonly letter: DirectorPitchLetter;
  readonly title: string;
  readonly lookArtifactId: string;
  readonly lookContentSha: string;
  readonly status: "writing" | "accepting" | "next" | "done" | "stopped" | "ended";
  readonly text: string;
  readonly reason: { readonly code: string; readonly text: string } | null;
  readonly stylePlanningJobId: string | null;
  readonly styleArtifactId: string | null;
  /** The style was accepted with the look; false when the artist accepted it themselves, or nothing is accepted. */
  readonly styleAccepted: boolean;
  readonly nextPlanningJobId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export interface DirectorConversationMessage extends DirectorMessage {
  readonly conversation?: {
    readonly kind: "milestone" | "decision" | "proofs" | "reply";
    /** The server-built operational lead at the start of this reply's text (S1 boundary): its exact words, so a model's
     *  later window can leave the records' status words out (`directorModelWindowMessages`). Absent on every other reply. */
    readonly operationalLead?: {
      readonly version: 1; readonly text: string;
      /** P2 (2026-11-27), on a mixed reply: the server wrote this part; the records it read, the state sha it binds, and how it
       *  was settled at delivery (`settleDirectorOperationalParagraph`). Absent on rows written before and on a pure reply,
       *  whose reading is the server's own. */
      readonly writer?: "server";
      readonly sources?: DirectorConversationReading["sources"];
      readonly stateSourceSha?: string | null;
      readonly settled?: "kept" | "records-unchanged" | "re-read" | "unread";
    };
    readonly historical?: boolean;
    /**
     * r10 EXPERIMENT: the local 35B's reading of the artist's Shot request and the application's decision on it, as recorded
     * (`directorSemanticShotTurn`). `interpretedBy: "model"` only when a model reading was made; the decision is the
     * application's own (an existing owner asked, a question back, or the existing path).
     */
    readonly semantic?: { readonly version: 1 | 2 | 3 | 4 | 5; readonly interpretedBy: "model" | "skipped" | "unavailable"; readonly operation: string | null; readonly shot: number | null;
      /** v1 (r10) only: the reading's constraints in one list. */
      readonly constraints?: readonly string[];
      /** v2 (r11): what the reading asked to change and to keep, whether it was for now, and how the target was established. */
      readonly changes?: readonly string[]; readonly keep?: readonly string[]; readonly mode?: string | null; readonly established?: string | null;
      /** v2: the seed a proposed take uses and why (reproduce or a new variation). */
      readonly seed?: { readonly choice: "reproduce" | "variation"; readonly seed: number; readonly previousSeed: number | null } | null;
      /** v2: how long the turn waited for the 35B, and why; null when it did not wait. */
      readonly waited?: { readonly ms: number; readonly why: string } | null;
      /** v3 (r12): the two aspects of a motion request the Studio checks (camera held or moved, the subject's pace). */
      readonly camera?: string | null; readonly pace?: string | null;
      /** v4 (r13): the reading judged the words to agree to a waiting offer (the decision is then a confirmation). */
      readonly agreesToPending?: boolean | null;
      /** r15 (on v5): what the message itself asked, as the reading quoted it; only quotes that occur in the message. */
      readonly requests?: readonly string[];
      /** r16 (on v5): the message's acts as the reading gave them, before its operation (`semantic-intent.ts`). */
      readonly intent?: readonly { readonly act: string; readonly words: string; readonly about?: string }[];
      /** Director Brain (2026-11-30, on v5): the reading's target words and candidate Shots, the earlier requests it quoted as
       *  still wanted, the decision's recorded checks, and the earlier messages the records verified as carried into this
       *  turn's card (`kept`) or that did not fit the Planner's limit (`dropped`). Record only: nothing reads them to decide. */
      readonly targetWords?: string | null; readonly candidates?: readonly number[]; readonly stillWanted?: readonly string[];
      readonly checks?: readonly string[]; readonly carried?: { readonly kept: readonly string[]; readonly dropped: readonly string[] };
      /** r16: the deciding Studio kind the intent withheld (a choice asked together with a change), when one was. */
      readonly withheld?: string | null;
      /** v5 (r14): the Studio operation the reading named (a catalogue kind), when it named one. */
      readonly studioKind?: string | null;
      /** v3: the record's Shot by id (a question, a noted keep, an owner's target); the index alone can be renumbered. */
      readonly shotId?: string | null;
      /** r15 recheck: a Studio decision's still-revision mark ("still", or "still-confirmed" for a yes to the Shot question). */
      readonly revision?: string | null;
      /**
       * r15 recheck: on the Studio's own Shot question (a description alone), the artist's message it asks about, and the new
       * still words that message gave exactly (verified against it; null when none). A yes re-verifies them against it.
       */
      readonly question?: { readonly userMessageId: string; readonly exactWords: string | null } | null;
      readonly decision: "owner" | "clarify" | "pass" | "noted" | "confirm" | "studio" | "human-only" | null; readonly owner: string | null; readonly reason: string | null;
      readonly model: string | null; readonly roomPassId: string | null; readonly ms: number };
    readonly source?: "planner" | "system" | "artist" | "agent" | "advisor";
    readonly jobId?: string | null;
    readonly artifactId?: string | null;
    readonly decision?: DirectorDecisionQuestion;
    readonly proofs?: readonly DirectorProofReading[];
    /** Evidence on the existing immutable chat row; never a second state owner. */
    readonly reading?: DirectorConversationReading;
    readonly motionCandidate?: LtxI2vPromptCandidate;
    /** Literal artist fields use the same Guided issuer without a model completion. */
    readonly motionCandidateOrigin?: { readonly kind: "artist-literal"; readonly requestId: string; readonly userMessageId: string };
    readonly motionTestProposal?: DirectorMotionTestProposal;
    /** r12: a take proposal re-presented for a go-ahead names the message it was first offered on; its Authorize binds to that one. */
    readonly motionTestProposalOf?: string;
    /**
     * r14: A SEMANTIC PROPOSAL CARD. The Director read a natural request into this exact Studio command, validated it
     * against the records and the family's own parser, and offers it: nothing runs until the artist presses the card,
     * whose request carries `semanticPress` and the same command (checked by its sha).
     */
    readonly semanticProposal?: { readonly version: 1; readonly kind: string; readonly command: unknown; readonly commandSha: string;
      readonly title: string; readonly lines: readonly string[]; readonly button: string; readonly roomPassId: string | null;
      /** r15: for a planning question's card, the question it answers as it stood (a status change makes the card stale). */
      readonly question?: { readonly messageId: string; readonly status: string };
      /** Director Brain (2026-11-30): "typed" when typed words a legacy parser read were offered as this card. Record only. */
      readonly origin?: "typed" };
    /** r14: the artist's press of a semantic proposal card (on the artist's own turn). */
    readonly semanticPress?: { readonly proposalMessageId: string; readonly commandSha: string };
    readonly motionProposalError?: string;
    readonly characterReference?: DirectorCharacterReferencePreview;
    readonly boardProductionReview?: DirectorBoardProductionReview;
    readonly boardPictureEditReview?: DirectorBoardPictureEditReview;
    readonly stillDirectionReview?: DirectorStillDirectionReview;
    /** r15: on a still Save's turn: who wrote the saved words (the Director, for a proposal) and that the filmmaker accepted them. */
    readonly stillDirectionProvenance?: DirectorStillDirectionProvenance;
    readonly cutReview?: DirectorCutReview;
    readonly cutExport?: DirectorCutExport;
    /** Shoot shots N–M as one take (2026-12-10): the shots and the plan offered; the Editor's own card is shown under it, and only its press queues the take. */
    readonly multishotTake?: DirectorMultishotTakeReview;
    readonly editSequenceReview?: DirectorEditSequenceReview;
    readonly editSequenceApplied?: DirectorEditSequenceApplied;
    readonly currentEditReview?: DirectorCurrentEditReview;
    readonly qualityReview?: DirectorQualityReviewReading;
    /** Polled reading only, in place of `qualityReview`: the saved review's identity without its report. Never shown. */
    readonly qualityReviewOmitted?: DirectorQualityReviewOmission;
    readonly story?: DirectorStoryProposal;
    readonly storyDecision?: DirectorStoryDecision;
    /** First reply on an empty Film: its questions and tap-to-answer options, as structured model output. */
    readonly starter?: DirectorStarterReply;
    /** On an artist turn: the idea typed on Start a piece (the brief), which opened this conversation once. */
    readonly startingIdea?: "brief";
    /**
     * WHAT THE TURN DID, SAID BY THE SERVER (S1, `turn-outcome.ts`): statements built from the command owner's result and
     * checked against the post-command records, or the one "saved nothing" statement of a turn with no write authority.
     * Absent on messages written before it (and on command kinds that carry their own confirmation); a replay returns
     * the stored one unchanged.
     */
    readonly outcome?: DirectorTurnOutcome;
  };
}
/**
 * The Director's structured first reply on an empty Film (`first-conversation.ts`). A tapped option is sent as
 * the artist's own next turn; nothing here drafts, saves or adopts a story.
 */
export interface DirectorStarterReply {
  readonly version: 1;
  /** One sentence saying the artist's idea back; null when no model reply could be used. */
  readonly reflection: string | null;
  /**
   * The direct answer to a direct question in the artist's latest words ("What can you help me with?", "Explain the
   * current step"), a few plain sentences; absent when nothing was asked, and on replies recorded before 2026-11-24.
   */
  readonly answer?: string;
  /** An answer dropped for internal planning words; recorded, never shown. */
  readonly droppedAnswer?: string;
  readonly questions: readonly { readonly question: string; readonly options: readonly string[] }[];
  /** Next steps, each an existing request (`DIRECTOR_STARTER_ACTIONS`); absent when none were offered. */
  readonly actions?: readonly DirectorStarterAction[];
  /** Proposed steps that matched no allowed request; recorded and never offered. */
  readonly droppedActions?: readonly string[];
  /** Questions dropped for internal planning words or Shots that do not exist; recorded, never shown. */
  readonly droppedQuestions?: readonly string[];
  /**
   * The story draft that was waiting when this reply was written (wave 2 corr-8): set by code, never by the model. The
   * conversation shows it as "Revise draft N with these words", which sends revise-story with this binding and the turn's
   * exact words; a stale binding is refused by the story owner as always.
   */
  readonly draftRevision?: { readonly binding: DirectorStoryBinding };
}
export interface DirectorConversationReading {
  readonly mode: "records" | "creative";
  readonly sources: readonly { readonly kind: string; readonly id: string; readonly version?: number; readonly label: string }[];
  /** Milliseconds. Null means not observed; model phases are zero when not invoked. */
  readonly timings: Readonly<Record<string, number | null>>;
  readonly modelInvoked: boolean;
  readonly validation?: readonly string[];
  /**
   * Sentences of the model's reply left out before delivery because they made an operational statement the records do not
   * support (V1 closeout, claims; `directorCheckedModelText`): by kind and count, never the words. The reply delivered the
   * rest, after the server's statement of what went; the Room Pass keeps the raw answer and reads it as held ("trimmed").
   */
  readonly removed?: readonly { readonly kind: string; readonly count: number }[];
  readonly status?: "completed" | "failed";
  readonly error?: string | null;
  readonly stateSourceSha?: string;
  /**
   * Which owner wrote this reply without a model (wave 2 step 3, story-identity U5): "records" for a records question
   * answered from the project records, "fixed" for a fixed reply from an owner (the operation catalogue, a Film's camera
   * or indoor rules). A records question and its answer are not part of the artist's idea or of a model's window; a fixed
   * reply's question may be (K2's kitchen scene is story material). Absent on a model answer and on rows written before.
   * "command": a command's confirmation, read only so its sources (the Run and bytes it recorded) can be shown; it stays
   * in the conversation as any command reply does (plain names, 2026-11-24).
   */
  readonly answeredFrom?: "records" | "fixed" | "command";
  /**
   * The answer deadline of a model call (wave 2 step 3, PT2): when the first piece came, the longest gap between pieces,
   * how long it wrote, and which bound stopped it. `stoppedBy` is what a timeout is read from, never the error's words.
   */
  readonly answerDeadline?: DirectorAnswerDeadlineReading;
  /**
   * Where this answer came from (wave 2 step 3, owner requirement 5): which model answered and why it was the one, or that
   * none did; the authoritative context it was given; how long it took; and whether it was shown or withheld, and by which
   * check. An audit record for the owner and the probes: the conversation never renders it to the artist.
   */
  readonly provenance?: DirectorAnswerProvenance;
  /**
   * WHAT THIS TURN KNEW (awareness v1, 2026-11-25), BY BINDING ONLY: the version and sha of the contract built from the
   * reads this turn made, and the `stateSourceSha` it read (`awareness.ts`). The contract itself is stored once under its
   * sha (`awareness-store-server.ts`): this reading rides every transcript poll and request row, so it carries no more.
   * An audit record: no model reads it and the conversation never renders it. Absent on a turn that read no conversation
   * snapshot (a fixed reply, a command) and on every row written before it; `directorAwarenessBindingOf` reads those null.
   */
  readonly awareness?: DirectorAwarenessBinding;
  /**
   * THE RECORDS A RECORDS ANSWER CITED (#290 P2, `evidence-view.ts`): per answered aspect, the evidence items projected
   * from this turn's awareness contract that the aspect read, as references (identity, standing, origin and source
   * binding; no payload, which the contract stored under `awareness` holds). Bounded; the rest counted. Shown in the
   * reply's "Sources and timing" in plain words. Absent on every other answer and on rows written before it.
   */
  readonly evidence?: DirectorReadingEvidence;
}
export interface DirectorAnswerProvenance {
  readonly version: 1;
  /**
   * What wrote the reply: the records, a fixed reply from an owner, the first conversation's model, a general model
   * answer, the story owner's writer (a propose-story or revise-story command; since 2026-11-24, rows before carry none),
   * or the Editor's proposal model (recorded only while the model routing is on, wave 2 U6).
   */
  readonly path: "records" | "fixed" | "first-conversation" | "general" | "story" | "editor";
  /** Why that path, as the rule that chose it. */
  readonly why: string;
  /**
   * RECORDS ANSWERS FROM AWARENESS (2026-11-25): the aspects of the film a records question asked (`records-answer.ts`),
   * those answered first from the turn's awareness contract, and, when the records could not answer one, why; the model
   * path then answered it. Absent when the question asked none, and on rows before.
   */
  readonly aspects?: { readonly asked: readonly string[]; readonly answered: readonly string[]; readonly declined: string | null;
    /** Asked, and not answered because the record it needs was not read; the answer says so. Absent when none, and on rows before. */
    readonly unread?: readonly string[] };
  /**
   * THE TURN'S QUESTION ROUTE (unit A, 2026-11-25; `question-route.ts`): the labels it found, how sure it was, whether it
   * abstained and why, and what it chose for the turn (a records answer, the model, or deploy 204's path). Absent on a
   * turn the route did not read (a command, a fixed reply's own path) and on rows before.
   */
  readonly route?: DirectorRouteProvenance;
  /**
   * The model that answered, and the rule that chose it; null when no model was asked. With the model routing off one
   * rule exists, `chat-brain-only`: the chat brain answers every model turn. With it on (wave 2 U6) the rule is
   * `director-model-routing`, the selection carries its `basis`, and `attempts` lists every model the turn asked, in
   * order, so a turn the 4B answered after the 35B gave way records both.
   */
  readonly model: { readonly id: string | null; readonly role: "chat" | "planner";
    readonly selection: { readonly rule: string; readonly reason: string; readonly basis?: DirectorModelBasis };
    readonly attempts?: readonly DirectorModelAttempt[] } | null;
  /** The kind of answer and its output limit (`answer-budgets.ts`; a story's is the story owner's own); null when no model was asked. */
  readonly operation: { readonly kind: "factual" | "creative" | "plan" | "starter" | "story" | "edit"; readonly maxTokens: number } | null;
  /** The authoritative context it was given: the state reading's sha, each record with its version and content sha, and the pack's sections. */
  readonly context: {
    readonly stateSourceSha: string | null;
    readonly records: readonly { readonly kind: string; readonly id: string; readonly version?: number; readonly contentSha?: string }[];
    /** Per-Shot rows (each Shot's Run receipts, the Shots a rundown read) as a count and a sha-256 over their sorted ids; the rows stay on `sources`. */
    readonly counted: readonly { readonly kind: string; readonly count: number; readonly sha256: string }[];
    readonly sections: readonly { readonly id: string; readonly status: string; readonly shown: number; readonly total: number; readonly tokens: number }[] | null;
  };
  readonly latency: {
    readonly answerMs: number | null;
    /**
     * From the start of the model call to its first word, THE WAIT FOR CAPACITY INCLUDED. Kept as it always was, for the
     * readers of rows written before 2026-11-24; the answer deadline's own `firstWordMs` starts after the wait, so read
     * `capacityWaitMs` and `firstWordAfterWaitMs` to tell them apart.
     */
    readonly firstWordMs: number | null;
    readonly inferenceMs: number | null;
    /** How long the call waited for the model's capacity (its slot and tokens) before anything was sent; absent on rows before 2026-11-24. */
    readonly capacityWaitMs?: number | null;
    /** From holding the slot, the wait over, to the first word: the answer deadline's measure. Absent on rows before 2026-11-24. */
    readonly firstWordAfterWaitMs?: number | null;
  };
  /** Prompt tokens as counted for the pack, streamed answer pieces (about a token each) and reasoning tokens; null with no model. */
  readonly tokens: { readonly prompt: number | null; readonly answerPieces: number | null; readonly reasoning: number | null } | null;
  readonly delivery: {
    readonly delivered: boolean;
    /** The checks that withheld it ("source-changed" when the records changed while it was written); empty when shown or failed. */
    readonly withheldBy: readonly string[];
    readonly stoppedBy: "first-word" | "quiet" | "writing" | "capacity" | null;
    /** The model stopped at its output limit; null when not known. */
    readonly truncated: boolean | null;
    readonly settled?: "kept" | "re-read" | "lead-kept" | "withheld" | "records-unchanged";
    /**
     * The pack's internal names the model wrote, each shown to the artist as its plain words instead (`plain-names.ts`,
     * 2026-11-24): the name, the words and how often. Absent when none; the model's own words stay in its Room Pass.
     */
    readonly renamed?: readonly { readonly name: string; readonly label: string; readonly count: number }[];
  };
  /**
   * Each model call behind the answer, in order (2026-11-24; a story answer records them, one or more). A story's first
   * answer can be refused by the owner's checks and repaired by a second call: the refused call says why in plain words,
   * and the answer's own latency covers every call. Absent on other answers, which are one call, and on rows before.
   */
  readonly calls?: readonly DirectorAnswerProvenanceCall[];
}
/**
 * WHY THE DIRECTOR'S MODEL ROUTING CHOSE ITS MODEL (wave 2 U6). `planner-idle` chose the 35B planner; every other basis
 * chose the 4B, and says why the 35B was not used. The artist reads each in plain words (`model-routing-words.ts`).
 */
export type DirectorModelBasis = "planner-idle" | "planner-not-configured" | "planning-pass" | "renders" | "gpu-work"
  | "planner-not-loaded" | "planner-busy" | "planner-unreadable" | "planner-stopping";
/** One model a Director turn asked (wave 2 U6). Never the model's words or reasoning, and never an error's text. */
export interface DirectorModelAttempt {
  /** The story call this attempt served; absent on a one-call answer. */
  readonly purpose?: "answer" | "repair" | "place-repair";
  readonly role: "chat" | "planner";
  /** The endpoint's own model as the call heard it; null when it was not reached or named none. */
  readonly model: string | null;
  /** It answered; it gave way to planner work; the planner went away under it; or its answer could not be used. */
  readonly outcome: "answered" | "gave-way" | "stopped" | "failed";
  /**
   * What ended an attempt that did not answer: planner work arrived, the planner was busy, the planner was released for
   * a render or otherwise went away, its answer was unusable, or the turn's own bound or cancel ended it.
   */
  readonly cause?: "planning-work" | "busy" | "released" | "went-away" | "unusable" | "turn-ended";
  /** In plain words; null when it answered. */
  readonly why: string | null;
  readonly callMs: number | null;
}
export interface DirectorAnswerProvenanceCall {
  /** The first answer, a repair of an answer the checks refused, or a repair of a place a revision left unchanged. */
  readonly purpose: "answer" | "repair" | "place-repair";
  /**
   * Its answer was the one shown; refused by the checks; valid but replaced by a repair's; passed the checks but not shown,
   * because the turn failed after it (`undelivered`); or the call failed, its answer unreadable or never written.
   */
  readonly outcome: "accepted" | "refused" | "replaced" | "undelivered" | "failed";
  /** Why it was refused, replaced, not delivered or failed, in plain words; null when accepted. */
  readonly why: string | null;
  readonly latency: { readonly callMs: number | null; readonly capacityWaitMs: number | null; readonly firstWordAfterWaitMs: number | null };
  readonly tokens: { readonly prompt: number | null; readonly answerPieces: number | null };
}
export interface DirectorAnswerDeadlineReading {
  readonly firstWordMs: number | null;
  readonly quietMs: number;
  readonly writingMs: number | null;
  readonly stoppedBy: "first-word" | "quiet" | "writing" | "capacity" | null;
  /** `capacityWaitMs` is absent on readings written before the wait had a bound (2026-11-24). */
  readonly bounds: { readonly firstWordMs: number; readonly quietMs: number; readonly writingMs: number; readonly capacityWaitMs?: number };
}
/** Observations of the existing request, not an execution or approval owner. */
export interface DirectorConversationExecution {
  readonly requestId: string;
  readonly requestLedgerId: string;
  readonly attempt: number;
  readonly phase: "reading-context" | "waiting-capacity" | "model-processing" | "generating" | "complete" | "failed";
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly userMessageId: string | null;
  readonly assistantMessageId: string | null;
  readonly roomPassId: string | null;
  /** Existing durable planning job when this turn delegates an explicit motion draft. */
  readonly planningJobId?: string;
  readonly model: string | null;
  readonly answerPieces: number;
  readonly answerChars: number;
  readonly answerPreview: string;
  readonly error: string | null;
  readonly retryable: boolean;
  /**
   * The model answered from records that changed before its answer could be shown, so it was withheld and the turn can
   * be retried (wave 2 step 3, PT1). The phase is "failed" so the existing retry applies; this tells it from a failure.
   */
  readonly withheld?: "source-changed";
  /** Exact original request; retry transport metadata is excluded. */
  readonly input: DirectorConversationPostInput;
}
/** The validation line on a model answer withheld because the records changed while it was written (PT1). */
export const DIRECTOR_SOURCE_CHANGED_NOTE = "Current project identity changed during inference; outdated answer withheld.";
/**
 * The most new concept proof images one budget may name, as the planning question card offers it (its "Maximum new proof
 * images" field) and as the Director's proof card builds it (review r15, finding 4). The proof owner itself admits up to 24.
 */
export const DIRECTOR_PROOF_CARD_MAX_NEW_RUNS = 18;
/** Current selected production media, read from Shots. Availability is not artist approval. */
export interface DirectorProductionReading {
  readonly shots: readonly {
    readonly id: string;
    readonly index: number;
    readonly label: string;
    readonly still: ComfyRef | null;
    readonly stillRunId: string | null;
    readonly clip: ComfyRef | null;
    readonly clipRunId: string | null;
  }[];
  readonly stillCount: number;
  readonly clipCount: number;
  readonly nextStep: string;
  /** The quality-review sentence an exact reading put in front of nextStep (null: none); absent on a polled reading. */
  readonly qualityAdvice?: string | null;
  /** Optional on historical snapshots; current reads project the existing cut owners. */
  readonly cut?: DirectorRetrievedCut;
}
/** Observed saved editorial state, not export authority or a visual verdict. */
export interface DirectorRetrievedCut {
  /** Additive Editor sequence. Legacy Shot cut and master below retain their own authorities. */
  readonly sequence?: {
    readonly id: string | null;
    readonly historyEntryId: string;
    readonly revision: number;
    readonly name: string | null;
    readonly fps: number | null;
    readonly frames: number | null;
    readonly seconds: number | null;
    readonly sourceSha256: string | null;
    readonly sources: readonly { readonly id: string; readonly ref: ComfyRef; readonly runId: string | null; readonly sha256: string }[];
    readonly exports: readonly { readonly id: string; readonly ref: ComfyRef; readonly entryId: string; readonly sequenceSha256: string;
      readonly sha256: string; readonly byteLength: number; readonly createdAt: string; readonly seconds: number | null;
      readonly sourceMatch: "current" | "older-entry" | "unknown" }[];
    readonly releaseApproval: "not-recorded" | "approved" | "rejected";
    /** The artist's "Mark film complete" (owner decision D) when one is recorded; absent otherwise. Read, never written. */
    readonly filmComplete?: EditSequenceFilmCompletionSummary;
    readonly error: string | null;
  } | null;
  readonly edit: {
    readonly enabled: boolean;
    readonly fps: number | null;
    readonly sourceSha: string;
    readonly seconds: number | null;
    readonly error: string | null;
  };
  readonly master: {
    readonly ref: ComfyRef;
    readonly createdAt: string;
    readonly sha256: string | null;
    readonly byteLength: number | null;
    readonly clipCount: number;
    /** Recorded export seek-map duration; null when that map is unavailable. */
    readonly seconds: number | null;
    readonly approved: boolean;
    /** Exact export-input comparison only; this never qualifies the picture. */
    readonly sourceMatch: "current" | "stale" | "unknown";
    readonly sourceMatchReason: string;
    readonly error: string | null;
    /** Polled reading only: the master's bytes were not read, so sha256/byteLength are null and no byte match is claimed. */
    readonly evidence?: "omitted";
  } | null;
}
/** A fresh observation of existing owners. It is never an authorization or a second state store. */
export interface DirectorStateRetrieval {
  readonly projectId: string;
  readonly observedAt: string;
  /** Material identity excludes observation time and chat/request activity. */
  readonly sourceSha: string;
  /**
   * The project's own records only: `sourceSha`'s material less this machine's facts, read errors and the Director's
   * internal specialist passes. Settling compares it, so a host-only change never withholds an answer. Absent on old reads.
   */
  readonly recordsSha?: string;
  /**
   * Absent: every current still, clip and master was identified from its bytes in THIS reading, and the quality review
   * re-prepared its sources. "omitted": the polled reading read none of them; media rows carry `evidence: "omitted"`
   * and state.qualityReview is absent. "carried" (client only): the rows are the exact reading taken at `carriedFrom`
   * under the same evidenceKey. An omitted or carried reading binds nothing; every action reads the bytes again.
   */
  readonly mediaEvidence?: "omitted" | "carried";
  /** Change mark over what media evidence depends on: the project write, media locators and Runs, their receipts, the quality cursor. No bytes. */
  readonly evidenceKey?: string;
  readonly carriedFrom?: string;
  readonly projectSourceSha: string;
  readonly artifacts: readonly { readonly id: string; readonly kind: string; readonly key: string; readonly version: number;
    readonly status: string; readonly stale: boolean; readonly acceptedCurrent: boolean; readonly contentSha: string; readonly inputsSha: string }[];
  readonly shots: readonly { readonly shotId: string; readonly index: number; readonly label: string;
    readonly sourceSha: string | null; readonly directionRevision: string | null; readonly sourceError: string | null;
    readonly stillPackageId: string | null;
    /** Current host-resolved motion package, including project/default pins; absent on old reads. */
    readonly motionPackageId?: string | null;
    readonly still: DirectorRetrievedMedia | null; readonly clip: DirectorRetrievedMedia | null;
    readonly manualReview?: DirectorManualClipReviewReading | null }[];
  readonly jobs: readonly { readonly runId: string; readonly shotId: string | null; readonly kind: string; readonly stage: string | null;
    readonly status: string; readonly stopRequested: boolean; readonly startedAt: string | null; readonly updatedAt: string; readonly error: string | null }[];
  readonly jobsRead: boolean;
  readonly jobScope: string;
  readonly budgets: readonly DirectorRetrievedBudget[];
  readonly budgetsRead: boolean;
  readonly cut?: DirectorRetrievedCut;
  readonly hardware: {
    readonly profileId: string; readonly profileSource: string; readonly arch: string | null; readonly memoryModel: string | null;
    readonly physicalCapacityBytes: number | null; readonly observedAt: string | null; readonly modelListingReadable: boolean;
    readonly memoryPolicy: string | null;
    /** Engines' observed switch eligibility; never a guardian admission. */
    readonly memorySwitch?: { readonly available: boolean | null; readonly setBy: string | null;
      readonly hold: { readonly since: string; readonly detail: string | null } | null };
    readonly packages: readonly { readonly id: string; readonly hostEligible: boolean;
      readonly installed: boolean | null; readonly operationalStatus: string; readonly hostRefusal: string | null;
      readonly runtimeRefusal: string | null; readonly memoryPolicyRequirement?: string | null; readonly missingWeights: readonly string[] }[];
    readonly admission: "not-requested"; readonly error: string | null;
  };
  readonly errors: readonly string[];
}
export interface DirectorRetrievedMedia {
  readonly ref: ComfyRef;
  readonly runId: string | null;
  readonly sha256: string | null;
  readonly receiptBound: boolean;
  readonly verdict: { readonly eventId: string; readonly artifactSha256: string; readonly verdict: string; readonly actor: string;
    readonly recordedAt: string; readonly note: string | null } | null;
  readonly error: string | null;
  /** Polled reading only: these bytes were not read, so nothing is bound and no verdict is reported for them. */
  readonly evidence?: "omitted";
}
export interface DirectorRetrievedBudget {
  readonly authorizationId: string;
  readonly authorizationSha: string | null;
  readonly scope: "proofs" | "assets" | "production-stills" | "production-clips";
  readonly status: string;
  readonly maxNewRuns: number;
  readonly effectiveMaxNewRuns: number;
  readonly usedRuns: number;
  readonly remainingNewRuns: number;
  readonly targets: readonly string[];
  readonly runIds: readonly string[];
  readonly error: string | null;
}
export interface DirectorConversationSnapshot {
  /** Same canonical project read as this GET snapshot, including recovered edits. */
  readonly project?: Project;
  readonly messages: readonly DirectorConversationMessage[];
  readonly question: DirectorDecisionQuestion | null;
  readonly summary: string;
  readonly state: {
    readonly planningStages: readonly PlanningStageRow[];
    readonly artifacts: readonly (PlanningArtifact & { readonly stale: boolean })[];
    readonly proofs: readonly DirectorProofReading[];
    readonly proofAuthorizations: readonly DirectorProofAuthorizationReading[];
    /** The look the artist chose, carrying on by itself: the newest one for the look that is chosen now; null when none. */
    readonly lookContinuation?: DirectorLookContinuationReading | null;
    /** A Fix press still fixing what the checks found, round by round (`fix-loop-server.ts`); absent when none is. */
    readonly fixLoop?: DirectorFixLoopReading | null;
    /** The current looks' exact version, so a look can be chosen whatever the Director is asking; null when none is current. */
    readonly lookBinding?: DirectorDecisionBinding | null;
    readonly preference: { readonly letter: DirectorPitchLetter; readonly title: string; readonly jobId: string; readonly note: string } | null;
    readonly error: string | null;
    readonly story?: DirectorStoryReading;
    readonly assets?: DirectorAssetReading;
    readonly characterReferences?: DirectorCharacterReferenceReading;
    readonly production?: DirectorProductionReading;
    readonly execution?: DirectorConversationExecution | null;
    readonly retrieval?: DirectorStateRetrieval;
    readonly qualityReview?: DirectorQualityReviewReading | null;
    readonly qualityReviewError?: string | null;
  };
}
export interface DirectorConversationPostInput {
  readonly text: string;
  readonly shotId?: string | null;
  readonly runId?: string | null;
  readonly requestId?: string;
  readonly replyToMessageId?: string;
  /** Exact displayed motion preview; context only, never consent by itself. */
  readonly motionCandidate?: DirectorMotionCandidateBinding;
  /** Exact displayed motion-test proposal; context alone grants no GPU allowance. */
  readonly motionTest?: DirectorMotionTestBinding;
  /** Exact clip visible in the production review; context alone is never a verdict. */
  readonly clipReview?: DirectorClipReviewBinding;
  /** Exact displayed instructions, and exact output identities when reviewing an image. */
  readonly characterReference?: DirectorCharacterReferenceBinding;
  /** Exact Board/picture preview visible in this conversation; context grants no authority. */
  readonly boardProduction?: DirectorBoardProductionBinding;
  readonly boardPictureEdit?: DirectorBoardPictureEditBinding;
  /** Exact displayed still preview and generation scope; neither supplies consent. */
  readonly stillDirection?: DirectorStillDirectionBinding;
  readonly stillRender?: DirectorProductionStillRenderBinding;
  /** Exact displayed selected-take review; context alone never saves or exports. */
  readonly cutReview?: DirectorCutReviewBinding;
  /** Exact proposed non-destructive sequence edit; context alone grants no write. */
  readonly editSequenceReview?: DirectorEditSequenceBinding;
  /** Selection from the active Editor read; validated against the canonical sequence. */
  readonly editorContext?: DirectorEditSequenceContext;
  readonly command?: DirectorConversationCommand;
  /**
   * r14: the artist's press of a semantic proposal card: the server-written proposal message and the sha of the exact
   * command it names (`command` above carries that command). The route checks both against the records before anything runs.
   */
  readonly semanticPress?: { readonly proposalMessageId: string; readonly commandSha: string };
  /** Reattempt only a recorded failed, non-executing model conversation. */
  readonly retry?: boolean;
  /** Open an empty Film's conversation with its Start-page brief as the first artist turn (once, by its stable request). */
  readonly startingIdea?: true;
}

export interface DirectorClipReviewBinding {
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
  readonly output: ComfyRef;
  readonly artifactSha256: string;
  /** Attribution correction addresses this exact existing receipt event. */
  readonly verdictEventId?: string;
}
