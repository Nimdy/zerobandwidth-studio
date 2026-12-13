import "server-only";

import path from "node:path";
import { badRef } from "@/lib/projects/validate";
import { getCharacter, listCharacters } from "@/lib/projects/character-store";
import {
  characterIdentityBound,
  isUploadRef,
  resolveCharacterSource,
  sameComfyRef,
  validReviewedReferenceProvenance,
} from "@/lib/projects/character-source";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import type { Character, ComfyRef } from "@/lib/projects/types";
import { storeLabImageBytes, type LabInput } from "@/lib/lab/lab-inputs-server";
import { recordLabInputOrigin, type LabCharacterReferenceOrigin } from "@/lib/lab/lab-input-origins-store";

/**
 * A CHARACTER'S OWN PICTURES, AS LAB PICTURES (2026-09-27, "Put a character
 * in"; every view 2026-09-29).
 *
 * The study's recipe edits a character into an LTX frame with klein's
 * two-reference graph: the frame as image 1, the character's picture as
 * image 2. Since 2026-09-29 the same pictures also seed Image → Video and a
 * Training Set (lib/training/training-set-server.ts), because the owner's own
 * Side and Back of Bandwidth Wisp are the only ones without human legs and the
 * Lab could not take them ("how do I grow her set"). A picture of any of the
 * five views (headshot, front, body, side, back) is offered when it is the
 * character's OWN, for one of three reasons, each named on the offer:
 *
 *  - "identity-source": the character's identity Source Artifact, still that
 *    view's picture (`characterIdentityBound`), checked against the SHA-256
 *    recorded when it was selected (a body-bound identity included: the
 *    wisp's is her Full Body, and her headshot as image 2 drew human legs 4
 *    of 4, MEASURED_REFERENCE §8cg);
 *  - "reviewed-adoption": a view adopted through a reviewed Run, checked
 *    against the SHA-256 its adoption recorded;
 *  - "upload": a picture the artist uploaded to that view (`upload-*`), which
 *    records no SHA-256 anywhere, so it is hashed when listed and the copy
 *    must match that hash; never called adopted or reviewed.
 *
 * A generated view nobody reviewed, and a picture whose bytes no longer match
 * its record, are not offered. Only the picture travels: the listing
 * carries the character's name for the picker and nothing about their looks,
 * the copy is named by its own digest, and no text is composed from either.
 * The library is read, never written.
 *
 * WHY THIS LIVES ON THE CHARACTER SIDE. The Lab is pure: no module under
 * lib/lab or app/api/lab may import a character store (tests/lab-purity.test.mjs,
 * owner 2026-09-26: "no char/location/items injects"). So the Lab never reads
 * the library. The library HANDS the Lab a picture: its routes
 * (`GET /api/characters/adopted-pictures`, `POST /api/characters/[id]/lab-input`)
 * copy the adopted bytes into the Lab's content-addressed input store, and
 * from there the Lab knows only a digest the artist put in a well, like any
 * upload. The dependency points from the library to the Lab store, never back.
 */

export class LabCharacterReferenceError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "LabCharacterReferenceError";
    this.status = status;
  }
}

export const LAB_CHARACTER_REFERENCE_VIEWS = Object.freeze(["headshot", "front", "body", "side", "back"] as const);
export type LabCharacterReferenceView = (typeof LAB_CHARACTER_REFERENCE_VIEWS)[number];

export interface LabCharacterReferenceOffer {
  readonly characterId: string;
  /** For the picker only: never bound into any request. */
  readonly name: string;
  /** A managed view, or "look": one of the character's Look Plans' adopted (or uploaded) pictures, named by `lookId` (2026-09-29). */
  readonly view: LabCharacterReferenceView | "look";
  readonly lookId?: string;
  /** The look's name, for the picker only. */
  readonly lookName?: string;
  readonly authority: LabCharacterReferenceOrigin["authority"];
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}

const SHA256 = /^[a-f0-9]{64}$/;

/** A picture a character offers before an upload is hashed: its sha256 is null until `labCharacterReferenceOffers` reads the file. */
interface OfferCandidate extends Omit<LabCharacterReferenceOffer, "sha256" | "byteLength"> {
  readonly sha256: string | null;
  readonly byteLength: number | null;
}

/** The pictures one character offers, identity source first, then headshot, front, body, side, back. No I/O. */
export function labCharacterReferenceCandidates(character: Character): readonly OfferCandidate[] {
  const offers: OfferCandidate[] = [];
  const source = resolveCharacterSource(character);
  const sourceView = source.status === "selected" ? source.artifact.selectedFrom.view : null;
  if (
    source.status === "selected"
    && sourceView
    && (LAB_CHARACTER_REFERENCE_VIEWS as readonly string[]).includes(sourceView)
    && characterIdentityBound(character)
  ) {
    offers.push({
      characterId: character.id,
      name: character.name,
      view: sourceView as LabCharacterReferenceView,
      authority: "identity-source",
      ref: { ...source.artifact.ref },
      sha256: source.artifact.artifactSha256,
      byteLength: source.artifact.byteLength,
    });
  }
  for (const view of LAB_CHARACTER_REFERENCE_VIEWS) {
    const ref = character.views?.[view];
    if (!ref || badRef(ref)) continue;
    if (offers.some((offer) => sameComfyRef(offer.ref, ref))) continue;
    const provenance = character.viewProvenance?.[view];
    if (validReviewedReferenceProvenance(provenance)) {
      if (!SHA256.test(provenance.artifactSha256)) continue;
      offers.push({ characterId: character.id, name: character.name, view, authority: "reviewed-adoption", ref: { ...ref }, sha256: provenance.artifactSha256, byteLength: provenance.byteLength });
    } else if (isUploadRef(ref)) {
      offers.push({ characterId: character.id, name: character.name, view, authority: "upload", ref: { ...ref }, sha256: null, byteLength: null });
    }
  }
  /*
   * HER LOOKS (2026-09-29): a Look Plan's adopted picture, by the digest its reviewed adoption recorded,
   * or its uploaded picture, hashed when listed. Other outfits are what a training set needs most: a set
   * of one outfit teaches the outfit as part of her (Bandwidth's first run drew her white dress in every
   * world by step 300).
   */
  for (const look of character.looks ?? []) {
    const ref = look.image;
    if (!ref || badRef(ref)) continue;
    const provenance = look.imageProvenance;
    const base = { characterId: character.id, name: character.name, view: "look" as const, lookId: look.id, lookName: look.name, ref: { ...ref } };
    if (provenance?.kind === "reviewed-character-look-adoption" && SHA256.test(provenance.artifactSha256)) {
      offers.push({ ...base, authority: "reviewed-adoption", sha256: provenance.artifactSha256, byteLength: provenance.byteLength });
    } else if (isUploadRef(ref)) {
      offers.push({ ...base, authority: "upload", sha256: null, byteLength: null });
    }
  }
  return Object.freeze(offers);
}

/**
 * The pictures one character offers, each with a SHA-256: an upload's is read
 * from its file now (it has no record), and an upload whose file cannot be
 * read as a single regular file is left out.
 */
export async function labCharacterReferenceOffers(character: Character): Promise<readonly LabCharacterReferenceOffer[]> {
  const offers: LabCharacterReferenceOffer[] = [];
  for (const candidate of labCharacterReferenceCandidates(character)) {
    if (candidate.sha256 !== null && candidate.byteLength !== null) {
      offers.push({ ...candidate, sha256: candidate.sha256, byteLength: candidate.byteLength });
      continue;
    }
    const identity = await identifyLocalArtifact(candidate.ref).catch(() => null);
    if (identity) offers.push({ ...candidate, sha256: identity.sha256, byteLength: identity.byteLength });
  }
  return Object.freeze(offers);
}

/** Every character's offers, for the pickers. A read of the library (and of each upload's bytes). */
export async function listLabCharacterReferences(): Promise<readonly LabCharacterReferenceOffer[]> {
  const characters = await listCharacters();
  const all: LabCharacterReferenceOffer[] = [];
  for (const character of characters) all.push(...(await labCharacterReferenceOffers(character)));
  return Object.freeze(all);
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = Object.freeze({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" });

/**
 * Copy one offered picture into the Lab's input store, by its own digest, and
 * record where it came from. Refused when the character offers no such
 * picture, when its bytes no longer match the SHA-256 its record holds, or,
 * given `expectedSha256` (the digest the picker showed), when they are not
 * those bytes: an upload replaced between the listing and the click is not
 * the picture the artist chose.
 */
export async function storeLabCharacterReference(
  characterId: unknown,
  view: unknown,
  dependencies: { readonly getCharacter?: typeof getCharacter; readonly expectedSha256?: unknown; readonly lookId?: unknown } = {},
): Promise<{ readonly input: LabInput; readonly origin: LabCharacterReferenceOrigin; readonly offer: LabCharacterReferenceOffer }> {
  if (typeof characterId !== "string" || characterId.length === 0 || characterId.length > 128) {
    throw new LabCharacterReferenceError("A character is named by its id.");
  }
  if (typeof view !== "string" || !(view === "look" || (LAB_CHARACTER_REFERENCE_VIEWS as readonly string[]).includes(view))) {
    throw new LabCharacterReferenceError("The view is the headshot, front, body, side or back, or a look.");
  }
  const lookId = dependencies.lookId;
  if (view === "look" ? (typeof lookId !== "string" || lookId.length === 0 || lookId.length > 128) : lookId !== undefined) {
    throw new LabCharacterReferenceError(view === "look" ? "A look is named by its lookId." : "Only a look is named by a lookId.");
  }
  const expected = dependencies.expectedSha256;
  if (expected !== undefined && (typeof expected !== "string" || !SHA256.test(expected))) {
    throw new LabCharacterReferenceError("An expected SHA-256 is 64 lowercase hex characters.");
  }
  const character = await (dependencies.getCharacter ?? getCharacter)(characterId);
  if (!character) throw new LabCharacterReferenceError("No such character.", 404);
  const offer = (await labCharacterReferenceOffers(character)).find((entry) => entry.view === view && (view !== "look" || entry.lookId === lookId));
  if (!offer) {
    throw new LabCharacterReferenceError(view === "look"
      ? "That look has no picture of its own to use: adopt a reviewed one, or upload one."
      : `That character has no ${view} picture of its own to use: upload one, bind its identity to it, or adopt a reviewed one.`, 409);
  }
  if (expected !== undefined && expected !== offer.sha256) {
    throw new LabCharacterReferenceError(`That character's ${view} picture changed since it was shown, so it is not used. Open the list again.`, 409);
  }
  const mime = MIME_BY_EXTENSION[path.extname(offer.ref.filename).slice(1).toLowerCase()];
  if (!mime) throw new LabCharacterReferenceError("That reference is not a PNG, JPEG or WebP picture.", 409);
  const identity = await identifyLocalArtifact(offer.ref).catch(() => null);
  if (!identity) throw new LabCharacterReferenceError("That reference's file is not on disk.", 409);
  if (identity.sha256 !== offer.sha256) {
    throw new LabCharacterReferenceError(offer.authority === "upload"
      ? "That upload changed while it was read, so it is not used."
      : "That reference's bytes no longer match the SHA-256 its adoption recorded, so it is not used.", 409);
  }
  const exact = await readExactLocalArtifactBytes(offer.ref, identity).catch(() => null);
  if (!exact) throw new LabCharacterReferenceError("That reference changed while it was read, so it is not used.", 409);
  const input = await storeLabImageBytes(exact.bytes, mime);
  const origin: LabCharacterReferenceOrigin = Object.freeze({
    kind: "character-reference",
    characterId: character.id,
    view: offer.view,
    authority: offer.authority,
    ...(offer.lookId ? { lookId: offer.lookId } : {}),
  });
  recordLabInputOrigin(input.sha256, origin);
  return Object.freeze({ input, origin, offer });
}
