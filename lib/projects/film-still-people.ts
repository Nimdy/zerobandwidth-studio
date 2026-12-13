import type { Project, Shot } from "@/lib/projects/types";

/**
 * HOW MANY PEOPLE A FILM STILL SHOWS, COUNTED AFTER IT IS DRAWN (owner, 2026-12-07: Shot 2 of the four-seasons Film
 * carried a second, see-through woman holding the satchel, §8ea, and nothing said so before its clip was offered).
 *
 * Since the face instruments were removed (§8dz) nothing looked at a drawn still: every "second person" check reads the
 * WORDS before drawing. This is the picture reader (Qwen3-VL-8B on the Spark's CPU, the instrument the Word test counts
 * people with) asked one short question of each drawn Film still, recorded once per still (its keyframe Run), and set
 * beside how many people the shot plans. A different count is shown to the artist with where the reader saw each
 * person; it never redraws, accepts or blocks anything. The reader can miscount, so the words say "counted", and the
 * artist opens the picture.
 *
 * This module is pure (the Still and Motion steps read it); the reading lives in `film-still-people-server.ts`.
 */

export const FILM_STILL_PEOPLE_INSTRUMENT = Object.freeze({
  id: "film-still-people",
  version: 1,
  /** The model file the question is meant for; a reader serving another is treated as unavailable. */
  model: "Qwen3-VL-8B-Instruct-Q4_K_M.gguf",
  /** As the place reading sends a picture: a JPEG at most this wide. */
  width: 1344,
  quality: 90,
  temperature: 0,
  maxTokens: 200,
});

/**
 * The question. It names the forms a stray person takes in these stills (from behind, cut off, see-through: §8ea's
 * ghost carrier, §8ag's reflection) so a partial person is counted, and asks for the number alone first so the answer
 * is read without judgement; the lines after it say where, for the artist.
 */
export const FILM_STILL_PEOPLE_PROMPT = [
  "Count the people in this picture.",
  "Count every person you can see, even partly: anyone seen from behind, far away, cut off by the edge, reflected, see-through or ghostly, and any legs, arms or body that belong to a person.",
  "Write the number alone on the first line.",
  "Then write one short line for each person saying where they are in the picture.",
].join(" ");

const NUMBER_WORDS: Readonly<Record<string, number>> = { zero: 0, none: 0, no: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** The most "where" lines kept, and their length. */
const WHERE_LINES = 8;
const WHERE_CHARS = 100;

export interface FilmStillPeopleReadV1 {
  readonly people: number;
  /** Where the reader saw each person, in its words, as it wrote them. */
  readonly where: readonly string[];
}

/** Read the reader's answer: the number on its first line (a digit or a word), then up to eight lines of where. */
export function parseFilmStillPeopleAnswer(text: string): { readonly ok: true; readonly value: FilmStillPeopleReadV1 } | { readonly ok: false; readonly error: string } {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]+|\d+[.)]\s)\s*/, "").trim()).filter(Boolean);
  const first = (lines[0] ?? "").toLowerCase().replace(/[*_`.:]/g, " ").trim();
  const digits = /^(\d{1,2})\b/.exec(first);
  const word = /^([a-z]+)\b/.exec(first);
  const people = digits ? Number(digits[1]) : word && Object.hasOwn(NUMBER_WORDS, word[1]) ? NUMBER_WORDS[word[1]] : null;
  if (people === null) return { ok: false, error: `the answer did not start with a number ("${(lines[0] ?? "").slice(0, 60)}")` };
  const where = lines.slice(1, 1 + WHERE_LINES).map((line) => line.length > WHERE_CHARS ? `${line.slice(0, WHERE_CHARS - 1)}…` : line);
  return { ok: true, value: { people, where } };
}

/**
 * How many people this Film shot plans, or null when it cannot be said as one number (an unnamed someone, or a shot
 * outside a Film). Read from its board panel's planned presence when the shot has one, else from its cast.
 */
export function filmStillExpectedPeople(project: Pick<Project, "storyboardBoard">, shot: Pick<Shot, "film" | "storyboardPanelId" | "castMemberIds">): number | null {
  if (!shot.film) return null;
  const panel = shot.storyboardPanelId ? project.storyboardBoard?.panels.find((row) => row.id === shot.storyboardPanelId) : undefined;
  const presence = panel?.plan?.presence;
  if (presence) {
    switch (presence.kind) {
      case "none": return 0;
      case "cast": case "cast-distant": return 1;
      case "ensemble": return presence.members.length;
      default: return null;
    }
  }
  return shot.castMemberIds?.length ?? 0;
}

/** One still's check, as the steps read it: waiting for the reader, read, or not readable (with why). */
export interface FilmStillPeopleCheck {
  readonly shotId: string;
  /** The still it is about: a new still is a new check. */
  readonly keyframeRunId: string;
  readonly expected: number;
  readonly state: "waiting" | "read" | "failed";
  readonly people: number | null;
  readonly where: readonly string[];
  readonly error: string | null;
  readonly readAt: string | null;
}

/** The check for this shot's CURRENT still, or null (none, or one about an older still). */
export function currentFilmStillPeopleCheck(checks: Readonly<Record<string, FilmStillPeopleCheck>> | null | undefined, shot: Pick<Shot, "id" | "keyframeRunId">): FilmStillPeopleCheck | null {
  const check = checks?.[shot.id];
  return check && shot.keyframeRunId && check.keyframeRunId === shot.keyframeRunId ? check : null;
}

/** True when the reader counted a different number of people than the shot plans. */
export function filmStillPeopleMismatch(check: FilmStillPeopleCheck | null): check is FilmStillPeopleCheck & { readonly people: number } {
  return check?.state === "read" && check.people !== null && check.people !== check.expected;
}

const people = (count: number) => count === 0 ? "nobody" : count === 1 ? "1 person" : `${count} people`;

/** The words for a different count: "The picture reader counted 2 people in Shot 2's still; the shot plans 1 person." */
export function filmStillPeopleWords(check: FilmStillPeopleCheck & { readonly people: number }, shotIndex: number): string {
  return `The picture reader counted ${people(check.people)} in Shot ${shotIndex}'s still; the shot plans ${people(check.expected)}.`;
}

/** A frame's short mark: "2 people?" (the reader can miscount, so it asks). */
export function filmStillPeopleMark(check: FilmStillPeopleCheck & { readonly people: number }): string {
  return check.people === 0 ? "Nobody?" : `${people(check.people)}?`;
}

/** The sheet's mark for a frame whose still the reader counted differently from the plan ("2 people?"), else null. */
export function filmStillPeopleFrameMark(checks: Readonly<Record<string, FilmStillPeopleCheck>> | null | undefined, shot: Pick<Shot, "id" | "keyframe" | "keyframeRunId">): string | null {
  const check = shot.keyframe ? currentFilmStillPeopleCheck(checks, shot) : null;
  return filmStillPeopleMismatch(check) ? filmStillPeopleMark(check) : null;
}
