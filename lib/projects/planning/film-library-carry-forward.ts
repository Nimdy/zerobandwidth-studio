import type { FilmLookV1, FilmPitchV1 } from "./film-look-types";
import type { PresenceV1 } from "./director-types";
import type { PitchCastV1 } from "./look-types";
import type { CharacterCastFormV1 } from "@/lib/projects/types";
import type { LibraryRecordKind } from "./library-scope";

/**
 * CARRY FORWARD INSTEAD OF REGENERATING (owner, 2026-11-16: "make it optional
 * but also make sure it doesnt impact anything down the road if a regen is
 * required"). When the artist swaps or removes a library record a version
 * binds, "Update" makes a NEW version that copies the accepted one with only
 * that binding replaced: the same letter, title, palette, rule, places, frames
 * and words; every artist edit and accepted guidance note stays, because the
 * copy is of exactly what was accepted. Pure: the server reads the records and
 * writes the draft (`film-library-carry-forward-server.ts`), which the artist
 * accepts with one press. Nothing here accepts, chooses or renders.
 */

/** One binding to replace: the record the version binds now, and what binds in its place (null: nothing, removed). */
export interface FilmLibraryRebinding {
  readonly kind: LibraryRecordKind;
  readonly from: string;
  readonly to: string | null;
}

export interface FilmLibraryRecordFacts {
  readonly characters: ReadonlyMap<string, { readonly name: string; readonly castForm: CharacterCastFormV1 | null }>;
  readonly locations: ReadonlyMap<string, { readonly name: string }>;
  /** The adopted story's name for the role a library character played, by that character's id: what a removed role is called as a need. */
  readonly roles?: ReadonlyMap<string, string>;
}

export type FilmCarryForward<T> = { readonly ok: true; readonly value: T; readonly diff: readonly string[] } | { readonly ok: false; readonly error: string };

const quote = (text: string) => `“${text}”`;
const nameOf = (facts: FilmLibraryRecordFacts, kind: LibraryRecordKind, id: string) =>
  (kind === "character" ? facts.characters.get(id)?.name : facts.locations.get(id)?.name) ?? id;

/** The look with each binding replaced in every pitch, `chosen` cleared for the artist's one press, and the diff in plain words (the chosen pitch's). */
export function carryFilmLookForward(look: FilmLookV1, rebindings: readonly FilmLibraryRebinding[], facts: FilmLibraryRecordFacts): FilmCarryForward<FilmLookV1> {
  if (!look.chosen) return { ok: false, error: "This look has no chosen direction to carry forward." };
  const chosenLetter = look.chosen;
  let diff: string[] = [];
  const pitches: FilmPitchV1[] = [];
  for (const pitch of look.pitches) {
    const lines: string[] = [];
    let cast: PitchCastV1[] = [...pitch.cast], keyFrames = pitch.keyFrames.map((frame) => ({ ...frame })), places = pitch.places.map((place) => ({ ...place }));
    for (const change of rebindings) {
      if (change.kind === "location") {
        const bound = places.filter((place) => place.locationId === change.from);
        if (!bound.length) continue;
        places = places.map((place) => {
          if (place.locationId !== change.from) return place;
          const { locationId: _from, ...rest } = place;
          return change.to ? { ...rest, locationId: change.to } : rest;
        });
        for (const place of bound) lines.push(change.to
          ? `${place.name}: now staged in your library place ${nameOf(facts, "location", change.to)} instead of ${nameOf(facts, "location", change.from)}. Its name, colours and every frame there stay as you accepted them.`
          : `${place.name}: no longer one of your library places. The look keeps it as a place the Director describes, with its name, colours and frames as you accepted them.`);
        continue;
      }
      const at = cast.findIndex((member) => "characterId" in member && member.characterId === change.from);
      const frames = keyFrames.filter((frame) => frame.characterId === change.from || frame.characterIds?.includes(change.from));
      if (at < 0 && !frames.length) continue;
      const before = nameOf(facts, "character", change.from);
      if (change.to) {
        const record = facts.characters.get(change.to);
        if (!record?.castForm) return { ok: false, error: `${record?.name ?? change.to} has no recorded form and pronoun yet, so the look cannot cast them. Record them on their Canvas card, then update the look.` };
        if (cast.some((member) => "characterId" in member && member.characterId === change.to)) {
          return { ok: false, error: `Look ${pitch.letter} already casts ${record.name}. Swap for someone it does not cast, or ask the Director for new looks.` };
        }
        if (at >= 0) cast = cast.map((member, index) => index === at ? { characterId: change.to!, form: record.castForm!.form, why: member.why } : member);
        keyFrames = keyFrames.map((frame) => ({ ...frame,
          ...(frame.characterId === change.from ? { characterId: change.to } : {}),
          ...(frame.characterIds?.includes(change.from) ? { characterIds: frame.characterIds.map((id) => id === change.from ? change.to! : id) } : {}) }));
        if (at >= 0) lines.push(`Cast: ${record.name} plays the part ${before} played, with ${record.name}'s recorded form ${quote(record.castForm.form)}. Why they are in it stays as you accepted it.`);
        if (frames.length) lines.push(`Key frame${frames.length === 1 ? "" : "s"} ${frames.map((frame) => quote(frame.title)).join(", ")} now show${frames.length === 1 ? "s" : ""} ${record.name}. The frame words are unchanged: they describe by form, never by name, so check they still fit ${record.name}.`);
      } else {
        const role = facts.roles?.get(change.from) ?? before;
        if (at >= 0) cast = cast.map((member, index) => index === at ? { needs: role.slice(0, 160), why: member.why } : member);
        keyFrames = keyFrames.map((frame) => {
          if (frame.characterId !== change.from && !frame.characterIds?.includes(change.from)) return frame;
          const { characterIds: _ids, ...rest } = frame;
          return { ...rest, presence: "anonymous" as const, characterId: null };
        });
        if (at >= 0) lines.push(`Cast: no library character plays ${role} now; the look lists the part as a character to make. Why it is in the film stays as you accepted it.`);
        if (frames.length) lines.push(`Key frame${frames.length === 1 ? "" : "s"} ${frames.map((frame) => quote(frame.title)).join(", ")} keep${frames.length === 1 ? "s" : ""} the figure as an unnamed person until that character exists. The words are unchanged.`);
      }
    }
    pitches.push({ ...pitch, places, cast, keyFrames });
    if (pitch.letter === chosenLetter) diff = lines;
  }
  diff.push(`Everything else in look ${chosenLetter} (its title, palette, rule, places and frame words) is exactly as you accepted it.`);
  return { ok: true, value: { ...look, pitches, chosen: null }, diff };
}

/**
 * The cast design carried to the look it now reads: each person whose role the
 * look gave to another library record is that record (their recorded form and
 * pronoun, applied by the cast check), with no wardrobe (wardrobe words were
 * about the one they replace), and keeps their scale; a person whose role now
 * stands as a need leaves. Matched by the role's place in the chosen cast.
 */
export function carryFilmPresenceForward(presence: PresenceV1, before: FilmPitchV1, after: FilmPitchV1, facts: FilmLibraryRecordFacts): FilmCarryForward<PresenceV1> {
  if (before.cast.length !== after.cast.length) return { ok: false, error: "The look's cast changed shape, not only who plays each part. Ask the Director for a new cast design." };
  const diff: string[] = [];
  const people = presence.people.flatMap((person) => {
    const at = before.cast.findIndex((member) => "characterId" in member && member.characterId === person.characterId);
    if (at < 0) return [person];
    const now = after.cast[at];
    if ("characterId" in now && now.characterId === person.characterId) return [person];
    const was = facts.characters.get(person.characterId)?.name ?? person.characterId;
    if (!("characterId" in now)) { diff.push(`${was} leaves the cast design: no library character plays that part now.`); return []; }
    const record = facts.characters.get(now.characterId);
    if (!record?.castForm) return [{ ...person, characterId: now.characterId, wardrobe: null }];
    diff.push(`${record.name} takes ${was}'s place: recorded form ${quote(record.castForm.form)}, pronoun ${record.castForm.pronoun}${person.relativeScale ? `, scale ${quote(person.relativeScale)} kept` : ""}${person.wardrobe ? "; the wardrobe words were about " + was + ", so they are cleared for you to write again" : ""}.`);
    return [{ ...person, characterId: now.characterId, form: record.castForm.form, pronoun: record.castForm.pronoun, wardrobe: null }];
  });
  diff.push("Every other person and presence in the cast design is exactly as you accepted it.");
  return { ok: true, value: { ...presence, people }, diff };
}
