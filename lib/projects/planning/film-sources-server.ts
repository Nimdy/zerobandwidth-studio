import { FILM_CAST_POLICY_REF, filmCastPolicySource, filmCastPolicySourceSha256 } from "./film-visual";
import "server-only";
import type { Project } from "@/lib/projects/types";
import type { PlanningPassContext } from "./registry";
import { FilmContractError, FILM_SOURCE_REFS, FILM_ARTIFACT_KINDS, type FilmWordsSourceV1, type FilmClockSourceV1 } from "./film-types";
import { filmWordsSource, filmClockSource, filmWordsSourceSha256, filmClockSourceSha256 } from "./film-sources";
import { parseFilmNotesReading, type FilmNotesReadingV1 } from "./film-notes";
import { filmAdoptedDesignSourceSha, FILM_ADOPTED_DESIGNS_REF } from "./film-adopted-design-source-server";

/** Separate leaves: notes read exact words; a future timeline reads the clock/target too. No old digest is changed. */
export function filmPlanningSourceShas(project: Project): Map<string, string> {
  const result = new Map<string, string>();
  const words = filmWordsSource(project);
  if (!words) return result;
  result.set(FILM_SOURCE_REFS.words, filmWordsSourceSha256(words));
  const adoptedDesignsSha = filmAdoptedDesignSourceSha(project);
  if (adoptedDesignsSha) result.set(FILM_ADOPTED_DESIGNS_REF, adoptedDesignsSha);
  const policy = filmCastPolicySource(project);
  if (policy) result.set(FILM_CAST_POLICY_REF, filmCastPolicySourceSha256(policy));
  try {
    const clock = filmClockSource(project);
    if (clock) result.set(FILM_SOURCE_REFS.clock, filmClockSourceSha256(clock));
  } catch (error) {
    // An invalid clock cannot pretend to be a default or prevent a words-only notes pass.
    if (!(error instanceof FilmContractError)) throw error;
  }
  return result;
}
function changed(label: string): never {
  throw new Error(`${label} changed after this pass was admitted, so its recorded source is no longer what it would read. Run it again.`);
}
export function recordedFilmWords(context: PlanningPassContext): FilmWordsSourceV1 {
  const source = filmWordsSource(context.project);
  if (!source) throw new Error("This piece has no Film treatment source; existing historical Film notes remain readable.");
  if (filmWordsSourceSha256(source) !== context.inputs[FILM_SOURCE_REFS.words]) changed("The Film treatment/brief");
  return source;
}
export function recordedFilmClock(context: PlanningPassContext): FilmClockSourceV1 {
  const source = filmClockSource(context.project);
  if (!source) throw new Error("This piece has no Film timing source.");
  if (filmClockSourceSha256(source) !== context.inputs[FILM_SOURCE_REFS.clock]) changed("The Film frame rate/target duration");
  return source;
}
/** New downstream work cannot stamp current source hashes onto an accepted reading of older words. */
export function recordedFilmNotes(context: PlanningPassContext): FilmNotesReadingV1 {
  const source = recordedFilmWords(context);
  const ref = `${FILM_ARTIFACT_KINDS.notes}:`;
  const artifact = context.readInput(ref);
  if (!artifact || artifact.contentSha !== context.inputs[ref]) throw new Error("The exact accepted Film notes this pass recorded can no longer be read.");
  const reading = parseFilmNotesReading(artifact.content);
  if (reading.notes.sourceSha256 !== filmWordsSourceSha256(source)) throw new Error("The accepted Film notes read an earlier treatment/brief. Refresh those notes before planning from the changed source.");
  return reading;
}

export function recordedFilmCastPolicy(context: PlanningPassContext) {
  const source = filmCastPolicySource(context.project);
  if (!source || filmCastPolicySourceSha256(source) !== context.inputs[FILM_CAST_POLICY_REF]) changed("The Film cast policy");
  return source;
}
