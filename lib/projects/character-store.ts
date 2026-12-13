import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveStoreDataDir } from "./store-data-dir";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  resolveCharacterManagedReferenceImageOne,
  characterReferenceVersionKey,
  characterSourceArtifactProvenance,
  isValidCharacterSourceArtifact,
  isRestorableCharacterReferenceVersion,
  isUploadRef,
  sameComfyRef,
  validReviewedReferenceProvenance,
  resolveCharacterManagedReferenceImageOneAfterAdoption,
} from "./character-source";
import {
  characterManagedReferenceSourceSnapshotSha256,
  characterManagedReferenceTargetSlotSnapshotSha256,
} from "./character-managed-reference-candidate-record";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceAllowedSourceLabel,
  characterManagedReferenceRecipeForTarget,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSourceIsAllowed,
  characterManagedReferenceTargetLabel,
  type CharacterManagedReferenceRecipe,
} from "./character-managed-reference-recipe";
import { identifyLocalArtifact } from "./local-artifact-identity";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { CharacterReferenceRecipeView } from "./character-reference-recipe";
import type { CharacterConfig } from "./types";
import { badRef } from "./validate";
import type {
  Character,
  CharacterLook,
  CharacterLookImageProvenance,
  CharacterManagedReferenceProvenance,
  CharacterMotionReferenceV1,
  CharacterReferenceView,
  CharacterReferenceVersion,
  CharacterShot,
  CharacterSourceArtifact,
  CharacterSourceView,
  CharacterUploadView,
  CharacterView,
  CharacterViews,
  ComfyRef,
  ManagedCharacterViews,
} from "./types";
import { compileCharacter } from "./character-config";
import type {
  CharacterManagedReferenceCandidate,
  CharacterManagedReferenceSupportingArtifact,
} from "./character-managed-reference-candidate";
import type { CharacterSideProfileCandidate } from "./character-side-profile-candidate";

/**
 * Global character library — a reusable roster stored separately from projects
 * (data/characters.json) so a character can be generated once and linked into
 * any project. Own write-lock + atomic swap, mirroring the project store.
 */
const DATA_DIR = resolveStoreDataDir();
const FILE = path.join(DATA_DIR, "characters.json");

interface Db {
  characters: Character[];
}

let writeChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readDb(): Promise<Db> {
  try {
    const parsed = JSON.parse(await fs.readFile(FILE, "utf8")) as Db;
    if (!parsed || !Array.isArray(parsed.characters)) return { characters: [] };
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { characters: [] };
    throw error;
  }
}

async function writeDb(db: Db): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = path.join(DATA_DIR, `.characters.${randomUUID()}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  await fs.rename(tmp, FILE);
}

const now = () => new Date().toISOString();

/**
 * The library file's identity as it stands now (its path, device, inode, size and change time), or null when there is
 * none: every write renames a new file into place, so a reader that keeps what it derived from the library (the
 * Director's revision names) reads it again only when this moves.
 */
export async function characterLibraryMarker(): Promise<string | null> {
  const stat = await fs.stat(FILE, { bigint: true }).catch(() => null);
  return stat ? `${FILE}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}` : null;
}

export async function listCharacters(): Promise<Character[]> {
  const db = await readDb();
  return [...db.characters].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}

export async function getCharacter(id: string): Promise<Character | null> {
  const db = await readDb();
  return db.characters.find((c) => c.id === id) ?? null;
}

export async function createCharacter(input: {
  name: string;
  description: string;
  config?: Character["config"];
  /** A cast variant's provenance (who it was drawn from); stored only when given. */
  derivedFrom?: Character["derivedFrom"];
}): Promise<Character> {
  return withLock(async () => {
    const db = await readDb();
    const ts = now();
    const character: Character = {
      id: randomUUID(),
      name: input.name.trim() || "Untitled character",
      description: input.description.trim(),
      config: input.config,
      image: null,
      promptId: null,
      ...(input.derivedFrom ? { derivedFrom: { ...input.derivedFrom, reference: { ...input.derivedFrom.reference } } } : {}),
      createdAt: ts,
      updatedAt: ts,
    };
    db.characters.push(character);
    await writeDb(db);
    return character;
  });
}

export async function updateCharacter(
  id: string,
  patch: Partial<
    Pick<
      Character,
      | "name"
      | "description"
      | "config"
      | "pose"
      | "castForm"
    >
  >,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    const before = editableCharacterFields(character);
    if ("name" in patch) character.name = patch.name ?? character.name;
    if ("description" in patch)
      character.description = patch.description ?? character.description;
    if ("config" in patch) character.config = patch.config;
    if ("pose" in patch) character.pose = patch.pose;
    /* Cleared by deleting, so a record that never had one and one cleared read the same on disk. */
    if ("castForm" in patch) {
      if (patch.castForm) character.castForm = patch.castForm;
      else delete character.castForm;
    }
    /*
     * A PATCH THAT CHANGES NOTHING DOES NOT MOVE THE REVISION. `updatedAt` is the character's revision: a pending
     * Director character-reference command and a candidate's proof hold it as their compare-and-swap, so re-saving the
     * same fields used to make every one of them stale for an edit that never happened. Compared as the record stores
     * them (JSON, key order ignored), so a field set to what it already held is no change.
     */
    if (isDeepStrictEqual(before, editableCharacterFields(character))) return character;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** The fields `updateCharacter` writes, as the stored JSON holds them (an `undefined` field is an absent one). */
function editableCharacterFields(character: Character): unknown {
  const { name, description, config, pose, castForm } = character;
  return JSON.parse(JSON.stringify({ name, description, config, pose, castForm }));
}

function nonEmptyCharacterConfig(
  value: Character["config"] | undefined,
): NonNullable<Character["config"]> {
  const result: NonNullable<Character["config"]> = {};
  for (const [key, field] of Object.entries(value ?? {})) {
    if (typeof field === "string" && field.trim()) {
      result[key as keyof NonNullable<Character["config"]>] = field.trim();
    }
  }
  return result;
}

/**
 * Adopt VLM planning metadata only while the same content-addressed Source
 * Artifact is still authoritative. The merge happens under the character-file
 * write lock so user edits made during slow CPU inspection always win unless
 * the producer explicitly requested overwrite.
 */
export async function commitCharacterDescriptionForSource(
  id: string,
  input: {
    expectedSourceSha256: string;
    detected: NonNullable<Character["config"]>;
    overwrite: boolean;
  },
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    if (character.sourceArtifact?.artifactSha256 !== input.expectedSourceSha256) {
      throw new CharacterReferenceMutationError(
        "stale-source",
        "The selected Source Artifact changed while vision inspection was running; no character metadata was changed.",
      );
    }
    const existing = nonEmptyCharacterConfig(character.config);
    const detected = nonEmptyCharacterConfig(input.detected);
    const config = input.overwrite
      ? { ...existing, ...detected }
      : { ...detected, ...existing };
    character.config = config;
    if (input.overwrite || !character.description.trim()) {
      character.description = compileCharacter(config);
    }
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** Claim one exact managed reference-render set; metadata edits cannot do this. */
export async function beginCharacterViewRenders(
  id: string,
  input: {
    pending: { view: CharacterView; promptId: string }[];
    seed?: number;
  },
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    character.pending = input.pending;
    character.promptId = null;
    if (input.seed !== undefined) character.seed = input.seed;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** Persist identity variation seed without opening the metadata patch surface. */
export async function setCharacterSeed(
  id: string,
  seed: number,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    character.seed = seed;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

export type CharacterReferenceMutationCode =
  | "conflict"
  | "pending"
  | "version-not-found"
  | "artifact-changed"
  | "artifact-unavailable"
  | "stale-revision"
  | "stale-source"
  | "stale-target"
  | "output-drift"
  | "invalid-provenance"
  | "look-not-found";

export class CharacterReferenceMutationError extends Error {
  readonly code: CharacterReferenceMutationCode;

  constructor(
    code: CharacterReferenceMutationCode,
    message: string,
  ) {
    super(message);
    this.name = "CharacterReferenceMutationError";
    this.code = code;
  }
}

function sameOptionalRef(
  left: ComfyRef | null | undefined,
  right: ComfyRef | null | undefined,
): boolean {
  return (!left && !right) || sameComfyRef(left, right);
}

async function archiveReference(
  view: CharacterReferenceView,
  ref: ComfyRef | null | undefined,
  archivedBecause: CharacterReferenceVersion["archivedBecause"],
  input: {
    provenance?: CharacterManagedReferenceProvenance | null;
    archivedByAdoptionId?: string;
    strictIdentity?: { sha256: string; byteLength: number };
    id?: string;
  } = {},
): Promise<CharacterReferenceVersion | null> {
  if (!ref || badRef(ref)) return null;
  let identity;
  if (input.strictIdentity) {
    try {
      identity = await identifyLocalArtifact(ref);
    } catch {
      throw new CharacterReferenceMutationError(
        "artifact-unavailable",
        "The managed reference could not be read for an exact archive.",
      );
    }
  } else {
    identity = await identifyLocalArtifact(ref).catch(() => null);
  }
  if (
    input.strictIdentity
    && (
      identity?.sha256 !== input.strictIdentity.sha256
      || identity?.byteLength !== input.strictIdentity.byteLength
    )
  ) {
    throw new CharacterReferenceMutationError(
      "artifact-changed",
      "The managed reference changed before it could be archived exactly.",
    );
  }
  return {
    id: input.id ?? randomUUID(),
    view,
    ref,
    uploaded: isUploadRef(ref),
    at: now(),
    artifactSha256: identity?.sha256 ?? null,
    byteLength: identity?.byteLength ?? null,
    archivedBecause,
    provenance: cloneManagedReferenceProvenance(input.provenance ?? null),
    ...(input.archivedByAdoptionId
      ? { archivedByAdoptionId: input.archivedByAdoptionId }
      : {}),
  };
}

function cloneManagedReferenceProvenance(
  provenance: CharacterManagedReferenceProvenance | null | undefined,
): CharacterManagedReferenceProvenance | null {
  return provenance ? { ...provenance } : null;
}

function sameManagedReferenceProvenance(
  left: CharacterManagedReferenceProvenance | null | undefined,
  right: CharacterManagedReferenceProvenance | null | undefined,
): boolean {
  if (!left || !right) return !left && !right;
  return left.version === right.version
    && left.kind === right.kind
    && left.adoptionId === right.adoptionId
    && left.runId === right.runId
    && left.candidateId === right.candidateId
    && left.acceptanceId === right.acceptanceId
    && left.outputCandidateSha256 === right.outputCandidateSha256
    && left.outputReceiptEventId === right.outputReceiptEventId
    && left.artifactSha256 === right.artifactSha256
    && left.byteLength === right.byteLength
    && left.humanReviewEventId === right.humanReviewEventId
    && left.adopterId === right.adopterId
    && left.adoptedAt === right.adoptedAt;
}

function setManagedReferenceProvenance(
  character: Character,
  view: CharacterReferenceView,
  provenance: CharacterManagedReferenceProvenance | null | undefined,
): void {
  const next = { ...(character.viewProvenance ?? {}) };
  if (provenance) next[view] = cloneManagedReferenceProvenance(provenance)!;
  else delete next[view];
  character.viewProvenance = Object.keys(next).length > 0 ? next : undefined;
}

const FULL_SHA256 = /^[0-9a-f]{64}$/;

// `validReviewedReferenceProvenance` lives in character-source.ts: the same
// validator decides what this store commits and what a turn's Image 1 reads.

export interface CommitReviewedCharacterManagedReferenceInput<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly candidate: CharacterManagedReferenceCandidate<TDefinition>;
  readonly acceptanceId: string;
  readonly outputCandidateSha256: string;
  readonly output: Readonly<{
    ref: ComfyRef;
    artifactSha256: string;
    byteLength: number;
    receiptEventId: string;
  }>;
  readonly provenance: CharacterManagedReferenceProvenance;
}

export type CommitReviewedCharacterManagedReferenceResult = Readonly<{
  outcome: "adopted" | "already-adopted";
  character: Character;
  archiveVersionId: string | null;
}>;

async function assertCurrentSupportingAuthorities(
  definition: CharacterManagedReferenceRecipe,
  character: Character,
  supportingArtifacts:
    readonly CharacterManagedReferenceSupportingArtifact[],
  options: Readonly<{ targetAlreadyAdopted?: boolean }> = {},
): Promise<void> {
  const rules = definition.supportingSourceRules ?? [];
  if (supportingArtifacts.length !== rules.length) {
    throw new CharacterReferenceMutationError(
      "invalid-provenance",
      `Reviewed ${characterManagedReferenceTargetLabel(definition)} adoption is missing its exact supporting authority.`,
    );
  }
  for (let index = 0; index < rules.length; index += 1) {
    const rule = rules[index];
    const artifact = supportingArtifacts[index];
    // A Recipe may use the current target itself as supporting evidence (Back
    // v4 uses the prior Back for rear orientation). After adoption that exact
    // prior target is no longer live: it is validated below from the immutable
    // adoption archive. All non-target supporting authorities remain live and
    // must still match byte-for-byte.
    if (
      options.targetAlreadyAdopted
      && rule.managedView === definition.targetView
    ) {
      continue;
    }
    const current = character.views?.[rule.managedView] ?? null;
    if (!current || !sameOptionalRef(current, artifact.ref)) {
      throw new CharacterReferenceMutationError(
        "stale-source",
        `The managed ${rule.managedView} supporting authority changed after candidate acceptance.`,
      );
    }
    const identity = await identifyLocalArtifact(current).catch(() => null);
    if (
      !identity
      || identity.sha256 !== artifact.artifactSha256
      || identity.byteLength !== artifact.byteLength
    ) {
      throw new CharacterReferenceMutationError(
        "stale-source",
        `The managed ${rule.managedView} supporting-authority bytes no longer match their accepted identity.`,
      );
    }
  }
}

/**
 * The only Character-store operation allowed to adopt a reviewed managed
 * reference output.
 * The generation worker, output settlement, measurements, and Human Verdict
 * cannot call this implicitly. Every mutable Character fact is rechecked while
 * the JSON store lock is held, and Source Artifact authority is never changed.
 */
export async function commitReviewedCharacterManagedReference<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  id: string,
  input: CommitReviewedCharacterManagedReferenceInput<TDefinition>,
): Promise<CommitReviewedCharacterManagedReferenceResult | null> {
  // Live or retired, from the closed catalog (2026-09-05): a result made under
  // a version that has since been bumped adopts under that version.
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterReferenceMutationError(
      "invalid-provenance",
      "Reviewed managed-reference adoption requires a Recipe definition from the closed catalog.",
    );
  }
  const targetView = definition.targetView;
  const targetLabel = characterManagedReferenceTargetLabel(definition);
  const sourceLabel = characterManagedReferenceAllowedSourceLabel(definition);
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;

    const { candidate, output, provenance } = input;
    if (
      candidate.characterId !== id
      || candidate.targetView !== targetView
      || !validReviewedReferenceProvenance(provenance)
      || provenance.candidateId !== candidate.id
      || provenance.acceptanceId !== input.acceptanceId
      || provenance.outputCandidateSha256 !== input.outputCandidateSha256
      || provenance.outputReceiptEventId !== output.receiptEventId
      || provenance.artifactSha256 !== output.artifactSha256
      || provenance.byteLength !== output.byteLength
      || !FULL_SHA256.test(output.artifactSha256)
      || !FULL_SHA256.test(output.receiptEventId)
      || !Number.isSafeInteger(output.byteLength)
      || output.byteLength < 1
      || badRef(output.ref)
      || output.ref.type !== "output"
      || candidate.sourceSnapshotSha256
        !== characterManagedReferenceSourceSnapshotSha256(
          definition,
          candidate.sourceArtifact,
          candidate.supportingArtifacts ?? [],
        )
      || candidate.targetSlotSnapshotSha256
        !== characterManagedReferenceTargetSlotSnapshotSha256(
          definition,
          candidate.targetSlot,
        )
    ) {
      throw new CharacterReferenceMutationError(
        "invalid-provenance",
        `Reviewed ${targetLabel} adoption evidence is malformed or cross-linked incorrectly.`,
      );
    }

    const current = character.views?.[targetView] ?? null;
    const currentProvenance = character.viewProvenance?.[targetView] ?? null;

    // A completed JSON write may precede the SQLite adoption-row commit. Exact
    // provenance makes that crash window repairable without archiving twice.
    if (
      sameOptionalRef(current, output.ref)
      && sameManagedReferenceProvenance(currentProvenance, provenance)
    ) {
      // Image 1 is the resolver's answer (a turn's reviewed Full Body, else the
      // selected source); the display mirror still follows the SELECTED source.
      // For a candidate that bound the very view this adoption replaced (the
      // Full Body re-drawn from itself, registry 16) Image 1 is the version
      // archived below, not the resolver's new answer: one rule, in
      // character-source.ts, read by the adoption server's check too.
      const source = await resolveCharacterManagedReferenceImageOneAfterAdoption(
        definition,
        character,
        candidate.sourceArtifact,
        identifyLocalArtifact,
      );
      const supportingArtifacts = candidate.supportingArtifacts ?? [];
      await assertCurrentSupportingAuthorities(
        definition,
        character,
        supportingArtifacts,
        { targetAlreadyAdopted: true },
      );
      if (
        !isValidCharacterSourceArtifact(source)
        || !characterManagedReferenceSourceIsAllowed(
          definition,
          source.selectedFrom.view,
        )
        || characterManagedReferenceSourceSnapshotSha256(
          definition,
          source,
          supportingArtifacts,
        )
          !== candidate.sourceSnapshotSha256
        || !sameOptionalRef(character.image, character.sourceArtifact?.ref ?? null)
      ) {
        throw new CharacterReferenceMutationError(
          "stale-source",
          `The already-adopted ${targetLabel} provenance no longer has its exact ${sourceLabel} Source authority.`,
        );
      }
      const sourceIdentity = await identifyLocalArtifact(source.ref).catch(() => null);
      if (
        !sourceIdentity
        || sourceIdentity.sha256 !== source.artifactSha256
        || sourceIdentity.byteLength !== source.byteLength
      ) {
        throw new CharacterReferenceMutationError(
          "stale-source",
          `The already-adopted ${targetLabel} Source bytes no longer match their accepted identity.`,
        );
      }
      const currentIdentity = await identifyLocalArtifact(output.ref).catch(() => null);
      if (
        !currentIdentity
        || currentIdentity.sha256 !== output.artifactSha256
        || currentIdentity.byteLength !== output.byteLength
      ) {
        throw new CharacterReferenceMutationError(
          "output-drift",
          `The already-adopted ${targetLabel} output bytes no longer match their reviewed identity.`,
        );
      }
      const archives = (character.versions ?? []).filter(
        (version) => version.archivedByAdoptionId === provenance.adoptionId,
      );
      if (
        archives.length > 1
        || (candidate.targetSlot.state === "present" && archives.length !== 1)
        || (candidate.targetSlot.state === "empty" && archives.length !== 0)
      ) {
        throw new CharacterReferenceMutationError(
          "invalid-provenance",
          `The already-adopted ${targetLabel} archive lineage is not canonical.`,
        );
      }
      if (candidate.targetSlot.state === "present") {
        const archive = archives[0];
        const archiveIdentity = archive
          ? await identifyLocalArtifact(archive.ref).catch(() => null)
          : null;
        if (
          !archive
          || archive.archivedBecause !== "reviewed-adoption"
          || !sameOptionalRef(archive.ref, candidate.targetSlot.ref)
          || archive.artifactSha256 !== candidate.targetSlot.artifactSha256
          || archive.byteLength !== candidate.targetSlot.byteLength
          || !archiveIdentity
          || archiveIdentity.sha256 !== candidate.targetSlot.artifactSha256
          || archiveIdentity.byteLength !== candidate.targetSlot.byteLength
        ) {
          throw new CharacterReferenceMutationError(
            "stale-target",
            `The already-adopted ${targetLabel} archive bytes no longer match the accepted replacement target.`,
          );
        }
      }
      return Object.freeze({
        outcome: "already-adopted",
        character,
        archiveVersionId: archives[0]?.id ?? null,
      });
    }

    if (character.updatedAt !== candidate.characterRevision) {
      throw new CharacterReferenceMutationError(
        "stale-revision",
        `The Character revision changed after the ${targetLabel} candidate was accepted.`,
      );
    }
    if (character.pending?.some((pending) => pending.view === targetView)) {
      throw new CharacterReferenceMutationError(
        "pending",
        `A legacy ${targetLabel} render still owns the managed reference slot.`,
      );
    }

    // A klein turn's uploaded Full Body is re-hashed from its bytes (2026-09-28).
    const source = await resolveCharacterManagedReferenceImageOne(definition, character, identifyLocalArtifact)
      .catch(() => null);
    const supportingArtifacts = candidate.supportingArtifacts ?? [];
    await assertCurrentSupportingAuthorities(
      definition,
      character,
      supportingArtifacts,
    );
    if (
      !isValidCharacterSourceArtifact(source)
      || !characterManagedReferenceSourceIsAllowed(
        definition,
        source.selectedFrom.view,
      )
      || characterManagedReferenceSourceSnapshotSha256(
        definition,
        source,
        supportingArtifacts,
      )
        !== candidate.sourceSnapshotSha256
    ) {
      throw new CharacterReferenceMutationError(
        "stale-source",
        `The selected ${sourceLabel} Source Artifact no longer matches the accepted ${targetLabel} candidate.`,
      );
    }
    const sourceIdentity = await identifyLocalArtifact(source.ref).catch(() => null);
    if (
      !sourceIdentity
      || sourceIdentity.sha256 !== source.artifactSha256
      || sourceIdentity.byteLength !== source.byteLength
    ) {
      throw new CharacterReferenceMutationError(
        "stale-source",
        `The selected ${sourceLabel} Source Artifact bytes no longer match their recorded identity.`,
      );
    }

    let currentTargetIdentity: { sha256: string; byteLength: number } | null = null;
    if (candidate.targetSlot.state === "empty") {
      if (current !== null) {
        throw new CharacterReferenceMutationError(
          "stale-target",
          `The ${targetLabel} slot is no longer empty.`,
        );
      }
    } else {
      if (!sameOptionalRef(current, candidate.targetSlot.ref)) {
        throw new CharacterReferenceMutationError(
          "stale-target",
          `The ${targetLabel} replacement target changed after candidate acceptance.`,
        );
      }
      currentTargetIdentity = await identifyLocalArtifact(current!).catch(() => null);
      if (
        !currentTargetIdentity
        || currentTargetIdentity.sha256 !== candidate.targetSlot.artifactSha256
        || currentTargetIdentity.byteLength !== candidate.targetSlot.byteLength
      ) {
        throw new CharacterReferenceMutationError(
          "stale-target",
          `The ${targetLabel} replacement-target bytes no longer match the accepted snapshot.`,
        );
      }
    }

    const outputIdentity = await identifyLocalArtifact(output.ref).catch(() => null);
    if (
      !outputIdentity
      || outputIdentity.sha256 !== output.artifactSha256
      || outputIdentity.byteLength !== output.byteLength
    ) {
      throw new CharacterReferenceMutationError(
        "output-drift",
        `The reviewed ${targetLabel} output bytes no longer match their receipt-bound identity.`,
      );
    }

    let archiveVersionId: string | null = null;
    if (candidate.targetSlot.state === "present") {
      const archive = await archiveReference(
        targetView,
        current,
        "reviewed-adoption",
        {
          provenance: currentProvenance,
          archivedByAdoptionId: provenance.adoptionId,
          strictIdentity: currentTargetIdentity!,
        },
      );
      if (!archive?.id) {
        throw new CharacterReferenceMutationError(
          "artifact-unavailable",
          `The current ${targetLabel} reference could not be archived before adoption.`,
        );
      }
      appendArchive(character, archive);
      archiveVersionId = archive.id;
    }

    character.views = { ...character.views, [targetView]: { ...output.ref } };
    setManagedReferenceProvenance(character, targetView, provenance);
    character.pending = (character.pending ?? []).filter(
      (pending) => pending.view !== targetView,
    );
    // Compatibility display follows the SELECTED identity authority, never the
    // adopted target and never a turn's Image 1 (the reviewed Full Body a Side
    // or Back binds is not the character's identity; the selection is).
    character.image = character.sourceArtifact?.ref ?? source.ref;
    character.promptId = null;
    character.updatedAt = now();
    await writeDb(db);
    return Object.freeze({
      outcome: "adopted",
      character,
      archiveVersionId,
    });
  });
}

export interface CommitReviewedCharacterSideReferenceInput
  extends CommitReviewedCharacterManagedReferenceInput<
    typeof CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE
  > {
  readonly candidate: CharacterSideProfileCandidate;
}

export type CommitReviewedCharacterSideReferenceResult =
  CommitReviewedCharacterManagedReferenceResult;

/** Strict compatibility Adapter for the shipped Character Side mutation. */
export function commitReviewedCharacterSideReference(
  id: string,
  input: CommitReviewedCharacterSideReferenceInput,
): Promise<CommitReviewedCharacterSideReferenceResult | null> {
  return commitReviewedCharacterManagedReference(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
    id,
    input,
  );
}

export type CommitReviewedCharacterHeadshotReferenceInput =
  CommitReviewedCharacterManagedReferenceInput<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export type CommitReviewedCharacterHeadshotReferenceResult =
  CommitReviewedCharacterManagedReferenceResult;

/** Concrete Headshot Adapter; Source Artifact and other views remain unchanged. */
export function commitReviewedCharacterHeadshotReference(
  id: string,
  input: CommitReviewedCharacterHeadshotReferenceInput,
): Promise<CommitReviewedCharacterHeadshotReferenceResult | null> {
  return commitReviewedCharacterManagedReference(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    id,
    input,
  );
}

function appendArchive(
  character: Character,
  version: CharacterReferenceVersion | null,
): void {
  if (version) character.versions = [...(character.versions ?? []), version];
}

/** Replace one managed slot without granting it Source Artifact authority. */
export async function replaceManagedCharacterReference(
  id: string,
  input: {
    view: CharacterUploadView;
    ref: ComfyRef;
    expectedCurrent: ComfyRef | null;
    expectedCharacterRevision?: string;
    expectedSourceArtifactSha256?: string;
  },
): Promise<{ character: Character; changed: boolean } | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    if (input.expectedCharacterRevision !== undefined && character.updatedAt !== input.expectedCharacterRevision) {
      throw new CharacterReferenceMutationError(
        "stale-revision",
        "The Character revision changed before this reference replacement could be stored.",
      );
    }
    if (input.expectedSourceArtifactSha256 !== undefined) {
      const source = character.sourceArtifact;
      const identity = isValidCharacterSourceArtifact(source)
        ? await identifyLocalArtifact(source.ref).catch(() => null)
        : null;
      if (!identity || source?.artifactSha256 !== input.expectedSourceArtifactSha256
        || identity.sha256 !== source.artifactSha256 || identity.byteLength !== source.byteLength) {
        throw new CharacterReferenceMutationError(
          "stale-source",
          "The selected Source Artifact or its bytes changed before this reference replacement could be stored.",
        );
      }
    }
    const current = character.views?.[input.view] ?? null;
    if (!sameOptionalRef(current, input.expectedCurrent)) {
      throw new CharacterReferenceMutationError(
        "conflict",
        "That reference changed before the replacement could be stored.",
      );
    }

    const [currentIdentity, nextIdentity] = await Promise.all([
      current ? identifyLocalArtifact(current).catch(() => null) : null,
      identifyLocalArtifact(input.ref),
    ]);
    if (
      currentIdentity &&
      currentIdentity.sha256 === nextIdentity.sha256 &&
      currentIdentity.byteLength === nextIdentity.byteLength
    ) {
      return { character, changed: false };
    }

    appendArchive(
      character,
      await archiveReference(input.view, current, "upload", {
        provenance: character.viewProvenance?.[input.view],
      }),
    );
    character.views = { ...character.views, [input.view]: input.ref };
    setManagedReferenceProvenance(character, input.view, null);
    character.pending = (character.pending ?? []).filter(
      (pending) => pending.view !== input.view,
    );
    if (character.sourceArtifact) {
      character.image = character.sourceArtifact.ref;
    } else if (input.view === "front") {
      character.image = input.ref;
    }
    character.promptId = null;
    character.updatedAt = now();
    await writeDb(db);
    return { character, changed: true };
  });
}

/**
 * The character's composed motion reference (2026-09-15): the record of one
 * image built from its reviewed views for a clip's reference lane. Written only
 * by the composer route; never by render settlement.
 */
export async function setCharacterMotionReference(
  id: string,
  motionReference: CharacterMotionReferenceV1,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    character.motionReference = motionReference;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** Select and hash an existing front/headshot candidate as identity authority. */
export async function selectCharacterSourceArtifact(
  id: string,
  input: {
    view: CharacterSourceView;
    expectedRef: ComfyRef;
    expectedSourceSha256: string | null;
  },
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    if (
      (character.sourceArtifact?.artifactSha256 ?? null) !==
      input.expectedSourceSha256
    ) {
      throw new CharacterReferenceMutationError(
        "conflict",
        "The Source Artifact changed before this selection was stored.",
      );
    }
    if (character.pending?.some((pending) => pending.view === input.view)) {
      throw new CharacterReferenceMutationError(
        "pending",
        "Wait for the pending reference render to settle before selecting it.",
      );
    }
    const ref = character.views?.[input.view] ?? null;
    if (!sameComfyRef(ref, input.expectedRef)) {
      throw new CharacterReferenceMutationError(
        "conflict",
        "That reference changed before it could be selected.",
      );
    }
    const identity = await identifyLocalArtifact(ref!);
    const sourceArtifact: CharacterSourceArtifact = {
      ref: ref!,
      artifactId: `sha256:${identity.sha256}`,
      artifactSha256: identity.sha256,
      byteLength: identity.byteLength,
      provenance: characterSourceArtifactProvenance(ref!, character.master),
      selectedFrom: { kind: "managed-view", view: input.view },
      selectedAt: now(),
    };
    character.sourceArtifact = sourceArtifact;
    // Compatibility projection only. Source authority lives in sourceArtifact.
    character.image = sourceArtifact.ref;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** Restore an archived managed slot with digest + expected-current checks. */
export async function restoreManagedCharacterReference(
  id: string,
  input: {
    view: CharacterUploadView;
    versionKey: string;
    expectedCurrent: ComfyRef | null;
  },
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    if (character.pending?.some((pending) => pending.view === input.view)) {
      throw new CharacterReferenceMutationError(
        "pending",
        "Wait for the pending reference render to settle before restoring it.",
      );
    }
    const current = character.views?.[input.view] ?? null;
    if (!sameOptionalRef(current, input.expectedCurrent)) {
      throw new CharacterReferenceMutationError(
        "conflict",
        "That reference changed before the restore could be stored.",
      );
    }
    const version = (character.versions ?? []).find(
      (candidate) =>
        candidate.view === input.view &&
        characterReferenceVersionKey(candidate) === input.versionKey,
    );
    if (!version) {
      throw new CharacterReferenceMutationError(
        "version-not-found",
        "No archived reference matches that version handle.",
      );
    }
    if (!isRestorableCharacterReferenceVersion(version)) {
      throw new CharacterReferenceMutationError(
        "artifact-unavailable",
        "This legacy history entry has no verified archive identity and is review-only.",
      );
    }
    let identity;
    try {
      identity = await identifyLocalArtifact(version.ref);
    } catch {
      throw new CharacterReferenceMutationError(
        "artifact-unavailable",
        "The archived artifact is missing or unreadable.",
      );
    }
    if (
      version.artifactSha256 !== identity.sha256 ||
      version.byteLength !== identity.byteLength
    ) {
      throw new CharacterReferenceMutationError(
        "artifact-changed",
        "The archived artifact bytes no longer match their recorded identity.",
      );
    }
    const currentIdentity = current
      ? await identifyLocalArtifact(current).catch(() => null)
      : null;
    if (
      currentIdentity &&
      currentIdentity.sha256 === identity.sha256 &&
      currentIdentity.byteLength === identity.byteLength &&
      sameManagedReferenceProvenance(
        character.viewProvenance?.[input.view],
        version.provenance,
      )
    ) {
      return character;
    }

    appendArchive(
      character,
      await archiveReference(input.view, current, "restore", {
        provenance: character.viewProvenance?.[input.view],
      }),
    );
    character.views = { ...character.views, [input.view]: version.ref };
    setManagedReferenceProvenance(
      character,
      input.view,
      version.provenance ?? null,
    );
    if (input.view === "front" && !character.sourceArtifact) {
      character.image = version.ref;
    } else if (character.sourceArtifact) {
      character.image = character.sourceArtifact.ref;
    }
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** Set default wardrobe authority only to an existing look on this character. */
export async function setDefaultCharacterLook(
  id: string,
  lookId: string | null,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    if (lookId && !(character.looks ?? []).some((look) => look.id === lookId)) {
      throw new CharacterReferenceMutationError(
        "look-not-found",
        "The default look must belong to this character.",
      );
    }
    character.defaultLookId = lookId;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

// ── Looks (wardrobe variants) ─────────────────────────────────────────────────

/** Add a new look to a character. Returns the updated character. */
export async function addLook(
  id: string,
  input: {
    name: string;
    description: string;
    config?: CharacterLook["config"];
  },
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    const look: CharacterLook = {
      id: randomUUID(),
      name: input.name.trim() || "Untitled look",
      description: input.description.trim(),
      config: input.config,
      image: null,
      promptId: null,
    };
    character.looks = [...(character.looks ?? []), look];
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/**
 * A LOOK MADE FROM AN APPROVED FILM OUTFIT (owner, 2026-12-06: "if approved for use it saves to the chars canvas"): the
 * garments as its description and, when the outfit was previewed, the preview as its picture with the receipt-bound
 * provenance of that Run and the artist's verdict, in one write. A Look on the character with the same name and
 * description already is that Look: it is returned, never duplicated.
 */
export async function addApprovedOutfitLook(
  id: string,
  input: { readonly name: string; readonly description: string; readonly image: ComfyRef | null; readonly provenance: CharacterLookImageProvenance | null },
): Promise<{ readonly character: Character; readonly lookId: string; readonly created: boolean } | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    const name = input.name.trim(), description = input.description.trim();
    const same = character.looks?.find((look) => look.name === name && look.description === description);
    if (same) return { character, lookId: same.id, created: false };
    const look: CharacterLook = {
      id: randomUUID(), name, description, image: input.image ? { ...input.image } : null, promptId: null,
      ...(input.image && input.provenance ? { imageProvenance: { ...input.provenance } } : {}),
    };
    character.looks = [...(character.looks ?? []), look];
    character.updatedAt = now();
    await writeDb(db);
    return { character, lookId: look.id, created: true };
  });
}

/** Patch one look on a character. Returns the updated character. */
export async function updateLook(
  id: string,
  lookId: string,
  patch: Partial<
    Pick<
      CharacterLook,
      "name" | "description" | "config" | "image" | "promptId"
    >
  >,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    const look = character.looks?.find((l) => l.id === lookId);
    if (!look) return null;
    Object.assign(look, patch);
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/**
 * Finalize a look's in-flight render — a no-op unless `promptId` is still the look's
 * current one, so a stale poll (the user already re-queued) can't clobber the newer
 * render's tracking or image. Mirrors settleItemRender. Pass image=null on a terminal
 * failure (just clears promptId if it still matches).
 */
export async function settleLookRender(
  id: string,
  lookId: string,
  promptId: string,
  image: ComfyRef | null,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    const look = character.looks?.find((l) => l.id === lookId);
    if (!look || look.promptId !== promptId) return character;
    look.promptId = null;
    if (image) look.image = image;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

function sameCharacterConfig(
  left: CharacterLook["config"],
  right: CharacterLook["config"],
): boolean {
  const leftEntries = Object.entries(left ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const rightEntries = Object.entries(right ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return leftEntries.length === rightEntries.length
    && leftEntries.every(([key, value], index) => (
      rightEntries[index]?.[0] === key && rightEntries[index]?.[1] === value
    ));
}

export interface CommitReviewedCharacterLookImageInput {
  readonly lookId: string;
  readonly expected: Readonly<{
    name: string;
    description: string;
    config: CharacterLook["config"];
    image: ComfyRef | null;
    headshot: ComfyRef;
    fullBody: ComfyRef;
  }>;
  readonly output: ComfyRef;
  readonly provenance: CharacterLookImageProvenance;
}

/**
 * Explicitly adopt one receipt-bound Look candidate. The exact Look Plan,
 * mandatory baselines, and prior adopted image are compared under the
 * character-file write lock so an old comparison modal cannot clobber newer
 * producer choices. The Source Artifact and managed reference pack are never
 * mutated here.
 */
export async function commitReviewedCharacterLookImage(
  id: string,
  input: CommitReviewedCharacterLookImageInput,
): Promise<
  | {
      readonly outcome: "adopted" | "already-adopted";
      readonly character: Character;
    }
  | null
> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id);
    if (!character) return null;
    const look = character.looks?.find((candidate) => candidate.id === input.lookId);
    if (!look) {
      throw new CharacterReferenceMutationError(
        "look-not-found",
        "The Look Plan no longer exists.",
      );
    }
    if (
      look.imageProvenance?.runId === input.provenance.runId
      && sameOptionalRef(look.image, input.output)
      && look.imageProvenance.artifactSha256 === input.provenance.artifactSha256
    ) {
      return { outcome: "already-adopted", character };
    }
    if (
      look.name !== input.expected.name
      || look.description !== input.expected.description
      || !sameCharacterConfig(look.config, input.expected.config)
      || !sameOptionalRef(look.image, input.expected.image)
      || !sameOptionalRef(character.views?.headshot, input.expected.headshot)
      || !sameOptionalRef(character.views?.body, input.expected.fullBody)
    ) {
      throw new CharacterReferenceMutationError(
        "stale-target",
        "The Look Plan, mandatory baselines, or current Look image changed after this Run was admitted.",
      );
    }
    if (look.image && !sameOptionalRef(look.image, input.output)) {
      look.versions = [
        {
          id: randomUUID(),
          image: { ...look.image },
          provenance: look.imageProvenance ? { ...look.imageProvenance } : null,
          archivedAt: now(),
        },
        ...(look.versions ?? []),
      ];
    }
    look.image = { ...input.output };
    look.imageProvenance = { ...input.provenance };
    look.promptId = null;
    character.updatedAt = now();
    await writeDb(db);
    return { outcome: "adopted", character };
  });
}

/**
 * Finalize a multi-view render poll. Applies the poll's resolved views/pending ONLY
 * if the character's pending set is unchanged since the caller snapshotted it — a
 * concurrent re-queue (or another poll) replaced the set, so this stale poll must not
 * clobber the newer render's in-flight tracking (the generalized settleItemRender guard).
 */
export async function settleViewRenders(
  id: string,
  polledPromptIds: string[],
  result: {
    resolved: ManagedCharacterViews;
    stillPending: { view: CharacterView; promptId: string }[];
    done: boolean;
  },
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    const currentIds = (character.pending ?? []).map((p) => p.promptId);
    const polled = new Set(polledPromptIds);
    const unchanged =
      currentIds.length === polled.size &&
      currentIds.every((x) => polled.has(x));
    if (!unchanged) return character; // stale poll — a newer render owns `pending` now
    for (const [view, ref] of Object.entries(result.resolved) as [
      CharacterView,
      ComfyRef | null,
    ][]) {
      const current = character.views?.[view] ?? null;
      if (ref && !sameComfyRef(current, ref)) {
        appendArchive(
          character,
          await archiveReference(view, current, "render", {
            provenance: character.viewProvenance?.[view],
          }),
        );
      }
      if (!sameOptionalRef(current, ref)) {
        setManagedReferenceProvenance(character, view, null);
      }
    }
    // Merge ONLY the views this poll resolved onto the CURRENT db views (not a
    // stale snapshot), so a source mutation after this poll snapshot cannot be
    // clobbered. Render settlement never writes Source Artifact authority.
    const views: CharacterViews = { ...character.views, ...result.resolved };
    character.views = views;
    character.pending = result.stillPending;
    if (character.sourceArtifact) character.image = character.sourceArtifact.ref;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** Remove a look from a character. Returns the updated character. */
export async function removeLook(
  id: string,
  lookId: string,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    character.looks = (character.looks ?? []).filter((l) => l.id !== lookId);
    if (character.defaultLookId === lookId) character.defaultLookId = null;
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

// ── Shots: freeform generated images beyond the 4 canonical views ──────────────

/** Prepend a new in-flight shot to the character's gallery. */
export async function addShot(
  id: string,
  shot: CharacterShot,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    character.shots = [shot, ...(character.shots ?? [])];
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/*
 * `settleShotRender` was deleted on 2026-08-23 with the legacy character-shot
 * routes, its only callers. It settled a Character Shot render against a
 * ComfyUI prompt id, which is the pre-Workflow-Package shape: the packaged
 * lanes settle through their own Run ledger and receipts instead.
 */

/** Patch a shot (e.g., toggle its `train` opt-in). */
export async function updateShot(
  id: string,
  shotId: string,
  patch: Partial<Pick<CharacterShot, "image" | "promptId" | "train">>,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    const shot = character?.shots?.find((s) => s.id === shotId);
    if (!character || !shot) return character ?? null;
    Object.assign(shot, patch);
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

/** Remove a shot from a character. */
export async function removeShot(
  id: string,
  shotId: string,
): Promise<Character | null> {
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((c) => c.id === id);
    if (!character) return null;
    character.shots = (character.shots ?? []).filter((s) => s.id !== shotId);
    character.updatedAt = now();
    await writeDb(db);
    return character;
  });
}

export async function deleteCharacter(id: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const before = db.characters.length;
    db.characters = db.characters.filter((c) => c.id !== id);
    if (db.characters.length === before) return false;
    await writeDb(db);
    return true;
  });
}


/**
 * The user-owned facts that define one character reference render.
 *
 * ## What is in, and what is deliberately out
 *
 * IN: id, name, description, config, and the view being rendered. These are the
 * SEMANTIC source — everything a producer authored that decides what the image
 * should be. Two Runs agreeing on this snapshot asked for the same thing.
 *
 * OUT, and each for a reason:
 *   - `image`, `views`, `pending`, `promptId` — render OUTPUT and in-flight
 *     state. Including any of them makes the snapshot change every time a render
 *     lands, so a re-render of the same character would never match its own
 *     source and adoption could never prove it was still current.
 *   - `updatedAt` — a clock, not a fact. It moves when anything on the record
 *     moves, including a rename of an unrelated look.
 *   - `sourceArtifact` — the identity binding. It is what LATER renders verify
 *     AGAINST; folding it in here would mean the first reference's source
 *     depended on a source that does not exist yet.
 *
 * ## Why stableJsonSha256 rather than a hand-ordered hash
 *
 * Key order must not change the identity. The item lane hashes a fixed-order
 * string, which is correct only for as long as nobody reorders the literal;
 * `stableJsonSha256` canonicalises first, which is the same helper the location
 * lane and every LTX digest use.
 */
export interface CharacterReferenceSourceSnapshot {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly config: CharacterConfig | null;
  readonly view: CharacterReferenceRecipeView;
}

export function characterReferenceSourceSnapshot(
  character: Pick<Character, "id" | "name" | "description" | "config">,
  view: CharacterReferenceRecipeView,
): CharacterReferenceSourceSnapshot {
  return Object.freeze({
    id: character.id,
    name: character.name,
    description: character.description,
    config: character.config ? Object.freeze(structuredClone(character.config)) : null,
    view,
  });
}

/** Content identity for the exact reference source, independent of key order. */
export function characterReferenceSourceSha256(
  snapshot: CharacterReferenceSourceSnapshot,
): string {
  return stableJsonSha256(snapshot);
}


function assertReferenceRunId(runId: string): void {
  if (typeof runId !== "string" || runId.trim().length === 0) {
    throw new Error("Character reference Run id must be a non-empty string.");
  }
}

function assertReferenceSourceSha256(sourceSha256: string): void {
  if (!/^[a-f0-9]{64}$/.test(sourceSha256)) {
    throw new Error(
      "Character reference source SHA-256 must be 64 lowercase hexadecimal characters.",
    );
  }
}

export interface CharacterReferenceClaimResult {
  readonly outcome: "claimed" | "already-owned" | "busy" | "diverged" | "missing";
  readonly character: Character | null;
}

/**
 * Claim one view for a durable Run, by compare-and-swap on the source.
 *
 * PER VIEW, NOT PER CHARACTER — the one real difference from the item and
 * location lanes. Those carry a single `promptId`, so a claim is a whole-record
 * lock. A character legitimately renders four references at once, and the
 * existing `pending[]` array already models that; locking the record would make
 * the pack impossible to generate.
 *
 * `diverged` is what makes this a compare-and-swap rather than a lock: if the
 * producer edited the description between admission and claim, the Run was
 * compiled for text that no longer exists, and a render that landed anyway would
 * carry a receipt describing a source the character no longer has.
 *
 * `already-owned` exists so a retry is idempotent rather than a conflict — the
 * same Run re-claiming its own view is success, not `busy`.
 */
export async function claimCharacterReferenceRender(
  id: string,
  view: CharacterReferenceRecipeView,
  runId: string,
  expectedSourceSha256: string,
): Promise<CharacterReferenceClaimResult> {
  assertReferenceRunId(runId);
  assertReferenceSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    const character = db.characters.find((candidate) => candidate.id === id) ?? null;
    if (!character) return { outcome: "missing", character };

    const pending = character.pending ?? [];
    const held = pending.find((entry) => entry.view === view) ?? null;
    if (held && held.promptId !== runId) return { outcome: "busy", character };

    const observed = characterReferenceSourceSha256(
      characterReferenceSourceSnapshot(character, view),
    );
    if (observed !== expectedSourceSha256) return { outcome: "diverged", character };

    if (held) return { outcome: "already-owned", character };

    character.pending = [...pending, { view, promptId: runId }];
    character.lastRenderRunId = runId;
    character.renderError = null;
    character.updatedAt = now();
    await writeDb(db);
    return { outcome: "claimed", character };
  });
}

export interface CharacterReferenceFailureResult {
  readonly outcome: "failed" | "already-failed" | "stale" | "missing";
  readonly character: Character | null;
}

/**
 * Release one view's claim after a Run failed.
 *
 * `stale` is the important outcome and it is deliberately NOT treated as
 * success: it means this Run holds no view, so reporting a release would claim
 * something that did not happen. The adapter's `fail` member must prove it released the exact Run
 * token rather than accepting `stale`, because "somebody else owns it" and "we
 * released it" are different facts and conflating them loses a claim.
 */
export async function failCharacterReferenceRender(
  id: string,
  runId: string,
  error: string,
  assertLive?: () => void,
): Promise<CharacterReferenceFailureResult> {
  assertReferenceRunId(runId);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const character = db.characters.find((candidate) => candidate.id === id) ?? null;
    if (!character) return { outcome: "missing", character };

    // Find the view BY RUN ID rather than being told it. A Run holds at most one
    // view, and a failure can arrive before its payload ever parsed — so the
    // caller may have no view to pass. Looking it up here makes the release work
    // in exactly the case it is most needed.
    const pending = character.pending ?? [];
    const held = pending.find((entry) => entry.promptId === runId) ?? null;
    if (!held) {
      // Already released. Idempotent so a retry after a crash is not an error.
      return character.lastRenderRunId === runId && character.renderError !== null
        ? { outcome: "already-failed", character }
        : { outcome: "stale", character };
    }

    character.pending = pending.filter((entry) => entry.promptId !== runId);
    character.renderError = error;
    character.updatedAt = now();
    await writeDb(db);
    return { outcome: "failed", character };
  });
}

export interface CharacterReferenceAdoptionResult {
  readonly outcome: "adopted" | "already-adopted" | "stale" | "diverged" | "missing";
  readonly character: Character | null;
  /** True when this adoption also bound the character's identity source. */
  readonly boundIdentitySource: boolean;
}

/**
 * Adopt a finished reference render onto the character, by compare-and-swap.
 *
 * ## CAS rather than candidate-review-adopt
 *
 * A generated view lands on the record directly. The alternative — a candidate
 * chain with a review step — drags in a four-table DDL CHECK and a
 * `characterRevision === updatedAt` staleness rule this repo already retreated
 * from once, and it puts a gate in front of the producer for a render they
 * asked for by name. Notes on what worked are OPTIONAL and live beside the take;
 * nothing blocks on them.
 *
 * `diverged` is the guard that makes this safe without a review: if the
 * description changed while the render was in flight, the image on disk answers
 * a question the character no longer asks, and adopting it would bind a
 * reference to text that no longer exists.
 *
 * ## The identity-source carry-across
 *
 * Binding the FIRST headshot as the hash-bound identity source happens here, and
 * it is not a convenience — dropping it re-creates the deadlock of 2026-07-08:
 * no source means no packaged view (every Qwen recipe conditions on the source),
 * and no packaged view means no source. The legacy settlement path did this, so
 * the packaged path must too or promoting the lane breaks character creation.
 *
 * Bounded exactly as it was there: only when no source exists, only for the
 * headshot, and advisory — a failure leaves a settled render the producer can
 * still confirm by hand, and must never fail the adoption.
 */
export async function adoptCharacterReferenceRender(
  id: string,
  view: CharacterReferenceRecipeView,
  runId: string,
  expectedSourceSha256: string,
  image: ComfyRef,
  assertLive?: () => void,
): Promise<CharacterReferenceAdoptionResult> {
  assertReferenceRunId(runId);
  assertReferenceSourceSha256(expectedSourceSha256);
  const settled = await withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const character = db.characters.find((candidate) => candidate.id === id) ?? null;
    if (!character) return { outcome: "missing" as const, character };

    const observed = characterReferenceSourceSha256(
      characterReferenceSourceSnapshot(character, view),
    );
    if (observed !== expectedSourceSha256) {
      return { outcome: "diverged" as const, character };
    }

    const pending = character.pending ?? [];
    const held = pending.find((entry) => entry.view === view) ?? null;
    const stored = character.views?.[view] ?? null;
    if (!held && character.imageRunId === runId && stored) {
      // Idempotent: this exact Run already landed. A retried settlement is not
      // an error, and must not re-time or re-write the record.
      return { outcome: "already-adopted" as const, character };
    }
    if (!held || held.promptId !== runId) {
      return { outcome: "stale" as const, character };
    }

    if (!sameComfyRef(stored, image)) {
      /*
       * EVERY WRITER OF A VIEW SLOT ARCHIVES WHAT IT REPLACES (2026-09-05).
       * The upload path, the reviewed adoption and the restore all append a
       * `versions` row through `archiveReference` before they move the slot;
       * this lane was the one exception, recorded as "NOT fixed here" on
       * 2026-08-23 (2876bb3) and left that way for thirteen days while the
       * confirm dialog on the headshot tile promised "The current photograph
       * is kept in version history". A z-image render over the bound identity
       * photograph, or over a reviewed Qwen view, dropped the old bytes with
       * no row for `restoreManagedCharacterReference` to find: the file
       * survived on disk and the studio could not show it or put it back.
       *
       * The archive carries the OLD provenance, exactly as the upload path
       * does at :840-846, and is appended BEFORE the clear below so the row
       * describes the bytes it preserves. A first render onto an empty slot
       * still appends nothing (`archiveReference` returns null for an absent
       * ref), and a byte-identical re-adopt never reaches this branch.
       *
       * Then the clear: the managed provenance describes the bytes it was
       * adopted WITH and cannot outlive them; the reference pack and the
       * side-profile workbench read `character.viewProvenance?.[view]` straight
       * off the record and would show a reviewer and an adoption time for an
       * image that is no longer there.
       *
       * Not hashed: `characterReferenceSourceSnapshot` covers id, name,
       * description, config and view. Neither `versions` nor provenance is in
       * the digest, so this changes no receipt.
       */
      appendArchive(
        character,
        await archiveReference(view, stored, "render", {
          provenance: character.viewProvenance?.[view],
        }),
      );
      setManagedReferenceProvenance(character, view, null);
    }
    character.views = { ...(character.views ?? {}), [view]: image };
    character.pending = pending.filter((entry) => entry.view !== view);
    character.imageRunId = runId;
    character.renderError = null;
    // The legacy display projection mirrors the headshot, which is what the
    // library card and every downstream "does this character have an image"
    // check read.
    if (view === "headshot") character.image = image;
    character.updatedAt = now();
    await writeDb(db);
    return { outcome: "adopted" as const, character };
  });

  if (settled.outcome !== "adopted" || !settled.character) {
    return { ...settled, boundIdentitySource: false };
  }

  // Advisory, and outside the lock: binding reads and writes the store itself.
  if (view === "headshot" && !settled.character.sourceArtifact) {
    try {
      const bound = await selectCharacterSourceArtifact(settled.character.id, {
        view: "headshot",
        expectedRef: image,
        expectedSourceSha256: null,
      });
      if (bound) return { outcome: "adopted", character: bound, boundIdentitySource: true };
    } catch {
      // A settled render with no source is still usable — the producer can
      // confirm it by hand. This must never fail the adoption.
    }
  }
  return { ...settled, boundIdentitySource: false };
}

export type { Character, CharacterLook, ComfyRef };
