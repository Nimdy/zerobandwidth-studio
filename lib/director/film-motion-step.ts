import type { Project, Shot } from "@/lib/projects/types";
import { shotHasClipInput, shotRenderInFlight } from "@/lib/projects/render-queue-order";
import { shotStartsFrom } from "@/lib/continuity/plan";
import { shotNumbers } from "@/lib/projects/shot-number";
import { applyAdvisories, COMPOSITION_RULES, MOTION_PROMPT_RULES } from "@/lib/projects/prompt-advisories";
import { motionPromptNameLeak, motionPromptRefusal } from "@/lib/projects/motion-prompt-policy";
import PLANNING_VOCABULARY from "@/lib/projects/planning/planning-vocabulary.json" with { type: "json" };
import { ltxPackageBindsAdapter } from "@/lib/comfy/ltx-package-selection";
import { promptCarriesTrigger } from "@/lib/adapters/adapter-registry";
import { filmShotRecordedAdapter, type FilmShotAdapterV1 } from "@/lib/projects/film-adapter-lane";

/**
 * THE DIRECTOR LEADS MOTION, ONE SHOT AT A TIME, as it leads Still (`filmStillStep`; owner, 2026-11-18, on a 17-shot
 * film: a new user was lost until the Director led Still, and Motion still opened on a form). This reads, from the
 * project alone, the one shot the artist works on now and what it needs: its still first, then its motion words read
 * and one clip rendered from exactly those words, the clip on the GPU, the clip looked at, then the next shot, then
 * Edit. The card on the page and the Director's panel both read it here, so they never disagree.
 *
 * Motion has no accept of its own: a clip binds the shot's saved motion words as they stand (the clip lane's own
 * reading, `resolvedLtxMotionPrompt`), so the step reads those words and the measured warnings on them
 * (`filmMotionWords`). Words that carry a warning are "words", for the artist to read before one press; words that
 * carry none are "render".
 */
export type FilmMotionStepKind = "still" | "waits" | "words" | "render" | "rendering" | "rendered" | "done";
/** `index` is the stored order key; `number` is the Shot's number as every surface shows it (`shotNumber`). */
export interface FilmMotionShotRef { readonly id: string; readonly index: number; readonly number: number; readonly label: string }
export interface FilmMotionStepView {
  readonly kind: FilmMotionStepKind;
  readonly shot: FilmMotionShotRef;
  /** The next shot without a clip, in film order after this one (wrapping), one that can move now when there is one. */
  readonly next: FilmMotionShotRef | null;
  readonly rendered: number;
  readonly total: number;
  readonly title: string;
  readonly body: string;
  /** The last render of this shot failed: its own error, said once. */
  readonly failed: string | null;
  /** The shot this one starts from when it is set to continue: it opens on that shot's last frame (`shotStartsFrom`). */
  readonly startsFrom: FilmMotionShotRef | null;
}

const refOf = (numbers: ReadonlyMap<string, number>) => (shot: Shot): FilmMotionShotRef =>
  ({ id: shot.id, index: shot.index, number: numbers.get(shot.id) ?? shot.index, label: shot.label });

export function filmMotionStep(project: Project, selectedShotId: string | null | undefined): FilmMotionStepView | null {
  const shots = [...project.shots].sort((a, b) => a.index - b.index);
  if (!shots.length) return null;
  const numbers = shotNumbers(shots), ref = refOf(numbers);
  const total = shots.length, rendered = shots.filter(shot => shot.clip).length;
  const target = shots.find(shot => shot.id === selectedShotId) ?? shots.find(shot => !shot.clip) ?? shots[0];
  const at = shots.indexOf(target);
  const waiting = [...shots.slice(at + 1), ...shots.slice(0, at)].filter(shot => !shot.clip);
  const following = waiting.find(shot => !shotRenderInFlight(shot) && shotHasClipInput(project, shot)) ?? waiting[0];
  const next = following ? ref(following) : null;
  const name = `Shot ${numbers.get(target.id)}`;
  const failed = target.status === "failed" && target.error ? target.error : null;
  const from = shotStartsFrom(project, target), fromNumber = from ? numbers.get(from.id) ?? from.index : null;
  const base = { shot: ref(target), next, rendered, total, failed, startsFrom: from ? ref(from) : null };
  const person = (target.castMemberIds ?? []).length > 0;
  if (shotRenderInFlight(target) && target.stage === "keyframe") return { ...base, kind: "still", title: `${name}'s still is being drawn`,
    body: "Its clip moves that still, so it waits for it. The still lands on Still and here; then one press renders the clip." };
  if (shotRenderInFlight(target)) return { ...base, kind: "rendering", title: `Rendering ${name}'s clip…`,
    body: `One clip on the GPU. It plays on the screen below when it lands${next ? `; meanwhile you can read shot ${next.number}` : ""}.` };
  if (target.clip && !next) return { ...base, kind: "done", title: `All ${total} clips are rendered`,
    body: "Watch each take in the strip above and render any again that is not right. Then Edit puts them in order as the film." };
  if (target.clip) return { ...base, kind: "rendered", title: `${name}'s clip is rendered`,
    body: person
      ? "Watch it on the screen below: is it the right person all the way through, does the move overshoot and leave the subject out of frame, do the hands hold their shape? Render it again if not. Then go on to the next shot."
      : "Watch it on the screen below: does the move overshoot past what it was moving toward, does anything appear that the still did not have? Render it again if not. Then go on to the next shot." };
  if (from && !from.clip) return { ...base, kind: "waits", title: `${name} starts where Shot ${fromNumber} ends`,
    body: `It opens on the last frame of Shot ${fromNumber}'s clip and carries the action on, so it renders once that clip is done. Render Shot ${fromNumber} first.` };
  if (!shotHasClipInput(project, target)) return { ...base, kind: "still", title: `${name} needs its still first`,
    body: "A clip moves the shot's still, so motion starts there. Draw its still on Still, then come back to render its clip." };
  const words = filmMotionWords(project, target);
  if (words.refused || words.warnings.length) return { ...base, kind: "words", title: `${name} of ${total} · ${target.label}`,
    body: "The Director wrote how this shot moves. Read its words and what is marked in them: each mark is wording that has drawn the wrong thing before. One press renders one clip from exactly these words on the GPU." };
  return { ...base, kind: "render", title: `${name} · ${target.label} is ready to render`,
    body: `${from ? `It opens on the last frame of Shot ${fromNumber}'s clip` : "Its still is drawn"} and nothing in its words is known to draw wrongly. One press renders one clip from exactly these words on the GPU.` };
}

/* ------------------------------------------------------------------------------ the words a clip binds, and their marks */

export interface FilmMotionWarning { readonly code: string; readonly match: string; readonly why: string }
export interface FilmMotionWords {
  /** Exactly what the clip binds: the shot's motion words, or its still words when it has none (the clip lane's reading). */
  readonly text: string;
  /** Measured wording problems, each quoted, so a false alarm is dismissed at a glance. They warn; they never block. */
  readonly warnings: readonly FilmMotionWarning[];
  /** What the clip route itself refuses in these words; while set, no press renders them. */
  readonly refused: string | null;
  /**
   * The trained adapter the clip renders with (#181 Phase 9): the one these words were composed for, on the shot's
   * adapter lane. Null on every other shot.
   */
  readonly adapter: FilmShotAdapterV1 | null;
}

/**
 * Which trained adapter a shot's clip renders with, and what admission refuses about it, read from the shot alone:
 * the adapter its Film words were composed for (`draftInstructions.adapter`) on the lane that loads it. Words that
 * name a person by a trigger on a lane that loads no adapter are refused (the model would read an unknown word), as are
 * the adapter lane without a recorded adapter and words that lost the trigger. The registry's live state is checked
 * at admission, which says so if the adapter was retired or revoked since.
 */
export function filmMotionAdapter(shot: Pick<Shot, "ltxPackageId" | "film">, text: string): { readonly adapter: FilmShotAdapterV1 | null; readonly refused: string | null } {
  const recorded = filmShotRecordedAdapter(shot);
  const onLane = ltxPackageBindsAdapter(shot.ltxPackageId);
  if (onLane && !recorded) return { adapter: null, refused: "This shot is on the trained-adapter lane, but its words were not composed for a trained adapter. Propose the shot again, or render it on the two-stage lane." };
  if (!recorded) return { adapter: null, refused: null };
  if (!promptCarriesTrigger(text, recorded.trigger)) return { adapter: null, refused: `These words no longer carry “${recorded.trigger}”, the trigger ${recorded.subject}'s adapter answers to, so the clip cannot render with it. Propose the shot again; nothing adds it at queue time.` };
  if (!onLane) return { adapter: null, refused: `These words name ${recorded.subject} by “${recorded.trigger}”, the trigger of ${recorded.subject}'s adapter, but the shot is not on the trained-adapter lane, the only one where that word means something. Refresh the shots from the board.` };
  return { adapter: recorded, refused: null };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phrases = (list: readonly string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${[...list].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\p{L}\\p{N}_-])`, "iu");

/* What a clip sentence must never carry, the shot writer's own list (equipment and stillness), split by what goes wrong. */
const EQUIPMENT_NOUN = /^(?:cameras?|tripods?|doll(?:y|ies)|cranes?|gimbals?|steadicams?|rigs?|lens(?:es)?)$/i;
const FORBIDDEN = PLANNING_VOCABULARY.motionForbidden.phrases;
const EQUIPMENT_WORDS = phrases(FORBIDDEN.filter(phrase => EQUIPMENT_NOUN.test(phrase)));
const STILLNESS_WORDS = phrases(FORBIDDEN.filter(phrase => !EQUIPMENT_NOUN.test(phrase)));
/* A relation or a class where a thing belongs: the shot writer's own list. */
const RELATION_WORDS = phrases(PLANNING_VOCABULARY.eventRelation.phrases);
const FIGURE_RULE = COMPOSITION_RULES.filter(rule => rule.code === "figure");

const EQUIPMENT_WHY = "A camera or its equipment named in the motion words gets drawn into the frame, most of all where no one is in it. Name the move as the view's: \"the view pushes in toward the iron railings\".";
const STILLNESS_WHY = "Asking for stillness does not hold the framing: it held five times in twelve and drifted in or out the rest. Write the move you want, toward something in the picture.";
const RELATION_WHY = "A destination named by relation is drawn rather than found: asked to end on \"what stands above\", the model drew a man standing in the ceiling. Name furniture the still already shows.";

/**
 * THE WORDS A CLIP BINDS, AND WHAT IS MEASURED TO GO WRONG IN THEM. The motion advisories every motion box shows
 * (`MOTION_PROMPT_RULES`: equipment, breathing, "slowly" on a person, a negation), a name the joint audio sings
 * (`motionPromptNameLeak`), and the shot writer's own lists: equipment and stillness (`motionForbidden`), a relation
 * where a destination belongs (`eventRelation`), and "a figure", which is drawn as a cut-out. Nothing here rewrites
 * the words; a clip binds exactly what the shot has saved.
 */
export function filmMotionWords(project: Project, shot: Shot): FilmMotionWords {
  const text = shot.motionPrompt?.trim() ? shot.motionPrompt : shot.prompt;
  if (!text.trim()) return { text, warnings: [], refused: "This shot has no motion words yet. Write what moves in its motion box below.", adapter: null };
  const lane = filmMotionAdapter(shot, text);
  const warnings: FilmMotionWarning[] = applyAdvisories(text, MOTION_PROMPT_RULES).map(advisory => ({ code: advisory.code, match: advisory.match, why: advisory.message }));
  const equipment = EQUIPMENT_WORDS.exec(text);
  if (equipment && !warnings.some(row => row.code === "camera-equipment")) warnings.push({ code: "camera-equipment", match: equipment[0], why: EQUIPMENT_WHY });
  const stillness = STILLNESS_WORDS.exec(text);
  if (stillness) warnings.push({ code: "stillness", match: stillness[0], why: STILLNESS_WHY });
  const relation = RELATION_WORDS.exec(text);
  if (relation) warnings.push({ code: "relational-destination", match: relation[0], why: RELATION_WHY });
  warnings.push(...applyAdvisories(text, FIGURE_RULE).map(advisory => ({ code: advisory.code, match: advisory.match, why: advisory.message })));
  const leak = motionPromptNameLeak(project, shot);
  if (leak) warnings.push({ code: leak.code, match: leak.names.join(", "), why: leak.message });
  return { text, warnings, refused: motionPromptRefusal(text) ?? lane.refused, adapter: lane.adapter };
}
