import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

import {
  addShot,
  createCharacter,
  getCharacter,
} from "@/lib/projects/character-store";
import {
  listCharacterManagedReferenceEvidenceFromDb,
  retireCharacterSource,
  setRetiredCharacterShotTraining,
} from "@/lib/projects/legacy-character-retirement-server";

test("retired training curation rejects train:true without mutating the shot", async () => {
  const character = await createCharacter({
    name: "Training retirement guard",
    description: "fixture",
  });
  const shotId = "historical-shot";
  await addShot(character.id, {
    id: shotId,
    spec: {
      framing: "portrait",
      angle: "front",
      expression: "neutral",
    },
    prompt: "Historical artifact",
    seed: 43,
    image: null,
    promptId: null,
    train: false,
    createdAt: "2026-07-15T12:00:00.000Z",
  });

  const result = await setRetiredCharacterShotTraining({
    characterId: character.id,
    shotId,
    train: true,
  });

  assert.equal(result.outcome, "retired");
  const stored = await getCharacter(character.id);
  assert.equal(stored?.shots?.find((shot) => shot.id === shotId)?.train, false);
});

test("retired training curation permits train:false to clean historical state", async () => {
  const character = await createCharacter({
    name: "Historical training cleanup",
    description: "fixture",
  });
  const shotId = "opted-in-historical-shot";
  await addShot(character.id, {
    id: shotId,
    spec: {
      framing: "portrait",
      angle: "front",
      expression: "neutral",
    },
    prompt: "Historical artifact",
    seed: 44,
    image: null,
    promptId: null,
    train: true,
    createdAt: "2026-07-15T12:00:00.000Z",
  });

  const result = await setRetiredCharacterShotTraining({
    characterId: character.id,
    shotId,
    train: false,
  });

  assert.equal(result.outcome, "updated");
  const stored = await getCharacter(character.id);
  assert.equal(stored?.shots?.find((shot) => shot.id === shotId)?.train, false);
});

test("historical training cleanup reports a missing shot instead of a false success", async () => {
  const character = await createCharacter({
    name: "Missing historical shot",
    description: "fixture",
  });

  const result = await setRetiredCharacterShotTraining({
    characterId: character.id,
    shotId: "not-present",
    train: false,
  });

  assert.equal(result.outcome, "not-found");
});

/*
 * "The Character Shot PATCH boundary fails closed through the retirement
 * service" was retired on 2026-08-23 with `app/api/characters/[id]/shots/
 * [shotId]/route.ts`, its only subject.
 *
 * It asserted the PATCH called `setRetiredCharacterShotTraining` and returned
 * 409 on a retired shot without ever reaching `updateShot`. A real boundary, and
 * a stronger one now holds: there is no Character Shot PATCH at all. The
 * retirement service itself is still covered by the tests above and below.
 */

test("character deletion refuses voice references before any destructive mutation", async () => {
  const mutations = [];
  const result = await retireCharacterSource("voice-bound-character", {
    listProjects: async () => [],
    listVoices: async () => [{ id: "voice-take-1" }],
    listManagedReferenceEvidence: () => [],
    deleteCharacter: async () => {
      mutations.push("record");
      return true;
    },
    deleteCharacterFiles: async () => {
      mutations.push("files");
    },
    sweepSubjectTraining: async () => {
      mutations.push("training");
      return { datasets: 0, weights: 0, loraFiles: 0 };
    },
  });

  assert.deepEqual(result, {
    outcome: "blocked",
    projectIds: [],
    voiceIds: ["voice-take-1"],
    managedReferenceEvidence: [],
  });
  assert.deepEqual(mutations, []);
});

test("a compiled candidate preview does not weld a character to the library", async () => {
  /*
   * ADDED 2026-08-23, from a real trap. A `character_reference_candidates` row
   * is a compiled PREVIEW -- package digest, prompt hash, source snapshot. No
   * GPU ran, no image exists, the producer consented to nothing. It is also not
   * immutable in practice: issuing the same view again APPENDS a row rather than
   * replacing one, and the lane routinely supersedes candidates by projecting
   * "stale" and re-issuing.
   *
   * Treating it as blocking evidence meant previewing a Recipe ONCE made the
   * character permanently undeletable through the API -- via the same control
   * that described itself as evidence-only and promised it queued no GPU work.
   */
  const mutations = [];
  const result = await retireCharacterSource("preview-only-character", {
    listProjects: async () => [],
    listVoices: async () => [],
    listManagedReferenceEvidence: () => [
      { kind: "candidate", count: 2 },
      { kind: "candidate-acceptance", count: 0 },
      { kind: "output-candidate", count: 0 },
      { kind: "reviewed-adoption", count: 0 },
    ],
    deleteCharacter: async () => {
      mutations.push("record");
      return true;
    },
    deleteCharacterFiles: async () => {
      mutations.push("files");
    },
  });

  assert.equal(result.outcome, "deleted", "a preview alone must not block retirement");
  assert.deepEqual(mutations, ["record", "files"]);
});

test("evidence outlives its subject: the character goes, the records and their images stay", async () => {
  /*
   * CHANGED 2026-09-23, owner's call. A reviewed adoption is a human review
   * decision about an image that was produced, and it IS worth keeping — but
   * keeping it never required keeping the SUBJECT. Treating it as a blocker
   * made the library one-way: every character that ever ran a managed
   * reference became permanent, with no archive flag to hide it behind, and
   * the owner was left holding two lab probes literally named "(ignore)".
   *
   * Nothing is destroyed. These tables carry no foreign key to the character
   * (characters live in data/characters.json, not SQLite), so the rows survive
   * exactly as they are.
   *
   * AND THE FILES STAY, which is the half that makes "evidence is retained"
   * true rather than nominal: `deleteCharacterFiles` removes
   * OUTPUT/character-library/<id>, where a produced candidate's images live.
   * Deleting the row while destroying the picture it describes would be the
   * very outcome the old guard existed to prevent.
   */
  const mutations = [];
  const result = await retireCharacterSource("evidence-bound-character", {
    listProjects: async () => [],
    listVoices: async () => [],
    listManagedReferenceEvidence: () => [
      { kind: "candidate", count: 3 },
      { kind: "reviewed-adoption", count: 1 },
    ],
    deleteCharacter: async () => {
      mutations.push("record");
      return true;
    },
    deleteCharacterFiles: async () => {
      mutations.push("files");
    },
    sweepSubjectTraining: async () => {
      mutations.push("training");
      return { datasets: 0, weights: 0, loraFiles: 0 };
    },
  });

  assert.equal(result.outcome, "deleted", "managed-reference evidence must not hold the character");
  assert.deepEqual(mutations, ["record"], "the record goes; the images the evidence describes do NOT");
});

test("a character with only previews behind it takes its files with it", async () => {
  /* A bare `candidate` is a compiled preview — no GPU ran and no image exists —
   * so it points at nothing on disk and must not keep a dead library folder
   * alive. Only the kinds that reference produced bytes protect the files. */
  const mutations = [];
  const result = await retireCharacterSource("preview-only", {
    listProjects: async () => [],
    listVoices: async () => [],
    listManagedReferenceEvidence: () => [
      { kind: "candidate", count: 2 },
      { kind: "candidate-acceptance", count: 1 },
    ],
    deleteCharacter: async () => { mutations.push("record"); return true; },
    deleteCharacterFiles: async () => { mutations.push("files"); },
  });
  assert.equal(result.outcome, "deleted");
  assert.deepEqual(mutations, ["record", "files"]);
});

test("a project or a voice still blocks, because those name something the producer can do", async () => {
  /* The distinction that replaced the old one: a cast assignment and a voice
   * take are TASKS ("remove it, then delete"). Evidence was a wall. */
  const blockedByProject = await retireCharacterSource("cast-character", {
    /* A project references a character through its frozen cast descriptors or a
     * shot's castMemberIds — never a bare `character` field. */
    listProjects: async () => [{ id: "p1", shots: [{ castMemberIds: ["cast-character"] }] }],
    listVoices: async () => [],
    listManagedReferenceEvidence: () => [],
    deleteCharacter: async () => { throw new Error("must not delete"); },
    deleteCharacterFiles: async () => { throw new Error("must not delete files"); },
  });
  assert.equal(blockedByProject.outcome, "blocked");
  assert.deepEqual(blockedByProject.projectIds, ["p1"]);
});

test("managed-reference deletion inspection counts existing immutable SQLite rows", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE character_reference_candidates (character_id TEXT NOT NULL);
      CREATE TABLE character_reference_candidate_acceptances (character_id TEXT NOT NULL);
      INSERT INTO character_reference_candidates (character_id)
      VALUES ('protected-character'), ('another-character');
      INSERT INTO character_reference_candidate_acceptances (character_id)
      VALUES ('protected-character');
    `);

    assert.deepEqual(
      listCharacterManagedReferenceEvidenceFromDb(db, "protected-character"),
      [
        { kind: "candidate", count: 1 },
        { kind: "candidate-acceptance", count: 1 },
      ],
    );
  } finally {
    db.close();
  }
});

test("the Character DELETE boundary delegates all reference checks before cleanup", async () => {
  const route = await readFile(
    new URL("../app/api/characters/[id]/route.ts", import.meta.url),
    "utf8",
  );
  const deletion = sectionFrom(route, "export async function DELETE");

  assert.match(deletion, /await retireCharacterSource\(id\)/);
  assert.match(deletion, /outcome === ["']blocked["'][\s\S]+?status: 409/);
  assert.doesNotMatch(deletion, /\bdeleteCharacter\(/);
  assert.doesNotMatch(deletion, /\bdeleteCharacterFiles\(/);
  assert.doesNotMatch(deletion, /\bsweepSubjectTraining\(/);
});
