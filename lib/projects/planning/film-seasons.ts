import type { FilmLookV1 } from "./film-look-types";
import type { PlanningFinding } from "./planning-findings";

/**
 * A STORY THAT MOVES THROUGH THE SEASONS SHOWS EACH ONE (film-look@9; owner, 2026-12-04: "there needs to be 4 scenes because
 * this is a spring summer fall winter ... a better color palette as well"). Every look had four key frames for that film and
 * two places, each used in two seasons, and a picture takes its colours from its place: spring and autumn were drawn in one
 * palette, summer and winter in the other. A place has one picture, so a place in another season is another place, with its
 * own colours. The seasons are read from the artist's own words; nothing is asked of a story that names fewer than two.
 */
type SeasonId = "spring" | "summer" | "autumn" | "winter";
export interface FilmSeason {
  readonly id: SeasonId;
  /** The artist's own word for it: "fall" stays "fall". */
  readonly word: string;
}
/** Two seasons can be a memory or a comparison, so they are only described to the planner; from three on they are checked. */
export const FILM_SEASONS_CHECKED_FROM = 3;

/* "Fall" is a season only where it reads as one: "in fall", "summer, fall", "summer and fall"; never "snow begins to fall". */
const SEASONS: readonly (readonly [SeasonId, RegExp])[] = [
  ["spring", /\b(spring)(?:time)?\b/i],
  ["summer", /\b(summer)(?:time)?\b/i],
  ["autumn", /\b(autumn)\b|(?:\b(?:in|this|every|each|early|late|during|until|into|by)\s+(?:the\s+)?|\bsummer(?:\s+(?:and|to|into|then))?\s+|(?:^|[\n.,:;/(])\s*)(fall)\b(?!\s+(?:asleep|down|off|over|away|apart|into|onto|behind|from|to|of|on)\b)/i],
  ["winter", /\b(winter)(?:time)?\b/i],
];

/** The seasons the artist's words name, in the order they first name them; none when there are fewer than two. */
export function filmStorySeasons(text: string): readonly FilmSeason[] {
  const found = SEASONS.flatMap(([id, pattern]) => {
    const match = pattern.exec(text), word = match?.slice(1).find(Boolean);
    return match && word ? [{ id, word: word.toLowerCase(), at: match.index }] : [];
  }).sort((a, b) => a.at - b.at);
  return found.length < 2 ? [] : found.map(({ id, word }) => ({ id, word }));
}

/** What the planner is told, or nothing when the story does not move through seasons. */
export function filmSeasonLines(seasons: readonly FilmSeason[]): string[] {
  if (!seasons.length) return [];
  const words = seasons.map((season) => season.word);
  return [`SEASONS: The source names these seasons: ${words.join(", ")}. A place has one picture, which can show only one season, so where the story happens in a season, that season has a place of its own, even when the story comes back to the same spot. Name each with its season ("Old Harbour in ${words[0]}", "Old Harbour in ${words[1]}"). Give each of these places its own paletteGroup with two to four colours that belong to that season in this direction's light: its sky, ground, plants and water. Someone must be able to tell the seasons apart by colour alone. The first keyFrames are one for each season, in the order above, each set in that season's own place; its title begins with the season, and its words describe what that season looks like there. A library place keeps its exact name.`];
}

const namesSeason = (text: string, season: FilmSeason) => (season.id === "autumn" ? /\b(?:autumn|fall)\b/i : new RegExp(`\\b${season.id}(?:time)?\\b`, "i")).test(text);

/** A season with no picture, or two seasons sharing a place or its colours: asked again once. It never stops a choice. */
export function filmSeasonFindings(look: FilmLookV1, seasons: readonly FilmSeason[]): PlanningFinding[] {
  if (seasons.length < FILM_SEASONS_CHECKED_FROM) return [];
  return look.pitches.flatMap((pitch, at): PlanningFinding[] => {
    const places = new Map(pitch.places.map((place) => [place.id, place]));
    const shown = seasons.map((season) => ({ season,
      frame: pitch.keyFrames.find((frame) => namesSeason(frame.title, season)) ?? pitch.keyFrames.find((frame) => namesSeason(places.get(frame.placeId)?.name ?? "", season)) ?? null }));
    const missing = shown.filter((row) => !row.frame).map((row) => row.season.word);
    /* A library place's picture and colours are the artist's own: it may serve two seasons. */
    const own = shown.flatMap((row) => { const place = row.frame ? places.get(row.frame.placeId) : undefined; return place && place.locationId === undefined ? [{ word: row.season.word, group: place.paletteGroup }] : []; });
    const alike = own.filter((row) => own.some((other) => other !== row && other.group === row.group)).map((row) => row.word);
    if (!missing.length && !alike.length) return [];
    return [{ code: "FILM-SEASONS", severity: "gate", retake: "once", path: `pitches[${at}].keyFrames`,
      message: [`The story moves through ${seasons.map((season) => season.word).join(", ")}.`,
        ...(missing.length ? [`Pitch ${pitch.letter} has no key frame for ${missing.join(", ")}. Give every season its own, with the season in its title.`] : []),
        ...(alike.length ? [`Pitch ${pitch.letter} gives ${alike.join(", ")} the same colours. Give every season its own place and its own paletteGroup.`] : [])].join(" ") }];
  });
}
