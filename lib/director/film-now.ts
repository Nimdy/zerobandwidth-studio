/**
 * THE FILM AS IT IS NOW, BESIDE THE ARTIST'S ORIGINAL BRIEF (director context fixes, 2026-11-24).
 *
 * Three blind grades of the Director's answers on the live evaluation's test Film (deploy 198, and two replays across
 * four models) found every model failing the same two ways, both caused by how the pack presented the records:
 *
 *   - the brief says "About 30 seconds, six shots, two places" while the records hold a 180-second target, 40 Shots and
 *     no planned place. The pack showed the brief under "Brief" and its text again as the records' "story", and the
 *     models gave the brief's numbers as the film's current state ("a 30-second six-shot film", C04-B, C17-B, C22-D);
 *   - all 40 Shots had an opening still, and the per-Shot state read "not matched to its render record, no verdict,
 *     error: …" for the still and "none" for the clip. The models read "error" and "none" as "no media" and said no
 *     stills or images existed (L001, L010, L038; C05, C06, C07 in most cells).
 *
 * This reads, once, what the film holds now (Shots built, stills and clips made, what the artist kept, the target
 * length, the places recorded and the Shots' scenes) and what the brief states (a length, a number of shots, a number
 * of places), and says plainly where they differ. Only an exact statement of the film's own measure is read: a range, a
 * choice or a bound states none, and a difference is said only between two exact sides. Pure: no store, model or
 * tokenizer; nothing is written.
 */
import type { Project } from "@/lib/projects/types";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import type { DirectorConversationSnapshot, DirectorStateRetrieval } from "./conversation-types";
import { directorLengthClock } from "./first-conversation";
import { filmPlaceNames } from "./film-next-step";
import { DIRECTOR_FILM_NOW_LABELS, DIRECTOR_PACK_HEADINGS, DIRECTOR_PROJECT_COUNT_LABELS } from "./pack-labels";

type RetrievedShot = DirectorStateRetrieval["shots"][number];

/** A still the artist kept: their own approving verdict on it (the records answer's "opening image kept by the artist"). */
export function directorStillKeptByArtist(shot: Pick<RetrievedShot, "still">): boolean {
  return shot.still?.verdict?.actor === "human" && shot.still.verdict.verdict === "approved";
}
/** A clip the artist kept: bound to its Run, approved by them, and not sent back for a reshoot in review. */
export function directorClipKeptByArtist(shot: Pick<RetrievedShot, "clip" | "manualReview">): boolean {
  return !!shot.clip?.receiptBound && !(shot.manualReview?.status === "current" && shot.manualReview.verdict === "reshoot")
    && shot.clip.verdict?.actor === "human" && shot.clip.verdict.verdict === "approved";
}

/**
 * What the artist's brief states EXACTLY, as the film's own measure; null where it states none, states a range, a choice
 * or a bound, or states two different ones.
 */
export interface DirectorBriefStated {
  readonly lengthSeconds: number | null;
  readonly shots: number | null;
  readonly places: number | null;
}

/*
 * ONLY AN EXACT, STRUCTURAL STATEMENT COUNTS (review of f4be472a). The first reader took "three or four places" as 4,
 * "Two to three shots" as 3, "Between 6 and 8 shots" as 8, "At least five shots" as 5, "Under two minutes" as 120 s,
 * "Up to a minute long" as 60 s, and "He fires two shots" as the film's shots. A number counts only where the brief says
 * what the film is: a phrase of its own ("About 30 seconds, six shots, two places"), a measure of the film ("a 6-shot
 * film", "A 40-second film in 8 shots", "the film runs two minutes"). A range, a choice or a bound (or, to, and between
 * two numbers, between, from, at least, at most, under, over, up to, more or fewer or less than, maybe) makes that
 * measure unstated, never a number, wherever it stands in such a phrase. A number in the story's action ("he fires two
 * shots", "two shots of her face", "waits for ten seconds", "ten minutes later") is not the film's.
 */
const NUMBER_WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, "forty-five": 45, fifty: 50, sixty: 60, ninety: 90 };
const NUMBER = String.raw`(?:\d+(?:\.\d+)?|forty[\s-]five|${Object.keys(NUMBER_WORDS).filter(word => word !== "forty-five").sort((a, b) => b.length - a.length).join("|")})`;
const numberValue = (text: string) => NUMBER_WORDS[text.toLowerCase().replace(/\s+/g, "-")] ?? Number(text);
/* A phrase is bounded by its clause: a comma, a sentence end, a bracket or a line. */
const CLAUSE_BREAK = /[,.;:!?()\n]/;
const APPROXIMATELY = String.raw`(?:about|around|roughly|approximately|exactly|just|only|some)`;
/* Before a number: a bound, or a range or choice with another number. */
const BOUND_BEFORE = new RegExp(String.raw`(?:\b(?:at\s+least|at\s+most|up\s+to|upwards\s+of|under|over|below|above|within|less\s+than|more\s+than|fewer\s+than|no\s+more\s+than|no\s+fewer\s+than|no\s+less\s+than|not\s+more\s+than|maximum(?:\s+of)?|minimum(?:\s+of)?|max|min|between|from|nearly|almost)\s+(?:${NUMBER}\s*(?:-|–|—|to|or|and|\/)\s*)?|\b${NUMBER}\s*(?:-|–|—|to|or|and|\/)\s*)$`, "i");
/* After the measure: a range or choice with another number, or an open bound. */
const BOUND_AFTER = new RegExp(String.raw`^\s*(?:(?:-|–|—|to|or|and)\s*${NUMBER}\b|or\s+(?:more|fewer|less|so)\b|\+|plus\b|at\s+(?:most|least)\b|max(?:imum)?\b|min(?:imum)?\b|tops\b)`, "i");
/* A phrase offering a choice rather than stating one: "Or maybe four shots". */
const CHOICE_LEAD = /^\s*(?:(?:or|maybe|perhaps|possibly|either)\s+)+/i;
const FILM_SUBJECT = String.raw`(?:film|video|piece|short|movie|story|sequence)`;
/* "…film in 8 shots", "…film of six shots", "…piece across two places": the film's measure after the film itself. */
const FILM_MEASURE_LEAD = new RegExp(String.raw`\b${FILM_SUBJECT}\b.*\b(?:in|across|with|using|of)\s+(?:${APPROXIMATELY}\s+)?$`, "i");
/* "The film runs about two minutes", "it should last 45 seconds", "make it 30 seconds". */
const FILM_LENGTH_LEAD = new RegExp(String.raw`(?:\b(?:${FILM_SUBJECT}|it|this)\s+(?:is|runs|lasts|should\s+(?:be|run|last)|will\s+(?:be|run|last)|would\s+(?:be|run|last))|\bmake\s+it)\s+(?:${APPROXIMATELY}\s+)?$`, "i");
/* "six shots and two places": the second of a list of the film's measures. */
const LIST_LEAD = new RegExp(String.raw`^\s*(?:(?:in|across|with)\s+)?(?:${APPROXIMATELY}\s+)?${NUMBER}[\s-]+(?:shots?|places?|locations?|seconds?|secs?|minutes?|mins?)(?:\s+long)?\s+and\s+(?:${APPROXIMATELY}\s+)?$`, "i");
const OPEN_LEAD = new RegExp(String.raw`^\s*(?:(?:in|across|with|using)\s+)?(?:${APPROXIMATELY}\s+)?$`, "i");
/* After a length, words that make it a point in the story's time, or a difference, rather than the film's length. */
const STORY_TIME = /^\s*(?:later|earlier|before|after|ago|in\b(?!\s+(?:total|all|length))|into|past\b|until|till|from\s+now|left\b|remaining|longer|shorter|more\b|less\b)/i;

type Reading = { readonly value: number } | "bounded" | null;
/** One measure's statements: exact values, or "bounded" when any statement of it is a range, a choice or a bound. */
function readMeasure(text: string, pattern: RegExp, structural: (lead: string, after: string, compound: boolean) => boolean, value: (match: RegExpMatchArray) => number | null): Reading {
  const values = new Set<number>();
  let bounded = false;
  for (const match of text.matchAll(pattern)) {
    const at = match.index!, end = at + match[0].length;
    let clauseStart = at;
    while (clauseStart > 0 && !CLAUSE_BREAK.test(text[clauseStart - 1])) clauseStart -= 1;
    const nextBreak = text.slice(end).search(CLAUSE_BREAK);
    const before = text.slice(clauseStart, at), after = text.slice(end, nextBreak < 0 ? text.length : end + nextBreak);
    const bound = BOUND_BEFORE.exec(before), bare = bound ? before.slice(0, bound.index) : before;
    const choice = CHOICE_LEAD.exec(bare), lead = choice ? bare.slice(choice[0].length) : bare;
    /* "a 6-shot film", "a 40-second piece": the number joined to its noun by a hyphen measures the noun after it. */
    const compound = match[0].slice(match[1].length).startsWith("-");
    if (!structural(lead, after.replace(BOUND_AFTER, ""), compound)) continue;
    if (bound || BOUND_AFTER.test(after) || choice) { bounded = true; continue; }
    const read = value(match);
    if (read !== null && read > 0) values.add(read);
  }
  return bounded ? "bounded" : values.size === 1 ? { value: [...values][0] } : null;
}

const LENGTH = new RegExp(String.raw`\b(${NUMBER})(?:\s+(?:minutes?|mins?),?\s+(?:and\s+)?(\d+))?[\s-]+(seconds?|secs?|minutes?|mins?)\b`, "gi");
/* One noun's count: "shots", or "places" and "locations", each read on its own so a bound on one leaves the other. */
const countIn = (text: string, nouns: string) => readMeasure(text,
  new RegExp(String.raw`\b(${NUMBER})(?:[\s-]+(?:different\s+|separate\s+|distinct\s+)?)(?:${nouns})\b`, "gi"),
  (lead, after, compound) => compound ? new RegExp(String.raw`^\s+${FILM_SUBJECT}\b`, "i").test(after)
    : (OPEN_LEAD.test(lead) || LIST_LEAD.test(lead) || FILM_MEASURE_LEAD.test(lead)) && /^\s*(?:$|(?:and|in|across|with)\b)/i.test(after),
  match => Number.isSafeInteger(numberValue(match[1])) ? numberValue(match[1]) : null);

/** The length, the number of shots and the number of places a brief states exactly. Pure. */
export function directorBriefStated(brief: string): DirectorBriefStated {
  const length = readMeasure(brief, LENGTH,
    (lead, after, compound) => !STORY_TIME.test(after) && (compound ? new RegExp(String.raw`^\s+(?:long\s+)?${FILM_SUBJECT}\b`, "i").test(after)
      : (OPEN_LEAD.test(lead) || LIST_LEAD.test(lead) || FILM_LENGTH_LEAD.test(lead)) && /^\s*(?:long\b\s*)?(?:$|(?:and|in|across|with)\b)/i.test(after)),
    match => {
      const amount = numberValue(match[1]), extra = match[2] ? Number(match[2]) : 0;
      if (!Number.isFinite(amount)) return null;
      return match[2] ? Math.round(amount * 60 + extra) : Math.round(amount * (/^m/i.test(match[3]) ? 60 : 1));
    });
  const shots = countIn(brief, "shots?"), places = countIn(brief, "places?|locations?");
  const exact = (reading: Reading) => reading !== null && reading !== "bounded" ? reading.value : null;
  return { lengthSeconds: exact(length), shots: exact(shots), places: exact(places) };
}

export type DirectorFilmNowPlaceSource = "planned" | "adopted story" | "story draft" | "board";
/** A measure the brief and the records both state exactly, and differently. */
export interface DirectorBriefDifference { readonly what: "length" | "shots" | "places"; readonly brief: number; readonly now: number }

export interface DirectorFilmNow {
  /** A Film (planned from its story); another piece has no place records to state. */
  readonly film: boolean;
  readonly shotsBuilt: number;
  readonly stillsMade: number;
  readonly clipsMade: number;
  /** What the artist kept, from their own verdicts; null when the current verdicts were not read. */
  readonly kept: { readonly stills: number; readonly clips: number } | null;
  readonly targetSeconds: number | null;
  /** The places the film's records hold, from the first owner that has any; null when none does. */
  readonly places: { readonly names: readonly string[]; readonly source: DirectorFilmNowPlaceSource } | null;
  /** The scenes the Shots are numbered in; null with no Shot. */
  readonly scenes: number | null;
  /** What the brief states; null with no brief. */
  readonly brief: DirectorBriefStated | null;
  readonly differences: readonly DirectorBriefDifference[];
}

/** The places the records hold: planned Film places, else the adopted or draft story's, else the board's official ones. */
function recordedPlaces(project: Project, snapshot: DirectorConversationSnapshot | null | undefined): DirectorFilmNow["places"] {
  const state = snapshot?.state;
  const keys = state?.planningStages.find(stage => stage.stage === "film-design-place" && stage.applicable !== false)?.keys.filter(key => !key.orphaned) ?? [];
  if (keys.length) {
    const names = filmPlaceNames(state);
    return { names: keys.map(key => names[key.key] ?? key.label ?? key.key), source: "planned" };
  }
  const story = state?.story, content = (story?.adoptedProposal ?? story?.proposal)?.content;
  if (content?.locations.length) return { names: content.locations.map(place => place.name), source: story?.adoptedProposal ? "adopted story" : "story draft" };
  const board = (project.storyboardBoard?.casting ?? []).filter(card => card.kind === "place" && card.officialId !== null && card.status !== "dropped");
  return board.length ? { names: board.map(card => card.name), source: "board" } : null;
}

/** The film as its records hold it now, and what its brief states. Pure. */
export function directorFilmNow(project: Project, snapshot?: DirectorConversationSnapshot | null): DirectorFilmNow {
  const retrieval = snapshot?.state.retrieval?.projectId === project.id ? snapshot.state.retrieval : null;
  const shots = project.shots;
  const kept = retrieval && !retrieval.mediaEvidence
    ? { stills: retrieval.shots.filter(directorStillKeptByArtist).length, clips: retrieval.shots.filter(directorClipKeptByArtist).length } : null;
  const numbered = new Set(shots.flatMap(shot => typeof shot.sceneNumber === "number" ? [shot.sceneNumber] : []));
  const now = {
    film: filmPlanningApplies(project), shotsBuilt: shots.length, stillsMade: shots.filter(shot => !!shot.keyframe).length, clipsMade: shots.filter(shot => !!shot.clip).length, kept,
    targetSeconds: projectTargetDurationSeconds(project), places: recordedPlaces(project, snapshot), scenes: shots.length && numbered.size ? numbered.size : null,
  };
  const text = project.brief?.trim() ?? "";
  const brief = text ? directorBriefStated(text) : null;
  /*
   * A DIFFERENCE ONLY BETWEEN TWO EXACT SIDES (review of f4be472a): the brief's exact measure and the records' own. No
   * saved target, or no place recorded yet, is not a measure to differ from. A length within 10% of the target is the same
   * length ("about 3 minutes" against 190 seconds).
   */
  const differences: DirectorBriefDifference[] = [];
  if (brief?.lengthSeconds != null && now.targetSeconds !== null && Math.abs(brief.lengthSeconds - now.targetSeconds) > now.targetSeconds * 0.1) {
    differences.push({ what: "length", brief: brief.lengthSeconds, now: now.targetSeconds });
  }
  if (brief?.shots != null && brief.shots !== now.shotsBuilt) differences.push({ what: "shots", brief: brief.shots, now: now.shotsBuilt });
  if (brief?.places != null && now.places && brief.places !== now.places.names.length) differences.push({ what: "places", brief: brief.places, now: now.places.names.length });
  return { ...now, brief, differences };
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const length = (seconds: number) => `${directorLengthClock(seconds)} (${Math.round(seconds)} seconds)`;
const PLACE_SOURCE: Readonly<Record<DirectorFilmNowPlaceSource, string>> = {
  planned: "planned", "adopted story": "named by the adopted story", "story draft": "named by the story draft, not adopted", board: "official on the board",
};

/**
 * WHERE THE BRIEF AND THE RECORDS DIFFER, SAID PLAINLY: what the brief says, what the film holds, and that the brief's
 * numbers are not the film's state. Null when the brief states nothing the records do not hold. Pure.
 */
export function directorBriefDifferenceLine(now: DirectorFilmNow): string | null {
  if (!now.differences.length) return null;
  const said = now.differences.map(row => row.what === "length" ? `about ${length(row.brief)}` : plural(row.brief, row.what === "shots" ? "shot" : "place"));
  const held = now.differences.map(row => row.what === "length" ? `the target is ${length(row.now)}`
    : row.what === "shots" ? row.now ? `${plural(row.now, "Shot is", "Shots are")} built` : "no Shot is built yet"
    : `${plural(row.now, "place is", "places are")} recorded`);
  const list = (items: readonly string[]) => items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  return `The brief says ${list(said)}, which differs: ${list(held)}. The brief's numbers were asked for at the start; they are not ${DIRECTOR_PACK_HEADINGS["film-now"].inline}.`;
}

/**
 * THE SECTION'S WORDS, IN THE ARTIST'S WORDS (labels from `pack-labels.ts`): what the film holds now, every count as
 * "label: N of M", then, when the brief states something the records do not hold, the difference said plainly.
 */
export function directorFilmNowLines(now: DirectorFilmNow): string[] {
  const C = DIRECTOR_PROJECT_COUNT_LABELS, L = DIRECTOR_FILM_NOW_LABELS;
  const of = now.shotsBuilt ? ` of ${now.shotsBuilt}` : "";
  const media = now.shotsBuilt
    ? `${C.shotCount}: ${now.shotsBuilt}${now.scenes ? ` (in ${plural(now.scenes, "scene")})` : ""}; ${C.generatedStills}: ${now.stillsMade}${of}; ${C.generatedVideoClips}: ${now.clipsMade}${of}; `
      + `${L.kept}: ${now.kept ? `${plural(now.kept.stills, "still")} and ${plural(now.kept.clips, "clip")}` : "not read"}.`
    : `${C.shotCount}: 0, so no still or clip is made yet.`;
  /* A piece that is not a Film has no planned places: its places line is said only when its board has official ones. */
  const places = now.places ? `${now.places.names.length} (${now.places.names.join(", ")}), ${PLACE_SOURCE[now.places.source]}` : now.film ? "none yet" : null;
  const difference = directorBriefDifferenceLine(now);
  const capital = (line: string) => `${line[0].toUpperCase()}${line.slice(1)}`;
  return [capital(media), [`${capital(`${L.target}: ${now.targetSeconds === null ? "not set" : length(now.targetSeconds)}`)}.`,
    ...(places ? [`${capital(`${L.places}: ${places}`)}.`] : [])].join(" "), ...(difference ? [difference] : [])];
}
