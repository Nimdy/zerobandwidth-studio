import { canonicalReceiptJson, type JsonValue } from "@/lib/receipts/types";
import { parseFilmPanelMetadata, type FilmPanelMetadataV1 } from "./film-board-types";
import {
  composeStoryboardKeyframePrompt,
  storyboardBoardStyleContract,
  composeStoryboardMotionPrompt,
  storyboardPanelHoldSeconds,
  storyboardSceneCast,
  type StoryboardBoardV1,
  type StoryboardPanelV1,
  storyboardSceneSetting,
  storyboardTrustedPanelPlan,
} from "@/lib/projects/storyboard-board-types";
import { conditionedPromptOmitsPerson } from "@/lib/projects/project-keyframe-conditioned-policy";
import { CAST_POLICY_LIMIT } from "@/lib/projects/cast-policy";
import type { Shot } from "@/lib/projects/types";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";
import {
  composeDirectorMotionText,
  directorLandingPlan,
  directorLanePackageId,
  directorPanelLane,
  directorRenderedPresence,
  storyboardLandingPanelIds,
  type StoryboardLandingShot,
} from "@/lib/projects/planning/director-motion";
import { LTX_TWO_STAGE_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";
import { filmShotAdapterPackageId } from "@/lib/projects/film-adapter-lane";

/*
 * The largest cast any policy permits, derived rather than written as 2 -- so
 * adding a wider policy widens this automatically instead of leaving a literal
 * behind that quietly starts over-warning.
 */
const MOST_PERMISSIVE_CAST_LIMIT = Math.max(...Object.values(CAST_POLICY_LIMIT));

/**
 * TURNING AN APPROVED BOARD INTO SHOTS -- the pure half.
 *
 * This module decides WHAT the Shots should be and writes nothing. The store
 * writes them. Splitting it that way is what makes the plan PREVIEWABLE: the
 * producer sees exactly which panels became which Shots, who got cast, and what
 * the processor is unsure about, before a single record exists.
 *
 * THE THREE INVARIANTS, all from `docs/STORYBOARD_TO_PROJECT_PROCESSOR.md`:
 *
 * 1. A SKETCH IS NEVER A KEYFRAME. Nothing here produces a `keyframe`, a
 *    `referenceImage` or any clip source. A panel's art is a graphite drawing at
 *    the board's own raster; adopting it would overwrite a producer's real start
 *    frame with a line drawing, and the clip lane already refuses a Shot with no
 *    keyframe, which is the entire "shown but not allowed to animate" rule.
 *
 * 2. THE CAMERA MOVE NEVER REACHES `Shot.cameraMove`. That field blocks BOTH
 *    keyframe policies and is pinned null inside both hashed snapshots, so
 *    writing it would silently disable keyframe rendering on every directed
 *    Shot. The move reaches a render through the MOTION prompt, using the
 *    vocabulary's own `clipPhrase`, or it does not reach one at all.
 *    See `docs/STORYBOARD_CAMERA_MOVE_TRAP.md`.
 *
 * 3. NO LOCATION OR ITEM IS BOUND BY ID. #57 deleted that on purpose. A place
 *    is prompt words, and the owner's own instruction for this processor says
 *    the same: "every location doesn't need an official location creation".
 */

export interface StoryboardPlannedShotV1 {
  /** Exact planning snapshot; its instructions are drafts, never image acceptance or voiced audio. */
  readonly film?: FilmPanelMetadataV1;
  readonly panelId: string;
  readonly order: number;
  readonly sceneNumber: number;
  readonly beat: string;
  /**
   * The panel's hold, becoming the Shot's take length. This is where board
   * timing stops being free and starts costing GPU seconds.
   */
  readonly durationSeconds: number;
  /**
   * THE PANEL'S OWN SEED, carried to the Shot.
   *
   * `addShot` otherwise mints a fresh random one, so a panel and the shot built
   * from it had unrelated seeds and nothing about the pair was reproducible.
   * Carrying it does NOT make the two images identical -- they are different
   * models and one is conditioned on a face -- but it makes the shot a
   * deterministic function of the plan, which is what lets a producer change one
   * thing and see what it did.
   */
  readonly seed: number;
  /** The KEYFRAME text: the panel's words plus all four contract fields. */
  readonly prompt: string;
  /** The CLIP text. Name-free by construction; see the warning codes below. */
  readonly motionPrompt: string;
  readonly castMemberIds: readonly string[];
  /**
   * THE LANE, for a panel the Director planned with one (design §7.7): the
   * package the build pins on the shot. Absent on every other panel, whose
   * shot inherits the project's lane exactly as before.
   */
  readonly ltxPackageId?: string;
  /**
   * THE PIN A DIRECTOR LANE LEFT BEHIND. Set on a panel whose plan asked for a
   * bridge or slow motion but whose words a person has since edited, so the
   * plan no longer governs it and `ltxPackageId` is absent: the package the
   * Director's lane would have pinned. A built shot still carrying exactly that
   * pin goes back to the two-stage lane when the refresh rewrites its clip
   * words from the person's (`storyboardShotRefreshPatch`), because nothing
   * chose that lane for the new words (review 2026-09-25: a slowed take kept
   * the speed lane under "He turns slowly toward the payphone", and a bridge
   * whose opening became uncast kept landing on a cast picture). A pin the
   * artist set to anything else is theirs and is left alone.
   */
  readonly revokedLtxPackageId?: string;
}

export type StoryboardShotPlanWarningCode =
  | "peopled-but-uncast"
  | "cast-but-prompt-omits-person"
  | "cast-staged-too-wide"
  | "cast-without-shot-size"
  | "prose-fights-the-shot-size"
  | "panel-casts-more-than-the-policy-allows"
  | "composed-prompt-too-long"
  | "empty-board";

export interface StoryboardShotPlanWarning {
  readonly panelId: string | null;
  readonly code: StoryboardShotPlanWarningCode;
  readonly message: string;
}

export interface StoryboardShotPlanV1 {
  readonly shots: readonly StoryboardPlannedShotV1[];
  readonly warnings: readonly StoryboardShotPlanWarning[];
}

/** Just enough of a library character to cast one. */
export interface StoryboardCastableCharacter {
  readonly id: string;
  readonly name: string;
}

/*
 * FRAMING LANGUAGE, for the one advisory that is about a MEASUREMENT rather than
 * a mechanism.
 *
 * Identity is framing, not the engine. Four keyframes of one character, same
 * anchor, same lane, only framing changed: wide and angled away 0.143 at a 65px
 * face; wide facing camera 0.4397 at 69px; chest-up facing camera **0.9193 at
 * 226px**. The two wides scored identically whether she faced camera or not.
 * Below `JUDGEABLE_FACE_PIXELS` = 82 an identity score is not interpretable at
 * all.
 *
 * Confirmed again on 2026-08-28 from the other side: a clip staged as a wide
 * profile scored 0.0205 on unmistakably the right man.
 *
 * So a board that stages every shot wide and then casts a character has decided,
 * before a single render, that its identity will be unreadable. That is worth
 * saying on the board, where changing it is free.
 */
const WIDE_FRAMING = /\b(wide|wide-angle|distant|far off|establishing|aerial|panoramic|from a distance)\b/i;
const CLOSE_FRAMING = /\b(waist-up|waist up|chest-up|chest up|close|close-up|closeup|medium shot|portrait|head and shoulders|face large|faces large|filling the frame)\b/i;

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/*
 * A character is cast onto a panel when their NAME appears in the panel's own
 * text. That is the same rule `storyboard.ts` uses on the import path, and it
 * is deliberately simple.
 *
 * It can over-match: a character called "Zero" is matched by the phrase "zero
 * visibility". The mitigation is not a cleverer matcher, which would fail
 * differently and less predictably -- it is that the plan is PREVIEWED before
 * anything is written, so a producer sees the casting and can fix the panel
 * text. A silent mis-cast would be the real defect; a visible one is a review
 * step.
 */
function castOnPanel(
  panel: StoryboardPanelV1,
  characters: readonly StoryboardCastableCharacter[],
): string[] {
  /*
   * Beat AND prompt. A producer who labels a beat "Zero at the desk" means he is
   * in the shot, whatever the prompt then describes.
   */
  return charactersNamedIn(`${panel.beat} ${panel.sketchPrompt}`, characters);
}

/**
 * Characters named in the PROMPT alone.
 *
 * Separate from the cast match above, because only the prompt reaches a render.
 * A beat naming someone casts them; it does not ask the lane for them, and the
 * conditioned Qwen lane supplies WHO rather than THAT THEY ARE THERE.
 */
function castNamedInPrompt(
  panel: StoryboardPanelV1,
  characters: readonly StoryboardCastableCharacter[],
): string[] {
  return charactersNamedIn(panel.sketchPrompt, characters);
}

function charactersNamedIn(
  haystack: string,
  characters: readonly StoryboardCastableCharacter[],
): string[] {
  /*
   * THE LONGEST NAME WINS WHERE TWO OVERLAP, and skipping that cast two people
   * into every shot naming one of them.
   *
   * The boundary test below is correct and is not the problem: in "Zero Wisp
   * stands on the roof", the name "Zero" is preceded by the start of the string
   * and followed by a SPACE, which is not a word character, so it matches --
   * exactly as it should for a character actually called Zero. A library
   * holding both "Zero" and "Zero Wisp" then casts BOTH from one mention, and
   * on a single-cast piece the build refuses with `cast-policy` for a panel the
   * producer wrote correctly.
   *
   * Observed on the owner's own library, which holds Zero, Bandwidth and Zero
   * Wisp: a generated board's roof panels came back with two cast members each.
   *
   * So matches are collected as RANGES and a name is dropped when every place
   * it appears sits inside a longer name's match. "Zero" on its own elsewhere
   * still casts Zero -- it is only the covered occurrences that are discarded.
   */
  const matches = characters.flatMap((character) => {
    const name = character.name.trim();
    if (!name) return [];
    /*
     * Lookarounds rather than `\b`, because a word boundary is defined
     * against WORD CHARACTERS and a name does not have to end in one. A
     * character called "A.X." followed by a space has a period on one side and
     * a space on the other -- neither is a word character, so `\b` never
     * matches and the character is silently never cast.
     */
    const pattern = new RegExp(`(?<![\\w])${escapeForRegExp(name)}(?![\\w])`, "gi");
    const ranges: { start: number; end: number }[] = [];
    for (const found of haystack.matchAll(pattern)) {
      ranges.push({ start: found.index, end: found.index + found[0].length });
    }
    return ranges.length > 0 ? [{ id: character.id, ranges }] : [];
  });

  return matches
    .filter((candidate) => candidate.ranges.some((range) => !matches.some((other) =>
      other.id !== candidate.id
      && other.ranges.some((rival) =>
        rival.start <= range.start
        && rival.end >= range.end
        && rival.end - rival.start > range.end - range.start))))
    .map((candidate) => candidate.id);
}

/**
 * The plan. Pure, client-safe, and writes nothing.
 *
 * Panels keep their board order, so the Shot sequence a producer arranged is the
 * sequence they get. `sceneNumber` carries across unchanged, because scenes in
 * this project are DERIVED from `shots.sceneNumber` rather than stored, so the
 * board's own scene bands become the project's scenes with no translation.
 */
/**
 * The routes that exist, named per group rather than for the board.
 *
 * A panel cast by its own WORDS is uncast by editing that panel. A panel cast
 * by the SCENE BAND has no per-panel switch -- the band toggle says "is in
 * every shot of this scene" and means it. A mixed board has both, and telling
 * everyone the band story leaves the prose panels without their actual fix
 * while telling everyone the prose story sends the band panels to edit text
 * that will not uncast them.
 */
/**
 * What each cutting shot size puts OUT of frame, as words a producer writes.
 *
 * Only the sizes that cut: `wide` and `full` are meant to show the feet.
 */
const BELOW_THE_CUT: Record<"close" | "medium" | "detail", RegExp> = {
  detail: /\b(?:feet|foot|shoes?|boots?|legs?|knees?|waist|hips?|hands?|arms?|torso|chest|shoulders?)\b/gi,
  close: /\b(?:feet|foot|shoes?|boots?|legs?|knees?|waist|hips?)\b/gi,
  medium: /\b(?:feet|foot|shoes?|boots?|knees?)\b/gi,
};

function castRouteSentence(
  panels: readonly { readonly label: string; readonly fromBand: boolean }[],
): string {
  const band = panels.filter((panel) => panel.fromBand).map((panel) => panel.label);
  const prose = panels.filter((panel) => !panel.fromBand).map((panel) => panel.label);
  const parts: string[] = [];
  if (band.length > 0) {
    parts.push(
      `Cast on ${band.length > 1 ? "panels" : "panel"} ${band.join(", ")} comes from the SCENE's `
      + "cast, which applies to every panel in that scene, so there is no per-panel switch: "
      + "change the scene's cast, move the panel to a scene with nobody in it, or clear the "
      + "cast on the built shot.",
    );
  }
  if (prose.length > 0) {
    parts.push(
      `Cast on ${prose.length > 1 ? "panels" : "panel"} ${prose.join(", ")} comes from the `
      + "panel's own words, so editing that panel's beat and prompt to stop naming anybody "
      + "is enough.",
    );
  }
  return parts.join(" ");
}

export function planStoryboardShots(input: {
  readonly board: StoryboardBoardV1;
  readonly characters: readonly StoryboardCastableCharacter[];
  /*
   * The piece's cast limit, so the BOARD can say a panel will be refused
   * instead of the producer finding out after a session of sketching.
   *
   * Optional, and the default is the most PERMISSIVE limit rather than "skip
   * the check". A caller that forgets it still gets the warning for any panel
   * casting more than any policy allows -- an omitted argument can make this
   * advisory less precise, never silent, which is the difference between a
   * check and something that looks like one (AGENTS.md 8a).
   */
  readonly castLimit?: number;
  /**
   * Planned panels whose words a person has edited, by the server's hash
   * (`storyboardHandEditedPanelIds`). Their plan no longer says who is in
   * them, so they are cast from their words like any hand panel. The browser
   * cannot hash; without this list only an edit the store recorded
   * (`plan.artistEdits`) demotes a plan.
   */
  readonly handEditedPanelIds?: readonly string[];
  /**
   * The project's shots, for WHICH SHOT EACH SHOT LANDS ON: a bridge lands on
   * the next shot by index in its scene (`journeyNextInScene`), and a board
   * built in more than one pass does not keep board order
   * (`storyboardLandingPanelIds`). Without them -- a board nothing is built
   * from yet -- that is board order.
   */
  readonly shots?: readonly StoryboardLandingShot[];
}): StoryboardShotPlanV1 {
  const handEdited = new Set(input.handEditedPanelIds ?? []);
  const castLimit = Number.isFinite(input.castLimit)
    ? Math.max(0, Math.trunc(input.castLimit as number))
    : MOST_PERMISSIVE_CAST_LIMIT;
  const contract = storyboardBoardStyleContract(input.board);
  const warnings: StoryboardShotPlanWarning[] = [];
  const ordered = [...input.board.panels].sort((a, b) => a.order - b.order);
  /* One order for the pin and for admission: each panel's landing is the panel of the shot its shot lands on. */
  const landings = storyboardLandingPanelIds(ordered, input.shots ?? []);
  const panelsById = new Map(ordered.map((panel) => [panel.id, panel]));
  const castableIds = new Set(input.characters.map((character) => character.id));

  if (ordered.length === 0) {
    return {
      shots: [],
      warnings: [{
        panelId: null,
        code: "empty-board",
        message: "This board has no panels, so there is nothing to build.",
      }],
    };
  }

  /*
   * Checked ONCE for the board rather than per panel: the staging clause is a
   * board-level field, so the answer cannot differ between panels and saying it
   * nine times would be noise.
   */
  const staging = contract?.staging ?? "";
  const stagedWide = WIDE_FRAMING.test(staging) && !CLOSE_FRAMING.test(staging);
  /*
   * COLLECTED, then reported once naming ALL of them.
   *
   * This was a boolean that emitted on the FIRST wide cast panel and went
   * quiet -- reasoned as "once for the board, not once per shot. The producer
   * changes one field." That reasoning is wrong about where the field lives:
   * `shotSize` is PER PANEL, so a nine-panel board with five wide cast panels
   * named one, and fixing it left four to be discovered one render at a time.
   * Still one warning, so the board is not spammed -- but it says which
   * panels, which is the part a producer can act on.
   */
  const stagedWideWithCast: {
    readonly id: string;
    readonly label: string;
    /*
     * WHERE THE CAST CAME FROM, because it decides what the producer can do
     * about it and the two answers are not close.
     *
     * A panel cast by its own WORDS is fixed by editing that panel's text. A
     * panel cast by the SCENE BAND has no per-panel control at all -- the band
     * toggle says "is in every shot of this scene" and means it -- so the
     * honest advice is different. Telling both the same thing sends half the
     * producers looking for a control that is not there.
     */
    readonly fromBand: boolean;
  }[] = [];
  /*
   * CAST PANELS THAT NEVER SAID HOW BIG THE SUBJECT IS.
   *
   * An unset size composes NO framing clause -- `STORYBOARD_SHOT_SIZES`'s
   * "unset" entry has `clause: ""` -- and AGENTS.md records that wide is the
   * sketch lane's own default. So an unsized cast panel renders effectively
   * wide and is the same 46px failure as an explicit one, while matching
   * neither branch of `panelStagedWide`.
   *
   * That is the DEFAULT path, not an edge case: the board's "Add panel" button
   * posts `{beat, sketchPrompt}` and nothing else, so every hand-authored panel
   * is born unsized. Measured after the generator was fixed: a cast panel added
   * through the UI's own payload produced zero framing warnings on all eight
   * catalog looks.
   *
   * Reported rather than defaulted. Minting "medium" for every new panel would
   * make the board claim a decision nobody took, which is the failure the
   * setup proposal's clamp exists to prevent, one surface over.
   */
  const castWithNoShotSize: { readonly id: string; readonly label: string }[] = [];
  /*
   * PANELS WHOSE OWN WORDS CONTRADICT THEIR SHOT SIZE.
   *
   * Measured 2026-08-29 on a generated board: a panel set to `medium` -- "The
   * figure fills the frame from the waist up" -- rendered a full-length figure
   * at a 67px face, under the 82px judgeable floor. Its prose read "Zero stands
   * on a flat roof surface, FEET PLANTED in damp concrete", and you cannot show
   * the feet and fill the frame from the waist up. The description won.
   *
   * That is this project's framing law arriving from inside the panel rather
   * than from the shot list: what the picture SAYS beats what the framing is
   * called, which is why the clause is written physically in the first place.
   *
   * n=1 on the render, but the mechanism is not in doubt and the check is free.
   */
  const proseFightsSize: { readonly id: string; readonly label: string; readonly words: string }[] = [];

  const shots = ordered.map((panel, index) => {
    if (panel.film !== undefined || panel.plan?.timing === "frames") {
      const metadata = parseFilmPanelMetadata(panel.film), plan = storyboardTrustedPanelPlan(panel, handEdited);
      if (!metadata?.draftInstructions || !plan || plan.timing !== "frames" || plan.artifactId !== metadata.artifactId || plan.slot !== metadata.slot || panel.holdSeconds !== metadata.durationFrames / metadata.fps || plan.artistEdits?.length || panel.castExcluded === true && ["cast", "cast-distant", "ensemble"].includes(plan.presence.kind)) {
        throw new Error("This Film panel has no intact recorded instruction draft. Review its Film shot proposal before building.");
      }
      const castMemberIds = plan.presence.kind === "ensemble" ? plan.presence.members.map((member) => member.characterId)
        : plan.presence.kind === "cast" || plan.presence.kind === "cast-distant" ? [plan.presence.characterId] : [];
      // Keep missing library IDs: the existing source verifier refuses them instead of silently dropping a person.
      if (castMemberIds.length > castLimit) warnings.push({panelId:panel.id,code:"panel-casts-more-than-the-policy-allows",message:"This Film shot's ordered cast exceeds this piece's cast policy."});
      if (metadata.draftInstructions.still.length > PROMPT_TEXT_MAX_LENGTH) warnings.push({panelId:panel.id,code:"composed-prompt-too-long",message:"The recorded Film still instruction exceeds the prompt limit. Revise its proposal before building."});
      /*
       * THE CLIP LANE IS THE RECORDED DRAFT'S (2026-11-20, #181 Phase 9): the adapter lane exactly when the Film composer
       * composed these motion words for a cast member's trained adapter (`filmShotAdapterLane`, recorded as
       * `draftInstructions.adapter`), else the two-stage lane as before. Read, never decided again here.
       */
      return {panelId:panel.id,order:index,sceneNumber:panel.sceneNumber,beat:panel.beat,durationSeconds:metadata.durationFrames/metadata.fps,
        seed:panel.seed,prompt:metadata.draftInstructions.still,motionPrompt:metadata.draftInstructions.motion,castMemberIds,
        ltxPackageId:filmShotAdapterPackageId(metadata.draftInstructions),film:metadata} satisfies StoryboardPlannedShotV1;
    }
    /*
     * DECLARED SCENE CAST WINS, and name-matching fills the rest.
     *
     * A producer who says "scene 2 is Zero" has stated an intent; the prose is
     * only evidence of one. Measured 2026-08-27, that evidence is unreliable:
     * four generations of one concept explicitly about a single performer named
     * him in 5, 5, 2 and 7 panels of 9.
     *
     * They UNION rather than override, because a panel can legitimately bring in
     * someone the scene band did not declare.
     */
    /*
     * A PLANNED PANEL IS CAST FROM ITS PLAN (design §7.4-7.5, R3). The Director
     * composes a cast member by form and pronoun -- "He waits under the
     * canopy" -- and refuses to write the name, so name-matching finds nobody
     * and a band is never set: every composed cast shot was built with no
     * identity bound, or bound to whichever library name the words happened
     * to carry (review 2026-09-24). The plan says who: its presence, and
     * nothing else. Once a person edits the words, the words are theirs and
     * the panel is cast like any hand panel.
     */
    const plan = storyboardTrustedPanelPlan(panel, handEdited);
    const plannedCast = plan?.timing === "frames" && plan.presence.kind === "ensemble"
      ? plan.presence.members.map((member) => member.characterId)
      : plan && (plan.presence.kind === "cast" || plan.presence.kind === "cast-distant")
      && input.characters.some((character) => character.id === (plan.presence as { characterId: string }).characterId)
      ? [(plan.presence as { characterId: string }).characterId]
      : [];
    const declared = plan ? [] : storyboardSceneCast(input.board, panel.sceneNumber);
    /*
     * Kept separate from the union below, because whether a name was found IN
     * THE TEXT is the thing the person advisory has to know. Still read on a
     * planned panel, so a stray name is stripped from its clip text, but it
     * casts nobody there.
     */
    const namedInText = castOnPanel(panel, input.characters);
    /* Only the PROMPT reaches the lane; a beat naming someone does not. */
    const namedInPrompt = castNamedInPrompt(panel, input.characters);
    /*
     * `castExcluded` SUBTRACTS EVERYTHING, which is the whole point of it being
     * one bit rather than a list. The band and the prose are both overruled,
     * because the case it exists for -- a wide establishing shot whose words
     * name the person walking through it -- has the name in the prose, so
     * excluding only the band would leave the panel cast and the advice it
     * answers would still be a lie.
     */
    const castMemberIds = panel.castExcluded ? [] : [...new Set([
      ...declared.filter((id) => input.characters.some((c) => c.id === id)),
      ...(plan ? plannedCast : namedInText),
    ])];
    /*
     * THE CLIP TEXT, composed from the panel's own words rather than being the
     * camera sentence alone.
     *
     * Cast names go in so the composer can take them OUT: every name it knows
     * about, whether the panel wrote it or a scene band declared it, because a
     * name reaches the audio track regardless of how it got into the text.
     *
     * WHICH IS WHY THIS READS THE UNION AND NOT `castMemberIds` (fixed
     * 2026-08-30). It used to map the cast, so `castExcluded` -- which empties
     * the cast -- emptied the STRIP LIST too, and the name it was supposed to
     * remove survived into the clip prompt verbatim. Reproduced against the real
     * board by flipping that one bit on panel 4: the clip text went from "The
     * figure stands on the roof edge, feet on wet metal railing" to "Zero Wisp
     * stands on the roof edge...". LTX 2.5 generates joint audio, so per section
     * 8 of AGENTS.md that name is SUNG.
     *
     * It is the exact opposite of what the checkbox promises ("Overrides the
     * scene's cast and any name in the words") and of what the
     * `cast-staged-too-wide` advisory tells a producer to do about a wide panel.
     * Nothing caught it: `peopled-but-uncast` is deliberately suppressed on an
     * excluded panel, and the shot card's `motionPromptNameLeak` backstop reads
     * `project.castDescriptors`, which only casting a shot populates -- so on a
     * board where every peopled panel is excluded, that map is empty and the
     * advisory never fires.
     *
     * `castExcluded` is a statement about CONDITIONING -- who the keyframe lane
     * binds -- not about what is written in the prose. Removing a name from the
     * clip text is about the prose, so it must not depend on the cast decision.
     */
    const nameStripIds = [...new Set([
      ...declared.filter((id) => input.characters.some((c) => c.id === id)),
      ...namedInText,
      ...plannedCast,
    ])];
    const castNames = nameStripIds
      .map((id) => input.characters.find((character) => character.id === id)?.name ?? "")
      .filter((name) => name.length > 0);
    /*
     * THE LANE THIS SHOT RENDERS ON, decided BEFORE its words are composed
     * (§7.7): the plan's lane when the one lane rule allows it against the
     * panel whose shot this shot LANDS ON (the next shot by index in its scene,
     * `storyboardLandingPanelIds`, the order admission reads), else the
     * two-stage lane. The clip's words are composed for the lane it RENDERS on,
     * so a bridge the build refuses -- the last shot of its scene, or one whose
     * landing a person edited -- renders two-stage WITH its camera sentence,
     * never as a take with no move asked for at all (the uncontrolled drift of
     * §8r, §8v).
     *
     * Both pictures are judged as they will RENDER: a cast member this build
     * does not bind -- the panel's "nobody in this panel", or a character the
     * library no longer holds -- is an uncast figure, which no bridge may land
     * on or leave (§8bd, `directorRenderedPresence`).
     */
    const libraryNames = input.characters.map((character) => character.name);
    const landing = panelsById.get(landings.get(panel.id) ?? "") ?? null;
    const lane = plan
      ? directorPanelLane(
        { ...plan, presence: directorRenderedPresence(panel, plan, castableIds) },
        directorLandingPlan(panel, landing, handEdited, castableIds),
        libraryNames,
      )
      : null;
    /* A Director lane this panel's plan no longer governs (its words are a person's): the pin to take back off its shot. */
    const leftLane = !plan && panel.plan?.lane && panel.plan.lane !== "i2v" ? directorLanePackageId(panel.plan.lane) : null;
    /*
     * A PLANNED PANEL'S MOTION IS THE PLAN'S (design §7.7, S29): the subject's
     * action, the world's motion for the layers playing and the view's travel
     * toward a piece of the place, by form and pronoun, every name kept out
     * (`director-motion.ts`). Only a plan that recorded its motion takes this
     * path; every other panel composes exactly as it always has.
     */
    const plannedMotion = plan?.motion && lane
      ? composeDirectorMotionText({ ...plan, lane: lane.lane }, libraryNames)
      : null;
    const motionPrompt = plannedMotion ?? composeStoryboardMotionPrompt(
      panel.sketchPrompt,
      panel.camera,
      castNames,
      /* The panel's own motion line (#110), through the same name stripping. */
      panel.motion ?? null,
      /* The red arrows the artist drew: where the movement runs (2026-09-14). */
      panel.subjectArrows ?? [],
      /*
       * WHAT THE CAMERA ENDS ON, from this panel's own location (§8bo).
       *
       * Passed here or the field is a declared control nothing can turn — the
       * defect this session found three times in one night, most recently the
       * speed slot that was declared, shown in the panel, and bound by nothing.
       * The composer drops it when the move publishes no template or the text
       * fails the validator, so a bad value costs a plain phrase and never a
       * hallucinated object.
       */
      panel.cameraDestination ?? null,
    );

    /*
     * NOT ON A PANEL THE PRODUCER EXPLICITLY EMPTIED. This advisory exists to
     * catch a panel that describes a person the library does not know; an
     * explicit `castExcluded` is somebody saying so on purpose, and warning
     * about a decision they just made is how a rail teaches people to stop
     * reading it. The framing advisory sends producers here, so this fired on
     * exactly the panels that had followed its advice.
     */
    if (
      !panel.castExcluded
      && castMemberIds.length === 0
      && !conditionedPromptOmitsPerson(panel.sketchPrompt)
    ) {
      /*
       * The panel describes a person and no library character matched. The Shot
       * will resolve to the PLAIN keyframe lane, which declares no character, so
       * it renders a stranger who is then fought for the whole take -- measured
       * at identity_anchor 0.218, below the 0.343 stranger floor.
       */
      warnings.push({
        panelId: panel.id,
        code: "peopled-but-uncast",
        message:
          `Panel ${panel.order + 1} describes a person but names no character in the library, `
          + "so its keyframe will render a stranger. Name the character in the panel text, "
          + "or accept a shot with nobody specific in it.",
      });
    }

    /*
     * ONLY when the panel's own words name nobody at all.
     *
     * The first version keyed off `declared.length === 0`, which was exactly
     * backwards and fired on four panels of a real board whose PROMPT read "Zero
     * stands at a gantry rail junction". If the prompt names a cast member then
     * it does ask for a person -- `conditionedPromptOmitsPerson` simply does not
     * count proper nouns among its human references.
     *
     * It is the PROMPT that is checked, not beat-and-prompt: a beat labelled
     * "Zero at the desk" casts him without asking the lane for him, and only the
     * prompt reaches the render.
     *
     * A shot cast from a scene BAND is the real case: nothing in its words
     * mentions anyone. Those get the names added to the keyframe prompt, so
     * they are not warned either -- leaving only the genuinely unfixed case.
     */
    if (
      castMemberIds.length > 0
      && namedInPrompt.length === 0
      && declared.length === 0
      && conditionedPromptOmitsPerson(panel.sketchPrompt)
    ) {
      /*
       * THE INVERSE OF THE WARNING ABOVE, and the more expensive one.
       *
       * The conditioned Qwen lane supplies WHO, not THAT THEY ARE THERE. It
       * binds the producer's prompt verbatim, replacing the template's own
       * default -- which is the shape the graph needs. Measured 2026-08-24: a
       * Shot prompted "a neon-lit shoreline at night, an analog synth altar on
       * the wet sand, cinematic" rendered exactly that, a correct and EMPTY
       * beach, from the one lane whose entire purpose is putting a specific
       * person in frame. Image 1 was bound and conditioning the whole time; the
       * text never asked for a person.
       *
       * So a cast panel whose words mention nobody costs a full keyframe render
       * to discover. Said here, before the shot exists.
       */
      warnings.push({
        panelId: panel.id,
        code: "cast-but-prompt-omits-person",
        message:
          `Panel ${panel.order + 1} casts a character but its words never ask for a person, `
          + "so the keyframe lane will render the place and leave them out of it. "
          + "Name them in the panel text, or take the cast off this shot.",
      });
    }

    /*
     * THE PANEL'S OWN SIZE FIRST, and the prose only as a fallback.
     *
     * This read `stagedWide` alone -- a regex over the CONTRACT's staging text
     * looking for "wide", "distant", "establishing". That was the only signal
     * available before panels had a `shotSize`, and it went silent the moment
     * the catalog's staging stopped stating occupancy: every look is now
     * population and relation, so nothing says "wide" in prose any more.
     *
     * The consequence, observed: a panel explicitly set to `shotSize: "wide"`
     * WITH cast rendered a keyframe whose face measured 46x58 px against an
     * 82px judgeable floor, and nothing warned. The producer read it, correctly,
     * as "it looks like him but cartooned hard" -- which is what 46 pixels of
     * face looks like, and cost 186 seconds to find out.
     *
     * `shotSize` is the authoritative, structured answer to the question this
     * warning asks. The prose heuristic stays for boards that set no size.
     */
    /*
     * Only for sizes that CUT the body. `wide` and `full` are meant to show the
     * feet, and an unsized panel has no clause to contradict.
     */
    if (panel.shotSize === "close" || panel.shotSize === "medium" || panel.shotSize === "detail") {
      const below = BELOW_THE_CUT[panel.shotSize];
      const named = [...new Set(
        [...`${panel.beat} ${panel.sketchPrompt}`.matchAll(below)].map((hit) => hit[0].toLowerCase()),
      )];
      if (named.length > 0) {
        proseFightsSize.push({
          id: panel.id,
          label: panel.beat?.trim() ? `${panel.order + 1} "${panel.beat.trim()}"` : `${panel.order + 1}`,
          words: named.join(", "),
        });
      }
    }

    const panelStagedWide = panel.shotSize === "wide" || (!panel.shotSize && stagedWide);
    /*
     * THIS PANEL WILL BE REFUSED, said on the BOARD rather than at build time.
     *
     * `preflight` already refuses the whole build when any panel exceeds the
     * piece's cast limit, before anything is written -- which is the right
     * failure, but it arrives after the sketching is done. The producer's fix is
     * one project setting or one panel edit, and they should be able to see that
     * while they are still on the board.
     *
     * It matters most for the case that produced this: a panel's cast is the
     * UNION of the scene band and the names found in its prose, so setting a
     * scene band -- the one surface that exists for saying who a scene is about
     * -- can push a panel over the limit through no visible edit to that panel.
     * A real board did the near-miss version of this on 2026-08-30: scene 2 drew
     * "Zero Wisp" from two panels' prose and "Zero" from a third, two separate
     * library entries, and nothing said so until the Director's scene-cast-drift
     * check was added the same day.
     */
    /*
     * THE COMPOSED PROMPT IS WHAT THE SHOT STORES, and it is longer than what
     * the producer typed.
     *
     * The panel editor's own maxLength is 2000 and a Shot's prompt ceiling is
     * also 2000 -- but the composed keyframe text is the panel's words PLUS the
     * board's style contract and the picture clauses, measured at +589 and +623
     * characters on the live board and up to ~1,700 with every contract field
     * at its own 400-character maximum. So a producer can write prose the editor
     * accepts, SKETCH the whole board successfully, and then have the build
     * refuse the entire thing.
     *
     * The sketch lane already solved this and wrote down why: its ceiling is
     * DERIVED, because "the item lane's ceiling of 2000 applies to a raw box;
     * copying it here would refuse an already-stored, already-accepted panel
     * whose prompt is at the editor's own maximum, and it would do so at
     * ADMISSION, long after the producer saved it." The build path copies the
     * raw-box literal instead, so the same failure arrives through a second
     * door (AGENTS.md 8a).
     *
     * Warned here rather than raised there: `PROMPT_TEXT_MAX_LENGTH` guards
     * every Shot in the app and what a storyboard composes has to fit inside
     * it, so the actionable fact is the OVERAGE and which panel carries it --
     * while the producer is still on the board and it costs nothing to fix.
     * The refusal at build time stays as the backstop.
     */
    /*
     * Composed ONCE, and read by both the advisory below and the returned shot,
     * so the number a producer is warned about is the exact string the build
     * will validate.
     *
     * The first version of this advisory read a bare `prompt`, which is not a
     * local here at all -- it resolved to the DOM's `window.prompt`, whose
     * `.length` is a function arity of 1. tsc was silent because that is a
     * legitimate global, and the advisory could never fire. That is the same
     * silently-dead-guard failure this file's other advisories were written to
     * catch, arriving in the guard itself.
     */
    const keyframePrompt = composeStoryboardKeyframePrompt(
      panel.sketchPrompt,
      contract,
      panel,
      /*
       * A planned panel is referred to by its FORM ("The man"), never its name:
       * this list is what the keyframe composer adds to words that name nobody
       * ("Zero in frame.") and how an arrow's mover is named, and a name there
       * is the named-person render R3 exists to stop (review 2026-09-24).
       */
      plan
        ? (castMemberIds.length > 0 && plan.referent ? [plan.referent.replace(/^The\b/, "the")] : [])
        : castMemberIds
          .map((id) => input.characters.find((c) => c.id === id)?.name ?? "")
          .filter(Boolean),
      /* The band's setting reaches the keyframe in the same place the sketch put it. */
      storyboardSceneSetting(input.board, panel.sceneNumber),
      /* A cast limit of 0 IS the "none" policy: the framing describes the place, as the sketch's did. */
      castLimit === 0,
      /* The one red arrow's mover stands where the take starts (2026-09-14). */
      panel.subjectArrows ?? [],
    );
    if (keyframePrompt.length > PROMPT_TEXT_MAX_LENGTH) {
      warnings.push({
        panelId: panel.id,
        code: "composed-prompt-too-long",
        message:
          `This panel's keyframe prompt composes to ${keyframePrompt.length.toLocaleString()} characters and a shot `
          + `accepts ${PROMPT_TEXT_MAX_LENGTH.toLocaleString()}, so the build will refuse the whole board. `
          + `Shorten this panel's words by about ${(keyframePrompt.length - PROMPT_TEXT_MAX_LENGTH).toLocaleString()} `
          + "characters, or shorten the board's style contract, which is added to every panel. "
          + "The composed text is longer than what you typed because the contract and the picture "
          + "clauses are added to it.",
      });
    }
    if (motionPrompt && motionPrompt.length > PROMPT_TEXT_MAX_LENGTH) {
      warnings.push({
        panelId: panel.id,
        code: "composed-prompt-too-long",
        message:
          `This panel's clip prompt composes to ${motionPrompt.length.toLocaleString()} characters and a shot `
          + `accepts ${PROMPT_TEXT_MAX_LENGTH.toLocaleString()}. Shorten this panel's words by about `
          + `${(motionPrompt.length - PROMPT_TEXT_MAX_LENGTH).toLocaleString()} characters.`,
      });
    }
    if (castMemberIds.length > castLimit) {
      const names = castMemberIds
        .map((id) => input.characters.find((character) => character.id === id)?.name ?? id)
        .join(" and ");
      warnings.push({
        panelId: panel.id,
        code: "panel-casts-more-than-the-policy-allows",
        message:
          `This panel casts ${castMemberIds.length} people (${names}), and this piece allows ` +
          `${castLimit === 1 ? "one per shot" : `${castLimit} per shot`}. The build refuses the whole board ` +
          "on this, so fix it here: change the piece's cast policy, cut a name from the panel's words, " +
          "or split the beat into one panel per person. A panel takes its cast from the scene band AND " +
          "any name in its own text, so a name you did not mean to cast still counts.",
      });
    }
    if (castMemberIds.length > 0 && !panel.shotSize && !panelStagedWide) {
      castWithNoShotSize.push({
        id: panel.id,
        label: panel.beat?.trim() ? `${panel.order + 1} "${panel.beat.trim()}"` : `${panel.order + 1}`,
      });
    }
    if (castMemberIds.length > 0 && panelStagedWide) {
      stagedWideWithCast.push({
        id: panel.id,
        label: panel.beat?.trim() ? `${panel.order + 1} "${panel.beat.trim()}"` : `${panel.order + 1}`,
        /*
         * BAND-CAST WHEN THE BAND CONTRIBUTED SOMEBODY THE PROSE DID NOT, and
         * both halves of that took a correction.
         *
         * It read `declared.some((id) => !namedInText.includes(id))`, which is
         * wrong twice. It counted band ids that reach NO cast member -- line
         * 255 filters the band through the character library, so a band entry
         * for a deleted character contributes nothing, and `deleteCharacter`
         * prunes no board, so those ids persist. A panel cast purely by its own
         * words was then told to go and change a scene cast that the band strip
         * cannot even show, because that strip renders one button per LIBRARY
         * character.
         *
         * And it made a panel cast by BOTH sources read as prose-only, so the
         * advisory said "editing that panel's beat and prompt is enough" when
         * the band would still cast it afterwards. Verified end-to-end: the
         * producer follows that advice, the panel is still cast, and the same
         * warning fires again naming the band the second time.
         *
         * So the question is not "did the band name somebody the prose did
         * not" -- it is simply "does the band cast anybody real". If it does,
         * a prose edit alone cannot uncast this panel, whether or not the prose
         * happens to name the same person.
         */
        fromBand: declared.some(
          (id) => input.characters.some((character) => character.id === id),
        ),
      });
    }

    /*
     * `cast-without-motion-prompt` USED TO LIVE HERE, and it is gone because
     * the state it warned about can no longer be reached.
     *
     * It fired on cast plus a locked-off camera, where the clip phrase was null
     * and `resolvedLtxMotionPrompt` therefore fell back to `Shot.prompt` -- the
     * KEYFRAME text, which names the character because the conditioned lane
     * needs it there, and a name in clip text is SUNG. The advice it gave was
     * "write the motion prompt before animating this shot", which is exactly
     * what `composeStoryboardMotionPrompt` now does from the producer's own
     * words. A static panel gets the action with no camera sentence; the
     * fallback is never taken.
     *
     * Deleted rather than left to never fire: a warning that cannot fire is
     * indistinguishable from one that is broken, and the next person to read
     * this would have to prove which. The shot-level advisory in
     * `motion-prompt-policy.ts` still covers the case this could not -- text a
     * producer edits by hand after the board is built.
     */

    return {
      panelId: panel.id,
      order: index,
      sceneNumber: panel.sceneNumber,
      beat: panel.beat,
      durationSeconds: storyboardPanelHoldSeconds(panel),
      seed: panel.seed,
      /*
       * The cast's NAMES reach the keyframe prompt when the panel's prose does
       * not mention a person. Without that, a shot cast from a scene band binds
       * image 1 and then asks for an empty room.
       */
      prompt: keyframePrompt,
      motionPrompt,
      castMemberIds,
      ...(plan?.lane && lane ? { ltxPackageId: lane.packageId } : {}),
      ...(leftLane ? { revokedLtxPackageId: leftLane } : {}),
    } satisfies StoryboardPlannedShotV1;
  });

  if (proseFightsSize.length > 0) {
    const named = proseFightsSize
      .map((panel) => `${panel.label} (${panel.words})`)
      .join(", ");
    warnings.push({
      panelId: proseFightsSize[0].id,
      code: "prose-fights-the-shot-size",
      message:
        `${proseFightsSize.length === 1 ? "Panel" : "Panels"} ${named} `
        + `${proseFightsSize.length === 1 ? "names a part of the body" : "name parts of the body"} `
        + "the chosen shot size cuts off. The words win: a panel set to medium whose prose said "
        + "\"feet planted in damp concrete\" rendered a full-length figure at a 67px face, under "
        + "the 82px floor where an identity score cannot be read. Either widen the shot size or "
        + "take the body part out of the words.",
    });
  }

  if (castWithNoShotSize.length > 0) {
    /*
     * SEPARATE FROM THE WIDE WARNING, because the diagnosis differs even though
     * the remedy overlaps. "You staged this wide" and "you staged nothing, and
     * nothing means wide on this lane" are different sentences to a producer,
     * and only the second one is usually a surprise.
     */
    const panels = castWithNoShotSize.map((panel) => panel.label).join(", ");
    const many = castWithNoShotSize.length > 1;
    warnings.push({
      panelId: castWithNoShotSize[0].id,
      code: "cast-without-shot-size",
      message:
        `${many ? "Panels" : "Panel"} ${panels} ${many ? "cast characters" : "casts a character"} `
        + "but never say how big the subject is. An unset size adds no framing sentence at all, "
        + "and with nothing said this lane draws wide -- which is where a face measures 46 pixels "
        + "and its identity score cannot be read. Set a shot size on "
        + `${many ? "those panels" : "that panel"}, or take the cast off `
        + `${many ? "them" : "it"} if the frame is meant to be a place rather than a person.`,
    });
  }

  if (stagedWideWithCast.length > 0) {
    /*
     * MEASURED ON THIS BOARD'S OWN LANE, 2026-08-29, which is why the numbers
     * moved. The pair below is same project, same anchor, same day, same style
     * contract, same conditioned Qwen lane, with the SHOT SIZE as the only
     * variable -- a control the old cross-project figures did not have:
     *
     *   wide  -> face  46px, identity_anchor 0.2695  (under the 0.343 stranger floor,
     *                                                 and under the 82px judgeable floor,
     *                                                 so the score cannot even be read)
     *   close -> face 293px, identity_anchor 0.8186
     *
     * The producer's own words for the wide one were "it looks like him but
     * cartooned hard", which is what 46 pixels of face looks like.
     */
    const panels = stagedWideWithCast.map((panel) => panel.label).join(", ");
    warnings.push({
      panelId: stagedWideWithCast[0].id,
      code: "cast-staged-too-wide",
      message:
        `${stagedWideWithCast.length === 1 ? "Panel" : "Panels"} ${panels} `
        + `${stagedWideWithCast.length === 1 ? "casts a character but stages" : "cast characters but stage"} `
        + "wide, and identity is framing rather than the engine. Measured on this "
        + "rig with the shot size as the only variable: a 46px face scores 0.2695, under the "
        + "0.343 stranger floor and under the 82px judgeable floor, where a score cannot be "
        + "read at all; the same character at 293px scores 0.8186. Set those panels to close "
        + "or medium, or describe the picture -- \"waist-up, filling the frame\" is an "
        + "instruction where \"close\" is not. A wide establishing shot is also a fine answer, "
        + "and then the cast is what to remove: tick \"nobody in this panel\" on it and the "
        + "figure renders from the panel's own words instead, which at this size reads the same "
        + "and does not spend the conditioned lane on a face nobody can resolve. "
        /*
         * NAMING THE SOURCE, because the two have different fixes and only one
         * of them is a control that exists.
         *
         * A panel cast by its own words is uncast by editing that panel. A
         * panel cast by the scene band has no per-panel control -- the band
         * toggle says "is in every shot of this scene" and means it -- so the
         * routes are the scene band itself, moving the panel to a scene with
         * nobody declared, or the shot's own cast strip after the build.
         * Saying "take the cast off it" to both sent half the producers
         * looking for a control that is not there.
         */
        /*
         * PER PANEL, not board-wide. This branched on
         * `stagedWideWithCast.some(...)`, so a single band-cast panel handed
         * the band routes to every panel the message named -- including ones
         * whose scene has no band at all, whose actual fix was then never
         * offered. The two groups are named separately instead.
         */
        + castRouteSentence(stagedWideWithCast),
    });
  }

  return { shots, warnings };
}

/**
 * A BUILT SHOT FOLLOWS ITS PANEL (2026-09-02). Until now nothing re-synced a
 * Shot from its panel: `previewStoryboardBuild` said so in its own comment,
 * and the owner met it the first time the look was locked AFTER the build --
 * twelve shots whose image prompts still carried the old world, and no way
 * to change a panel's camera once its shot existed. The build writes a
 * planned shot's prompt, motion prompt, duration and cast; a refresh writes
 * the same four when they differ, through the same `updateShot`, and
 * nothing else. The seed stays: the build seeds a shot from its panel once,
 * and a refresh is the panel's WORDS and CAMERA reaching the shot, not a new
 * sample.
 *
 * One rule, two readers: the face counts the shots this returns a patch for
 * ("the look changed after the build; refresh them?"), and the server
 * applies exactly that patch. A shot with no patch is untouched.
 */
export interface StoryboardShotRefreshPatch {
  readonly film?: FilmPanelMetadataV1;
  readonly fps?: number;
  readonly seed?: number;
  readonly prompt?: string;
  readonly motionPrompt?: string | null;
  readonly durationSeconds?: number;
  readonly castMemberIds?: readonly string[];
  /** Only for a panel the Director planned with a lane (design §7.7); never written for any other shot. */
  readonly ltxPackageId?: string;
}

export function storyboardShotRefreshPatch(
  shot: Pick<Shot, "prompt" | "motionPrompt" | "durationSeconds" | "castMemberIds"> & { readonly ltxPackageId?: string | null; readonly film?: FilmPanelMetadataV1; readonly fps?: number; readonly seed?: number },
  planned: StoryboardPlannedShotV1,
): StoryboardShotRefreshPatch | null {
  const patch: {
    film?: FilmPanelMetadataV1;
    fps?: number;
    seed?: number;
    prompt?: string;
    motionPrompt?: string | null;
    durationSeconds?: number;
    castMemberIds?: readonly string[];
    ltxPackageId?: string;
  } = {};
  if (planned.film) {
    if ((!parseFilmPanelMetadata(shot.film) || canonicalReceiptJson(planned.film as unknown as JsonValue) !== canonicalReceiptJson(shot.film as unknown as JsonValue))) patch.film = planned.film;
    if (planned.film.fps !== shot.fps) patch.fps = planned.film.fps;
    if (planned.seed !== shot.seed) patch.seed = planned.seed;
  }
  /* The build writes the planned prompt only when it has one; an empty plan leaves the producer's text alone. */
  if (planned.prompt.trim() && planned.prompt !== shot.prompt) patch.prompt = planned.prompt;
  /* `addShot` stores an absent motion prompt as null, "fall back to the keyframe prompt"; the same null here. */
  const plannedMotion = planned.film ? planned.motionPrompt : planned.motionPrompt ? planned.motionPrompt : null;
  if (plannedMotion !== (shot.motionPrompt ?? null)) patch.motionPrompt = plannedMotion;
  if (planned.durationSeconds !== shot.durationSeconds) patch.durationSeconds = planned.durationSeconds;
  if (planned.ltxPackageId !== undefined && planned.ltxPackageId !== (shot.ltxPackageId ?? null)) patch.ltxPackageId = planned.ltxPackageId;
  /*
   * The Director's lane comes off with the Director's words: when the refresh
   * rewrites the clip words of a panel whose plan no longer governs it, and the
   * shot still carries exactly the pin that plan's lane set, it goes back to
   * the two-stage lane. Only then -- a later refresh finds the words already
   * the person's and leaves a lane the artist has since chosen alone.
   */
  if (planned.ltxPackageId === undefined && planned.revokedLtxPackageId !== undefined
    && patch.motionPrompt !== undefined && (shot.ltxPackageId ?? null) === planned.revokedLtxPackageId) {
    patch.ltxPackageId = LTX_TWO_STAGE_PACKAGE_ID;
  }
  /*
   * Music cast is compared as a set; Film preserves the recorded reference order.
   * Both compare empty explicitly, for the reason the build always
   * writes it: an undefined cast means INHERIT, and an empty one means nobody.
   */
  const current = shot.castMemberIds ? (planned.film ? [...shot.castMemberIds] : [...shot.castMemberIds].sort()) : null;
  const wanted = planned.film ? [...planned.castMemberIds] : [...planned.castMemberIds].sort();
  if (current === null || current.length !== wanted.length || current.some((id, i) => id !== wanted[i])) {
    patch.castMemberIds = [...planned.castMemberIds];
  }
  return Object.keys(patch).length === 0 ? null : patch;
}

/** Every built shot whose panel now plans something different, with the patch that would bring it in line. */
export function staleStoryboardShots(
  shots: readonly Shot[],
  plan: Pick<StoryboardShotPlanV1, "shots">,
): readonly { readonly shot: Shot; readonly patch: StoryboardShotRefreshPatch }[] {
  const byPanel = new Map(plan.shots.map((planned) => [planned.panelId, planned]));
  const stale: { shot: Shot; patch: StoryboardShotRefreshPatch }[] = [];
  for (const shot of [...shots].sort((a, b) => a.index - b.index)) {
    const planned = shot.storyboardPanelId ? byPanel.get(shot.storyboardPanelId) : undefined;
    if (!planned) continue;
    const patch = storyboardShotRefreshPatch(shot, planned);
    if (patch) stale.push({ shot, patch });
  }
  return stale;
}
