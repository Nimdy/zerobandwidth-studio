import { composeVisualPanel, composedPlaceParagraph, type DirectorComposedPanel, type DirectorComposeProblem, type FilmOpenerJoin } from "./compose-panel";
import { composeDirectorMotionText, withArticle } from "./director-motion";
import { directorStillTextRefusal } from "./director-still";
import { filmPanelMetadataForShot } from "./film-panel-metadata";
import { readFilmShotPlan, type FilmPlanMaterial, type FilmScenePlanV1, type FilmShotPlanV1 } from "./film-plan";
import { blockingSceneOfSlot, continuityFacesAwayToward, shotTextNames, type FilmSceneBlockingV1 } from "./film-continuity";
import { FILM_COMPOSER_VERSIONS, type FilmComposerVersion, type FilmPanelMetadataV1 } from "@/lib/projects/film-board-types";
import { STORYBOARD_MAX_BEAT_CHARS, storyboardShotSizeClause } from "@/lib/projects/storyboard-board-types";
import { filmShotAdapterLane, filmShotAdapterLine, type FilmShotAdapterV1, type FilmTrainedAdapterV1 } from "@/lib/projects/film-adapter-lane";
import { promptCarriesTrigger } from "@/lib/adapters/adapter-registry";

/** The composer new proposals use. A recorded proposal is recomposed with the version it names (see `film-board-types`). */
export const FILM_COMPOSER_VERSION: FilmComposerVersion = "film-panel@14";

const OBJECTIVE: Readonly<Record<string, string>> = { he: "him", she: "her", they: "them", it: "it" };
/**
 * THE PLANNED SIZE, SAID (film-panel@2, 2026-11-19). The shot list plans a size for every shot, and the board keeps it
 * as the panel's `shotSize`; a sketch or a board-built still appends the size clause from that field. A Film still is
 * bound from its recorded draft instead, which was the finish and the panel's words alone, so the size never reached a
 * still: the Four Seasons film planned wide, medium and close and drew twelve full-figure wides. This is the board's
 * own measured clause (`STORYBOARD_SHOT_SIZES`: a physical description, never the shot's name), with the person the
 * composer already names by form in place of "The figure", which the still lane draws as a cut-out (§8bz).
 *
 * Only for one person in shot, the case the panel keeps a size for: an ensemble's size is already in its words, an
 * empty shot's words carry the view, and the detail clause names hands and equipment, which a Film shot never asked
 * for, so a detail shot's words carry its framing.
 */
export function filmShotSizeSentence(size: string, referent: string | null | undefined, pronoun: string | null, seenFromBehind = false): string {
  if (!referent || !["wide", "medium", "close"].includes(size)) return "";
  const sentence = storyboardShotSizeClause(size as "wide" | "medium" | "close").replace(/^The figure /, `${referent} `)
    .replace(/\baround them\b/, `around ${OBJECTIVE[pronoun ?? "they"] ?? "them"}`);
  return seenFromBehind ? filmSizeSentenceSeenFromBehind(sentence) : sentence;
}
/**
 * A BACK VIEW ASKS FOR NO FACE (film-panel@7, 2026-11-20, MEASURED_REFERENCE §8cz). The medium and close size sentences
 * end on the face ("the face large enough to read clearly"), and with "seen from behind" after them the face won: shot 5
 * came back facing the lens at its own seed, with and without the jeans named, and without only that clause it came back
 * with her back to us, both times. Shot 10 at its own seed was turned either way, more fully without it. So a still
 * composed from behind keeps its size and drops the face it cannot show.
 */
export function filmSizeSentenceSeenFromBehind(sentence: string): string {
  return sentence.replace(/, the face large enough to read clearly\./, ".").replace(/, the face large and the background soft behind\./, ", the background soft behind.");
}
/**
 * THE PICTURE SHOWS THE PLACE; THE WORDS NO LONGER RE-DESCRIBE IT (film-panel@4, 2026-11-20). The board composer ends
 * every panel with the place's (or a facet's) paragraph, verbatim, because a sketch is drawn from words alone. A Film
 * still is an edit of the place's kept picture (Image 1), and words beat the picture where they disagree (AGENTS.md:
 * "no description beats a wrong description"). Take 2's autumn facet said the bridge's "flat slabs aligned in a steady
 * line" while the picture had drawn an arched stone bridge, and every autumn still built a different flat crossing: a
 * slab platform, a cross-shaped causeway, a boardwalk. Two shots at their own seeds, the accepted words against the
 * same words without the facet paragraph (§8cv): with it, a cross-shaped slab platform in front of a head-to-toe figure
 * planned waist up, and two slab walls; without it, the picture's own road, gate, bench and arched bridge, and the
 * planned waist-up size. So a Film still binds the panel's words without that paragraph; the board's sketch keeps it.
 */
export function filmStillWithoutPlaceParagraph(sketchPrompt: string, paragraph: string): string {
  if (!paragraph) return sketchPrompt;
  const at = sketchPrompt.lastIndexOf(paragraph);
  if (at < 0) return sketchPrompt;
  return `${sketchPrompt.slice(0, at).replace(/\s+$/, "")}${at + paragraph.length < sketchPrompt.length ? " " + sketchPrompt.slice(at + paragraph.length).replace(/^\s+/, "") : ""}`.trim();
}
/**
 * THE CAMERA ENDS ON WHAT THE PICTURE SHOWS (film-panel@3, 2026-11-19). The blocking derives where a move ends: what
 * the person in frame ends up looking at, else where they end up standing. A walk ends somewhere the opening still does
 * not show, so the Four Seasons take 2 shot list carried eleven DESTINATION blocks after one Fix, and two clips drew the
 * unseen "fence post" into the foreground over her face (§8as/§8bo: the model draws what it is told to find). So the
 * move keeps its destination when the still names it (or it is an assigned prop, which the still always names: by its
 * phrase, or from @13 by the words' own shorter form of it, `propNamedShorter`), else it
 * ends on the set-up's own target or the first of the place's furniture the still names, else it names no end and the
 * move is left to the model. Each change is a note the artist reads. @1/@2 proposals compose as they were recorded.
 */
export function filmShownDestination(input: { readonly derived: string | null; readonly still: string; readonly propPhrases: readonly string[]; readonly setupToward: string | null; readonly furniture: readonly string[] }): string | null {
  const { derived, still } = input;
  if (!derived || input.propPhrases.includes(derived) || shotTextNames(still, derived)) return derived;
  return [input.setupToward, ...input.furniture].find((thing): thing is string => !!thing && shotTextNames(still, thing)) ?? null;
}
/**
 * A PUSH-IN TOWARD THE PLACE LOSES THE PERSON IN FRAME; NO CAMERA SENTENCE KEEPS THEM (film-panel@9, 2026-11-21,
 * MEASURED_REFERENCE §8dd). Take 5 lost her from frame in 6 of 17 push-ins. Nine of its shots were rendered again in the
 * Lab, same still, words and seed, only the camera sentence changed. "The view pushes slowly in toward the damp stone
 * path" (or the planks, the iron lantern, the wooden stile) sent the camera after the thing and left her: 11 of 12 clips
 * where she did not stand on the line to it, and the twelfth drew the stile across the frame. With NO camera sentence she
 * stayed in frame in 15 of 15, at two seeds, and walked the same way as with the push-in where the push-in kept her. A
 * push toward HER lost her head twice and reversed a walk; a pull-back instead failed 6 of 15. So a Film
 * shot with anyone in frame says no push-in. A pull-back (11 of 11 kept in take 5) and a shot with nobody in it keep
 * their move. A shot whose words would then say nothing at all keeps its push-in, because empty words are refused, never
 * filled. Returns the plan with no destination, or null when the move stands; earlier versions never ask.
 *
 * AND A PULL-BACK LOSES THEM TOO (film-panel@11, 2026-11-22, MEASURED_REFERENCE §8dg). Take 5's eleven pull-backs had
 * kept her, so @9 kept the pull-back, against its own Lab arm (6 of 15 failed). Take 6 bound 21 pull-backs with her in
 * frame (@9 had left out every push-in), and 4 lost her: shots 1, 8, 15 and 16. Those four were rendered again in the
 * Lab with the same still and words, at each shot's seed and at 424242. At 424242, a seed nobody picked for failing,
 * the pull-back lost her in 2 of 4 and left only the back of her head at the frame's edge in a third. The same words
 * without the camera sentence kept her in 8 of 8. Across both measurements, no camera sentence has kept the person in
 * frame 23 of 23. So from @11 a shot with anyone in frame says no camera move at all, with the same empty-words
 * exception. @9 and @10 recompose as recorded (push-ins only).
 */
export function filmMoveLeftToModel(input: {
  /** The shot's presence kind: anyone in frame but "none" holds the move. */
  readonly version: FilmComposerVersion; readonly presence: string;
  readonly plan: FilmComposedPanel["plan"]; readonly names: readonly string[];
}): FilmComposedPanel["plan"] | null {
  const motion = input.plan.motion;
  const at = FILM_COMPOSER_VERSIONS.indexOf(input.version);
  if (at < FILM_COMPOSER_VERSIONS.indexOf("film-panel@9")) return null;
  const pullBackToo = at >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@11");
  if (input.presence === "none" || !motion || (motion.move === "pull-back" && !pullBackToo) || !motion.destination) return null;
  const plan = { ...input.plan, motion: { ...motion, destination: null } };
  return composeDirectorMotionText(plan, input.names).trim() ? plan : null;
}
/**
 * THE STILL SETS WHERE THEY START; THE CLIP'S WORDS SAY WHAT THEY DO AND WHERE THEY GO (film-panel@11, 2026-11-22,
 * MEASURED_REFERENCE §8dg). A clip opens on its still, so a place its words say the person starts at or waits at is
 * already there or is not, and either way the model acts on it. Take 6's shot 15 said "bndwdth waits at the far end of
 * the jetty" and shot 16 "walks from the far end of the jetty toward the benches". Both stills were close shots with
 * her in the foreground, whatever their own words said (§8cy), and a man walked onto the far end of the jetty in 6 of 8
 * Lab clips that carried the phrase. Without it, same still, words and seeds, there was none in 4 of 4, and she stayed
 * in frame. Shot 1's "walks from the heavy wooden door" walked her back INTO the door at both seeds. Without it, she
 * walked out at one seed of two. §8ct (a place named for someone outdoors draws someone standing there) and §8dd (shot 1
 * of take 5 cut to the door its words said she waited at) are the same law.
 *
 * So from @11 the person's motion line loses "from the X" before where they go, and "at the X" after a verb of
 * waiting or standing. The rest of the line is kept word for word, so the result is the measured arm's exact shape:
 * "walks toward the benches", "waits as the ripples …". "away from the X" and "looks at the X" stay: they say a
 * direction and a gaze, not a start. Returns the trimmed plan and what was taken out, or null when nothing was.
 */
const START_VERBS = "waits|stands|sits|pauses|lingers|rests|remains|stays";
const AFTER_THE_START = "to|toward|towards|onto|into|across|through|along|past|over|up|down|back|as|while|and|until|before|where|then|with";
const START_PHRASE = new RegExp(
  `(?:(?<=\\b(?:${START_VERBS})(?:\\s+\\p{L}+ly)?)\\s+at|(?<!\\baway)\\s+from)\\s+(?:the|a|an)\\s+.+?(?=\\s+(?:${AFTER_THE_START})\\b|[,.;:!?]|$)`,
  "giu",
);
/** Each start a person's motion line names, with where it stands: what `filmSubjectWithoutStart` takes out, and the Word check marks. */
export function filmStartPhrasesIn(line: string): { readonly start: number; readonly end: number }[] {
  return [...line.matchAll(START_PHRASE)].map((match) => ({ start: match.index + match[0].length - match[0].trimStart().length, end: match.index + match[0].length }));
}
/**
 * What the composer's clip rules say of words an artist writes by hand, for the Lab's Word check (lib/projects/word-risks.ts):
 * its notes word a planned shot it already changed. Same codes, and the measurement each rule rests on with its scope.
 */
export const FILM_CLIP_WORD_RULES = Object.freeze({
  "push-in-person": Object.freeze({
    reason: "A push-in with someone in frame sends the view after what it names and tends to lose them. With no camera sentence they stayed in frame in every test clip. Say what they do, and leave the camera move out.",
    measuredRef: "MEASURED_REFERENCE §8dd: a push-in toward a thing of the place failed 12 of 12 clips where she was off the line to it and kept her 3 of 3 where she was on it; without one she stayed 15 of 15. One film, one woman, two seeds",
  }),
  "pull-back-person": Object.freeze({
    reason: "A pull-back with someone in frame can lose them: they leave the frame as it widens. With no camera sentence they stayed in frame in every test clip. Say what they do, and leave the camera move out.",
    measuredRef: "MEASURED_REFERENCE §8dg: at a seed nobody picked, it lost her in 2 of 4 clips and left the back of her head in a third; without it she stayed 8 of 8. One film, one woman, two seeds, four shots picked for having failed",
  }),
  "start-named": Object.freeze({
    reason: "This says where the person starts. The still already sets that, and a place named as the start tends to get someone else standing there, or the person walks back to it. Say what they do and where they go.",
    measuredRef: "MEASURED_REFERENCE §8dg: a man stood at the named end of the jetty in 6 of 8 clips that named it and 0 of 4 that did not. One film, one woman, two seeds",
  }),
});
export function filmSubjectWithoutStart(input: {
  readonly version: FilmComposerVersion; readonly presence: string;
  readonly plan: FilmComposedPanel["plan"];
}): { readonly plan: FilmComposedPanel["plan"]; readonly removed: readonly string[] } | null {
  const motion = input.plan.motion;
  if (FILM_COMPOSER_VERSIONS.indexOf(input.version) < FILM_COMPOSER_VERSIONS.indexOf("film-panel@11")) return null;
  if (input.presence === "none" || !motion?.subject) return null;
  const removed = [...motion.subject.matchAll(START_PHRASE)].map((match) => match[0].trim());
  if (!removed.length) return null;
  const subject = motion.subject.replace(START_PHRASE, "");
  return { plan: { ...input.plan, motion: { ...motion, subject } }, removed };
}
/**
 * A WALK THAT ENDS BEHIND A FRONTAL STILL NAMES NO END (film-panel@12, 2026-11-23, MEASURED_REFERENCE §8dk). Four Seasons
 * take 7's farmhouse picture looks at the house from the meadow: the door, the step and the gate stand at the back, a step
 * apart, and the path runs from the gate down to the lens, so leaving the house means walking toward the lens. A still that
 * faces her to the lens draws her already past the step or the gate the plan sends her to (§8cy), and a clip told
 * "bndwdth walks forward and arrives at the wooden gate" turned her round and walked her back into the house. In the Lab,
 * same still, words and seed, at the two seeds nobody picked (424242, 70707), the live words walked her the wrong way in
 * 3 of 4 clips; without the clause ("bndwdth walks forward.") she walked on toward the lens in 4 of 4, and 6 of 6 counting
 * each shot's own seed. Taking the clause out never introduced a failure, and every reproduction was bit-exact.
 *
 * So from @12, for one cast person in frame whose still is frontal (no head turn, or "to-camera", and not turned from
 * behind by @6), the end of a WALK is left out of their motion line when it is the place's furniture standing deeper than
 * the place's nearest depth band (the blocking's zones, measured from the place's wide picture: film-blocking@2,
 * `filmPlaceDepths`). A walk's end is "and arrives at the X" or "and reaches the X", taken out whole, or "to", "toward",
 * "onto", "into" or "up to" the X after a verb of walking in the same clause, taken out alone. The verb and the manner
 * stay, so the line is the measured arm's exact shape: "walks forward and arrives at the wooden gate" becomes "walks
 * forward". What a person looks, turns or reaches toward is not where a walk ends, and stays: "gazing out toward the snowy
 * path" keeps its path.
 *
 * Kept, each measured right in take 7: a back view walking to deeper furniture (shots 12, 15, 29, 32 and 38), and a
 * frontal still whose walk ends in the nearest band (shot 30). Not here, both measured and both failed: taking a bare
 * "away" out of a frontal shot's line (shot 10: wrong way 2 of 2 with or without it), and not turning a person from behind
 * toward what they stand at when their plan turns them to the lens (shot 5: wrong way 2 of 2 either way). Unmeasured, so
 * not here either: a profile or three-quarter head, two people, someone in the distance, or an assigned prop as the end.
 * Returns the trimmed plan and what was taken out, or null when nothing was; earlier versions never ask.
 */
const WALK_VERBS = new Set(("walks walk walking walked steps step stepping stepped moves move moving moved strides stride striding strode "
  + "strolls stroll strolling strolled wanders wander wandering wandered runs run running ran jogs jog jogging jogged hurries hurry hurrying "
  + "hurried advances advance advancing advanced proceeds proceed proceeding proceeded continues continue continuing continued climbs climb "
  + "climbing climbed").split(" "));
/** Where the eyes, the body or a hand points: its target is not where a walk ends (take 3 shot 31, "gazing out toward"). */
const LOOK_VERBS = new Set(("looks look looking looked gazes gaze gazing gazed stares stare staring stared glances glance glancing glanced "
  + "peers peer peering peered watches watch watching watched faces face facing faced turns turn turning turned pivots pivot pivoting "
  + "pivoted leans lean leaning leaned reaches reach reaching reached points point pointing pointed gestures gesture gesturing gestured "
  + "nods nod nodding nodded").split(" "));
/** A word after one of these is a noun ("her steps", "her gaze"), not the clause's verb. */
const NOUN_BEFORE = new Set("the a an her his their its my your our two three few several some these those".split(" "));
const CLAUSE_BREAK = /[,;:.!?]|\b(?:and|as|while|then|but|before|until|so|where|when)\b/giu;
/** Whether the clause a destination closes is a walk: its last verb of walking or looking, nouns aside, is a walk. */
function walkEndsHere(before: string): boolean {
  const clause = before.slice(Math.max(0, ...[...before.matchAll(CLAUSE_BREAK)].map((match) => match.index + match[0].length)));
  const words = clause.match(/\p{L}+/gu) ?? [];
  for (let at = words.length - 1; at >= 0; at--) {
    const word = words[at].toLowerCase();
    if (at > 0 && NOUN_BEFORE.has(words[at - 1].toLowerCase())) continue;
    if (LOOK_VERBS.has(word)) return false;
    if (WALK_VERBS.has(word)) return true;
  }
  return false;
}
/** The spans of a line that end a walk at one piece of furniture: the arrival clause whole, or the destination alone. */
function walkEndSpans(subject: string, furniture: string): { readonly start: number; readonly end: number }[] {
  const name = furniture.trim().replace(/^(?:the|a|an)\s+/i, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  if (!name) return [];
  const thing = `(?:the|a|an)\\s+${name}(?=\\s*[,.;:!?]|\\s*$|\\s+(?:${AFTER_THE_START})\\b)`;
  const arrival = new RegExp(`(?:,?\\s+and\\s+(?:arrives?\\s+at|reach(?:es)?)|,\\s*(?:arriving\\s+at|reaching))\\s+${thing}`, "giu");
  const toward = new RegExp(`\\s+(?:up\\s+to|to|toward|towards|onto|into)\\s+${thing}`, "giu");
  return [...[...subject.matchAll(arrival)], ...[...subject.matchAll(toward)].filter((match) => walkEndsHere(subject.slice(0, match.index)))]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }));
}
export function filmWalkEndBehindFrontal(input: {
  readonly version: FilmComposerVersion; readonly presence: string;
  /** The head the still is composed with: the plan's own, or "from-behind" where @6 turned the person. */
  readonly head: string | null;
  readonly plan: FilmComposedPanel["plan"];
  /** The blocking scene the shot is planned in; null for a list planned without a blocking. */
  readonly scene: Pick<FilmSceneBlockingV1, "zones"> | null;
}): { readonly plan: FilmComposedPanel["plan"]; readonly removed: readonly string[] } | null {
  const motion = input.plan.motion;
  if (FILM_COMPOSER_VERSIONS.indexOf(input.version) < FILM_COMPOSER_VERSIONS.indexOf("film-panel@12")) return null;
  if (input.presence !== "cast" || (input.head !== null && input.head !== "to-camera") || !input.scene?.zones.length || !motion?.subject) return null;
  const line = motion.subject;
  const nearest = Math.min(...input.scene.zones.map((zone) => zone.depth));
  /* The longest names first, so "near end of a wooden jetty" is taken whole before "wooden jetty" could be. */
  const deeper = input.scene.zones.filter((zone) => zone.depth > nearest).map((zone) => zone.furniture).sort((a, b) => b.length - a.length);
  const spans: { readonly start: number; readonly end: number }[] = [];
  for (const furniture of deeper) for (const span of walkEndSpans(line, furniture)) {
    if (!spans.some((kept) => span.start < kept.end && kept.start < span.end)) spans.push(span);
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a.start - b.start);
  let subject = "", from = 0;
  for (const span of spans) { subject += line.slice(from, span.start); from = span.end; }
  subject += line.slice(from);
  return { plan: { ...input.plan, motion: { ...motion, subject } }, removed: spans.map((span) => line.slice(span.start, span.end).trim()) };
}
/**
 * A SHARED PALETTE'S COLOURS ARE LEFT TO THE PICTURES (film-panel@5, 2026-11-20, MEASURED_REFERENCE §8cx). A look whose
 * palette is one group for several places names every place's colours at once ("in white, forest green, amber, rust
 * and grey" for all four seasons), and a Film still binds that list over a place's picture that already shows its own
 * colours. Take 3's autumn stills came out green, and the list recoloured her trousers olive. The same shots at their own
 * seeds without the list, nothing else changed: the picture's red maples and her own jeans, bench, gate and bridge kept.
 * So a still whose place shares its palette group with another place keeps the finish's medium and surface and drops
 * its colours; a place with a group of its own keeps them (unmeasured). The board's sketches keep the whole finish.
 */
export function filmFinishWithoutColours(finish: string, names: readonly string[]): string {
  const at = finish.lastIndexOf("in ");
  if (at < 0 || !names.length || (at > 0 && finish.slice(at - 2, at) !== ", ")) return finish;
  const listed = finish.slice(at + 3).replace(/[.]+\s*$/, "").split(/,\s*|\s+and\s+/).map((name) => name.trim().toLowerCase()).filter(Boolean);
  const own = new Set(names.map((name) => name.trim().toLowerCase()));
  if (listed.length !== own.size || listed.some((name) => !own.has(name))) return finish;
  return finish.slice(0, Math.max(0, at - 2)).trim();
}
/** The finish closed as a sentence, so the picture's first word does not run on from it ("in crimson and orange The woman"). */
function finishSentence(finish: string): string {
  const trimmed = finish.trimEnd();
  return trimmed && !/[.!?]$/.test(trimmed) ? `${trimmed}.` : trimmed;
}
export interface FilmComposedPanel extends DirectorComposedPanel { readonly film: FilmPanelMetadataV1 }
export interface FilmComposedShot {
  readonly shotId: string; readonly slot: number; readonly panel: FilmComposedPanel;
  /** These exact proposed strings must be shown before artifact acceptance; queue time adds nothing. */
  readonly stillInstruction: string; readonly motionInstruction: string;
  /** The trained adapter the motion words were composed for (film-panel@8 and later), or null. */
  readonly adapter: FilmShotAdapterV1 | null;
}
/**
 * THE TRIGGER IS THE SUBJECT (film-panel@8, 2026-11-20, #181 Phase 9; MEASURED_REFERENCE §8co, §8cp). A shot whose one
 * person in frame is a cast member with a finalized trained adapter renders its clip with that adapter, and its motion
 * words name the person by the adapter's trigger, as their subject: "She walks to the gate." is composed as "bndwdth
 * walks to the gate.". The decision is `filmShotAdapterLane`'s, asked once here with the cast's adapters as the
 * proposal's snapshot recorded them, so a recorded proposal recomposes byte for byte; the adapter is recorded beside
 * the words (`draftInstructions.adapter`), and the build pins the adapter lane from it. A subject line the composer
 * drops (a forbidden word or a name) takes its trigger with it, and then the shot renders without the adapter.
 */
function composeTriggeredMotion(input: {
  readonly plan: FilmComposedPanel["plan"];
  readonly names: readonly string[];
  readonly lane: ReturnType<typeof filmShotAdapterLane> | null;
}): { readonly motion: string; readonly adapter: FilmShotAdapterV1 | null; readonly dropped: boolean } {
  const plain = composeDirectorMotionText(input.plan, input.names);
  const lane = input.lane;
  if (!lane?.adapter || !lane.subject || !input.plan.motion) return { motion: plain, adapter: null, dropped: false };
  const motion = composeDirectorMotionText({ ...input.plan, motion: { ...input.plan.motion, subject: lane.subject } }, input.names);
  const opens = motion.trimStart().startsWith(lane.adapter.trigger) && promptCarriesTrigger(motion, lane.adapter.trigger);
  return opens ? { motion, adapter: lane.adapter, dropped: false } : { motion: plain, adapter: null, dropped: true };
}
export type FilmCompositionResult = { readonly ok: true; readonly shots: readonly FilmComposedShot[]; readonly notes: readonly DirectorComposeProblem[] }
  | { readonly ok: false; readonly errors: readonly DirectorComposeProblem[] };
/**
 * A NOTE IS A RECORDED BYTE (2026-11-23). A proposal records its composer's notes in its preview beside the words, and
 * `readFilmShotProposal` recomposes the whole preview with the recorded composer and compares the hash, so a note's
 * wording is as much part of an accepted list as its still words. d231a1e (2026-11-20) took the doubled article out of the
 * seen-from-behind note for every version at once, and take 4's accepted film-panel@7 list, which says "faces the the
 * far end of the path", stopped reading: its board could not be projected or refreshed. So every note the Film composer
 * writes is worded here, by the version that wrote it, and pinned per version (`tests/film-compose-recorded-notes.test.mjs`);
 * a new wording is a new composer version, and the versions before it keep theirs, typos included.
 */
export const FILM_COMPOSER_NOTE_CODES = ["seen-from-behind", "destination-shown", "destination-none", "push-in-person", "pull-back-person",
  "start-named", "walk-end-behind", "trained-adapter", "trained-adapter-not-used", "opener-sentence", "prop-named"] as const;
type FilmComposerNoteOf<Code extends (typeof FILM_COMPOSER_NOTE_CODES)[number], Fields> = { readonly code: Code; readonly slot: number } & Fields;
/** What each note is worded from. `slot` is the shot's 0-based slot; the note names it by its 1-based number. */
export type FilmComposerNoteInput =
  | FilmComposerNoteOf<"seen-from-behind", { readonly toward: string }>
  | FilmComposerNoteOf<"destination-shown", { readonly chosen: string; readonly derived: string }>
  | FilmComposerNoteOf<"destination-none", { readonly derived: string }>
  | FilmComposerNoteOf<"push-in-person" | "pull-back-person", { readonly destination: string }>
  | FilmComposerNoteOf<"start-named" | "walk-end-behind", { readonly removed: readonly string[] }>
  | FilmComposerNoteOf<"trained-adapter", { readonly adapter: FilmShotAdapterV1 }>
  | FilmComposerNoteOf<"trained-adapter-not-used", { readonly dropped: FilmShotAdapterV1 } | { readonly reason: string }>
  /* film-panel@13 and later: what the still's composition changed to keep the planner's words whole (`sentenceJoins`). */
  | FilmComposerNoteOf<"opener-sentence", { readonly join: FilmOpenerJoin; readonly wording: string; readonly asWritten: string; readonly composed: string }>
  | FilmComposerNoteOf<"prop-named", { readonly phrase: string; readonly named: string }>;
const quoted = (rows: readonly string[]) => rows.map((row) => `“${row}”`).join(", ");
export function filmComposerNote(version: FilmComposerVersion, note: FilmComposerNoteInput): DirectorComposeProblem {
  const shot = `Shot ${note.slot + 1}`;
  switch (note.code) {
    case "seen-from-behind": {
      /* film-panel@6 and @7 put "the" before the mark's own words, so a mark that carries its own article read "faces the
         the far end of the path" (take 4's accepted @7 list, recorded on deploy 163). d231a1e reworded it with
         `withArticle`, the gaze phrase's rule, and @8 is the first version every list of which was composed with that: the
         one build that composed @7 with it (deploy 164, dd18f3f, 2026-11-20 17:21–19:35 UTC) recorded no list. */
      const toward = FILM_COMPOSER_VERSIONS.indexOf(version) < FILM_COMPOSER_VERSIONS.indexOf("film-panel@8") ? `the ${note.toward}` : withArticle(note.toward);
      return { code: note.code, message: `${shot}: the person in frame faces ${toward}, beyond where they stand from the camera, so the still shows them from behind.` };
    }
    case "destination-shown": return { code: note.code, message: `${shot}: the camera ends on "${note.chosen}", which its picture shows; the plan's "${note.derived}" is not in it.` };
    case "destination-none": return { code: note.code, message: `${shot}: its picture names nothing for the camera to end on (the plan's "${note.derived}" is not in it), so the move is left to the model.` };
    case "push-in-person": return { code: note.code, message: `${shot}: a push-in toward ${withArticle(note.destination)} with someone in frame leaves them, so the clip's words say no camera move and the move is left to the model.` };
    case "pull-back-person": return { code: note.code, message: `${shot}: a pull-back from ${withArticle(note.destination)} with someone in frame loses them as often as it keeps them, so the clip's words say no camera move and the move is left to the model.` };
    case "start-named": return { code: note.code, message: `${shot}: the clip's words said where the person starts (${quoted(note.removed)}). The still already shows where they are, and a start named in a clip's words is drawn as someone else standing there or walked back to, so the words keep what they do and where they go.` };
    case "walk-end-behind": return { code: note.code, message: `${shot}: its still shows the person facing the camera, already in front of where the clip's words ended the walk (${quoted(note.removed)}). A clip told to end a walk behind them turns them round and walks them back to it, so the words keep the walk and leave its end to the picture.` };
    case "trained-adapter": return { code: note.code, message: `${shot}: renders with ${filmShotAdapterLine(note.adapter)}; “${note.adapter.trigger}” is the subject of its motion words.` };
    case "trained-adapter-not-used": return { code: note.code, message: "reason" in note ? `${shot}: ${note.reason}`
      : `${shot}: its motion subject line is dropped from the clip's words, so “${note.dropped.trigger}” has nothing to be the subject of; it renders without ${note.dropped.subject}'s adapter.` };
    /* Written from film-panel@13 on, worded once: a later rewording is a later version's. */
    case "opener-sentence": return { code: note.code, message: note.join === "names-person"
      ? `${shot}: its words begin a sentence of their own (“${note.asWritten} …”), which “${note.wording}” cannot run into, so it names the person in frame and ends before them: “${note.composed}”`
      : `${shot}: its words begin a sentence (“${note.asWritten} …”), so “${note.wording}” runs into them with their first word in lower case: “${note.composed} …”.` };
    case "prop-named": return { code: note.code, message: `${shot}: its words already name the assigned prop “${note.phrase}” as “${note.named}”, so the prop's phrase is not added again as a sentence of its own.` };
  }
}
/**
 * EACH SHOT ITS OWN LABEL (owner's film, 2026-11-19: all twelve shots were labelled by their scene's title, three alike
 * per scene, because the Planner wrote each shot's title as its scene's). A shot whose title is its own keeps it word for
 * word; a title several shots of the list share is told apart by the shot's place among them, "Spring Farmhouse Arrival
 * · 2 of 3". The label is the panel's beat and so the built Shot's label; it reaches no render text.
 */
export function filmShotLabels(shots: readonly { readonly slot: number; readonly title: string }[]): ReadonlyMap<number, string> {
  const same = new Map<string, number[]>();
  for (const shot of [...shots].sort((a, b) => a.slot - b.slot)) {
    const key = shot.title.trim().toLowerCase();
    same.set(key, [...(same.get(key) ?? []), shot.slot]);
  }
  return new Map(shots.map((shot) => {
    const group = same.get(shot.title.trim().toLowerCase())!;
    if (group.length < 2) return [shot.slot, shot.title] as const;
    const place = ` · ${group.indexOf(shot.slot) + 1} of ${group.length}`;
    return [shot.slot, `${shot.title.trim().slice(0, STORYBOARD_MAX_BEAT_CHARS - place.length).trimEnd()}${place}`] as const;
  }));
}

/** Pure proposal only. No adoption, stage registration, source writes, planner or render. */
export function composeFilmScene(input: {
  readonly shots: FilmShotPlanV1; readonly scenePlan: FilmScenePlanV1; readonly material: FilmPlanMaterial;
  readonly artifactId: string; readonly runSeed: number; readonly names: readonly string[];
  readonly referenceSha256ByCharacter?: Readonly<Record<string, string | null>>;
  /** A recorded proposal's own composer; new proposals use the current one. */
  readonly composerVersion?: FilmComposerVersion;
  /** The cast's registered adapters as the proposal's snapshot recorded them (film-panel@8 reads them; earlier versions never do). */
  readonly trainedAdapters?: readonly FilmTrainedAdapterV1[];
}): FilmCompositionResult {
  const version = input.composerVersion ?? FILM_COMPOSER_VERSION;
  const checked = readFilmShotPlan(input.shots, input.scenePlan, input.material);
  if (!checked.ok) return { ok: false, errors: [{ code: "source", message: checked.error }] };
  const shots = checked.value, scene = input.scenePlan.scenes.find((row) => row.sceneId === shots.sceneId)!;
  const errors: DirectorComposeProblem[] = [], notes: DirectorComposeProblem[] = [], output: FilmComposedShot[] = [];
  /*
   * Only a proposal composed by film-panel@2 or later gets the told-apart labels. A board projected from a film-panel@1
   * proposal stores each panel's beat as its title, and the projection check compares the stored beat with the
   * recomposed one (film-board-projection), so relabelling a recorded proposal would put every accepted Film board whose
   * shots share a title out of date.
   */
  const labels = version === "film-panel@1" ? new Map<number, string>() : filmShotLabels(shots.shots);
  for (const shot of shots.shots) {
    const visual = shot.visual;
    const at = `shots[${shot.slot}].visual`;
    if (visual.motion.envStems.length > 2) { errors.push({ code: "film-world-motion", message: `${at}.motion.envStems: A Film shot explicitly carries at most two world-motion lines. Revise the proposal; no line is silently dropped.` }); continue; }
    const lines = [{ field: "subject", text: visual.motion.subject }, ...visual.motion.envStems.map((text, index) => ({ field: `envStems[${index}]`, text }))];
    const motionErrors: DirectorComposeProblem[] = [];
    for (const line of lines) {
      if (line.text === null) continue;
      const refused = directorStillTextRefusal(line.text, input.names, "The Film motion words");
      if (refused) motionErrors.push({ code: "film-motion", message: `${at}.motion.${line.field}: ${refused}` });
      /* A FORBIDDEN WORD IS A BLOCK ON THE LIST, NOT A REFUSAL OF ITS PAGE (Four Seasons take 3, 2026-11-20: "past the lens"
         and then "away from the camera" each failed a 32-shot list whole after 21 minutes, the retake fixing one word and
         writing the next). The composed clip words already leave such a line out (`composeDirectorMotionText`); the list
         is written, the render check blocks it (MOTION-WORD, film-shot-render-checks), and Fix rewrites that line. */
    }
    if (visual.presence.kind === "none" && visual.motion.subject) motionErrors.push({ code: "film-motion", message: `${at}.motion.subject: presence.kind is "none", so subject must be null. Put the object or environment change in motion.envStems.` });
    if (motionErrors.length) { errors.push(...motionErrors); continue; }
    /* film-panel@6 (§8cy): a person the plan turns away from the camera is composed seen from behind when the shot's own head
       says nothing. A still facing the lens made the clip walk her the other way. */
    const turnsAway = FILM_COMPOSER_VERSIONS.indexOf(version) >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@6");
    const blockingScene = shots.blocking ? blockingSceneOfSlot(shots.blocking, shot.slot) : null;
    const awayToward = turnsAway && visual.presence.kind === "cast" && visual.head === null && blockingScene && shot.continuity
      ? continuityFacesAwayToward(shot.continuity, blockingScene) : null;
    const spec = awayToward ? { ...visual, head: "from-behind" as const } : visual;
    if (awayToward) notes.push(filmComposerNote(version, { code: "seen-from-behind", slot: shot.slot, toward: awayToward }));
    /* film-panel@13 (#256): the planner's words are sentences; the composition around them is grammar (`sentenceJoins`). */
    const sentenceJoins = FILM_COMPOSER_VERSIONS.indexOf(version) >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@13");
    /* film-panel@14 (§8ea): a carried prop the words leave out is said on its person, not as a bare noun. */
    const carriedProps = FILM_COMPOSER_VERSIONS.indexOf(version) >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@14");
    const composed = composeVisualPanel({ spec, slot: shot.slot, title: labels.get(shot.slot) ?? shot.title, key: `film:${shot.sceneId}:${shot.id}`,
      design: { places: input.material.places, props: input.material.props.props, presence: input.material.presence },
      timing: { sceneNumber: scene.sceneNumber, holdSeconds: shot.durationFrames / shots.fps, description: `${shot.durationFrames} frames at ${shots.fps} fps` },
      timingKind: "frames", composerVersion: version, preserveWords: true, ...(sentenceJoins ? { sentenceJoins: true } : {}), ...(carriedProps ? { carriedProps: true } : {}),
      artifactId: input.artifactId, runSeed: input.runSeed, mode: "director", castNames: input.names,
      referenceSha256ByCharacter: input.referenceSha256ByCharacter });
    if (!composed.ok) { errors.push(...composed.errors.map((error) => ({ ...error, message: `${at}${error.code === "no-person-in-words" ? ".words" : ""}: ${error.message}` }))); continue; }
    notes.push(...composed.notes);
    if (composed.sentenceJoins?.opener) notes.push(filmComposerNote(version, { code: "opener-sentence", slot: shot.slot, ...composed.sentenceJoins.opener }));
    for (const prop of composed.sentenceJoins?.propsNamed ?? []) notes.push(filmComposerNote(version, { code: "prop-named", slot: shot.slot, ...prop }));
    const panel: FilmComposedPanel = { ...composed.panel,
      plan: { ...composed.panel.plan, frame: visual.frame, lane: "i2v", motion: { ...visual.motion, move: visual.motion.move as "push-in" | "pull-back", basis: "film" } },
      film: filmPanelMetadataForShot(shots, shot, input.artifactId, input.scenePlan) };
    const place = input.material.places.find((row) => row.id === visual.placeId)!;
    const group = input.material.style.paletteGroups.find((row) => row.id === place.paletteGroupId) ?? null;
    const shared = !!group && input.material.places.filter((row) => row.paletteGroupId === group.id).length > 1;
    const recorded = FILM_COMPOSER_VERSIONS.indexOf(version) < FILM_COMPOSER_VERSIONS.indexOf("film-panel@5");
    /* film-panel@10 (§8df, Four Seasons take 6, 2026-11-21): a place's OWN group's colours go too. Winter was the only
       group with one place, its stills opened "…, in white, silver and gold.", and 0 of 8 held the picture's blue dusk.
       Reproduced pixel for pixel and re-rendered with only that clause gone, no still got worse and the waist-up shot came
       back at the picture's dusk. §8cx had predicted it: where a reused library picture disagrees with the words, the
       words win. The picture carries its place's colours; the finish keeps the medium. */
    const ownToo = FILM_COMPOSER_VERSIONS.indexOf(version) >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@10");
    const finish = !recorded && group && (shared || ownToo) ? filmFinishWithoutColours(group.finishSentence ?? "", group.names) : group?.finishSentence ?? "";
    // The chosen finish is explicit accepted design. No automatic depth/rim or anatomy formula is injected into a Film.
    // It precedes the picture so confirmed wardrobe, if any, remains the terminal wording.
    const person = visual.presence.kind === "cast" ? input.material.presence.people.find((row) => row.characterId === (visual.presence as { characterId: string }).characterId) ?? null : null;
    const placeParagraph = composedPlaceParagraph({ spec: visual, design: { places: input.material.places, props: input.material.props.props, presence: input.material.presence }, preserveWords: true });
    const pictureWords = version === "film-panel@1" || version === "film-panel@2" || version === "film-panel@3" ? panel.sketchPrompt : filmStillWithoutPlaceParagraph(panel.sketchPrompt, placeParagraph);
    const stillInstruction = version === "film-panel@1"
      ? [finish, panel.sketchPrompt].filter((part) => part.length > 0).join(" ")
      : [finishSentence(finish), filmShotSizeSentence(panel.shotSize, panel.plan.referent, person?.pronoun ?? null,
        spec.head === "from-behind" && FILM_COMPOSER_VERSIONS.indexOf(version) >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@7")), pictureWords].filter((part) => part.length > 0).join(" ");
    /* The camera's destination is still judged on what the place's words name (film-panel@3): the picture shows the place. */
    const namedInPicture = pictureWords === panel.sketchPrompt ? stillInstruction : `${stillInstruction} ${placeParagraph}`;
    const refused = directorStillTextRefusal(stillInstruction, input.names, "The Film still words");
    if (refused) { errors.push({ code: "film-still", message: `${at}.words: ${refused}` }); continue; }
    let movePanel = panel;
    if (version !== "film-panel@1" && version !== "film-panel@2") {
      const derived = visual.motion.destination ?? null;
      const scene = shots.blocking ? blockingSceneOfSlot(shots.blocking, shot.slot) : null;
      const setupToward = scene?.setups.find((row) => row.id === shot.continuity?.setupId)?.toward ?? null;
      const propPhrases = input.material.props.props.filter((row) => visual.props.includes(row.id)).map((row) => row.phrase);
      const chosen = filmShownDestination({ derived, still: namedInPicture, propPhrases, setupToward, furniture: place.furniture });
      if (chosen !== derived) {
        movePanel = { ...panel, plan: { ...panel.plan, motion: { ...panel.plan.motion!, destination: chosen } } };
        /* `derived` is never null here: a null plan destination is kept as it is (`filmShownDestination`). */
        notes.push(filmComposerNote(version, chosen
          ? { code: "destination-shown", slot: shot.slot, chosen, derived: derived! }
          : { code: "destination-none", slot: shot.slot, derived: derived! }));
      }
    }
    /* film-panel@9 (§8dd): with a person in frame, a push-in names no end and the move is left to the model; from @11
       (§8dg) a pull-back too. */
    const held = filmMoveLeftToModel({ version, presence: visual.presence.kind, plan: movePanel.plan, names: input.names });
    if (held) {
      notes.push(filmComposerNote(version, { code: movePanel.plan.motion!.move === "pull-back" ? "pull-back-person" : "push-in-person", slot: shot.slot,
        destination: movePanel.plan.motion!.destination! }));
      movePanel = { ...movePanel, plan: held };
    }
    /* film-panel@11 (§8dg): the still sets where the person starts; the clip's words keep what they do and where they go. */
    const started = filmSubjectWithoutStart({ version, presence: visual.presence.kind, plan: movePanel.plan });
    if (started) {
      notes.push(filmComposerNote(version, { code: "start-named", slot: shot.slot, removed: started.removed }));
      movePanel = { ...movePanel, plan: started.plan };
    }
    /* film-panel@12 (§8dk): a frontal still already shows the person past a walk's end deeper in the place; the clip's
       words keep the walk and leave its end to the picture. */
    const behind = filmWalkEndBehindFrontal({ version, presence: visual.presence.kind, head: spec.head, plan: movePanel.plan, scene: blockingScene });
    if (behind) {
      notes.push(filmComposerNote(version, { code: "walk-end-behind", slot: shot.slot, removed: behind.removed }));
      movePanel = { ...movePanel, plan: behind.plan };
    }
    /* film-panel@8: the one rule for the trained adapter, asked here once; earlier versions compose exactly as recorded. */
    const presenceId = (visual.presence as { characterId?: string }).characterId;
    const inFrame = (visual.presence.kind === "cast" || visual.presence.kind === "cast-distant") && presenceId
      ? input.material.presence.people.find((row) => row.characterId === presenceId) ?? null : null;
    const adapterLane = FILM_COMPOSER_VERSIONS.indexOf(version) >= FILM_COMPOSER_VERSIONS.indexOf("film-panel@8")
      ? filmShotAdapterLane({ presence: visual.presence, person: inFrame ? { pronoun: inFrame.pronoun, form: inFrame.form } : null,
        subjectLine: movePanel.plan.motion?.subject ?? null, adapters: input.trainedAdapters ?? [] })
      : null;
    const triggered = composeTriggeredMotion({ plan: movePanel.plan, names: input.names, lane: adapterLane });
    const motionInstruction = triggered.motion, adapter = triggered.adapter;
    if (adapter) notes.push(filmComposerNote(version, { code: "trained-adapter", slot: shot.slot, adapter }));
    else if (triggered.dropped) notes.push(filmComposerNote(version, { code: "trained-adapter-not-used", slot: shot.slot, dropped: adapterLane!.adapter! }));
    else if (adapterLane?.reason) notes.push(filmComposerNote(version, { code: "trained-adapter-not-used", slot: shot.slot, reason: adapterLane.reason }));
    // This version explicitly plans a directed move; a filtered-empty result has no silence authority.
    if (!motionInstruction.trim()) { errors.push({ code: "film-motion-empty", message: `${at}.motion: The recorded Film move produced no motion instruction. Revise it before acceptance; empty text must not become fallback still words.` }); continue; }
    const recordedPanel: FilmComposedPanel = { ...movePanel, film: { ...movePanel.film,
      draftInstructions: { version: 1, composerVersion: version, still: stillInstruction, motion: motionInstruction, ...(adapter ? { adapter } : {}) } } };
    output.push({ shotId: shot.id, slot: shot.slot, panel: recordedPanel, stillInstruction, motionInstruction, adapter });
  }
  return errors.length ? { ok: false, errors } : { ok: true, shots: output, notes };
}
