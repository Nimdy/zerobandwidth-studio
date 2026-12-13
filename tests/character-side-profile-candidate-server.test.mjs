import { createHash, randomUUID } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "character-side-server-"));
const dataDir = path.join(sandbox, "data");
const inputDir = path.join(sandbox, "comfy-input");
const outputDir = path.join(sandbox, "comfy-output");
const charactersFile = path.join(dataDir, "characters.json");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");

await Promise.all([
  fs.mkdir(dataDir, { recursive: true }),
  fs.mkdir(inputDir, { recursive: true }),
  fs.mkdir(outputDir, { recursive: true }),
]);

const service = await import("@/lib/projects/character-side-profile-candidate-server");
const candidateRecord = await import(
  "@/lib/projects/character-side-profile-candidate-record"
);
const candidateStore = await import(
  "@/lib/projects/character-side-profile-candidate-store"
);
const {
  characterSideProfileAcceptanceProof,
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT,
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256,
} = await import("@/lib/projects/character-side-profile-candidate");
// Registry 13 (2026-09-05) put Side v6 on the single-reference package, and
// registry 14 (same day) kept Side v7 there. Registry 15 (same day again)
// declares a canvas on every live Recipe, and a canvas needs the
// PROJECT-KEYFRAME fork (an EmptySD3LatentImage at 1216x1632, the same
// conditioning and sampler path, the same model manifest), so the live Side
// runs on that package now. The package pins below are DERIVED from the
// adapter over the live Recipe, and the package id is asserted against the
// fork's own constant, never a retyped id.
const qwen = await import("@/lib/comfy/qwen-image-edit-2511-official-full");
const fork = await import("@/lib/comfy/qwen-image-edit-2511-project-keyframe");
// Registry 14: the Side no longer refuses a body-sourced character, so the
// guard this file proves fires is the portrait Recipes' (PORTRAIT_SOURCE_RULE,
// headshot or front). The refusal loop drives the generic issue path with
// those definitions and reads their words; the Back rides the same generic
// path to show the turn rule holds on both turns, and since registry 16
// (2026-09-06) so does the Full Body, which re-draws from the adopted body.
const managed = await import(
  "@/lib/projects/character-managed-reference-candidate-server"
);
const recipes = await import("@/lib/projects/character-managed-reference-recipe");
const { cockpitDb } = await import("@/lib/server/sqlite");
const db = cockpitDb();

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  delete process.env.COCKPIT_DB_PATH;
  await fs.rm(sandbox, { recursive: true, force: true });
});

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function writeArtifact(ref, bytes) {
  const root = ref.type === "input" ? inputDir : outputDir;
  const file = path.join(root, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return {
    sha256: digest(bytes),
    byteLength: bytes.byteLength,
    file,
  };
}

async function seedCharacter(options = {}) {
  const id = options.id ?? `actor-${randomUUID()}`;
  const sourceRef = {
    filename: `upload-${id}.png`,
    subfolder: `character-library/${id}`,
    type: "output",
  };
  const sourceBytes = Buffer.from(`front source bytes for ${id}`);
  const sourceIdentity = await writeArtifact(sourceRef, sourceBytes);
  const bodyRef = {
    filename: `full-body-${id}.png`,
    subfolder: `character-library/${id}`,
    type: "output",
  };
  const bodyIdentity = await writeArtifact(
    bodyRef,
    Buffer.from(`full body source bytes for ${id}`),
  );
  let sideRef = null;
  let sideIdentity = null;
  if (options.withSide) {
    sideRef = {
      filename: `side-${id}.png`,
      subfolder: `character-library/${id}`,
      type: "output",
    };
    sideIdentity = await writeArtifact(
      sideRef,
      Buffer.from(`current side bytes for ${id}`),
    );
  }
  const selectedView = options.selectedView ?? "front";
  // A body-sourced character (registry 14) selects the Full Body's own bytes,
  // so the candidate it issues is bound to THAT picture; a "body" label on
  // the front file would be a fixture the library cannot tell from the truth.
  const selectedRef = selectedView === "body" ? bodyRef : sourceRef;
  const selectedIdentity = selectedView === "body" ? bodyIdentity : sourceIdentity;
  const sourceArtifact = options.noSource ? undefined : {
    ref: selectedRef,
    artifactId: `sha256:${selectedIdentity.sha256}`,
    artifactSha256: selectedIdentity.sha256,
    byteLength: selectedIdentity.byteLength,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: selectedView },
    selectedAt: "2026-07-14T14:00:00.000Z",
  };
  const character = {
    id,
    name: "Evidence Actor",
    description: "Exact selected character source",
    image: sourceArtifact?.ref ?? null,
    sourceArtifact,
    views: {
      front: sourceRef,
      body: bodyRef,
      ...(sideRef ? { side: sideRef } : {}),
    },
    promptId: null,
    createdAt: "2026-07-14T14:00:00.000Z",
    updatedAt: "2026-07-14T14:00:00.000Z",
  };
  await fs.writeFile(
    charactersFile,
    JSON.stringify({ characters: [character] }, null, 2),
    "utf8",
  );
  return {
    character,
    sourceRef,
    sourceIdentity,
    bodyRef,
    bodyIdentity,
    sideRef,
    sideIdentity,
    charactersBytes: await fs.readFile(charactersFile),
  };
}

async function inventory(root) {
  const found = [];
  async function visit(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else found.push(path.relative(root, absolute));
    }
  }
  await visit(root);
  return found.sort();
}

function rowCount(table, where = "", value) {
  const statement = db.prepare(
    `SELECT count(*) AS n FROM ${table}${where ? ` WHERE ${where}` : ""}`,
  );
  return (value === undefined ? statement.get() : statement.get(value)).n;
}

test("issue and accept append evidence only while Qwen execution is sovereign", async () => {
  const seeded = await seedCharacter({ withSide: true });
  const inputBefore = await inventory(inputDir);
  const outputBefore = await inventory(outputDir);
  const jobCountBefore = rowCount("cockpit_jobs");
  const receiptCountBefore = rowCount("generation_receipt_events");
  const runInputCountBefore = rowCount("workflow_package_run_inputs");

  const issued = await service.issueCharacterSideProfileCandidate(
    seeded.character.id,
  );
  assert.equal(issued.outcome, "issued");
  assert.equal(issued.state, "candidate");
  // Registry 12 (2026-09-05) moved the two intent pins below, and registry 13
  // (same day) kept them: Side v6 composes exactly as v4 did. The candidate
  // binds the Recipe's exact text, then the lead, then the fixture's own
  // description ("Exact selected character source"), and hashes THAT composed
  // prompt, so the intent carries four keys (exactPrompt, exactPromptSha256,
  // seed, subjectDescription). The Recipe's own exactPromptSha256 is the
  // execution lane's hash, asserted further down; it does not equal the
  // intent's, and this test says so. The lead is pinned verbatim on purpose,
  // and the digest is this file's own sha256 of the string it built, never
  // the library's. What registry 13 DID move is the shape: Side v6 is
  // single-input (the Full Body no longer rides as Image 2, because a
  // front-facing Image 2 made Qwen copy its pose), so the candidate below
  // carries no supportingArtifacts key and fifteen top-level keys. Registry
  // 14 (same day again) moved only the version pin, 6 to 7, and the source
  // rule (the adopted Full Body may be the selected source; the body-sourced
  // test below). Registry 15 (same day, third time) moved the version pin
  // again, 7 to 8, and the PACKAGE: the Side declares a 1216x1632 canvas, so
  // its evidence is the project-keyframe fork's (asserted below by the
  // fork's own id, and byte for byte against the adapter's answer for the
  // live Recipe), no longer official-full's. The words, the hash, the seed
  // and the shape are still Side v6's, so every other pin here stands.
  const composedPrompt =
    `${CHARACTER_SIDE_PROFILE_FIXED_PROMPT} The subject, in the artist's words: ${seeded.character.description}`;
  assert.equal(issued.candidate.intent.exactPrompt, composedPrompt);
  assert.equal(issued.candidate.intent.exactPromptSha256, digest(composedPrompt));
  assert.notEqual(issued.candidate.intent.exactPromptSha256, CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256);
  assert.equal(issued.candidate.intent.subjectDescription, "Exact selected character source");
  assert.equal(issued.candidate.intent.seed, 424242);
  assert.equal(issued.candidate.recipe.version, "8");
  assert.equal(Object.hasOwn(issued.candidate, "supportingArtifacts"), false);
  assert.equal(Object.keys(issued.candidate).length, 15);
  assert.equal(issued.candidate.sourceArtifact.selectedFrom.view, "front");
  assert.equal(issued.candidate.targetSlot.state, "present");
  assert.equal(issued.candidate.targetSlot.artifactSha256, seeded.sideIdentity.sha256);
  assert.equal(issued.candidate.package.operationalStatusAtIssue, "sovereign");
  // Registry 15: the live Side carries a canvas, so it runs on the
  // project-keyframe fork. The id is a real pin (the fork's constant, and NOT
  // official-full's), and the rest of the evidence is whatever the adapter
  // answers for the live Recipe, so a Recipe moved to another package moves
  // this block without a retyped hash.
  const livePackage = qwen.qwenImageEdit2511ManagedReferencePackage(
    recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  );
  assert.deepEqual(recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.canvas, { width: 1216, height: 1632 });
  assert.equal(issued.candidate.package.artifactId, fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.notEqual(issued.candidate.package.artifactId, qwen.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  // The fork loads the same weights as official-full: its manifest is
  // byte-identical, and that is why a canvas costs no new model.
  assert.equal(livePackage.modelManifestSha256, qwen.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256);
  assert.deepEqual(issued.candidate.package, {
    artifactId: livePackage.packageId,
    revisionId: livePackage.packageRevision,
    rawSourceSha256: livePackage.rawSourceSha256,
    sourceGraphSha256: livePackage.sourceGraphSha256,
    modelManifestSha256: livePackage.modelManifestSha256,
    operationalStatusAtIssue: "sovereign",
  });
  assert.equal(issued.execution.operationalStatus, "sovereign");
  assert.equal(issued.execution.available, true);
  // The lane reports the Recipe's own prompt hash; since registry 12 the
  // intent's composed hash (above) is a different value.
  assert.equal(issued.execution.exactPromptSha256, CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256);
  assert.equal(issued.acceptance, null);

  assert.deepEqual(await fs.readFile(charactersFile), seeded.charactersBytes);
  assert.deepEqual(await inventory(inputDir), inputBefore);
  assert.deepEqual(await inventory(outputDir), outputBefore);
  assert.equal(rowCount("cockpit_jobs"), jobCountBefore);
  assert.equal(rowCount("generation_receipt_events"), receiptCountBefore);
  assert.equal(rowCount("workflow_package_run_inputs"), runInputCountBefore);

  const proof = characterSideProfileAcceptanceProof(issued.candidate);
  assert.equal(JSON.stringify(proof).includes(CHARACTER_SIDE_PROFILE_FIXED_PROMPT), false);
  assert.equal(JSON.stringify(proof).includes(seeded.character.description), false);
  const accepted = await service.acceptCharacterSideProfileCandidate(
    seeded.character.id,
    proof,
  );
  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.state, "accepted");
  assert.equal(accepted.acceptance.kind, "producer-input-acceptance");
  assert.equal(Object.hasOwn(accepted.acceptance, "exactPrompt"), false);

  const replay = await service.acceptCharacterSideProfileCandidate(
    seeded.character.id,
    proof,
  );
  assert.equal(replay.outcome, "already-accepted");
  assert.equal(replay.acceptance.id, accepted.acceptance.id);
  assert.equal(
    rowCount(
      "character_reference_candidate_acceptances",
      "candidate_id = ?",
      issued.candidate.id,
    ),
    1,
  );
  assert.deepEqual(await fs.readFile(charactersFile), seeded.charactersBytes);
  assert.deepEqual(await inventory(inputDir), inputBefore);
  assert.deepEqual(await inventory(outputDir), outputBefore);
  assert.equal(rowCount("cockpit_jobs"), jobCountBefore);
  assert.equal(rowCount("generation_receipt_events"), receiptCountBefore);
  assert.equal(rowCount("workflow_package_run_inputs"), runInputCountBefore);

  const storedJson = db.prepare(
    "SELECT acceptance_json AS json FROM character_reference_candidate_acceptances WHERE candidate_id = ?",
  ).get(issued.candidate.id).json;
  assert.equal(storedJson.includes(CHARACTER_SIDE_PROFILE_FIXED_PROMPT), false);
  assert.equal(storedJson.includes(seeded.character.description), false);
  assert.equal(Object.hasOwn(JSON.parse(storedJson), "exactPrompt"), false);
});

test("issue requires explicit Source authority, takes the adopted Full Body for a turn and a re-draw, and never falls back to UNREVIEWED inventory", async () => {
  const unselected = await seedCharacter({ noSource: true });
  const unselectedBefore = rowCount(
    "character_reference_candidates",
    "character_id = ?",
    unselected.character.id,
  );
  await assert.rejects(
    service.issueCharacterSideProfileCandidate(unselected.character.id),
    (error) => error.code === "ineligible-source" && error.status === 409,
  );
  assert.equal(
    rowCount(
      "character_reference_candidates",
      "character_id = ?",
      unselected.character.id,
    ),
    unselectedBefore,
  );
  assert.deepEqual(await fs.readFile(charactersFile), unselected.charactersBytes);

  // Registry 14 (2026-09-05): until registry 13 the body-sourced character
  // sat beside the sourceless one in this loop as a second 409. That pin
  // moved with the Side's source rule (TURN_SOURCE_RULE: body, headshot or
  // front). From a headshot alone the single-input Side invented the body in
  // its own style (run a096479a); the adopted Full Body is the picture that
  // has the look, so the artist may select it and the Side turns THAT
  // picture. The candidate issues under Side v8 (registry 15 bumped the
  // version for the canvas; the rule is v7's), names the body as the view
  // it was selected from, binds the Full Body's own bytes, lands one row,
  // and accepts, so the record, the store and the sandbox trigger have each
  // read a body-sourced Side and let it through. The library is not written.
  const seeded = await seedCharacter({ selectedView: "body" });
  const before = rowCount(
    "character_reference_candidates",
    "character_id = ?",
    seeded.character.id,
  );
  const issued = await service.issueCharacterSideProfileCandidate(
    seeded.character.id,
  );
  assert.equal(issued.outcome, "issued");
  assert.equal(issued.state, "candidate");
  assert.equal(issued.candidate.recipe.version, "8");
  assert.equal(issued.candidate.sourceArtifact.selectedFrom.view, "body");
  assert.equal(issued.candidate.sourceArtifact.artifactSha256, seeded.bodyIdentity.sha256);
  assert.deepEqual(issued.candidate.sourceArtifact.ref, seeded.bodyRef);
  assert.equal(
    rowCount(
      "character_reference_candidates",
      "character_id = ?",
      seeded.character.id,
    ),
    before + 1,
  );
  const accepted = await service.acceptCharacterSideProfileCandidate(
    seeded.character.id,
    characterSideProfileAcceptanceProof(issued.candidate),
  );
  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.state, "accepted");
  assert.deepEqual(await fs.readFile(charactersFile), seeded.charactersBytes);

  // The Back is the other turn and rides the same rule: v9 (registry 15;
  // the rule is v8's), body-sourced, one more row, through the generic path
  // this file otherwise never uses.
  const back = await managed.issueCharacterManagedReferenceCandidate(
    recipes.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    seeded.character.id,
  );
  assert.equal(back.outcome, "issued");
  assert.equal(back.candidate.recipe.version, "9");
  assert.equal(back.candidate.sourceArtifact.selectedFrom.view, "body");
  assert.equal(
    rowCount(
      "character_reference_candidates",
      "character_id = ?",
      seeded.character.id,
    ),
    before + 2,
  );

  // Registry 16 (2026-09-06): the Full Body v7 re-draws from the adopted
  // Full Body under the turns' rule, so the same body-sourced character
  // issues a Full Body candidate through the generic path: the body is its
  // Image 1 and the slot it targets holds the same bytes. One more row.
  assert.deepEqual(
    recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.sourceRule.allowedManagedViews,
    ["body", "headshot", "front"],
  );
  const redrawn = await managed.issueCharacterManagedReferenceCandidate(
    recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    seeded.character.id,
  );
  assert.equal(redrawn.outcome, "issued");
  assert.equal(redrawn.candidate.recipe.version, "7");
  assert.equal(redrawn.candidate.targetView, "body");
  assert.equal(redrawn.candidate.sourceArtifact.selectedFrom.view, "body");
  assert.equal(redrawn.candidate.sourceArtifact.artifactSha256, seeded.bodyIdentity.sha256);
  assert.equal(redrawn.candidate.targetSlot.state, "present");
  assert.equal(redrawn.candidate.targetSlot.artifactSha256, seeded.bodyIdentity.sha256);
  assert.equal(
    rowCount(
      "character_reference_candidates",
      "character_id = ?",
      seeded.character.id,
    ),
    before + 3,
  );

  // The guard is still proven to fire: the portrait Recipes keep
  // PORTRAIT_SOURCE_RULE, so the same body-sourced character asked for a
  // ¾ Left or a ¾ Right candidate is refused in words, and no row lands.
  for (const definition of [
    recipes.CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
    recipes.CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  ]) {
    assert.deepEqual(definition.sourceRule.allowedManagedViews, ["headshot", "front"], definition.recipe.id);
    await assert.rejects(
      managed.issueCharacterManagedReferenceCandidate(definition, seeded.character.id),
      (error) =>
        error.code === "ineligible-source"
        && error.status === 409
        && /requires a selected Headshot or Front Source Artifact/.test(error.message),
      definition.recipe.id,
    );
  }
  assert.equal(
    rowCount(
      "character_reference_candidates",
      "character_id = ?",
      seeded.character.id,
    ),
    before + 3,
  );
  assert.deepEqual(await fs.readFile(charactersFile), seeded.charactersBytes);
});

test("acceptance fails closed when Source, Side, or Character evidence drifts, and ignores an unreviewed Full Body", async () => {
  // Registry 13 (2026-09-05): Side v6 is single-input, and Side v7 (registry
  // 14, same day) and Side v8 (registry 15, same day) keep that shape; a
  // canvas rides only on the single-reference fork. Until v5 the managed
  // Full Body rode as Image 2 (the wardrobe-image supporting artifact) and
  // its byte drift was a 409 in this loop. That pin moved with the version:
  // a front-facing Image 2 made Qwen copy its pose, so v6 carries the
  // selected Source Artifact and nothing of the Full Body. The fixture still
  // seeds a Full Body and still drifts it, and now asserts the OPPOSITE for
  // that one case: the candidate has no supporting artifact, acceptance goes
  // through, and the post-commit recheck does not read the Full Body either.
  // The three drifts the candidate does carry still fail closed.
  for (const drift of ["source-bytes", "body-bytes", "side-bytes", "revision"]) {
    const seeded = await seedCharacter({ withSide: true });
    const issued = await service.issueCharacterSideProfileCandidate(
      seeded.character.id,
    );
    const proof = characterSideProfileAcceptanceProof(issued.candidate);
    if (drift === "body-bytes") {
      await fs.writeFile(
        path.join(outputDir, seeded.bodyRef.subfolder, seeded.bodyRef.filename),
        Buffer.from("changed full body bytes"),
      );
      assert.equal(Object.hasOwn(issued.candidate, "supportingArtifacts"), false, drift);
      const accepted = await service.acceptCharacterSideProfileCandidate(
        seeded.character.id,
        proof,
      );
      assert.equal(accepted.outcome, "accepted", drift);
      assert.equal(accepted.state, "accepted", drift);
      assert.equal(accepted.reason, null, drift);
      assert.equal(
        rowCount(
          "character_reference_candidate_acceptances",
          "candidate_id = ?",
          issued.candidate.id,
        ),
        1,
        drift,
      );
      continue;
    }
    if (drift === "source-bytes") {
      await fs.writeFile(
        path.join(outputDir, seeded.sourceRef.subfolder, seeded.sourceRef.filename),
        Buffer.from("changed source bytes"),
      );
    } else if (drift === "side-bytes") {
      await fs.writeFile(
        path.join(outputDir, seeded.sideRef.subfolder, seeded.sideRef.filename),
        Buffer.from("changed side bytes"),
      );
    } else {
      const json = JSON.parse(await fs.readFile(charactersFile, "utf8"));
      json.characters[0].updatedAt = "2026-07-14T14:30:00.000Z";
      await fs.writeFile(charactersFile, JSON.stringify(json, null, 2), "utf8");
    }
    await assert.rejects(
      service.acceptCharacterSideProfileCandidate(
        seeded.character.id,
        proof,
      ),
      (error) => error.status === 409,
      drift,
    );
    assert.equal(
      rowCount(
        "character_reference_candidate_acceptances",
        "candidate_id = ?",
        issued.candidate.id,
      ),
      0,
      drift,
    );
  }
});

test("superseded and altered valid-shape proofs cannot be accepted", async () => {
  const seeded = await seedCharacter();
  const first = await service.issueCharacterSideProfileCandidate(seeded.character.id);
  const second = await service.issueCharacterSideProfileCandidate(seeded.character.id);
  await assert.rejects(
    service.acceptCharacterSideProfileCandidate(
      seeded.character.id,
      characterSideProfileAcceptanceProof(first.candidate),
    ),
    (error) => error.code === "candidate-conflict" && error.status === 409,
  );
  const altered = {
    ...characterSideProfileAcceptanceProof(second.candidate),
    intentSha256: "f".repeat(64),
  };
  await assert.rejects(
    service.acceptCharacterSideProfileCandidate(seeded.character.id, altered),
    (error) => error.code === "candidate-conflict" && error.status === 409,
  );
  await assert.rejects(
    service.acceptCharacterSideProfileCandidate(seeded.character.id, {
      ...characterSideProfileAcceptanceProof(second.candidate),
      prompt: "smuggled direct-service prompt",
    }),
    (error) => error.code === "candidate-conflict" && error.status === 409,
  );
});

test("acceptance rechecks latest evidence inside its atomic commit", async () => {
  const seeded = await seedCharacter();
  const first = await service.issueCharacterSideProfileCandidate(seeded.character.id);
  let supersedingCandidate = null;

  await assert.rejects(
    service.acceptCharacterSideProfileCandidate(
      seeded.character.id,
      characterSideProfileAcceptanceProof(first.candidate),
      {
        commitAcceptance(acceptance) {
          supersedingCandidate = candidateRecord.createCharacterSideProfileCandidate({
            characterId: first.candidate.characterId,
            characterRevision: first.candidate.characterRevision,
            sourceArtifact: first.candidate.sourceArtifact,
            // Side v8 is single-input (registry 13 made it so, registries 14
            // and 15 kept it): there is no supporting artifact to carry
            // forward, and the record refuses a wardrobe one.
            targetSlot: first.candidate.targetSlot,
            packageEvidence: first.candidate.package,
          });
          candidateStore.insertCharacterSideProfileCandidate(
            supersedingCandidate,
          );
          return candidateStore.commitCharacterSideProfileAcceptance(acceptance);
        },
      },
    ),
    (error) => error.code === "candidate-conflict" && error.status === 409,
  );
  assert.ok(supersedingCandidate);
  assert.equal(
    candidateStore.latestCharacterSideProfileCandidate(seeded.character.id).id,
    supersedingCandidate.id,
  );
  assert.equal(
    rowCount(
      "character_reference_candidate_acceptances",
      "candidate_id = ?",
      first.candidate.id,
    ),
    0,
  );
});

test("acceptance response stays bound to its commit when a newer candidate follows", async () => {
  const seeded = await seedCharacter();
  const first = await service.issueCharacterSideProfileCandidate(seeded.character.id);
  let second = null;

  const accepted = await service.acceptCharacterSideProfileCandidate(
    seeded.character.id,
    characterSideProfileAcceptanceProof(first.candidate),
    {
      commitAcceptance(acceptance) {
        const committed = candidateStore.commitCharacterSideProfileAcceptance(
          acceptance,
        );
        second = candidateRecord.createCharacterSideProfileCandidate({
          characterId: first.candidate.characterId,
          characterRevision: first.candidate.characterRevision,
          sourceArtifact: first.candidate.sourceArtifact,
          targetSlot: first.candidate.targetSlot,
          packageEvidence: first.candidate.package,
        });
        candidateStore.insertCharacterSideProfileCandidate(second);
        return committed;
      },
    },
  );

  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.state, "accepted");
  assert.equal(accepted.candidate.id, first.candidate.id);
  assert.equal(accepted.acceptance.candidateId, first.candidate.id);
  const current = await service.projectCharacterSideProfileCandidate(
    seeded.character.id,
  );
  assert.equal(current.candidate.id, second.id);
  assert.equal(current.state, "candidate");
  assert.equal(current.acceptance, null);
});

test("acceptance response reports committed evidence stale after immediate byte drift", async () => {
  const seeded = await seedCharacter();
  const first = await service.issueCharacterSideProfileCandidate(seeded.character.id);
  const sourcePath = path.join(
    outputDir,
    seeded.sourceRef.subfolder,
    seeded.sourceRef.filename,
  );

  const accepted = await service.acceptCharacterSideProfileCandidate(
    seeded.character.id,
    characterSideProfileAcceptanceProof(first.candidate),
    {
      commitAcceptance(acceptance) {
        const committed = candidateStore.commitCharacterSideProfileAcceptance(
          acceptance,
        );
        fsSync.writeFileSync(sourcePath, Buffer.from("drift after commit"));
        return committed;
      },
    },
  );

  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.state, "stale");
  assert.match(accepted.reason, /Source|no longer matches/i);
  assert.equal(accepted.candidate.id, first.candidate.id);
  assert.equal(accepted.acceptance.candidateId, first.candidate.id);
});

test("GET projection is read-only and reports stale evidence without reconciling it", async () => {
  const seeded = await seedCharacter();
  const issued = await service.issueCharacterSideProfileCandidate(seeded.character.id);
  const before = await fs.readFile(charactersFile);
  const sourcePath = path.join(
    outputDir,
    seeded.sourceRef.subfolder,
    seeded.sourceRef.filename,
  );
  await fs.writeFile(sourcePath, Buffer.from("projection drift"));

  const projection = await service.projectCharacterSideProfileCandidate(
    seeded.character.id,
  );
  assert.equal(projection.state, "stale");
  assert.equal(projection.candidate.id, issued.candidate.id);
  assert.equal(projection.acceptance, null);
  assert.match(projection.reason, /Source Artifact/i);
  assert.deepEqual(await fs.readFile(charactersFile), before);
  assert.equal(
    rowCount(
      "character_reference_candidate_acceptances",
      "candidate_id = ?",
      issued.candidate.id,
    ),
    0,
  );
});
