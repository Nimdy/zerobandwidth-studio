/**
 * OFFICIAL, ON THE ARTIST'S WORD (#130, step 4): a casting card with an
 * approved proof becomes a library record the piece can cast.
 *
 * A PERSON becomes a canvas character whose HEADSHOT is the proof's own
 * bytes, copied into the character's managed inventory and selected as the
 * hash-bound Source Artifact -- exactly what the studio's upload-then-select
 * path does by hand -- so the face every sketch and still holds is the face
 * the artist approved, and `characterBaselineReadiness` reads the character
 * as ready the moment it exists. A PLACE becomes a location entry with the
 * proof as its establishing view, the way the location upload route sets one.
 *
 * A FULL-BODY PICK (#169, 2026-09-15). A candidate drawn portrait is the
 * whole figure, not a face: it becomes the character's FRONT, the full-front
 * source every managed view accepts as Image 1, selected as the Source
 * Artifact. The Full Body is re-drawn from it, the Headshot is made from it
 * and confirmed by the artist, and the Side and Back turn the adopted Full
 * Body. A proof from before #169 is still made the headshot, as it was.
 *
 * Nothing renders here. The card is marked official with the record's id so
 * a re-proposal keeps it and the table says so. Dependencies are injected so
 * the orchestration is held on a sandbox store without a real picture file.
 */
import { readFile } from "node:fs/promises";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import {
  createCharacter,
  getCharacter,
  replaceManagedCharacterReference,
  selectCharacterSourceArtifact,
} from "@/lib/projects/character-store";
import { createLocation, getLocation, updateLocation } from "@/lib/projects/location-store";
import { addStoryboardCastingCardFromLibrary, getProject, markStoryboardCastingCardOfficial, type StoryboardCastingLocationImageExpectation } from "@/lib/projects/store";
import type { ComfyRef, Project } from "@/lib/projects/types";

export interface CastingOfficialDependencies {
  readonly readProject: (projectId: string) => Promise<Project | null>;
  readonly readBytes: (ref: ComfyRef) => Promise<Uint8Array>;
  readonly save: (subfolder: string, filename: string, bytes: Uint8Array) => Promise<ComfyRef>;
  readonly createCharacter: typeof createCharacter;
  readonly attachHeadshot: (characterId: string, ref: ComfyRef) => Promise<void>;
  readonly selectHeadshotSource: (characterId: string, ref: ComfyRef) => Promise<void>;
  /** A full-body pick: the proof's bytes as the character's front, selected as its source (#169). */
  readonly attachFront: (characterId: string, ref: ComfyRef) => Promise<void>;
  readonly selectFrontSource: (characterId: string, ref: ComfyRef) => Promise<void>;
  readonly createLocation: typeof createLocation;
  readonly setLocationImage: (locationId: string, ref: ComfyRef) => Promise<void>;
  readonly markOfficial: typeof markStoryboardCastingCardOfficial;
}

const DEPENDENCIES: CastingOfficialDependencies = {
  readProject: getProject,
  readBytes: async (ref) => new Uint8Array(await readFile(refToPath(ref))),
  save: saveOutputFile,
  createCharacter,
  attachHeadshot: async (characterId, ref) => {
    const result = await replaceManagedCharacterReference(characterId, { view: "headshot", ref, expectedCurrent: null });
    if (!result) throw new Error("The character vanished before its headshot was attached.");
  },
  selectHeadshotSource: async (characterId, ref) => {
    const selected = await selectCharacterSourceArtifact(characterId, { view: "headshot", expectedRef: ref, expectedSourceSha256: null });
    if (!selected) throw new Error("The character vanished before its source was selected.");
  },
  attachFront: async (characterId, ref) => {
    const result = await replaceManagedCharacterReference(characterId, { view: "front", ref, expectedCurrent: null });
    if (!result) throw new Error("The character vanished before its full-body front was attached.");
  },
  selectFrontSource: async (characterId, ref) => {
    const selected = await selectCharacterSourceArtifact(characterId, { view: "front", expectedRef: ref, expectedSourceSha256: null });
    if (!selected) throw new Error("The character vanished before its source was selected.");
  },
  createLocation,
  setLocationImage: async (locationId, ref) => {
    const updated = await updateLocation(locationId, { image: ref, promptId: null, lastRenderRunId: null, imageRunId: null, renderError: null });
    if (!updated) throw new Error("The location vanished before its view was set.");
  },
  markOfficial: markStoryboardCastingCardOfficial,
};

export type CastingOfficialOutcome =
  | { readonly outcome: "no-project" | "no-card" | "no-proof" }
  | { readonly outcome: "already-official"; readonly kind: "character" | "place"; readonly officialId: string; readonly name: string }
  | { readonly outcome: "created"; readonly kind: "character" | "place"; readonly officialId: string; readonly name: string };

export async function createStoryboardCastingOfficial(
  input: { readonly projectId: string; readonly cardId: string },
  dependencyOverrides: Partial<CastingOfficialDependencies> = {},
): Promise<CastingOfficialOutcome> {
  const deps = { ...DEPENDENCIES, ...dependencyOverrides };
  const project = await deps.readProject(input.projectId);
  if (!project?.storyboardBoard) return { outcome: "no-project" };
  const board = project.storyboardBoard;
  const card = (board.casting ?? []).find((entry) => entry.id === input.cardId) ?? null;
  if (!card) return { outcome: "no-card" };
  if (card.officialId) return { outcome: "already-official", kind: card.kind, officialId: card.officialId, name: card.name };
  const proof = card.proofConceptId ? (board.concepts ?? []).find((concept) => concept.id === card.proofConceptId) ?? null : null;
  /* Official from an APPROVED PICTURE only: a record with no face or no view is a name, and the sketches would hold nothing. */
  if (!proof?.art) return { outcome: "no-proof" };
  const bytes = await deps.readBytes(proof.art.ref);
  const stamp = Date.now();
  if (card.kind === "character") {
    const character = await deps.createCharacter({ name: card.name, description: card.description });
    if (proof.raster === "portrait") {
      const ref = await deps.save(`character-library/${character.id}`, `proof-front-${stamp}.png`, bytes);
      await deps.attachFront(character.id, ref);
      await deps.selectFrontSource(character.id, ref);
      await deps.markOfficial(input.projectId, card.id, character.id);
      return { outcome: "created", kind: "character", officialId: character.id, name: character.name };
    }
    const ref = await deps.save(`character-library/${character.id}`, `proof-headshot-${stamp}.png`, bytes);
    await deps.attachHeadshot(character.id, ref);
    await deps.selectHeadshotSource(character.id, ref);
    await deps.markOfficial(input.projectId, card.id, character.id);
    return { outcome: "created", kind: "character", officialId: character.id, name: character.name };
  }
  const location = await deps.createLocation({ name: card.name, description: card.description });
  const ref = await deps.save(`location-library/${location.id}`, `proof-${stamp}.png`, bytes);
  await deps.setLocationImage(location.id, ref);
  await deps.markOfficial(input.projectId, card.id, location.id);
  return { outcome: "created", kind: "place", officialId: location.id, name: location.name };
}

export type CastingFromLibraryOutcome =
  | { readonly outcome: "no-project" | "no-record" | "already-on-the-board" | "name-on-the-board" }
  | { readonly outcome: "added"; readonly kind: "character" | "place"; readonly officialId: string; readonly cardId: string; readonly name: string };

/** The store's refusal, as this owner reports it. */
function notAdded(outcome: "no-project" | "already-on-the-board" | "name-on-the-board" | "added"): CastingFromLibraryOutcome {
  return { outcome: outcome === "no-project" || outcome === "name-on-the-board" ? outcome : "already-on-the-board" };
}

export interface CastingFromLibraryDependencies {
  readonly readCharacter: typeof getCharacter;
  readonly readLocation: typeof getLocation;
  readonly addCard: typeof addStoryboardCastingCardFromLibrary;
}

/**
 * A person or a place the artist already made, placed on this board as an
 * official card (2026-09-06): the library's own name and description, no
 * proof to draw, the record's id as the card's `officialId`, so the panel
 * writer names them, the build casts them and the still carries their views.
 * Exactly one of characterId or locationId. `role` is the card's display
 * label only (the Director's Presence names who cast them); it carries no logic
 * and, left out, keeps the library's own two labels. `sameNameStands` is the
 * store's: a caller that only adds leaves a same-named card standing
 * (`name-on-the-board`) where the artist's own add replaces a proposal.
 */
export async function placeLibraryRecordOnStoryboardCasting(
  input: { readonly projectId: string; readonly characterId?: string; readonly locationId?: string; readonly role?: string; readonly sameNameStands?: boolean; readonly expectedLocationImage?: StoryboardCastingLocationImageExpectation | null; readonly assertCurrent?: (project: Project) => void },
  dependencyOverrides: Partial<CastingFromLibraryDependencies> = {},
): Promise<CastingFromLibraryOutcome> {
  const deps: CastingFromLibraryDependencies = { readCharacter: getCharacter, readLocation: getLocation, addCard: addStoryboardCastingCardFromLibrary, ...dependencyOverrides };
  if (input.characterId) {
    const character = await deps.readCharacter(input.characterId);
    if (!character) return { outcome: "no-record" };
    const added = await deps.addCard(input.projectId, { kind: "character", officialId: character.id, name: character.name, description: character.description ?? "", role: input.role ?? "From the library, as the piece names them.", ...(input.sameNameStands ? { sameNameStands: true } : {}) });
    if (added.outcome !== "added" || !added.cardId) return notAdded(added.outcome);
    return { outcome: "added", kind: "character", officialId: character.id, cardId: added.cardId, name: character.name };
  }
  if (input.locationId) {
    const location = await deps.readLocation(input.locationId);
    if (!location) return { outcome: "no-record" };
    const added = await deps.addCard(input.projectId, { kind: "place", officialId: location.id, name: location.name, description: location.description ?? "", role: input.role ?? "From the library, the place the piece needs.", ...(input.sameNameStands ? { sameNameStands: true } : {}), ...(input.expectedLocationImage !== undefined ? { expectedLocationImage: input.expectedLocationImage } : {}), ...(input.assertCurrent ? { assertCurrent: input.assertCurrent } : {}) });
    if (added.outcome !== "added" || !added.cardId) return notAdded(added.outcome);
    return { outcome: "added", kind: "place", officialId: location.id, cardId: added.cardId, name: location.name };
  }
  return { outcome: "no-record" };
}
