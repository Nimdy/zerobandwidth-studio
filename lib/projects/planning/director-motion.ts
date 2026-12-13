import {
  LTX_BRIDGE_PACKAGE_ID,
  LTX_SPEED_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  ltxMotionCapabilitiesOn,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import PLANNING_VOCABULARY from "./planning-vocabulary.json" with { type: "json" };
import type { Shot } from "@/lib/projects/types";
import {
  storyboardCameraMove,
  storyboardPanelCaption,
  storyboardPanelWordsMarkedEdited,
  storyboardPlannedLanding,
  storyboardTrustedPanelPlan,
  type StoryboardCameraMoveId,
  type StoryboardPanelPlanV1,
  type StoryboardPanelPresenceV1,
  type StoryboardPanelV1,
  type StoryboardPlannedFrame,
  type StoryboardPlannedLandingV1,
  type StoryboardPlannedLane,
  type StoryboardPlannedMotionV1,
  type StoryboardSubjectArrowV1,
} from "@/lib/projects/storyboard-board-types";

/**
 * MOTION AND LANE, OWNED BY THE PLAN (ARTIST_DIRECTOR_DESIGN §7.7, S29).
 *
 * A planned panel's clip words are composed from what the shot writer planned
 * -- the subject's one action, the world's motion for the layers playing in
 * the section, and the view's travel toward a named piece of the place --
 * instead of prepending the whole sketch prompt the way an artist's panel does
 * (`composeStoryboardMotionPrompt`, which stays exactly as it is for every
 * panel without a plan). `planStoryboardShots` calls this; the build writes it
 * and the refresh holds the shot to it, and the shot PATCH route refuses a
 * direct write of a planned shot's motion, length or lane
 * (`directorOwnedShotFields`). NOT YET HELD: the edit stage's beat-cut remap
 * and the shot and scene reorders still rewrite `durationSeconds` on any shot,
 * planned or not, and the next refresh returns it to the plan's hold (review
 * 2026-09-24).
 *
 * WHAT IS NEVER COMPOSED, each a render that went wrong (a subject or world
 * line carrying one is dropped, `motionLineForbidden`):
 *   - a name: a name in clip text is SUNG (LTX 2.5 generates joint audio), so a
 *     sentence carrying one is dropped, not repaired;
 *   - camera equipment: "Locked-off tripod shot." drew a tripod into both empty
 *     rooms (AGENTS.md, 2026-09-20); the move is "the view", never "the camera";
 *   - a stillness request: held its framing five times in twelve and drifted
 *     0.43x-1.56x the rest (§8r, §8v); on the two-stage lane a move is always
 *     asked for, and a bridge's travel is its landing picture instead (§8bq);
 *   - a relational destination: "what stands above the opening frame" drew a man
 *     in the ceiling (§8bo); the destination is the place's own furniture, which
 *     the shot writer's check holds it to.
 * And a subject line in a panel with nobody in it: it invents the subject.
 *
 * Pure and client-importable: the board draws a planned panel's motion from it
 * in the browser (`storyboardPanelMotionDisplay`).
 */

/**
 * "gravel track" -> "the gravel track"; a phrase that already has its article
 * keeps it. A place lists its furniture the way a sentence begins ("Wooden
 * shelves", "A single high window"), which composed mid-sentence as "her eyes
 * resting on Wooden shelves" (2026-09-25), so a phrase whose only capital is
 * its first letter is lower-cased; one with a later capital ("the Rothko
 * print", "OPEN sign") is a name and is left alone.
 */
export function withArticle(noun: string): string {
  const trimmed = noun.trim().replace(/[.\s]+$/, "");
  const cased = /^[A-Z][a-z'-]*(?:\s+[^A-Z\s]\S*)*$/.test(trimmed) ? trimmed[0].toLowerCase() + trimmed.slice(1) : trimmed;
  return /^(?:the|a|an|this|that|these|those|his|her|its|their|one|two|three|four|five|six|\d+)\b/i.test(cased)
    ? cased
    : `the ${cased}`;
}

function sentence(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  const capital = trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const FORBIDDEN_MOTION = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(?:${[...PLANNING_VOCABULARY.motionForbidden.phrases].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_-])`,
  "iu",
);

/**
 * A brain-written motion line that names equipment or asks for stillness.
 * The camera sentence is composed by code and never does; the subject and
 * world lines are the shot writer's words, so they are held to the same rule
 * here, dropped rather than repaired (review 2026-09-24: "the camera holds
 * perfectly still" and "a tripod stands in the corridor" reached clip text).
 */
/*
 * AN IDENTIFIER IS A LABEL, NOT PROSE (2026-09-25). The song's layers reached
 * the shot writer as their ids ("drums, lowHits, sub") and it wrote "lowHits
 * thump the concrete" into 20 of 43 Love Has a Shape clips; a label in a
 * prompt is drawn as a caption (the prompt-text leak). A camelCase word in a
 * brain-written line is dropped with the line, as a name is.
 */
const IDENTIFIER = /(?<![\p{L}\p{N}])\p{Ll}+\p{Lu}\p{L}*(?![\p{L}\p{N}])/u;

export function motionLineForbidden(text: string): boolean {
  return FORBIDDEN_MOTION.test(text) || IDENTIFIER.test(text);
}

/**
 * THE WORD A REFUSED MOTION LINE MAY NOT USE, so a retake knows what to change (Four Seasons take 3, 2026-11-20: "…as
 * cherry blossom petals drift past the lens." was refused three times as "forbidden motion wording or an identifier",
 * never naming "lens", and the whole 32-shot list failed after 22 minutes). Null when the line is allowed.
 */
export function motionLineForbiddenWord(text: string): string | null {
  return FORBIDDEN_MOTION.exec(text)?.[0] ?? IDENTIFIER.exec(text)?.[0] ?? null;
}

const SPEED_WORDS = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(?:${[...PLANNING_VOCABULARY.speedWords.phrases].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_-])`,
  "iu",
);

/**
 * A line that names a speed ("dust drifts slowly", "in slow motion"). On the
 * slow-motion lane such a line is dropped from the clip: the speed LoRA's
 * card keeps speed wording OUT of the prompt, because the trained value drives
 * the slowdown, and §8bk's cells bound only the action. On every other lane
 * these are ordinary words and nothing is dropped for them.
 */
export function motionLineNamesSpeed(text: string): boolean {
  return SPEED_WORDS.test(text);
}

function namesIn(text: string, names: readonly string[]): boolean {
  return names.some((name) => {
    const trimmed = name.trim();
    return trimmed.length > 0 && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`, "u").test(text);
  });
}

/** The camera sentence for a planned move toward a named piece of the place. */
export function directorCameraSentence(move: "push-in" | "pull-back", destination: string | null): string {
  if (!destination || !destination.trim()) return "";
  const target = withArticle(destination);
  return move === "pull-back" ? `The view pulls slowly back from ${target}.` : `The view pushes slowly in toward ${target}.`;
}

/**
 * A planned panel's clip words PART BY PART, after every drop the clip makes:
 * a subject line with nobody in shot, a forbidden line, a world line past the
 * layers playing (two at most), a camera sentence with no destination, and any
 * part carrying a name. `composeDirectorMotionText` is their join, and the
 * board draws its arrows from the same parts, so a line the clip drops is
 * never drawn and a move the clip makes is never missing.
 *
 * A SET PIECE'S BRIDGE SAYS ITS EVENT AND NOTHING ELSE (the set-piece design,
 * 2026-09-26). A shot that renders on the bridge lane and carries an event
 * (`motion.event`) composes exactly the event's words: no subject line, no
 * world line, no camera sentence, the way every Worlds bridge and E3 was
 * bound (24/24 continuous at 8 s). A bridge the build refuses renders
 * two-stage from its ordinary lines, camera sentence and all, and a plan with
 * no event composes exactly as it always has.
 *
 * THE LANE DECIDES THE CAMERA SENTENCE. A bridge and a slow-motion take carry
 * NONE, matching the cells that measured them: §8bq's bridge bound no camera
 * words (the landing picture sets how far the view travels, and words asking
 * for a move as well would confound it), and §8bk's speed cells bound only the
 * action. A slow-motion take also drops any line naming a speed
 * (`motionLineNamesSpeed`). The two-stage lane ("i2v", or no lane recorded)
 * composes exactly as it always has. Pass the lane the shot RENDERS on
 * (`directorPanelLane(...).lane`), never the one it asked for: a bridge the
 * build refuses renders two-stage and needs its camera sentence back.
 *
 * Null when the plan recorded no motion.
 */
export interface DirectorMotionParts {
  /** The subject's one action, as its sentence; null when there is none to say. */
  readonly subject: string | null;
  /** What the world does, as sentences, in the order the clip says them. */
  readonly world: readonly string[];
  /** The view's travel; null when the clip carries no camera sentence. */
  readonly camera: {
    readonly move: "push-in" | "pull-back";
    /** The destination as the sentence names it ("the payphone"). */
    readonly target: string;
    readonly sentence: string;
  } | null;
  /** A set piece's event, the bridge's whole clip; present only then (`motion.event` on the bridge lane). */
  readonly event?: string;
}

/** The lanes whose take carries no camera sentence: the landing picture or the trained speed does that work. */
function laneDropsCamera(lane: StoryboardPlannedLane | undefined): boolean {
  return lane === "bridge" || lane === "slow-motion";
}

/**
 * The subject and world lines a clip keeps, after every drop. One owner, read
 * by the composer below and by the lane rule's "nothing moves" and "no
 * subject line" clauses, so the rule refuses exactly the takes whose clip
 * would say nothing.
 */
function keptMotionLines(
  presence: { readonly kind: StoryboardPanelPresenceV1["kind"] },
  motion: Pick<StoryboardPlannedMotionV1, "subject" | "envStems" | "layers" | "event" | "basis">,
  lane: StoryboardPlannedLane | undefined,
  names: readonly string[],
  aftermath = false,
): { readonly subject: string | null; readonly world: readonly string[]; readonly event: string | null } {
  const dropped = (text: string) => motionLineForbidden(text) || (lane === "slow-motion" && motionLineNamesSpeed(text));
  const kept = (text: string): string | null => (text.length > 0 && !namesIn(text, names) ? text : null);
  const subject = presence.kind !== "none" && motion.subject && !dropped(motion.subject)
    ? kept(motion.basis === "film" ? motion.subject : sentence(motion.subject))
    : null;
  /*
   * The world moves to what is playing: one line per layer at most, two at
   * most in all. A LANDING'S LINE IS ITS EVENT'S AFTERMATH (`after`, what
   * keeps moving once the event has happened), said whatever is playing: in a
   * section with no measured layer its take was otherwise the camera sentence
   * alone, the plain slow push the event exists to replace (review of
   * ae0fb4d7).
   */
  const stems = motion.envStems.filter((stem) => !dropped(stem));
  const layers = motion.layers?.length ?? 0;
  const envCount = motion.basis === "film" ? stems.length : Math.min(stems.length, 2, aftermath ? Math.max(1, layers) : layers);
  const world = stems.slice(0, envCount)
    .map((stem) => kept(motion.basis === "film" ? stem : sentence(stem)))
    .filter((line): line is string => line !== null);
  /* A set piece's event is said on the bridge lane only, and dropped whole, never repaired, when it carries a forbidden word or a name. */
  const event = lane === "bridge" && motion.event && !motionLineForbidden(motion.event) ? kept(sentence(motion.event)) : null;
  return { subject, world, event };
}

export function directorMotionParts(
  plan: Pick<StoryboardPanelPlanV1, "presence" | "motion" | "lane" | "landing">,
  names: readonly string[] = [],
): DirectorMotionParts | null {
  const motion = plan.motion;
  if (!motion) return null;
  const { subject, world, event } = keptMotionLines(plan.presence, motion, plan.lane, names, storyboardPlannedLanding(plan.landing) !== null);
  if (event) return { subject: null, world: [], camera: null, event };
  if (laneDropsCamera(plan.lane)) return { subject, world, camera: null };
  /* Read the way the sentence reads it: anything that is not a pull-back is written as a push-in. */
  const move = motion.move === "pull-back" ? "pull-back" : "push-in";
  const cameraSentence = directorCameraSentence(move, motion.destination);
  const camera = cameraSentence.length > 0 && !namesIn(cameraSentence, names) ? cameraSentence : null;
  return {
    subject,
    world,
    camera: camera ? { move, target: withArticle(motion.destination ?? ""), sentence: camera } : null,
  };
}

/**
 * The clip words for a planned panel, or "" when the plan carries no motion
 * (a panel planned before motion was recorded composes nothing rather than
 * something invented).
 *
 * `names` are every name that must not be sung: the cast's and the library's.
 * `plan.lane` is the lane the shot renders on (see `directorMotionParts`).
 */
export function composeDirectorMotionText(
  plan: Pick<StoryboardPanelPlanV1, "presence" | "motion" | "lane" | "landing">,
  names: readonly string[] = [],
): string {
  const parts = directorMotionParts(plan, names);
  if (!parts) return "";
  if (parts.event) return parts.event;
  return [parts.subject, ...parts.world, parts.camera?.sentence ?? null]
    .filter((part): part is string => part !== null)
    .join(" ");
}

/**
 * WHERE THE RED MARK SITS: the plan's placement, the one piece of staging that
 * held in the drawings. Opened 2026-09-25 on the live board: panel 1 (centre)
 * drawn near the middle, 3 and 11 (right) on the right, 24 (left) on the
 * left. The plan's head direction did NOT hold -- 11 and 24 are drawn facing
 * the other way -- so the mark takes no direction from it. The mark marks the
 * side of the frame, not the figure's exact spot: the plan records no more.
 */
const PLANNED_MARK_X: Readonly<Record<NonNullable<StoryboardPanelPlanV1["placement"]>, number>> = {
  left: 0.25,
  right: 0.75,
  centre: 0.5,
  unset: 0.5,
};
/** Half the mark's width, as a share of the frame: short, so it reads as a mark and not a path. */
const PLANNED_MARK_HALF_SPAN = 0.05;

/**
 * THE PLANNED SUBJECT MOVEMENT, DRAWN: a short two-way red mark where the
 * subject stands. Two mirrored arrows, because the plan says THAT the subject
 * moves ("she shifts her weight forward") and says it in words; it holds no
 * direction in the frame a drawing could honestly point.
 */
function plannedSubjectMark(
  placement: StoryboardPanelPlanV1["placement"],
  note: string,
): readonly StoryboardSubjectArrowV1[] {
  const x = PLANNED_MARK_X[placement ?? "unset"] ?? 0.5;
  const from = { x, y: 0.5 };
  return [
    { id: "plan-subject-a", from, to: { x: x + PLANNED_MARK_HALF_SPAN, y: 0.5 }, note },
    { id: "plan-subject-b", from, to: { x: x - PLANNED_MARK_HALF_SPAN, y: 0.5 }, note },
  ];
}

/* -------------------------------------------------------------------------- *
 * THE LANES: what a planned shot may ask for, and what it renders on.
 * -------------------------------------------------------------------------- */

/**
 * THE LANES A DIRECTOR PLAN MAY BE OFFERED, in the order a prompt lists them.
 *
 *   i2v          a hard cut with its own move, on the two-stage lane;
 *   bridge       the take ENDS on the next shot's picture (§8at, §8bq), so the
 *                two pictures set how far the view travels;
 *   slow-motion  high-speed slow motion of the action (§8bk; asked for a
 *                fifth, it delivers about a half).
 *
 * Cinemagraph is never offered: whether a world-only panel with no travel
 * should take it is H17, and H17 has not run. A plan that asks for it anyway
 * is recorded and renders on the two-stage lane (`directorLaneRefusal`).
 */
export const DIRECTOR_OFFERED_LANES = ["i2v", "bridge", "slow-motion"] as const;

export type DirectorOfferedLane = (typeof DIRECTOR_OFFERED_LANES)[number];

/**
 * The lanes this machine can render for a planned shot: i2v everywhere, and
 * bridge and slow motion where their graphs run (`ltxMotionCapabilitiesOn`,
 * the same answer the motion menu gives). Today that is the DGX Spark only.
 */
export function directorLanesOffered(hardwareProfileId: string | null | undefined): readonly DirectorOfferedLane[] {
  const here: readonly string[] = ltxMotionCapabilitiesOn(hardwareProfileId);
  return DIRECTOR_OFFERED_LANES.filter((lane) => lane === "i2v" || here.includes(lane));
}

/**
 * WHAT THE LANE RULE READS OF A SHOT. Both a Shot Spec (`ShotSpecV1`, with the
 * section's `layers` added to its motion, as `composeSection` records them)
 * and a stored panel plan (`StoryboardPanelPlanV1`) carry these fields, so the
 * plan passes and the build ask one rule the same question.
 */
export interface DirectorLaneShot {
  readonly placeId: string | null;
  readonly facetId: string | null;
  readonly presence: { readonly kind: StoryboardPanelPresenceV1["kind"]; readonly characterId?: string };
  readonly frame?: StoryboardPlannedFrame | null;
  readonly motion?: Pick<StoryboardPlannedMotionV1, "subject" | "envStems" | "layers" | "event" | "basis"> | null;
  /** This shot is a LANDING: its still is the previous shot's still with one change (§8bw). */
  readonly landing?: StoryboardPlannedLandingV1 | null;
}

type PresenceKind = StoryboardPanelPresenceV1["kind"];

/**
 * WHO MAY BE IN A BRIDGE'S TWO PICTURES. A bridge renders one continuous take
 * from its own picture to the next shot's, so whoever is in both must be the
 * same being or the take morphs one into the other. v1 admits only:
 *
 *   - the same cast member at another distance (cast and cast-distant, either
 *     way round): §8bq and §8at, one man, a change of scale;
 *   - nobody to nobody, two frames of one place: a PROOF ARM, not a finding.
 *     No two stills of one invented place have been bridged yet; the chorus
 *     proof measures it, and if it fails this entry goes.
 *
 * Refused, and why: an anonymous figure in either picture (every uncast still
 * draws a different stranger, §8bd), two different cast members, and a person
 * on one side only (nothing has measured a figure appearing or leaving in a
 * bridge).
 */
export const BRIDGE_PRESENCE_PAIRS: readonly {
  readonly from: PresenceKind;
  readonly to: PresenceKind;
  /** Both pictures hold the same cast member. */
  readonly sameCharacter: boolean;
  readonly basis: string;
}[] = Object.freeze([
  { from: "cast", to: "cast", sameCharacter: true, basis: "§8bq, §8at: one man, a change of scale" },
  { from: "cast", to: "cast-distant", sameCharacter: true, basis: "§8bq, §8at: one man, a change of scale" },
  { from: "cast-distant", to: "cast", sameCharacter: true, basis: "§8bq, §8at: one man, a change of scale" },
  { from: "cast-distant", to: "cast-distant", sameCharacter: true, basis: "§8bq, §8at: one man, a change of scale" },
  { from: "none", to: "none", sameCharacter: false, basis: "a proof arm: two stills of one invented place, unmeasured" },
]);

function bridgePresenceAllowed(here: DirectorLaneShot["presence"], next: DirectorLaneShot["presence"]): boolean {
  return BRIDGE_PRESENCE_PAIRS.some((pair) => pair.from === here.kind && pair.to === next.kind
    && (!pair.sameCharacter || (typeof here.characterId === "string" && here.characterId.length > 0 && here.characterId === next.characterId)));
}

/**
 * WHO MAY BE IN A BRIDGE ONTO A LANDING. The landing's still is an EDIT of
 * this shot's still, so whoever is in it is whoever the opening holds: the
 * same presence on both sides, the same cast member where there is one, or
 * nobody (§8bw measured nobody: a lump of clay).
 *
 * AN UNCAST FIGURE ON BOTH SIDES IS ALLOWED HERE, and only here (review of
 * 3efa35ef). On a bridge between two DRAWN pictures each uncast still draws a
 * different stranger (§8bd), which is why every other bridge refuses one. A
 * derived landing's still is an edit of the opening's still, so the edit
 * carries that figure's own pixels, and 22 of the 24 Worlds openings held a
 * small figure that persisted through the edit and the 8 s bridge (night 1,
 * 2026-09-25/26). A figure on one side only, and two different cast members,
 * stay refused. UNMEASURED as a planned lane: J5 checks it at full size.
 */
function landingPresenceAllowed(here: DirectorLaneShot["presence"], next: DirectorLaneShot["presence"]): boolean {
  if (here.kind !== next.kind) return false;
  if (here.kind === "none" || here.kind === "anonymous") return true;
  return typeof here.characterId === "string" && here.characterId.length > 0 && here.characterId === next.characterId;
}

/**
 * WHY TWO SHOTS ARE NOT AN OPENING AND ITS LANDING, or null when they are:
 * the landing's still is an edit of the opening's still, so the two keep the
 * same place and facet, the same frame and whoever is in shot. One owner, read
 * by the lane rule (a bridge onto a landing) and by the binder (which opening
 * a landing's still edits), so the two cannot disagree about a pair.
 */
export function directorLandingPairRefusal(
  opening: Pick<DirectorLaneShot, "placeId" | "facetId" | "presence" | "frame">,
  landing: Pick<DirectorLaneShot, "placeId" | "facetId" | "presence" | "frame">,
): string | null {
  if (!opening.placeId || opening.placeId !== landing.placeId || (opening.facetId ?? null) !== (landing.facetId ?? null)) {
    return "The next shot is a landing, an edit of this shot's picture with one change, so it stays in the same place and facet; it is planned somewhere else.";
  }
  if (!opening.frame || !landing.frame || !sameFrame(opening.frame, landing.frame)) {
    return "The next shot is a landing, an edit of this shot's picture with one change, so it keeps this shot's frame; the two shots do not record the same frame.";
  }
  if (!landingPresenceAllowed(opening.presence, landing.presence)) {
    return opening.presence.kind === "anonymous" || landing.presence.kind === "anonymous"
      ? "The next shot is a landing, an edit of this shot's picture with one change: an uncast figure may stay in both pictures, never appear or leave in one."
      : "The next shot is a landing, an edit of this shot's picture with one change, so it holds whoever this shot holds; these two hold different people.";
  }
  return null;
}

function sameWords(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The same planned frame: the kind, and its size, distance, viewpoint or subject. */
export function sameFrame(a: StoryboardPlannedFrame, b: StoryboardPlannedFrame): boolean {
  switch (a.kind) {
    case "size": return b.kind === "size" && a.size === b.size;
    case "open": return b.kind === "open" && a.distance === b.distance;
    case "fill": return b.kind === "fill" && a.viewpoint === b.viewpoint && sameWords(a.subject, b.subject);
    case "overhead": return b.kind === "overhead" && sameWords(a.subject, b.subject);
  }
}

/**
 * The camera angle a frame records, or null where it records none (a size or
 * an open view says how far, not from where). "overhead" is its own angle.
 */
function frameAngle(frame: StoryboardPlannedFrame): string | null {
  if (frame.kind === "overhead") return "overhead";
  if (frame.kind === "fill") return frame.viewpoint;
  return null;
}

/**
 * WHY THIS SHOT CANNOT HAVE THIS LANE, or null when it can. PURE, and ONE RULE
 * for the plan and the build: the shot writer settles each slot's lane with it
 * against the next slot, and the build computes the lane it pins with it
 * against the next panel, so a board edited after planning is judged again.
 *
 * `here` is the shot asking; `next` is the shot after it IN THE SAME SCENE (or
 * section), or null when there is none. `names` are the names the clip drops,
 * so "nothing moves" is judged on the lines the clip would actually say.
 *
 * A BRIDGE is refused unless it is the one case measured to land (§8bq, §8at):
 * the same place and facet, a change of framing along one line of sight, the
 * same person or nobody, and something in the take that moves:
 *   - no next shot in the scene: a scene boundary is a hard cut and is never
 *     bridged (`journeySuccessor` refuses the same pair at admission);
 *   - another place or facet: endpoints far apart in content are NOT
 *     established (§8bq);
 *   - the same frame, or none recorded: a bridge travels between two framings;
 *   - a change of camera angle: measured through the product on the Spark
 *     2026-09-25 (one seed), a bridge between two angles of one woman in one
 *     room did not travel; it held its opening picture and cut to the landing
 *     at frame 69 of 89. Only a change of distance is measured to work;
 *   - a presence pair not in `BRIDGE_PRESENCE_PAIRS`;
 *   - no subject and no world line survives the composer's drops.
 *
 * A BRIDGE ONTO A LANDING is the one pair allowed to differ in CONTENT
 * (§8bw): the next shot's still is this shot's still with one change
 * (`next.landing`, well formed by `storyboardPlannedLanding`), so the bridge
 * interpolates that change and nothing else, and it transforms in place. So
 * the pair keeps what the edit keeps -- the same place and facet, the SAME
 * frame, the same presence (an uncast figure only on both sides) -- and, as every bridge,
 * something in the take must move. A next shot that is not a well-formed
 * landing is judged by the rules above, exactly as before.
 *
 * SLOW MOTION is refused with nobody in shot (world-only slow motion is
 * unmeasured) and without a subject line to slow down (§8bk slowed an action).
 * CINEMAGRAPH is always refused: H17 has not run.
 */
export function directorLaneRefusal(
  lane: StoryboardPlannedLane,
  here: DirectorLaneShot,
  next: DirectorLaneShot | null,
  names: readonly string[] = [],
): string | null {
  const lines = here.motion ? keptMotionLines(here.presence, here.motion, lane, names) : { subject: null, world: [], event: null };
  switch (lane) {
    case "i2v":
      return null;
    case "cinemagraph":
      return "The cinemagraph lane is not offered to planned shots until H17 is measured.";
    case "slow-motion":
      if (here.presence.kind === "none") return "Slow motion needs someone in shot: world-only slow motion is unmeasured (§8bk slowed a person's action).";
      if (!lines.subject) return "Slow motion slows the subject's action, and this shot has no subject line left to say (a speed word, a name or a forbidden word drops it).";
      return null;
    case "bridge": {
      if (!next) return "A bridge lands on the next shot of its scene, and this shot has none: it is the last of its scene, or the next panel's words are the artist's.";
      if (storyboardPlannedLanding(next.landing)) {
        const pair = directorLandingPairRefusal(here, next);
        if (pair) return pair;
        if (!lines.subject && lines.world.length === 0 && !lines.event) {
          return "A bridge carries no camera words, and nothing else in this take moves: no subject line and no world line is left to say.";
        }
        return null;
      }
      if (!here.placeId || here.placeId !== next.placeId || (here.facetId ?? null) !== (next.facetId ?? null)) {
        return "A bridge lands on another view of the SAME place and facet; the next shot is somewhere else, and endpoints far apart in content are not established (§8bq).";
      }
      if (!here.frame || !next.frame || sameFrame(here.frame, next.frame)) {
        return "A bridge travels from one framing to another, and these two shots do not record two different frames.";
      }
      const from = frameAngle(here.frame);
      const to = frameAngle(next.frame);
      /* Two recorded angles that differ, or overhead on one side only; a size or an open view records none. */
      if (from !== to && ((from !== null && to !== null) || from === "overhead" || to === "overhead")) {
        return "A bridge changes the distance, not the angle: a bridge between two camera angles of one room held its opening picture and cut to the landing (the Spark, 2026-09-25).";
      }
      if (!bridgePresenceAllowed(here.presence, next.presence)) {
        return here.presence.kind === "anonymous" || next.presence.kind === "anonymous"
          ? "A bridge cannot land on or leave an uncast figure: each uncast still draws a different stranger (§8bd), so the take would morph one into another."
          : "A bridge joins two pictures of the same person, or two of nobody; these two hold different people, or a person on one side only.";
      }
      if (!lines.subject && lines.world.length === 0) {
        return "A bridge carries no camera words, and nothing else in this take moves: no subject line and no world line is left to say.";
      }
      return null;
    }
  }
}

/** The package each rendered lane pins. */
const LANE_PACKAGES: Readonly<Record<DirectorOfferedLane, LtxPackageId>> = Object.freeze({
  i2v: LTX_TWO_STAGE_PACKAGE_ID,
  bridge: LTX_BRIDGE_PACKAGE_ID,
  "slow-motion": LTX_SPEED_PACKAGE_ID,
});

/** What a planned shot renders on, and why. */
export interface DirectorPanelLane {
  /** The package the build pins on the shot. */
  readonly packageId: LtxPackageId;
  /** What the plan asked for. */
  readonly requested: StoryboardPlannedLane;
  /** What it renders on, which the clip's words are composed for (`composeDirectorMotionText`). */
  readonly lane: DirectorOfferedLane;
  /** Why the request was refused; null when it was not. */
  readonly reason: string | null;
}

/**
 * THE LANE A PLANNED SHOT RENDERS ON, and why (§7.7): the requested lane when
 * `directorLaneRefusal` allows it against `next`, else the two-stage lane with
 * the refusal's reason. i2v renders `ltx25-i2v-two-stage`, bridge
 * `ltx25-i2v-bridge` (its end frame is the next shot's keyframe, resolved by
 * `journeySuccessor` at admission) -- only when that next shot is a
 * well-formed LANDING (§8bw, whose still the Director binds as an edit of this
 * shot's still) or the same-view rule above allows it -- and slow motion
 * `ltx25-i2v-speed`, whose own 0.2 binds: `Shot.ltxSpeed` is never written
 * here, and 0.2 is the only value with a render behind it.
 *
 * Never a2v: §8br measured the model reproducing a song handed to it as audio
 * conditioning while ignoring its timing, so sync is cut, not generated.
 *
 * `next` is REQUIRED so no caller can forget it: a bridge judged without its
 * landing would be pinned on the last shot of a scene, where admission refuses
 * it and the shot drops out of the film. Pass the next panel's TRUSTED plan in
 * the same scene (`directorLandingPlan`), or null.
 */
export function directorPanelLane(
  plan: DirectorLaneShot & { readonly lane?: StoryboardPlannedLane },
  next: DirectorLaneShot | null,
  names: readonly string[] = [],
): DirectorPanelLane {
  const requested = plan.lane ?? "i2v";
  const refusal = directorLaneRefusal(requested, plan, next, names);
  const lane: DirectorOfferedLane = refusal === null && requested !== "cinemagraph" ? requested : "i2v";
  return {
    packageId: LANE_PACKAGES[lane],
    requested,
    lane,
    reason: refusal === null ? null : `${refusal} This shot renders on the two-stage lane.`,
  };
}

/** The package a lane the build can pin renders on; null for one it never pins (cinemagraph). */
export function directorLanePackageId(lane: StoryboardPlannedLane): LtxPackageId | null {
  return (DIRECTOR_OFFERED_LANES as readonly string[]).includes(lane) ? LANE_PACKAGES[lane as DirectorOfferedLane] : null;
}

/** What a built shot's position is read from: its index, its scene and the panel it was built from. */
export type StoryboardLandingShot = Pick<Shot, "index" | "sceneNumber" | "storyboardPanelId">;

/**
 * WHICH PANEL EACH PANEL'S SHOT LANDS ON, in the order the shots RENDER: the
 * panel of the shot after it by index in the same scene, or null at a scene
 * boundary, at the end, or where that shot came from no panel on this board.
 * The same order admission and the batch read (`journeyNextInScene`), so the
 * lane the build pins is judged against the shot the bridge will actually land
 * on (review 2026-09-25).
 *
 * The two orders drift apart whenever a board is built in more than one pass:
 * `addShot` appends at the end, and nothing re-sorts, so a slot a section
 * gained after the first build is built AFTER every later scene, and a deleted
 * shot hands its bridge the shot after it. Judged by board order, such a bridge
 * was pinned against a landing admission never uses and then refused ("nothing
 * to land on"), dropping its clip out of an unattended batch.
 *
 * A panel with no shot yet is placed where the build will put it: after every
 * shot that exists, in board order (`buildProjectFromStoryboardBoard` adds them
 * in that order). With no shots at all this is board order.
 */
export function storyboardLandingPanelIds(
  panels: readonly Pick<StoryboardPanelV1, "id" | "order" | "sceneNumber">[],
  shots: readonly StoryboardLandingShot[] = [],
): ReadonlyMap<string, string | null> {
  const ordered = [...panels].sort((a, b) => a.order - b.order);
  const onBoard = new Set(ordered.map((panel) => panel.id));
  const sortedShots = [...shots].sort((a, b) => a.index - b.index);
  const built = new Set(sortedShots.flatMap((shot) => (shot.storyboardPanelId ? [shot.storyboardPanelId] : [])));
  const sequence = [
    ...sortedShots.map((shot) => ({
      panelId: shot.storyboardPanelId && onBoard.has(shot.storyboardPanelId) ? shot.storyboardPanelId : null,
      scene: shot.sceneNumber ?? 0,
    })),
    ...ordered.filter((panel) => !built.has(panel.id)).map((panel) => ({ panelId: panel.id as string | null, scene: panel.sceneNumber ?? 0 })),
  ];
  const landings = new Map<string, string | null>();
  sequence.forEach((entry, at) => {
    if (!entry.panelId || landings.has(entry.panelId)) return;
    const next = sequence[at + 1];
    landings.set(entry.panelId, next && next.scene === entry.scene ? next.panelId : null);
  });
  return landings;
}

/**
 * The panel whose shot this panel's shot lands on (`storyboardLandingPanelIds`),
 * or null. Without `shots` -- a board nothing is built from yet -- that is the
 * next panel in board order, the order the build writes; with the project's
 * shots it is the order they render in, which is what a bridge lands by.
 */
export function storyboardNextPanel<T extends Pick<StoryboardPanelV1, "id" | "order" | "sceneNumber">>(
  panels: readonly T[],
  panel: Pick<StoryboardPanelV1, "id">,
  shots: readonly StoryboardLandingShot[] = [],
): T | null {
  const landing = storyboardLandingPanelIds(panels, shots).get(panel.id) ?? null;
  return landing ? panels.find((entry) => entry.id === landing) ?? null : null;
}

/**
 * WHO A PLANNED PANEL'S PICTURE HOLDS, as it will be RENDERED. The plan's
 * presence, except that a cast member the still will not bind is an uncast
 * figure: the panel's "nobody in this panel" (`castExcluded`) subtracts the
 * cast, and a character the build cannot cast (`castableIds`, when given, not
 * holding it) binds nobody, so the still draws a stranger from the words
 * either way. The lane rule reads this, so a bridge onto or out of such a
 * picture is the anonymous pair `BRIDGE_PRESENCE_PAIRS` refuses (§8bd), not
 * "the same man" (review 2026-09-25).
 */
export function directorRenderedPresence(
  panel: Pick<StoryboardPanelV1, "castExcluded">,
  plan: Pick<StoryboardPanelPlanV1, "presence">,
  castableIds?: ReadonlySet<string> | readonly string[],
): DirectorLaneShot["presence"] {
  const presence = plan.presence;
  if (presence.kind !== "cast" && presence.kind !== "cast-distant") return presence;
  const castable = castableIds === undefined
    || (Array.isArray(castableIds)
      ? (castableIds as readonly string[]).includes(presence.characterId)
      : (castableIds as ReadonlySet<string>).has(presence.characterId));
  return panel.castExcluded || !castable ? { kind: "anonymous" } : presence;
}

/**
 * THE PLAN A BRIDGE WOULD LAND ON: the next panel's plan when it is in the
 * same scene and the build still trusts it, else null, with its presence as
 * the still will render it (`directorRenderedPresence`). A scene boundary is a
 * hard cut (`journeySuccessor`), and a panel whose words a person edited no
 * longer says what is in it, so neither is a landing the rule can judge. Pass
 * the panel `storyboardNextPanel` names, so the landing is the shot the bridge
 * lands on.
 */
export function directorLandingPlan(
  panel: Pick<StoryboardPanelV1, "sceneNumber">,
  next: Pick<StoryboardPanelV1, "id" | "plan" | "sceneNumber" | "castExcluded"> | null | undefined,
  handEditedPanelIds: ReadonlySet<string> | readonly string[] = [],
  castableIds?: ReadonlySet<string> | readonly string[],
): DirectorLaneShot | null {
  if (!next || next.sceneNumber !== panel.sceneNumber) return null;
  const plan = storyboardTrustedPanelPlan(next, handEditedPanelIds);
  return plan ? { ...plan, presence: directorRenderedPresence(next, plan, castableIds) } : null;
}

/* -------------------------------------------------------------------------- *
 * THE DISPLAY: what the board draws for a panel's motion.
 * -------------------------------------------------------------------------- */

/** What a panel's arrows, caption and motion line show, and where it came from. */
export interface StoryboardPanelMotionDisplay {
  /**
   * "plan": the Director's plan writes this panel's clip, and everything
   * below is read from it. "panel": the panel's own fields do (a hand panel,
   * a plan with no motion, or a planned panel whose words are the artist's).
   */
  readonly source: "plan" | "panel";
  /** The camera move the clip is written with: the blue arrows and the caption. */
  readonly camera: StoryboardCameraMoveId;
  /** Where the planned view travels, as the clip names it. Null on the panel's own fields. */
  readonly target: string | null;
  /** The red arrows to draw: the planned mark, then any the artist drew on the panel. */
  readonly subjectArrows: readonly StoryboardSubjectArrowV1[];
  /** The planned mark alone. */
  readonly plannedMark: readonly StoryboardSubjectArrowV1[];
  /** The clip words the plan composes. Null on the panel's own fields, whose motion line shows as before. */
  readonly clipText: string | null;
  /** The lane the build renders this planned panel on (`directorPanelLane`). Null on the panel's own fields. */
  readonly lane: DirectorOfferedLane | null;
}

/**
 * WHAT TO DRAW FOR A PANEL'S MOTION. DISPLAY ONLY: it writes nothing and
 * composes no text a model reads.
 *
 * A Director panel stores `camera: "static"` and no arrows on purpose (the
 * approval sha, the keep-whole check and the keyframe words all read those
 * fields), and plans its travel in `plan.motion`, which the build turns into
 * the clip. So the board draws the plan's move with the registry's own push-in
 * or pull-back arrows, from the same parts, the same trust rule and the same
 * lane rule the build uses (`directorMotionParts`, `storyboardTrustedPanelPlan`,
 * `directorPanelLane`). A panel whose plan the build no longer trusts shows
 * its own fields, exactly as before. A bridge or slow-motion take has no
 * camera sentence, so it draws no push or pull.
 *
 * `next` is the panel this one's shot lands on (`storyboardNextPanel`, given
 * the project's shots so it is the order they render in), or null, and it is
 * REQUIRED: a bridge judged without its landing would show a push on a shot
 * the build bridges, or the reverse.
 * `names` are the names the build keeps out of the clip (the library's), so a
 * line it drops is not drawn; `handEditedPanelIds` is the server's hash check.
 */
export function storyboardPanelMotionDisplay(
  panel: Pick<StoryboardPanelV1, "id" | "plan" | "camera" | "subjectArrows" | "sceneNumber" | "castExcluded" | "film">,
  options: {
    readonly names?: readonly string[];
    readonly handEditedPanelIds?: ReadonlySet<string> | readonly string[];
    readonly next: Pick<StoryboardPanelV1, "id" | "plan" | "sceneNumber" | "castExcluded"> | null;
  },
): StoryboardPanelMotionDisplay {
  const plan = storyboardTrustedPanelPlan(panel, options.handEditedPanelIds);
  const rendered = plan
    ? directorPanelLane(
      { ...plan, presence: directorRenderedPresence(panel, plan) },
      directorLandingPlan(panel, options.next ?? null, options.handEditedPanelIds),
      options.names,
    ).lane
    : null;
  const composedPlan = plan && rendered ? { ...plan, lane: rendered } : null;
  const parts = composedPlan ? directorMotionParts(composedPlan, options.names) : null;
  if (!composedPlan || !parts) {
    return {
      source: "panel",
      camera: panel.camera,
      target: null,
      subjectArrows: panel.subjectArrows ?? [],
      plannedMark: [],
      clipText: null,
      lane: null,
    };
  }
  const plannedMark = parts.subject ? plannedSubjectMark(composedPlan.placement, parts.subject) : [];
  return {
    source: "plan",
    camera: parts.camera?.move ?? "static",
    target: parts.camera?.target ?? null,
    subjectArrows: [...plannedMark, ...(panel.subjectArrows ?? [])],
    plannedMark,
    clipText: panel.film?.draftInstructions ? panel.film.draftInstructions.motion : composeDirectorMotionText(composedPlan, options.names),
    lane: rendered,
  };
}

/* "toward the payphone", or "from" it for a pull-back, the way the camera sentence says it. */
function destinationWords(display: Pick<StoryboardPanelMotionDisplay, "camera" | "target">): string | null {
  return display.target ? `${display.camera === "pull-back" ? "from" : "toward"} ${display.target}` : null;
}

/** A display's lane, where one is shown: a hand panel's display (or an editor's draft) carries none. */
type DisplayLane = { readonly lane?: DirectorOfferedLane | null };

/** How a take with no camera sentence travels, in the caption's words; null for a cut. */
function laneCaptionWords(display: DisplayLane): string | null {
  return display.lane === "bridge" ? "lands on the next panel" : display.lane === "slow-motion" ? "slow motion" : null;
}

/**
 * A planned move in words, as a noun phrase the editor and the motion table
 * set after "Planned by the Director:": "slow push-in toward the payphone",
 * "bridge onto the next panel" for a bridge, "slow motion" for the speed lane;
 * null when the clip has no camera sentence and no such lane.
 */
export function storyboardPlannedMoveWords(display: Pick<StoryboardPanelMotionDisplay, "camera" | "target"> & DisplayLane): string | null {
  if (display.lane === "bridge") return "bridge onto the next panel";
  if (display.lane === "slow-motion") return "slow motion";
  const where = destinationWords(display);
  return where ? `${storyboardCameraMove(display.camera).label} ${where}` : null;
}

/**
 * The panel's caption with the move its clip is written with, and where a
 * planned view travels: "#2 Anticipation | slow push-in toward the payphone".
 * A bridge reads "#2 Anticipation | lands on the next panel" and a slow-motion
 * take "#2 Anticipation | slow motion", in the same `#n beat | move` form as
 * `storyboardPanelCaption`: neither has a camera move to name. A panel moved
 * by its own fields reads exactly as `storyboardPanelCaption`.
 */
export function storyboardPanelMotionCaption(
  panel: Pick<StoryboardPanelV1, "order" | "beat" | "camera">,
  display: Pick<StoryboardPanelMotionDisplay, "camera" | "target"> & DisplayLane,
): string {
  const lane = laneCaptionWords(display);
  if (lane) return `#${panel.order + 1} ${panel.beat.trim()} | ${lane}`;
  const caption = storyboardPanelCaption(panel, display.camera);
  const where = destinationWords(display);
  return where ? `${caption} ${where}` : caption;
}

/**
 * The shot fields a Director plan owns: the build writes them, the refresh
 * holds the shot to them. The lane (`ltxPackageId`) only while the plan
 * records one: a lane changed on the shot was accepted and then flipped back
 * by the next refresh (review 2026-09-24).
 */
export const DIRECTOR_OWNED_SHOT_FIELDS = ["motionPrompt", "durationSeconds", "ltxPackageId"] as const;

/**
 * THE FIELDS OF THIS PATCH THE PLAN OWNS, for a shot built from a planned
 * panel whose words are still the Director's. A direct write would be read
 * stale on every refresh and flipped back by it, and would stale the clip
 * through the snapshot drift check (§7.7); the plan (or the panel) is where
 * the artist changes them. A panel a person has edited is the artist's again,
 * and its shot takes any patch.
 *
 * `artistEdited` is the server's hash comparison (`storyboardPanelArtistEdited`),
 * passed in so this stays pure.
 */
export function directorOwnedShotFields(
  input: {
    readonly shot: { readonly storyboardPanelId?: string | null };
    readonly panels: readonly Pick<StoryboardPanelV1, "id" | "plan" | "sketchPrompt">[];
    readonly patch: Readonly<Record<string, unknown>>;
    readonly artistEdited: (panel: Pick<StoryboardPanelV1, "plan" | "sketchPrompt">) => boolean;
  },
): readonly string[] {
  const asked = DIRECTOR_OWNED_SHOT_FIELDS.filter((field) => Object.hasOwn(input.patch, field));
  if (asked.length === 0 || !input.shot.storyboardPanelId) return [];
  const panel = input.panels.find((candidate) => candidate.id === input.shot.storyboardPanelId);
  if (!panel?.plan || storyboardPanelWordsMarkedEdited(panel) || input.artistEdited(panel)) return [];
  const plan = panel.plan;
  return asked.filter((field) => field !== "ltxPackageId" || plan.lane !== undefined);
}
