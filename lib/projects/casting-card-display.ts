/**
 * WHAT THE CASTING CARD SHOWS.
 *
 * A proposed card's picture is its proof on the concept lane. A card placed
 * from the library (#130 from-library, 2026-09-06) is already official and
 * has no proof: `proofConceptId` is null and `picture` is empty, so the
 * table that only painted `proof.art` read as blank on a board that had
 * Zero's four views and the Ocean's establishing plate. The library record
 * is the picture.
 *
 * Proof art still wins when it exists: that is the picture the artist just
 * drew under this look. Otherwise the official record's own view.
 */
import type { StoryboardCastingCardV1, StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import type { Character, ComfyRef, Location } from "@/lib/projects/types";

function asRef(value: ComfyRef | null | undefined): ComfyRef | null {
  return value && typeof value.filename === "string" && value.filename.trim() ? value : null;
}

/** Full Body first: that is the picture the still lane binds as Image 2. */
export function characterCastingPicture(character: Character | null | undefined): ComfyRef | null {
  if (!character) return null;
  return asRef(character.views?.body) ?? asRef(character.image) ?? asRef(character.views?.headshot);
}

export function locationCastingPicture(location: Location | null | undefined): ComfyRef | null {
  if (!location) return null;
  return asRef(location.image) ?? asRef(location.views?.establishing);
}

export function castingCardDisplayRef(
  card: StoryboardCastingCardV1,
  input: {
    readonly concepts?: readonly StoryboardConceptV1[];
    readonly characters?: readonly Character[];
    readonly locations?: readonly Location[];
  } = {},
): ComfyRef | null {
  const proof = card.proofConceptId
    ? (input.concepts ?? []).find((concept) => concept.id === card.proofConceptId) ?? null
    : null;
  const proofRef = asRef(proof?.art?.ref);
  if (proofRef) return proofRef;
  if (!card.officialId) return null;
  if (card.kind === "character") {
    return characterCastingPicture((input.characters ?? []).find((entry) => entry.id === card.officialId));
  }
  return locationCastingPicture((input.locations ?? []).find((entry) => entry.id === card.officialId));
}

export function castingCardPlaceholder(
  card: StoryboardCastingCardV1,
  input: { readonly drawing?: boolean; readonly proofError?: string | null } = {},
): string {
  if (input.drawing) return "drawing the proof…";
  if (input.proofError) return input.proofError;
  if (card.officialId) return "official; the library record has no picture yet";
  return "no proof yet";
}
