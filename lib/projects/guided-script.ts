/**
 * THE GUIDED FACE'S SCRIPT (#118): what the Director says at each stage, what
 * it asks for, which one thing the table shows, and which picks it offers.
 *
 * THE ORDER IS THE REFERENCE PRODUCT'S, in the owner's words on 2026-09-02:
 * "input + template + format → analyze audio → style → brief lock → refs
 * lock → shot list lock → storyboard stills → animate shots → timeline
 * polish → export", with the rule of thumb "talk and plan for free →
 * analysis and refs cheap → storyboard and video expensive". So the song
 * comes first, the style is chosen from cards before the brief, the brief
 * is the gate, the references follow it, and the expensive images come
 * only after the shot list is locked.
 *
 * SCRIPTED, NOT AGENTIC, by decision. The stages, the questions and the gates
 * are this fixed machine; the brain writes only the creative content it
 * already writes elsewhere. A script never skips a gate.
 *
 * DERIVED, NEVER STORED. Every "done" reads an artifact -- the song, the
 * board's contract, the brief, the library, the panels, the shots -- so the
 * face is right at any point of any project, including one built in the
 * workshop, and deleting a panel walks it backwards without a flag.
 *
 * Craft words only. Nothing here names a model to the artist (#108).
 */

import { projectBibleSource, projectBibleView } from "@/lib/projects/project-bible";
import { storyboardChosenDirection } from "@/lib/projects/directions";
import { characterIdentityBound, characterManagedReferenceFullFigureWait } from "./character-source";
import { CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS, characterManagedReferenceEngine, characterManagedReferenceRecipeForTarget, type CharacterManagedReferenceEngine } from "./character-managed-reference-recipe";
import { projectTargetDurationSeconds } from "./project-song";
import { STORYBOARD_MONOCHROME_MEDIA, storyboardHueWordsIn, storyboardNegationWordsIn, storyboardStyleContractIsEmpty } from "./storyboard-style-contract";
import { storyboardBoardSketchMedium, storyboardConceptIsWorld, storyboardPanelIsDerivedLanding } from "./storyboard-board-types";
import { CAST_POLICY_LIMIT, projectCastPolicy } from "./cast-policy";
import { planStoryboardShots, staleStoryboardShots } from "./storyboard-shot-plan";
import { renderVerbTargets, shotKeyframeLane, stillQueueReady } from "./render-queue-order";
import { PROJECT_CUT_WORDS, projectCutState } from "./project-cut-state";
import type { Character, Project } from "./types";

export type GuidedStageId =
  | "song"
  | "style"
  | "brief"
  | "refs"
  | "shots"
  | "approve"
  | "stills"
  | "motion"
  | "cut";

/** The ONE thing the table shows for a stage. */
export type GuidedTable =
  | "song"
  | "style"
  | "brief"
  | "refs"
  | "board"
  | "approve"
  | "keyframes"
  | "animate"
  | "cut";

/** What pressing the stage's button costs, said before the button (#108). */
export type GuidedCost = "none" | "seconds" | "minutes" | "long";

/**
 * WHAT THE ARTIST'S WORDS DO at a stage. The input is always there; what
 * typing does is fixed by the stage, and the placeholder says it:
 *
 *   style       the words describe a style ("cyberpunk", "90s vintage") and the Director picks library cards for them
 *   setup       the words go to the Director, who proposes the piece's fields as a card
 *   board       the words steer the board the Director writes from the brief
 *   sketch      the words ask for the drawing ("sketch them", "draw the rest") and the Director runs the sketch pass; anything else is a note
 *   note        the words are answered with the stage's ask; the work is on the table
 */
export type GuidedReplyAction = "style" | "setup" | "board" | "sketch" | "note";

/**
 * DO THE WORDS ASK FOR THE DRAWING? The owner, 2026-09-02: "I should be able
 * to tell the AI director to sketch them." A verb of drawing, not negated:
 * "sketch them", "draw the 12", "yeah draw them now". "The drawing looks
 * wrong" and "don't draw yet" are notes. Fixed words, no brain: what typing
 * does at a stage is the script's, and a request to spend the GPU must be
 * readable by the artist without a model between them and it.
 */
export function guidedSketchRequest(text: string): boolean {
  const words = text.trim();
  if (!/\b(sketch|draw|render)\b/i.test(words)) return false;
  return !/\b(don'?t|do not|never|stop|wait|later|not yet)\b/i.test(words);
}

/** A PICK the Director offers in its turn: a chip. Static per stage; the cards are the table's. */
export interface GuidedOption {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
}

export interface GuidedStage {
  readonly id: GuidedStageId;
  /** The chip on the spine. */
  readonly label: string;
  readonly done: boolean;
  /** Progress inside the stage, when it has a count. */
  readonly of: { readonly done: number; readonly total: number } | null;
  /** The Director's lines for this stage, in order, as it stands now. */
  readonly say: readonly string[];
  /** The one thing being asked of the artist. */
  readonly ask: string;
  /** One line said once the stage is done, in the conversation's history. */
  readonly did: string;
  readonly table: GuidedTable;
  readonly cost: GuidedCost;
  /** The input's placeholder: what typing does here. Always present. */
  readonly replyPlaceholder: string;
  readonly replyAction: GuidedReplyAction;
  /** The picks the Director offers at this stage, as it stands now. */
  readonly options: readonly GuidedOption[];
}

export interface GuidedState {
  readonly stages: readonly GuidedStage[];
  readonly current: GuidedStageId | null;
  readonly complete: boolean;
  readonly done: number;
  readonly total: number;
}

export const GUIDED_STAGE_ORDER: readonly GuidedStageId[] = Object.freeze([
  "song", "style", "brief", "refs", "shots", "approve", "stills", "motion", "cut",
]);

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** Describe the same sources the still admission selects, including handmade and mixed projects. */
function stillSourceLines(project: Project): string[] {
  const lanes = project.shots.filter((shot) => !shot.keyframe).map((shot) => shotKeyframeLane(project, shot));
  const ready = lanes.filter(lane => lane === "keyframe-artist").length;
  const blocked = lanes.filter(lane => lane === null).length;
  return [
    ...(ready ? [`${plural(ready, "still uses", "stills use")} the artist's reviewed instruction and explicitly chosen references.`] : []),
    ...(blocked ? [`${plural(blocked, "shot needs", "shots need")} direction review in Still before rendering.`] : []),
  ];
}

/** The opening sentence of a block, for the Director to quote; the whole block is on the table. */
/**
 * THE DP READS THE SHOTS (2026-09-02): a chip wherever the shot list exists,
 * drawn or not, because a motion line or a camera can change without staling
 * a sketch -- the sketch composer never sees either.
 */
const DP_READ: GuidedOption = {
  id: "dp:read",
  label: "Have the DP read the shots",
  hint: "Rewrites a weak motion line or a repeated camera, panel by panel; the picture words stay. Seconds on the local brain.",
};

/**
 * THE REVISER (#128 step 4, 2026-09-04): offered only when it has work, on a
 * monochrome board with a hue in a panel's picture words. Measured: on the
 * pencil medium a hue word in the text is the largest single pull away from
 * the drawing, and the writer names one anyway. A colour board never sees
 * the chip; there the hue renders.
 */
function huesRevise(count: number): GuidedOption {
  return {
    id: "hues:revise",
    label: `Take the colour out of ${count === 1 ? "one panel's" : `${count} panels'`} words`,
    hint: "This board's sketches are drawn without colour, and a colour word in the picture words pulls a sketch toward a different medium. The reviser rewrites those words without it, checked by code, one retake per panel. Seconds on the local brain.",
  };
}

/**
 * THE NEGATION RETAKE (MEASURED_REFERENCE §8bb, 2026-09-21): offered only when
 * it has work, and unlike the hue chip it applies to EVERY board, because a
 * negation is not a medium question.
 *
 * Measured on one real brief driven end to end: all SIX bound shot prompts said
 * what was NOT there, 18 advisory hits, and putting the rule into all seven
 * brain prompts that write such text only took it to 12. On this stack that
 * costs pictures — at cfg 1 there is no negative channel and the template's
 * negative node is dead by render, so "no shadow" draws a shadow.
 *
 * Counted across BOTH bound fields and the board's own look, because the look
 * is the amplifier: one negation there composes into every shot.
 */
function negationsRevise(fields: number, styleFields: number): GuidedOption {
  const what = styleFields > 0
    ? `${fields === 0 ? "the look" : `${fields === 1 ? "one field" : `${fields} fields`} and the look`}`
    : fields === 1 ? "one field" : `${fields} fields`;
  return {
    id: "negations:revise",
    label: `Say what IS there in ${what}`,
    hint: "These words say what is not in the picture, and this model reads a negative as the thing itself: \"no shadow\" draws a shadow. The reviser rewrites them positively, checked by the same finder that found them, one retake per miss. It proposes; you accept each one. Seconds on the local brain.",
  };
}

function firstSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "the world as written on the board.";
  const stop = trimmed.indexOf(". ");
  return stop > 0 ? trimmed.slice(0, stop + 1) : trimmed;
}

/** What the server knows and the project does not, read by `guidedState`. */
export interface GuidedView {
  /**
   * WHAT THE SERVER KNOWS AND THE PROJECT DOES NOT: which sketches no longer
   * match their panel. A sketch drawn before the look was locked is art on
   * the panel and still not the piece's; counting it as drawn would say the
   * shot list is done in a world it was never drawn in. The board route
   * reports the set; the face passes it here.
   */
  readonly staleSketchPanelIds?: readonly string[];
  /**
   * WHICH MACHINE'S MANAGED-VIEW LANE THE TURNAROUND OFFER IS FOR (2026-09-28):
   * the engine the server that rendered the page draws with
   * (`hostCharacterManagedReferenceEngine`). Required of every product caller,
   * because the answer differs: the 5090's Qwen Full Body is drawn from the
   * headshot, the DGX Spark's klein one only from a full-body picture. A caller
   * that omits the whole view (tests) reads the 5090's.
   */
  readonly managedReferenceEngine: CharacterManagedReferenceEngine;
}

export function guidedState(
  project: Project,
  characters: readonly Character[],
  view: GuidedView,
): GuidedState {
  const managedReferenceEngine = view?.managedReferenceEngine ?? "qwen-image-edit";
  const board = project.storyboardBoard ?? null;
  const panels = board?.panels ?? [];
  /* A derived landing is never sketched (`storyboardPanelIsDerivedLanding`): the drawn count is of the panels that are. */
  const drawable = panels.filter((panel) => !storyboardPanelIsDerivedLanding(panel));
  const stale = new Set(view?.staleSketchPanelIds ?? []);
  const staleCount = drawable.filter((panel) => panel.art && stale.has(panel.id)).length;
  const sketched = drawable.filter((panel) => panel.art && !stale.has(panel.id)).length;
  /* The reviser's work, counted the way the generate notes count it: a hue in the words of a monochrome board. */
  const hued = board && STORYBOARD_MONOCHROME_MEDIA.has(storyboardBoardSketchMedium(board))
    ? panels.filter((panel) => storyboardHueWordsIn(panel.sketchPrompt).length > 0).length
    : 0;
  /*
   * The negation retake's work: every BOUND panel field that says what is not
   * there, plus the board's own look. Both fields are counted because both are
   * bound and they reach different lanes, and the look is counted because one
   * negation there reaches every shot (§8bb).
   */
  const negatingFields = panels.reduce((count, panel) => count
    + (storyboardNegationWordsIn(panel.sketchPrompt ?? "").length > 0 ? 1 : 0)
    + (storyboardNegationWordsIn(panel.motion ?? "").length > 0 ? 1 : 0), 0);
  const negatingStyleFields = (["world", "staging", "light", "filmLook"] as const)
    .filter((field) => storyboardNegationWordsIn(board?.styleContract?.[field] ?? "").length > 0).length;
  const negations = negatingFields + negatingStyleFields;
  const shots = project.shots;
  const keyed = shots.filter((shot) => shot.keyframe).length;
  /* What the stills verb can queue now; a still not yet reviewed is refused by the server (`stillQueueReady`). */
  const stillsReady = renderVerbTargets(project, "keyframes").filter((shot) => stillQueueReady(project, shot)).length;
  const animated = shots.filter((shot) => shot.clip).length;
  const kept = shots.filter((shot) => shot.status === "approved").length;
  const cut = projectCutState(project);
  /* The cut step is done when the earlier master is kept or the artist marked an approved Editor master as the film. */
  const cutKept = cut === "kept" || cut === "complete";
  const uncast = project.castPolicy === "none";
  const castable = characters.filter((character) => characterIdentityBound(character));
  /*
   * THE TURNAROUND (owner, 2026-09-04): "the AI Director should also let the
   * user know this once the char draft is approved." A character made official
   * from a proof has a headshot and nothing else, and the Director says what is
   * missing and offers to make it.
   *
   * NARROWED TO THE FULL BODY 2026-09-21, on renders (§8ba). The original
   * reasoning was that "a still drawn from a headshot alone has nothing to draw
   * a profile or a back from". MEASURED FALSE: the front reference draws a
   * correct profile, and draws it with more of the face intact.
   *
   * Two seeds at the shipped 1920x1088, the only variable being which picture is
   * bound as the character's one reference:
   *
   *   seed 70707    front .4198 (128px)   side .2935 (112px)
   *   seed 424242   front .2847 ( 65px)   side .1732 ( 50px)
   *
   * A still binds exactly ONE view per character — both parsers reject a
   * duplicate characterId — so a Side is never an addition, only a worse
   * alternative to the front.
   *
   * An earlier version of this comment claimed the Side reference also dragged
   * the framing to full body. That was measured in PORTRAIT (1216x1632, a
   * reference-sheet canvas, not a shot) and it did not survive 16:9: both arms
   * obey "waist up" on one seed and both ignore it on the other. The framing
   * follows the seed. Do not cite it.
   *
   * The Full Body stays: it is the wardrobe authority, the Source Artifact the
   * turn lane requires (§8ay), and what the Ingredients sheet composites. The
   * Side and the Back are no longer chased. The lane still works and is reachable
   * in the studio for anyone who deliberately wants one.
   */
  /* A character made from a full-body pick (#169) is sourced from its front: its Headshot is made after the Full Body and confirmed before the turns. */
  /*
   * ON THE DGX SPARK THE FULL BODY IS A KLEIN TURN OF A FULL-BODY PICTURE
   * (2026-09-28, review of the klein swim lane). From a headshot klein invents
   * the body (§8e, §8cg), so the turnaround server leaves a headshot-only
   * character's Full Body "waiting: upload…" and the chip below could do
   * nothing else. There the step says to upload the picture instead of
   * offering the chip; the 5090's Qwen Full Body is drawn from the headshot and
   * keeps it.
   */
  const bodyTurn = characterManagedReferenceRecipeForTarget("body", managedReferenceEngine);
  const bodyTurnEngine = bodyTurn ? CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS[characterManagedReferenceEngine(bodyTurn)] : "";
  const turnaroundGaps = castable
    .map((character) => {
      const fromFront = character.sourceArtifact?.selectedFrom?.view === "front";
      const views = fromFront ? (["body", "headshot"] as const) : (["body"] as const);
      const missing = views.filter((view) => { const ref = character.views?.[view]; return !ref || !ref.filename; });
      const uploadFirst = missing.includes("body") && !!bodyTurn && characterManagedReferenceFullFigureWait(bodyTurn, character) !== null;
      return { character, fromFront, missing, uploadFirst };
    })
    .filter((entry) => entry.missing.length > 0 || (entry.fromFront && Boolean(entry.character.views?.headshot)));
  const viewLabel = (view: "body" | "headshot" | "side" | "back") => ({ body: "Front Full-Body", headshot: "Headshot", side: "Side", back: "Back" })[view];
  const brief = (project.brief ?? "").trim();
  /* The treatment card (2026-09-02): read from the treatment, else the brief; written before the shot list. */
  const card = board?.treatmentCard ?? null;
  const treatment = (project.treatment ?? "").trim();
  const cardWords = treatment || brief;
  /* The casting cards (#130): people and places the Director proposed under the locked look. */
  const casting = board?.casting ?? [];
  const castingPeople = casting.filter((entry) => entry.kind === "character" && entry.status !== "dropped");
  const castingPlaces = casting.filter((entry) => entry.kind === "place" && entry.status !== "dropped");

  const songDone = projectTargetDurationSeconds(project) !== null;
  const silent = project.kind === "visual";
  const styleDone = Boolean(board?.styleContract) && !storyboardStyleContractIsEmpty(board!.styleContract!);
  const bibleView = projectBibleView(projectBibleSource(project), project.bible);
  const directions = board?.directions ?? null;
  const chosenDirection = storyboardChosenDirection(board);
  const frameDrawn = (conceptId: string | null) => Boolean(conceptId && (board?.concepts ?? []).some((concept) => concept.id === conceptId && concept.art));
  const directionFramesDrawn = (directions?.options ?? []).reduce((n, option) => n + option.frames.filter((frame) => frameDrawn(frame.conceptId)).length, 0);
  /* A direction frame, a casting proof or a pitch proof is not a world. */
  const worlds = (board?.concepts ?? []).filter(storyboardConceptIsWorld);
  const worldsDrawn = worlds.filter((concept) => concept.art).length;
  const briefDone = brief.length > 0;
  /*
   * THE PEOPLE THIS PIECE NEEDS, NOT JUST THE LIBRARY (2026-09-14). This read
   * "any identity-bound character anywhere", so a library holding Bandwidth
   * marked a two-being piece's references done with the other being never
   * made. Once the Director has proposed the people the piece names, the step
   * waits for every one of them to be official with a confirmed source. Before
   * any proposal the library answer stands, as it always has, and the step
   * says plainly that it has not checked who the piece needs.
   */
  const castingPossible = styleDone && cardWords.length > 0;
  const officialPeople = castingPeople.filter((entry) => entry.officialId !== null && castable.some((character) => character.id === entry.officialId));
  const missingPeople = castingPeople.filter((entry) => !officialPeople.includes(entry));
  const refsDone = uncast || (castingPeople.length > 0 ? missingPeople.length === 0 : castable.length > 0);
  const shotsDone = drawable.length > 0 && sketched === drawable.length;
  const approved = Boolean(board?.approvedAt);
  const approveDone = approved && shots.length > 0;
  /*
   * BUILT SHOTS THAT NO LONGER FOLLOW THEIR PANEL: the same plan the build
   * runs, compared to what the shots carry. A look locked after the build,
   * or a camera changed on a panel, shows up here, and the Director offers
   * the refresh before the stills are spent on the old words.
   */
  const staleShots = board && shots.length > 0
    ? staleStoryboardShots(shots, planStoryboardShots({
      board,
      characters: characters.map((character) => ({ id: character.id, name: character.name })),
      castLimit: CAST_POLICY_LIMIT[projectCastPolicy(project)],
      /* The order the shots render in, as the refresh reads it: a bridge lands on the next shot by index. */
      shots,
    }))
    : [];
  const refreshOption: GuidedOption[] = staleShots.length > 0
    ? [{
      id: "shots:refresh",
      label: `Refresh ${plural(staleShots.length, "shot", "shots")} from the board`,
      hint: staleShots.some(({ shot }) => shot.film)
        ? "Restores the recorded Film instructions, frame timing, ordered cast and seed. Keeps pictures and recordings already made."
        : "The look or a camera changed after the build; the shots' words are the old ones. Free.",
    }]
    : [];
  const staleLine = staleShots.length > 0
    ? staleShots.some(({ shot }) => shot.film)
      ? "The Film shots differ from the accepted board. Refresh restores its recorded instructions, frame timing, ordered cast and seed; existing media stays."
      : `${plural(staleShots.length, "shot was", "shots were")} built before the look or a camera changed, so ${staleShots.length === 1 ? "its words are" : "their words are"} the old ones. Refresh them first, and the pictures are made in the world that stands.`
    : null;

  const stages: GuidedStage[] = [
    {
      id: "song",
      /* VIDEO TYPE, not Song (owner, 2026-09-03): the first answer is what this is -- a music video timed to a song, or a visual piece with a set length. The song is the length's source, not the step. */
      label: "Video type",
      done: songDone,
      of: null,
      say: songDone
        ? [
          silent
            ? `A visual piece, ${Math.round(projectTargetDurationSeconds(project) ?? 0)} seconds. Every shot is timed against that length; a song can be laid under the cut later.`
            : project.song
              ? `A music video to ${project.song.name}. Its length is the piece's length; every shot is timed against it.`
              : "A music video. The length is set; attach the song when you have it and the timing follows it.",
        ]
        : [
          "First, what this is: a music video, timed to a song, or a visual piece with a length of its own. Everything after is timed against that.",
          silent
            ? "It is a visual piece. Set the seconds on the table, and do not change them once the board is timed."
            : "It is a music video. Attach the song and I take its length; no song yet, set the minutes by hand and attach it later.",
        ],
      ask: songDone ? "Change the type or the length?" : silent ? "Set the length." : "Attach the song, or set a length.",
      did: silent ? "A visual piece; the length is set." : project.song ? `A music video: ${project.song.name}.` : "A music video; the length is set.",
      table: "song",
      cost: "none",
      replyPlaceholder: "A note about the type or the song; the length is on the table.",
      replyAction: "note",
      options: silent
        ? [{ id: "kind:music-video", label: "It is a music video", hint: "Timed to a song; attach it and its length is the piece's" }]
        : [{ id: "kind:visual", label: "It is a visual piece", hint: "No song drives it; set a length and lay music under the cut later" }],
    },
    {
      /*
       * DIRECTION A / B / C (#167, owner 2026-09-15): "the option a option b
       * option c design decision before anything else gets generated, so that
       * drives everything else." The Director reads the whole manifest first
       * (#166), then writes three whole directions; choosing one writes the look
       * and the card. A look locked by hand still counts, as it always has.
       */
      id: "style",
      label: "Direction",
      done: styleDone,
      of: !styleDone && bibleView.total > 0 && !bibleView.complete ? { done: bibleView.read, total: bibleView.total } : null,
      say: styleDone
        ? chosenDirection
          ? [
            `Direction ${chosenDirection.letter} is chosen, ${chosenDirection.title}: ${chosenDirection.logline}`,
            "Its world is the look and its palette, arc and key frames are the card now; every person, sketch and still is made inside it. Write three new directions to change your mind.",
          ]
          : [
            `The look is ${board?.styleConfirmedCandidate ?? "set"}: ${firstSentence(board?.styleContract?.world ?? "")}`,
            "It was locked by hand. Every sketch and every still is made in it. Write three directions if you want the Director's options instead.",
          ]
        : bibleView.total === 0
          ? ["First the words: write the brief or paste the treatment. I read all of it before I design anything."]
          : !bibleView.complete
            ? [`I have read ${bibleView.read} of ${bibleView.total} sections of your manifest. I read all of it before I design a direction, so nothing in it is missed.`]
            : !directions
              ? [
                "Everything is read. Now three whole directions, A, B and C: how the piece is told, its world, its palette, its emotion arc and four key frames each.",
                "You choose one before anything else is generated: the people, the board and every picture are made inside it.",
              ]
              : [
                `Three directions are on the table: ${directions.options.map((option) => `${option.letter}, ${option.title} (${option.structure.name})`).join("; ")}.`,
                `${plural(directionFramesDrawn, "key frame is", "key frames are")} drawn of ${directions.options.length * 4}. Draw the frames to see them, then choose one; nothing else is generated until you do.`,
              ],
      ask: styleDone
        ? "Change the direction?"
        : bibleView.total === 0
          ? "Write the brief first."
          : !bibleView.complete
            ? "Read the manifest."
            : !directions
              ? "Write the three directions."
              : "Choose A, B or C.",
      did: chosenDirection ? `Direction ${chosenDirection.letter}: ${chosenDirection.title}.` : board?.styleConfirmedCandidate ? `Style: ${board.styleConfirmedCandidate}.` : "The style is locked.",
      table: "style",
      cost: "none",
      replyPlaceholder: "A note for the directions: what to keep, what to change, or two to combine.",
      replyAction: "style",
      options: [
        ...(bibleView.total > 0 && !bibleView.complete
          ? [{ id: "bible:read", label: bibleView.read === 0 ? "Read the manifest" : "Read the rest", hint: "Every section on the local brain, one at a time, quoted in your words. Seconds to a minute a section." }]
          : []),
        ...(bibleView.complete
          ? [{ id: "directions:write", label: directions ? "Write three new directions" : "Write the three directions", hint: "From the whole manifest, on the local brain: a few minutes. Nothing is drawn and nothing is locked." }]
          : []),
        ...(directions && !directions.chosenOptionId
          ? directions.options.flatMap((option) => [
            ...(option.frames.some((frame) => !frameDrawn(frame.conceptId))
              ? [{ id: `directions:draw:${option.id}`, label: `Draw ${option.letter}'s four key frames`, hint: "Four pictures on the concept lane from the option's own words, one Run each." }]
              : []),
            { id: `directions:choose:${option.id}`, label: `Choose ${option.letter}: ${option.title}`, hint: option.logline },
          ])
          : []),
      ],
    },
    {
      id: "brief",
      label: "Brief",
      done: briefDone,
      of: null,
      say: briefDone
        ? ["The brief is written. It is the gate everything else is built from; argue with it now, not after the board."]
        : [
          "Now the brief: what the piece is, who is in it, where it happens, how it moves, what the song does to the picture.",
          "Tell me in your own words. I read it back as a card with the fields filled, and you correct me until it is right. Most waste later comes from a brief that was let through too fast.",
        ],
      ask: briefDone ? "Change anything, or say who is in it." : "Write the piece in your own words.",
      did: `The brief is written${uncast ? "; nobody appears" : ""}.`,
      table: "brief",
      cost: "none",
      replyPlaceholder: briefDone
        ? "Change anything about the piece."
        : "Tell me the piece: what it is, who is in it, where, how it moves, what the song does to it.",
      replyAction: "setup",
      options: [
        ...(briefDone ? [{ id: "setup:propose", label: "Read it back to me", hint: "The Director reads the brief and proposes the fields" }] : []),
        ...(uncast
          ? [{ id: "cast:single", label: "Someone does appear", hint: "One person carried through the piece" }]
          : [
            { id: "cast:none", label: "Nobody appears", hint: "Places, weather and light; no person in any shot" },
            { id: "cast:single", label: "One person", hint: "One identity, held across every shot" },
            { id: "cast:ensemble", label: "Two together", hint: "Two people in frame" },
          ]),
      ],
    },
    {
      id: "refs",
      label: "References",
      done: refsDone,
      of: uncast
        ? null
        : castingPeople.length > 0
          ? { done: officialPeople.length, total: castingPeople.length }
          : { done: castable.length, total: Math.max(characters.length, 1) },
      say: [
        ...(casting.length > 0
          ? [`On References: ${castingPeople.length === 0 ? "no people" : plural(castingPeople.length, "person", "people")} and ${plural(castingPlaces.length, "place", "places")}, designed inside the look you chose. Tell me what each new one should be, draw three candidates, and use the one you like; a record from your library comes with my read of whether it fits.`]
          : styleDone && cardWords
            ? ["Before the people are made, I can read the manifest and propose each person it names and each place it needs, designed inside the direction you chose."]
            : []),
        ...(refsDone
          ? [uncast
            ? "Nobody appears, so there are no people to reference. Places come from the words on each panel."
            : castingPeople.length > 0
              ? `Everyone the piece names is official: ${officialPeople.map((entry) => entry.name).join(" and ")}, with a confirmed source image each.`
              : `${plural(castable.length, "person is", "people are")} ready to be cast, with a confirmed source image each.`]
          : []),
        ...(!refsDone && missingPeople.length > 0
          ? [`Not made yet: ${missingPeople.map((entry) => entry.name).join(", ")}. Each needs an official record with a confirmed source image before the stills can hold that face.`]
          : []),
        ...(castingPossible && castingPeople.length === 0 && castable.length > 0 && !uncast
          ? [`That count is the library, not this piece: I have not read who the treatment names. Propose the people and places, and I will check nobody is missing.`]
          : []),
        ...turnaroundGaps.map(({ character, missing, fromFront, uploadFirst }) =>
          uploadFirst
            ? `${character.name} has no Full Body yet. On this machine ${bodyTurnEngine} draws one only from a full-body picture, never from the headshot, so upload ${character.name}'s Front Full-Body picture in the studio. A still does not need one: a profile draws correctly from the front reference (§8ba).`
            : fromFront
            ? missing.length === 0 || (missing[0] !== "body" && missing[0] !== "headshot")
              ? `${character.name} was made from the full-body pick. Confirm the adopted Headshot as the identity source in the studio${missing.length > 0 ? `, then I make the ${missing.map(viewLabel).join(" and ")}` : ""}.`
              : `${character.name} was made from the full-body pick; the views are not made yet: ${missing.map(viewLabel).join(", ")}. The Full Body is re-drawn from the pick first, then the Headshot from it, which you confirm as the identity source. One view per word; you review each in the studio.`
            : `${character.name} has no Full Body yet. It is the wardrobe authority the reference sheet composites, and the source a turnaround would need. A still does not need one: a profile draws correctly from the front reference, and binding a Side view instead costs the framing and half the face (§8ba).`),
        ...(refsDone
          ? []
          : [
            "The references: the people in the piece, with one confirmed source image each, so every shot holds the same face.",
            "They are made in the character studio. Or tell me nobody appears, and we skip it.",
          ]),
      ],
      ask: refsDone ? "Anyone else?" : "Bring a character in, or say nobody appears.",
      did: uncast ? "No people to reference." : `References: ${plural(castingPeople.length > 0 ? officialPeople.length : castable.length, "person", "people")} ready.`,
      table: "refs",
      cost: "none",
      replyPlaceholder: "A note about who is in it; the studio is on the table.",
      replyAction: "note",
      options: [
        ...(styleDone && cardWords
          ? [{
            id: "casting:propose",
            label: casting.length > 0 ? "Propose the people and places again" : "Propose the people and places",
            hint: uncast
              ? "Nobody appears, so places only: each one the piece needs, designed inside the locked look. Seconds on the local brain."
              : "Each person the piece names and each place it needs, designed inside the locked look. Seconds on the local brain.",
          }]
          : []),
        ...(uncast
          ? [{ id: "cast:single", label: "Someone does appear", hint: "One person carried through the piece" }]
          : [{ id: "cast:none", label: "Nobody appears", hint: "Places, weather and light; no person in any shot" }]),
        ...turnaroundGaps.filter(({ missing, uploadFirst }) => missing.length > 0 && !uploadFirst).map(({ character, missing }) => ({
          id: `turnaround:make:${character.id}`,
          label: `Make ${character.name}'s turnaround (${missing.map(viewLabel).join(", ")})`,
          hint: "Each view is an image edit of the character's own picture through the studio's own lifecycle (Qwen-Image-Edit on the RTX 5090, FLUX.2 klein on the DGX Spark), a few minutes on the GPU; it is the model's guess at an angle the picture does not show, and you review each one in the studio before it counts. Side and Back are not offered here: a still binds one view per character, and a profile draws better from the front (§8ba).",
        })),
      ],
    },
    {
      id: "shots",
      label: "Shots",
      done: shotsDone,
      of: drawable.length > 0 ? { done: sketched, total: drawable.length } : null,
      say: shotsDone
        ? [`The shot list is written and every one of the ${plural(drawable.length, "panel", "panels")} is drawn. Read the sheet.`]
        : panels.length === 0
          ? card
            ? [
              `The card is on the table. ${card.logline}`,
              `${card.arc.length} movements, four key frames, ${card.palette.length} colours with their roles. The scenes are written from the arc in order, and each key frame lands in the scene that owns it.`,
              "Pick a size and I write the shot list from the card; then we draw every panel, a few seconds each, so you can feel the cut before anything expensive.",
            ]
            : cardWords
              ? [
                "Before the shot list, I read the treatment back as a card: a logline, the four frames the piece hangs on, the emotional arc by movement, and the palette with what each colour is for.",
                "Say the word and I write it; argue with it in the workshop if the reading is wrong. Then pick a size and the scenes are written from the card, not from the treatment's one strongest image.",
              ]
              : [
                "Now the shot list. I write the scenes and the shots from the brief: a beat, a camera move and a motion line each, timed to the song.",
                "Pick a size and I write it; then we draw every panel, a few seconds each, so you can feel the cut before anything expensive.",
              ]
          : [
            `${sketched} of ${drawable.length} panels are drawn${staleCount > 0 ? `, and ${plural(staleCount, "was", "were")} drawn before the look changed, so ${staleCount === 1 ? "it is" : "they are"} redrawn with the rest` : ""}.`,
            `Say "sketch them" and I draw every one${board?.styleConfirmedCandidate ? ` in ${board.styleConfirmedCandidate}` : ""}, each from its own beat and the world's design; then read the sheet. Edit any panel in the workshop if a beat is wrong; timing fixed here is free, later it is not.`,
          ],
      ask: panels.length === 0 ? (card || !cardWords ? "Write the shot list." : "Read the treatment back as a card, then write the shot list.") : shotsDone ? "Read the sheet." : "Draw every panel.",
      did: `The shot list: ${plural(panels.length, "panel", "panels")}, all drawn.`,
      table: "board",
      cost: panels.length === 0 ? "seconds" : "minutes",
      replyPlaceholder: panels.length === 0
        ? "Anything the shot list should know that the brief does not say? Then pick a size."
        : shotsDone
          ? "A note on the shots; the sheet is on the table."
          : "Say \"sketch them\" and I draw every panel; anything else is a note.",
      replyAction: panels.length === 0 ? "board" : shotsDone ? "note" : "sketch",
      options: panels.length === 0
        ? [
          ...(cardWords && !card
            ? [{ id: "card:write", label: "Read it back as a card", hint: "Logline, four key frames, the arc by movement, the palette with roles; seconds on the local brain" }]
            : cardWords && card
              ? [{ id: "card:write", label: "Read it again", hint: "A fresh reading replaces the card on the table" }]
              : []),
          { id: "board:3x3", label: "Write it: 3 scenes × 3", hint: "Nine panels, one page" },
          { id: "board:3x4", label: "3 scenes × 4", hint: "Twelve panels" },
          { id: "board:4x5", label: "4 scenes × 5", hint: "Twenty panels" },
        ]
        : shotsDone
          ? [DP_READ, ...(hued > 0 ? [huesRevise(hued)] : []), ...(negations > 0 ? [negationsRevise(negatingFields, negatingStyleFields)] : [])]
          : [{
            id: "sketch:all",
            label: sketched === 0 ? `Draw every panel (${drawable.length})` : `Draw the rest (${drawable.length - sketched})`,
            hint: "A few seconds each; the first pays the load. Stop any time and what is drawn stays.",
          }, DP_READ, ...(hued > 0 ? [huesRevise(hued)] : []), ...(negations > 0 ? [negationsRevise(negatingFields, negatingStyleFields)] : [])],
    },
    {
      id: "approve",
      label: "Approve",
      done: approveDone,
      of: null,
      say: approveDone
        ? [`The shot list is locked and built: ${plural(shots.length, "shot", "shots")} in scenes.`]
        : !approved
          ? [
            "Read the sheet as a whole. If the cut works, approve it; that locks the shot list.",
            "Approval is the one gate the build will not pass without, and it is yours to give.",
          ]
          : ["Approved. Build it, and every panel becomes a shot in its scene."],
      ask: !approved ? "Approve the shot list." : "Build it.",
      did: `Locked and built: ${plural(shots.length, "shot", "shots")}.`,
      table: "approve",
      cost: "none",
      replyPlaceholder: "A note before you approve; Approve and Build are on the table.",
      replyAction: "note",
      options: [],
    },
    {
      id: "stills",
      label: "Stills",
      done: shots.length > 0 && keyed === shots.length,
      of: shots.length > 0 ? { done: keyed, total: shots.length } : null,
      say: shots.length === 0
        ? ["When the shot list is built, every shot gets its still here: the real image, at final resolution."]
        : keyed === shots.length
          ? ["Every shot has its still."]
          : [
            ...(staleLine ? [staleLine] : []),
            `The stills: ${plural(shots.length - keyed, "shot needs", "shots need")} one.`,
            ...stillSourceLines(project),
            "Click a still to see it full size; remake one shot, never the whole piece.",
          ],
      ask: keyed === shots.length ? "Read them full size; regenerate any that miss." : "Make the stills.",
      did: `Stills: ${keyed} of ${shots.length}.`,
      table: "keyframes",
      cost: "long",
      replyPlaceholder: "A note; the stills are made from the table or the chips.",
      replyAction: "note",
      options: [
        ...refreshOption,
        ...(stillsReady > 0
          ? [{ id: "stills:all", label: `Generate all stills (${stillsReady})`, hint: "Queued in the ledger, one at a time; the first pays the load." }]
          : []),
      ],
    },
    {
      id: "motion",
      label: "Motion",
      done: shots.length > 0 && animated === shots.length,
      of: shots.length > 0 ? { done: animated, total: shots.length } : null,
      say: shots.length === 0
        ? ["Motion comes after the stills."]
        : animated === shots.length
          ? [`Every shot moves. ${plural(kept, "take is", "takes are")} kept.`]
          : [
            ...(staleLine ? [staleLine] : []),
            `${plural(shots.length - animated, "shot", "shots")} still to animate, minutes each, from each shot's still and its camera. Change a camera on the table and the shot follows before it moves. Re-animate one shot, never the whole piece; keep the takes you like.`,
          ],
      ask: "Animate the shots, then keep the takes.",
      did: `Animated: ${animated} of ${shots.length}, ${kept} kept.`,
      table: "animate",
      cost: "long",
      replyPlaceholder: "A note; animate and keep are on the table.",
      replyAction: "note",
      options: [
        ...refreshOption,
        ...(renderVerbTargets(project, "clips").length > 0
          ? [{ id: "motion:all", label: `Animate all (${renderVerbTargets(project, "clips").length})`, hint: "Shots with a still and no clip that are not already queued, through the ledger; minutes each." }]
          : []),
      ],
    },
    {
      id: "cut",
      label: "Cut",
      done: cutKept,
      of: null,
      say: [PROJECT_CUT_WORDS[cut].say],
      ask: PROJECT_CUT_WORDS[cut].ask,
      did: cut === "complete" ? "The film is complete." : "The cut is kept.",
      table: "cut",
      cost: "seconds",
      replyPlaceholder: "A note; the cut is on the table.",
      replyAction: "note",
      options: [],
    },
  ];

  const current = stages.find((stage) => !stage.done)?.id ?? null;
  const done = stages.filter((stage) => stage.done).length;
  return Object.freeze({
    stages: Object.freeze(stages),
    current,
    complete: current === null,
    done,
    total: stages.length,
  });
}
