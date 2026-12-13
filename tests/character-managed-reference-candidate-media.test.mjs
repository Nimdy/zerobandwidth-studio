import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

/**
 * REGISTRY 15 (2026-09-05): every live Recipe declares a 1216x1632 canvas and
 * runs on the project-keyframe fork, so the package evidence a LIVE candidate
 * carries is derived from the adapter over the Recipe itself; the retired
 * versions below (Back v6, v7, v8) keep their official-full and two-reference
 * literals, because reading the evidence they wrote is the point of them.
 */
function livePackageEvidence(definition, operationalStatusAtIssue) {
  const pkg = qwenImageEdit2511ManagedReferencePackage(definition);
  return {
    artifactId: pkg.packageId,
    revisionId: pkg.packageRevision,
    rawSourceSha256: pkg.rawSourceSha256,
    sourceGraphSha256: pkg.sourceGraphSha256,
    modelManifestSha256: pkg.modelManifestSha256,
    operationalStatusAtIssue,
  };
}

const sandbox = await fs.mkdtemp(
  path.join(os.tmpdir(), "character-headshot-media-"),
);
const inputDir = path.join(sandbox, "input");
const outputDir = path.join(sandbox, "output");
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");
await Promise.all([
  fs.mkdir(inputDir, { recursive: true }),
  fs.mkdir(outputDir, { recursive: true }),
]);

const record = await import(
  "@/lib/projects/character-managed-reference-candidate-record"
);
const store = await import(
  "@/lib/projects/character-managed-reference-candidate-store"
);
const mediaServer = await import(
  "@/lib/projects/character-managed-reference-candidate-media-server"
);
const localArtifacts = await import(
  "@/lib/projects/local-artifact-identity"
);
const mediaRoute = await import(
  "@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/artifacts/[role]/route"
);

after(async () => {
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  delete process.env.COCKPIT_DB_PATH;
  await fs.rm(sandbox, { recursive: true, force: true });
});

const digest = (value) => createHash("sha256").update(value).digest("hex");
// The headshot candidate is minted under the live Headshot Recipe (v3, the
// canvas fork) by createCharacterHeadshotCandidate itself.
const packageEvidence = livePackageEvidence(
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  "unverified",
);

async function makeCandidate({ withTarget = true } = {}) {
  const characterId = `headshot-media-${randomUUID()}`;
  const sourceBytes = Buffer.from(`headshot source ${characterId}`);
  const sourceRef = {
    filename: `source-${characterId}.png`,
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  const sourceFile = path.join(outputDir, sourceRef.subfolder, sourceRef.filename);
  await fs.mkdir(path.dirname(sourceFile), { recursive: true });
  await fs.writeFile(sourceFile, sourceBytes);

  let targetSlot = { state: "empty" };
  let targetBytes = null;
  if (withTarget) {
    targetBytes = Buffer.from(`headshot target ${characterId}`);
    const targetRef = {
      filename: `target-${characterId}.webp`,
      subfolder: `character-library/${characterId}`,
      type: "output",
    };
    await fs.writeFile(
      path.join(outputDir, targetRef.subfolder, targetRef.filename),
      targetBytes,
    );
    targetSlot = {
      state: "present",
      ref: targetRef,
      artifactId: `sha256:${digest(targetBytes)}`,
      artifactSha256: digest(targetBytes),
      byteLength: targetBytes.byteLength,
    };
  }
  const candidate = record.createCharacterHeadshotCandidate({
    characterId,
    characterRevision: `revision-${randomUUID()}`,
    sourceArtifact: {
      ref: sourceRef,
      artifactId: `sha256:${digest(sourceBytes)}`,
      artifactSha256: digest(sourceBytes),
      byteLength: sourceBytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-15T14:00:00.000Z",
    },
    targetSlot,
    packageEvidence,
  });
  store.insertCharacterHeadshotCandidate(candidate);
  return { candidate, characterId, sourceBytes, sourceFile, targetBytes };
}

test("Headshot media serves only digest-matching candidate source and target bytes", async () => {
  const seeded = await makeCandidate();
  // REGISTRY 15: the headshot is minted on the project-keyframe fork.
  assert.equal(seeded.candidate.recipe.version, "3");
  assert.equal(
    seeded.candidate.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  const source = await mediaServer.readCharacterHeadshotCandidateMedia(
    seeded.characterId,
    seeded.candidate.id,
    "source",
  );
  assert.deepEqual(Buffer.from(source.bytes), seeded.sourceBytes);
  assert.equal(source.contentType, "image/png");

  const response = await mediaRoute.GET(
    new Request("http://localhost/headshot/candidate/target"),
    {
      params: Promise.resolve({
        targetView: "headshot",
        id: seeded.characterId,
        candidateId: seeded.candidate.id,
        role: "target",
      }),
    },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(
    response.headers.get("x-content-sha256"),
    digest(seeded.targetBytes),
  );
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), seeded.targetBytes);
});

test("Headshot media fails closed for drift, foreign identity, empty target, and role", async () => {
  const seeded = await makeCandidate();
  await fs.writeFile(seeded.sourceFile, Buffer.from("same path, changed bytes"));
  await assert.rejects(
    mediaServer.readCharacterHeadshotCandidateMedia(
      seeded.characterId,
      seeded.candidate.id,
      "source",
    ),
    (error) =>
      error instanceof mediaServer.CharacterHeadshotCandidateMediaError
      && error.code === "artifact-drift"
      && error.status === 409,
  );
  await assert.rejects(
    mediaServer.readCharacterHeadshotCandidateMedia(
      "different-character",
      seeded.candidate.id,
      "target",
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );

  const empty = await makeCandidate({ withTarget: false });
  const response = await mediaRoute.GET(
    new Request("http://localhost/headshot/candidate/target"),
    {
      params: Promise.resolve({
        targetView: "headshot",
        id: empty.characterId,
        candidateId: empty.candidate.id,
        role: "target",
      }),
    },
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match((await response.json()).error, /empty target slot/i);

  const unknownRole = await mediaRoute.GET(
    new Request("http://localhost/headshot/candidate/prompt"),
    {
      params: Promise.resolve({
        targetView: "headshot",
        id: empty.characterId,
        candidateId: empty.candidate.id,
        role: "prompt",
      }),
    },
  );
  assert.equal(unknownRole.status, 404);
  assert.equal(unknownRole.headers.get("cache-control"), "no-store");
});

// Full Body v5 (registry 12..14) was the single-input shape; REGISTRY 15
// (2026-09-05) was v6, the same Recipe with the declared canvas, on the
// project-keyframe fork; REGISTRY 16 (2026-09-06) is v7, the same shape
// re-drawing from the adopted Full Body under the turns' source rule (v6
// retired into the catalog). Its media are still source and target only.
test("Full Body v7 has source and target media but no supporting bootstrap media", async () => {
  const definition = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  assert.equal(definition.recipe.version, "7");
  const characterId = `full-body-media-${randomUUID()}`;
  const sourceBytes = Buffer.from(`identity ${characterId}`);
  const sourceSha256 = digest(sourceBytes);
  const sourceRef = {
    filename: "headshot.png",
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  const targetRef = {
    filename: "body.png",
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  for (const [ref, bytes] of [
    [sourceRef, sourceBytes],
    [targetRef, Buffer.from(`prior body ${characterId}`)],
  ]) {
    const file = path.join(outputDir, ref.subfolder, ref.filename);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }
  const candidate = record.createCharacterManagedReferenceCandidate(
    definition,
    {
      characterId,
      characterRevision: "2026-07-17T16:00:00.000Z",
      sourceArtifact: {
        ref: sourceRef,
        artifactId: `sha256:${sourceSha256}`,
        artifactSha256: sourceSha256,
        byteLength: sourceBytes.byteLength,
        provenance: "generated-derivative",
        selectedFrom: { kind: "managed-view", view: "headshot" },
        selectedAt: "2026-07-17T15:59:00.000Z",
      },
      supportingArtifacts: [],
      targetSlot: {
        state: "present",
        ref: targetRef,
        artifactId: `sha256:${digest(Buffer.from(`prior body ${characterId}`))}`,
        artifactSha256: digest(Buffer.from(`prior body ${characterId}`)),
        byteLength: Buffer.from(`prior body ${characterId}`).byteLength,
      },
      packageEvidence: livePackageEvidence(definition, "sovereign"),
    },
  );
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  const readCandidate = () => candidate;
  const source = await mediaServer.readCharacterManagedReferenceCandidateMedia(
    definition,
    characterId,
    candidate.id,
    "source",
    { readCandidate },
  );
  assert.deepEqual(Buffer.from(source.bytes), sourceBytes);
  assert.equal(source.sha256, sourceSha256);

  await assert.rejects(
    mediaServer.readCharacterManagedReferenceCandidateMedia(
      definition,
      characterId,
      candidate.id,
      "supporting",
      { readCandidate },
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );
});

// REGISTRY 13 (2026-09-05) made the live Back single-input (v7), REGISTRY 14
// (the same day) moved it to v8 with the adopted Full Body allowed as its
// source, and REGISTRY 15 (the same day again) moved it to v9 with the
// declared canvas; v7 and v8 sit in the history catalog beside v6 as
// CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7 and _V8. A wardrobe artifact
// under CHARACTER_BACK_MANAGED_REFERENCE_RECIPE is refused as outside the
// fixed Recipe (see the v9 test below), and no live Recipe has a supporting
// input any more. Stored v6 evidence still carries its wardrobe authority, so
// this test is deliberately bound to the RETIRED two-input definition, which
// the history catalog keeps so that evidence still mints, parses, and
// resolves its wardrobe bytes by exact index.
//
// The media server used to be a different boundary: from the baseline
// (0c7c62a) through registry 15 its own exactDefinition resolved through the
// LIVE target registry and refused a retired definition outright. Since the
// evening of 2026-09-05 evidence written under a version is READ under that
// version: the server asks the ledger which version minted the candidate
// (characterManagedReferenceCandidateDefinition) and accepts any definition
// from the closed catalog, live or retired, so a v6 candidate's wardrobe
// bytes serve under v6. What it still refuses is a definition from OUTSIDE
// the catalog, and the store's catalog gate fires first: a byte-identical
// copy of v6 that is not the catalog's own object is refused in the store's
// words. The digest-bound read is proven twice below, through the reader the
// media server delegates to and through the media server itself.
test("Back v6 (retired two-input) evidence still parses and serves wardrobe-footwear bytes by exact index; the media server reads it under its own retired version and refuses a definition outside the catalog", async () => {
  const definition = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6;
  assert.notEqual(definition, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE);
  assert.equal(definition.recipe.version, "6");
  assert.equal(definition.supportingSourceRules?.length, 1);
  const characterId = `back-media-${randomUUID()}`;
  const sourceBytes = Buffer.from(`identity ${characterId}`);
  const wardrobeBytes = Buffer.from(`flat brown sandals ${characterId}`);
  const refs = [
    { filename: "headshot.png", subfolder: `character-library/${characterId}`, type: "output" },
    { filename: "body.png", subfolder: `character-library/${characterId}`, type: "output" },
  ];
  for (const [ref, bytes] of refs.map((ref, index) => [ref, [sourceBytes, wardrobeBytes][index]])) {
    const file = path.join(outputDir, ref.subfolder, ref.filename);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }
  const support = (role, managedView, purpose, ref, bytes) => ({
    role,
    managedView,
    purpose,
    ref,
    artifactId: `sha256:${digest(bytes)}`,
    artifactSha256: digest(bytes),
    byteLength: bytes.byteLength,
  });
  const candidate = record.createCharacterManagedReferenceCandidate(definition, {
    characterId,
    characterRevision: "2026-07-17T19:00:00.000Z",
    sourceArtifact: {
      ref: refs[0],
      artifactId: `sha256:${digest(sourceBytes)}`,
      artifactSha256: digest(sourceBytes),
      byteLength: sourceBytes.byteLength,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "headshot" },
      selectedAt: "2026-07-17T18:59:00.000Z",
    },
    supportingArtifacts: [
      support("wardrobe-image", "body", "full-body-wardrobe-footwear-and-silhouette-authority", refs[1], wardrobeBytes),
    ],
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
      modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  assert.equal(candidate.recipe.version, "6");
  assert.equal(candidate.supportingArtifacts?.length, 1);
  assert.equal(Object.keys(candidate).length, 16);

  // The stored shape round-trips under its own retired definition.
  const parsed = record.parseStoredCharacterManagedReferenceCandidate(
    definition,
    JSON.parse(JSON.stringify(candidate)),
  );
  assert.deepEqual(parsed, candidate);

  // Wardrobe bytes by exact index, digest-bound, through the reader the media
  // server delegates to.
  const wardrobe = await localArtifacts.readExactLocalArtifactBytes(
    candidate.supportingArtifacts[0].ref,
    {
      sha256: candidate.supportingArtifacts[0].artifactSha256,
      byteLength: candidate.supportingArtifacts[0].byteLength,
    },
  );
  assert.deepEqual(Buffer.from(wardrobe.bytes), wardrobeBytes);
  assert.equal(wardrobe.sha256, digest(wardrobeBytes));
  assert.equal(candidate.supportingArtifacts[1], undefined);

  // The media server itself serves the retired v6 candidate's wardrobe bytes
  // under v6, by exact index, and nothing past the one index v6 recorded.
  const readCandidate = () => candidate;
  const served = await mediaServer.readCharacterManagedReferenceCandidateMedia(
    definition,
    characterId,
    candidate.id,
    "supporting",
    { readCandidate },
    0,
  );
  assert.deepEqual(Buffer.from(served.bytes), wardrobeBytes);
  assert.equal(served.sha256, digest(wardrobeBytes));
  assert.equal(served.contentType, "image/png");
  await assert.rejects(
    mediaServer.readCharacterManagedReferenceCandidateMedia(
      definition,
      characterId,
      candidate.id,
      "supporting",
      { readCandidate },
      1,
    ),
    (error) => error.code === "not-found" && error.status === 404
      && /no supporting artifact at index 1/.test(error.message),
  );

  // A definition from outside the closed catalog is refused before any byte
  // is read: the same v6 facts as a fresh object, not the catalog's own.
  const outsideCatalog = { ...definition };
  assert.deepEqual(outsideCatalog, definition);
  assert.notEqual(outsideCatalog, definition);
  await assert.rejects(
    mediaServer.readCharacterManagedReferenceCandidateMedia(
      outsideCatalog,
      characterId,
      candidate.id,
      "supporting",
      { readCandidate },
      0,
    ),
    /reads require a Recipe definition from the closed catalog/,
  );
});

// REGISTRY 13 (2026-09-05): measured three times on a being of light, a
// front-facing Full Body handed in as Image 2 made Qwen copy that pose (the
// Back did not turn), so Back v7 took the single-input Full Body v5 shape:
// the identity Source Artifact alone on the single-reference package, no
// wardrobe authority to copy a pose from. REGISTRY 14 (the same day) is
// Back v8: the SAME single-input Recipe (prompt, hash, package, questions,
// fifteen keys), differing in its version, its evidence epoch and its source
// rule alone. From a headshot the turn invented the body in its own style
// (run a096479a); the adopted Full Body is the picture that has the look, so
// v8 lets the artist select it as the ONE input, and the sqlite trigger
// admits a body-sourced side or back where it still refuses one for ¾ and
// Full Body. REGISTRY 15 (the same day) is Back v9: v8 with the declared
// 1216x1632 canvas, which moves the package from official-full to the
// project-keyframe fork (same prompt, seed, source rule, fifteen keys). Its
// media are source and target only, the same as Full Body v7 above; a
// body-sourced source is served below through the store and the registered
// route, the trigger in the path.
test("Back v9 is single-input: source media serves from a headshot or the adopted Full Body, a wardrobe artifact is refused, and no supporting media exists", async () => {
  const definition = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  assert.equal(definition.recipe.version, "9");
  assert.equal(
    definition.evidenceEpoch,
    "generation-receipt-v9:qwen-character-back:2026-09-05",
  );
  assert.deepEqual(definition.canvas, { width: 1216, height: 1632 });
  assert.deepEqual(
    [...definition.sourceRule.allowedManagedViews],
    ["body", "headshot", "front"],
  );
  assert.equal(definition.supportingSourceRules, undefined);
  const characterId = `back-media-${randomUUID()}`;
  const sourceBytes = Buffer.from(`identity ${characterId}`);
  const priorBackBytes = Buffer.from(`prior back ${characterId}`);
  const wardrobeBytes = Buffer.from(`flat brown sandals ${characterId}`);
  const sourceRef = {
    filename: "headshot.png",
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  const targetRef = {
    filename: "back.png",
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  const wardrobeRef = {
    filename: "body.png",
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  for (const [ref, bytes] of [
    [sourceRef, sourceBytes],
    [targetRef, priorBackBytes],
    [wardrobeRef, wardrobeBytes],
  ]) {
    const file = path.join(outputDir, ref.subfolder, ref.filename);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }
  // The live v9 evidence is the fork's; the official-full literals below are
  // what the retired v7 and v8 compiled on, kept as literals on purpose.
  const forkPackageEvidence = livePackageEvidence(definition, "sovereign");
  const fullPackageEvidence = {
    artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
    revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
    rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
    sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
    modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
    operationalStatusAtIssue: "sovereign",
  };
  assert.notEqual(forkPackageEvidence.artifactId, fullPackageEvidence.artifactId);
  const input = (overrides = {}) => ({
    characterId,
    characterRevision: "2026-09-05T10:00:00.000Z",
    sourceArtifact: {
      ref: sourceRef,
      artifactId: `sha256:${digest(sourceBytes)}`,
      artifactSha256: digest(sourceBytes),
      byteLength: sourceBytes.byteLength,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "headshot" },
      selectedAt: "2026-09-05T09:59:00.000Z",
    },
    targetSlot: {
      state: "present",
      ref: targetRef,
      artifactId: `sha256:${digest(priorBackBytes)}`,
      artifactSha256: digest(priorBackBytes),
      byteLength: priorBackBytes.byteLength,
    },
    packageEvidence: forkPackageEvidence,
    ...overrides,
  });

  // The v6-shaped wardrobe authority is outside the v9 Recipe (as it was
  // outside v7 and v8), and so is the two-reference package it used to
  // compile on; since registry 15 so is official-full, the package v7 and v8
  // ran on, because a canvas needs the fork.
  const outsideRecipe = /malformed or outside the fixed Recipe/;
  assert.throws(
    () => record.createCharacterManagedReferenceCandidate(definition, input({
      packageEvidence: fullPackageEvidence,
    })),
    outsideRecipe,
  );
  assert.throws(
    () => record.createCharacterManagedReferenceCandidate(definition, input({
      supportingArtifacts: [{
        role: "wardrobe-image",
        managedView: "body",
        purpose: "full-body-wardrobe-footwear-and-silhouette-authority",
        ref: wardrobeRef,
        artifactId: `sha256:${digest(wardrobeBytes)}`,
        artifactSha256: digest(wardrobeBytes),
        byteLength: wardrobeBytes.byteLength,
      }],
    })),
    outsideRecipe,
  );
  assert.throws(
    () => record.createCharacterManagedReferenceCandidate(definition, input({
      packageEvidence: {
        ...fullPackageEvidence,
        artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
        revisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
        rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
        sourceGraphSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
      },
    })),
    outsideRecipe,
  );

  const candidate = record.createCharacterManagedReferenceCandidate(definition, input());
  assert.equal(candidate.recipe.version, "9");
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal("supportingArtifacts" in candidate, false);
  assert.equal(Object.keys(candidate).length, 15);

  const readCandidate = () => candidate;
  const source = await mediaServer.readCharacterManagedReferenceCandidateMedia(
    definition,
    characterId,
    candidate.id,
    "source",
    { readCandidate },
  );
  assert.deepEqual(Buffer.from(source.bytes), sourceBytes);
  assert.equal(source.sha256, digest(sourceBytes));
  const target = await mediaServer.readCharacterManagedReferenceCandidateMedia(
    definition,
    characterId,
    candidate.id,
    "target",
    { readCandidate },
  );
  assert.deepEqual(Buffer.from(target.bytes), priorBackBytes);

  for (const supportingIndex of [0, 1]) {
    await assert.rejects(
      mediaServer.readCharacterManagedReferenceCandidateMedia(
        definition,
        characterId,
        candidate.id,
        "supporting",
        { readCandidate },
        supportingIndex,
      ),
      (error) => error.code === "not-found" && error.status === 404
        && /no supporting artifact at index/.test(error.message),
    );
  }

  // REGISTRY 14: the adopted Full Body is a lawful ONE input for the turn.
  // The body-sourced candidate issues, goes through the store (the sandbox
  // trigger's turn clause admits 'body' for a back), reads back exact, and
  // its source serves through the registered route with the digest bound in
  // the header.
  const bodyBytes = Buffer.from(`adopted full body ${characterId}`);
  const bodyRef = {
    filename: "adopted-body.png",
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  await fs.writeFile(
    path.join(outputDir, bodyRef.subfolder, bodyRef.filename),
    bodyBytes,
  );
  const bodySource = {
    ref: bodyRef,
    artifactId: `sha256:${digest(bodyBytes)}`,
    artifactSha256: digest(bodyBytes),
    byteLength: bodyBytes.byteLength,
    provenance: "generated-derivative",
    selectedFrom: { kind: "managed-view", view: "body" },
    selectedAt: "2026-09-05T11:59:00.000Z",
  };
  const fromBody = record.createCharacterManagedReferenceCandidate(
    definition,
    input({ sourceArtifact: bodySource }),
  );
  assert.equal(fromBody.recipe.version, "9");
  assert.equal(fromBody.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(fromBody.sourceArtifact.selectedFrom.view, "body");
  assert.equal("supportingArtifacts" in fromBody, false);
  assert.equal(Object.keys(fromBody).length, 15);
  store.insertCharacterManagedReferenceCandidate(definition, fromBody);
  assert.deepEqual(
    store.readCharacterManagedReferenceCandidate(definition, fromBody.id),
    fromBody,
  );
  const routed = await mediaRoute.GET(
    new Request("http://localhost/back/candidate/source"),
    {
      params: Promise.resolve({
        targetView: "back",
        id: characterId,
        candidateId: fromBody.id,
        role: "source",
      }),
    },
  );
  assert.equal(routed.status, 200);
  assert.equal(routed.headers.get("cache-control"), "no-store");
  assert.equal(routed.headers.get("x-content-sha256"), digest(bodyBytes));
  assert.deepEqual(Buffer.from(await routed.arrayBuffer()), bodyBytes);

  // The same body-sourced input stays outside every Recipe that keeps the
  // portrait rule: ¾ Left v3 refuses it on issue and on the snapshot hash,
  // in words that name the sources it takes. So does the retired Back v7,
  // the registry-13 shape v8 was cut from: the source rule is the whole
  // difference between them. ¾ Left shares v9's fork evidence (it mints from
  // the headshot on that evidence first), so its refusal is the source
  // rule's, not the package's. Through registry 15 the live Full Body was
  // this control; since REGISTRY 16 (2026-09-06) Full Body v7 re-draws from
  // the adopted Full Body under the turns' rule and TAKES this very input
  // (pinned last), so the control stands on ¾ Left and on the RETIRED Full
  // Body v6, which keeps the portrait rule, the declared canvas and v5's
  // words, still mints from the headshot on the fork's evidence, and still
  // refuses the body in the Full Body's own words.
  const fromHeadshotThreeQuarter = record.createCharacterManagedReferenceCandidate(
    CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
    input(),
  );
  assert.equal(fromHeadshotThreeQuarter.recipe.version, "3");
  assert.equal(fromHeadshotThreeQuarter.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.throws(
    () => record.createCharacterManagedReferenceCandidate(
      CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
      input({ sourceArtifact: bodySource }),
    ),
    /¾ Left candidate input is malformed or outside the fixed Recipe/,
  );
  assert.throws(
    () => record.characterManagedReferenceSourceSnapshotSha256(
      CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
      bodySource,
    ),
    /¾ Left candidate requires an exact Headshot or Front Source Artifact/,
  );
  const retiredFullBody = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(retiredFullBody.recipe.version, "6");
  assert.equal(
    retiredFullBody.evidenceEpoch,
    "generation-receipt-v6:qwen-character-full-body:2026-09-05",
  );
  assert.equal(
    retiredFullBody.exactPromptSha256,
    "bf9d341c685d9a840017927c9dbca7e4fa7e105677bcef5879ba239c88b032b7",
  );
  assert.deepEqual(
    [...retiredFullBody.sourceRule.allowedManagedViews],
    ["headshot", "front"],
  );
  assert.deepEqual(retiredFullBody.canvas, { width: 1216, height: 1632 });
  const fromHeadshotFullBodyV6 = record.createCharacterManagedReferenceCandidate(
    retiredFullBody,
    input(),
  );
  assert.equal(fromHeadshotFullBodyV6.recipe.version, "6");
  assert.equal(fromHeadshotFullBodyV6.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.throws(
    () => record.createCharacterManagedReferenceCandidate(
      retiredFullBody,
      input({ sourceArtifact: bodySource }),
    ),
    /Full Body candidate input is malformed or outside the fixed Recipe/,
  );
  assert.throws(
    () => record.characterManagedReferenceSourceSnapshotSha256(
      retiredFullBody,
      bodySource,
    ),
    /Full Body candidate requires an exact Headshot or Front Source Artifact/,
  );
  const fromBodyFullBody = record.createCharacterManagedReferenceCandidate(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    input({ sourceArtifact: bodySource }),
  );
  assert.equal(fromBodyFullBody.recipe.version, "7");
  assert.equal(fromBodyFullBody.sourceArtifact.selectedFrom.view, "body");
  assert.equal(fromBodyFullBody.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  // The retired v7 and v8 (no canvas) still mint on the official-full
  // evidence they wrote, so the refusal v7 gives the body source below is its
  // source rule and nothing else: v8, the same Recipe with the wider rule,
  // takes that same input on that same evidence. Neither takes the fork.
  const fromHeadshotV7 = record.createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
    input({ packageEvidence: fullPackageEvidence }),
  );
  assert.equal(fromHeadshotV7.recipe.version, "7");
  assert.equal(fromHeadshotV7.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.throws(
    () => record.createCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
      input({ sourceArtifact: bodySource, packageEvidence: fullPackageEvidence }),
    ),
    outsideRecipe,
  );
  const fromBodyV8 = record.createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
    input({ sourceArtifact: bodySource, packageEvidence: fullPackageEvidence }),
  );
  assert.equal(fromBodyV8.recipe.version, "8");
  assert.equal(fromBodyV8.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(fromBodyV8.sourceArtifact.selectedFrom.view, "body");
  assert.equal(Object.keys(fromBodyV8).length, 15);
  for (const retired of [
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
  ]) {
    assert.throws(
      () => record.createCharacterManagedReferenceCandidate(retired, input()),
      outsideRecipe,
    );
  }
});
