import { badRef } from "./validate";
import type { CharacterManagedReferenceRecipe } from "./character-managed-reference-recipe";
import type {
  Character,
  CharacterBaselineView,
  CharacterManagedReferenceProvenance,
  CharacterReferenceVersion,
  CharacterSourceArtifact,
  CharacterSourceView,
  ComfyRef,
} from "./types";

const SHA256 = /^[0-9a-f]{64}$/;

export type CharacterSourceResolution =
  | {
      status: "selected";
      ref: ComfyRef;
      artifact: CharacterSourceArtifact;
    }
  | {
      status: "invalid-selection";
      ref: null;
      reason: string;
    }
  | { status: "unselected"; ref: null; reason: string };

export interface CharacterSourceCandidate {
  view: CharacterSourceView;
  ref: ComfyRef;
  provenance:
    | "source-upload"
    | "generated-derivative"
    | "legacy-preserved";
}

export interface CharacterBaselineReadiness {
  readonly headshot: ComfyRef | null;
  readonly body: ComfyRef | null;
  readonly missing: readonly CharacterBaselineView[];
  readonly inventoryReady: boolean;
  readonly identityConfirmed: boolean;
  readonly ready: boolean;
}

/**
 * Client-safe comparison of recorded source identities. This does not inspect
 * local bytes; server-side admission re-hashes artifacts before heavy work.
 */
export type CharacterSourceSnapshotComparison =
  | {
      status: "match" | "different";
      snapshotArtifactId: string;
      libraryArtifactId: string;
    }
  | {
      status:
        | "snapshot-unbound"
        | "library-unbound"
        | "comparison-unavailable";
      snapshotArtifactId: string | null;
      libraryArtifactId: string | null;
    };

export function isCharacterSourceView(
  value: unknown,
): value is CharacterSourceView {
  return value === "front" || value === "headshot" || value === "body";
}

export function sameComfyRef(
  left: ComfyRef | null | undefined,
  right: ComfyRef | null | undefined,
): boolean {
  return (
    !!left &&
    !!right &&
    left.filename === right.filename &&
    left.subfolder === right.subfolder &&
    left.type === right.type
  );
}

export function isUploadRef(ref: ComfyRef | null | undefined): boolean {
  return !!ref && !badRef(ref) && /^upload[-_]/i.test(ref.filename);
}

export function isValidCharacterSourceArtifact(
  selected: CharacterSourceArtifact | null | undefined,
): selected is CharacterSourceArtifact {
  return !!(
    selected &&
    !badRef(selected.ref) &&
    SHA256.test(selected.artifactSha256) &&
    selected.artifactId === `sha256:${selected.artifactSha256}` &&
    Number.isSafeInteger(selected.byteLength) &&
    selected.byteLength > 0 &&
    selected.selectedFrom?.kind === "managed-view" &&
    isCharacterSourceView(selected.selectedFrom.view) &&
    selected.selectedAt
  );
}

/**
 * Identity bound to the Full Body is the verified body: Easy mode has one
 * source, and that confirmation is the same hash a reviewed adoption would
 * freeze. An unreviewed body upload that is not the Source Artifact stays out.
 */
export function identityBoundBodyArtifact(
  source: CharacterSourceArtifact | null | undefined,
): { ref: ComfyRef; sha256: string; byteLength: number } | null {
  if (!isValidCharacterSourceArtifact(source) || source.selectedFrom.view !== "body") return null;
  return { ref: { ...source.ref }, sha256: source.artifactSha256, byteLength: source.byteLength };
}

/** Frozen Shot descriptor: adopted Full Body, else identity bound to body. */
export function frozenFullBodyArtifact(
  descriptor:
    | {
        readonly sourceArtifact?: CharacterSourceArtifact | null;
        readonly viewArtifacts?: Partial<
          Record<"body" | "side" | "back", { ref: ComfyRef; sha256: string; byteLength: number }>
        >;
      }
    | null
    | undefined,
): { ref: ComfyRef; sha256: string; byteLength: number } | null {
  const body = descriptor?.viewArtifacts?.body;
  if (
    body
    && !badRef(body.ref)
    && SHA256.test(body.sha256)
    && Number.isSafeInteger(body.byteLength)
    && body.byteLength > 0
  ) {
    return { ref: { ...body.ref }, sha256: body.sha256, byteLength: body.byteLength };
  }
  return identityBoundBodyArtifact(descriptor?.sourceArtifact);
}

/**
 * One answer to “which artifact identifies this character?” Inventory is never
 * promoted implicitly to SOURCE authority; a turn Recipe may bind reviewed
 * inventory as its Image 1 without moving it (`characterManagedReferenceImageOne`).
 * A malformed selection fails closed instead of falling back to a convenient
 * current view.
 */
export function resolveCharacterSource(
  character: Character | null | undefined,
): CharacterSourceResolution {
  const selected = character?.sourceArtifact;
  if (!selected) {
    return {
      status: "unselected",
      ref: null,
      reason: "Select and hash a Source Artifact before identity-dependent work.",
    };
  }
  if (!isValidCharacterSourceArtifact(selected)) {
    return {
      status: "invalid-selection",
      ref: null,
      reason: "The selected Source Artifact record is invalid.",
    };
  }
  return { status: "selected", ref: selected.ref, artifact: selected };
}

/**
 * CAN THIS CHARACTER BE CAST (#148, Easy identity 1693151): a valid Source
 * Artifact is selected and it is still the current view it was bound from --
 * the Front Headshot, a front view, or the Front Full-Body when Easy identity
 * bound the dressed figure. Casting and still identity read the Source Artifact either
 * way, so a body-bound character is as castable as a headshot-bound one.
 *
 * Distinct from `characterBaselineReadiness().ready`, which stays the
 * headshot-bound rule its own consumers gate on.
 */
export function characterIdentityBound(character: Character | null | undefined): boolean {
  const source = resolveCharacterSource(character);
  if (source.status !== "selected") return false;
  // front, headshot or body: the view it was bound from must still be that image.
  const current = character?.views?.[source.artifact.selectedFrom.view];
  return !!current && !badRef(current) && sameComfyRef(source.ref, current);
}

/**
 * Character setup readiness.
 *
 * WHAT IS REQUIRED, AND WHY ONLY THAT
 *
 * `ready` means ONE thing: a Front Headshot that is also the explicitly
 * confirmed, hash-bound identity source. That is a real dependency — every
 * managed reference is GENERATED FROM that image, so without it there is
 * nothing to condition on. Replacing the headshot returns the character to a
 * truthful confirmation step, which is evidence discipline and stays.
 *
 * The Front Full-Body used to be required too, and required nothing of it was
 * ever used: identity consumes one image, and the second baseline fed no
 * render, no receipt and no adoption. It demanded real work up front that did
 * not improve the thing it appeared to be for. `inventoryReady` and `missing`
 * still report it so the UI can SAY the full-body is absent — they just no
 * longer gate anything.
 *
 * The distinction this preserves: hash-binding and confirmation are evidence
 * and are kept exactly. A second upload the pipeline never reads was policy,
 * and policy that costs the producer work for nothing is not discipline.
 */
export function characterBaselineReadiness(
  character: Character | null | undefined,
): CharacterBaselineReadiness {
  const headshot = character?.views?.headshot;
  const body = character?.views?.body;
  const validHeadshot = headshot && !badRef(headshot) ? headshot : null;
  const validBody = body && !badRef(body) ? body : null;
  const missing: CharacterBaselineView[] = [];
  if (!validHeadshot) missing.push("headshot");
  if (!validBody) missing.push("body");
  const source = resolveCharacterSource(character);
  const identityConfirmed = !!validHeadshot
    && source.status === "selected"
    && source.artifact.selectedFrom.view === "headshot"
    && sameComfyRef(source.ref, validHeadshot);
  const inventoryReady = missing.length === 0;
  return Object.freeze({
    headshot: validHeadshot,
    body: validBody,
    missing: Object.freeze(missing),
    inventoryReady,
    identityConfirmed,
    // Confirmation alone. `inventoryReady` remains for display only.
    ready: identityConfirmed,
  });
}

/** Compare a frozen project snapshot with the currently loaded library record. */
export function compareCharacterSourceSnapshot(
  snapshot: CharacterSourceArtifact | null | undefined,
  liveCharacter: Character | null | undefined,
): CharacterSourceSnapshotComparison {
  const libraryResolution = liveCharacter
    ? resolveCharacterSource(liveCharacter)
    : null;
  const libraryArtifact =
    libraryResolution?.status === "selected"
      ? libraryResolution.artifact
      : null;

  if (!isValidCharacterSourceArtifact(snapshot)) {
    return {
      status: "snapshot-unbound",
      snapshotArtifactId: null,
      libraryArtifactId: libraryArtifact?.artifactId ?? null,
    };
  }
  if (!liveCharacter) {
    return {
      status: "comparison-unavailable",
      snapshotArtifactId: snapshot.artifactId,
      libraryArtifactId: null,
    };
  }
  if (!libraryArtifact) {
    return {
      status: "library-unbound",
      snapshotArtifactId: snapshot.artifactId,
      libraryArtifactId: null,
    };
  }
  const status =
    snapshot.artifactId === libraryArtifact.artifactId &&
    snapshot.artifactSha256 === libraryArtifact.artifactSha256
      ? "match"
      : "different";
  return {
    status,
    snapshotArtifactId: snapshot.artifactId,
    libraryArtifactId: libraryArtifact.artifactId,
  };
}

/** Adoption candidates for the UI only; workflows must use resolveCharacterSource. */
export function characterSourceCandidates(
  character: Character,
): CharacterSourceCandidate[] {
  const candidates: CharacterSourceCandidate[] = [];
  for (const view of ["front", "headshot", "body"] as const) {
    const ref = character.views?.[view];
    if (!ref || badRef(ref)) continue;
    candidates.push({
      view,
      ref,
      provenance: characterSourceArtifactProvenance(ref, character.master),
    });
  }
  return candidates;
}

/**
 * How a Source Artifact came to be, from its ref alone. One classifier: the
 * source picker's candidates, the selection commit and the turn's Image 1
 * all read it, so the same ref can never be "an upload" in one place and "a
 * derivative" in another.
 */
export function characterSourceArtifactProvenance(
  ref: ComfyRef,
  master: ComfyRef | null | undefined,
): CharacterSourceArtifact["provenance"] {
  return sameComfyRef(ref, master)
    ? "legacy-preserved"
    : isUploadRef(ref)
      ? "source-upload"
      : "generated-derivative";
}

/**
 * A reviewed adoption record, whole. The store refuses to commit one that is
 * not, and the turn's Image 1 ignores one that is not: one validator, so a
 * body the store would never have written is a body no turn will read.
 */
export function validReviewedReferenceProvenance(
  provenance: CharacterManagedReferenceProvenance | null | undefined,
): provenance is CharacterManagedReferenceProvenance {
  return !!provenance
    && provenance.version === 1
    && provenance.kind === "reviewed-workflow-package-adoption"
    && [
      provenance.adoptionId,
      provenance.runId,
      provenance.candidateId,
      provenance.acceptanceId,
      provenance.adopterId,
      provenance.adoptedAt,
    ].every((value) => typeof value === "string" && value.trim().length > 0)
    && [
      provenance.outputReceiptEventId,
      provenance.outputCandidateSha256,
      provenance.artifactSha256,
      provenance.humanReviewEventId,
    ].every((value) => SHA256.test(value))
    && Number.isSafeInteger(provenance.byteLength)
    && provenance.byteLength > 0;
}

/**
 * THE TURN'S IMAGE 1 (2026-09-05). Which picture a managed-reference Recipe
 * conditions on. For every portrait Recipe it is the selected Source
 * Artifact, as it always was. For a TURN (a Recipe whose source rule admits
 * the body: Side v7, Back v8) it is the ADOPTED FULL BODY whenever the record
 * carries one that a reviewed adoption wrote, and the selected source
 * otherwise.
 *
 * Why the body, and why automatically. A turn keeps what Image 1 shows and
 * continues the rest; from a headshot the rest is invented. Measured on a
 * human on 2026-09-05 (Bandwidth, runs 4c3f053c and e9e123cf): two Backs
 * from her headshot invented a crop top, a bare back and black jeans over
 * a Full Body that wears a white dress. Measured on a being the same night
 * (Zero, runs 39a929ab and e7b2fff3): the body as Image 1 turned with the
 * design whole, where the headshot as Image 1 had lost him. Registry 14 had
 * opened the body to the turn by making the artist SELECT it as the source,
 * which moves the character's identity authority, bumps its revision, and
 * stales every candidate on the record (that is how the night's two good
 * turns became un-adoptable); the studio refused the turn afterwards anyway,
 * because its gate wanted the headshot selected. So the turn now reads the
 * body by itself and the selection stays what the artist made.
 *
 * Deterministic on purpose: every field of the synthesized artifact comes
 * from the stored record (the provenance's hash, length and adoption time),
 * so the candidate's source digest is the same on every observation and a
 * body-bound candidate stays current until the body itself moves. An
 * uploaded body carries no provenance and is NOT bound here; the artist
 * selects it as the source (registry 14) and accepts the staleness.
 *
 * Returns the selected artifact untouched when it is invalid or absent, so
 * each caller's own "select a Source Artifact first" refusal still fires.
 */
export function characterManagedReferenceImageOne(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master">,
  /**
   * The bytes of the artist's UPLOADED Full Body, as the server just hashed
   * them (`resolveCharacterManagedReferenceImageOne`). Read only by a rule
   * that admits an uploaded body (the klein set, 2026-09-28) and only when it
   * names the record's current body ref; absent, such a rule binds what every
   * other rule binds.
   */
  uploadedBody?: CharacterManagedReferenceUploadedBodyIdentity,
): CharacterSourceArtifact | null | undefined {
  const selected = character.sourceArtifact;
  if (!isValidCharacterSourceArtifact(selected)) return selected;
  const allowed: readonly CharacterSourceView[] = definition.sourceRule.allowedManagedViews;
  if (!allowed.includes("body")) return selected;
  if (selected.selectedFrom.view === "body") return selected;
  const body = character.views?.body ?? null;
  const provenance = character.viewProvenance?.body ?? null;
  if (!body || badRef(body)) return selected;
  if (validReviewedReferenceProvenance(provenance)) {
    return Object.freeze({
      ref: { ...body },
      artifactId: `sha256:${provenance.artifactSha256}` as const,
      artifactSha256: provenance.artifactSha256,
      byteLength: provenance.byteLength,
      provenance: characterSourceArtifactProvenance(body, character.master),
      selectedFrom: { kind: "managed-view" as const, view: "body" as const },
      selectedAt: provenance.adoptedAt,
    });
  }
  if (
    uploadedBody
    && characterManagedReferenceUploadedBodyRef(definition, character)
    && sameComfyRef(uploadedBody.ref, body)
    && SHA256.test(uploadedBody.artifactSha256)
    && Number.isSafeInteger(uploadedBody.byteLength)
    && uploadedBody.byteLength > 0
  ) {
    /*
     * THE ARTIST'S OWN FULL BODY (2026-09-28, the klein set). Every field is
     * deterministic for the record as it stands: the bytes' hash and length,
     * and, since an upload carries no adoption time, the time the identity
     * Source Artifact was selected, under which this body is bound. So the
     * candidate's source digest re-derives on every observation, and moves
     * only when the body's bytes, its ref or the selection move, each of
     * which stales the candidate anyway.
     */
    return Object.freeze({
      ref: { ...body },
      artifactId: `sha256:${uploadedBody.artifactSha256}` as const,
      artifactSha256: uploadedBody.artifactSha256,
      byteLength: uploadedBody.byteLength,
      provenance: characterSourceArtifactProvenance(body, character.master),
      selectedFrom: { kind: "managed-view" as const, view: "body" as const },
      selectedAt: selected.selectedAt,
    });
  }
  return selected;
}

/** The hashed bytes of an uploaded Full Body a klein turn binds (see `characterManagedReferenceImageOne`). */
export interface CharacterManagedReferenceUploadedBodyIdentity {
  readonly ref: ComfyRef;
  readonly artifactSha256: string;
  readonly byteLength: number;
}

/**
 * The UPLOADED Full Body a Recipe's rule would bind as Image 1, or null
 * (2026-09-28). Only a rule that admits one (`fullBodyAuthority:
 * "reviewed-or-upload"`, the klein set) asks; only when the identity source is
 * selected and is not itself the body, no reviewed body exists (a reviewed
 * adoption wins, as for every turn), and the body in the slot is the artist's
 * upload rather than a text render or a derivative. Pure: the bytes are hashed
 * by the caller.
 */
export function characterManagedReferenceUploadedBodyRef(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance">,
): ComfyRef | null {
  if (definition.sourceRule.fullBodyAuthority !== "reviewed-or-upload") return null;
  const selected = character.sourceArtifact;
  if (!isValidCharacterSourceArtifact(selected)) return null;
  const allowed: readonly CharacterSourceView[] = definition.sourceRule.allowedManagedViews;
  if (!allowed.includes("body") || selected.selectedFrom.view === "body") return null;
  const body = character.views?.body ?? null;
  if (!body || badRef(body) || !isUploadRef(body)) return null;
  if (validReviewedReferenceProvenance(character.viewProvenance?.body)) return null;
  return body;
}

/**
 * WHICH PICTURE IS IMAGE 1, SHOWN BEFORE ISSUE (2026-09-28). What a producer
 * is shown beside the words before Generate: the ref and the view the
 * server's resolver (`resolveCharacterManagedReferenceImageOne`) will bind,
 * without its hash, which the browser cannot read. The sync resolver alone is
 * the wrong answer for a klein turn: without the uploaded body's bytes it
 * returns the selected headshot, where the server binds the uploaded Full
 * Body. Null when the Recipe has no Image 1 it may run from. Display only:
 * after issue the hash-verified candidate media is the authority, and the
 * workbench refuses to accept a candidate whose Image 1 is not the one shown.
 */
export function characterManagedReferenceImageOnePreview(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master">,
): Readonly<{ ref: ComfyRef; view: CharacterSourceView; provenance: CharacterSourceArtifact["provenance"] }> | null {
  const upload = characterManagedReferenceUploadedBodyRef(definition, character);
  if (upload) {
    return Object.freeze({
      ref: Object.freeze({ ...upload }),
      view: "body" as const,
      provenance: characterSourceArtifactProvenance(upload, character.master),
    });
  }
  const imageOne = characterManagedReferenceImageOne(definition, character);
  const allowed: readonly CharacterSourceView[] = definition.sourceRule.allowedManagedViews;
  if (!isValidCharacterSourceArtifact(imageOne) || !allowed.includes(imageOne.selectedFrom.view)) return null;
  return Object.freeze({
    ref: Object.freeze({ ...imageOne.ref }),
    view: imageOne.selectedFrom.view,
    provenance: imageOne.provenance,
  });
}

/**
 * The server's Image 1 (2026-09-28): `characterManagedReferenceImageOne`,
 * with the uploaded Full Body's bytes hashed first when the Recipe's rule
 * binds one. Every server reader of a managed candidate's Image 1 (issue,
 * projection, acceptance, the store's two adoption branches, the adoption
 * server, the turnaround) asks this, so the digest a candidate was issued
 * under is re-derived from the same bytes everywhere. A rule that binds no
 * upload never hashes anything and answers exactly as the sync resolver.
 */
export async function resolveCharacterManagedReferenceImageOne(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master">,
  identify: (ref: ComfyRef) => Promise<{ readonly sha256: string; readonly byteLength: number }>,
): Promise<CharacterSourceArtifact | null | undefined> {
  const upload = characterManagedReferenceUploadedBodyRef(definition, character);
  if (!upload) return characterManagedReferenceImageOne(definition, character);
  const identity = await identify(upload);
  return characterManagedReferenceImageOne(definition, character, {
    ref: upload,
    artifactSha256: identity.sha256,
    byteLength: identity.byteLength,
  });
}

/**
 * IMAGE 1 AFTER AN ADOPTION THAT REPLACED THE VIEW THE CANDIDATE BOUND
 * (registry 16, 2026-09-06: the Full Body re-drawn from the adopted Full
 * Body). Once the store has moved the slot, the resolver above hands back the
 * NEW bytes, so the candidate's source digest can no longer be re-derived
 * from the record. Its Image 1 is the version the store archived a moment
 * before: the candidate's own artifact stands only while a `versions` row for
 * that view carries its ref and, when the row recorded them, its bytes. Any
 * other candidate reads the resolver on the record WITHOUT the view this
 * adoption wrote, the record as it stood at issue. Read by the adoption
 * server's post-commit check and by the store's already-adopted replay.
 */
export function characterManagedReferenceImageOneAfterAdoption(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule" | "targetView">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master" | "versions">,
  candidateSource: CharacterSourceArtifact,
  /** The uploaded Full Body's hashed bytes, for a rule that binds one (see `resolveCharacterManagedReferenceImageOneAfterAdoption`). */
  uploadedBody?: CharacterManagedReferenceUploadedBodyIdentity,
): CharacterSourceArtifact | null | undefined {
  if (candidateSource.selectedFrom.view !== definition.targetView) {
    // Any other candidate reads the record AS IT STOOD BEFORE THIS ADOPTION,
    // which is the record without the view the adoption wrote. A Full Body
    // adoption writes the very view the Full Body's own rule now binds
    // (registry 16), so the resolver on the post-adoption record answered
    // with the body this adoption had just made and refused every first Full
    // Body of a character after its JSON had already moved (found in review,
    // 2026-09-06). A turn never writes the view it reads, so this is the same
    // answer as before for every turn.
    return characterManagedReferenceImageOne(definition, recordBeforeAdoption(definition, character), uploadedBody);
  }
  const held = (character.versions ?? []).some((version) =>
    version.view === definition.targetView
    && sameComfyRef(version.ref, candidateSource.ref)
    && (typeof version.artifactSha256 !== "string" || version.artifactSha256 === candidateSource.artifactSha256));
  return held ? candidateSource : null;
}

/** The record without the view an adoption of `definition` writes (its view and that view's provenance). */
function recordBeforeAdoption<T extends Pick<Character, "views" | "viewProvenance">>(
  definition: Pick<CharacterManagedReferenceRecipe, "targetView">,
  character: T,
): T {
  const { [definition.targetView]: _written, ...views } = character.views ?? {};
  const { [definition.targetView]: _writtenProvenance, ...viewProvenance } = character.viewProvenance ?? {};
  return { ...character, views, viewProvenance };
}

/**
 * The server's `characterManagedReferenceImageOneAfterAdoption` (2026-09-28):
 * the same answer, with an uploaded Full Body a klein turn binds hashed from
 * its bytes first. A rule that binds no upload hashes nothing.
 */
export async function resolveCharacterManagedReferenceImageOneAfterAdoption(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule" | "targetView">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master" | "versions">,
  candidateSource: CharacterSourceArtifact,
  identify: (ref: ComfyRef) => Promise<{ readonly sha256: string; readonly byteLength: number }>,
): Promise<CharacterSourceArtifact | null | undefined> {
  if (candidateSource.selectedFrom.view === definition.targetView) {
    return characterManagedReferenceImageOneAfterAdoption(definition, character, candidateSource);
  }
  const before = recordBeforeAdoption(definition, character);
  const upload = characterManagedReferenceUploadedBodyRef(definition, before);
  if (!upload) return characterManagedReferenceImageOneAfterAdoption(definition, character, candidateSource);
  const identity = await identify(upload);
  return characterManagedReferenceImageOneAfterAdoption(definition, character, candidateSource, {
    ref: upload,
    artifactSha256: identity.sha256,
    byteLength: identity.byteLength,
  });
}

/**
 * THE STUDIO'S GATE ON A MANAGED-REFERENCE RECIPE (2026-09-05): does this
 * Recipe have an Image 1 it can run from right now? The same answer the
 * candidate server gives at issue, asked BEFORE the workbench opens: the
 * resolved Image 1 is a valid Source Artifact, the Recipe's source rule
 * admits the view it came from, and the record's bytes for that view are
 * still the ones the artifact names. The studio used to ask "is the headshot
 * the selected source?" for every position, which refused a Side or Back
 * turn whenever the artist had selected the Full Body (registry 14's own
 * instruction), and never asked the Recipe.
 */
export function characterManagedReferenceSourceReady(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master">,
): boolean {
  // An uploaded Full Body a klein turn binds is hashed by the server at issue;
  // here it is enough that the slot holds the artist's upload (2026-09-28).
  if (characterManagedReferenceUploadedBodyRef(definition, character)) return true;
  const imageOne = characterManagedReferenceImageOne(definition, character);
  if (!isValidCharacterSourceArtifact(imageOne)) return false;
  const allowed: readonly CharacterSourceView[] = definition.sourceRule.allowedManagedViews;
  if (!allowed.includes(imageOne.selectedFrom.view)) return false;
  const current = character.views?.[imageOne.selectedFrom.view] ?? null;
  return !!current && sameComfyRef(current, imageOne.ref);
}

/**
 * WHAT A FULL-FIGURE TURN IS WAITING FOR (2026-09-28, review of the klein swim
 * lane). A Recipe whose rule takes only a full-body picture (`fullBodyAuthority:
 * "reviewed-or-upload"`: the DGX Spark's klein Full Body, Side and Back) has no
 * other lane to fall back on: from a headshot klein invents the body (§8e,
 * §8cg), and a words-only render is a stranger. So when it cannot run, the
 * studio offers the one step that unblocks it and no Generate at all.
 *
 *   - "upload-full-body": the identity source is valid, but what would be bound
 *     is not a full-body picture (no Full Body in the slot, or one that is
 *     neither the artist's upload nor a reviewed turn). The candidate server
 *     refuses exactly this with "Upload a Front Full-Body picture first".
 *   - "select-source": there is no valid identity source to bind under.
 *   - null: the Recipe is not a full-figure turn (every 5090 Qwen rule), or it
 *     can run now.
 */
export function characterManagedReferenceFullFigureWait(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master">,
): "upload-full-body" | "select-source" | null {
  if (definition.sourceRule.fullBodyAuthority !== "reviewed-or-upload") return null;
  if (characterManagedReferenceSourceReady(definition, character)) return null;
  return isValidCharacterSourceArtifact(characterManagedReferenceImageOne(definition, character))
    ? "upload-full-body"
    : "select-source";
}

/**
 * WHY THE FULL BODY TILE MUST NOT OFFER A TEXT RENDER (2026-09-05). The
 * z-image `character-reference@1` lane draws from the description alone. Over
 * a reviewed Qwen Full Body it would put a text-drawn stranger in the slot
 * every turn reads as Image 1; over the selected Source Artifact it would
 * replace the character's identity. Both were reachable by one click that
 * read "Regenerate". One answer, read by the studio (to say so on the tile)
 * and by the admission (to refuse): the reason, or null when a text render
 * is honest (an empty slot, or an upload nothing conditions on).
 */
export function fullBodyRenderRefusal(
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance">,
): string | null {
  if (validReviewedReferenceProvenance(character.viewProvenance?.body)) {
    return "The Full Body is a reviewed Qwen adoption that every Side and Back turns from; a text render would overwrite it. Regenerate it in its workbench (Discard asks for another seed) or upload a replacement.";
  }
  if (character.sourceArtifact?.selectedFrom?.view === "body") {
    return "The Full Body is the selected Source Artifact, the character's identity; a text render would replace it. Upload a replacement, or select the headshot first.";
  }
  return null;
}

/**
 * A turn drawn from the body draws its seed. Measured on Zero (run c6273df1):
 * the body as Image 1 at the Recipe's fixed seed came back unturned, a copy;
 * at another recorded seed it turned (39a929ab, e7b2fff3). So the FIRST
 * issue of a turn whose Image 1 is the body asks the seed lane for another
 * recorded seed, and the candidate replays that seed exactly; a turn from a
 * headshot or a front, and every portrait, keeps the Recipe's seed, which
 * makes runs comparable across characters.
 */
export function characterManagedReferenceFirstIssueRequest(
  definition: Pick<CharacterManagedReferenceRecipe, "sourceRule">,
  character: Pick<Character, "sourceArtifact" | "views" | "viewProvenance" | "master">,
): { readonly seed: "another" } | undefined {
  // An uploaded Full Body a klein turn binds is the body too (2026-09-28).
  if (characterManagedReferenceUploadedBodyRef(definition, character)) return { seed: "another" };
  const imageOne = characterManagedReferenceImageOne(definition, character);
  return isValidCharacterSourceArtifact(imageOne) && imageOne.selectedFrom.view === "body"
    ? { seed: "another" }
    : undefined;
}

/** Stable lookup handle only; artifact identity is still the verified SHA-256. */
export function characterReferenceVersionKey(
  version: CharacterReferenceVersion,
): string {
  return (
    version.id ??
    [
      "legacy",
      version.view,
      version.at,
      version.ref.type,
      version.ref.subfolder,
      version.ref.filename,
    ]
      .map((part) => encodeURIComponent(part))
      .join(":")
  );
}

/** Legacy filename-only history stays visible but cannot be restored blindly. */
export function isRestorableCharacterReferenceVersion(
  version: CharacterReferenceVersion,
): boolean {
  return (
    typeof version.id === "string" &&
    version.id.length > 0 &&
    typeof version.artifactSha256 === "string" &&
    SHA256.test(version.artifactSha256) &&
    Number.isSafeInteger(version.byteLength) &&
    (version.byteLength ?? 0) > 0
  );
}
