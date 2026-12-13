/**
 * The packaged character reference lane, end to end without a GPU.
 *
 * The saga is the part that can strand a Run, so every collaborator is
 * injectable and this exercises the real one against a real SQLite database and
 * a real compiler — only the worker and the catalog's operational status are
 * substituted.
 *
 * What these pin, in order of how expensive the mistake would be:
 *   1. A Run gets a receipt. Before this lane, a character render created no
 *      cockpit_jobs row and generation_receipt_events carries
 *      FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id) — so a receipt was
 *      structurally impossible for the one kind identity is verified against.
 *   2. The CAS refuses a Run compiled against a description that has since
 *      changed, which is what makes direct adoption safe without a review step.
 *   3. Identity binding on adoption is ADVISORY. It hashes real bytes, so it
 *      cannot fire against a fixture — and a missing artifact must never fail the
 *      adoption. The binding itself matters enormously (dropping it re-creates
 *      the 2026-07-08 deadlock: no source means no packaged view, because every
 *      Qwen recipe conditions on the source, and no packaged view means no
 *      source) but it is exercised against real bytes elsewhere, not here.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "character-reference-package-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;
process.env.COMFY_OUTPUT_DIR = path.join(tmp, "comfy-output");

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const characters = await import("@/lib/projects/character-store");
const contract = await import("@/lib/projects/character-reference-workflow-package-contract");
const server = await import("@/lib/projects/character-reference-workflow-package-server");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { characterReferenceVersionKey, isRestorableCharacterReferenceVersion } = await import("@/lib/projects/character-source");
const { createHash } = await import("node:crypto");

/* Real bytes behind a ref, so an archive row can carry a verified identity and restore can read them back. */
async function putArtifact(reference, contents) {
  const bytes = Buffer.from(contents);
  const target = path.join(process.env.COMFY_OUTPUT_DIR, reference.subfolder, reference.filename);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
  return { sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.byteLength };
}

const zImage = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "z-image-turbo");
assert.ok(zImage, "the pinned z-image package must be in the catalog");
const compile = (request) =>
  compileWorkflowPackage(request, { manifest: [{ ...zImage, operationalStatus: "sovereign" }] });

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

/*
 * Seeds a stored view and its managed provenance directly into the JSON store.
 * `viewProvenance` is only written by the Qwen managed-reference commit path,
 * which needs a full review saga to reach -- and the behaviour under test is
 * what the z-image lane does when it lands ON one, not how the record got
 * there. Writing the fixture is the honest way to isolate that.
 */
async function seedViewProvenance(characterId, view, image, provenance) {
  const file = path.join(tmp, "characters.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  const stored = db.characters.find((candidate) => candidate.id === characterId);
  assert.ok(stored, "the character must already exist before its provenance is seeded");
  stored.views = { ...(stored.views ?? {}), [view]: image };
  stored.viewProvenance = { ...(stored.viewProvenance ?? {}), [view]: provenance };
  await fs.writeFile(file, JSON.stringify(db, null, 2), "utf8");
}

let workerWakes = 0;
const deps = { compile, ensureWorker: () => { workerWakes += 1; } };

async function newCharacter(name, description = "woman, late 20s, dark curly hair") {
  return characters.createCharacter({ name, description });
}

test("an admitted Run carries a Generation Receipt, which was impossible before", async () => {
  const character = await newCharacter("Receipted");
  const intent = contract.parseCharacterReferenceRequest({ view: "headshot" });
  const projection = await server.admitCharacterReference(
    { characterId: character.id, intent },
    deps,
  );

  assert.equal(projection.characterId, character.id);
  assert.ok(projection.run, "an admitted Run must be projected");
  assert.equal(projection.run.packageId, "z-image-turbo");
  assert.ok(["queued", "admitting", "rendering"].includes(projection.phase), projection.phase);

  // The whole point of the promotion: evidence exists and is readable.
  const receipt = readGenerationReceipt(projection.run.id);
  assert.ok(receipt, "a character reference Run must have a readable receipt");

  // And the view is claimed on the record, per view rather than per character.
  const stored = await characters.getCharacter(character.id);
  assert.deepEqual(
    (stored.pending ?? []).map((p) => p.view),
    ["headshot"],
  );
  assert.equal(stored.lastRenderRunId, projection.run.id);
  assert.ok(workerWakes > 0, "the durable worker must be woken");
});

test("a second Run for the same character is refused while one is active", async () => {
  const character = await newCharacter("Busy");
  const intent = contract.parseCharacterReferenceRequest({ view: "headshot" });
  await server.admitCharacterReference({ characterId: character.id, intent }, deps);

  // resourceId is the CHARACTER, so a pack is four sequential Runs — which is
  // what the hardware does anyway, since the guardian admits one heavy model at
  // a time.
  const second = contract.parseCharacterReferenceRequest({ view: "body" });
  await assert.rejects(
    () => server.admitCharacterReference({ characterId: character.id, intent: second }, deps),
    (error) => {
      assert.equal(error.code, "active-run");
      assert.equal(error.status, 409);
      assert.ok(error.projection, "a refusal must still show what is running");
      return true;
    },
  );
});

test("the claim refuses a Run compiled against a description that has changed", async () => {
  const character = await newCharacter("Diverged");
  const intent = contract.parseCharacterReferenceRequest({ view: "side" });
  const source = characters.characterReferenceSourceSnapshot(character, "side");
  const sha = characters.characterReferenceSourceSha256(source);

  // Edit the description AFTER the snapshot was taken. The Run would render text
  // the character no longer has, and adopting it would bind a reference to a
  // description that no longer exists. This is what makes CAS adoption safe
  // without a review step.
  await characters.updateCharacter(character.id, { description: "a completely different person" });

  const claim = await characters.claimCharacterReferenceRender(
    character.id,
    "side",
    "11111111-2222-3333-4444-555555555555",
    sha,
  );
  assert.equal(claim.outcome, "diverged");
  void intent;
});

test("adoption lands the view, and identity binding is advisory", async () => {
  /*
   * NAMED HONESTLY AFTER A FALSE START. This test first claimed it proved the
   * identity-source binding, and asserted nothing about it — the binding does not
   * fire here at all, because `selectCharacterSourceArtifact` hashes the real
   * bytes on disk and a fixture ref has no file behind it.
   *
   * That is the CORRECT behaviour and is worth pinning: the bind is advisory, so
   * a missing artifact must leave a settled render the producer can still confirm
   * by hand, and must never fail the adoption. The binding itself is exercised
   * against real bytes by the character view settlement path.
   */
  const character = await newCharacter("Adopting");
  const runId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const source = characters.characterReferenceSourceSnapshot(character, "headshot");
  const sha = characters.characterReferenceSourceSha256(source);

  const claim = await characters.claimCharacterReferenceRender(character.id, "headshot", runId, sha);
  assert.equal(claim.outcome, "claimed");

  const image = { filename: "headshot_00001_.png", subfolder: "character-library/x", type: "output" };
  const adopted = await characters.adoptCharacterReferenceRender(
    character.id, "headshot", runId, sha, image,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.headshot, image);
  assert.deepEqual(adopted.character.image, image, "the legacy display projection mirrors it");
  assert.deepEqual(adopted.character.pending, [], "the claim is released");
  assert.deepEqual(adopted.character.versions ?? [], [], "a first render onto an empty slot replaces nothing, so it archives nothing");

  assert.equal(
    adopted.boundIdentitySource,
    false,
    "no bytes on disk means no binding — and the adoption still succeeded",
  );
  assert.equal(adopted.character.sourceArtifact ?? null, null);

  // Re-adopting the same Run is idempotent, not an error — a retried settlement
  // after a crash must not re-time or re-write the record.
  const again = await characters.adoptCharacterReferenceRender(
    character.id, "headshot", runId, sha, image,
  );
  assert.equal(again.outcome, "already-adopted");
});

test("adopting different bytes archives the replaced view restorably, carrying its provenance, then clears the provenance describing the old ones", async () => {
  /*
   * REGRESSION. `viewProvenance[view]` records who reviewed a Qwen
   * managed-reference and when it was adopted. This lane is z-image, and it
   * overwrites the same `views[view]` slot -- so without a clear, the reference
   * pack (components/cast/reference-pack.tsx:244) and the side-profile
   * workbench (character-side-profile-workbench.tsx:285) go on displaying a
   * reviewer, a review event and an adoption time for bytes that are gone.
   * Neither reader can tell: both take `character.viewProvenance?.[view]`
   * straight off the stored character.
   *
   * The only function that ever cleared it was `settleViewRenders`, whose
   * production callers went with the move to Workflow Package adoption. The
   * clear left with the caller rather than with a decision, which is why this
   * survived: nothing was deleted, and the remaining path simply never had it.
   */
  const character = await newCharacter("Provenanced");
  const runId = "cccccccc-dddd-eeee-ffff-000000000000";
  const sha = characters.characterReferenceSourceSha256(
    characters.characterReferenceSourceSnapshot(character, "side"),
  );

  const oldImage = { filename: "qwen_side_00001_.png", subfolder: "character-library/x", type: "output" };
  const oldBytes = await putArtifact(oldImage, "the reviewed qwen side, the bytes the dialog promises to keep");
  const provenance = {
    recipeId: "character-side-profile",
    recipeVersion: "1",
    runId: "11111111-1111-1111-1111-111111111111",
    humanReviewEventId: "review-1",
    adopterId: "producer",
    adoptedAt: "2026-08-01T00:00:00.000Z",
  };
  await seedViewProvenance(character.id, "side", oldImage, provenance);

  const claim = await characters.claimCharacterReferenceRender(character.id, "side", runId, sha);
  assert.equal(claim.outcome, "claimed");

  const newImage = { filename: "zimage_side_00002_.png", subfolder: "character-library/x", type: "output" };
  const adopted = await characters.adoptCharacterReferenceRender(
    character.id, "side", runId, sha, newImage,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.side, newImage, "the new bytes land");
  assert.equal(
    adopted.character.viewProvenance?.side ?? null,
    null,
    "provenance for the replaced bytes must not survive them",
  );
  /*
   * THE PROMISE THE DIALOG MAKES (2026-09-05). "The current photograph is kept
   * in version history" was written on 2026-08-23, three and a half hours after
   * this lane was recorded as the one writer that archives nothing. Now the
   * replaced view is a `versions` row with a verified identity, carrying the
   * provenance that described it, so Preserved history can show it and restore
   * can read it. Every rule here was broken on purpose and watched fail.
   */
  const versions = adopted.character.versions ?? [];
  assert.equal(versions.length, 1, "the replaced view is archived, once");
  assert.equal(versions[0].view, "side");
  assert.deepEqual(versions[0].ref, oldImage, "the row preserves the bytes that were there");
  assert.equal(versions[0].archivedBecause, "render", "archived because a render replaced it");
  assert.equal(versions[0].uploaded, false);
  assert.deepEqual(versions[0].provenance, provenance, "the row carries the provenance of the bytes it preserves, captured BEFORE the clear");
  assert.equal(versions[0].artifactSha256, oldBytes.sha256, "a verified identity, hashed from the bytes on disk");
  assert.equal(versions[0].byteLength, oldBytes.byteLength);
  assert.equal(isRestorableCharacterReferenceVersion(versions[0]), true, "the row restore reads is the row the dialog promises");

  /* and the overwrite is reversible from Preserved history */
  const restored = await characters.restoreManagedCharacterReference(character.id, {
    view: "side",
    versionKey: characterReferenceVersionKey(versions[0]),
    expectedCurrent: newImage,
  });
  assert.deepEqual(restored.views.side, oldImage, "restore puts the reviewed bytes back");
  assert.deepEqual(restored.viewProvenance?.side ?? null, provenance, "and re-applies the provenance the row carried");
  const afterRestore = restored.versions ?? [];
  assert.equal(afterRestore.length, 2, "the z-image bytes are archived in turn");
  assert.deepEqual(afterRestore[1].ref, newImage);
  assert.equal(afterRestore[1].archivedBecause, "restore");
});

test("adopting the SAME bytes leaves the provenance that describes them", async () => {
  /*
   * The other half, and the reason the clear is conditional rather than
   * unconditional. A retried settlement that re-adopts the identical ref has
   * not replaced anything, so the record still describes what is stored --
   * clearing it there would destroy a true provenance rather than a stale one.
   */
  const character = await newCharacter("Reprovenanced");
  const runId = "dddddddd-eeee-ffff-0000-111111111111";
  const sha = characters.characterReferenceSourceSha256(
    characters.characterReferenceSourceSnapshot(character, "side"),
  );

  const image = { filename: "qwen_side_00003_.png", subfolder: "character-library/x", type: "output" };
  const provenance = {
    recipeId: "character-side-profile",
    recipeVersion: "1",
    runId: "22222222-2222-2222-2222-222222222222",
    humanReviewEventId: "review-2",
    adopterId: "producer",
    adoptedAt: "2026-08-02T00:00:00.000Z",
  };
  await seedViewProvenance(character.id, "side", image, provenance);

  const claim = await characters.claimCharacterReferenceRender(character.id, "side", runId, sha);
  assert.equal(claim.outcome, "claimed");

  const adopted = await characters.adoptCharacterReferenceRender(
    character.id, "side", runId, sha, image,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(
    adopted.character.viewProvenance?.side ?? null,
    provenance,
    "unchanged bytes keep the record that describes them",
  );
  assert.deepEqual(adopted.character.versions ?? [], [], "a byte-identical re-adopt replaces nothing and is not an archive event");
});

test("a Run that holds nothing cannot release somebody else's claim", async () => {
  const character = await newCharacter("Stale");
  const mine = "12121212-3434-5656-7878-909090909090";
  const theirs = "98989898-7676-5454-3232-101010101010";
  const sha = characters.characterReferenceSourceSha256(
    characters.characterReferenceSourceSnapshot(character, "back"),
  );
  await characters.claimCharacterReferenceRender(character.id, "back", mine, sha);

  // `stale` means this Run held nothing. Reporting it as a release would claim
  // something that did not happen and would lose the real owner's claim.
  const released = await characters.failCharacterReferenceRender(character.id, theirs, "nope");
  assert.equal(released.outcome, "stale");
  const stored = await characters.getCharacter(character.id);
  assert.deepEqual(
    (stored.pending ?? []).map((p) => p.promptId),
    [mine],
    "the real owner still holds the view",
  );
});

test("failure releases the view found by Run id, with no payload needed", async () => {
  const character = await newCharacter("Failing");
  const runId = "abcdabcd-1234-5678-9abc-def012345678";
  const sha = characters.characterReferenceSourceSha256(
    characters.characterReferenceSourceSnapshot(character, "body"),
  );
  await characters.claimCharacterReferenceRender(character.id, "body", runId, sha);

  // A Run can fail before its payload ever parsed, so the store finds the held
  // view by Run id rather than being told which one it was.
  const failed = await characters.failCharacterReferenceRender(character.id, runId, "boom");
  assert.equal(failed.outcome, "failed");
  assert.deepEqual(failed.character.pending, []);
  assert.equal(failed.character.renderError, "boom");
});

/*
 * THE FULL BODY TILE NEVER REACHES THE TEXT LANE OVER WHAT A TURN READS
 * (2026-09-05). The z-image lane draws from the description alone; over a
 * reviewed Qwen Full Body it would put a text-drawn stranger where every
 * Side and Back binds Image 1, and over the selected Source Artifact it would
 * replace the identity. The admission refuses both; the studio says so on the
 * tile. Every rule below was broken on purpose and watched fail.
 */
async function seedSourceSelection(characterId, sourceArtifact) {
  const file = path.join(tmp, "characters.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  const stored = db.characters.find((candidate) => candidate.id === characterId);
  stored.sourceArtifact = sourceArtifact;
  stored.image = sourceArtifact.ref;
  await fs.writeFile(file, JSON.stringify(db, null, 2), "utf8");
}
const REVIEWED_BODY = (sha, byteLength) => ({
  version: 1,
  kind: "reviewed-workflow-package-adoption",
  adoptionId: "adopt-1",
  runId: "run-1",
  candidateId: "cand-1",
  acceptanceId: "acc-1",
  outputCandidateSha256: "1".repeat(64),
  outputReceiptEventId: "2".repeat(64),
  artifactSha256: sha,
  byteLength,
  humanReviewEventId: "4".repeat(64),
  adopterId: "producer",
  adoptedAt: "2026-09-05T01:43:02.000Z",
});

test("a Full Body text render is refused over a reviewed Qwen body, and nothing is queued", async () => {
  const character = await newCharacter("Guarded body");
  const bodyImage = { filename: "qwen_body_00001_.png", subfolder: "character-library/full-body-candidates", type: "output" };
  const bytes = await putArtifact(bodyImage, "the reviewed qwen body");
  await seedViewProvenance(character.id, "body", bodyImage, REVIEWED_BODY(bytes.sha256, bytes.byteLength));
  const before = workerWakes;
  await assert.rejects(
    () => server.admitCharacterReference({ characterId: character.id, intent: contract.parseCharacterReferenceRequest({ view: "body" }) }, deps),
    (error) => {
      assert.equal(error.code, "source-conflict");
      assert.equal(error.status, 409);
      assert.match(error.message, /reviewed Qwen adoption/);
      return true;
    },
  );
  assert.equal(workerWakes, before, "no worker wake: nothing was admitted");
  const stored = await characters.getCharacter(character.id);
  assert.deepEqual(stored.pending ?? [], [], "no claim on the record");
});

test("a Full Body text render is refused when the Full Body is the selected source", async () => {
  const character = await newCharacter("Selected body");
  const bodyImage = { filename: "upload-body-1.png", subfolder: "character-library/y", type: "output" };
  const bytes = await putArtifact(bodyImage, "an uploaded body selected as the identity");
  await seedViewProvenance(character.id, "body", bodyImage, undefined);
  await seedSourceSelection(character.id, {
    ref: bodyImage, artifactId: `sha256:${bytes.sha256}`, artifactSha256: bytes.sha256, byteLength: bytes.byteLength,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "body" }, selectedAt: "2026-09-05T03:56:14.000Z",
  });
  await assert.rejects(
    () => server.admitCharacterReference({ characterId: character.id, intent: contract.parseCharacterReferenceRequest({ view: "body" }) }, deps),
    (error) => error.code === "source-conflict" && /selected Source Artifact/.test(error.message),
  );
});

test("the guard is body-only and marker-only: a headshot render over a reviewed body admits, and a body with neither marker admits", async () => {
  const guarded = await newCharacter("Scoped guard");
  const bodyImage = { filename: "qwen_body_00002_.png", subfolder: "character-library/full-body-candidates", type: "output" };
  const bytes = await putArtifact(bodyImage, "another reviewed qwen body");
  await seedViewProvenance(guarded.id, "body", bodyImage, REVIEWED_BODY(bytes.sha256, bytes.byteLength));
  const headshotRun = await server.admitCharacterReference({ characterId: guarded.id, intent: contract.parseCharacterReferenceRequest({ view: "headshot" }) }, deps);
  assert.ok(headshotRun.run, "the headshot lane is not caught by the body guard");

  const plain = await newCharacter("Plain body");
  const plainRun = await server.admitCharacterReference({ characterId: plain.id, intent: contract.parseCharacterReferenceRequest({ view: "body" }) }, deps);
  assert.ok(plainRun.run, "an empty slot with no selection admits a text render");
});
