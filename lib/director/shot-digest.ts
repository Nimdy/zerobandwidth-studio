/**
 * THE SHOTS AT A GLANCE, COUNTED BY THE APP (director architecture gap analysis P3, 2026-11-24).
 *
 * On a built Film the pack reads every Shot's number and label as rows of data, forty of them on the live evaluation's
 * test Film, and leaves the counting to the model. Every model failed it: the four plan cells that ask about the film's
 * blocks and continuity (030, 031, 037 and 038 of the deploy-198 replay) got 0 of 8 answers right across four models,
 * "misstates the blocks", "four location labels", and the live 4B on deploy 200 gave the jetty as Shots 30-40 (L014) and
 * misstated the blocks again (L006, L025) beside rows that say 1-14, 15-27 and 28-40. Nothing about those rows is a
 * judgment: which Shots carry which label, whether a label's place is one the film records, which actions repeat and how
 * often, how many Shots each scene holds. So the app counts them, once, and says them as sentences, beside the rows
 * (which stay whole in the records):
 *
 *   - the label ranges: "Shots 1–14 are labelled Stone Farmhouse (14); 15–27 Golden Wheat Field (13); …", and, where the
 *     board records a Shot's place, the ranges by that place;
 *   - where labels and places disagree: a label's place the film records nowhere, a recorded place no label names, a
 *     Shot labelled at one place whose board panel is set at another, and a Shot whose words name another place (a word
 *     of that place's name, said as the word, which is all the app can know about it);
 *   - repeated beat cycles: the same actions in the same order every N Shots, else each action said more than once;
 *   - counts by kind: Shots per label, per recorded place and per scene.
 *
 * THESE ARE v1'S LINES, AND THEY STAY (blind grades, 2026-11-25). The review of 1bdc03d5 asked that a label's name be
 * called a place only when the film records one, and that a label name another place only by its full name; with that
 * guard (v3) the digest lost "After the place, …, across the places" and the "Labels with a word of another place than
 * their own" line on the live evaluation's Film, whose places are recorded nowhere. Four blind graders over 76 answers
 * (38 cells, two seeds): v1 45 correct, v3 36, none 34; v3 against v1 better on 3, worse on 12 (p = 0.035); on deploy
 * 200 alone v1 24, v3 19, none 15. Those lines are literal facts about the labels, beside "The film records no place;
 * these 3 names are only in the labels.", and they are what the continuity and fix-plan questions need. The guard is
 * removed (coordinator's decision on that evidence).
 *
 * It reads labels, never pixels, and says so. Pure: no store, model or tokenizer.
 */
import type { DirectorConversationSnapshot } from "./conversation-types";
import { filmPlaceNames } from "./film-next-step";
import type { Project } from "@/lib/projects/types";

/** One Shot as the digest reads it. */
export interface DirectorDigestShot {
  readonly index: number;
  readonly label: string;
  readonly sceneNumber?: number | null;
  /** The place the Shot's own record sets it in (its board panel's planned place), by name; null when none is recorded. */
  readonly place?: string | null;
}

export interface DirectorShotDigestInput {
  readonly shots: readonly DirectorDigestShot[];
  /** The places the film's records hold, by name (`directorFilmNow`); null when none does. */
  readonly places: readonly string[] | null;
}

/**
 * Each Shot as the digest reads it: its number, label and scene, and the place its board panel's plan sets it in, named
 * as the film names its places (`filmPlaceNames`); a place the film does not name is left unnamed, never given its id.
 */
export function directorShotDigestShots(project: Pick<Project, "shots" | "storyboardBoard">,
  state: Pick<DirectorConversationSnapshot["state"], "artifacts" | "story"> | null | undefined): DirectorDigestShot[] {
  const names = filmPlaceNames(state);
  const panels = new Map((project.storyboardBoard?.panels ?? []).map(panel => [panel.id, panel]));
  return project.shots.map(shot => {
    const placeId = shot.storyboardPanelId ? panels.get(shot.storyboardPanelId)?.plan?.placeId ?? null : null;
    return { index: shot.index, label: shot.label, sceneNumber: shot.sceneNumber ?? null, place: placeId ? names[placeId] ?? null : null };
  });
}

/** The fewest Shots a digest is written for: below it, the rows are already read at a glance. */
export const DIRECTOR_SHOT_DIGEST_MIN_SHOTS = 6;
/** The most groups, repeated actions or scenes one sentence names before it says how many more there are. */
const MAX_NAMED = 8;

/** "1–14", "1–3 and 9", "4, 7 and 14": consecutive Shots as a range. */
export function directorShotRanges(indexes: readonly number[]): string {
  const sorted = [...new Set(indexes)].sort((a, b) => a - b);
  const runs: string[] = [];
  for (let at = 0; at < sorted.length;) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    runs.push(end > at ? `${sorted[at]}–${sorted[end]}` : `${sorted[at]}`);
    at = end + 1;
  }
  return list(runs);
}

const list = (items: readonly string[]) => items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const shotsWord = (indexes: readonly number[]) => `${new Set(indexes).size === 1 ? "Shot" : "Shots"} ${directorShotRanges(indexes)}`;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/*
 * A LABEL'S PLACE IS THE NAME BEFORE ITS COLON, "Stone Farmhouse: Bandwidth at the heavy wooden door": short (at most
 * five words), and used as such by most of the film's labels. A label of free words ("she crosses the wet stone path")
 * has none, and a colon inside a sentence is not one.
 */
const LABEL_PLACE = /^\s*([^:]{1,48}?)\s*:\s+(\S[\s\S]*)$/;
/* A numbered or framing prefix ("Scene 2:", "Wide:", "Close-up:") names no place. */
const NOT_A_PLACE = /\d|\b(?:wide|medium|close|close-up|closeup|insert|establishing|extreme|aerial|pov|cutaway|two-shot|over-the-shoulder|scene|shot|panel|beat)\b/i;
function labelParts(label: string): { readonly place: string | null; readonly action: string } {
  const match = LABEL_PLACE.exec(label);
  if (!match || match[1].trim().split(/\s+/).length > 5 || NOT_A_PLACE.test(match[1])) return { place: null, action: label.trim() };
  return { place: match[1].trim(), action: match[2].trim() };
}

/* The words a place's name is known by: four letters or more, not a function word, a plural read as its singular. */
const FUNCTION_WORDS = new Set(["with", "from", "into", "onto", "over", "under", "near", "upon", "this", "that", "these", "those", "their", "there", "where",
  "when", "while", "through", "between", "beside", "behind", "before", "after", "about", "above", "below", "across", "along", "around", "toward", "towards"]);
function nameWords(text: string): Set<string> {
  const words = new Set<string>();
  for (const raw of text.toLowerCase().match(/\p{L}[\p{L}'’-]*/gu) ?? []) {
    const word = raw.replace(/['’]s$/, "");
    if (word.length < 4 || FUNCTION_WORDS.has(word)) continue;
    words.add(word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word);
  }
  return words;
}

/** The Shots of each cycle of `period` Shots, by their own numbers: "1–10, 11–20, 21–25". */
function cycleBlocks(indexes: readonly number[], period: number): string {
  const blocks: string[] = [];
  for (let start = 0; start < indexes.length; start += period) blocks.push(directorShotRanges(indexes.slice(start, start + period)));
  return blocks.join(", ");
}

/** "Shots 1–14 are labelled Stone Farmhouse (14); 15–27 Golden Wheat Field (13)": groups of Shots, the first one in full. */
function groupsLine(groups: readonly (readonly [string, readonly number[]])[], verb: string, more: string): string {
  const named = groups.slice(0, MAX_NAMED).map(([name, indexes], at) =>
    `${at === 0 ? `${shotsWord(indexes)} ${indexes.length === 1 ? "is" : "are"} ${verb}` : directorShotRanges(indexes)} ${name} (${indexes.length})`);
  return `${named.join("; ")}${groups.length > MAX_NAMED ? `; and ${groups.length - MAX_NAMED} more ${more}` : ""}.`;
}

/** The digest's sentences, most needed first; none for a film too small to need one. Pure. */
export function directorShotDigest(input: DirectorShotDigestInput): string[] {
  const shots = [...input.shots].sort((a, b) => a.index - b.index);
  if (shots.length < DIRECTOR_SHOT_DIGEST_MIN_SHOTS) return [];
  const parts = shots.map(shot => ({ shot, ...labelParts(shot.label) }));
  const placed = parts.filter(row => row.place !== null);
  const byLabel = new Map<string, number[]>();
  for (const row of placed) byLabel.set(row.place!.toLowerCase(), [...(byLabel.get(row.place!.toLowerCase()) ?? []), row.shot.index]);
  /* Labels carry a place when most of them do, and at least one place is shared; otherwise the whole label is the action. */
  const labelled = placed.length * 2 >= shots.length && byLabel.size < placed.length;
  const labelName = new Map(placed.map(row => [row.place!.toLowerCase(), row.place!] as const));
  const lines: string[] = [];

  /* Counts by label and by recorded place, as ranges. */
  if (labelled) {
    const unlabelled = parts.filter(row => row.place === null).map(row => row.shot.index);
    lines.push(`${groupsLine([...byLabel.entries()].map(([key, indexes]) => [labelName.get(key)!, indexes] as const), "labelled", "labels")}`
      + `${unlabelled.length ? ` ${shotsWord(unlabelled)} ${unlabelled.length === 1 ? "has" : "have"} no place before the label.` : ""}`);
  }
  const recordedShots = shots.filter(shot => shot.place?.trim());
  if (recordedShots.length) {
    const byPlace = new Map<string, number[]>();
    for (const shot of recordedShots) byPlace.set(shot.place!.trim(), [...(byPlace.get(shot.place!.trim()) ?? []), shot.index]);
    const unset = shots.filter(shot => !shot.place?.trim()).map(shot => shot.index);
    lines.push(`By their board panels, ${groupsLine([...byPlace.entries()], "set at", "places")}`
      + `${unset.length ? ` ${shotsWord(unset)} ${unset.length === 1 ? "has" : "have"} no recorded place.` : ""}`);
  }

  /* Labels against the places the film records, and against each Shot's own recorded place. */
  if (labelled) {
    const names = [...labelName.values()];
    const recorded = input.places ?? [];
    if (!recorded.length) lines.push(`The film records no place; ${names.length === 1 ? "this name is" : `these ${names.length} names are`} only in the labels.`);
    else {
      const unknown = names.filter(name => !recorded.some(place => same(place, name)));
      const unnamed = recorded.filter(place => !names.some(name => same(place, name)));
      if (unknown.length) lines.push(`No place the film records is called ${list(unknown)}, though the labels name ${unknown.length === 1 ? "it" : "them"}.`);
      if (unnamed.length) lines.push(`No label names ${list(unnamed)}, which the film records.`);
    }
  }
  const disagree = parts.filter(row => labelled && row.place && row.shot.place?.trim() && !same(row.place, row.shot.place));
  if (disagree.length) lines.push(`Labelled at one place and set at another by the board: ${disagree.slice(0, MAX_NAMED).map(row => `Shot ${row.shot.index} (labelled ${row.place}, set at ${row.shot.place!.trim()})`).join("; ")}${disagree.length > MAX_NAMED ? `; and ${disagree.length - MAX_NAMED} more` : ""}.`);

  /* Repeated beats: one exact cycle, else each action given to more than one Shot. */
  const actions = parts.map(row => (labelled ? row.action : row.shot.label).trim().toLowerCase().replace(/\s+/g, " "));
  const shown = new Map<string, string>(parts.map((row, at) => [actions[at], labelled ? row.action : row.shot.label.trim()] as const));
  let period: number | null = null;
  for (let p = 1; p * 2 <= actions.length && period === null; p += 1) if (actions.every((action, at) => at < p || action === actions[at - p])) period = p;
  const repeated = [...new Set(actions)].map(action => ({ action, indexes: parts.filter((_, at) => actions[at] === action).map(row => row.shot.index) })).filter(row => row.indexes.length > 1);
  const acrossPlaces = labelled && repeated.some(row => new Set(row.indexes.map(index => parts.find(part => part.shot.index === index)!.place?.toLowerCase())).size > 1);
  const noun = labelled ? "action" : "label", lead = labelled ? "After the place, the" : "The";
  if (period === 1) lines.push(`Every Shot has the same ${noun}: "${shown.get(actions[0])}".`);
  else if (period !== null) {
    const times = Math.floor(shots.length / period);
    lines.push(`${lead} same ${period} ${noun}s repeat in order every ${period} Shots (${cycleBlocks(shots.map(shot => shot.index), period)}), each ${times}${shots.length % period ? ` or ${times + 1}` : ""} times${acrossPlaces ? ", across the places" : ""}.`);
  } else if (repeated.length) {
    const said = repeated.slice(0, MAX_NAMED).map(row => `"${shown.get(row.action)}" (${shotsWord(row.indexes)})`);
    lines.push(`Given to more than one Shot${acrossPlaces ? ", across the places" : ""}: ${said.join("; ")}${repeated.length > MAX_NAMED ? `; and ${repeated.length - MAX_NAMED} more ${noun}s` : ""}.`);
  }

  /*
   * A LABEL THAT NAMES ANOTHER PLACE: a word of another place's name in the label's words, read where the Shot has a place
   * of its own (its label's, else its board panel's). A word in half the Shots or more (a name the whole film shares) says
   * nothing about one Shot and is not read.
   */
  const placeNames = [...new Set([...labelName.values(), ...(input.places ?? []), ...recordedShots.map(shot => shot.place!.trim())].map(name => name.trim()).filter(Boolean))];
  if (placeNames.length > 1) {
    const words = placeNames.map(name => ({ name, words: nameWords(name) }));
    const actionWords = parts.map(row => nameWords(labelled && row.place ? row.action : row.shot.label));
    const common = new Set([...new Set(actionWords.flatMap(set => [...set]))].filter(word => actionWords.filter(set => set.has(word)).length * 2 >= shots.length));
    const hits = new Map<string, { word: string; place: string; indexes: number[] }>();
    parts.forEach((row, at) => {
      const own = labelled && row.place ? row.place : row.shot.place?.trim() || null;
      if (!own) return;
      const ownWords = nameWords(own);
      for (const word of actionWords[at]) {
        if (common.has(word) || ownWords.has(word)) continue;
        const place = words.find(entry => !same(entry.name, own) && entry.words.has(word));
        if (!place) continue;
        const key = `${word}\u0000${place.name}`;
        hits.set(key, { word, place: place.name, indexes: [...(hits.get(key)?.indexes ?? []), row.shot.index] });
      }
    });
    const rows = [...hits.values()];
    if (rows.length) lines.push(`Labels with a word of another place than their own: ${rows.slice(0, MAX_NAMED).map(hit => `"${hit.word}" (${hit.place}) in ${shotsWord(hit.indexes)}`).join("; ")}${rows.length > MAX_NAMED ? `; and ${rows.length - MAX_NAMED} more words` : ""}.`);
  }

  /* Scenes: the Shots each holds, as ranges. */
  const scenes = new Map<number, number[]>();
  for (const shot of shots) if (typeof shot.sceneNumber === "number") scenes.set(shot.sceneNumber, [...(scenes.get(shot.sceneNumber) ?? []), shot.index]);
  if (scenes.size) {
    const rows = [...scenes.entries()].sort((a, b) => a[0] - b[0]);
    const unscened = shots.length - rows.reduce((sum, [, indexes]) => sum + indexes.length, 0);
    const matchesLabels = labelled && unscened === 0 && rows.length === byLabel.size
      && rows.every(([, indexes]) => [...byLabel.values()].some(group => group.length === indexes.length && group.every((index, at) => index === indexes[at])));
    lines.push(matchesLabels ? `The ${plural(rows.length, "scene")} ${rows.length === 1 ? "is" : "are"} the same blocks as the labels.`
      : `${plural(rows.length, "scene")}: ${rows.slice(0, MAX_NAMED).map(([scene, indexes]) => `scene ${scene} is ${shotsWord(indexes)}`).join("; ")}${rows.length > MAX_NAMED ? `; and ${rows.length - MAX_NAMED} more scenes` : ""}.`
        + `${unscened ? ` ${plural(unscened, "Shot has", "Shots have")} no scene.` : ""}`);
  }
  return lines;
}

/** The line that says where the digest comes from, above its sentences. */
export function directorShotDigestLead(shotCount: number): string {
  return `Counted by the app from the ${shotCount} Shots' labels and scenes, which are words, not pictures.`;
}
