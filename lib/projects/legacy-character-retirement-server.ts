import "server-only";

import {
  deleteCharacter,
  updateShot,
} from "@/lib/projects/character-store";
import { deleteCharacterFiles } from "@/lib/comfy/storage";
import { listProjects } from "@/lib/projects/store";
import type { Character } from "@/lib/projects/types";
import { listVoices } from "@/lib/projects/voice-store";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";

/*
 * WHICH MANAGED-REFERENCE ROWS ACTUALLY WELD A CHARACTER IN PLACE.
 *
 * All four are read and reported. Only three of them BLOCK retirement, and the
 * split was made on 2026-08-23 after a bare candidate made a character
 * permanently undeletable through the API.
 *
 * A `character_reference_candidates` row is a COMPILED PREVIEW: package digest,
 * prompt hash, source snapshot. No GPU ran, no image exists, and the producer
 * consented to nothing. It is also not immutable in practice -- issuing the same
 * view again APPENDS another row rather than replacing one (measured: one
 * character in this tree carries five candidates for `body`), and the lane
 * routinely supersedes them, projecting `state: "stale"` and re-issuing. A
 * record that is re-minted on every preview is not the evidence this guard was
 * written to protect.
 *
 * The consequence of treating it as such was a trap: previewing a Recipe ONCE
 * welded the character to the library forever. That is the same control which,
 * until earlier today, described itself as "evidence-only" and promised it
 * queued no GPU work and changed nothing -- a truthful description of a click
 * that silently made the character permanent.
 *
 * NONE OF THEM BLOCKS ANY MORE (owner, 2026-09-23). An acceptance is the
 * producer's byte-exact consent to a prompt, an output candidate is an image
 * produced on the GPU, and a reviewed adoption is a human review decision — all
 * three are worth keeping, and all three were treated as reasons the SUBJECT
 * could never be removed. That does not follow, and it made the library
 * one-way: every character that ever ran a managed reference became permanent,
 * so the owner was left holding two lab probes literally named "(ignore)" with
 * no way to remove them and no archive flag to hide them behind.
 *
 * Nothing is destroyed by letting them go. These tables carry no foreign key to
 * the character (characters live in data/characters.json, not SQLite), so the
 * rows survive the deletion exactly as they are — this file already said so.
 * "Immutable evidence is retained" stays literally true; it stops meaning "and
 * therefore the character is immortal".
 *
 * What DOES still hold a character is something the producer can act on: a
 * project that casts it (remove the assignment) or a voice take it owns (delete
 * the take). Those are tasks. Evidence was a wall.
 *
 * AND THE BYTES THE EVIDENCE POINTS AT ARE KEPT. `deleteCharacterFiles` removes
 * OUTPUT/character-library/<id>, which is where a candidate's images live, so a
 * character carrying evidence keeps its files and every retained record still
 * resolves to a picture. Deleting the row while destroying what the row
 * describes would be exactly the outcome this guard existed to prevent.
 */
const MANAGED_REFERENCE_EVIDENCE_TABLES = Object.freeze([
  Object.freeze({
    name: "character_reference_candidates",
    kind: "candidate",
    blocksRetirement: false,
  }),
  Object.freeze({
    name: "character_reference_candidate_acceptances",
    kind: "candidate-acceptance",
    blocksRetirement: false,
  }),
  Object.freeze({
    name: "character_reference_output_candidates",
    kind: "output-candidate",
    blocksRetirement: false,
  }),
  Object.freeze({
    name: "character_reference_reviewed_adoptions",
    kind: "reviewed-adoption",
    blocksRetirement: false,
  }),
] as const);

/**
 * The evidence kinds whose rows point at BYTES under OUTPUT/character-library/<id>.
 *
 * An output candidate is an image the GPU produced; a reviewed adoption is a
 * human decision about one. Deleting those files would strand the records that
 * describe them. An acceptance is consent to a prompt and a candidate is a
 * compiled preview — neither has a picture behind it.
 */
const EVIDENCE_KINDS_REFERENCING_FILES: readonly string[] = Object.freeze([
  "output-candidate",
  "reviewed-adoption",
]);

/** The evidence kinds that refuse a retirement, as opposed to merely surviving it. */
export const RETIREMENT_BLOCKING_EVIDENCE_KINDS: readonly string[] = Object.freeze(
  MANAGED_REFERENCE_EVIDENCE_TABLES
    .filter(({ blocksRetirement }) => blocksRetirement)
    .map(({ kind }) => kind),
);

export type RetiredCharacterShotTrainingResult = Readonly<
  | { outcome: "retired" }
  | { outcome: "updated"; character: Character }
  | { outcome: "not-found" }
>;

/**
 * The legacy Character Shot training flag is cleanup-only during recovery.
 * Enabling it would create new training intent outside a sovereign Recipe;
 * disabling it is retained so historical opt-ins can be cleared safely.
 */
export async function setRetiredCharacterShotTraining(input: {
  characterId: string;
  shotId: string;
  train: boolean;
}): Promise<RetiredCharacterShotTrainingResult> {
  if (input.train) return Object.freeze({ outcome: "retired" });

  const character = await updateShot(input.characterId, input.shotId, {
    train: false,
  });
  return character?.shots?.some((shot) => shot.id === input.shotId)
    ? Object.freeze({ outcome: "updated", character })
    : Object.freeze({ outcome: "not-found" });
}

export interface CharacterManagedReferenceEvidenceCount {
  kind: string;
  count: number;
}

export interface CharacterManagedReferenceEvidenceReadableDatabase {
  prepare(sql: string): {
    all(...values: unknown[]): unknown[];
    get(...values: unknown[]): unknown;
  };
}

/** Read only the immutable managed-reference tables that exist in this schema. */
export function listCharacterManagedReferenceEvidenceFromDb(
  db: CharacterManagedReferenceEvidenceReadableDatabase,
  characterId: string,
): CharacterManagedReferenceEvidenceCount[] {
  const names = MANAGED_REFERENCE_EVIDENCE_TABLES.map(({ name }) => name);
  const existing = new Set(
    (db.prepare(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name IN (${names.map(() => "?").join(", ")})`,
    ).all(...names) as { name?: unknown }[])
      .map(({ name }) => name)
      .filter((name): name is string => typeof name === "string"),
  );

  return MANAGED_REFERENCE_EVIDENCE_TABLES.flatMap(({ name, kind }) => {
    if (!existing.has(name)) return [];
    const row = db.prepare(
      `SELECT COUNT(*) AS count FROM ${name} WHERE character_id = ?`,
    ).get(characterId) as { count?: unknown } | undefined;
    const count = Number(row?.count ?? 0);
    return Number.isSafeInteger(count) && count > 0 ? [{ kind, count }] : [];
  });
}

/** Pure read: a missing Cockpit database means no managed-reference evidence. */
export function listCharacterManagedReferenceEvidence(
  characterId: string,
): CharacterManagedReferenceEvidenceCount[] {
  return readExistingCockpitDb((db) =>
    listCharacterManagedReferenceEvidenceFromDb(db, characterId)) ?? [];
}

interface CharacterDeletionProjectReference {
  id: string;
  sceneLooks?: Record<string, { characterId: string }>;
  castDescriptors?: Record<string, unknown>;
  shots: { castMemberIds?: string[] }[];
}

export interface CharacterRetirementDependencies {
  listProjects(): Promise<readonly CharacterDeletionProjectReference[]>;
  listVoices(characterId: string): Promise<readonly { id: string }[]>;
  listManagedReferenceEvidence(
    characterId: string,
  ): readonly CharacterManagedReferenceEvidenceCount[];
  deleteCharacter(characterId: string): Promise<boolean>;
  deleteCharacterFiles(characterId: string): Promise<void>;
}

const DEFAULT_CHARACTER_RETIREMENT_DEPENDENCIES: CharacterRetirementDependencies = {
  listProjects,
  listVoices,
  listManagedReferenceEvidence: listCharacterManagedReferenceEvidence,
  deleteCharacter,
  deleteCharacterFiles,
};

export type CharacterRetirementResult = Readonly<
  | {
      outcome: "blocked";
      projectIds: string[];
      voiceIds: string[];
      managedReferenceEvidence: CharacterManagedReferenceEvidenceCount[];
    }
  | { outcome: "not-found" }
  | {
      outcome: "deleted";
      swept: { datasets: number; weights: number; loraFiles: number };
    }
>;

function projectReferencesCharacter(
  project: CharacterDeletionProjectReference,
  characterId: string,
): boolean {
  return Object.values(project.sceneLooks ?? {}).some(
      (snapshot) => snapshot.characterId === characterId,
    )
    || characterId in (project.castDescriptors ?? {})
    || project.shots.some((shot) => shot.castMemberIds?.includes(characterId));
}

/**
 * Delete only an unreferenced legacy Character source. Every durable semantic
 * or evidentiary reference is inspected before the first destructive call.
 */
export async function retireCharacterSource(
  characterId: string,
  dependencies: CharacterRetirementDependencies =
    DEFAULT_CHARACTER_RETIREMENT_DEPENDENCIES,
): Promise<CharacterRetirementResult> {
  const [projects, voices, managedReferenceEvidence] = await Promise.all([
    dependencies.listProjects(),
    dependencies.listVoices(characterId),
    Promise.resolve(dependencies.listManagedReferenceEvidence(characterId)),
  ]);
  const projectIds = projects
    .filter((project) => projectReferencesCharacter(project, characterId))
    .map((project) => project.id);
  const voiceIds = voices.map((voice) => voice.id);
  /*
   * Only the BLOCKING kinds are reported here, so the refusal names what is
   * actually holding the character rather than everything that happens to
   * exist. A retained candidate preview is not a reason and must not read like
   * one.
   */
  const evidence = managedReferenceEvidence.filter(
    ({ count, kind }) => count > 0 && RETIREMENT_BLOCKING_EVIDENCE_KINDS.includes(kind),
  );

  if (projectIds.length > 0 || voiceIds.length > 0 || evidence.length > 0) {
    return Object.freeze({
      outcome: "blocked",
      projectIds,
      voiceIds,
      managedReferenceEvidence: evidence,
    });
  }

  const deleted = await dependencies.deleteCharacter(characterId);
  if (!deleted) return Object.freeze({ outcome: "not-found" });

  /*
   * KEEP THE BYTES THE RETAINED EVIDENCE DESCRIBES.
   *
   * `deleteCharacterFiles` removes OUTPUT/character-library/<id>, which is
   * where a managed-reference candidate's images live. Evidence rows survive a
   * deletion by design, so removing those files would leave every retained
   * record pointing at nothing — destroying the thing the record is evidence
   * OF while claiming to have preserved it. A character that produced no
   * evidence has nothing to strand, so its files still go.
   *
   * Only the kinds that reference a PRODUCED IMAGE hold the files. A bare
   * `candidate` row is a compiled preview — this file's own note says no GPU
   * ran and no image exists — so it describes nothing on disk and must not keep
   * a dead library folder alive.
   */
  const retainsRenderedEvidence = managedReferenceEvidence.some(
    ({ kind, count }) => count > 0 && EVIDENCE_KINDS_REFERENCING_FILES.includes(kind),
  );
  if (!retainsRenderedEvidence) {
    await dependencies.deleteCharacterFiles(characterId).catch(() => undefined);
  }
  /*
   * Nothing to sweep. This called `sweepSubjectTraining`, which deleted the
   * character's training datasets, weights and LoRA files. The whole training
   * stack was deleted on 2026-08-18 with all six of its tables empty, so a
   * retirement can no longer orphan a trained artifact.
   *
   * The shape is preserved rather than dropped from the result: callers read
   * `swept`, and answering with zeros is the truth, where removing the field
   * would be a response-shape change for no gain.
   */
  const swept = { datasets: 0, weights: 0, loraFiles: 0 };
  return Object.freeze({ outcome: "deleted", swept });
}
