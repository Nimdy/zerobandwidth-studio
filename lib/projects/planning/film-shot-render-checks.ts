import { transformedCopyIn, type PlanningFinding } from "./planning-findings";
import { motionLineForbiddenWord } from "./director-motion";

/** The camera equipment a still's words may not name: the unambiguous half of `motionForbidden` (a crane is also a bird). */
const STILL_CAMERA_WORDS = /(?<![\p{L}\p{N}_-])(?:cameras?|lens|lenses|tripod|gimbal|steadicam|camera rig)(?![\p{L}\p{N}_-])/iu;
import type { FilmPlanMaterial, FilmScenePlanV1 } from "./film-plan";
import type { FilmShotProposalV1 } from "./film-shot-proposal";
import { filmConnectedInteriors, filmFurnitureWords, filmPlacesConnected, type FilmPassagePlace } from "./film-interiors";

/**
 * WHAT A FILM SHOT LIST MAY NOT BIND, READ OFF THE TEXT THE RENDER WILL GET (owner's film, 2026-11-18). The first shot
 * list that passed every existing check called her "A figure" in eleven of seventeen stills, asked for "a low angle",
 * and ended every camera move on furniture that shot never shows: a "carved stone bench" in twelve shots, "iron
 * railings" in three, "concrete pedestals" at a vault gate. Each is a measured failure, so each is a block: the
 * Director writes the shot again (its repair loop is told why), and nothing here rewrites a word.
 *
 *   FIGURE      "a figure" is drawn as a flat figure-shaped cut-out (MEASURED_REFERENCE §8bz), and beside the
 *               composer's "The woman is at the left third" it names a second subject.
 *   ANGLE       a low or high angle named by adjective renders at eye level (§8u); the location's own views carry
 *               the angle. Saying where the lens is does move it (§8ah), at the cost of the framing.
 *   DESTINATION a move ends on what the model can find in the frame (§8as, §8bo). The still is drawn from this
 *               shot's composed words, so furniture those words never name is drawn in, or the move wanders.
 *               An assigned prop always is composed into the still, so its phrase is always findable.
 *   INSIDE-OUT  on a place designed as an exterior, words that take the shot indoors or light a fire the place lacks
 *               (Four Seasons take 7, 2026-11-22): its still is an edit of an outdoor picture, so a room is invented
 *               around the person or the fire is drawn on the ground. `insideOutWordIn` below lists the words. Since
 *               `film-shots@15` (owner decision C, 2026-11-23) its message names the inside a passage joins to the
 *               place, when the film has one; the block and its words are unchanged.
 *
 * Run on a new answer only (the stage's check), never on a recorded one: an accepted shot list stays readable.
 */
const ANGLES = ["low angle", "high angle", "birds eye", "worms eye"] as const;
const FIGURE_WORD = /(?<![\p{L}\p{N}])figures?(?![\p{L}\p{N}])/iu;

function plain(text: string): string {
  return text.toLowerCase().replace(/['’]/g, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}
function hasPhrase(text: string, phrase: string): boolean {
  const needle = plain(phrase).replace(/^(the|a|an) /, "");
  if (!needle) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(plain(text));
}

/* THE WORD RULES, ONE OWNER EACH. The shot list's findings below and the Lab's Word check (lib/projects/word-risks.ts)
   both read these, so a word one of them flags is a word the other flags. Each returns the first word it finds. */
/** FIGURE: "figure" or "figures", whole. */
export function figureWordIn(text: string): string | null {
  return FIGURE_WORD.exec(text)?.[0] ?? null;
}
/** STILL-CAMERA: camera equipment in a still's words. */
export function stillCameraWordIn(text: string): string | null {
  return STILL_CAMERA_WORDS.exec(text)?.[0] ?? null;
}
/*
 * PACE: A SPEED ON THE PERSON (owner, 2026-12-07: "the AI director should not say things like walking fast slowly
 * because the camera motions conflict"). Shot 10's clip words were the Director's "She walks slowly, moving toward the
 * far ledge.", and the Motion step's own mark said why that is wrong: "slowly" on a person slows the performance and
 * reads as slow motion (the owner's note, 2026-09-20). A speed belongs to nobody's action: the view's travel is the
 * camera sentence's, and the person's action is said by what she does. Read on the subject's motion line only; a world
 * line ("snow drifts slowly") is not a person.
 */
const PACE_WORDS = /(?<![\p{L}\p{N}_-])(?:slowly|slow|slower|quickly|quick|quicker|fast|faster|rapidly|swiftly|hurriedly|briskly|leisurely|unhurriedly|unhurried|in slow motion)(?![\p{L}\p{N}_-])/iu;
/** PACE: a speed word on the subject's motion line. */
export function paceWordIn(text: string): string | null {
  return PACE_WORDS.exec(text)?.[0] ?? null;
}
/*
 * IDLE: A PERSON WHO ONLY WATCHES (owner, 2026-12-07: "the chars should always interact with the location... walking
 * through it or doing something"; 2026-12-06: "seems alot of standing... no real actions"). The owner's four-seasons
 * shot list, written under `film-scenes@8`'s "at most one" standing shot a scene, still gave shot 15 "She pauses,
 * listening to the falling silence." and its clip played as a head turning in front of a backdrop. A subject line that
 * names only a passive verb (pauses, listens, looks, watches, stands, waits...) and no action with the place is a
 * block; a line with an action in it passes whatever else it says ("She kneels and brushes the snow aside, looking up
 * toward the falls."), and a line naming neither is left alone: this reads verbs it knows, never guesses.
 */
const ACTIVE_VERBS = [
  "walk", "walks", "walking", "stride", "strides", "striding", "climb", "climbs", "climbing", "crouch", "crouches", "crouching",
  "kneel", "kneels", "kneeling", "pick", "picks", "picking", "lift", "lifts", "lifting", "throw", "throws", "throwing", "toss",
  "tosses", "tossing", "skip", "skips", "skipping", "brush", "brushes", "brushing", "sweep", "sweeps", "reach", "reaches",
  "reaching", "pull", "pulls", "pulling", "push", "pushes", "pushing", "carry", "carries", "carrying",
  "stepping", "steps onto", "steps into", "steps over", "steps across", "steps down", "steps up", "steps off", "steps out", "crosses", "crossing", "crosses the", "runs along", "runs across", "runs toward", "runs down", "runs up", "wade", "wades", "wading", "running", "jog", "jogs", "hike",
  "hikes", "hiking", "opens", "opening", "touch", "touches", "touching", "cup", "cups", "drink",
  "drinks", "gather", "gathers", "gathering", "tie", "ties", "wrap", "wraps", "dig", "digs",
  "kick", "kicks", "scoop", "scoops", "splash", "splashes", "dip", "dips", "drag",
  "drags", "pluck", "plucks", "snap", "snaps", "lay", "lays", "shake", "shakes", "wipe",
  "wipes", "rub", "rubs", "scrape", "scrapes", "collect", "collects", "pour", "pours", "haul", "hauls",
  "descend", "descends", "ascend", "ascends", "scramble", "scrambles", "hop", "hops", "jump", "jumps", "balance", "balances",
  "trace", "traces", "press", "presses", "grip", "grips", "grab", "grabs", "catch",
  "catches", "raise", "raises", "shade", "shades", "tug", "tugs", "unpack", "unpacks",
  "stack", "stacks", "build", "builds", "feed", "feeds", "wash", "washes", "fold", "folds", "tighten", "tightens",
  "adjust", "adjusts", "moving", "heading",
  "makes her way", "makes his way", "leaves the", "breaks the", "breaks off", "cracks the", "make her way", "ride", "rides", "paddle", "paddles", "swim", "swims",
  "enter", "enters", "approach", "approaches", "follow", "follows", "wander", "wanders",
  "stroll", "strolls", "turn and walk", "sit down", "sits down", "lie down", "lies down",
];
const PASSIVE_VERBS = [
  "pause", "pauses", "pausing", "listen", "listens", "listening", "look", "looks", "looking", "gaze", "gazes", "gazing",
  "watch", "watches", "watching", "stare", "stares", "staring", "stand", "stands", "standing", "sit", "sits", "sitting",
  "wait", "waits", "waiting", "rest", "rests", "resting", "linger", "lingers", "lingering", "remain", "remains",
  "contemplate", "contemplates", "observe", "observes", "admire", "admires", "survey", "surveys", "takes in", "glance",
  "glances", "ponder", "ponders", "reflect", "reflects", "study", "studies", "regard", "regards", "breathe", "breathes",
  "smile", "smiles", "savor", "savors", "savour", "savours", "absorb", "absorbs", "feel", "feels", "close her eyes",
  "closes her eyes", "close his eyes", "closes his eyes",
];
const verbPattern = (verbs: readonly string[]) => new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${[...verbs].sort((a, b) => b.length - a.length).map((verb) => verb.replace(/ /g, "\\s+")).join("|")})(?![\\p{L}\\p{N}_-])`, "iu");
const ACTIVE = verbPattern(ACTIVE_VERBS);
const PASSIVE = verbPattern(PASSIVE_VERBS);
/** IDLE: the passive verb a subject line names when it names no action with the place, else null. */
export function idleWordIn(text: string): string | null {
  if (ACTIVE.test(text)) return null;
  return PASSIVE.exec(text)?.[0] ?? null;
}
/** BREATH: breathing named anywhere a shot's words go; the Motion step's mark and the Word check's (`prompt-advisories`). */
const BREATH_WORDS = /(?<![\p{L}\p{N}_-])(?:breathe|breathes|breathing|breath|breaths)(?![\p{L}\p{N}_-])/iu;
export function breathWordIn(text: string): string | null {
  return BREATH_WORDS.exec(text)?.[0] ?? null;
}
/** ANGLE: a camera angle named by adjective, as the list above spells it ("birds eye" also matches "bird's-eye"). */
export function angleWordIn(text: string): string | null {
  return ANGLES.find((word) => hasPhrase(text, word)) ?? null;
}

/*
 * INSIDE-OUT: WORDS THAT TAKE AN OUTDOOR PLACE'S SHOT INDOORS (Four Seasons take 7, 2026-11-22). The story went into a
 * cabin, and the cabin was designed as an exterior: a hillside with a door. A Film still is an edit of the place's
 * picture, and that picture cannot become the room behind the door. Shot 39's still words ("the warm glow of the
 * interior") drew her in an invented doorway, and its clip, started from that still, turned into an invented room;
 * shot 40's clip line ("Firelight flickers gently across the room's edges.") drew two bonfires on the snow. So on a
 * place designed as an exterior these words are a block. Nothing here rewrites them.
 *
 * Each word is matched whole, as STILL-CAMERA's are: a letter, digit, underscore or hyphen on either side makes another
 * word ("roomy", "bedroom", "mushroom", "firewood", "fireflies", "fire-red maples"); an apostrophe does not ("the room's
 * edges" is a room).
 *
 *   indoors  interior(s), indoor, indoors, fireplace(s), hearth(s), kitchen(s): each names the inside of a building.
 *            room(s) only after a determiner, with up to two describing words between ("the room", "a single room",
 *            "the cabin's main room"): without one, or after "leaving", "plenty of" and the like, "room" is space
 *            ("leaving room above her head", "room to breathe").
 *   inside   only where someone IS inside: a verb of staying (stand, wait, sit, pause, linger, remain, stay, settle;
 *            any tense), up to three adverbs ("stands quietly"), then "inside", either on its own ("she waits inside.")
 *            or before a building with up to three describing words ("stands inside the old timber cabin"). Going in
 *            is not read: on the accepted lists of takes 3-6, none of the four shots whose words went in ("steps
 *            inside", "stepping inside", "pushes the cabin door open and steps inside the timber cabin") rendered an
 *            interior; each stayed outdoors or went through the door with the view outside, as take 7's shot 38 did.
 *            (Take 7 shot 39's "moves fully inside the cabin" did turn into a room, but from a still its "interior"
 *            had already drawn inside a doorway, which the indoor words catch.) The one shot whose words stood inside
 *            (take 6 shot 32, "She stands inside the timber cabin") drew an invented room. "is inside" is not read
 *            either: "the glow is inside the cabin" is the light's, not hers.
 *            So never "inside the frame" or "inside the stone circle" (not a building), never "inside it" or "inside
 *            them" (a light burning inside a lantern is the prompts' own measured wording), never "inside out", and
 *            never "from inside" or a light "glowing inside the cabin".
 *   fire     fire(s), flames, firelight, firelit, bonfire(s), campfire(s), ember(s): a fire the picture lacks is drawn
 *            burning on the ground. A single "flame" is left out: it is a lantern's or a candle's, a light the place
 *            already has. None is flagged when a fire stands among the place's own names.
 *
 * The place's own names (its furniture and lights, and the shot's assigned props) are masked before the indoor and fire
 * words are read, so a "kitchen garden" or a "stone fire pit" the place was designed with is its own vocabulary, and a
 * fire among them lets the fire words stand. Someone inside is read in the words as written: the place's own building
 * is still a building to be in (take 6's "timber cabin" is that place's furniture, and "stands inside the timber
 * cabin" drew the inside of it).
 */
const WORD_START = String.raw`(?<![\p{L}\p{N}_-])`, WORD_END = String.raw`(?![\p{L}\p{N}_-])`;
const DETERMINER = "the|a|an|this|that|her|his|their|its|one|each|every|another";
const INSIDE_OUT_INDOORS = "interiors?|indoors?|fireplaces?|hearths?|kitchens?";
const INSIDE_OUT_FIRE = "fires?|flames|fire-?light|fire-?lit|bonfires?|campfires?|embers?";
const INSIDE_OUT_STAYING = ["stand", "stands", "stood", "standing", "wait", "waits", "waited", "waiting", "sit", "sits", "sat", "sitting",
  "pause", "pauses", "paused", "pausing", "linger", "lingers", "lingered", "lingering", "remain", "remains", "remained", "remaining",
  "stay", "stays", "stayed", "staying", "settle", "settles", "settled", "settling"].join("|");
/** Words that end a describing run: a "room" or a building named after one of these is not the one the determiner names. */
const NOT_DESCRIBING = `${DETERMINER}|these|those|to|of|and|or|by|at|in|on|with|from|into|onto|toward|towards|near|beside|past|through`;
/** "leaving room", "plenty of room", "room to breathe": room as space. */
const ROOM_AS_SPACE = "leave|leaves|leaving|left|give|gives|giving|make|makes|making|enough|more|less|no|some|little|elbow|head|breathing|standing";
const DESCRIBING = (most: number, also = "") => String.raw`(?:(?!(?:${NOT_DESCRIBING}${also})${WORD_END})[\p{L}\p{N}'’-]+\s+){0,${most}}`;
const INSIDE_OUT_ADVERB = String.raw`\p{L}+ly|back|just|fully|right|straight|further|farther|deeper|halfway|all\s+the\s+way`;
const INSIDE_OUT_BUILDINGS = ["cabin", "cottage", "house", "farmhouse", "home", "hut", "barn", "building", "lodge", "shack", "shed", "chapel",
  "church", "hall", "inn", "tavern", "cafe", "café", "shop", "store", "station", "temple", "greenhouse", "tent", "cave", "shelter", "structure"].join("|");
/** What follows an "inside" that is not someone in a building: a determiner (a thing named after it that is not a building), a pronoun, "out". */
const NOT_ON_ITS_OWN = `${DETERMINER}|these|those|my|our|your|it|them|itself|themselves|him|himself|herself|me|us|you|out`;
const INSIDE_OUT_PATTERNS: readonly (readonly ["indoors" | "fire" | "inside", RegExp])[] = [
  ["indoors", new RegExp(`${WORD_START}(?:${INSIDE_OUT_INDOORS})${WORD_END}`, "giu")],
  ["indoors", new RegExp(String.raw`(?<=${WORD_START}(?:${DETERMINER})\s+${DESCRIBING(2, `|${ROOM_AS_SPACE}`)})rooms?${WORD_END}`, "giu")],
  ["fire", new RegExp(`${WORD_START}(?:${INSIDE_OUT_FIRE})${WORD_END}`, "giu")],
  ["inside", new RegExp(String.raw`${WORD_START}(?:${INSIDE_OUT_STAYING})(?:\s+(?:${INSIDE_OUT_ADVERB})){0,3}\s+inside`
    + String.raw`(?:\s+(?:${DETERMINER})\s+${DESCRIBING(3)}(?:${INSIDE_OUT_BUILDINGS})(?:es|s)?${WORD_END}|${WORD_END}(?!\s+(?:${NOT_ON_ITS_OWN})${WORD_END}))`, "giu")],
];
const FIRE_NAMED = new RegExp(`${WORD_START}(?:${INSIDE_OUT_FIRE}|fireplaces?|hearths?)${WORD_END}`, "iu");

/** The text with each of the place's own names blanked out where it stands, whole and case aside, so offsets keep. */
function withOwnNamesMasked(text: string, own: readonly string[]): string {
  const names = [...new Set(own.flatMap((name) => [name.trim(), name.trim().replace(/^(?:the|a|an)\s+/i, "")]).filter(Boolean))].sort((a, b) => b.length - a.length);
  let out = text;
  for (const name of names) {
    const spaced = name.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${spaced}(?![\\p{L}\\p{N}])`, "giu"), (match) => " ".repeat(match.length));
  }
  return out;
}

/** Does a fire stand among the place's own names (its furniture or lights, or the shot's assigned props)? */
export function insideOutFireNamed(own: readonly string[]): boolean {
  return own.some((name) => FIRE_NAMED.test(name));
}

/** The first words of the given kinds in `text`, exactly as written, else null: the indoor and fire words read with `own` masked, someone inside as written. */
function firstInsideOutWord(text: string, own: readonly string[], kinds: readonly ("indoors" | "fire" | "inside")[]): string | null {
  const masked = withOwnNamesMasked(text, own);
  let first: { start: number; end: number } | null = null;
  for (const [kind, pattern] of INSIDE_OUT_PATTERNS) {
    if (!kinds.includes(kind)) continue;
    pattern.lastIndex = 0;
    const match = pattern.exec(kind === "inside" ? text : masked);
    if (!match) continue;
    const start = match.index, end = start + match[0].length;
    if (!first || start < first.start || (start === first.start && end > first.end)) first = { start, end };
  }
  return first ? text.slice(first.start, first.end) : null;
}

/**
 * INSIDE-OUT: the first words in `text` that take an outdoor place's shot indoors, exactly as written, else null. `own`
 * is the place's own names (its furniture and lights, and the shot's assigned props): masked before the indoor and fire
 * words are read, and a fire among them lets the fire words stand. The caller runs it only where the place is designed
 * as an exterior.
 */
export function insideOutWordIn(text: string, own: readonly string[] = []): string | null {
  return firstInsideOutWord(text, own, insideOutFireNamed(own) ? ["indoors", "inside"] : ["indoors", "fire", "inside"]);
}

/**
 * BEING INDOORS, WITHOUT THE FIRE WORDS (owner decision C, 2026-11-23): INSIDE-OUT's indoor and someone-inside grammar,
 * the one owner of it, for the planning stages that come before a shot's words exist. The pitch asks it of the story's own
 * scene (PITCH-INSIDE, `film-look@7`) and the scene timing of each slot's intention (SCENE-INSIDE-OUT, `film-scenes@4`):
 * an inside moment needs a place that is an inside. A fire is left out here: a campfire on a shore is outdoors, and
 * whether the place has one is the shot list's question, where its furniture and lights are known. Going in is not read,
 * exactly as INSIDE-OUT does not read it: "opens the door, and enters the cabin" is the outside's last moment.
 */
export function indoorWordIn(text: string, own: readonly string[] = []): string | null {
  return firstInsideOutWord(text, own, ["indoors", "inside"]);
}

/** Is this INSIDE-OUT word a fire (else it takes the shot indoors)? */
function insideOutIsFire(word: string): boolean {
  return new RegExp(`^(?:${INSIDE_OUT_FIRE})$`, "iu").test(word.trim());
}

/**
 * What each word rule says outside a shot list, for the Lab's Word check: the findings' own messages name a shot and
 * the Film composer ("so it is left out of the clip's words", "the composed text already places the person"), which
 * is not true of words the artist binds verbatim. The severity is the shot list's (`filmShotRenderFindings`).
 */
export const FILM_SHOT_WORD_RULES = Object.freeze({
  FIGURE: Object.freeze({
    severity: "block" as const,
    reason: "\"A figure\" is drawn as a flat figure-shaped cut-out, and where a person is already in the picture it can read as a second one. Refer to a person as \"she\", \"he\", \"the woman\" or \"the man\", and name anyone else by the kind of person.",
    measuredRef: "MEASURED_REFERENCE §8bz; the owner's film, 2026-11-18: \"A figure\" in eleven of seventeen still instructions",
  }),
  "STILL-CAMERA": Object.freeze({
    severity: "block" as const,
    reason: "A camera named in a picture's words is drawn as one. Describe what the picture shows (where she is and what is around her), never the camera or the lens.",
    measuredRef: "AGENTS.md: a named camera is drawn as one; Four Seasons take 3, 2026-11-20: \"petals drifting past the lens\" and \"The camera holds\" reached still prompts",
  }),
  "MOTION-WORD": Object.freeze({
    severity: "block" as const,
    reason: "A clip's words may not name camera equipment, ask the view to hold still, or carry a generated identifier: equipment is drawn, asking for stillness does not hold, and an identifier is drawn as a caption. Say a direction by the place, and a pause by what still moves.",
    measuredRef: "AGENTS.md: \"Locked-off tripod shot.\" drew a tripod (2026-09-20), stillness held 5 of 12 (MEASURED_REFERENCE §8r); an identifier in a clip line (2026-09-25, director-motion.ts)",
  }),
  PACE: Object.freeze({
    severity: "block" as const,
    reason: "A speed on the person (\"walks slowly\", \"runs fast\") changes the performance, not the shot: \"slowly\" reads as slow motion, and it works against the view's own travel. Say what she does and where she goes; the clip's length and the move set the pace.",
    measuredRef: "the owner's note, 2026-09-20: \"motion seems slower than usual\" on \"turns her head slowly\"; the owner, 2026-12-07: \"should not say things like walking fast slowly\"",
  }),
  IDLE: Object.freeze({
    severity: "block" as const,
    reason: "A person who only stands, waits, looks or listens reads as pasted in front of the place, and the clip has nothing to show but a head turning. Give her something to do with the place: walk through it, or do something visible with its ground, water, weather, plants or a prop.",
    measuredRef: "the owner's film, 2026-12-07: shot 15's \"She pauses, listening to the falling silence.\" played as a head turn on a backdrop; the owner: \"the chars should always interact with the location... walking through it or doing something\"",
  }),
  BREATH: Object.freeze({
    severity: "block" as const,
    reason: "\"Breathing\" renders heavy, distracting breaths in a clip, and the same word in a still's words is marked by the Word check. Say what she does instead.",
    measuredRef: "the owner's note on the first SIGNAL cut: \"they are breathing heavy with deep breaths\"; the owner's film, 2026-12-07: shot 15's \"Her breath hangs in the cold air\"",
  }),
  ANGLE: Object.freeze({
    severity: "block" as const,
    reason: "A camera angle named by adjective renders at eye level: it was measured not to move the lens. Saying where the lens is does move it, at the cost of the framing.",
    measuredRef: "MEASURED_REFERENCE §8u, §8ah",
  }),
  "INSIDE-OUT": Object.freeze({
    severity: "block" as const,
    reason: "This place is outdoors, and its still is an edit of its outdoor picture, which cannot become the inside of a building. Words that put the shot indoors (a room, the interior, a fireplace, standing inside) invent a doorway or a room around the person, and a fire the place does not have is drawn burning on the ground. End the scene at the door, or give the inside its own place.",
    measuredRef: "Four Seasons take 7, 2026-11-22: \"the warm glow of the interior\" drew a doorway around her and \"moves fully inside the cabin\" turned the clip into a room (shot 39); \"Firelight flickers gently across the room's edges.\" drew two bonfires on the snow (shot 40)",
  }),
});
export type FilmShotWordRuleCode = keyof typeof FILM_SHOT_WORD_RULES;

export function filmShotRenderFindings(proposal: FilmShotProposalV1, material: FilmPlanMaterial): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  proposal.plan.shots.forEach((shot, at) => {
    const visual = shot.visual;
    /* INSIDE-OUT reads only a place designed as an exterior: an interior is its own picture, and a place designed before
       `setting` existed says nothing either way. Its own names are the furniture and lights, and this shot's props. */
    const place = material.places.find((row) => row.id === visual.placeId);
    const outdoors = place?.setting === "exterior" ? place : null;
    const own = outdoors ? [...outdoors.furniture, ...(outdoors.practicalLights ?? []),
      ...material.props.props.filter((row) => visual.props.includes(row.id)).map((row) => row.phrase)] : [];
    const lights = outdoors?.practicalLights?.length ? ` (${outdoors.practicalLights.map((light) => `"${light}"`).join(", ")})` : "";
    /* film-shots@15: the inside a passage joins to this place, when the film has one (film-design-place@8). The block
       stands: a shot list cannot move a shot to another place; only the scene timing sets which place a shot is in. */
    const inside = outdoors ? filmConnectedInteriors(material.places, outdoors.id)[0] ?? null : null;
    const insideWay = inside ? `${inside.place.name} is that inside, through ${filmFurnitureWords(inside.through)}, and only the scene timing sets a shot there: end this shot at the door, or move the moment inside in the scene timing.` : null;
    const fields = [
      { path: `shots[${at}].visual.words`, text: visual.words },
      ...(visual.motion.subject ? [{ path: `shots[${at}].visual.motion.subject`, text: visual.motion.subject }] : []),
      ...visual.motion.envStems.map((text, index) => ({ path: `shots[${at}].visual.motion.envStems[${index}]`, text })),
    ];
    for (const field of fields) {
      const figure = figureWordIn(field.text);
      if (figure) findings.push({ code: "FIGURE", severity: FILM_SHOT_WORD_RULES.FIGURE.severity, path: field.path, match: figure,
        message: `In shot ${at + 1}, "${figure}" is drawn as a flat figure-shaped cut-out, and the composed text already places the person. Refer to a cast person as "she", "he", "the woman" or "the man"; name anyone else by the kind of person.` });
      /* A STILL'S WORDS NAME NO CAMERA EITHER (Four Seasons take 3, 2026-11-20: "petals drifting past the lens", and six
         shots opening "The camera holds / tracks / pushes in…", reached still prompts; a named camera is drawn as one,
         AGENTS.md). Only the equipment: a still is still, so stillness words are a motion line's matter. */
      const camera = field.path.endsWith(".visual.words") ? stillCameraWordIn(field.text) : null;
      if (camera) findings.push({ code: "STILL-CAMERA", severity: FILM_SHOT_WORD_RULES["STILL-CAMERA"].severity, path: field.path, match: camera,
        message: `In shot ${at + 1}, the still's words name "${camera}", and a camera named in a picture's words is drawn as one. Describe what the picture shows instead: where she is and what is around her ("She walks down the path toward the gate, the house behind her"), never the camera or the lens.` });
      const forbidden = field.path.includes(".motion.") ? motionLineForbiddenWord(field.text) : null;
      if (forbidden) findings.push({ code: "MOTION-WORD", severity: FILM_SHOT_WORD_RULES["MOTION-WORD"].severity, path: field.path, match: forbidden,
        message: `In shot ${at + 1}, the motion line ${JSON.stringify(field.text)} contains "${forbidden}", which a motion line may not use (camera equipment, a stillness request or a generated identifier), so it is left out of the clip's words. Rewrite the line without it: say a direction by the place ("walks away toward the tree line"), and a pause by what still moves while she waits ("She waits at the jetty as the wind stirs her hair."), never "stands still" or "motionless".` });
      /* A COPY OF HER IS DRAWN AS A SECOND PERSON (MEASURED_REFERENCE §8ag; Four Seasons take 6, 2026-11-21: shot 22's clip
         words had "her reflection catching in the still water below"). The planning prose check (COPY) never read the shot
         list's own words; this is the same vocabulary, on the still and clip words. */
      const copies = transformedCopyIn(field.text);
      if (copies.length) findings.push({ code: "COPY", severity: "block", path: field.path, match: copies[0],
        message: `In shot ${at + 1}, "${copies[0]}" is a copy of the person, and a reflection, shadow or mirror image of a person is drawn as a second person (in testing, a reflection became another man and a pair of legs). Say what the water or the light does with nobody in it.` });
      const pace = field.path.endsWith(".motion.subject") ? paceWordIn(field.text) : null;
      if (pace) findings.push({ code: "PACE", severity: FILM_SHOT_WORD_RULES.PACE.severity, path: field.path, match: pace,
        message: `In shot ${at + 1}, the motion line ${JSON.stringify(field.text)} gives her a speed ("${pace}"). A speed on the person changes the performance: "slowly" reads as slow motion, and it works against the view's own travel. Rewrite the line without any speed word: say what she does and where she goes ("She walks along the stone path toward the far ledge."), and let the clip's length and the move set the pace.` });
      const idle = field.path.endsWith(".motion.subject") ? idleWordIn(field.text) : null;
      if (idle) findings.push({ code: "IDLE", severity: FILM_SHOT_WORD_RULES.IDLE.severity, path: field.path, match: idle,
        message: `In shot ${at + 1}, the motion line ${JSON.stringify(field.text)} has her only "${idle}", and a person who only watches reads as pasted in front of the place. Rewrite it as something she does with the place: walking through it ("She walks along the stone path toward the far ledge."), or a physical action with its ground, water, weather, plants or a prop ("She kneels and brushes the snow from a rock.", "She skips a flat stone across the water."). She may still look or listen while she does it.` });
      const breath = breathWordIn(field.text);
      if (breath) findings.push({ code: "BREATH", severity: FILM_SHOT_WORD_RULES.BREATH.severity, path: field.path, match: breath,
        message: `In shot ${at + 1}, "${breath}" names her breathing: in a clip it renders heavy, distracting breaths. Remove it and say what she does instead.` });
      const angle = angleWordIn(field.text);
      if (angle) findings.push({ code: "ANGLE", severity: FILM_SHOT_WORD_RULES.ANGLE.severity, path: field.path, match: angle,
        message: `In shot ${at + 1}, "${angle}" renders at eye level: a camera angle named by adjective was measured not to move the lens. Remove it; the location's own views carry the angle.` });
      const indoors = outdoors ? insideOutWordIn(field.text, own) : null;
      if (outdoors && indoors) findings.push({ code: "INSIDE-OUT", severity: FILM_SHOT_WORD_RULES["INSIDE-OUT"].severity, path: field.path, match: indoors,
        message: insideOutIsFire(indoors)
          ? `In shot ${at + 1}, "${indoors}" names a fire that ${outdoors.name} does not have. ${outdoors.name} is outdoors, and the shot's still is an edit of its outdoor picture, so the fire is drawn burning on the ground (in testing, two bonfires on the snow). ${insideWay ? `Light the shot with what the place has${lights}. ${insideWay}` : `Light the shot with what the place has${lights}, or give the inside its own place.`}`
          : `In shot ${at + 1}, "${indoors}" takes the shot indoors, but ${outdoors.name} is outdoors, and the shot's still is an edit of its outdoor picture, which cannot become the inside: a doorway or a room is invented in it (in testing, a doorway was drawn around her, and the clip turned into a room nobody designed). ${insideWay ?? "End the scene at the door, or give the inside its own place."}` });
    }
    const destination = visual.motion.destination;
    /* film-panel@3 composes the move to end only on what the still names, and notes any change (film-compose). */
    if (!destination || !["film-panel@1", "film-panel@2"].includes(proposal.preview.composerVersion ?? "film-panel@2")) return;
    const prop = material.props.props.some((row) => visual.props.includes(row.id) && row.phrase === destination);
    const still = proposal.preview.shots[at]?.stillInstruction ?? "";
    if (prop || hasPhrase(still, destination)) return;
    const shown = (place?.furniture ?? []).filter((thing) => hasPhrase(still, thing));
    const props = material.props.props.filter((row) => visual.props.includes(row.id)).map((row) => row.phrase);
    const legal = [...shown, ...props];
    findings.push({ code: "DESTINATION", severity: "block", path: `shots[${at}].visual.motion.destination`, match: destination,
      message: `In shot ${at + 1}, the camera ends on "${destination}", which the shot's picture never shows: its still is drawn from the shot's words${visual.facetId ? ` and the "${visual.facetId}" paragraph` : " and the place paragraph"}, and they never name it. A move must end on something in the frame, or the model draws one in. ${legal.length ? `Shot ${at + 1} shows: ${legal.map((row) => JSON.stringify(row)).join(", ")}.` : `Nothing shot ${at + 1}'s words name is furniture of the place.`} Either end the move on one of those, or describe the destination in visual.words.` });
  });
  return findings;
}

/**
 * SCENE-INSIDE-OUT AND SCENE-PASSAGE: THE SAME GRAMMAR, AT THE SCENE TIMING (`film-scenes@4`, owner decision C,
 * 2026-11-23). Take 7's timing set "Bandwidth steps inside, the warm glow of the interior welcoming her into the space."
 * and "Wide of the interior with fireplace light" on its hillside place, before any shot's words existed, and INSIDE-OUT
 * could only find them at the shot list, after the film's places were fixed. The timing is where a moment is given its
 * place, so it is read there too, on a new timing only (the stage's check): a recorded timing reads, validates and is
 * accepted as it was.
 *
 *   SCENE-INSIDE-OUT  a block: a slot's intention at a place designed "exterior", or a scene's whose slots are all at
 *                     such places, that is inside a building (`indoorWordIn`; going in is not read, nor a fire), the
 *                     places' own furniture and lights masked. A place designed before `setting` says nothing either way.
 *                     The message names the inside a passage connects to the place (`filmConnectedInteriors`), or says
 *                     the film has none.
 *   SCENE-PASSAGE     a report: one scene whose shots move between two places no passage joins. It plays as a cut, not
 *                     as a walk through a door.
 */
export function filmSceneInteriorFindings(plan: Pick<FilmScenePlanV1, "scenes">, places: readonly FilmPassagePlace[]): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  const byId = new Map(places.map((place) => [place.id, place]));
  const outdoors = (placeId: string) => byId.get(placeId)?.setting === "exterior" ? byId.get(placeId)! : null;
  const own = (rows: readonly FilmPassagePlace[]) => rows.flatMap((place) => [...place.furniture, ...(place.practicalLights ?? [])]);
  const named = (id: string) => byId.get(id)?.name ?? id;
  const fix = (place: FilmPassagePlace) => {
    const inside = filmConnectedInteriors(places, place.id)[0];
    if (!inside) return `${place.name} is outdoors, its picture cannot become the room behind its door, and this film has no inside for it. End the scene at the door and say so in the intention, or give the inside its own place in the look.`;
    const door = filmFurnitureWords(inside.through);
    return `${place.name} is outdoors, and its picture cannot become the room behind its door. ${inside.place.name} is that inside, through ${door}: set the moment there, in the shots after the one that goes through ${door}.`;
  };
  plan.scenes.forEach((scene, at) => {
    scene.slots.forEach((slot, k) => {
      const place = outdoors(slot.placeId);
      const word = place ? indoorWordIn(slot.intention, own([place])) : null;
      if (place && word) findings.push({ code: "SCENE-INSIDE-OUT", severity: "block", path: `scenes[${at}].slots[${k}].intention`, match: word,
        message: `Shot ${k + 1} of scene ${scene.sceneNumber} is set at ${place.name}, but its intention is inside ("${word}"). ${fix(place)}` });
    });
    (scene.sequences ?? []).forEach((sequence, j) => {
      const slots = scene.slots.slice(sequence.firstSlot, sequence.firstSlot + sequence.slotCount);
      const set = [...new Set(slots.map((slot) => slot.placeId))].map(outdoors);
      if (set.length && set.every((place) => place !== null)) {
        const word = indoorWordIn(sequence.intention, own(set as FilmPassagePlace[]));
        if (word) findings.push({ code: "SCENE-INSIDE-OUT", severity: "block", path: `scenes[${at}].sequences[${j}].intention`, match: word,
          message: `The scene "${sequence.title}" happens only outdoors, but its intention is inside ("${word}"). ${fix(set[set.length - 1]!)}` });
      }
      for (let k = 1; k < slots.length; k += 1) {
        const a = slots[k - 1].placeId, b = slots[k].placeId;
        if (a === b || filmPlacesConnected(places, a, b)) continue;
        findings.push({ code: "SCENE-PASSAGE", severity: "report", path: `scenes[${at}].sequences[${j}]`, match: `${a} > ${b}`,
          message: `The scene "${sequence.title}" moves from ${named(a)} to ${named(b)} between shots ${sequence.firstSlot + k} and ${sequence.firstSlot + k + 1}, and no passage leads from one into the other, so it plays as a cut, not a walk through a door. Split the scene there, or give one of the places the furniture that leads into the other.` });
      }
    });
  });
  return findings;
}
