import { FILM_SOURCE_REFS } from "./film-types";
import { FILM_LIBRARY_REF } from "./film-library";
import { effectiveSongReading } from "@/lib/projects/song-reading";
import type { StyleEntry } from "@/lib/projects/style-input";
import type { Character, CharacterCastFormV1, Project } from "@/lib/projects/types";
import type { JsonValue } from "@/lib/receipts/types";
import { planningInputWords } from "./planning-card-model";
import { isFilmPlaceReadingRef } from "./film-place-reading";
import { isFilmPlaceInventoryRef } from "./film-place-inventory";
import { planningInputRef, planningJsonValue, planningSha } from "./staleness";

/** `FILM_ADOPTED_DESIGNS_REF`, which lives in a server-only module; tests/film-adopted-design-handoff.test.mjs holds them equal. */
export const FILM_ADOPTED_DESIGNS_SOURCE_REF = "source.film-adopted-designs:";

/**
 * WHAT A PASS READS THAT IS NOT A PLANNING ARTIFACT, and the one digest of
 * each (the stage convention every Director pass follows).
 *
 * A pass records the content sha of every input it read (design §3.1), and
 * most inputs are accepted artifacts. Three are not, and each is read from
 * THIS project only (NO BLEED 1, owner 2026-09-24):
 *
 *   source.song:   the song as the Song Reader measured it, with the artist's
 *                  corrections applied (`effectiveSongReading`), and the tag's
 *                  own phases and lyrics
 *   source.words:  the artist's words -- the treatment and the brief -- as
 *                  they are stored, quoted and never paraphrased
 *   source.cast:   the character library as far as casting reads it: each
 *                  character's id, name and RECORDED cast form (the owner:
 *                  cast follows the look). A character with no recorded form
 *                  is listed as such and cannot be cast.
 *   source.castable: who THIS piece may cast (`planningCastableDigest`): the
 *                  library, or, when the artist turned it off, only the
 *                  characters made official from this piece's own proofs.
 *                  Recorded by the two passes that cast -- the look and
 *                  presence -- and by nothing else, so turning the library
 *                  off, or making or dropping one of the piece's own
 *                  characters, stales exactly those two (review 2026-09-25:
 *                  riding the switch on the words staled the song notes and
 *                  the style, which read no casting, and left an accepted
 *                  presence casting a character the piece may no longer cast).
 *   source.styles: the artist's Style Playground library as a pitch reads it
 *                  (`planningStylesDigest`): each rendering style's id, name,
 *                  tags, style tags and whether a proof was rendered. Recorded
 *                  by the look alone, which may commit a pitch to one entry
 *                  (`styleId`) and then carries that entry's words byte for
 *                  byte; so a library edit stales the look and nothing that
 *                  read no style (the song notes, 2026-09-26).
 *
 * Each digest is the whole of what a prompt may carry from that source, so the
 * sha of the digest is exactly what the pass read. A pass records these refs
 * beside its artifact refs, the reuse key covers them (a changed treatment is
 * a new question, not the old answer linked), and staleness compares them
 * with the project as it is now (`planningSourceShas`). Nothing else about the
 * project reaches a planning prompt: no other project, no house style, no
 * persona, no folder on disk.
 *
 * Pure: `sources-server.ts` reads the library and returns the current shas.
 */

export const PLANNING_SOURCE_KINDS = Object.freeze({
  song: "source.song",
  words: "source.words",
  cast: "source.cast",
  castable: "source.castable",
  styles: "source.styles",
} as const);

export const PLANNING_SOURCE_REFS = Object.freeze({
  song: planningInputRef(PLANNING_SOURCE_KINDS.song),
  words: planningInputRef(PLANNING_SOURCE_KINDS.words),
  cast: planningInputRef(PLANNING_SOURCE_KINDS.cast),
  castable: planningInputRef(PLANNING_SOURCE_KINDS.castable),
  styles: planningInputRef(PLANNING_SOURCE_KINDS.styles),
} as const);

/* ------------------------------------------------------------------- song */

export interface PlanningSongSection {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly bars: number;
  readonly energyLevel: string;
  readonly energyRank: number;
  /** The measured layers playing, by name ("drums", "sub"). */
  readonly layers: readonly string[];
  readonly changes: readonly string[];
  /** The artist's name for it, else null. */
  readonly label: string | null;
  /** The tag phase the reader aligned here: a SUGGESTION. */
  readonly suggestedLabel: string | null;
}

export interface PlanningSongTagSection {
  readonly header: string;
  readonly notes: readonly string[];
  readonly lyrics: readonly string[];
  readonly declaredBars: number | null;
}

export interface PlanningSongDigest {
  readonly title: string;
  readonly durationSeconds: number;
  readonly bpm: number;
  readonly barSeconds: number;
  readonly key: string | null;
  readonly mode: "major" | "minor" | null;
  readonly sections: readonly PlanningSongSection[];
  readonly tag: {
    readonly present: boolean;
    readonly declaredBpm: number | null;
    readonly declaredBars: number | null;
    readonly preamble: readonly string[];
    readonly sections: readonly PlanningSongTagSection[];
  };
}

const round = (value: number, places = 3) => Number(value.toFixed(places));

/** The song as a pass may read it, or null when this project's song has not been read. */
export function planningSongDigest(project: Pick<Project, "song">): PlanningSongDigest | null {
  const effective = effectiveSongReading(project.song ?? null);
  if (!effective || !project.song) return null;
  const reading = effective.reading;
  return {
    title: project.song.name,
    durationSeconds: round(reading.durationSeconds),
    bpm: round(effective.bpm, 2),
    barSeconds: round(effective.barSeconds, 4),
    key: reading.descriptors.key,
    mode: reading.descriptors.mode,
    sections: effective.sections.map((section) => ({
      index: section.index,
      start: section.start,
      end: section.end,
      bars: section.bars,
      energyLevel: section.energyLevel,
      energyRank: section.energyRank,
      layers: (Object.entries(section.layers) as [string, boolean][]).filter(([, on]) => on).map(([layer]) => layer),
      changes: [...section.changes],
      label: section.label,
      suggestedLabel: section.suggestedLabel,
    })),
    tag: {
      present: reading.tag.present,
      declaredBpm: reading.tag.declaredBpm,
      declaredBars: reading.tag.declaredBars,
      preamble: [...reading.tag.preamble],
      sections: reading.tag.sections.map((section) => ({
        header: section.header,
        notes: [...section.notes],
        lyrics: [...section.lyrics],
        declaredBars: section.declaredBars,
      })),
    },
  };
}

/* ------------------------------------------------------------------ words */

export interface PlanningWordsDigest {
  /** The project's treatment, as stored (ends trimmed), or "". */
  readonly treatment: string;
  /** The project's brief, as stored (ends trimmed), or "". */
  readonly brief: string;
}

/**
 * The artist's words. Always present: a project with none is a piece with no
 * words, which is a fact the passes read. The library switch is NOT here: it
 * is who the piece may cast, `source.castable`, which only the passes that
 * cast record.
 */
export function planningWordsDigest(project: Pick<Project, "treatment" | "brief">): PlanningWordsDigest {
  return {
    treatment: typeof project.treatment === "string" ? project.treatment.trim() : "",
    brief: typeof project.brief === "string" ? project.brief.trim() : "",
  };
}

/* ------------------------------------------------------------------- cast */

export interface PlanningCastEntry {
  readonly id: string;
  readonly name: string;
  /** The form the library records for this character, or null when none is recorded (it cannot be cast). */
  readonly castForm: CharacterCastFormV1 | null;
  /**
   * The piece a CAST VARIANT was made for (`Character.derivedFrom.projectId`, 2026-11-16): present only on such a
   * character, so every other entry, and every digest without one, is byte for byte what it was. Read only by
   * `planningCastableDigest`, which never passes it on.
   */
  readonly pieceOf?: string;
}

export interface PlanningCastDigest {
  readonly characters: readonly PlanningCastEntry[];
  /**
   * Present only on the CASTABLE digest of a piece whose artist turned the
   * library off (`planningCastableDigest`): these are the characters made for
   * this piece, not the library. Never on the digest `source.cast` hashes.
   */
  readonly pieceOnly?: true;
}

/** The library as casting reads it, in id order so the digest does not move when a record is touched. */
export function planningCastDigest(characters: readonly Pick<Character, "id" | "name" | "castForm" | "derivedFrom">[]): PlanningCastDigest {
  return {
    characters: [...characters]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((character) => ({
        id: character.id,
        name: character.name,
        castForm: character.castForm
          ? { embodiment: character.castForm.embodiment, form: character.castForm.form, pronoun: character.castForm.pronoun }
          : null,
        ...(typeof character.derivedFrom?.projectId === "string" && character.derivedFrom.projectId ? { pieceOf: character.derivedFrom.projectId } : {}),
      })),
  };
}

/** A castable entry as the passes read it: who and in what form, never which piece a variant was made for. */
export function planningCastEntryForPass(entry: PlanningCastEntry): PlanningCastEntry {
  if (entry.pieceOf === undefined) return entry;
  const { pieceOf: _piece, ...rest } = entry;
  return rest;
}

/**
 * WHO THE DIRECTOR MAY CAST IN THIS PIECE: the library as casting reads it,
 * unless the artist turned the library off (`directorCastsLibrary === false`).
 * Then it is exactly the characters made official FROM THIS PIECE'S OWN PROOF
 * -- a character card, not dropped, drawn as a proof on this board
 * (`proofConceptId`) and made official from it, so its `officialId` names the
 * record the casting room created (`createStoryboardCastingOfficial` refuses a
 * card with no proof) -- and nothing else; with no such card it is empty, and
 * the look reads "The library is empty".
 *
 * NOT every official card. A library record PLACED on the board -- by the
 * Director's accepted Presence (`placeLibraryRecordOnStoryboardCasting`) or by
 * the artist's "Add a person from the library" -- is an official card too,
 * with no proof and no picture. Counting those let a piece whose Presence was
 * accepted with the library on keep offering that library character as "made
 * for this piece" after the library was turned off (review 2026-09-25).
 *
 * AND THE LIBRARY CHARACTERS THE ARTIST PICKED FOR THIS FILM
 * (`Project.filmLibrary.characterIds`, 2026-11-16). A pick is the artist naming
 * one existing character for this piece, so with the library off it is the one
 * library record this piece may still cast; every Film starts with the library
 * off (film intake), so without this a pick could never be cast. An absent or
 * empty pick list leaves this digest exactly as it was.
 *
 * Only the look and presence cast from this. The names a picture may never
 * carry (W22) stay the whole library's, read from `source.cast`, because a
 * library name in a render-bound field is a leak whether or not this piece may
 * cast that character. Pure: the caller supplies the library it read.
 */
export function planningCastableDigest(
  project: Pick<Project, "directorCastsLibrary" | "storyboardBoard" | "filmLibrary"> & { readonly id?: string },
  library: PlanningCastDigest,
): PlanningCastDigest {
  if (project.directorCastsLibrary !== false) return library.characters.some((character) => character.pieceOf !== undefined)
    ? { ...library, characters: library.characters.map(planningCastEntryForPass) } : library;
  const official = new Set((project.storyboardBoard?.casting ?? [])
    .filter((card) => card.kind === "character" && card.status !== "dropped"
      && typeof card.officialId === "string" && card.officialId
      && typeof card.proofConceptId === "string" && card.proofConceptId)
    .map((card) => card.officialId as string));
  const picked = project.filmLibrary?.characterIds;
  for (const id of Array.isArray(picked) ? picked : []) official.add(id);
  /* A CAST VARIANT MADE FOR THIS PIECE (2026-11-16): drawn from its own approved pictures and made official here,
     exactly as a casting card's proof is, so it is this piece's own as that card is. */
  for (const character of library.characters) if (typeof project.id === "string" && character.pieceOf === project.id) official.add(character.id);
  return { characters: library.characters.filter((character) => official.has(character.id)).map(planningCastEntryForPass), pieceOnly: true };
}

/* ----------------------------------------------------------------- styles */

export interface PlanningStyleEntry {
  readonly id: string;
  readonly name: string;
  /** The entry's leading slot, the medium ("Gouache Painting, visible brushwork"). */
  readonly tags: readonly string[];
  /** The entry's trailing slot, the surface ("paper tooth, wet wash layers"). */
  readonly styleTags: readonly string[];
  /** Whether the Playground rendered a proof of it: the one evidence that its words draw what they say. */
  readonly proof: boolean;
}

export interface PlanningStylesDigest {
  readonly styles: readonly PlanningStyleEntry[];
}

/**
 * THE STYLE LIBRARY AS A PITCH READS IT (the look's committed medium,
 * 2026-09-26): the RENDERING styles only (kind "style"; a shot or artist entry
 * is not a medium), in id order so the digest does not move when an entry is
 * touched, and only what a pitch copies or is told: the words and whether a
 * proof exists. A preview, a demo or a note is not here, so rendering one
 * stales nothing.
 */
export function planningStylesDigest(entries: readonly Pick<StyleEntry, "id" | "name" | "tags" | "styleTags" | "proof" | "kind">[]): PlanningStylesDigest {
  return {
    styles: entries
      .filter((entry) => (entry.kind ?? "style") === "style")
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        tags: [...entry.tags],
        styleTags: [...entry.styleTags],
        proof: entry.proof !== null && entry.proof !== undefined,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/** The sha a pass records for a digest. */
export function planningDigestSha(digest: unknown): string {
  return planningSha(planningJsonValue(digest, "source digest") as JsonValue);
}

/**
 * What a missing input means, in words: an upstream stage nobody accepted, or
 * a project source that is not there yet. For refusals and the stage table.
 * `words` are the server's own sentences for refs whose state only it can read
 * (a place's picture being read, `film-place-reading-server.ts`, or listed,
 * `film-place-inventory-server.ts`); an empty sentence is said by another
 * ref's (places being read are named together).
 */
export function describeMissingPlanningInputs(refs: readonly string[], words: Readonly<Record<string, string>> = {}): string {
  const said = refs.flatMap((ref): string[] => {
    if (Object.hasOwn(words, ref)) return words[ref] ? [words[ref]] : [];
    if (isFilmPlaceReadingRef(ref)) return ["the Director has not read where things stand in that place's picture yet"];
    if (isFilmPlaceInventoryRef(ref)) return ["the Director has not listed what that place's picture shows yet"];
    return [describeMissingPlanningInput(ref)];
  });
  return said.join("; ");
}
function describeMissingPlanningInput(ref: string): string {
  if (ref === PLANNING_SOURCE_REFS.song) return "the song has not been read yet (read it on the song step)";
  if (ref === PLANNING_SOURCE_REFS.words) return "the artist's words could not be read";
  if (ref === FILM_SOURCE_REFS.words) return "the Film treatment and brief are unavailable for this piece";
  if (ref === FILM_SOURCE_REFS.clock) return "the Film frame rate or target length is unavailable or invalid";
  if (ref === PLANNING_SOURCE_REFS.cast) return "the character library could not be read";
  if (ref === PLANNING_SOURCE_REFS.castable) return "who this piece may cast could not be read";
  if (ref === PLANNING_SOURCE_REFS.styles) return "the style library could not be read";
  if (ref === FILM_LIBRARY_REF) return "the places and characters picked for this film could not be read";
  /* Missing only while an adoption is recorded and no longer current (`filmAdoptedDesignSourceSha`): the story words or
     brief changed after it, or the pinned draft no longer reads (a record cause; the Director's `lapsed` names which).
     A name, length or cast-policy change keeps it (story-identity U1, 2026-11-23). */
  if (ref === FILM_ADOPTED_DESIGNS_SOURCE_REF) return "the story you adopted no longer counts (its story text or brief changed after you adopted it, or its recorded draft can no longer be read), so its people and places cannot be planned from; put the adopted text back, or ask the Director for a new draft and adopt it";
  /* The stage by its name on the card, never the raw `kind:key`: its colon ran into the sentence ("song.notes:;"). */
  return `${planningInputWords(ref)} is not accepted yet`;
}
