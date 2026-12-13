import "server-only";
import type { Project } from "@/lib/projects/types";
import { currentAcceptedPlanningArtifact } from "../artifact-store";
import { chosenPitch, type PitchV1 } from "../look-types";
import type { PlanningPassContext } from "../registry";
import { parseSongNotesV1, type SongNotesV1 } from "../song-notes-types";
import { planningCastLibrary, planningStyleLibrary } from "../sources-server";
import {
  PLANNING_SOURCE_REFS,
  planningCastableDigest,
  planningDigestSha,
  planningSongDigest,
  planningWordsDigest,
  type PlanningCastDigest,
  type PlanningSongDigest,
  type PlanningStylesDigest,
  type PlanningWordsDigest,
} from "../sources";
import { requireInputContent } from "../stage-kit";

/**
 * What the Director's first passes share: reading a recorded source and
 * PROVING it is the one the pass was admitted with, reading the accepted
 * notes and the chosen pitch, and the kinds and order of the stages.
 *
 * A SOURCE IS READ AGAINST ITS RECORDED SHA. The runner records each source's
 * sha from the project it just read; a pass that then read the library (or
 * the project) again and got something else would write an artifact whose
 * inputs lie about what it read. So each reader recomputes the digest and
 * refuses a mismatch -- "run it again" -- instead of trusting that nothing
 * moved in between.
 */

export const DIRECTOR_KINDS = Object.freeze({
  notes: "song.notes",
  look: "look",
  style: "design.style",
  presence: "design.presence",
  place: "design.place",
  props: "design.props",
  /* `board-lint-context-server` reads the accepted section plan under this kind for T2 and T4. */
  sections: "plan.sections",
  /* One per section, keyed by its index; the shot writer and the text revision both write it. */
  shots: "plan.shots",
} as const);

/** Where each stage sits (design §3.3's S numbers, times ten). */
export const DIRECTOR_STAGE_ORDER = Object.freeze({
  "song-notes": 30,
  look: 60,
  "design-style": 90,
  "design-presence": 100,
  "design-place": 120,
  "design-props": 130,
  "section-plan": 180,
  shots: 190,
  "revise-panel": 210,
} as const);

export const NOTES_REF = `${DIRECTOR_KINDS.notes}:`;
export const LOOK_REF = `${DIRECTOR_KINDS.look}:`;
export const STYLE_REF = `${DIRECTOR_KINDS.style}:`;
export const PRESENCE_REF = `${DIRECTOR_KINDS.presence}:`;
export const placeRef = (placeId: string) => `${DIRECTOR_KINDS.place}:${placeId}`;
export const PROPS_REF = `${DIRECTOR_KINDS.props}:`;
export const SECTIONS_REF = `${DIRECTOR_KINDS.sections}:`;
export const shotsRef = (sectionIndex: number | string) => `${DIRECTOR_KINDS.shots}:${sectionIndex}`;

function mismatch(what: string): Error {
  return new Error(`${what} changed after this pass was admitted, so what it would read is not what it recorded. Run it again.`);
}

export function recordedSong(context: PlanningPassContext): PlanningSongDigest {
  const song = planningSongDigest(context.project);
  if (!song) throw new Error("This project's song has not been read; read it first.");
  if (planningDigestSha(song) !== context.inputs[PLANNING_SOURCE_REFS.song]) throw mismatch("The song reading");
  return song;
}

export function recordedWords(context: PlanningPassContext): PlanningWordsDigest {
  const words = planningWordsDigest(context.project);
  if (planningDigestSha(words) !== context.inputs[PLANNING_SOURCE_REFS.words]) throw mismatch("The artist's words");
  return words;
}

export async function recordedCast(context: PlanningPassContext): Promise<PlanningCastDigest> {
  const cast = await planningCastLibrary();
  if (planningDigestSha(cast) !== context.inputs[PLANNING_SOURCE_REFS.cast]) throw mismatch("The character library");
  return cast;
}

/**
 * WHO THIS PIECE MAY CAST, as the pass recorded it (`source.castable`): the
 * library, or only the piece's own officials when the artist turned the
 * library off. Read by the two passes that cast, the look and presence.
 */
export async function recordedCastable(context: PlanningPassContext): Promise<PlanningCastDigest> {
  const castable = planningCastableDigest(context.project, await planningCastLibrary());
  if (planningDigestSha(castable) !== context.inputs[PLANNING_SOURCE_REFS.castable]) throw mismatch("Who this piece may cast");
  return castable;
}

/** The style library as the look recorded it (`source.styles`): the only pass that reads it. */
export async function recordedStyles(context: PlanningPassContext): Promise<PlanningStylesDigest> {
  const styles = await planningStyleLibrary();
  if (planningDigestSha(styles) !== context.inputs[PLANNING_SOURCE_REFS.styles]) throw mismatch("The style library");
  return styles;
}

export function recordedNotes(context: PlanningPassContext): SongNotesV1 {
  const parsed = parseSongNotesV1(requireInputContent(context, NOTES_REF));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

export function recordedChosenPitch(context: PlanningPassContext): PitchV1 {
  const pitch = chosenPitch(requireInputContent(context, LOOK_REF));
  if (!pitch) throw new Error("The accepted look names no chosen pitch; choose one first.");
  return pitch;
}

/** The pitch the artist chose, as accepted NOW: what a keyed stage lists its keys from. */
export function acceptedChosenPitch(project: Pick<Project, "id">): PitchV1 | null {
  const look = currentAcceptedPlanningArtifact(project.id, DIRECTOR_KINDS.look, "");
  return look ? chosenPitch(look.content) : null;
}

/** Every library character's name: none may be written in words that become a picture (W22). */
export function libraryNames(cast: PlanningCastDigest): string[] {
  return cast.characters.map((character) => character.name.trim()).filter(Boolean);
}

/** New offerings only. Stored music artifacts, input hashes and durable job identities are unchanged. */
export function musicPlanningApplies(project: Pick<Project,"kind"|"song">): boolean {
  return project.kind !== "visual" || Boolean(project.song);
}
