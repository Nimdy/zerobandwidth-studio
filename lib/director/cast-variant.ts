import type { CharacterCastFormV1 } from "@/lib/projects/types";
import { MEDIUM_CASTS, mediumSupportsCharacterEmbodiment, type PitchMediumFamily } from "@/lib/projects/planning/look-types";
import type { FilmPitchV1 } from "@/lib/projects/planning/film-look-types";

/**
 * A CHARACTER THE LOOK CANNOT CARRY, MADE IN ITS MEDIUM (owner, 2026-11-16, on look B: "make a drawn Bandwidth").
 *
 * The cast follows the look (`MEDIUM_CASTS`): a drawn look never casts a photographed person, because her pictures
 * bound as identity into a drawing are the wrong pixels. So when the chosen look leaves a cast need open and the
 * adopted story names an existing library character for it whose recorded form that medium cannot carry, the need is
 * that character's VARIANT: the same person drawn in the look's medium, from her own approved pictures, made official
 * as a new Canvas character ("Bandwidth (drawn)") that remembers who she was drawn from.
 *
 * This module is only the words and the matching. It decides nothing and runs nothing: the Director shows these exact
 * instructions before the artist's GPU press, and the press binds exactly what was shown. The words follow AGENTS.md:
 * they name the medium without what it is made on, describe nothing her pictures already show, name no camera
 * equipment, and write the move instead of asking for stillness.
 *
 * Pure and client-safe.
 */

/** The picture size a candidate is drawn at: the managed Canvas reference canvas, portrait, so the whole figure fits. */
export const CAST_VARIANT_CANVAS = Object.freeze({ width: 1216, height: 1632 });

/** How many candidates one press draws, and so how many clips "Bring them to life" can make. */
export const CAST_VARIANT_CANDIDATES = 3;

/** The form a variant takes in a medium: what that medium's cast is (drawn for drawn, painted and sculpted looks). */
export function castVariantEmbodiment(family: PitchMediumFamily): CharacterCastFormV1["embodiment"] | null {
  return MEDIUM_CASTS[family].find((form) => form !== "nobody") ?? null;
}

/** "Bandwidth (drawn)": the source's name and the look's medium family, within a Canvas name's length. */
export function castVariantName(name: string, family: PitchMediumFamily): string {
  const suffix = ` (${family})`;
  return `${name.trim().slice(0, 60 - suffix.length).trim()}${suffix}`;
}

/** One adopted story row cast from the library, with the form its library record holds. */
export interface CastVariantSourceRow {
  readonly name: string;
  readonly libraryId: string;
  readonly castForm: CharacterCastFormV1 | null;
}

/** One open need of the chosen look and the library character it is a variant of. */
export interface CastVariantMatch {
  readonly needIndex: number;
  readonly needs: string;
  readonly why: string;
  readonly row: CastVariantSourceRow;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Which open needs of the chosen look are a library character the medium cannot carry. A character qualifies when the
 * adopted story cast it from the library, its recorded form is one this medium does not support, and the look does not
 * already cast it. A need takes the character its words name (the look writes "Source requires Bandwidth's recorded
 * human form"); a single need left with a single such character is that character. Anything else stays unmatched, and
 * the existing new-character cards develop it.
 */
export function castVariantMatches(pitch: Pick<FilmPitchV1, "cast" | "medium">, rows: readonly CastVariantSourceRow[]): readonly CastVariantMatch[] {
  const family = pitch.medium.family;
  const cast = new Set(pitch.cast.flatMap((member) => ("characterId" in member ? [member.characterId] : [])));
  const eligible = rows.filter((row, at) => row.castForm && !cast.has(row.libraryId) && !mediumSupportsCharacterEmbodiment(family, row.castForm.embodiment)
    && rows.findIndex((other) => other.libraryId === row.libraryId) === at);
  const needs = pitch.cast.flatMap((member, index) => ("needs" in member ? [{ needIndex: index, needs: member.needs, why: member.why }] : []));
  const matches: CastVariantMatch[] = [];
  const taken = new Set<string>();
  for (const need of needs) {
    const words = `${need.needs} ${need.why}`;
    const named = eligible.filter((row) => !taken.has(row.libraryId) && row.name.trim() && new RegExp(`(?<![\\p{L}\\p{N}])${escape(row.name.trim())}(?![\\p{L}\\p{N}])`, "iu").test(words));
    if (named.length === 1) { matches.push({ ...need, row: named[0] }); taken.add(named[0].libraryId); }
  }
  const openNeeds = needs.filter((need) => !matches.some((match) => match.needIndex === need.needIndex));
  const openRows = eligible.filter((row) => !taken.has(row.libraryId));
  if (openNeeds.length === 1 && openRows.length === 1) matches.push({ ...openNeeds[0], row: openRows[0] });
  return Object.freeze(matches.sort((a, b) => a.needIndex - b.needIndex));
}

/** One candidate: what it shows, the still instruction it is drawn with, and the motion its clip is made with. */
export interface CastVariantPose {
  readonly id: "front" | "look-aside" | "look-up";
  readonly label: string;
  readonly instruction: string;
  readonly motion: string;
}

function grammar(pronoun: CharacterCastFormV1["pronoun"]) {
  const subject = { she: "She", he: "He", they: "They", it: "It" }[pronoun];
  const possessive = { she: "her", he: "his", they: "their", it: "its" }[pronoun];
  const verb = (base: string) => (pronoun === "they" ? base : `${base}s`);
  return { subject, lower: subject.toLowerCase(), possessive, verb };
}

/**
 * The three candidates' exact words. The still instruction applies the look's medium (and the first words of how the
 * look captures it) to her identity, each the whole figure on a plain ground, so the one the artist picks can stand as
 * her full-figure Canvas source. The motion is plain and written per pose: what she does, never the camera's equipment
 * and never a request to hold still.
 *
 * THE POSE IS THE HEAD, NOT THE BODY (measured on the Spark, 2026-11-16, Bandwidth's Full Body, FLUX.2 klein base
 * edit, Lab Runs tagged cast-variant-probe-v1..v3, every output opened): the one-picture edit keeps the body of the
 * picture it edits. "Stands in a three-quarter turn", "walks toward the viewer mid-stride", "a quarter turn so her
 * shoulders, hips and both feet point toward the left edge" and "change her pose to walking" all came back standing
 * square to the viewer (4 of 4). Where she LOOKS did move: a turned head 1 of 2 and "lift her chin ... looks up" 1 of
 * 1, both seed-dependent, and "to her right" came back as her left, so no side is named. So the three candidates vary
 * where she looks, which the model sometimes does and never at the cost of her whole figure, and her clip carries the
 * movement. A candidate whose head did not turn is still her, drawn; the artist sees the words and the result.
 */
export function castVariantPoses(input: { readonly medium: string; readonly treatment?: string | null; readonly form: CharacterCastFormV1 }): readonly CastVariantPose[] {
  const { subject: S, lower: s, possessive: p, verb } = grammar(input.form.pronoun);
  const noun = `the ${input.form.form.replace(/^(?:a|an)\s+/i, "").trim()}`;
  const medium = [input.medium.trim().replace(/[.\s]+$/, ""), (input.treatment ?? "").trim().replace(/[.\s]+$/, "")].filter(Boolean).join(", ");
  const head = `Redraw ${noun} as ${medium}. Keep ${p} face, hair and build.`;
  const tail = "The background is plain and even.";
  const whole = `${p} whole figure in view from head to feet`;
  return Object.freeze([
    { id: "front" as const, label: "Facing you",
      instruction: `${head} ${S} ${verb("stand")} facing forward, ${whole}, arms relaxed at ${p} sides. ${tail}`,
      motion: `${S} ${verb("turn")} ${p} head toward the light and ${verb("take")} a slow breath.` },
    { id: "look-aside" as const, label: "Looking aside",
      instruction: `${head} Turn ${p} head so ${s} ${verb("look")} off to one side, ${p} body still facing forward, ${whole}. ${tail}`,
      motion: `${S} ${verb("turn")} ${p} head back to face forward and ${verb("walk")} a few steps toward the viewer.` },
    { id: "look-up" as const, label: "Looking up",
      instruction: `${head} Lift ${p} chin so ${s} ${verb("look")} up past the viewer, ${p} body still facing forward, ${whole}. ${tail}`,
      motion: `${S} ${verb("lower")} ${p} gaze to look straight ahead and ${verb("smile")}.` },
  ].map((pose) => Object.freeze(pose)));
}

/**
 * Which of her approved pictures she is drawn from: the whole figure first (her Full Body, then her Front), because the
 * candidate she becomes is a whole figure and an edit invents what its picture omits; else her identity source.
 */
export function castVariantSourceOffer<T extends { readonly view: string; readonly authority: string }>(offers: readonly T[]): T | null {
  return offers.find((offer) => offer.view === "body") ?? offers.find((offer) => offer.view === "front")
    ?? offers.find((offer) => offer.authority === "identity-source") ?? null;
}

/** The look's treatment as the instruction carries it: the first phrase of how the look captures its medium, or none. */
export function castVariantTreatment(capture: string | null | undefined): string | null {
  const first = (capture ?? "").split(",")[0]?.trim() ?? "";
  return first.length > 0 && first.length <= 80 ? first : null;
}
