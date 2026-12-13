import type { Project, Shot } from "@/lib/projects/types";
import { shotRenderInFlight, stillQueueReady } from "@/lib/projects/render-queue-order";
import { shotStartsFrom } from "@/lib/continuity/plan";
import { shotNumbers } from "@/lib/projects/shot-number";

/**
 * THE DIRECTOR LEADS STILLS, ONE SHOT AT A TIME (owner, 2026-11-18, on a freshly built 17-shot film: "the AI director
 * is suppose to help users through this... a NEW USER looking at this will be [completely] confused"). Still opened on a
 * four-step editor, a batch button that could queue nothing, and a Director panel speaking of "the existing artist
 * gate" and "authorizing further generation". This reads, from the project alone, the one shot the artist works on
 * now and what it needs: its words read and its still drawn, the still being drawn, the drawn still looked at, then
 * the next shot, then Motion. The card on the page and the Director's panel both read it here, so they never disagree.
 *
 * The open shot leads: Still always has one shot open, and the card speaks about the picture beside it. A shot with a
 * still is "drawn" until the artist moves on; a film whose every shot has a still is "done".
 */
export type FilmStillStepKind = "dress" | "direct" | "draw" | "drawing" | "drawn" | "done" | "continues";
/** `index` is the stored order key; `number` is the Shot's number as every surface shows it (`shotNumber`). */
export interface FilmStillShotRef { readonly id: string; readonly index: number; readonly number: number; readonly label: string }
export interface FilmStillStepView {
  readonly kind: FilmStillStepKind;
  readonly shot: FilmStillShotRef;
  /** The next shot without a still, in film order after this one (wrapping to the first). */
  readonly next: FilmStillShotRef | null;
  readonly drawn: number;
  readonly total: number;
  readonly title: string;
  readonly body: string;
  /** The last render of this shot failed: its own error, said once. */
  readonly failed: string | null;
  /** The shot this one starts from when it is set to continue (`shotStartsFrom`): it has no still of its own. */
  readonly startsFrom: FilmStillShotRef | null;
  /** On a "dress" step: the person still to dress and how many of their places have an outfit. */
  readonly dress?: FilmStillDressing;
}

const refOf = (numbers: ReadonlyMap<string, number>) => (shot: Shot): FilmStillShotRef =>
  ({ id: shot.id, index: shot.index, number: numbers.get(shot.id) ?? shot.index, label: shot.label });

export interface FilmStillDressing { readonly characterId: string; readonly name: string; readonly dressed: number; readonly total: number }

/**
 * DRESS FIRST, THEN DRAW (owner, 2026-12-06, on the Still step with the outfit card inside shot 1's card: "this whole
 * process right now is painful... if I was a new user... still not knowing if I am supposed to do something"). A still
 * names the outfit of its place, so the outfits come before the first still: while no still of the film is drawn or
 * drawing, and a person who is a shot's one cast member has a place without an outfit and no outfit for the whole film,
 * the step is to dress that person. It ends when every place has one, or when the artist sets one outfit everywhere.
 */
export function filmStillDressing(project: Pick<Project, "shots" | "storyboardBoard" | "filmOutfits" | "filmPlaceOutfits" | "castDescriptors">): FilmStillDressing | null {
  if (project.shots.some(shot => shot.keyframe || shotRenderInFlight(shot))) return null;
  const panels = new Map((project.storyboardBoard?.panels ?? []).map(panel => [panel.id, panel.plan?.placeId ?? null]));
  const places = new Map<string, Set<string>>();
  for (const shot of [...project.shots].sort((a, b) => a.index - b.index)) {
    const cast = shot.castMemberIds ?? [];
    const placeId = shot.storyboardPanelId ? panels.get(shot.storyboardPanelId) : null;
    if (cast.length !== 1 || !placeId) continue;
    places.set(cast[0], (places.get(cast[0]) ?? new Set()).add(placeId));
  }
  for (const [characterId, ids] of places) {
    if (project.filmOutfits?.[characterId]?.text) continue;
    const dressed = [...ids].filter(id => project.filmPlaceOutfits?.[characterId]?.[id]?.text).length;
    if (dressed < ids.size) return { characterId, name: project.castDescriptors?.[characterId]?.name ?? "your cast", dressed, total: ids.size };
  }
  return null;
}

export function filmStillStep(project: Project, selectedShotId: string | null | undefined): FilmStillStepView | null {
  const shots = [...project.shots].sort((a, b) => a.index - b.index);
  if (!shots.length) return null;
  const ref = refOf(shotNumbers(shots));
  /* A shot that starts where the one before ends opens on that shot's last frame: no still to draw, none counted. */
  const own = new Set(shots.filter(shot => !shotStartsFrom(project, shot)).map(shot => shot.id));
  const needsOne = (shot: Shot) => own.has(shot.id) && !shot.keyframe;
  const total = own.size, drawn = shots.filter(shot => own.has(shot.id) && shot.keyframe).length;
  const target = shots.find(shot => shot.id === selectedShotId) ?? shots.find(needsOne) ?? shots.find(shot => own.has(shot.id)) ?? shots[0];
  const at = shots.indexOf(target);
  const following = [...shots.slice(at + 1), ...shots.slice(0, at)].find(shot => needsOne(shot) && shot.id !== target.id);
  const next = following ? ref(following) : null;
  const failed = target.status === "failed" && target.error ? target.error : null;
  const from = shotStartsFrom(project, target);
  const base = { shot: ref(target), next, drawn, total, failed, startsFrom: from ? ref(from) : null };
  const name = `Shot ${base.shot.number}`, fromNumber = base.startsFrom?.number;
  if (from) return { ...base, kind: "continues", title: `${name} starts where Shot ${fromNumber} ends`,
    body: `It has no still of its own: its clip opens on the last frame of Shot ${fromNumber}'s clip and carries the action on, so the cut between them does not show. Motion renders it after Shot ${fromNumber}.` };
  if (shotRenderInFlight(target)) return { ...base, kind: "drawing", title: `Drawing ${name}'s still…`,
    body: `One still on the GPU. It appears here when it lands${next ? `; meanwhile you can read shot ${next.number}` : ""}.` };
  if (target.keyframe && !next) return { ...base, kind: "done", title: `All ${total} stills are drawn`,
    body: "Look at each one full size in the strip above and draw any again that is not right. Then Motion turns each still into its clip." };
  if (target.keyframe) return { ...base, kind: "drawn", title: `${name}'s still is drawn`,
    body: "Open it full size: is it the right person, is it the place, are the hands right? Draw it again if not. Then go on to the next shot." };
  if (stillQueueReady(project, target)) return { ...base, kind: "draw", title: `${name} · ${target.label} is ready to draw`,
    body: "Its words and pictures are accepted. Drawing makes one still on the GPU." };
  const dress = filmStillDressing(project);
  if (dress) return { ...base, kind: "dress", dress, title: `First, dress ${dress.name} for each place`,
    body: `The Director picked an outfit for each of the film's ${dress.total} places from its season, weather and light. Press Use this outfit on each one; every still at that place wears it, and it is saved to ${dress.name}'s Canvas. See her in it draws one still first if you want to look.` };
  return { ...base, kind: "direct", title: `${name} of ${total} · ${target.label}`,
    body: "The Director wrote this shot's picture from its place and its cast. Read the words and the pictures it starts from; one press accepts them and draws one still on the GPU." };
}

/**
 * WHAT A FILM STILL DOES NOT FOLLOW (Completion Matrix P0 #2, 2026-11-27). A Film still is an edit of its place's
 * picture, or of a kept view of it, bound as Image 1 (`plannedStillLocationViewFor`), and on klein-4B the edit keeps
 * that picture's framing. Neither words (§8cy, §8dq) nor the board's sketch (fed in, it lost the place 21 of 21, §8di;
 * the automated place-first rule held 1 of 6, §8dl) set where the plan stands the cast, which way they face or how
 * much of them the frame holds. The card says so beside the pictures, so a plan is never read as a promise.
 */
export const FILM_STILL_FRAMING_LINE = "The still keeps the framing of the place picture it starts from (Picture 1). "
  + "Where the plan stands them, which way they face and how much of them the frame holds are not guaranteed: neither the words nor the board's sketch set them reliably. "
  + "Check all three before Motion.";

/* ------------------------------------------------------------------------------------- the words the Director fixes */

export interface FilmStillCast { readonly form: string; readonly pronoun: string }
export interface FilmStillWordChange { readonly from: string; readonly to: string; readonly why: string }
export interface FilmStillWords {
  readonly text: string;
  readonly changes: readonly FilmStillWordChange[];
  /** What the Director could not fix by itself, for the artist to reword in the box. */
  readonly open: readonly { readonly match: string; readonly why: string }[];
  /** The film's outfit for this shot's person, added as the last sentence ("She wears …."); null when none is set. */
  readonly added: string | null;
  /** The outfit's garments below the waist, left out of a medium or close shot (`filmOutfitForSize`); null when none were. */
  readonly left: string | null;
}

const FIGURE = /\b(?:a|an|the)\s+(?:(?:lone|single|solitary|distant|small|tall|dark|shadowy|hooded|cloaked|human)\s+)?figure\b(?!-)/gi;
const ANGLE = /,?\s*(?:\b(?:at|from|in)\s+)?(?:\ba\s+)?\b(?:(?:low|high)[- ]angle(?:\s+(?:shot|view))?|(?:bird|worm)(?:'?s)?[- ]eye(?:\s+view)?)\b/gi;
const FIGURE_WHY = "\"a figure\" is drawn as a flat cut-out shape, and beside a placed cast person it can draw a second one";
/* Four Seasons take 2, 2026-11-19: shot 5's words began "A woman stands at the stone path" beside the composed "The woman
   fills the frame from the waist up", and the still drew two of her, facing each other across the path. */
const ANOTHER_WHY = "words that name her as \"a\" person beside the one the shot already places draw a second one";
const ANGLE_WHY = "an angle named in words renders at eye level; the location view this shot starts from sets the angle";

/**
 * TWO MEASURED FAILURES, FIXED IN THE OPEN (§8bz, §8u). A film whose shot list predates its checks carries them into
 * Still word for word. With exactly one cast person whose form the library records, "a figure" is that person: "She"
 * at the head of a sentence (her pronoun), "the woman" inside one. An angle named by adjective is taken out. Every
 * change is listed with its reason and shown before the artist's press; nothing else in the text moves. Without a
 * cast form the Director cannot know who is meant, so the phrase is left for the artist, with why.
 */
/**
 * THE OUTFIT A SHOT'S STILL NAMES (owner, 2026-12-06: outfits by place). For a shot with one cast person: that person's
 * outfit at the shot's place (`Project.filmPlaceOutfits`, the place read off the board panel's plan), else the person's
 * outfit for the film (`Project.filmOutfits`). Null with none, or with more or fewer than one cast person. The words a
 * still was ACCEPTED with are never rewritten by this: it feeds only the words a still step previews before the press.
 */
export function filmShotOutfit(project: Pick<Project, "filmOutfits" | "filmPlaceOutfits" | "storyboardBoard">,
  shot: Pick<Shot, "castMemberIds" | "storyboardPanelId">): { readonly text: string; readonly placeId: string | null } | null {
  const cast = shot.castMemberIds ?? [];
  if (cast.length !== 1) return null;
  const placeId = shot.storyboardPanelId ? project.storyboardBoard?.panels.find((panel) => panel.id === shot.storyboardPanelId)?.plan?.placeId ?? null : null;
  const atPlace = placeId ? project.filmPlaceOutfits?.[cast[0]]?.[placeId]?.text : undefined;
  if (atPlace) return { text: atPlace, placeId };
  const film = project.filmOutfits?.[cast[0]]?.text;
  return film ? { text: film, placeId: null } : null;
}

/** A board whose panels are placed at places of the film: only then has the Still step's outfit card places to dress. */
export function filmHasPlacedShots(project: Pick<Project, "storyboardBoard">): boolean {
  return (project.storyboardBoard?.panels ?? []).some((panel) => !!panel.plan?.placeId);
}

/**
 * THE OUTFIT, LAST (owner, 2026-11-19; §8ab). One sentence in the person's pronoun, the garments as the artist or the
 * chosen Canvas look wrote them, tidied of empty list items. Last, because a garment list takes the phrase that follows
 * it as its own ("boots hanging at his side" drew a hand holding boots); nothing follows this one.
 */
export function filmOutfitSentence(text: string, pronoun: string): string {
  const garments = text.trim().replace(/(?:\s*,\s*)+/g, ", ").replace(/^[\s,;.]+|[\s,;.]+$/g, "");
  const subject = pronoun === "he" ? "He wears" : pronoun === "they" ? "They wear" : pronoun === "it" ? "It wears" : "She wears";
  return `${subject} ${garments}.`;
}

/*
 * WHAT A SHOT'S SIZE SHOWS OF THE OUTFIT (measured 2026-11-19, the Four Seasons film). Every one of its twelve stills came
 * back head to toe, the three planned close-ups included, and neither the size sentence nor a closer picture of the place
 * moved that: the outfit sentence did. "She wears an olive canvas field jacket over a cream knit sweater, dark jeans and
 * brown leather walking boots." asks for her boots, and the still shows them. With only "…jacket over a cream knit
 * sweater." on the same seed and the same pictures, the close shot came back shoulders up. So a close shot names the
 * garments above the waist, and says which it left out; a wide shot, or one with no planned size, names them all.
 *
 * A MEDIUM SHOT KEEPS WHAT IS ON THE LEGS AND LEAVES OUT THE FEET (Four Seasons take 4, 2026-11-20). With only the upper
 * garments, the model invented the trousers a waist-up frame still shows: olive in shots 14 and 30, black in 2 and 18,
 * jeans in 2 of 8 cells. Each still reproduced pixel for pixel in the Lab with only "and dark jeans" added came back in
 * jeans, 8 of 8. The cost is framing: on two mediums that had kept their size it widened all four cells, mostly to the
 * thighs and once nearly head to toe. A film keeps her in the same clothes from shot to shot, so the legs are named; the
 * boots, which drew the whole figure (§8cs), are not.
 */
const BELOW_THE_WAIST = /\b(?:jeans|trousers|pants|slacks|chinos|joggers|sweatpants|leggings|tights|stockings|socks|skirts?|shorts|boots|shoes|sneakers|trainers|sandals|heels|loafers|clogs|slippers|overalls)\b/i;
/** What is on the feet: the part of the outfit a medium shot leaves out too. */
const ON_THE_FEET = /\b(?:socks|boots|shoes|sneakers|trainers|sandals|heels|loafers|clogs|slippers)\b/i;
const naturalList = (items: readonly string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
export function filmOutfitForSize(text: string, size: string | null | undefined): { readonly text: string; readonly left: string | null } {
  if (size !== "medium" && size !== "close" && size !== "detail") return { text, left: null };
  const below = size === "medium" ? ON_THE_FEET : BELOW_THE_WAIST;
  const kept: string[] = [], left: string[] = [];
  for (const item of text.split(/\s*,\s*/).map((part) => part.trim()).filter(Boolean)) {
    const parts = item.split(/\s+and\s+/).flatMap((part) => {
      const layers = part.split(/\s+over\s+/);
      const upper = layers.filter((layer) => !below.test(layer));
      if (upper.length < layers.length) left.push(layers.filter((layer) => below.test(layer)).join(" over "));
      return upper.length ? [upper.join(" over ")] : [];
    });
    if (parts.length) kept.push(parts.join(" and "));
  }
  return left.length && kept.length ? { text: naturalList(kept), left: naturalList(left) } : { text, left: null };
}

export function filmStillWords(text: string, cast: FilmStillCast | null, outfit: string | null = null, size: string | null = null): FilmStillWords {
  const changes: FilmStillWordChange[] = [], open: { match: string; why: string }[] = [];
  const noun = cast ? cast.form.trim().replace(/^(?:a|an|the)\s+/i, "") : "";
  const pronoun = cast && ["she", "he"].includes(cast.pronoun) ? cast.pronoun : null;
  let out = text.replace(FIGURE, (match, offset: number, whole: string) => {
    if (!cast || !noun) { open.push({ match, why: `Name the person: ${FIGURE_WHY}.` }); return match; }
    const head = /(?:^|[.!?]\s*)$/.test(whole.slice(0, offset).trimEnd()) || whole.slice(0, offset).trim() === "";
    const to = head ? (pronoun ? pronoun.charAt(0).toUpperCase() + pronoun.slice(1) : `The ${noun}`) : `the ${noun}`;
    changes.push({ from: match, to, why: FIGURE_WHY });
    return to;
  });
  if (cast && noun) {
    const head = noun.split(/\s+/).at(-1)!, escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const another = new RegExp(`\\b(?:a|an)\\s+(?:${escape(noun)}|${escape(head)})\\b`, "gi");
    out = out.replace(another, (match, offset: number, whole: string) => {
      const atHead = /(?:^|[.!?]\s*)$/.test(whole.slice(0, offset).trimEnd()) || whole.slice(0, offset).trim() === "";
      const to = atHead ? (pronoun ? pronoun.charAt(0).toUpperCase() + pronoun.slice(1) : `The ${noun}`) : `the ${noun}`;
      changes.push({ from: match, to, why: ANOTHER_WHY });
      return to;
    });
  }
  out = out.replace(ANGLE, (match) => { changes.push({ from: match.replace(/^,?\s*/, ""), to: "", why: ANGLE_WHY }); return ""; })
    .replace(/([.!?])\s*\.(?=\s|$)/g, "$1");
  let added: string | null = null, left: string | null = null;
  if (outfit?.trim() && cast) {
    const shown = filmOutfitForSize(outfit, size);
    const sentence = filmOutfitSentence(shown.text, cast.pronoun), whole = filmOutfitSentence(outfit, cast.pronoun);
    /* Words accepted before with the whole outfit get the shown part in its place, never a second outfit sentence. */
    if (!out.includes(sentence)) { out = out.includes(whole) ? out.replace(whole, sentence) : `${out.trimEnd()}\n\n${sentence}`; added = sentence; left = shown.left; }
  }
  return { text: out, changes, open, added, left };
}
