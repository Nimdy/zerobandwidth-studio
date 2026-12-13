/**
 * THE FILM'S NEXT STEP, IN PLAIN WORDS (owner, 2026-11-16, after adopting a story: "this is all confusing for new
 * users.... its not UX at all"). Adopting a story put nine planning stages, finding codes and two different Accept
 * buttons in front of a first-time artist, and nothing said what to do next.
 *
 * This reads what already exists (the planning stage table, the Director's current question and the version it is
 * bound to) and says ONE thing: where the film is, what the Director is doing or needs, and the one button that moves
 * it on. It decides nothing and runs nothing: every action it names is an existing command (the Director's
 * accept-and-continue, or a planning Run), and the artist still presses it.
 */
import { FILM_SEASONS_CHECKED_FROM, filmStorySeasons } from "@/lib/projects/planning/film-seasons";
import type { PlanningStageKeyRow, PlanningStageRow } from "@/lib/api-client";
import type { DirectorConversationSnapshot, DirectorDecisionQuestion, DirectorLocationCandidate, DirectorPlanningCommand, DirectorQuestionRevision } from "@/lib/director/conversation-types";
import { filmPlaceKey } from "@/lib/director/film-references";
import { FILM_PLACE_VIEWS_OPEN, filmAngleDraws, filmPlaceLocations, filmPlaceViews, filmPlaceViewsDrawing, type FilmAngleDraw, type FilmPlaceViewsRow } from "@/lib/director/film-angle-pictures";
import { locationViewCost, locationViewTime } from "@/lib/projects/location-view-cost";
import { filmPlanClock, filmPlanPreview, filmOffRuleNote, filmOffRuleSentence, filmScenePlanOffRuleShots, filmScenesPlainLines, filmScenesSetUpNote, filmScenesTargetNote } from "@/lib/director/film-plan-preview";
import { filmClipsRenderLine } from "@/lib/projects/film-render-time";
import type { DirectorAssetBinding, DirectorAssetCommand, DirectorAssetReading, DirectorAssetVariantReading } from "@/lib/director/asset-development-types";
import { directorFirstConversationApplies } from "@/lib/director/first-conversation";
import { filmProductionStepOf, type DirectorProgram } from "@/lib/director/program";
import { filmCardGoesToProduction, filmCardRows, filmKeyCurrent, filmKeyWorking, filmLiveKeys } from "@/lib/director/film-walk";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { storyboardUndrawnPanels } from "@/lib/projects/storyboard-undrawn";
import type { FilmNotesReadingV1 } from "@/lib/projects/planning/film-notes";
import { FILM_FIX_NOTE_HEAD, FILM_FIX_NOTE_PLAIN_HEAD, filmFindingLine, filmFindingPathSteps, filmFindingTarget, filmFixFindingMessage, filmFixNoteLine } from "@/lib/projects/planning/film-fix-note";
export { filmFindingLine, filmFindingTarget, filmFindingWithSlot } from "@/lib/projects/planning/film-fix-note";
import { planningRunAll, planningStopAll } from "@/lib/projects/planning/planning-card-model";
import { filmConnectedInteriors, type FilmPassagePlace } from "@/lib/projects/planning/film-interiors";
import type { LocationAngleReading, Project } from "@/lib/projects/types";

/** The seven workspace steps, as a new artist reads them. */
export const FILM_PATH: readonly { readonly tab: ArtistStage; readonly name: string }[] = Object.freeze([
  { tab: "brief", name: "Story" },
  { tab: "look", name: "Look" },
  { tab: "references", name: "Cast and places" },
  { tab: "board", name: "Shot list" },
  { tab: "still", name: "Stills" },
  { tab: "motion", name: "Motion" },
  { tab: "edit", name: "Edit" },
]);

interface StageWords {
  readonly tab: ArtistStage;
  readonly name: string;
  readonly working: string;
  readonly workingBody: string;
  readonly reviewTitle: string;
  readonly reviewBody: string;
  /** What the Director asks about the version in hand (owner, 2026-12-04: "it should be looking as if the director is asking"). */
  readonly ask: string;
  /** What a yes to the step before this one starts, as its button says it. */
  readonly will: string;
  readonly accept?: string;
  /** The change box's example for this step, when the card's general one asks for something it cannot do. */
  readonly changeHint?: string;
}

/** Each Film planning stage in the artist's words: what the Director is doing, and what the artist decides. */
export const FILM_STAGE_WORDS: Readonly<Record<string, StageWords>> = Object.freeze({
  "film-notes": { tab: "brief", name: "Story breakdown",
    working: "Reading your story", workingBody: "The Director is breaking it into scenes, spoken lines and timing. This usually takes under a minute.",
    /* "Make it four scenes" asked here came back unchanged, silently, in both Four Seasons runs: this step keeps only the
       scenes a story marks itself, and the film's scenes are divided later, at Scene timing. So the card says that. */
    reviewTitle: "Here's how the Director read your story", reviewBody: "It keeps the scenes your story marks itself; the film's scenes and shots are divided later, at Scene timing.",
    changeHint: "Say it in your own words, for example: she reaches the cabin door at the end, but does not go inside.",
    ask: "Did I read your story the way you meant it?", will: "read my story", accept: "Yes, show me three looks · draws up to 12 pictures" },
  "film-look": { tab: "look", name: "Three looks",
    working: "Writing three looks for your film", workingBody: "Nothing for you to do yet. You choose one when they are ready.",
    reviewTitle: "Pick a look for your film", reviewBody: "Press Choose on the one that feels like your film. The Director carries on from there.",
    ask: "Which look feels like your film?", will: "write three looks", accept: "Show me the three looks" },
  "film-design-style": { tab: "look", name: "Visual style",
    working: "Getting your film's look ready", workingBody: "The Director is writing down your look so every picture follows it. Your cast comes next, by itself. You can leave this page.",
    reviewTitle: "Your film's visual style", reviewBody: "These are the rules every picture follows.",
    ask: "Does this match the look you chose?", will: "write the visual style" },
  "film-design-presence": { tab: "references", name: "Cast",
    working: "Designing how your cast appears", workingBody: "The Director is describing how each person looks in this film.",
    reviewTitle: "How your cast appears", reviewBody: "How each person looks in this film.",
    ask: "Is this how your cast should look?", will: "describe my cast" },
  "film-design-place": { tab: "references", name: "Places",
    working: "Designing the places", workingBody: "The Director is describing each place the story happens.",
    reviewTitle: "The places in your film", reviewBody: "Each place the story happens.",
    ask: "Is this how you picture it?", will: "describe my places" },
  "film-design-props": { tab: "references", name: "Props",
    working: "Listing the props", workingBody: "The Director is listing the objects the story needs.",
    reviewTitle: "The props in your film", reviewBody: "The objects the story needs.",
    ask: "Are these the right props?", will: "list the props" },
  "film-design-angles": { tab: "references", name: "Locations plan",
    working: "Planning more angles of each place", workingBody: "The Director is choosing which new pictures each place needs. Nothing is drawn yet.",
    reviewTitle: "More angles of your places", reviewBody: "More pictures of each place, so your shots do not all start from the same one. Nothing is drawn yet.",
    ask: "Are these the pictures you want of each place?", will: "plan more angles of each place" },
  "film-scenes": { tab: "board", name: "Scene timing",
    working: "Timing the scenes", workingBody: "The Director is working out how long each scene runs.",
    reviewTitle: "Your film, scene by scene", reviewBody: "Your story, divided into scenes.",
    ask: "Is this how you want your film divided?", will: "divide my film into scenes" },
  "film-blocking": { tab: "board", name: "Blocking",
    working: "Blocking each scene", workingBody: "The Director is placing the furniture, choosing the views each scene is covered from, and working out where everyone stands and moves.",
    reviewTitle: "Where everyone stands", reviewBody: "Each scene's furniture, the side of the action the camera keeps to, its views and each person's path. The shots keep to it.",
    ask: "Is this how you want everyone placed?", will: "work out where everyone stands" },
  "film-shots": { tab: "board", name: "Shot list",
    working: "Writing the shot list", workingBody: "The Director is writing every shot: what we see, the camera and how long it holds.",
    reviewTitle: "Your shot list", reviewBody: "Every shot in order.",
    ask: "Are these the shots you want?", will: "write my shot list" },
});

export type FilmNextAction =
  /** The Director's own accept-and-continue command, bound to its current question. */
  | { readonly kind: "director-accept"; /** Accepting the locations plan also draws its pictures, as the button says. */ readonly drawAngles?: true }
  /**
   * The Director's own request-correction, its note the exact findings shown on the card (one press, visible in chat).
   * `revises`: the version it corrects (the question's own), sent as the correction's base, which the planner reads whole.
   * Absent, the Director revises the version its question is bound to (wave 2 corr-1). `null`: revise nothing, the
   * scene-timing presses ("Time them to …", "Set up the scenes first"), which restructure the timing they would read.
   */
  | { readonly kind: "director-fix"; readonly note: string; readonly revises?: string | null }
  /**
   * An existing planning Run for a stage that is ready, failed or out of date. `note` and `revises` are the run route's own
   * guidance and base (`POST …/planning/[stage]/run`), the same owner a Director correction queues through.
   */
  | { readonly kind: "run"; readonly stage: string; readonly key: string; readonly fresh: boolean; readonly note?: string; readonly revises?: string }
  /** Every part of a stage that nothing answers yet, queued to run one after another (the run route's `all`). */
  | { readonly kind: "run-all"; readonly stage: string }
  /** The stage's passes in flight, stopped through the queue's own stop, in this order. */
  | { readonly kind: "stop-passes"; readonly jobIds: readonly string[] }
  /** "Update · keeps your choices": copy the accepted version with only the swapped or removed library binding replaced (a draft). */
  | { readonly kind: "carry-forward"; readonly stage: string; readonly key: string }
  /** The artist's one press on a carried-forward draft: the ordinary accept, with the look's letter. */
  | { readonly kind: "accept-carried"; readonly stage: string; readonly artifactId: string; readonly choice: string | null }
  /** Carry on from the chosen look: the Director's own hand-off, which writes and settles the visual style, then starts the cast. */
  | { readonly kind: "continue-from-look" }
  /** Only a way to the tab where the step's work is. */
  | { readonly kind: "open"; readonly tab: ArtistStage }
  /** One of the Director's own cast-development commands (prepare, draw, bring to life, pick, make official, carry the cast), sent with the words shown. */
  | { readonly kind: "director-asset"; readonly text: string; readonly command: DirectorAssetCommand }
  /** The Director's own location choice for a place draft (reuse a library location, or make a new one), bound to its question. */
  | { readonly kind: "director-command"; readonly text: string; readonly command: FilmLocationCommand }
  /** Draw the Director's suggested views on their library locations (`POST /api/locations/[id]/angles`), on the artist's press. */
  | { readonly kind: "draw-angles"; readonly draws: readonly FilmAngleDraw[] }
  /** Puts every finished picture named here in the film: each is the artist's own pick, all in one press. */
  | { readonly kind: "pick-angles"; readonly picks: readonly { readonly locationId: string; readonly runId: string; readonly sha256: string }[] }
  /**
   * Draw the places' own pictures first, each the exact request its Canvas studio sends (`POST /api/locations/[id]/render`,
   * the establishing route), on the artist's press. Their views are edits of these pictures.
   */
  | { readonly kind: "draw-pictures"; readonly pictures: readonly FilmPlacePictureDraw[] }
  /**
   * The board's own Approve or Build (owner, 2026-11-18: the card said "Approve and build" with no button while both
   * buttons sat at the bottom of the page). Pressed through the board's build panel, which owns them
   * (`StoryboardBuildPanel`): the same calls, and an approval refused over open findings is answered there.
   */
  | { readonly kind: "board"; readonly verb: FilmBoardVerb };
/** The board presses the card makes: draw every sketch (the board's own sketch pass), approve, build. */
export type FilmBoardVerb = "sketch" | "approve" | "build";
/** One place's own picture to draw: its location and the exact establishing request (`LocationPictureNeed.request`). */
export interface FilmPlacePictureDraw { readonly locationId: string; readonly placeName: string; readonly prompt: string; readonly width: number; readonly height: number }
/** One suggested view to draw: its location, kind, thing and wall, and how many drawings of it (one when absent). */
export type { FilmAngleDraw } from "@/lib/director/film-angle-pictures";

export type FilmLocationCommand = Extract<DirectorPlanningCommand, { readonly kind: "select-location" | "create-location" }>;

/**
 * A PLACE'S HOME IN THE LIBRARY, ON THE CARD (owner, 2026-11-17, a screenshot: the card said "The places in your film"
 * with only Change something, while the choice it waited on, a library location or a new one, sat in the Director's
 * panel). Every Film place is bound to a Canvas location before it can be accepted. The candidates are the question's
 * own (real library records with their images); each press is the Director's own select-location or create-location.
 */
export interface FilmLocationStepView {
  readonly placeId: string;
  /** The fixed things the place holds, in its own words: where its other areas and angles look. */
  readonly areas: readonly string[];
  readonly name: string;
  readonly paragraph: string;
  readonly selected: DirectorLocationCandidate | null;
  readonly candidates: readonly DirectorLocationCandidate[];
  readonly worlds: readonly { readonly id: string; readonly name: string; readonly sourceSha: string; readonly look?: boolean; readonly connected?: boolean }[];
  readonly select: ((candidate: DirectorLocationCandidate) => FilmNextAction) | null;
  readonly create: ((world: { readonly id: string; readonly name: string; readonly sourceSha: string } | null) => FilmNextAction) | null;
}

/**
 * WHAT A NEW LOCATION'S PICTURE WILL BE DRAWN FROM, BESIDE THE WORLD IT IS MADE IN (owner decision C, 2026-11-23). A place
 * is drawn from its own words and its world's look (MEASURED_REFERENCE §8cl: the look of material, light and mood, never
 * the layout); in a world with no look, from its own words only, so an inside does not take its building's materials
 * unless the words name them. Said before the press, while the world can still be chosen.
 */
export function filmLocationWorldNote(world: { readonly name: string; readonly look?: boolean } | null): string {
  if (world && world.look === false) return `Its picture is drawn later, after the props, from its own words only: ${world.name} has no world look to share its material and light.`;
  if (world && world.look) return `Its picture is drawn later, after the props, from its own words and ${world.name}'s look.`;
  return "Its picture is drawn later, after the props.";
}

/**
 * THE CAST THE LOOK STILL NEEDS, ON THE CARD (owner, 2026-11-16: "that handoff needs to be … smooth"). Present
 * while the accepted look's chosen pitch has an open need: the candidates to pick from, with their clips, and the
 * exact words they were or will be drawn with.
 */
export interface FilmCastStepView {
  readonly binding: DirectorAssetBinding | null;
  readonly variant: DirectorAssetVariantReading | null;
  /** The candidates can be picked on this step. */
  readonly pick: boolean;
  /** A second press beside the step's own: bring the candidates to life, or draw them again. */
  readonly more: readonly { readonly label: string; readonly action: FilmNextAction }[];
  /** Nothing is drawn yet: the card first says what the look means for her (`filmLookMeaning`). */
  readonly before?: boolean;
}

/** The accepted look's chosen pitch and what it still needs, read from the Director's versions. */
export interface FilmCastNeeds {
  readonly letter: string | null;
  readonly needs: readonly { readonly index: number; readonly needs: string; readonly why: string }[];
  readonly assets: DirectorAssetReading | null;
}

/**
 * The accepted look's chosen pitch's open needs, from the conversation's versions (newest accepted look). The server
 * parsed and validated that version when it was accepted; this only reads its letter and cast, so the card needs no
 * planning parser (and no Node hashing) in the browser.
 */
type FilmLookArtifacts = readonly { readonly kind: string; readonly status: string; readonly version?: number; readonly content: unknown }[] | undefined;

/** The newest accepted look's pitches and its chosen letter, as recorded (the server validated it when it was accepted). */
function acceptedLookPitches(artifacts: FilmLookArtifacts): { readonly chosen: string; readonly pitches: readonly unknown[] } | null {
  const look = (artifacts ?? []).filter((row) => row.kind === "film.look" && row.status === "accepted").sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
  const content = look?.content as { readonly chosen?: unknown; readonly pitches?: unknown } | null | undefined;
  if (!content || typeof content.chosen !== "string" || !Array.isArray(content.pitches)) return null;
  return { chosen: content.chosen, pitches: content.pitches };
}

export function filmCastNeeds(artifacts: FilmLookArtifacts, assets: DirectorAssetReading | null | undefined): FilmCastNeeds | null {
  const look = acceptedLookPitches(artifacts);
  if (!look) return null;
  const pitch = look.pitches.find((row): row is { letter: string; cast: unknown } => !!row && typeof row === "object" && (row as { letter?: unknown }).letter === look.chosen);
  if (!pitch || !Array.isArray(pitch.cast)) return null;
  const needs = (pitch.cast as unknown[]).flatMap((member, index) => {
    const row = member as { needs?: unknown; why?: unknown } | null;
    return row && typeof row === "object" && typeof row.needs === "string" ? [{ index, needs: row.needs, why: typeof row.why === "string" ? row.why : "" }] : [];
  });
  return { letter: pitch.letter, needs, assets: assets ?? null };
}

export interface FilmNextStepView {
  readonly phase: "story" | "working" | "review" | "choose" | "start" | "failed" | "needs-change" | "waiting" | "planned" | "out-of-date";
  readonly stage: string | null;
  readonly tab: ArtistStage;
  readonly step: { readonly number: number; readonly of: number; readonly name: string };
  readonly title: string;
  readonly body: string;
  /** A short plain reading of the version waiting for review. */
  readonly lines: readonly string[];
  /** What the lines are, for the list's name: what the Director read, wrote, or what changed (the card's default). */
  readonly linesLabel?: string;
  /** What waits for review as pictures to look at, not lines to read: each place's new angles, or each scene. */
  readonly cards?: readonly FilmPictureCard[];
  /** The Director's question about what is in hand; the buttons are its answers. */
  readonly ask?: string;
  readonly primary: { readonly label: string; readonly action: FilmNextAction } | null;
  /**
   * ALL OF IT IN ONE PRESS (2026-12-04, #230): on a stage written in separate parts, "Run all places" beside the step's own
   * button while two or more wait to be written, and "Stop all" while two or more are in flight. Absent otherwise.
   */
  readonly batch?: { readonly label: string; readonly action: FilmNextAction } | null;
  /**
   * ACCEPT ANYWAY, WITH A REASON (2026-11-16). A draft whose blocks are not cast blocks may be accepted with the
   * artist's note, kept with the decision (the planning accept's existing `acknowledge`). The style lock's blocks came
   * from words in the chosen look itself, so asking the Director again could not clear them.
   */
  readonly acceptAnyway?: { readonly stage: string; readonly artifactId: string; readonly blocks: number } | null;
  /** "Change something" can send the artist's words to the Director as a correction. */
  readonly canChange: boolean;
  /** The change box's example, when this step has its own (what it can change); the card's general example otherwise. */
  readonly changeHint?: string;
  /**
   * CHANGE THE WORDS YOURSELF (owner, 2026-11-17: "i keep trying to fix with director thrid try not working"). The
   * flagged phrases of the draft in hand, each with the words it holds and why it was flagged, for the artist to
   * reword. Saved as the next draft (`savePlanningArtistEdit`, mode "draft"), checked again; accepting stays its own press.
   */
  readonly reword?: FilmReword | null;
  /** A place draft waiting on its library location: the choice, on the card. */
  readonly location?: FilmLocationStepView | null;
  /**
   * The card shows the Director's current question itself (its accept, its correction, its choice), so the Director's
   * panel folds its own copy under one line instead of offering the same presses twice.
   */
  readonly holdsQuestion?: boolean;
  /** While the look still needs its cast made: the candidates and the presses beside the step's own. */
  readonly cast?: FilmCastStepView | null;
  /**
   * ONE PLACE TO ACT (owner, 2026-11-17: "I just selected a char... why am I waiting.. am I being asked for more
   * information?"). Set only while this card holds the cast's making itself: the one quiet line the Director's panel
   * shows in place of its own copy of the candidates and presses. Absent where the card sends the artist to the panel.
   */
  readonly panelNote?: string | null;
  /** The locations plan's places, each with its views studio, before the Board: drawn, picked and kept here. */
  readonly angles?: { readonly rows: readonly FilmPlaceViewsRow[] } | null;
  /** While the views lead: each later pass that did not finish, said in one line with its own Try again (take 5). */
  readonly alsoFailed?: readonly FilmStepAside[];
  /**
   * While the views lead: the Director's question the card holds beside them, as its own step (wave 2, PT3, which sets
   * it). Declared here so every reader of the card's step, the Director's records answer included, says it.
   */
  readonly alsoReview?: FilmNextStepView | null;
  /**
   * WHAT CHANGED FROM THE VERSION IT REVISED (wave 2 corr-3): the question's own `revision`, shown under the lines as
   * "What changed from version N", word by word. Absent for a first version and on every step that is not a review.
   */
  readonly changes?: DirectorQuestionRevision | null;
  /** What accepting the version in hand also writes (wave 2 PT4), the question's own `acceptWrites`, as "Accepting also". */
  readonly acceptWrites?: readonly string[] | null;
  /** When the job started, for an elapsed clock while the Director works. */
  readonly since: string | null;
  /** While a pass written in parts runs: which part it is on ("part 2 of 4"), beside the clock; absent otherwise. */
  readonly part?: string | null;
  /**
   * ADD THE INSIDE AS A PLACE (owner decision C, 2026-11-23): beside "Fix these with the Director" (end the scene at the
   * door), when the timing or the shot list set an inside moment at an outdoor place the film has no inside for. Its
   * press asks for the look again with the inside as its own place; `cost` says in plain words what that plans again.
   */
  readonly addInside?: { readonly place: string; readonly cost: string; readonly press: { readonly label: string; readonly action: FilmNextAction } } | null;
}

/**
 * WHERE THE CARD HOLDS THE DIRECTOR'S CURRENT QUESTION, BY ITS TITLE (wave 2 PT3): the step itself, or the review it holds
 * beside the views (`alsoReview`), when that is bound to the question's stage; null when the card does not hold it. The
 * Director's panel folds its own copy under this title, so the card and the panel never show two sets of the same presses.
 */
export function filmQuestionOnPage(step: FilmNextStepView | null | undefined, question: Pick<DirectorDecisionQuestion, "binding"> | null | undefined): string | null {
  if (!step || !question) return null;
  if (step.holdsQuestion && step.stage === question.binding.stage) return step.title;
  return step.alsoReview?.holdsQuestion && step.alsoReview.stage === question.binding.stage ? step.alsoReview.title : null;
}

/** A line said beside the step, with its own press (null while its stage is locked). */
export interface FilmStepAside { readonly line: string; readonly press: { readonly label: string; readonly action: FilmNextAction } | null }

const FILM_STAGE_ORDER = Object.keys(FILM_STAGE_WORDS);

/** A yes with nothing certain to name after it. */
export const FILM_YES = "Yes, continue";
/**
 * WHAT A YES STARTS (owner, 2026-12-04: "it should be looking as if the director is asking do you want me to continue"). The
 * Studio takes up the next part that is not accepted (`continueTextPlanning`), so the button names that part, and only one that
 * is still to be written.
 */
function filmYes(rows: readonly PlanningStageRow[], stage: string, key: string): string {
  if (stage === "film-notes") return FILM_STAGE_WORDS[stage].accept!;
  for (const row of rows.slice(Math.max(0, rows.findIndex((entry) => entry.stage === stage)))) {
    const open = liveKeys(row).filter((entry) => entry.status !== "accepted" && !(row.stage === stage && entry.key === key));
    if (row.stage === stage) { if (open.length) return stage === "film-design-place" ? "Yes, next place" : FILM_YES; continue; }
    if (!open.length && row.keys.length) continue;
    return open[0]?.status === "draft" || open[0]?.locked ? FILM_YES : `Yes, ${FILM_STAGE_WORDS[row.stage]?.will ?? "continue"}`;
  }
  return stage === "film-shots" ? "Yes, use this shot list" : FILM_YES;
}
/** The question a step asks: its own, or the one its button answers. A step that only opens a page, or works, asks nothing. */
export function filmStepAsk(step: Pick<FilmNextStepView, "ask" | "phase" | "primary">): string | null {
  if (step.ask) return step.ask;
  const kind = step.primary?.action.kind;
  if (!kind || step.phase === "working") return null;
  if (kind === "draw-pictures" || kind === "draw-angles") return "Ready for me to draw?";
  if (kind === "director-fix") return step.phase === "needs-change" ? "Shall I fix it for you?" : "Shall I do that first?";
  if (kind === "accept-carried") return "Do you want to keep it with this change?";
  if (kind === "run" || kind === "carry-forward") return step.phase === "failed" ? "Shall I try again?" : step.phase === "out-of-date" ? "Shall I bring it up to date?" : "Shall I start?";
  return null;
}
/** What the artist's yes says in the conversation: the button's own words, without its cost. */
export const filmAnswerWords = (label: string | null | undefined): string => `${(label ?? FILM_YES).split(" · ")[0]}.`;

/** What a stage's unchanged new version means, where it has a reason of its own. */
const SAME_AS_BEFORE: Readonly<Record<string, string>> = {
  "film-notes": "The Director's new reading came back exactly the same as the last one: the story notes only read the scenes your story marks itself, so asking for more scenes here changes nothing. Accept it and the film is divided into scenes at Scene timing, or change the story itself on Brief.",
};

function stepOf(tab: ArtistStage) {
  const index = Math.max(0, FILM_PATH.findIndex(row => row.tab === tab));
  return { number: index + 1, of: FILM_PATH.length, name: FILM_PATH[index].name };
}

/**
 * THE FILM'S PLACE IN ITS SEVEN STEPS, SAID ONE WAY (owner's film, 2026-11-19: the Director's header said "1 of 9 steps
 * done" over a card saying "Step 1 of 7"). The card and the Director's header both say the card's own step, the seven
 * the workspace's tabs are; the Director's detailed steps stay in its Steps list.
 */
export function filmStepWords(step: Pick<FilmNextStepView, "step">): string {
  return `Step ${step.step.number} of ${step.step.of} · ${step.step.name}`;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/** The opening of a passage: its first sentence, or its first words when that sentence runs long. */
export function filmOpeningWords(text: string, max = 150): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(flat)?.[1] ?? flat;
  if (sentence.length <= max) return sentence;
  const cut = sentence.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).trim()}…`;
}

/**
 * A Film notes reading in a new artist's words: how many scenes, how each opens, whether anyone speaks, and what sets
 * the length. Read from the recorded version only; an unresolved scene heading or duration is not a problem to them
 * (a story told in prose has neither), so it is not shown here. The exact findings stay in the details.
 */
export function filmNotesPlainLines(reading: unknown, targetDurationSeconds: number | null | undefined): string[] {
  const notes = (reading as FilmNotesReadingV1 | null)?.notes;
  if (!notes || !Array.isArray(notes.scenes) || !notes.source) return [];
  const scenes = notes.scenes;
  const text = (field: string, start: number, end: number) => {
    const source = (notes.source as unknown as Record<string, unknown>)[field];
    return typeof source === "string" ? source.slice(start, end) : "";
  };
  const lines: string[] = [];
  /* A story told in seasons is never called one piece (owner, 2026-12-04: "there needs to be 4 scenes"). */
  const seasons = filmStorySeasons(notes.source.treatment ?? "").map(season => season.word), told = scenes.length === 1 && seasons.length >= FILM_SEASONS_CHECKED_FROM;
  lines.push(told ? `It moves through ${seasons.slice(0, -1).join(", ")} and ${seasons.at(-1)}. Each season gets its own place, colours and pictures.`
    : scenes.length === 0 ? "No scenes were found in the story yet." : scenes.length === 1 ? "One scene, the whole story in one continuous piece." : `${scenes.length} scenes.`);
  for (const scene of scenes.slice(0, 4)) {
    const heading = scene.heading ? text(scene.heading.field, scene.heading.start, scene.heading.end).trim() : "";
    const opening = filmOpeningWords(text(scene.source.field, scene.source.start, scene.source.end));
    if (opening || heading) lines.push(scenes.length === 1 ? `It opens: “${opening || heading}”` : `Scene ${scene.order + 1}${heading ? ` · ${heading}` : ""}: “${opening}”`);
  }
  if (scenes.length > 4) lines.push(`…and ${scenes.length - 4} more.`);
  const spoken = scenes.reduce((sum, scene) => sum + (Array.isArray(scene.dialogue) ? scene.dialogue.length : 0), 0);
  lines.push(spoken === 0 ? "Nobody speaks: it is told in pictures." : `${spoken} spoken line${spoken === 1 ? "" : "s"}; each will need a voice recorded later.`);
  const declared = scenes.filter(scene => scene.duration).length;
  lines.push(declared > 0 ? `${declared} of ${scenes.length} scene${scenes.length === 1 ? "" : "s"} say how long they run.`
    : typeof targetDurationSeconds === "number" ? `It runs to your ${clock(targetDurationSeconds)} target length.` : "No length is set yet; set one on Length and sound.");
  return lines;
}

/** "ltx-2-5-artifact" → "Ltx 2 5 artifact": a name for an id nothing else names. */
function slugWords(id: string): string {
  const words = id.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : id;
}

const drawnAs = (rendered: string) => /^(a|an|the)\s/i.test(rendered) ? rendered : `a ${rendered}`;

/**
 * THE PROPS DRAFT, READ ON THE CARD (owner, 2026-11-17, "i pressed it...": the card said "Continue when the list reads
 * right" and showed no list, because References folds the Director's version view under Hand controls). Each object
 * the Director wrote: its name, how big it is, where it belongs, and the exact words it is drawn with. Read from the
 * version the question is bound to; it decides nothing.
 */
/**
 * THE LOCATIONS PLAN IN THE ARTIST'S WORDS: one line for each place, what its new pictures show (owner's film, 2026-12-04: four
 * places read as twenty lines, with "the left wall" of a fjord). Why each one is wanted stays with the version's details.
 */
export interface FilmAnglePlace { readonly placeId: string; readonly name: string; readonly shows: readonly string[] }
/**
 * One card: the picture of its place, its name, one short fact and what it holds. `locationId`: the library location the place
 * is kept as, whose own picture and kept views the card shows (owner, 2026-12-06: the scenes showed the look's pictures,
 * "these are not what I am using"); absent or null while the place has none, and the look's picture of it stands in.
 */
export interface FilmPictureCard extends FilmAnglePlace { readonly note: string; readonly locationId?: string | null }
export function filmAnglePlaces(content: unknown, placeNames: Readonly<Record<string, string>> = {}): FilmAnglePlace[] {
  const places = (content as { places?: unknown } | null)?.places;
  if (!Array.isArray(places)) return [];
  const the = (thing: string) => /^(a|an|the|its)\s/i.test(thing) ? thing : `the ${thing}`;
  return places.map((row: { placeId?: unknown; angles?: unknown }) => {
    const placeId = typeof row?.placeId === "string" ? row.placeId : "";
    const angles = Array.isArray(row?.angles) ? row.angles as { kind?: string; toward?: string; from?: string | null }[] : [];
    return { placeId, name: placeNames[placeId] ?? slugWords(placeId), shows: angles.map(({ kind, toward = "", from }) =>
      kind === "closer" ? `close up on ${the(toward)}` : kind === "reverse" ? `looking back at ${the(toward)}` : `${from ? `from the ${from} ` : ""}toward ${the(toward)}`) };
  });
}
export function filmAnglesPlainLines(content: unknown, placeNames: Readonly<Record<string, string>> = {}): string[] {
  return filmAnglePlaces(content, placeNames).map(({ name, shows }) => shows.length ? `${name}: ${shows.length} more picture${shows.length === 1 ? "" : "s"}, ${listed(shows)}` : `${name}: the picture it has is enough`);
}

/**
 * WHERE EVERYONE STANDS, READ ON THE CARD (owner's film, 2026-11-19: the blocking card said "Each scene's furniture, the
 * side of the action the camera keeps to, its views and each person's path... Continue when it reads right" and showed
 * none of it; the blocking was only under the Director's Review). One line per blocking scene, read from the version the
 * question is bound to: its place and time, its shots, where each person starts, where they go and by which shot, where
 * they leave by, and the set-ups it is covered from. It decides nothing.
 */
export function filmBlockingPlainLines(content: unknown, names: { readonly places?: Readonly<Record<string, string>>; readonly cast?: Readonly<Record<string, string>> } = {}): string[] {
  const scenes = (content as { scenes?: unknown } | null)?.scenes;
  if (!Array.isArray(scenes)) return [];
  const the = (thing: string) => /^(the|a|an)\s/i.test(thing.trim()) ? thing.trim() : `the ${thing.trim()}`;
  return scenes.flatMap((entry, index) => {
    const scene = entry as { placeId?: unknown; timeOfDay?: unknown; firstSlot?: unknown; slotCount?: unknown; cast?: unknown; setups?: unknown } | null;
    if (!scene || typeof scene !== "object" || typeof scene.placeId !== "string") return [];
    const place = names.places?.[scene.placeId] ?? scene.placeId;
    const time = typeof scene.timeOfDay === "string" && scene.timeOfDay.trim() ? `, ${scene.timeOfDay.trim()}` : "";
    const first = typeof scene.firstSlot === "number" ? scene.firstSlot + 1 : null, count = typeof scene.slotCount === "number" ? scene.slotCount : 0;
    const shots = first === null || count < 1 ? "" : count === 1 ? ` · shot ${first}` : ` · shots ${first}–${first + count - 1}`;
    const people = (Array.isArray(scene.cast) ? scene.cast : []).flatMap((row) => {
      const person = row as { characterId?: unknown; entry?: unknown; path?: unknown; exit?: unknown } | null;
      if (!person || typeof person.entry !== "string") return [];
      const name = typeof person.characterId === "string" ? names.cast?.[person.characterId] ?? "Someone in the cast" : "Someone in the cast";
      /* A stop held over several shots is one stop, at the shot she reaches it ("the stone bridge by shot 24", once). */
      const steps = (Array.isArray(person.path) ? person.path : []).flatMap((step) => {
        const at = step as { slot?: unknown; zone?: unknown } | null;
        return at && typeof at.zone === "string" ? [{ zone: at.zone, slot: typeof at.slot === "number" ? at.slot : null }] : [];
      }).filter((step, at, all) => at === 0 || step.zone !== all[at - 1].zone);
      const path = steps.map((step) => `${the(step.zone)}${step.slot !== null ? ` by shot ${step.slot + 1}` : ""}`);
      const exit = typeof person.exit === "string" && person.exit.trim() ? `, and leaves by ${the(person.exit)}` : "";
      return [`${name} starts at ${the(person.entry)}${path.length ? `, then goes to ${listed(path)}` : ""}${exit}`];
    });
    const setups = (Array.isArray(scene.setups) ? scene.setups : []).flatMap((row) => {
      const setup = row as { id?: unknown; kind?: unknown; from?: unknown; toward?: unknown } | null;
      if (!setup || typeof setup.id !== "string" || typeof setup.kind !== "string" || typeof setup.toward !== "string") return [];
      return [`${setup.id} ${setup.kind}${setup.from === "left" || setup.from === "right" ? ` from the ${setup.from}` : ""} toward ${the(setup.toward)}`];
    });
    const who = people.length ? `${people.join("; ")}.` : "Nobody is in it.";
    return [`Scene ${index + 1} · ${place}${time}${shots}: ${who}${setups.length ? ` Covered from ${setups.join("; ")}.` : ""}`];
  });
}

export function filmPropsPlainLines(content: unknown, names: { readonly places?: Readonly<Record<string, string>>; readonly things?: Readonly<Record<string, string>> } = {}): string[] {
  const props = (content as { props?: unknown } | null)?.props;
  if (!Array.isArray(props)) return [];
  if (props.length === 0) return ["No props: nothing in the story recurs that needs its own design."];
  return props.flatMap((entry) => {
    const prop = entry as { id?: unknown; phrase?: unknown; sizeAnchor?: unknown; allowedPlaceIds?: unknown } | null;
    if (!prop || typeof prop.id !== "string" || typeof prop.phrase !== "string") return [];
    const places = (Array.isArray(prop.allowedPlaceIds) ? prop.allowedPlaceIds : []).filter((id): id is string => typeof id === "string").map((id) => names.places?.[id] ?? slugWords(id));
    const where = [typeof prop.sizeAnchor === "string" && prop.sizeAnchor.trim() ? prop.sizeAnchor.trim() : null, places.length ? `in ${listed(places)}` : "in no place yet"].filter(Boolean).join(", ");
    /* A prop nobody named reads as itself, not as its record ("Prop satchel 01"; owner's film, 2026-12-04). */
    if (!names.things?.[prop.id] && /^prop[-_]/.test(prop.id)) {
      const everywhere = places.length > 2 && places.length === Object.keys(names.places ?? {}).length;
      return [`${capital(prop.phrase.trim())} · ${everywhere ? "in every place" : places.length ? `in ${listed(places)}` : "in no place yet"}`];
    }
    return [`${names.things?.[prop.id] ?? slugWords(prop.id)} (${where}): “${prop.phrase.trim()}”`];
  });
}

/**
 * THE CAST DRAFT, READ ON THE CARD (2026-11-17, the same fold as the props): each person as the Director wrote them for
 * this look (their form, and what they wear when it says), and each thing that is not a person with what it is drawn as.
 */
export function filmCastPlainLines(content: unknown, castNames: Readonly<Record<string, string>> = {}): string[] {
  const reading = content as { people?: unknown; nonPerson?: unknown } | null;
  if (!reading || typeof reading !== "object") return [];
  const people = (Array.isArray(reading.people) ? reading.people : []).flatMap((entry) => {
    const person = entry as { characterId?: unknown; form?: unknown; wardrobe?: unknown } | null;
    if (!person || typeof person.form !== "string") return [];
    const name = typeof person.characterId === "string" ? castNames[person.characterId] ?? "Someone in the cast" : "Someone in the cast";
    return [`${name}: ${person.form.trim()}${typeof person.wardrobe === "string" && person.wardrobe.trim() ? `, wearing ${person.wardrobe.trim()}` : ""}`];
  });
  const things = (Array.isArray(reading.nonPerson) ? reading.nonPerson : []).flatMap((entry) => {
    const thing = entry as { name?: unknown; renderedAs?: unknown; phrases?: unknown } | null;
    if (!thing || typeof thing.name !== "string") return [];
    const phrases = (Array.isArray(thing.phrases) ? thing.phrases : []).filter((phrase): phrase is string => typeof phrase === "string" && !!phrase.trim()).map((phrase) => phrase.trim());
    const rendered = typeof thing.renderedAs === "string" && thing.renderedAs.trim() ? `drawn as ${drawnAs(thing.renderedAs.trim())}` : "an object, not a person";
    return [`${thing.name}: ${[rendered, ...phrases].join(", ")}`];
  });
  return [...people, ...things];
}

/**
 * A PLACE AS ITS DRAFT WRITES IT, ON THE CARD (wave 2 corr-3, the critic's gap): its paragraph, then each facet (the
 * parts of the place a shot can be framed on) with what it is of and its own words. The card showed the paragraph alone,
 * so a facet rewritten by a correction (the evaluation's P5: dawn lighting became dusk lighting) was never in view, on a
 * first version or after.
 */
export function filmPlacePlainLines(content: unknown, paragraph?: string | null): string[] {
  const place = content as { paragraph?: unknown; facets?: unknown } | null;
  const words = typeof place?.paragraph === "string" && place.paragraph.trim() ? place.paragraph.trim() : paragraph?.trim() ?? "";
  const facets = (Array.isArray(place?.facets) ? place.facets : []).flatMap((entry) => {
    const facet = entry as { id?: unknown; subject?: unknown; paragraph?: unknown } | null;
    if (!facet || typeof facet.paragraph !== "string" || !facet.paragraph.trim()) return [];
    const of = typeof facet.subject === "string" && facet.subject.trim() ? facet.subject.trim() : typeof facet.id === "string" ? slugWords(facet.id).toLowerCase() : "a part of the place";
    return [`${capital(of)}: ${facet.paragraph.trim()}`];
  });
  return [...(words ? [words] : []), ...facets];
}

/* The walk's own reads (film-walk.ts), shared with the Director program. A press kept until its pictures are read (corr-9)
   is the Director at work too: the card says so in place of its Fix. */
const liveKeys = filmLiveKeys, working = filmKeyWorking;
const sentenceEnd = (text: string) => /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
const current = filmKeyCurrent;

/**
 * Before there is a story: the Director's first conversation is the way in (it asks, then drafts a story the artist
 * adopts), so the card points there instead of offering a planning Run on a one-line idea.
 */
export function filmStoryStep(): FilmNextStepView {
  return { phase: "story", stage: null, tab: "brief", step: stepOf("brief"), since: null, lines: [], canChange: false, primary: null,
    title: "Start with your story",
    body: "Tell the Director your idea in its conversation, beside this page on a wide screen and below it on a small one. It asks a few quick questions, then drafts a story. Read it, change anything, and press Adopt when it reads right." };
}

/** A production step of the Director program (`DirectorStep`): which one, its words and the tab its work is on. */
export interface FilmLaterStep { readonly id?: string; readonly label: string; readonly ask: string; readonly stage: ArtistStage }
/** `undrawn`: panels with no sketch or one still drawing (`storyboardUndrawnPanels`); `drawing`: those drawing now. */
export interface FilmBoardBuildState { readonly approved: boolean; readonly panels: number; readonly unbuilt: number; readonly undrawn: number; readonly drawing: number }

export interface FilmNextStepInput {
  readonly stages: readonly PlanningStageRow[] | null;
  readonly question: DirectorDecisionQuestion | null;
  /** The content of the version the question is bound to, when the conversation has it. */
  readonly questionContent?: unknown;
  readonly targetDurationSeconds?: number | null;
  /** The tab the artist is on: a step whose work is on another tab offers the way there. */
  readonly tab: ArtistStage;
  /** The findings recorded on the version the question is bound to. */
  readonly questionFindings?: readonly unknown[];
  /** The version the question is bound to reads exactly like the version before it (the same content digest). */
  readonly questionUnchanged?: boolean;
  /** The chosen look's title. */
  readonly lookTitle?: string | null;
  /** The Director carrying on by itself from the chosen look. */
  readonly lookContinuation?: { readonly status: string; readonly text: string; readonly createdAt: string } | null;
  /** After planning: the Director program's current step (Board approval, stills, motion, the cut). */
  readonly later?: FilmLaterStep | null;
  /**
   * A film that already has built Shots (2026-11-16: Deep Core, made before Film planning existed, was told "Step 1 ·
   * Start the story breakdown" at its final cut). A planning stage that has never run is not its next step; its
   * production step is (`production`). One that has run, or is running, still leads.
   */
  readonly built?: boolean;
  readonly production?: FilmLaterStep | null;
  /**
   * THE BOARD AS ITS BUILD READS IT: whether the server holds it approved, how many panels it has and how many have no
   * built Shot yet. With it the "Approve and build" step carries its own press; without it the step only says where.
   */
  readonly board?: FilmBoardBuildState | null;
  /**
   * WHAT THE CHOSEN LOOK STILL NEEDS (2026-11-16, `filmCastNeeds`). While it needs anyone, the cast is never a Run:
   * the step is making them (`filmCastStep`), and the cast pass is offered only once the look carries them.
   */
  readonly cast?: FilmCastNeeds | null;
  /**
   * The drafts written for an earlier upstream version (the conversation's artifacts with `stale`), each with the
   * inputs that changed. The Director never asks about a stale draft, so one that is the stage's only draft is
   * written again, never shown as a review without a button.
   */
  readonly staleDrafts?: readonly { readonly id: string; readonly changed: readonly string[] }[];
  /** Every place the accepted locations plan gives views and where they stand (`filmPlaceViews`); null while unread. */
  readonly placeViews?: readonly FilmPlaceViewsRow[] | null;
  /** The adopted story's place names by planning key ("ltx-2-5-chamber" → "LTX 2.5 Chamber"). */
  readonly placeNames?: Readonly<Record<string, string>>;
  /** The accepted cast's things that are not people, by prop id ("ltx-2-5-artifact" → "LTX 2.5 Artifact"). */
  readonly thingNames?: Readonly<Record<string, string>>;
  /** The adopted story's cast names by library character id. */
  readonly castNames?: Readonly<Record<string, string>>;
  /** Each accepted place's words that every picture of it carries (its paragraph and facets), by planning key. */
  readonly placeWords?: readonly { readonly key: string; readonly texts: readonly string[] }[];
  /** Each accepted, current place design as the passages are read from it (`film-interiors.ts`): its setting and its doors. */
  readonly placeDesigns?: readonly FilmPassagePlace[];
  /** The library location each accepted, current place is kept as, by planning key: the scene cards show its own pictures. */
  readonly placeLocations?: Readonly<Record<string, string>>;
}

/** Where a SCENE-INSIDE-OUT or INSIDE-OUT finding is set: the places at its path in the draft it was found on, and its story scene's number. */
function filmInsideOutWhere(stage: string, content: unknown, path: string): { readonly placeIds: readonly string[]; readonly scene: number | null } {
  const at = (pattern: RegExp) => pattern.exec(path)?.slice(1).map(Number) ?? null;
  const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const list = (value: unknown) => Array.isArray(value) ? value : [];
  if (stage === "film-scenes") {
    const slot = at(/^scenes\[(\d+)\]\.slots\[(\d+)\]/), sequence = at(/^scenes\[(\d+)\]\.sequences\[(\d+)\]/);
    const scene = record(list(record(content)?.scenes)[(slot ?? sequence)?.[0] ?? -1]);
    if (!scene) return { placeIds: [], scene: null };
    const slots = list(scene.slots).map(record);
    const number = typeof scene.sceneNumber === "number" ? scene.sceneNumber : null;
    if (slot) { const placeId = slots[slot[1]]?.placeId; return { placeIds: typeof placeId === "string" ? [placeId] : [], scene: number }; }
    const run = record(list(scene.sequences)[sequence?.[1] ?? -1]);
    const first = typeof run?.firstSlot === "number" ? run.firstSlot : 0, count = typeof run?.slotCount === "number" ? run.slotCount : 0;
    return { placeIds: slots.slice(first, first + count).flatMap((row) => typeof row?.placeId === "string" ? [row.placeId] : []), scene: number };
  }
  const shot = at(/^shots\[(\d+)\]/);
  const placeId = shot ? record(record(list(record(record(content)?.plan)?.shots)[shot[0]])?.visual)?.placeId : undefined;
  return { placeIds: typeof placeId === "string" ? [placeId] : [], scene: null };
}

/**
 * ADD THE INSIDE AS A PLACE (owner decision C, 2026-11-23: "If an interior is required but has not been established, the
 * Director should propose or create the appropriate draft and obtain the normal creative approval before it becomes an
 * accepted render reference"). The scene timing (SCENE-INSIDE-OUT) or the shot list (INSIDE-OUT) found an inside moment at
 * an outdoor place, and nothing joins that place to an inside. "Fix these with the Director" ends the scene at the door;
 * this asks for the look again, revising the accepted one with the inside as its own place. It is the planning run route
 * the card already uses (`POST …/planning/film-look/run` with a note and the accepted look as its base), the same owner a
 * Director correction queues through; nothing is accepted or drawn. The artist then chooses the look, and the inside
 * follows every place's chain: its design, a location in its building's world, acceptance, its picture, its views, its
 * stills. Null when the film already has an inside joined to that place, or the look cannot be run again.
 */
/** The card's press for an inside the film does not have, and what it costs; read by the Director's answer too (`film-limits.ts`). */
export const FILM_ADD_INSIDE_LABEL = "Add the inside as a place";
export function filmAddInsideCost(placeName: string): string {
  return `This asks for the look again with the inside of ${placeName} as a place of its own. You choose the look again, and the style, cast, places, props and locations plan are planned again from it (up to an hour of the Director's planning, no GPU); then the timing, the blocking and the shots are written again too. The inside's picture is drawn only when you press for it.`;
}

export function filmAddInsideOffer(stage: string, content: unknown, findings: readonly unknown[] | undefined, places: readonly FilmPassagePlace[],
  look: { readonly id: string; readonly locked: boolean } | null, sceneNumber: number | null, placeNames?: Readonly<Record<string, string>>): FilmNextStepView["addInside"] {
  if ((stage !== "film-scenes" && stage !== "film-shots") || !look || look.locked) return null;
  const found = (findings ?? []).flatMap((entry) => {
    const finding = entry as { code?: unknown; severity?: unknown; path?: unknown } | null;
    return finding && typeof finding === "object" && finding.severity === "block" && (finding.code === "SCENE-INSIDE-OUT" || finding.code === "INSIDE-OUT") && typeof finding.path === "string"
      ? [filmInsideOutWhere(stage, content, finding.path)] : [];
  });
  for (const where of found) {
    const place = where.placeIds.map((id) => places.find((row) => row.id === id)).find((row) => row?.setting === "exterior" && !filmConnectedInteriors(places, row.id).length);
    if (!place) continue;
    /* The note names the place as the look does (its design's name); the card, as the story does. */
    const name = placeNames?.[place.id] ?? place.name, scene = where.scene ?? sceneNumber;
    const note = `Add the inside of ${place.name} as its own place, setting interior${scene ? `, for scene ${scene}` : ""}; keep everything else as accepted.`;
    /* The timing, every blocking and every shot list read the accepted look itself (`FILM_PLAN_BASE_REFS`), so a new look
       puts them out of date too, an accepted timing and blockings included when this comes from a shot list. */
    return { place: name, cost: filmAddInsideCost(name),
      press: { label: FILM_ADD_INSIDE_LABEL, action: { kind: "run", stage: "film-look", key: "", fresh: true, note, revises: look.id } } };
  }
  return null;
}

const wholeName = (text: string, name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(text);

/**
 * A SHOT LIST NO RETAKE CAN FIX (owner's film, 2026-11-17: three attempts and three repairs, each refused "The composed
 * text names LTX 2.5 Artifact", and the card offered Try again). The name was in the accepted chamber's own words,
 * which every shot there carries verbatim. Read from the failure: the names refused, and the accepted places whose
 * words carry them.
 */
export function filmShotsNamedPlaces(error: string | null, places: FilmNextStepInput["placeWords"]): { readonly names: readonly string[]; readonly keys: readonly string[] } | null {
  if (!error) return null;
  const names = [...new Set([...error.matchAll(/The composed text names (.+?)\. Names never enter render text/g)].flatMap((match) => match[1].split(/,\s*/)).map((name) => name.trim()).filter(Boolean))];
  if (!names.length) return null;
  const keys = (places ?? []).filter((place) => place.texts.some((text) => names.some((name) => wholeName(text, name)))).map((place) => place.key);
  return keys.length ? { names, keys } : null;
}

/** What a stale draft was built from, in the artist's words. */
const UPSTREAM_WORDS: Readonly<Record<string, string>> = { "film.notes": "the story notes", "film.look": "the look", "film.design.style": "the style",
  "film.design.presence": "the cast", "film.design.place": "a place", "film.design.props": "the props", "film.design.angles": "the locations plan", "film.scenes": "the scenes", "film.blocking": "the blocking" };

/** The stages whose draft the artist may reword on the card: the server's draft-only artist edits, less the look's options. */
const REWORDABLE = new Set(["film-design-presence", "film-design-place"]);

export interface FilmRewordTarget { readonly path: string; readonly text: string; readonly owner: string | null; readonly why: string }
export interface FilmReword { readonly stage: string; readonly key: string; readonly artifactId: string; readonly content: unknown; readonly targets: readonly FilmRewordTarget[] }

/** The draft with the words at `path` replaced; null when the path does not hold words. Nothing else is touched. */
export function filmSetFindingText(content: unknown, path: string, text: string): unknown {
  if (!filmFindingTarget(content, path)) return null;
  const copy = structuredClone(content) as Record<string | number, unknown>;
  const steps = filmFindingPathSteps(path);
  let at = copy;
  for (const step of steps.slice(0, -1)) at = at[step] as Record<string | number, unknown>;
  at[steps[steps.length - 1]] = text;
  return copy;
}

/**
 * A CHECK'S SENTENCE AS THE ARTIST READS IT (take 2, 2026-11-19: "Name it in visual.words", "the side this scene keeps
 * (near)"). The checks write for the planner, whose fix note keeps their exact words and fields; the card says the same
 * finding without the planner's field names or the line's stored side.
 *
 * A PERSON BY THEIR NAME (Four Seasons take 5, 2026-11-20: a blocking's line ran from a place's furniture to her library
 * id, "2374ec7a-…"). A line may run between two pieces of furniture, two people, or one of each, and the line check
 * quotes its ends as stored; the card names each person of the cast (`castNames`), never by an id.
 *
 * ONE SHOT'S STILL WORDS BY THE SHOT'S NUMBER (take 5: the shot list's card read "shots[1].the still's words repeats
 * words from project…"). A gate or report on `shots[N].visual.words` says "Shot N+1's still words", as the continuity
 * checks do ("Shot 2's still words name …"); a path that opens the sentence takes its verb into the plural with it.
 */
const STYLE_FIELD_WORDS: Readonly<Record<string, string>> = { world: "world", lightLaw: "light", grade: "colour grade", formatTags: "medium", treatment: "treatment" };
export function filmFindingPlainWords(message: string, castNames: Readonly<Record<string, string>> = {}): string {
  const plural = (verb: string) => verb === "does" ? "do" : /[^s]s$/.test(verb) ? verb.slice(0, -1) : verb;
  let words = message
    .replace(/^"shots\[(\d+)\]\.visual\.words"\s+(\w+)/, (_match, slot: string, verb: string) => `Shot ${Number(slot) + 1}'s still words ${plural(verb)}`)
    .replace(/"?\bshots\[(\d+)\]\.visual\.words\b"?/g, (_match, slot: string) => `shot ${Number(slot) + 1}'s still words`)
    .replace(/\bName it in visual\.words\./g, "Name it in the still's words.")
    .replace(/\bvisual\.words\b/g, "the still's words")
    .replace(/(the side this scene keeps) \((?:near|far|left|right|a|b)\)/g, "$1")
    /* The style's checks, without its field names or the planner's terms (owner's new film, 2026-12-04). */
    .replace(/^The style's (world|lightLaw|grade|formatTags|treatment)\b/, (_match, field: string) => `The style's ${STYLE_FIELD_WORDS[field]}`)
    .replace(/ presupposes a subject or asks for depth \(([^)]*)\)\. It is composed into every panel.*$/, " says “$1”. Those words go into every picture, including ones with nobody in them, where they can add a person or a blur you did not ask for.")
    .replace(/ asks for ([^.]+)\. At piece scope that reaches every surface in every panel, so dry places come back glazed or beaded with droplets\. Put it in the places that are wet\.$/, " asks for $1. That goes into every picture, so dry places can come out looking wet.");
  for (const [id, name] of Object.entries(castNames)) if (id && name) words = words.split(`"${id}"`).join(name).split(id).join(name);
  return words;
}

/**
 * The correction a "Fix these" press sends: the findings in the draft's own words and the flagged words to leave out
 * (owner, 2026-11-17: three presses traded one flagged phrase for another, because a fresh pass never saw the version
 * it corrected and wrote the cast again from the story, whose own words the checks flag).
 *
 * THE DRAFT TRAVELS AS THE CORRECTION'S BASE, NOT IN THE NOTE (2026-11-20). The note used to carry the draft as JSON
 * when it fitted under the planner's 2,000-character note limit, and on Four Seasons take 2 it never did: every place
 * was 1.9-3.2 KB, the shot list tens of KB. So "keep every other part of it" pointed at nothing, a cabin fixed for one
 * finding came back an interior with a fireplace, and the 36-shot list's Fix went from 22 blocks to 30. The press now
 * names the version it corrects (`revises`) and the planner reads that version whole, as "the version being revised";
 * the note keeps the findings and the words.
 *
 * EVERY FINDING GOES WITH THE FIX (2026-12-04; take 7: "Fix notes send only the first 6 findings", and the character cap
 * dropped more without a word). The note is frozen guidance of at most 2,000 characters. When the findings fit, it says
 * them all, as before. When they do not, it says as many as fit and how many more there are; each of those is recorded
 * on the version being revised, and the stage kit puts it in front of the planner beside that version
 * (`filmFixRemainder`). What only the question holds and no recorded finding does (`findings`) is said first, so it is
 * never among them.
 */
const FIX_NOTE_ROOM = 1900;
export function filmFixNote(found: readonly string[], draft?: { readonly content: unknown; readonly words?: readonly string[]; readonly findings?: readonly unknown[] } | null): string {
  const content = draft?.content;
  const head = content !== undefined && content !== null
    ? FILM_FIX_NOTE_HEAD
    : FILM_FIX_NOTE_PLAIN_HEAD;
  const whole = [head, ...found.map((message) => `- ${filmFixNoteLine(message, content)}`)].join("\n");
  let note = whole;
  if (whole.length > FIX_NOTE_ROOM) {
    const recorded = new Set((draft?.findings ?? []).map(filmFixFindingMessage));
    const lines = [...found.filter((message) => !recorded.has(message)), ...found.filter((message) => recorded.has(message))].map((message) => `\n- ${filmFixNoteLine(message, content)}`);
    let said = 0;
    for (note = head; said < lines.length && note.length + lines[said].length <= FIX_NOTE_ROOM; said += 1) note += lines[said];
    const left = lines.length - said;
    note += `\n${said ? `And ${left} more` : `All ${left}`}: each is given beside the version being revised.`;
  }
  const words = [...new Set((draft?.words ?? []).filter((word) => word.trim()))];
  if (words.length) {
    const next = `${note}\nUse none of these words anywhere in it, even where the story does: ${words.map((word) => `“${word}”`).join(", ")}.`;
    if (next.length <= 1900) note = next;
  }
  return note;
}

/**
 * EACH PLACE'S VIEWS, PICKED HERE (owner, 2026-11-18: "this should be a experience were new users are having fun
 * generating differnet views and finding that right one"). Until every planned place has at least one view in the film
 * beyond its wide (kept, or picked and waiting for the GPU), the step is the places' views studios. While nothing is
 * drawn at a place, its one press draws the Director's suggested views, one still each, the cost on the button; after
 * that the studios do the rest (draw more, pick as many as the artist likes, make a view its own place). The
 * Director's count is a suggestion shown as progress, never a floor. A place this machine cannot draw, or with no
 * library picture, is shown with why and never holds the Board back. Once satisfied the step is done and the card goes
 * on to the timing.
 */
/** Where each place's picture and views are drawn: this step's stage and tab, which the Director's pack names too (`operation-areas.ts`). */
export const FILM_PLACE_VIEWS_STEP = Object.freeze({ stage: "film-design-angles", tab: "references" } as const);
export function filmAngleStep(rows: readonly FilmPlaceViewsRow[] | null | undefined, tab: ArtistStage): FilmNextStepView | null {
  if (!rows?.length) return null;
  const open = rows.filter((row) => FILM_PLACE_VIEWS_OPEN.has(row.state));
  if (!open.length) return null;
  const base = { stage: FILM_PLACE_VIEWS_STEP.stage, tab: FILM_PLACE_VIEWS_STEP.tab, step: stepOf(FILM_PLACE_VIEWS_STEP.tab), since: null, lines: [], canChange: false, angles: { rows } };
  const away = tab !== "references" ? { label: "Open References", action: { kind: "open" as const, tab: "references" as const } } : null;
  const places = (count: number) => `${count} place${count === 1 ? "" : "s"}`;
  /*
   * THE PICTURES BEFORE THE VIEWS (owner's film, 2026-11-19: the views press came back "stone-farmhouse has no picture
   * to edit yet", and the way on was Canvas › Locations, which a new artist cannot find). A place whose views are edits
   * of its own picture, with no picture yet, is drawn first, through the same establishing route and with the same
   * words its Canvas studio uses. Its views are the next press, once its picture has landed.
   */
  const pictures = open.flatMap((row) => row.state === "picture" && row.locationId && row.picture?.request
    ? [{ locationId: row.locationId, placeName: row.placeName, ...row.picture.request }] : []);
  const painting = open.filter((row) => row.state === "picture-drawing");
  const failed = open.flatMap((row) => row.state === "picture" && row.note ? [`${row.placeName}'s last picture did not finish: ${row.note}`] : []);
  if (pictures.length) {
    if (pictures.length && rows.every((row) => row.early)) return { ...base, phase: "start", title: pictures.length === 1 ? `Draw ${pictures[0].placeName}` : "Draw your places",
      body: `${pictures.length === 1 ? `${pictures[0].placeName} is` : `Your ${places(pictures.length)} are`} saved in Canvas without a picture. Each is drawn from its own words, one picture each, and your stills start from it.${failed.length ? ` ${failed.join(" ")}` : ""}`,
      primary: away ?? { label: `Draw ${pictures.length === 1 ? "its picture" : `${pictures.length} pictures`} · ${locationViewCost(pictures.length)}`, action: { kind: "draw-pictures", pictures } } };
    const others = painting.length ? ` ${painting.length === 1 ? `${painting[0].placeName}'s picture is` : `${places(painting.length)}' pictures are`} already on the way.` : "";
    return { ...base, phase: "start", title: pictures.length === 1 ? `Draw ${pictures[0].placeName}'s picture` : "Draw your places' pictures",
      body: `Every place's views are drawn from its own wide picture, and ${pictures.length === 1 ? `${pictures[0].placeName} has none` : `${places(pictures.length)} have none`} yet. Each is drawn from its own words, one still each, the way Canvas › Locations draws it; then its views are drawn from it.${others}${failed.length ? ` ${failed.join(" ")}` : ""}`,
      primary: away ?? { label: `Draw ${pictures.length === 1 ? "its picture" : `${pictures.length} pictures`} · ${locationViewCost(pictures.length)}`, action: { kind: "draw-pictures", pictures } } };
  }
  const draws = filmAngleDraws(open);
  /* A place reused from the library (owner, 2026-11-20): its earlier film's views stay kept, and this film draws its own. */
  const reused = open.filter((row) => row.forFilm !== undefined && row.inFilm > row.forFilm);
  const earlier = reused.length ? ` ${reused.length === 1 ? `${reused[0].placeName} has views` : `${places(reused.length)} have views`} from an earlier film; they stay kept, and this film's own come from the Director's suggestions.` : "";
  const waiting = `${open.length === 1 ? `${open[0].placeName} has no angle picked yet.` : `${places(open.length)} have no angle picked yet.`}${earlier}`;
  const drawing = filmPlaceViewsDrawing(rows);
  /* A place with nothing drawn yet: its one press draws the Director's suggestions, wherever the other places stand. */
  if (draws.length) {
    return { ...base, phase: "start", title: "Draw more angles of your places",
      body: `Your stills start from these pictures, so the shots in one place do not all look the same. You pick which ones to keep. ${waiting}`,
      primary: away ?? { label: `Yes, draw them · ${locationViewCost(draws.length)}`, action: { kind: "draw-angles", draws } } };
  }
  if (drawing) {
    return { ...base, phase: "working", title: "Drawing more angles of your places…",
      body: `${drawing} drawing${drawing === 1 ? "" : "s"} on the way. Pick any as they land; a pick is saved at once, even while the GPU works. ${waiting}`, primary: away };
  }
  if (painting.length) {
    return { ...base, phase: "working", title: painting.length === 1 ? `Drawing ${painting[0].placeName}'s picture…` : "Drawing your places' pictures…",
      body: `${painting.length === 1 ? "Its picture is" : `${painting.length} pictures are`} on the way, ${locationViewTime(painting.length)}. Each place's views are drawn from its picture next. ${waiting}`, primary: away };
  }
  /*
   * ONE PRESS FOR THE PICTURES THAT HOLD UP, ANY OTHER ONE BY ONE (owner's film, 2026-12-04, all 16 looked at): 8 of 8 side views
   * were the place from another spot; of 8 close-ups, six were an invented thing, a texture or a blank. So the press takes the side
   * views, and a close-up is chosen by looking at it.
   */
  const finished = open.flatMap((row) => row.locationId ? (row.picks ?? []).map((pick) => ({ locationId: row.locationId!, ...pick })) : []);
  const sides = finished.filter((pick) => pick.kind === "side"), picks = sides.map(({ locationId, runId, sha256 }) => ({ locationId, runId, sha256 }));
  return { ...base, phase: "choose", title: "Pick the pictures for your film",
    body: `${picks.length ? "The side views are the safest start for your shots. " : ""}Press “Use in my film” on any picture you like${picks.length ? ", and look closely at the close-ups: some come out strange" : ""}. ${waiting}`,
    ...(picks.length && !away ? { ask: "Shall I put the side views in your film?" } : {}),
    primary: away ?? (picks.length ? { label: picks.length === 1 ? "Yes, use the side view" : `Yes, use the ${picks.length} side views`, action: { kind: "pick-angles", picks } } : null) };
}

/** The stage's one press for all its parts: run the ones to write, or stop the ones in flight (`FilmNextStepView.batch`). */
function filmStageBatch(row: PlanningStageRow | undefined, phase: FilmNextStepView["phase"]): Pick<FilmNextStepView, "batch"> {
  if (!row) return {};
  const stop = phase === "working" ? planningStopAll(row) : null, all = phase === "working" ? null : planningRunAll(row);
  return stop ? { batch: { label: stop.label, action: { kind: "stop-passes", jobIds: stop.jobIds } } } : all ? { batch: { label: all.label, action: { kind: "run-all", stage: row.stage } } } : {};
}

/** The one next step. Null while the stage table is still being read. */
export function filmNextStep(input: FilmNextStepInput): FilmNextStepView | null {
  if (!input.stages) return null;
  const rows = filmCardRows(input.stages);
  const view = (stage: string, partial: Omit<FilmNextStepView, "stage" | "tab" | "step" | "since" | "lines" | "canChange"> & Partial<Pick<FilmNextStepView, "since" | "lines" | "canChange">>): FilmNextStepView => {
    const words = FILM_STAGE_WORDS[stage];
    return { stage, tab: words.tab, step: stepOf(words.tab), since: null, lines: [], canChange: false, ...filmStageBatch(rows.find((row) => row.stage === stage), partial.phase), ...partial };
  };
  const away = (tab: ArtistStage) => input.tab !== tab;

  /* The views lead over a later pass the Director runs meanwhile (owner's film, 2026-11-18: accepting the plan queued
     the timing, and the card said "Timing the scenes… · Open Shot list" while four views waited to be drawn). */
  /*
   * …and only until the film's board is built into its Shots (UI review, 2026-12-12). The views are "drawn and kept
   * before the Board" (owner, 2026-11-17). The Last Relay had built every one of its 25 board panels into a Shot and
   * rendered every clip, but its places' views were drawn and never picked. Its header said "Step 3 of 7 · Cast and
   * places" over a Motion card saying "Step 7 of 7 · Edit": the views pulled a finished film back four steps. Once
   * every panel of the board has its built Shot the views no longer lead; they stay offered on References. A film being
   * planned with a Shot added by hand (the header's "Add shot", no board built) keeps its views step, as the second
   * review decided. (Its program's next step cannot tell the two apart: The Last Relay's is still a planning step.)
   */
  const boardBuilt = !!input.built && !!input.board && input.board.panels > 0 && input.board.unbuilt === 0;
  const angles = boardBuilt ? null : filmAngleStep(input.placeViews, input.tab);
  /* The places' own pictures lead as soon as every place is accepted; their views, once they are planned. */
  const early = !!input.placeViews?.length && input.placeViews.every((row) => row.early), leadsFrom = early ? "film-design-place" : "film-design-angles";
  const afterPlan = (stage: string) => FILM_STAGE_ORDER.indexOf(stage) > FILM_STAGE_ORDER.indexOf(leadsFrom);
  /*
   * A LATER PASS THAT DID NOT FINISH IS SAID BESIDE THE VIEWS (Four Seasons take 5, 2026-11-20: the scene timing failed
   * "No usable answer in 3 attempts and 3 repairs" while the card showed only the views, and the failure was found only
   * under Board › Review). The views stay the step; each such pass is one line with its own Try again.
   */
  const laterFailed = angles ? rows.filter(row => afterPlan(row.stage)).flatMap(row => liveKeys(row).filter(key => key.status === "failed").map((key): FilmStepAside => {
    const error = key.jobs.find(job => job.status === "failed")?.error ?? null, words = FILM_STAGE_WORDS[row.stage];
    const named = row.keyed && key.label && row.keys.length > 1 ? ` · ${key.label}` : "";
    return { line: `${words.name}${named} didn't finish${error ? `: ${filmOpeningWords(error)}` : "."}`,
      press: key.locked ? null : { label: "Try again", action: { kind: "run", stage: row.stage, key: key.key, fresh: true } } };
  })) : [];
  /*
   * A LATER REVIEW IS HELD BESIDE THE VIEWS (wave 2 PT3; the evaluation's F11: with the views open the card showed only
   * them, while the panel beside it offered the scene timing's Accept, and a blocked shot list's "Accept anyway…" could
   * not be reached without drawing views on the GPU). The views stay the step and its primary press (owner, 2026-11-17
   * and 11-18); the Director's question on a stage after the plan is held beside them as its own block, with whatever
   * that stage offers (accept, Fix, reword, Change something, Accept anyway, Add the inside). Only the question's own
   * stage: nothing is offered for a draft the Director is rewriting, which reads as work, not a review.
   */
  const heldQuestion = input.question && afterPlan(input.question.binding.stage) ? input.question : null;
  /* One thing to press at a time: the places' pictures, then what the Director asks. */
  const toDraw = early && angles?.primary?.action.kind === "draw-pictures";
  const held = angles && heldQuestion && !toDraw && angles.primary?.action.kind !== "pick-angles" ? filmNextStep({ ...input, placeViews: null }) : null;
  const alsoReview = held?.holdsQuestion && held.stage === heldQuestion?.binding.stage
    ? { ...held, body: `${held.body} Pick your pictures above first; this can wait.` } : null;
  const viewsFirst = angles ? { ...angles, ...(laterFailed.length ? { alsoFailed: laterFailed } : {}), ...(alsoReview ? { alsoReview } : {}) } : angles;
  for (const row of rows) {
    const key = liveKeys(row).find(working);
    if (!key) continue;
    /* No draw press while the Director is at work: it read as the same work asked for twice (owner, 2026-12-04). */
    if (viewsFirst && afterPlan(row.stage) && !toDraw) return { ...viewsFirst, body: `${viewsFirst.body} The Director is writing the ${FILM_STAGE_WORDS[row.stage].name.toLowerCase()} meanwhile; nothing here waits on it.` };
    const job = key.jobs.find(entry => entry.status === "running") ?? key.jobs.find(entry => entry.status === "queued") ?? null;
    const words = FILM_STAGE_WORDS[row.stage];
    const named = row.stage === "film-design-place" ? input.placeNames?.[key.key] ?? key.label : key.label;
    /*
     * A PRESS KEPT UNTIL ITS PICTURES ARE READ (wave 2 corr-9; the evaluation's F10: the Fix was refused while Lake
     * Jetty's picture was being listed, and the card offered the same Fix again). The press is saved and starts by
     * itself once the listing (a place) or the readings (a blocking) land: the card says so, with their own words, and
     * offers no Fix meanwhile.
     */
    if (key.waitingRun && !job) {
      const places = key.waitingRun.placeNames.length ? key.waitingRun.placeNames : named ? [named] : [];
      const title = key.waitingRun.for === "listing" ? `Listing ${places[0] ?? "the place"}'s picture first`
        : `Reading ${places.length === 1 ? `${places[0]}'s picture` : places.length ? `the pictures of ${listed(places)}` : "the places' pictures"} first`;
      /*
       * ACCEPT STAYS THE ARTIST'S OWN CHOICE WHILE A FIX WAITS (fix round part 2, finding 3), its consequence said before
       * the press: accepting the version drops the kept fix, which would otherwise correct a version already accepted.
       */
      const asked = input.question && input.question.binding.stage === row.stage && input.question.binding.key === key.key && !input.question.blocked
        && input.question.allowedCommands.includes("accept-planning") ? input.question : null;
      /* What waits, in the artist's words (fix round 3, part 2 A): a fix, a new take or a refresh; accepting drops any of them. */
      const what = key.waitingRun.what ?? "fix";
      return view(row.stage, { phase: "working", title, since: key.waitingRun.requestedAt,
        body: `${sentenceEnd(key.waitingRun.words)} What you asked for is saved and starts by itself once ${key.waitingRun.for === "listing" ? "the listing lands" : "the readings land"}; the picture reader waits while the GPU is busy.${asked ? ` You can still accept version ${asked.binding.artifactVersion} as it is: accepting it drops the ${what} you asked for${what === "fix" ? ", which would otherwise correct a version you have accepted" : ""}.` : ""} Nothing was accepted.`,
        primary: asked ? { label: `Accept version ${asked.binding.artifactVersion} as it is`, action: { kind: "director-accept" } }
          : away(words.tab) ? { label: `Open ${stepOf(words.tab).name}`, action: { kind: "open", tab: words.tab } } : null });
    }
    return view(row.stage, { phase: "working", title: `${words.working}${named && row.keyed ? ` · ${named}` : ""}…`, body: words.workingBody,
      since: job?.createdAt ?? null, ...(job?.pages ? { part: `part ${job.pages.page + 1} of ${job.pages.pageCount}` } : {}), primary: away(words.tab) ? { label: `Open ${stepOf(words.tab).name}`, action: { kind: "open", tab: words.tab } } : null });
  }

  /*
   * A FILM WHOSE SHOTS EXIST AND WHICH NEVER ENTERED PLANNING (owner, 2026-11-16, Deep Core; reviews of the live
   * evaluation, 2026-11-24): its production step, decided once, in the walk the Director program reads too
   * (`filmCardGoesToProduction`), so the card and the program cannot name different steps. A film whose planning was ever
   * touched walks its planning below, the cast and the views included, whatever Shots exist.
   */
  if (filmCardGoesToProduction(input.stages, !!input.built)) return laterStep(input, input.production ?? null, away);

  /*
   * THE CAST THE LOOK NEEDS LEADS (2026-11-16). Once its making has begun, the look and style read out of date only
   * because a character joined the library (the phase's own; any other change is its `error`), so the making leads
   * until the look carries its new cast. Before that, the cast step replaces the cast Run when the walk reaches it.
   */
  const needing = input.cast?.needs.length ? input.cast : null;
  if (needing?.assets?.phaseId && !needing.assets.error) return filmCastStep(needing, input.tab);

  /* NEW LOOKS WAIT BESIDE A CHOSEN ONE: on Look, choosing is the step, and keeping the one the film has is one press.
     A key is "draft" only when a version is newer than the accepted one; an older set nobody chose asks nothing. */
  const waitingBeside = (key: PlanningStageKeyRow) => !!key.acceptedId && !key.stale && !key.inputsError && key.status === "draft";
  const looks = rows.find((row) => row.stage === "film-look"), newLooks = looks ? liveKeys(looks).find((key) => waitingBeside(key) && key.draftIds.some((id) => !(input.staleDrafts ?? []).some((entry) => entry.id === id))) : null;
  const settled = rows.find((row) => row.stage === "film-design-style"), open = !settled || liveKeys(settled).some((key) => !current(key));
  if (newLooks && open && input.tab === "look") return view("film-look", { phase: "choose", title: "Choose a look", holdsQuestion: true,
    body: "Press Choose on the one that feels like your film, or keep the look you have.",
    primary: { label: "Keep the look I have", action: { kind: "continue-from-look" } } });

  for (const row of rows) {
    const words = FILM_STAGE_WORDS[row.stage];
    /* The planned views are drawn and kept before the Board (owner, 2026-11-17: "completed in the references step"). */
    if (viewsFirst && row.stage === (early ? "film-design-props" : "film-scenes")) return viewsFirst;
    /* NEVER A CAST RUN WHILE A NEED IS OPEN: it could only come back blocked. The Director's own continuation waits here too. */
    if (row.stage === "film-design-presence" && needing) return filmCastStep(needing, input.tab);
    const keys = liveKeys(row);
    if (row.keysError || (row.keyed && keys.length === 0)) {
      return view(row.stage, { phase: "waiting", title: `Next: ${words.name.toLowerCase()}`, body: row.keysError ?? "It starts once the step before it is accepted.", primary: null });
    }
    /* New looks made before the story changed cannot be chosen: the look the film has stands. */
    /* What the Director asks about is in hand, wherever its place stands in the order. */
    const inHand = input.question?.binding.stage === row.stage ? keys.find(entry => entry.key === input.question!.binding.key && !current(entry)) : undefined;
    const key = inHand ?? keys.find(entry => !current(entry) && !(row.stage === "film-look" && !entry.carriedForward && waitingBeside(entry) && entry.draftIds.every(id => (input.staleDrafts ?? []).some(old => old.id === id))));
    if (!key) continue;
    /*
     * CHOOSING A LOOK IS THE ONE DECISION ON LOOK (owner, 2026-12-04: "a new user will think this isbroke ... Fix this with the
     * director ... change something like its tooo … confusing"). The visual style written from the look is settled with
     * it and is never reviewed here: the Director goes on by itself, and this one press carries on when it could not.
     */
    if (row.stage === "film-design-style" && !key.locked && !key.carriedForward) {
      const carrying = input.lookContinuation ?? null;
      if (carrying && ["writing", "accepting", "next"].includes(carrying.status)) return view(row.stage, { phase: "working", title: `${words.working}…`, body: words.workingBody, since: carrying.createdAt, primary: null, holdsQuestion: true });
      return view(row.stage, { phase: "start", title: input.lookTitle ? `${input.lookTitle} is your film's look` : "Your film's look is chosen", holdsQuestion: true,
        body: carrying?.status === "stopped" ? `${sentenceEnd(carrying.text)} Press Continue to try again.`
          : "Press Continue and the Director gets the look ready, then describes your cast. It takes a few minutes and draws nothing.",
        primary: { label: "Continue to your cast", action: { kind: "continue-from-look" } } });
    }
    const named = row.stage === "film-design-place" ? input.placeNames?.[key.key] ?? key.label : key.label;
    /* A unit's label names it among others; a film told as one story unit has no other, and its "Scene 1" read as the
       first of the scenes the card lists (Four Seasons take 2: "Where everyone stands · Scene 1" over four scenes). */
    const label = row.keyed && named && row.keys.length > 1 ? ` · ${named}` : "";
    /*
     * A VERSION UPDATE CARRIED FORWARD, WAITING FOR THE ARTIST'S ONE PRESS (2026-11-16): the accepted version copied
     * with only the swapped or removed record replaced. Its lines are the change in plain words; the button is the
     * ordinary accept (the look's with its letter). Nothing was accepted to get here.
     */
    const carried = key.carriedForward && key.carriedForward.version > (key.acceptedVersion ?? 0) ? key.carriedForward : null;
    if (carried && (key.status === "stale" || key.status === "draft")) {
      const title = row.stage === "film-look" && carried.choice ? `Your look ${carried.choice}, updated` : `${capital(updateName(row.stage, key.label))}, updated`;
      return view(row.stage, { phase: "review", title, lines: [...carried.diff],
        body: `Only what used the record you changed in Your world is different${carried.fromVersion ? ` from version ${carried.fromVersion}` : ""}. Everything else is word for word what you accepted. Keep it to continue.`,
        primary: key.locked ? null : { label: row.stage === "film-look" && carried.choice ? `Keep look ${carried.choice} with this change` : "Keep it with this change",
          action: { kind: "accept-carried", stage: row.stage, artifactId: carried.draftId, choice: row.stage === "film-look" ? carried.choice : null } } });
    }
    /*
     * A DRAFT WRITTEN FOR AN EARLIER LOOK (owner, 2026-11-17, after switching the film from look B to look A: the card
     * said "How your cast appears" with no button). The only cast draft had been written for B; the Director asks about
     * no stale draft, so nothing could be accepted and nothing offered to write it again. When every draft of a key is
     * stale and none is accepted, the step is writing it again, named by what changed.
     */
    const staleById = new Map((input.staleDrafts ?? []).map(entry => [entry.id, entry.changed] as const));
    if (!key.acceptedId && key.status !== "failed" && key.draftIds.length > 0 && key.draftIds.every(id => staleById.has(id))) {
      const name = updateName(row.stage, key.label);
      const changed = [...new Set(key.draftIds.flatMap(id => staleById.get(id) ?? []).map(ref => UPSTREAM_WORDS[ref.split(":")[0]] ?? null).filter((word): word is string => !!word))];
      return view(row.stage, { phase: "out-of-date", title: `Write ${name} again`,
        body: `${capital(name)} was written before you changed ${changed.length ? listed(changed) : "what it was built from"}, so it no longer matches. The Director writes it again from what you accepted now; nothing is accepted until you read it.`,
        primary: key.locked ? null : { label: `Write ${name} again · no GPU`, action: { kind: "run", stage: row.stage, key: key.key, fresh: true } } });
    }
    const asked = input.question && input.question.binding.stage === row.stage && input.question.binding.key === key.key ? input.question : null;
    /*
     * A CURRENT DRAFT ANSWERS AN OUT-OF-DATE ACCEPT (owner's film, 2026-11-18: the chamber was accepted, the Director
     * wrote props version 2 from it, and the card still said "The props is out of date · Update the props" because the
     * key's `stale` is its ACCEPTED version's; the panel beside it offered version 2's accept). A draft written for the
     * current inputs is the step in hand; Update would have thrown it away and written it again.
     */
    const freshDraft = key.draftIds.some(id => !staleById.has(id));
    if (key.status === "draft" || (key.draftIds.length > 0 && (!key.stale || freshDraft) && key.status !== "failed")) {
      /* What this version changed from the one it revised (wave 2 corr-3), on every view of the draft in hand. */
      const changes = asked?.revision ?? null, acceptWrites = asked?.acceptWrites?.length ? asked.acceptWrites : null;
      /* …and what accepting it also writes, said before the press (wave 2 PT4). */
      const draftView: typeof view = (stage, partial) => view(stage, { ...partial, ...(changes ? { changes } : {}), ...(acceptWrites ? { acceptWrites } : {}) });
      if (row.stage === "film-look") return draftView(row.stage, { phase: "choose", title: words.reviewTitle, body: words.reviewBody,
        primary: away("look") ? { label: words.accept ?? words.reviewTitle, action: { kind: "open", tab: "look" } } : null, canChange: row.stage !== "film-look" && !!asked?.allowedCommands.includes("request-correction") });
      /* The scene timing in hand, read from the version the question is bound to (its places named as the story names them). */
      const scenes = row.stage === "film-scenes" && asked ? filmPlanPreview({ artifacts: [{ id: asked.binding.artifactId, kind: "film.scenes", key: key.key,
        version: asked.binding.artifactVersion, status: "draft", content: input.questionContent }], placeNames: Object.values(input.placeNames ?? {}) }) : null;
      const lines = !asked ? [] : row.stage === "film-notes" ? filmNotesPlainLines(input.questionContent, input.targetDurationSeconds)
        : row.stage === "film-design-props" ? filmPropsPlainLines(input.questionContent, { places: input.placeNames, things: input.thingNames })
        : row.stage === "film-design-angles" ? filmAnglesPlainLines(input.questionContent, input.placeNames)
        : row.stage === "film-design-presence" ? filmCastPlainLines(input.questionContent, input.castNames)
        : row.stage === "film-design-place" ? filmPlacePlainLines(input.questionContent)
        : row.stage === "film-scenes" ? filmScenesPlainLines(scenes)
        : row.stage === "film-blocking" ? filmBlockingPlainLines(input.questionContent, { places: input.placeNames, cast: input.castNames }) : [];
      /* A PLAN THAT DOES NOT FILL THE FILM (owner's film, 2026-11-17: one scene with no length in the story, timed by the
         Director at 0:08 against a 3:00 target, offered as "Looks right · continue"). When the Director chose the
         length, the miss is its to fix: one press sends the exact target and hold bounds as the correction. A length
         the story declared is the artist's own and is shown, never pushed. */
      const off = row.stage === "film-scenes" && asked && asked.status === "draft" ? filmScenePlanOffRuleShots(input.questionContent) : [];
      const targetNote = scenes?.directorTimed && asked && asked.status === "draft" ? filmScenesTargetNote(scenes) : null;
      if (scenes && targetNote && asked) {
        const total = filmPlanClock(scenes.totalSeconds ?? 0), target = filmPlanClock(scenes.targetSeconds ?? 0);
        const blocks = (input.questionFindings ?? []).filter((entry) => (entry as { severity?: unknown } | null)?.severity === "block").length;
        const correct = asked.allowedCommands.includes("request-correction");
        return draftView(row.stage, { phase: "needs-change", title: `The scenes run ${total}, not ${target}`,
          body: `The story gives no length, so the Director chose one, and it ${scenes.fit === "short" ? "does not fill" : "runs past"} your film's ${target}. It can time the scenes to the target, or say what you want changed. To make a ${total} film instead, change the target on Story first.`,
          lines, linesLabel: "What the Director wrote", holdsQuestion: true, canChange: correct,
          /* Revises nothing (wave 2 corr-1, critic conflict 13): the timing is written again to the target, not edited. */
          primary: correct ? { label: `Time them to ${target} with the Director`, action: { kind: "director-fix", note: targetNote, revises: null } } : null,
          /* Never offered on a timing the accept route refuses for its shot lengths. */
          acceptAnyway: asked.blocked && blocks > 0 && !off.length ? { stage: row.stage, artifactId: asked.binding.artifactId, blocks } : null });
      }
      /* SCENES, THEN SHOTS (owner, 2026-11-17: "it should be setting up scenes and then shots"). A timing recorded
         before the Director set scenes up inside the story is one run of shots; its one press asks for the scenes. */
      const setUpNote = scenes && asked && asked.status === "draft" && !asked.blocked && (scenes.shotCount > 3 || scenes.scenes.some((scene) => scene.places.length > 1)) ? filmScenesSetUpNote(scenes) : null;
      if (scenes && setUpNote && asked) {
        const correct = asked.allowedCommands.includes("request-correction");
        return draftView(row.stage, { phase: "review", title: "Set up the scenes first", holdsQuestion: true, canChange: correct, lines, linesLabel: "What the Director wrote",
          body: `The Director timed the film as one run of ${scenes.shotCount} shots. Scenes come first: it divides the story into scenes, each with its place, length and intention, then writes the shots in each. Nothing is drawn.`,
          /* Revises nothing (wave 2 corr-1, critic conflict 13): the single-run timing is what setting the scenes up replaces. */
          primary: correct ? { label: "Set up the scenes with the Director · no GPU", action: { kind: "director-fix", note: setUpNote, revises: null } } : null });
      }
      /* SHOTS OUTSIDE THE FILM'S RULE (owner, 2026-12-06: "NO SHOTS should ever be below 5.6 seconds", "they all should
         be", "we add .6 seconds to any shot"). A timing drafted before the rule is never offered as "Yes": one press asks
         the Director to time the shots again, under the rule it now follows; the accept route refuses it too. */
      if (scenes && asked && off.length && !asked.blocked) {
        const correct = asked.allowedCommands.includes("request-correction");
        return draftView(row.stage, { phase: "needs-change", title: off.length === 1 ? "One shot needs a new length" : `${off.length} shots need new lengths`,
          body: `${filmOffRuleSentence(off)} This timing was written before that rule. The Director can time the shots again, each as long as its action needs. Nothing is drawn.`,
          lines, linesLabel: "What the Director wrote", holdsQuestion: true, canChange: correct,
          /* Revises nothing (wave 2 corr-1): the timing is written again under the rule, not edited. */
          primary: correct ? { label: "Time the shots again with the Director · no GPU", action: { kind: "director-fix", note: filmOffRuleNote(off), revises: null } } : null });
      }
      if (asked && asked.status === "draft" && asked.blocked) {
        /* ONE PRESS TO FIX WHAT THE CHECKS FOUND (2026-11-16): the style lock came back with three blocking findings and
           the only way on was to type a correction the checks had already written. The button sends exactly the
           findings listed on the card as the correction; the Director rewrites, nothing is accepted. */
        /* All of them are counted, listed and sent (2026-12-04: the card and its fix stopped at the first six; take 2's 23
           blocks read "The checks found 6 things to fix"). A long list is folded by the card, never cut. */
        const found = [...new Set(asked.options.flatMap((option) => option.blockers))];
        const fix = asked.allowedCommands.includes("request-correction") && found.length > 0;
        const recorded = (input.questionFindings ?? []).filter((entry): entry is { severity: string; code?: string } => !!entry && typeof entry === "object" && typeof (entry as { severity?: unknown }).severity === "string");
        const blocks = recorded.filter((entry) => entry.severity === "block"), castBlocks = blocks.filter((entry) => entry.code === "CAST").length;
        /* A timing with shots outside the length rule is refused at accept, so it is never offered; its Fix times them again too. */
        const acceptAnyway = row.stage !== "film-notes" && row.stage !== "film-look" && blocks.length > 0 && castBlocks === 0 && !off.length
          ? { stage: row.stage, artifactId: asked.binding.artifactId, blocks: blocks.length } : null;
        const content = input.questionContent;
        const flagged = (input.questionFindings ?? []).flatMap((entry) => {
          const finding = entry as { severity?: unknown; path?: unknown; match?: unknown; message?: unknown } | null;
          return finding && typeof finding === "object" && (finding.severity === "block" || finding.severity === "gate") ? [finding] : [];
        });
        /* A word to leave out everywhere. A continuity, blocking or timing finding's match is a thing of the film (a prop to add, a
           set-up, furniture another shot keeps), and its own sentence says what to do with it, so it is never banned. */
        const flaggedWords = flagged.flatMap((entry) => typeof entry.match === "string" && !/^(?:CONT|BLOCK|SCENE)-/.test(String((entry as { code?: unknown }).code ?? "")) ? [entry.match] : []);
        const targets: FilmRewordTarget[] = REWORDABLE.has(row.stage) && content ? flagged.flatMap((entry) => {
          const path = typeof entry.path === "string" ? entry.path : null, target = path ? filmFindingTarget(content, path) : null;
          const why = typeof entry.message === "string" ? entry.message.replace(/^"[^"]*"\s+/, "") : "";
          return path && target ? [{ path, text: target.text, owner: target.owner, why }] : [];
        }).filter((target, index, all) => all.findIndex((other) => other.path === target.path) === index) : [];
        const reword = targets.length && !key.locked ? { stage: row.stage, key: key.key, artifactId: asked.binding.artifactId, content, targets } : null;
        /* A FIX THAT CHANGED NOTHING IS SAID HERE TOO (Four Seasons take 5, 2026-11-20: the style's Fix came back as
           version 3, word for word version 2, still blocked on the same colours, and the card read exactly as before, so
           the next press was the same Fix again). #168 said it only on a draft the checks pass. */
        const unchanged = input.questionUnchanged ? "The Director's fix came back exactly the same as the last version, so the same things are still found. Pressing Fix again is unlikely to change it: change the words yourself, or say what you want in other words. " : "";
        /* An inside moment at an outdoor place the film has no inside for: beside the Fix (end at the door), the inside as its own place. */
        const lookKey = rows.find((entry) => entry.stage === "film-look")?.keys.find((entry) => entry.key === "");
        const addInside = filmAddInsideOffer(row.stage, content, input.questionFindings, input.placeDesigns ?? [], lookKey?.acceptedId ? { id: lookKey.acceptedId, locked: lookKey.locked } : null,
          key.sceneNumber ?? null, input.placeNames);
        return draftView(row.stage, { phase: "needs-change", title: `${words.name}${label} needs a small fix`, ...(addInside ? { addInside } : {}),
          body: unchanged + (found.length ? `The checks found ${found.length === 1 ? "one thing" : `${found.length} things`} to fix before you can accept it. The Director can fix ${found.length === 1 ? "it" : "them"}: this is its own writing, and nothing you did.${off.length ? ` ${filmOffRuleSentence(off)} The fix times those shots again too.` : ""}`
            : "The Director found something it can't accept as written. Say what to change, or open the details to see exactly what it found."),
          lines: found.length ? found.map((line) => filmFindingPlainWords(content ? filmFindingLine(line, content) : line, input.castNames)) : lines,
          primary: fix ? { label: `Fix ${found.length === 1 ? "this" : "these"} with the Director`, action: { kind: "director-fix", note: filmFixNote(found, { content, words: content ? flaggedWords : [], findings: input.questionFindings ?? [] }) + (off.length ? ` ${filmOffRuleNote(off)}` : ""), revises: asked.binding.artifactId } } : null,
          canChange: asked.allowedCommands.includes("request-correction"), acceptAnyway, reword, holdsQuestion: true });
      }
      const accepts = !!asked && asked.status === "draft" && !asked.blocked && (asked.allowedCommands.includes("accept-notes") || asked.allowedCommands.includes("accept-planning"));
      const choice = row.stage === "film-design-place" && asked && asked.status === "draft" && !asked.blocked ? asked.locationChoice ?? null : null;
      if (asked && choice) {
        const name = input.placeNames?.[key.key] ?? input.placeNames?.[choice.placeId] ?? named ?? choice.name;
        const binding = asked.binding;
        const furniture = (input.questionContent as { furniture?: unknown } | null)?.furniture;
        const location: FilmLocationStepView = { name, placeId: choice.placeId, areas: Array.isArray(furniture) ? furniture.filter((thing): thing is string => typeof thing === "string") : [], paragraph: choice.paragraph, selected: choice.selected, candidates: choice.candidates, worlds: choice.worlds,
          select: asked.allowedCommands.includes("select-location") ? (candidate) => ({ kind: "director-command", text: `Use ${candidate.name} for ${name}; save a new unaccepted draft.`,
            command: { kind: "select-location", binding, locationId: candidate.id, sourceSha: candidate.sourceSha } }) : null,
          create: asked.allowedCommands.includes("create-location") ? (world) => ({ kind: "director-command", text: `Make ${name} a new location${world ? ` in ${world.name}` : ""}, without an image; save a new unaccepted draft.`,
            command: { kind: "create-location", binding, ...(world ? { parentId: world.id, parentSourceSha: world.sourceSha } : {}) } }) : null };
        /* ONE SENTENCE, ITS PICTURE, ONE PRESS (owner's film, 2026-12-04): three paragraphs of description stood over a choice of
           where to file them. A new place is kept as a new location, inside the world its door leads to; one the library already
           has is a press away, and so is every word of the description. */
        /* Only a room belongs to the building its door leads to: a path between two places outdoors put winter inside summer (owner's film, 2026-12-04). */
        const inside = (input.questionContent as { setting?: unknown } | null)?.setting === "interior";
        const home = inside ? choice.worlds.find((world) => world.connected) ?? null : null;
        /* The last place draws them all, and says so (owner, 2026-12-04: "the AI director should be making them in canvas"). */
        const last = row.keys.filter((entry) => !entry.orphaned).every((entry) => entry.key === key.key || entry.status === "accepted");
        /* Where the press goes is on it (owner, 2026-12-04: "does it jump to the next phase or image"). */
        const right = filmYes(rows, row.stage, key.key), ask = `Is this how you picture ${name}?`;
        const pictures = last ? 1 + (input.placeViews ?? []).filter((entry) => entry.early && entry.state === "picture").length : 0;
        if (!choice.selected) return draftView(row.stage, { phase: "review", title: name, ask, location, holdsQuestion: true, linesLabel: "What the Director wrote",
          body: `${filmOpeningWords(choice.paragraph, 220)} It is saved as a location in your library, so it looks the same in every shot.`,
          lines: filmPlacePlainLines(input.questionContent, choice.paragraph), primary: !location.create ? null : { label: pictures ? `${right} · draws ${pictures === 1 ? "its picture" : `${pictures} pictures`}` : right, action: { kind: "director-command", text: `Yes, keep ${name} as a new location${home ? ` in ${home.name}` : ""} and continue.`,
            command: { kind: "create-location", binding, continueTextPlanning: true, ...(pictures ? { drawPlaces: true as const } : {}), ...(home ? { parentId: home.id, parentSourceSha: home.sourceSha } : {}) } } }, canChange: asked.allowedCommands.includes("request-correction") });
        return draftView(row.stage, { phase: "review", title: name, ...(accepts ? { ask } : {}), location, holdsQuestion: true, linesLabel: "What the Director wrote",
          body: `Kept as ${choice.selected.name} in your library${choice.selected.image ? "" : "; its picture is drawn later, after the props"}.`,
          lines: filmPlacePlainLines(input.questionContent, choice.paragraph),
          primary: accepts ? { label: right, action: { kind: "director-accept" } } : null, canChange: asked.allowedCommands.includes("request-correction") });
      }
      /* A CHANGE THAT CHANGED NOTHING IS SAID (Four Seasons take 2, 2026-11-19: "Change something: four scenes" on the
         story notes came back as version 2 in three seconds, word for word version 1, and the card read as before). */
      /* The yes to a plan of pictures draws them, and says how many (owner, 2026-12-04). */
      const plannedPlaces = row.stage === "film-design-angles" && asked ? filmAnglePlaces(input.questionContent, input.placeNames) : [], toDrawNext = plannedPlaces.reduce((sum, place) => sum + place.shows.length, 0);
      const located = (placeKey: string | undefined) => { const id = placeKey ? input.placeLocations?.[placeKey] : undefined; return id ? { locationId: id } : {}; };
      const cards: FilmPictureCard[] = scenes ? scenes.scenes.map((scene) => ({ placeId: scene.shots[0]?.placeKey ?? "", ...located(scene.shots[0]?.placeKey), name: `${scene.number}. ${scene.title ?? "Scene"}`,
        note: `${scene.seconds === null ? "" : `${filmPlanClock(scene.seconds)} · `}${scene.shots.length} shot${scene.shots.length === 1 ? "" : "s"}`, shows: scene.what ? [filmOpeningWords(scene.what)] : [] }))
        : plannedPlaces.map((place) => ({ ...place, ...located(place.placeId), note: place.shows.length ? `${place.shows.length} new picture${place.shows.length === 1 ? "" : "s"}` : "The picture it has is enough" }));
      const same = asked && input.questionUnchanged ? `${SAME_AS_BEFORE[row.stage] ?? "The Director's new version came back exactly the same as the last one; say the change another way, or accept it as it is."} ` : "";
      /* What rendering every clip of this timing will take, said at the timing (owner, 2026-12-06: "this is to be expected"). */
      const scenesRender = row.stage === "film-scenes" && scenes ? filmClipsRenderLine(scenes.scenes.flatMap((scene) => scene.shots.map((shot) => ({ durationSeconds: shot.seconds, fps: scenes.fps, film: true })))) : null;
      return draftView(row.stage, { phase: "review", title: `${words.reviewTitle}${label}`, body: `${same}${words.reviewBody}${scenes ? ` ${lines[0]}` : ""}${scenesRender ? ` ${scenesRender}` : ""}`, lines, holdsQuestion: !!asked, ...(words.changeHint ? { changeHint: words.changeHint } : {}),
        linesLabel: row.stage === "film-notes" ? "What the Director read" : "What the Director wrote",
        ...(accepts ? { ask: words.ask } : {}), ...(cards.length ? { cards } : {}),
        primary: accepts && toDrawNext ? { label: `Yes, draw these · up to ${toDrawNext} picture${toDrawNext === 1 ? "" : "s"} · ${locationViewTime(toDrawNext)}`, action: { kind: "director-accept", drawAngles: true } }
          : accepts ? { label: filmYes(rows, row.stage, key.key), action: { kind: "director-accept" } } : away(words.tab) ? { label: `Open ${stepOf(words.tab).name}`, action: { kind: "open", tab: words.tab } } : null,
        canChange: row.stage !== "film-look" && !!asked?.allowedCommands.includes("request-correction") });
    }
    if (key.status === "failed") {
      const error = key.jobs.find(job => job.status === "failed")?.error ?? null;
      const named = row.stage === "film-shots" ? filmShotsNamedPlaces(error, input.placeWords) : null;
      if (named) {
        const place = input.placeNames?.[named.keys[0]] ?? named.keys[0], what = listed(named.names.map((name) => `the ${name}`));
        return view(row.stage, { phase: "failed", title: `The ${place}'s words name ${what}`,
          body: `Every shot in the ${place} carries its description word for word, and a name never goes into a picture (it comes out as printed text), so no shot list can pass. The Director writes the ${place} again with ${what} described by what ${named.names.length === 1 ? "it looks" : "they look"} like, no GPU. You keep it as the same library location, and the props, the timing and the shots are written again from it.`,
          primary: { label: `Write the ${place} again · no GPU`, action: { kind: "run", stage: "film-design-place", key: named.keys[0], fresh: true } } });
      }
      return view(row.stage, { phase: "failed", title: `${words.name}${label} didn't finish`, body: error ? `The Director stopped: ${error}` : "The Director stopped before it finished. Try again.",
        primary: key.locked ? null : { label: "Try again", action: { kind: "run", stage: row.stage, key: key.key, fresh: true } } });
    }
    if (key.status === "stale" || (key.acceptedId && key.stale)) {
      /*
       * OUT OF DATE · UPDATE (owner, 2026-11-16: "make it optional"). The artist decides when; nothing ran on its own.
       * After a swap or removal in Your world, Update keeps the artist's choices: the look and the cast are copied with
       * only the binding replaced, a place the look re-bound is written again on its own, and nothing else moves.
       */
      const name = updateName(row.stage, key.label);
      if (key.staleCause === "library") {
        return view(row.stage, { phase: "out-of-date", title: `${capital(name)} is out of date`,
          body: key.locked ? `You changed something in Your world that ${name} uses, and it is locked, so it stays exactly as you accepted it. Unlock it to update it.`
            : key.update === "carry-forward" ? `You changed something in Your world that ${name} uses. Update copies what you accepted with only that changed: your choices, edits and notes stay.`
              : `You changed something in Your world that ${name} uses. Update has the Director write just ${name} again; everything else stays.`,
          primary: key.locked ? null : key.update === "carry-forward"
            ? { label: `Update ${name} · keeps your choices`, action: { kind: "carry-forward", stage: row.stage, key: key.key } }
            : { label: `Update ${name} · the rest stays`, action: { kind: "run", stage: row.stage, key: key.key, fresh: true } } });
      }
      return view(row.stage, { phase: "out-of-date", title: `${capital(name)} is out of date`, body: key.locked
        ? `Something it was built from has changed since you accepted it. It is locked, so it stays as you accepted it until you unlock it.`
        : "Something it was built from has changed since you accepted it, so the Director writes it again.",
        primary: key.locked ? null : { label: `Update ${name}`, action: { kind: "run", stage: row.stage, key: key.key, fresh: true } } });
    }
    if (key.status === "ready" && !key.locked && !key.inputsError && !(key.missingInputs?.length)) {
      return view(row.stage, { phase: "start", title: `Next: ${words.name.toLowerCase()}${label}`, body: words.workingBody.replace(/^The Director is /, "The Director will start ").replace(/ This (usually )?takes.*$/, ""),
        primary: { label: row.stage === "film-look" ? "Pitch me three looks" : `Start the ${words.name.toLowerCase()}`, action: { kind: "run", stage: row.stage, key: key.key, fresh: false } } });
    }
    /*
     * A PICTURE THAT COULD NOT BE READ HAS A PRESS (owner, 2026-12-06: "the board is still confusing … a new user is left
     * wondering what to do"). Starting the step reads (or lists) a failed picture once more, so the card says so and offers
     * it, instead of a waiting card with nothing to press.
     */
    if (key.missingRetry && !key.locked && !key.inputsError) {
      const listing = row.stage === "film-design-place";
      return view(row.stage, { phase: "failed", title: `${words.name}${label}: a picture could not be ${listing ? "listed" : "read"}`,
        body: `${(key.missingSummary ?? "A picture this step needs could not be read").replace(/;[^;]*again\.?$/, ".")} Press ${listing ? "List the picture again" : "Read the picture again"}: it takes a minute or two on the CPU, and the ${words.name.toLowerCase()} starts by itself once the picture is read.`,
        primary: { label: `${listing ? "List the picture again" : "Read the picture again"} · no GPU`, action: { kind: "run", stage: row.stage, key: key.key, fresh: false } } });
    }
    return view(row.stage, { phase: "waiting", title: `Next: ${words.name.toLowerCase()}${label}`, body: key.inputsError ?? key.missingSummary ?? "It starts once the step before it is accepted.", primary: null });
  }

  return laterStep(input, input.later ?? null, away);
}

const listed = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const pronouns = (pronoun: string) => ({ she: { subject: "she", object: "her", possessive: "her" }, he: { subject: "he", object: "him", possessive: "his" },
  they: { subject: "they", object: "them", possessive: "their" }, it: { subject: "it", object: "it", possessive: "its" } } as const)[pronoun as "she"] ?? { subject: "they", object: "them", possessive: "their" };
/** "is", or "are" after "they". */
const verb = (subject: string) => subject === "they" ? "are" : "is";
const VIEW_WORDS: Readonly<Record<string, string>> = { body: "Full Body", front: "Front", headshot: "Headshot", side: "Side", back: "Back" };

/**
 * THE CAST DEVELOPMENT, ONE PRESS PER STATE (owner, 2026-11-16: "if there is no cast... the generation of examples
 * should happen... and then the user can select... a character needs to be officially created into canvas"): prepare,
 * draw candidates (GPU, the budget on the button), pick (with an optional "Bring them to life"), make official, carry
 * the cast into the look, keep the look. Every press is the Director's own command with the words it shows; nothing
 * here runs, picks or accepts on its own, and while a need is open nothing offers the cast Run.
 */
export function filmCastStep(cast: FilmCastNeeds, _tab: ArtistStage): FilmNextStepView {
  const assets = cast.assets, letter = cast.letter ?? "";
  const view = (partial: Omit<FilmNextStepView, "stage" | "tab" | "step" | "since" | "lines" | "canChange" | "cast"> & Partial<Pick<FilmNextStepView, "lines" | "cast">>): FilmNextStepView =>
    ({ stage: "film-design-presence", tab: "references", step: stepOf("references"), since: null, lines: [], canChange: false, cast: null, ...partial });
  const send = (text: string, command: DirectorAssetCommand): FilmNextAction => ({ kind: "director-asset", text, command });
  const wanted = listed(cast.needs.map((need) => `“${need.needs}”`));
  const variants = assets?.variants ?? [];
  const binding = assets?.binding ?? null;

  if (!assets || (!assets.phaseId && !binding)) return view({ phase: "waiting", title: `Look ${letter} needs ${wanted}`, primary: null,
    body: `${assets?.unavailable ?? "The Director is reading your story, look and style."} The cast is designed once the look has everyone it needs; nothing runs for it until then.` });
  if (assets.phaseId && assets.error) return view({ phase: "waiting", title: `Making look ${letter}'s cast needs attention`, body: assets.error, primary: null });
  if (!assets.phaseId) {
    const first = variants[0] ?? null, g = pronouns(first?.castForm.pronoun ?? "they");
    return view({ phase: "start", title: first ? `Look ${letter} needs a ${first.family} version of ${first.sourceName}` : `Look ${letter} needs ${wanted}`,
      body: first
        ? `${first.sourceName}'s references are photographs and look ${letter} is ${first.family}. Make ${g.object}: the Director draws 3 candidates in ${letter}'s style from ${g.possessive} photos; you pick one and ${g.subject} becomes ${first.name}, an official character in Canvas.`
        : `Nobody in your library can play this in look ${letter}. The Director prepares a design from your story for each new person and place; then you draw candidates, pick one and make it official.`,
      cast: first ? { binding, variant: first, pick: false, more: [], before: true } : null,
      panelNote: first ? `${first.name} is on the page: get started, then draw ${g.object} ↑` : `Look ${letter}'s new people and places start on the page: get started there ↑`,
      primary: { label: "Get started · no GPU", action: send("Prepare the new characters and locations from this exact story and direction.", { kind: "prepare-assets", binding: binding! }) } });
  }
  for (const need of cast.needs) {
    if (assets.castNeeds.find((row) => row.index === need.index)?.linkedTo) continue;
    const variant = variants.find((row) => row.needIndex === need.index);
    if (!variant) return view({ phase: "waiting", title: `Look ${letter} needs “${need.needs}”`, primary: null,
      body: "Develop them in the Director's panel: draw candidates for the new character, pick one and make it official for this role. This card moves on as soon as they are in Canvas." });
    return filmVariantStep(variant, letter, binding!, view, send);
  }
  const made = listed([...variants.filter((row) => row.officialId).map((row) => row.name), ...assets.cards.filter((card) => card.kind === "character" && card.officialId).map((card) => card.name)]);
  const many = variants.filter((row) => row.officialId).length + assets.cards.filter((card) => card.kind === "character" && card.officialId).length > 1;
  if (!assets.carryForwardArtifactId) return view({ phase: "review", title: `Carry ${made} into look ${letter}`, panelNote: `Next, on the page: carry ${made} into look ${letter} ↑`,
    body: `${made} ${many ? "are" : "is"} official in Canvas. Next the Director writes look ${letter} again with ${many ? "them" : made} in the cast: only the cast changes, and every other word of the look stays as you accepted it. Nothing is accepted until you keep it.`,
    primary: { label: `Carry ${made} into look ${letter} · no GPU`, action: send("Link the reviewed new identities in a new unaccepted Film Pitch version. Preserve the creative words and all history.", { kind: "carry-forward-asset-cast", binding: binding! }) } });
  return view({ phase: "review", title: `Keep look ${letter} with ${made}`, panelNote: `Next, on the page: keep look ${letter} with ${made} ↑`,
    body: `Look ${letter} now casts ${made}. Everything else in it is word for word what you accepted. Keep it, then start the cast.`,
    primary: { label: `Keep look ${letter} with ${made}`, action: { kind: "accept-carried", stage: "film-look", artifactId: assets.carryForwardArtifactId, choice: letter || null } } });
}

function filmVariantStep(variant: DirectorAssetVariantReading, letter: string, binding: DirectorAssetBinding,
  view: (partial: Omit<FilmNextStepView, "stage" | "tab" | "step" | "since" | "lines" | "canChange" | "cast"> & Partial<Pick<FilmNextStepView, "lines" | "cast">>) => FilmNextStepView,
  send: (text: string, command: DirectorAssetCommand) => FilmNextAction): FilmNextStepView {
  const g = pronouns(variant.castForm.pronoun), n = variant.candidates.length;
  const photo = VIEW_WORDS[variant.source?.view ?? ""] ?? "approved";
  const drawn = variant.candidates.some((row) => row.runId), done = variant.candidates.filter((row) => row.status === "completed" && row.artSha256);
  const drawing = variant.candidates.some((row) => row.status === "queued" || row.status === "rendering");
  const clipsWorking = variant.candidates.some((row) => row.clip && (row.clip.status === "queued" || row.clip.status === "rendering"));
  const picked = done.find((row) => row.runId === variant.selectedRunId) ?? null;
  const card = (pick: boolean, more: readonly ({ readonly label: string; readonly action: FilmNextAction } | null)[] = [], before = false): FilmCastStepView =>
    ({ binding, variant, pick, more: more.filter((entry): entry is { readonly label: string; readonly action: FilmNextAction } => !!entry), ...(before ? { before } : {}) });
  /* The panel's one line while this card holds her making (`panelNote`). */
  const onPage = (what: string) => `${variant.name} is ${what} ↑`;
  const draw = (sha: string | null, label: string) => sha && variant.stills.offered && variant.source
    ? { label, action: send(`Draw ${n} candidates of ${variant.name} from ${variant.sourceName}'s own ${photo} picture, at most ${n} new images.`,
      { kind: "draw-asset-variant", binding, variantId: variant.variantId, variantSha: sha, maxNewRuns: n }) } : null;
  const lifeTargets = done.filter((row) => !row.clip || row.clip.status === "failed");
  const life = variant.clips.offered && variant.variantSha && lifeTargets.length && !clipsWorking && !drawing
    ? { label: `Bring them to life · ${lifeTargets.length} clip${lifeTargets.length === 1 ? "" : "s"} · GPU`,
      action: send(`Bring ${variant.name} to life: one short clip from each finished candidate, at most ${lifeTargets.length} new clip${lifeTargets.length === 1 ? "" : "s"}.`,
        { kind: "animate-asset-variant", binding, variantId: variant.variantId, variantSha: variant.variantSha, maxNewRuns: lifeTargets.length }) } : null;
  const stillsOnly = !variant.clips.offered && variant.clips.refusal ? ` ${variant.clips.refusal}` : "";
  const cost = `${n} images · GPU`;

  if (!drawn) {
    const blocked = !variant.stills.offered ? variant.stills.refusal : !variant.source ? variant.error : null;
    return view({ phase: blocked ? "waiting" : "start", title: `Draw ${variant.name}`, cast: card(false, [], true),
      panelNote: onPage(blocked ? "on the page" : `on the page: draw ${g.object}, then pick one`),
      body: `${variant.sourceName}'s references are photographs and look ${letter} is ${variant.family}, so the Director draws ${g.object} from ${g.possessive} own ${photo} photo in ${letter}'s style: ${n} candidates, one at a time on the GPU. You pick one; nothing is official until you say so. The exact words are under each candidate.${blocked ? ` ${blocked}` : ""}`,
      primary: blocked ? null : draw(variant.variantSha, `Draw ${n} candidates · ${cost}`) });
  }
  if (drawing) return view({ phase: "working", title: `Drawing ${variant.name}…`, cast: card(false), primary: null, panelNote: onPage(`being drawn on the page · ${done.length} of ${n} done`),
    body: `${done.length} of ${n} done. They draw one at a time on the GPU; you can keep working meanwhile.` });
  if (!done.length) return view({ phase: "failed", title: `Drawing ${variant.name} didn't finish`, cast: card(false), panelNote: onPage(`on the page: try drawing ${g.object} again there`),
    body: `${variant.candidates.find((row) => row.error)?.error ?? variant.error ?? "The drawings stopped before they finished."} Nothing was retried on its own.`,
    primary: draw(variant.redrawSha ?? variant.variantSha, `Try again · ${cost}`) });
  if (picked && variant.variantSha) return view({ phase: "review", title: `Make ${variant.name} official`, cast: card(true, [life]), panelNote: onPage(`on the page: make ${g.object} official`),
    body: `Candidate ${picked.index + 1} becomes ${variant.name}: a new character in your Canvas, ${variant.castForm.form} drawn in look ${letter}'s style, who remembers ${g.subject} was drawn from ${variant.sourceName}. ${variant.sourceName} stays exactly as ${g.subject} is.`,
    primary: { label: `Make ${variant.name} official`, action: send(`Make candidate ${picked.index + 1} of ${variant.name} official.`,
      { kind: "make-asset-variant-official", binding, variantId: variant.variantId, variantSha: variant.variantSha, runId: picked.runId!, artSha256: picked.artSha256! }) } });
  return view({ phase: "choose", title: `Pick your ${variant.sourceName}`, cast: card(true, [life, draw(variant.redrawSha, `Draw again · ${cost}`)]), primary: null,
    panelNote: onPage(`on the page: pick, then make ${g.object} official`),
    body: `${done.length === 1 ? "One way" : `${done.length} ways`} look ${letter} could draw ${g.object}. Pick the one that is ${g.object}; ${g.subject} becomes ${variant.name} in your Canvas.${life ? ` Bring them to life first to see how ${g.subject} moves.` : ""}${clipsWorking ? " The clips are on their way; picking does not wait for them." : ""}${stillsOnly}` });
}

/** The pick a candidate's own button sends. */
export function filmCastPickAction(cast: FilmCastStepView, index: number): FilmNextAction | null {
  const variant = cast.variant, candidate = variant?.candidates[index];
  if (!cast.pick || !cast.binding || !variant?.variantSha || !candidate?.runId || !candidate.artSha256 || candidate.status !== "completed" || variant.officialId) return null;
  return { kind: "director-asset", text: `I pick candidate ${index + 1} of ${variant.name}.`,
    command: { kind: "pick-asset-variant", binding: cast.binding, variantId: variant.variantId, variantSha: variant.variantSha, runId: candidate.runId, artSha256: candidate.artSha256 } };
}

/** The stage as Update names it: "the look", "the cast", a place by its name. */
function updateName(stage: string, label?: string): string {
  if (stage === "film-look") return "the look";
  if (stage === "film-design-presence") return "the cast";
  if (stage === "film-design-place") return label ? `the place ${label}` : "the place";
  return `the ${(FILM_STAGE_WORDS[stage]?.name ?? stage).toLowerCase()}`;
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function laterStep(input: FilmNextStepInput, later: FilmLaterStep | null, away: (tab: ArtistStage) => boolean): FilmNextStepView | null {
  if (!later) return null;
  const step = stepOf(later.stage);
  /* APPROVE, THEN BUILD, ON THE CARD (owner, 2026-11-18: "[what] am I waiting for"): each is the board's own press, from
     any tab, and each says it costs no GPU. Neither accepts a still or voices a line. */
  const board = later.id === "approve" ? input.board : null;
  /* SKETCH FIRST (owner, 2026-12-08: "it shouldn't have let you skip the sketches"): the server refuses approval and build
     while a panel is undrawn, so the card asks for the drawings before it offers either. */
  if (board && board.panels > 0 && board.undrawn > 0 && (!board.approved || board.unbuilt > 0)) {
    const left = board.undrawn - board.drawing;
    return { phase: "start", stage: null, tab: later.stage, step, since: null, lines: [], canChange: false,
      title: left > 0 ? `Sketch the ${left === board.panels ? "" : "remaining "}${left} panel${left === 1 ? "" : "s"}` : `Sketching ${board.drawing} panel${board.drawing === 1 ? "" : "s"}`,
      body: `Every shot is drawn on the board before it is approved: the sketches are where you see the film before any still. ${board.panels - board.undrawn} of ${board.panels} drawn.`
        + (left > 0 ? " One picture on the GPU each, queued like any other." : " They land on the board as they finish."),
      primary: left > 0 && board.drawing === 0 ? { label: `Draw ${left} sketch${left === 1 ? "" : "es"} · GPU`, action: { kind: "board", verb: "sketch" } } : null };
  }
  if (board && board.panels > 0 && !board.approved) {
    return { phase: "start", stage: null, tab: later.stage, step, since: null, lines: [], canChange: false, title: "Approve the shot list",
      body: `Read its ${board.panels} shot${board.panels === 1 ? "" : "s"} on the board. Approving locks the shot list; building then turns each shot into a Shot of its own, ready for its still. Both are planning only, with no GPU.`,
      primary: { label: "Approve the board · no GPU", action: { kind: "board", verb: "approve" } } };
  }
  if (board && board.unbuilt > 0) {
    return { phase: "start", stage: null, tab: later.stage, step, since: null, lines: [], canChange: false,
      title: `Build the ${board.unbuilt === board.panels ? "" : "remaining "}${board.unbuilt} shot${board.unbuilt === 1 ? "" : "s"}`,
      body: "The board is approved. Building turns each panel into a Shot in its scene, ready for its still on Stills. Planning only, with no GPU.",
      primary: { label: `Build ${board.unbuilt} shot${board.unbuilt === 1 ? "" : "s"} · no GPU`, action: { kind: "board", verb: "build" } } };
  }
  return { phase: "planned", stage: null, tab: later.stage, step, since: null, lines: [], canChange: false, title: later.label, body: later.ask,
    primary: away(later.stage) ? { label: `Open ${step.name}`, action: { kind: "open", tab: later.stage } } : null };
}

/* ------------------------------------------------------------------ the card and the Director's panel read one step */

/** The film's next-step card on the page: what it reads besides the conversation (artist-workspace hands the panel the same). */
export interface FilmCardOnPage {
  readonly stages: readonly PlanningStageRow[] | null;
  readonly program: DirectorProgram;
  readonly tab: ArtistStage;
  /** Each planned location's angle reading, from the one shared reader (`useLocationAngleReadings`); absent while unread. */
  readonly angleReadings?: Readonly<Record<string, LocationAngleReading | null | undefined>> | null;
  /** The board's build preview as the planning table reads it (`usePlanningTable().build`): approval and built panels. */
  readonly build?: { readonly approved: boolean; readonly builtPanelIds: readonly string[] } | null;
}

/**
 * The first production step still open (approve and build while there is a board, stills, motion, the cut), for a film
 * that already has Shots: the program's own (`filmProductionStepOf`), so the card and the program's current step agree.
 */
export function filmProductionStep(program: DirectorProgram, project: Pick<Project, "storyboardBoard">): FilmLaterStep | null {
  const step = filmProductionStepOf(program.steps, project);
  return step ? { id: step.id, label: step.label, ask: step.ask, stage: step.stage } : null;
}

/**
 * The board as its build reads it, for the card: approval from the build preview the planning table reads
 * (`previewStoryboardBuild`), else the board's own record; built panels from the same preview, else the Shots' panels.
 */
export function filmBoardBuildState(project: Pick<Project, "storyboardBoard" | "shots">, build: FilmCardOnPage["build"]): FilmBoardBuildState | null {
  const board = project.storyboardBoard;
  if (!board?.panels.length) return null;
  const built = new Set(build?.builtPanelIds ?? project.shots.flatMap(shot => shot.storyboardPanelId ? [shot.storyboardPanelId] : []));
  const undrawn = storyboardUndrawnPanels(board.panels);
  return { approved: build ? build.approved : !!(board.approvedAt || board.approval), panels: board.panels.length, unbuilt: board.panels.filter(panel => !built.has(panel.id)).length,
    undrawn: undrawn.length, drawing: undrawn.filter(panel => (panel.artRunId ?? null) !== null).length };
}

/**
 * EACH FILM PLACE BY ITS NAME (owner's film, 2026-11-19: the card said "Choose a location for blossom-meadow" and
 * "stone-farmhouse · Closer, toward stone lantern"). The film's places are the chosen look's, keyed by the id every place
 * version, plan and blocking uses, and the card looked their names up among the adopted story's places only, which the
 * look need not keep ("The Road", "The Cabin"). Each place is named as the accepted look names it; a story place keeps
 * its own name where the look does not name it.
 */
export function filmPlaceNames(state: Pick<DirectorConversationSnapshot["state"], "artifacts" | "story"> | null | undefined): Record<string, string> {
  const names: Record<string, string> = Object.fromEntries((state?.story?.adoptedProposal?.content.locations ?? []).map((place) => [filmPlaceKey(place.name), place.name]));
  const look = acceptedLookPitches(state?.artifacts);
  const pitch = look?.pitches.find((row) => (row as { letter?: unknown } | null)?.letter === look.chosen) as { places?: unknown } | undefined;
  for (const place of Array.isArray(pitch?.places) ? pitch.places : []) {
    const row = place as { id?: unknown; name?: unknown } | null;
    if (row && typeof row.id === "string" && typeof row.name === "string" && row.name.trim()) names[row.id] = row.name.trim();
  }
  return names;
}

/** The title of the look the film chose. */
function chosenLookTitle(artifacts: DirectorConversationSnapshot["state"]["artifacts"] | undefined): string | null {
  const look = [...(artifacts ?? [])].filter(row => row.kind === "film.look" && row.status === "accepted").sort((a, b) => b.version - a.version)[0]?.content as { chosen?: unknown; pitches?: unknown } | undefined;
  const pitch = Array.isArray(look?.pitches) ? look.pitches.find(row => (row as { letter?: unknown } | null)?.letter === look.chosen) as { title?: unknown } | undefined : undefined;
  return typeof pitch?.title === "string" && pitch.title.trim() ? pitch.title.trim() : null;
}

/** The accepted cast's things that are not people (their names), newest accepted version. */
function acceptedThings(artifacts: DirectorConversationSnapshot["state"]["artifacts"] | undefined): string[] {
  const cast = [...(artifacts ?? [])].filter(row => row.kind === "film.design.presence" && row.status === "accepted").sort((a, b) => b.version - a.version)[0];
  const things = (cast?.content as { nonPerson?: unknown } | undefined)?.nonPerson;
  return Array.isArray(things) ? things.flatMap(thing => typeof (thing as { name?: unknown })?.name === "string" ? [(thing as { name: string }).name] : []) : [];
}

/**
 * THE CARD'S STEP, READ ONE WAY (2026-11-17). The card and the Director's panel both read it here from the same
 * conversation and stage table, so the panel can only step aside for a step the card is actually showing.
 */
export function filmCardStep(input: { readonly project: Project; readonly snapshot: DirectorConversationSnapshot | null | undefined } & FilmCardOnPage): FilmNextStepView | null {
  const { project, snapshot, stages, program, tab } = input;
  const question = snapshot?.question ?? null;
  const artifact = question ? snapshot?.state.artifacts.find(row => row.id === question.binding.artifactId) : undefined;
  if (directorFirstConversationApplies(project, { artifacts: snapshot?.state.artifacts, planningStages: stages ?? undefined })) return filmStoryStep();
  const before = artifact ? snapshot?.state.artifacts.find(row => row.kind === artifact.kind && row.key === artifact.key && row.version === artifact.version - 1) : undefined;
  return filmNextStep({ stages, question, questionContent: artifact?.content, questionFindings: artifact?.findings, targetDurationSeconds: project.targetDurationSeconds,
    questionUnchanged: !!artifact && !!before && before.contentSha === artifact.contentSha,
    lookTitle: chosenLookTitle(snapshot?.state.artifacts), lookContinuation: snapshot?.state.lookContinuation ?? null,
    tab, later: program.current ? { id: program.current.id, label: program.current.label, ask: program.current.ask, stage: program.current.stage } : null,
    built: project.shots.length > 0, production: filmProductionStep(program, project), board: filmBoardBuildState(project, input.build), cast: filmCastNeeds(snapshot?.state.artifacts, snapshot?.state.assets),
    placeNames: filmPlaceNames(snapshot?.state),
    thingNames: Object.fromEntries(acceptedThings(snapshot?.state.artifacts).map(name => [filmPlaceKey(name), name])),
    castNames: Object.fromEntries((snapshot?.state.story?.adoptedProposal?.content.characters ?? []).flatMap(person => person.libraryId ? [[person.libraryId, person.name]] : [])),
    placeWords: (snapshot?.state.artifacts ?? []).filter(row => row.kind === "film.design.place" && row.status === "accepted" && !row.stale).map(row => {
      const content = row.content as { paragraph?: unknown; facets?: unknown } | null;
      const facets = Array.isArray(content?.facets) ? content.facets : [];
      return { key: row.key, texts: [content?.paragraph, ...facets.map(facet => (facet as { paragraph?: unknown } | null)?.paragraph)].filter((text): text is string => typeof text === "string") };
    }),
    placeDesigns: filmCardPlaceDesigns(snapshot?.state.artifacts),
    placeLocations: filmPlaceLocations(snapshot?.state.artifacts),
    staleDrafts: (snapshot?.state.artifacts ?? []).filter(row => row.status === "draft" && row.stale)
      .map(row => ({ id: row.id, changed: ((row as { staleReasons?: readonly { input?: unknown }[] }).staleReasons ?? []).map(reason => typeof reason.input === "string" ? reason.input : "").filter(Boolean) })),
    placeViews: filmCardPlaceViews(snapshot, input.angleReadings) });
}

/**
 * Each accepted, current place design as the passages are read from it: its id, name, setting, furniture and doors, read
 * from the recorded version (the server validated it when it was accepted), so the card needs no planning parser.
 */
export function filmCardPlaceDesigns(artifacts: readonly { readonly kind: string; readonly status: string; readonly stale?: boolean; readonly content: unknown }[] | undefined): FilmPassagePlace[] {
  return (artifacts ?? []).filter((row) => row.kind === "film.design.place" && row.status === "accepted" && !row.stale).flatMap((row) => {
    const place = row.content as { id?: unknown; name?: unknown; setting?: unknown; furniture?: unknown; passages?: unknown } | null;
    if (!place || typeof place.id !== "string" || typeof place.name !== "string") return [];
    const passages = Array.isArray(place.passages) ? place.passages.flatMap((entry) => {
      const passage = entry as { placeId?: unknown; through?: unknown } | null;
      return passage && typeof passage.placeId === "string" && typeof passage.through === "string" ? [{ placeId: passage.placeId, through: passage.through }] : [];
    }) : [];
    return [{ id: place.id, name: place.name, ...(place.setting === "interior" || place.setting === "exterior" ? { setting: place.setting } : {}),
      furniture: Array.isArray(place.furniture) ? place.furniture.filter((thing): thing is string => typeof thing === "string") : [], ...(passages.length ? { passages } : {}) }];
  });
}

/** Each planned place's views as the card and the panel read them, named as the adopted story names the place. */
export function filmCardPlaceViews(snapshot: DirectorConversationSnapshot | null | undefined,
  readings: Readonly<Record<string, LocationAngleReading | null | undefined>> | null | undefined): FilmPlaceViewsRow[] | null {
  return filmPlaceViews({ artifacts: snapshot?.state.artifacts, readings,
    placeNames: filmPlaceNames(snapshot?.state) });
}

/**
 * NOW, IN PLAIN WORDS (owner, 2026-11-17: "why am I waiting.. what rendering? am I being asked for more
 * information?"). The film's drawings and clips that are on the GPU or queued for it, read from the asset reading
 * (each candidate's own status, each clip's, each place's options), never from a guess. `free` says the artist may
 * press the step's own button meanwhile, and is said only when that press does not wait on this work.
 */
export interface FilmNow { readonly lines: readonly string[]; readonly free: string | null }
const onGpu = (status: string) => status === "queued" || status === "rendering";
export function filmNow(step: FilmNextStepView | null, assets: DirectorAssetReading | null | undefined): FilmNow | null {
  if (!assets) return null;
  const lines: string[] = [];
  let waits = false;
  for (const variant of assets.variants ?? []) {
    const drawn = variant.candidates.filter((row) => row.runId);
    if (drawn.some((row) => onGpu(row.status))) {
      lines.push(`${drawn.some((row) => row.status === "rendering") ? "Drawing" : "Queued to draw"} ${variant.name} · ${drawn.filter((row) => row.status === "completed").length} of ${drawn.length} done`);
      /* The step that is this drawing waits for it; nothing else here does. */
      if (step?.phase === "working" && step.cast?.variant?.variantId === variant.variantId) waits = true;
    }
    const clips = variant.candidates.flatMap((row) => row.clip ? [row.clip] : []);
    if (clips.some((clip) => onGpu(clip.status))) lines.push(`${clips.some((clip) => clip.status === "rendering") ? "Bringing" : "Queued to bring"} ${variant.name} to life · ${clips.filter((clip) => clip.status === "completed").length} of ${clips.length} clip${clips.length === 1 ? "" : "s"} done`);
  }
  for (const card of assets.cards) {
    const asked = card.candidates.filter((row) => row.status !== "idle");
    if (!asked.some((row) => onGpu(row.status))) continue;
    const finished = asked.filter((row) => row.status === "completed").length, options = `${asked.length} option${asked.length === 1 ? "" : "s"}`;
    lines.push(`${asked.some((row) => row.status === "rendering") ? "Drawing" : "Queued to draw"} ${card.name} · ${finished ? `${finished} of ${options} done` : options}`);
  }
  if (!lines.length) return null;
  const press = step?.primary ? step.primary.label.split(" · ")[0] : step?.cast?.pick ? "pick one" : null;
  return { lines, free: !waits && press ? `Nothing needs you while ${lines.length === 1 ? "this runs" : "these run"} — you can ${press.charAt(0).toLowerCase()}${press.slice(1)} now.` : null };
}

/**
 * THE CAST REVIEW ON HOLD (owner, 2026-11-17, on "Film cast · your review · Request changes": "do I click that... do
 * I need to?"). While the accepted look's chosen pitch has an open need the server refuses every cast Run (the
 * cast-need guard), so a cast draft written before it can only wait: one calm line and no question. Null once the
 * look carries everyone, when the cast review reads as before.
 */
export function filmCastHoldLine(cast: FilmCastNeeds | null): string | null {
  if (!cast?.needs.length) return null;
  const variants = cast.assets?.variants ?? [];
  const names = cast.needs.map((need) => variants.find((row) => row.needIndex === need.index)?.name ?? `“${need.needs}”`);
  return `Film cast · on hold until ${listed(names)} ${names.length === 1 ? "is" : "are"} in ${cast.letter ? `look ${cast.letter}` : "the look"}. Nothing to do here.`;
}

/** The accepted look's chosen pitch as recorded (for its own preview picture), and another of its pitches that is photographic. */
export function filmChosenPitch(artifacts: FilmLookArtifacts): { readonly letter: string; readonly pitch: unknown; readonly photographic: string | null } | null {
  const look = acceptedLookPitches(artifacts);
  const letterOf = (row: unknown) => !!row && typeof row === "object" && typeof (row as { letter?: unknown }).letter === "string" ? (row as { letter: string }).letter : null;
  const familyOf = (row: unknown) => (row as { medium?: { family?: unknown } } | null)?.medium?.family;
  const pitch = look?.pitches.find((row) => letterOf(row) === look.chosen);
  if (!look || !pitch) return null;
  const photographic = look.pitches.find((row) => letterOf(row) !== look.chosen && familyOf(row) === "photographic");
  return { letter: look.chosen, pitch, photographic: photographic ? letterOf(photographic) : null };
}

/**
 * WHAT THE LOOK MEANS, BEFORE ANYTHING IS DRAWN (owner, 2026-11-17: "I dont even know what … am I doing").
 * Her photographs cannot play in a drawn look, so she is redrawn in it. When another look of the same set is
 * photographic, that is the way to have her as she is: a choice of look, made on the Look tab, never here.
 */
export function filmLookMeaning(variant: DirectorAssetVariantReading, photographic: string | null): { readonly said: string; readonly instead: { readonly letter: string; readonly words: string } | null } {
  const g = pronouns(variant.castForm.pronoun), is = verb(g.subject);
  return { said: `Look ${variant.letter} is ${variant.family}, so ${variant.sourceName} is redrawn in its style.`,
    instead: photographic && photographic !== variant.letter && variant.family !== "photographic"
      ? { letter: photographic, words: `Want ${g.object} as ${g.subject} ${is}? Look ${photographic} is photographic.` } : null };
}

/** What the candidates are, said once beside them. Their words end "The background is plain and even." (cast-variant.ts). */
export function filmCastCandidatesNote(variant: DirectorAssetVariantReading): string {
  const g = pronouns(variant.castForm.pronoun);
  return `Reference pictures on a plain background, so the film can hold ${g.possessive} face. In the film's shots ${g.subject} ${verb(g.subject)} in look ${variant.letter}'s world.`;
}
