import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await mkdtemp(
  path.join(os.tmpdir(), `character-source-store-${randomUUID()}-`),
);
const dataDir = path.join(sandbox, "data");
const inputDir = path.join(sandbox, "comfy-input");
const outputDir = path.join(sandbox, "comfy-output");
const dbFile = path.join(dataDir, "characters.json");

process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;

const store = await import("@/lib/projects/character-store");
const { characterReferenceVersionKey } = await import(
  "@/lib/projects/character-source"
);
const { createCharacterSideProfileCandidate } = await import(
  "@/lib/projects/character-side-profile-candidate-record"
);
const { createCharacterManagedReferenceCandidate } = await import(
  "@/lib/projects/character-managed-reference-candidate-record"
);
const {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} = await import(
  "@/lib/projects/character-managed-reference-recipe"
);
const { qwenImageEdit2511ManagedReferencePackage } = await import(
  "@/lib/comfy/qwen-image-edit-2511-official-full"
);
const { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } = await import(
  "@/lib/comfy/qwen-image-edit-2511-project-keyframe"
);

const ref = (filename, subfolder = "character-library/actor-1", type = "output") => ({
  filename,
  subfolder,
  type,
});

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function putArtifact(reference, contents) {
  const bytes = Buffer.from(contents);
  const root = reference.type === "input" ? inputDir : outputDir;
  const target = path.join(root, reference.subfolder, reference.filename);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  return { sha256: digest(bytes), byteLength: bytes.byteLength };
}

const sourceFor = (reference, identity, patch = {}) => ({
  ref: reference,
  artifactId: `sha256:${identity.sha256}`,
  artifactSha256: identity.sha256,
  byteLength: identity.byteLength,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "front" },
  selectedAt: "2026-07-13T12:00:00.000Z",
  ...patch,
});

const character = (patch = {}) => ({
  id: "actor-1",
  name: "Actor",
  description: "reference actor",
  image: null,
  promptId: null,
  createdAt: "2026-07-13T12:00:00.000Z",
  updatedAt: "2026-07-13T12:00:00.000Z",
  ...patch,
});

// Registry 15 (2026-09-05): Side v8, Full Body v6, and Back v9 are all
// SINGLE-INPUT Recipes, and each declares the 1216x1632 canvas, so each now
// resolves to the PROJECT-KEYFRAME fork (one reference, an EmptySD3LatentImage
// at the declared size) rather than the official-full package the registry 14
// versions (Side v7, Full Body v5, Back v8) ran on. Registry 16 (2026-09-06)
// moved the Full Body alone to v7, on the same canvas and the same fork, with
// the turns' source rule (below); Full Body v6 is retired. The adapter decides which
// package a definition binds, so the evidence below is DERIVED from the live
// Recipe rather than copied from any package's literals; the one pin each
// adoption test keeps is that the live candidate's package id is the fork's.
// The selected identity Source Artifact is the only authority a candidate
// binds; there is no wardrobe (Full Body) supporting artifact any more,
// because a front-facing Full Body handed in as Image 2 made Qwen copy that
// pose (Side turned only the head, Back did not turn). What registry 14
// changed is WHICH picture may be the selected Source for a turn: Side and
// Back accept the adopted Full Body beside the Headshot and the Front (from a
// headshot alone the turn invented the body in its own style), while ¾ and
// Full Body still took the Headshot or the Front only; registry 15 left the
// source rules, prompts and seeds alone, and registry 16 gave the Full Body v7
// the turns' rule too (it re-draws from the adopted Full Body; from a Headshot
// or Front it still bootstraps). The retired two-input Side v5 / Back v6, the
// retired single-input Side v6 / Back v7, the retired official-full Side v7 /
// Full Body v5 / Back v8 and the retired canvas Full Body v6 stay in the
// history catalog, but the store adopts under the LIVE definition only, so
// every adoption here is single-input, and the Sources selected here (Front,
// Headshot) are lawful under every live Recipe.
function packageEvidenceFor(recipe) {
  const pkg = qwenImageEdit2511ManagedReferencePackage(recipe);
  return {
    artifactId: pkg.packageId,
    revisionId: pkg.packageRevision,
    rawSourceSha256: pkg.rawSourceSha256,
    sourceGraphSha256: pkg.sourceGraphSha256,
    modelManifestSha256: pkg.modelManifestSha256,
    operationalStatusAtIssue: "sovereign",
  };
}

function sideCandidate(sourceArtifact, targetSlot, characterRevision) {
  return createCharacterSideProfileCandidate({
    characterId: "actor-1",
    characterRevision,
    sourceArtifact,
    targetSlot,
    packageEvidence: packageEvidenceFor(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE),
  });
}

function reviewedSideCommit(candidate, outputRef, outputIdentity, patch = {}) {
  const acceptanceId = randomUUID();
  const outputCandidateSha256 = "f".repeat(64);
  const outputReceiptEventId = "a".repeat(64);
  const provenance = {
    version: 1,
    kind: "reviewed-workflow-package-adoption",
    adoptionId: randomUUID(),
    runId: randomUUID(),
    candidateId: candidate.id,
    acceptanceId,
    outputCandidateSha256,
    outputReceiptEventId,
    artifactSha256: outputIdentity.sha256,
    byteLength: outputIdentity.byteLength,
    humanReviewEventId: "b".repeat(64),
    adopterId: "local-producer",
    adoptedAt: "2026-07-14T12:00:00.000Z",
    ...patch.provenance,
  };
  return {
    candidate,
    acceptanceId,
    outputCandidateSha256,
    output: {
      ref: outputRef,
      artifactSha256: outputIdentity.sha256,
      byteLength: outputIdentity.byteLength,
      receiptEventId: outputReceiptEventId,
      ...patch.output,
    },
    provenance,
  };
}

function fullBodyCandidate(
  sourceArtifact,
  bodyRef,
  bodyIdentity,
  characterRevision,
) {
  return createCharacterManagedReferenceCandidate(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    {
      characterId: "actor-1",
      characterRevision,
      sourceArtifact,
      supportingArtifacts: [],
      targetSlot: {
        state: "present",
        ref: bodyRef,
        artifactId: `sha256:${bodyIdentity.sha256}`,
        artifactSha256: bodyIdentity.sha256,
        byteLength: bodyIdentity.byteLength,
      },
      packageEvidence: packageEvidenceFor(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE),
    },
  );
}

function backCandidate(
  sourceArtifact,
  backRef,
  backIdentity,
  characterRevision,
) {
  return createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    {
      characterId: "actor-1",
      characterRevision,
      sourceArtifact,
      supportingArtifacts: [],
      targetSlot: {
        state: "present",
        ref: backRef,
        artifactId: `sha256:${backIdentity.sha256}`,
        artifactSha256: backIdentity.sha256,
        byteLength: backIdentity.byteLength,
      },
      packageEvidence: packageEvidenceFor(CHARACTER_BACK_MANAGED_REFERENCE_RECIPE),
    },
  );
}

async function seed(oneCharacter) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(
    dbFile,
    JSON.stringify({ characters: [oneCharacter] }, null, 2),
    "utf8",
  );
}

async function persisted() {
  return JSON.parse(await readFile(dbFile, "utf8")).characters[0];
}

beforeEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
  await rm(inputDir, { recursive: true, force: true });
  await rm(outputDir, { recursive: true, force: true });
  await Promise.all([
    mkdir(dataDir, { recursive: true }),
    mkdir(inputDir, { recursive: true }),
    mkdir(outputDir, { recursive: true }),
  ]);
});

after(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

test("selecting a current candidate records its exact Source Artifact identity", async () => {
  const front = ref("upload-front.png");
  const identity = await putArtifact(front, "source-face-bytes");
  await seed(character({ image: front, views: { front } }));

  const selected = await store.selectCharacterSourceArtifact("actor-1", {
    view: "front",
    expectedRef: front,
    expectedSourceSha256: null,
  });

  assert.ok(selected);
  assert.deepEqual(selected.sourceArtifact, {
    ref: front,
    artifactId: `sha256:${identity.sha256}`,
    artifactSha256: identity.sha256,
    byteLength: identity.byteLength,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: selected.sourceArtifact.selectedAt,
  });
  assert.deepEqual(selected.image, front);

  await assert.rejects(
    store.selectCharacterSourceArtifact("actor-1", {
      view: "front",
      expectedRef: front,
      expectedSourceSha256: null,
    }),
    (error) => error.code === "conflict",
  );
  assert.deepEqual((await store.getCharacter("actor-1")).sourceArtifact, selected.sourceArtifact);
});

test("VLM metadata adoption is source-bound and merges against the latest character", async () => {
  const front = ref("upload-front-description.png");
  const identity = await putArtifact(front, "description-source");
  const source = sourceFor(front, identity);
  await seed(character({
    image: front,
    sourceArtifact: source,
    description: "user-authored description",
    config: { hairColor: "user-authored auburn", top: "" },
    views: { front },
  }));

  const updated = await store.commitCharacterDescriptionForSource("actor-1", {
    expectedSourceSha256: identity.sha256,
    detected: {
      gender: "woman",
      hairColor: "dark brown",
      top: "white eyelet top",
    },
    overwrite: false,
  });
  assert.equal(updated.description, "user-authored description");
  assert.deepEqual(updated.config, {
    gender: "woman",
    hairColor: "user-authored auburn",
    top: "white eyelet top",
  });

  const beforeStaleAttempt = await persisted();
  await assert.rejects(
    store.commitCharacterDescriptionForSource("actor-1", {
      expectedSourceSha256: "f".repeat(64),
      detected: { hairColor: "wrong source" },
      overwrite: true,
    }),
    (error) => error.code === "stale-source",
  );
  assert.deepEqual(await persisted(), beforeStaleAttempt);
});

test("managed replacement archives prior bytes and treats byte-identical input as a no-op", async () => {
  const current = ref("upload-front-old.png");
  const replacement = ref("upload-front-new.png");
  const duplicate = ref("upload-front-duplicate.png");
  const currentIdentity = await putArtifact(current, "old-face");
  await putArtifact(replacement, "new-face");
  await putArtifact(duplicate, "new-face");
  const source = sourceFor(current, currentIdentity);
  await seed(
    character({
      image: current,
      sourceArtifact: source,
      views: { front: current },
      versions: [],
    }),
  );

  const replaced = await store.replaceManagedCharacterReference("actor-1", {
    view: "front",
    ref: replacement,
    expectedCurrent: current,
  });

  assert.equal(replaced.changed, true);
  assert.deepEqual(replaced.character.views.front, replacement);
  assert.deepEqual(replaced.character.sourceArtifact, source);
  assert.deepEqual(replaced.character.image, current);
  assert.equal(replaced.character.versions.length, 1);
  assert.match(replaced.character.versions[0].id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(replaced.character.versions[0].ref, current);
  assert.equal(replaced.character.versions[0].artifactSha256, currentIdentity.sha256);
  assert.equal(replaced.character.versions[0].byteLength, currentIdentity.byteLength);
  assert.equal(replaced.character.versions[0].archivedBecause, "upload");

  const beforeNoOp = await persisted();
  const noOp = await store.replaceManagedCharacterReference("actor-1", {
    view: "front",
    ref: duplicate,
    expectedCurrent: replacement,
  });
  assert.equal(noOp.changed, false);
  assert.deepEqual(noOp.character.views.front, replacement);
  assert.deepEqual(noOp.character.sourceArtifact, source);
  assert.deepEqual(await persisted(), beforeNoOp);
});

test("source-bound managed Full Body reuse preserves selected identity and adopted Headshot without inventing provenance", async () => {
  const sourceRef = ref("reviewed-complete-figure.png"), headshot = ref("adopted-headshot.png");
  const identity = await putArtifact(sourceRef, "complete-clothed-source");
  await putArtifact(headshot, "reviewed-derived-headshot");
  const source = sourceFor(sourceRef, identity), headshotProvenance = { runId: "preserved-headshot-run", humanReviewEventId: "a".repeat(64) };
  await seed(character({ image: sourceRef, sourceArtifact: source, views: { headshot }, viewProvenance: { headshot: headshotProvenance }, versions: [] }));
  const before = await persisted();
  const result = await store.replaceManagedCharacterReference("actor-1", {
    view: "body", ref: sourceRef, expectedCurrent: null,
    expectedCharacterRevision: before.updatedAt, expectedSourceArtifactSha256: identity.sha256,
  });
  assert.equal(result.changed, true);
  assert.deepEqual(result.character.views, { headshot, body: sourceRef });
  assert.deepEqual(result.character.sourceArtifact, source);
  assert.deepEqual(result.character.image, sourceRef);
  assert.deepEqual(result.character.viewProvenance.headshot, headshotProvenance);
  assert.equal(result.character.viewProvenance.body, undefined, "reusing source pixels is not a managed generation Run");
  assert.deepEqual(result.character.versions, []);
  const saved = await readFile(dbFile, "utf8");
  const replay = await store.replaceManagedCharacterReference("actor-1", {
    view: "body", ref: sourceRef, expectedCurrent: sourceRef,
    expectedCharacterRevision: result.character.updatedAt, expectedSourceArtifactSha256: identity.sha256,
  });
  assert.equal(replay.changed, false);
  assert.equal(await readFile(dbFile, "utf8"), saved);
});

test("source-bound managed replacement refuses stale revision or source before archive, write or same-byte no-op", async () => {
  const sourceRef = ref("cas-source.png"), body = ref("cas-body.png");
  const identity = await putArtifact(sourceRef, "current-selected-source");
  await putArtifact(body, "existing-body");
  await seed(character({ image: sourceRef, sourceArtifact: sourceFor(sourceRef, identity), views: { body }, versions: [] }));
  const saved = await readFile(dbFile, "utf8"), current = await persisted();
  for (const [patch, code] of [
    [{ expectedCharacterRevision: "outdated-revision" }, "stale-revision"],
    [{ expectedSourceArtifactSha256: "f".repeat(64) }, "stale-source"],
  ]) {
    await assert.rejects(store.replaceManagedCharacterReference("actor-1", {
      view: "body", ref: body, expectedCurrent: body,
      expectedCharacterRevision: current.updatedAt, expectedSourceArtifactSha256: identity.sha256, ...patch,
    }), error => error.code === code);
    assert.equal(await readFile(dbFile, "utf8"), saved);
  }
});

test("source-bound managed replacement rechecks selected source bytes and missing authority inside its write lock", async () => {
  const sourceRef = ref("drifting-source.png"), body = ref("preserved-body.png");
  const identity = await putArtifact(sourceRef, "source-before-drift");
  await putArtifact(body, "previous-body");
  const original = character({ image: sourceRef, sourceArtifact: sourceFor(sourceRef, identity), views: { body }, versions: [] });
  await seed(original);
  await putArtifact(sourceRef, "different-source-bytes");
  for (const selected of [original, { ...original, sourceArtifact: undefined }]) {
    await seed(selected);
    const saved = await readFile(dbFile, "utf8");
    await assert.rejects(store.replaceManagedCharacterReference("actor-1", {
      view: "body", ref: sourceRef, expectedCurrent: body,
      expectedCharacterRevision: original.updatedAt, expectedSourceArtifactSha256: identity.sha256,
    }), error => error.code === "stale-source");
    assert.equal(await readFile(dbFile, "utf8"), saved);
  }
});

test("Front Full-Body upload replacement and restore preserve the confirmed Headshot authority", async () => {
  const headshot = ref("upload-headshot.png");
  const currentBody = ref("upload-body-old.png");
  const replacementBody = ref("upload-body-new.png");
  const headshotIdentity = await putArtifact(headshot, "confirmed-headshot");
  const currentBodyIdentity = await putArtifact(currentBody, "old-full-body");
  await putArtifact(replacementBody, "new-full-body");
  const source = sourceFor(headshot, headshotIdentity, {
    selectedFrom: { kind: "managed-view", view: "headshot" },
  });
  await seed(
    character({
      image: headshot,
      sourceArtifact: source,
      views: { headshot, body: currentBody },
      versions: [],
    }),
  );

  const replaced = await store.replaceManagedCharacterReference("actor-1", {
    view: "body",
    ref: replacementBody,
    expectedCurrent: currentBody,
  });

  assert.equal(replaced.changed, true);
  assert.deepEqual(replaced.character.views.body, replacementBody);
  assert.deepEqual(replaced.character.views.headshot, headshot);
  assert.deepEqual(replaced.character.sourceArtifact, source);
  assert.deepEqual(replaced.character.image, headshot);
  assert.equal(replaced.character.versions.length, 1);
  assert.equal(replaced.character.versions[0].view, "body");
  assert.deepEqual(replaced.character.versions[0].ref, currentBody);
  assert.equal(
    replaced.character.versions[0].artifactSha256,
    currentBodyIdentity.sha256,
  );

  const restored = await store.restoreManagedCharacterReference("actor-1", {
    view: "body",
    versionKey: replaced.character.versions[0].id,
    expectedCurrent: replacementBody,
  });

  assert.deepEqual(restored.views.body, currentBody);
  assert.deepEqual(restored.views.headshot, headshot);
  assert.deepEqual(restored.sourceArtifact, source);
  assert.deepEqual(restored.image, headshot);
  assert.equal(restored.versions.at(-1).view, "body");
  assert.deepEqual(restored.versions.at(-1).ref, replacementBody);
  assert.equal(restored.versions.at(-1).archivedBecause, "restore");
});

test("render settlement may replace inventory but never moves Source Artifact authority", async () => {
  const selectedRef = ref("upload-front-source.png");
  const renderedRef = ref("rendered-front.png");
  const selectedIdentity = await putArtifact(selectedRef, "selected-source");
  await putArtifact(renderedRef, "rendered-derivative");
  const source = sourceFor(selectedRef, selectedIdentity);
  await seed(
    character({
      image: selectedRef,
      sourceArtifact: source,
      views: {
        front: selectedRef,
        body: ref("preserved-body.png"),
      },
      versions: [],
      pending: [{ view: "front", promptId: "prompt-front" }],
    }),
  );

  const settled = await store.settleViewRenders(
    "actor-1",
    ["prompt-front"],
    {
      resolved: { front: renderedRef },
      stillPending: [],
      done: true,
    },
  );

  assert.deepEqual(settled.views.front, renderedRef);
  assert.equal(settled.views.body.filename, "preserved-body.png");
  assert.deepEqual(settled.sourceArtifact, source);
  assert.deepEqual(settled.image, selectedRef);
  assert.equal(settled.versions.length, 1);
  assert.deepEqual(settled.versions[0].ref, selectedRef);
  assert.equal(settled.versions[0].artifactSha256, selectedIdentity.sha256);
  assert.equal(settled.versions[0].archivedBecause, "render");
});

test("restore requires current-slot CAS and verified archive bytes", async () => {
  const archivedRef = ref("archived-front.png");
  const currentRef = ref("current-front.png");
  const sourceRef = ref("upload-headshot-source.png");
  const archivedBytes = "archived-face";
  const archivedIdentity = await putArtifact(archivedRef, archivedBytes);
  await putArtifact(currentRef, "current-face");
  const sourceIdentity = await putArtifact(sourceRef, "selected-source");
  const source = sourceFor(sourceRef, sourceIdentity, {
    selectedFrom: { kind: "managed-view", view: "headshot" },
  });
  const verifiedVersion = {
    id: "version-archived",
    view: "front",
    ref: archivedRef,
    uploaded: true,
    at: "2026-07-13T11:00:00.000Z",
    artifactSha256: archivedIdentity.sha256,
    byteLength: archivedIdentity.byteLength,
    archivedBecause: "upload",
  };
  const legacyVersion = {
    view: "front",
    ref: ref("legacy-front.png"),
    uploaded: true,
    at: "2026-07-12T11:00:00.000Z",
  };
  await putArtifact(legacyVersion.ref, "legacy-face");
  await seed(
    character({
      image: sourceRef,
      sourceArtifact: source,
      views: { front: currentRef, headshot: sourceRef },
      versions: [legacyVersion, verifiedVersion],
    }),
  );

  await assert.rejects(
    store.restoreManagedCharacterReference("actor-1", {
      view: "front",
      versionKey: characterReferenceVersionKey(legacyVersion),
      expectedCurrent: currentRef,
    }),
    (error) => error.code === "artifact-unavailable",
  );
  await assert.rejects(
    store.restoreManagedCharacterReference("actor-1", {
      view: "front",
      versionKey: verifiedVersion.id,
      expectedCurrent: ref("stale-front.png"),
    }),
    (error) => error.code === "conflict",
  );

  await putArtifact(archivedRef, "tampered-face");
  await assert.rejects(
    store.restoreManagedCharacterReference("actor-1", {
      view: "front",
      versionKey: verifiedVersion.id,
      expectedCurrent: currentRef,
    }),
    (error) => error.code === "artifact-changed",
  );
  assert.equal((await store.getCharacter("actor-1")).versions.length, 2);

  await putArtifact(archivedRef, archivedBytes);
  const restored = await store.restoreManagedCharacterReference("actor-1", {
    view: "front",
    versionKey: verifiedVersion.id,
    expectedCurrent: currentRef,
  });

  assert.deepEqual(restored.views.front, archivedRef);
  assert.deepEqual(restored.sourceArtifact, source);
  assert.deepEqual(restored.image, sourceRef);
  assert.equal(restored.versions.length, 3);
  assert.equal(restored.versions[1].id, verifiedVersion.id);
  const archivedCurrent = restored.versions[2];
  assert.deepEqual(archivedCurrent.ref, currentRef);
  assert.equal(archivedCurrent.archivedBecause, "restore");
  assert.ok(archivedCurrent.id);
  assert.match(archivedCurrent.artifactSha256, /^[0-9a-f]{64}$/);
  assert.ok(archivedCurrent.byteLength > 0);

  const reversed = await store.restoreManagedCharacterReference("actor-1", {
    view: "front",
    versionKey: archivedCurrent.id,
    expectedCurrent: archivedRef,
  });
  assert.deepEqual(reversed.views.front, currentRef);
  assert.deepEqual(reversed.sourceArtifact, source);
  assert.equal(reversed.versions.length, 4);
  assert.ok(reversed.versions.some((version) => version.id === verifiedVersion.id));
  assert.ok(reversed.versions.some((version) => version.id === archivedCurrent.id));
  assert.deepEqual(reversed.versions[3].ref, archivedRef);
  assert.equal(reversed.versions[3].archivedBecause, "restore");
});

test("reviewed Side adoption archives exact prior authority, preserves Source, and replays without duplication", async () => {
  const front = ref("upload-front-source.png");
  const priorSide = ref("prior-side.png");
  const output = ref("reviewed-side.png");
  const sourceIdentity = await putArtifact(front, "front-source-bytes");
  const priorIdentity = await putArtifact(priorSide, "prior-side-bytes");
  const outputIdentity = await putArtifact(output, "reviewed-side-bytes");
  const source = sourceFor(front, sourceIdentity);
  const priorProvenance = {
    version: 1,
    kind: "reviewed-workflow-package-adoption",
    adoptionId: randomUUID(),
    runId: randomUUID(),
    candidateId: randomUUID(),
    acceptanceId: randomUUID(),
    outputCandidateSha256: "e".repeat(64),
    outputReceiptEventId: "c".repeat(64),
    artifactSha256: priorIdentity.sha256,
    byteLength: priorIdentity.byteLength,
    humanReviewEventId: "d".repeat(64),
    adopterId: "prior-producer",
    adoptedAt: "2026-07-13T12:00:00.000Z",
  };
  const revision = "2026-07-14T10:00:00.000Z";
  await seed(character({
    image: front,
    sourceArtifact: source,
    views: { front, side: priorSide },
    viewProvenance: { side: priorProvenance },
    versions: [],
    updatedAt: revision,
  }));
  const candidate = sideCandidate(source, {
    state: "present",
    ref: priorSide,
    artifactId: `sha256:${priorIdentity.sha256}`,
    artifactSha256: priorIdentity.sha256,
    byteLength: priorIdentity.byteLength,
  }, revision);
  assert.equal(
    candidate.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  const command = reviewedSideCommit(candidate, output, outputIdentity);

  const adopted = await store.commitReviewedCharacterSideReference(
    "actor-1",
    command,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.side, output);
  assert.deepEqual(adopted.character.sourceArtifact, source);
  assert.deepEqual(adopted.character.image, front);
  assert.deepEqual(adopted.character.viewProvenance.side, command.provenance);
  assert.equal(adopted.character.versions.length, 1);
  assert.equal(adopted.character.versions[0].id, adopted.archiveVersionId);
  assert.deepEqual(adopted.character.versions[0].ref, priorSide);
  assert.deepEqual(adopted.character.versions[0].provenance, priorProvenance);
  assert.equal(
    adopted.character.versions[0].archivedByAdoptionId,
    command.provenance.adoptionId,
  );
  assert.equal(
    adopted.character.versions[0].archivedBecause,
    "reviewed-adoption",
  );

  const replay = await store.commitReviewedCharacterSideReference(
    "actor-1",
    command,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.archiveVersionId, adopted.archiveVersionId);
  assert.equal(replay.character.versions.length, 1);

  const restored = await store.restoreManagedCharacterReference("actor-1", {
    view: "side",
    versionKey: adopted.archiveVersionId,
    expectedCurrent: output,
  });
  assert.deepEqual(restored.views.side, priorSide);
  assert.deepEqual(restored.viewProvenance.side, priorProvenance);
  assert.deepEqual(restored.sourceArtifact, source);
  assert.deepEqual(restored.image, front);
  assert.deepEqual(restored.versions.at(-1).provenance, command.provenance);
});

test("reviewed Side adoption from an empty slot creates no archive and never promotes Side to Source", async () => {
  const front = ref("upload-front-source.png");
  const output = ref("reviewed-side.png");
  const sourceIdentity = await putArtifact(front, "front-source-bytes");
  const outputIdentity = await putArtifact(output, "reviewed-side-bytes");
  const source = sourceFor(front, sourceIdentity);
  const revision = "2026-07-14T10:00:00.000Z";
  await seed(character({
    image: front,
    sourceArtifact: source,
    views: { front },
    versions: [],
    updatedAt: revision,
  }));
  const candidate = sideCandidate(source, { state: "empty" }, revision);
  const command = reviewedSideCommit(candidate, output, outputIdentity);

  const adopted = await store.commitReviewedCharacterSideReference(
    "actor-1",
    command,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.equal(adopted.archiveVersionId, null);
  assert.deepEqual(adopted.character.versions, []);
  assert.deepEqual(adopted.character.sourceArtifact, source);
  assert.deepEqual(adopted.character.image, front);
  assert.deepEqual(adopted.character.views.side, output);
});

test("reviewed Full Body adoption binds the exact current Full Body authority", async () => {
  // The bootstrap: a Full Body issued from the selected Headshot over a body
  // nothing reviewed (no provenance), lawful under v7 as under v6, and the
  // resolver binds the Headshot for it. The replay of that adoption is the
  // crash-window repair and must read "already-adopted".
  const headshot = ref("selected-headshot.png");
  const body = ref("managed-full-body.png");
  const output = ref("reviewed-full-body.png");
  const sourceIdentity = await putArtifact(headshot, "headshot-identity-bytes");
  const bodyIdentity = await putArtifact(body, "current-full-body-bytes");
  const outputIdentity = await putArtifact(output, "reviewed-full-body-bytes");
  const source = sourceFor(headshot, sourceIdentity, {
    provenance: "generated-derivative",
    selectedFrom: { kind: "managed-view", view: "headshot" },
  });
  const revision = "2026-07-17T18:10:09.167Z";
  await seed(character({
    image: headshot,
    sourceArtifact: source,
    views: { headshot, body },
    versions: [],
    updatedAt: revision,
  }));
  const candidate = fullBodyCandidate(
    source,
    body,
    bodyIdentity,
    revision,
  );
  assert.equal(
    candidate.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  const command = reviewedSideCommit(candidate, output, outputIdentity);

  const adopted = await store.commitReviewedCharacterManagedReference(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    "actor-1",
    command,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.body, output);
  assert.deepEqual(adopted.character.sourceArtifact, source);
  assert.deepEqual(adopted.character.image, headshot);
  assert.equal(adopted.character.versions.length, 1);
  assert.deepEqual(adopted.character.versions[0].ref, body);

  const replay = await store.commitReviewedCharacterManagedReference(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    "actor-1",
    command,
  );
  assert.equal(replay.outcome, "already-adopted");

  await putArtifact(body, "tampered-current-full-body-bytes");
  await assert.rejects(
    store.commitReviewedCharacterManagedReference(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
      "actor-1",
      command,
    ),
    (error) => error.code === "stale-target",
  );
});

test("reviewed Back adoption replays when its rear authority is the archived replacement target", async () => {
  // Registry 15: Back v9 (as Back v8 did under registry 14) binds the selected
  // identity Source Artifact alone. The managed Full Body stays in inventory
  // untouched by a Back adoption, and its bytes are no authority: only the
  // Source bytes can stale a replay. That holds with more force since registry
  // 14, when Back began to ACCEPT the adopted Full Body as a selected Source:
  // a Full Body the artist did not select is inventory, not authority, so
  // tampering with it below cannot stale the replay, while the Headshot this
  // candidate was issued from can.
  const headshot = ref("selected-back-headshot.png");
  const priorBack = ref("managed-prior-back.png");
  const body = ref("managed-back-full-body.png");
  const output = ref("reviewed-back.png");
  const sourceIdentity = await putArtifact(headshot, "back-headshot-identity-bytes");
  const priorBackIdentity = await putArtifact(priorBack, "prior-back-orientation-bytes");
  await putArtifact(body, "back-full-body-inventory-bytes");
  const outputIdentity = await putArtifact(output, "reviewed-back-output-bytes");
  const source = sourceFor(headshot, sourceIdentity, {
    provenance: "generated-derivative",
    selectedFrom: { kind: "managed-view", view: "headshot" },
  });
  const revision = "2026-07-18T02:20:00.000Z";
  await seed(character({
    image: headshot,
    sourceArtifact: source,
    views: { headshot, back: priorBack, body },
    versions: [],
    updatedAt: revision,
  }));
  const candidate = backCandidate(
    source,
    priorBack,
    priorBackIdentity,
    revision,
  );
  assert.equal(
    candidate.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  const command = reviewedSideCommit(candidate, output, outputIdentity);

  const adopted = await store.commitReviewedCharacterManagedReference(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    "actor-1",
    command,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.back, output);
  assert.deepEqual(adopted.character.views.body, body);
  assert.deepEqual(adopted.character.sourceArtifact, source);
  assert.equal(adopted.character.versions.length, 1);
  assert.deepEqual(adopted.character.versions[0].ref, priorBack);

  const replay = await store.commitReviewedCharacterManagedReference(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    "actor-1",
    command,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.character.versions.length, 1);
  assert.deepEqual(replay.character.views.body, body);

  await putArtifact(body, "tampered-back-full-body-inventory-bytes");
  const replayAfterBodyChange = await store.commitReviewedCharacterManagedReference(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    "actor-1",
    command,
  );
  assert.equal(replayAfterBodyChange.outcome, "already-adopted");
  assert.deepEqual(replayAfterBodyChange.character.views.body, body);

  await putArtifact(headshot, "tampered-back-headshot-identity-bytes");
  await assert.rejects(
    store.commitReviewedCharacterManagedReference(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
      "actor-1",
      command,
    ),
    (error) => error.code === "stale-source",
  );
});

test("reviewed Side adoption fails closed on revision, Source, target, and output drift", async () => {
  const front = ref("upload-front-source.png");
  const side = ref("prior-side.png");
  const output = ref("reviewed-side.png");
  const sourceIdentity = await putArtifact(front, "front-source-bytes");
  const sideIdentity = await putArtifact(side, "prior-side-bytes");
  const outputIdentity = await putArtifact(output, "reviewed-side-bytes");
  const source = sourceFor(front, sourceIdentity);
  const revision = "2026-07-14T10:00:00.000Z";
  const candidate = sideCandidate(source, {
    state: "present",
    ref: side,
    artifactId: `sha256:${sideIdentity.sha256}`,
    artifactSha256: sideIdentity.sha256,
    byteLength: sideIdentity.byteLength,
  }, revision);
  const command = reviewedSideCommit(candidate, output, outputIdentity);

  await seed(character({
    image: front,
    sourceArtifact: source,
    views: { front, side },
    versions: [],
    updatedAt: "2026-07-14T10:00:01.000Z",
  }));
  await assert.rejects(
    store.commitReviewedCharacterSideReference("actor-1", command),
    (error) => error.code === "stale-revision",
  );

  await seed(character({
    image: front,
    sourceArtifact: { ...source, artifactSha256: "e".repeat(64), artifactId: `sha256:${"e".repeat(64)}` },
    views: { front, side },
    versions: [],
    updatedAt: revision,
  }));
  await assert.rejects(
    store.commitReviewedCharacterSideReference("actor-1", command),
    (error) => error.code === "stale-source",
  );

  await seed(character({
    image: front,
    sourceArtifact: source,
    views: { front },
    versions: [],
    updatedAt: revision,
  }));
  await assert.rejects(
    store.commitReviewedCharacterSideReference("actor-1", command),
    (error) => error.code === "stale-target",
  );

  await seed(character({
    image: front,
    sourceArtifact: source,
    views: { front, side },
    versions: [],
    updatedAt: revision,
  }));
  await putArtifact(output, "tampered-reviewed-side");
  await assert.rejects(
    store.commitReviewedCharacterSideReference("actor-1", command),
    (error) => error.code === "output-drift",
  );
  const unchanged = await store.getCharacter("actor-1");
  assert.deepEqual(unchanged.views.side, side);
  assert.deepEqual(unchanged.sourceArtifact, source);
  assert.equal(unchanged.versions.length, 0);
});

test("removing the selected default look clears its authority atomically", async () => {
  const looks = [
    {
      id: "look-a",
      name: "A",
      description: "look a",
      image: null,
      promptId: null,
    },
    {
      id: "look-b",
      name: "B",
      description: "look b",
      image: null,
      promptId: null,
    },
  ];
  await seed(character({ looks, defaultLookId: "look-a" }));

  const selected = await store.setDefaultCharacterLook("actor-1", "look-b");
  assert.equal(selected.defaultLookId, "look-b");
  await assert.rejects(
    store.setDefaultCharacterLook("actor-1", "look-missing"),
    (error) => error.code === "look-not-found",
  );
  assert.equal((await store.getCharacter("actor-1")).defaultLookId, "look-b");

  const removed = await store.removeLook("actor-1", "look-b");
  assert.equal(removed.defaultLookId, null);
  assert.deepEqual(removed.looks.map((look) => look.id), ["look-a"]);
  assert.equal((await persisted()).defaultLookId, null);
});

test("generic metadata edits cannot mutate source, inventory, render, seed, or look authority", async () => {
  const sourceRef = ref("upload-front-source.png");
  const sourceIdentity = await putArtifact(sourceRef, "selected-source");
  const source = sourceFor(sourceRef, sourceIdentity);
  const original = character({
    name: "Before",
    image: sourceRef,
    sourceArtifact: source,
    views: { front: sourceRef },
    pending: [{ view: "side", promptId: "live-prompt" }],
    promptId: "legacy-live",
    seed: 123,
    looks: [
      {
        id: "look-a",
        name: "Look A",
        description: "",
        image: null,
        promptId: null,
      },
    ],
    defaultLookId: "look-a",
  });
  await seed(original);

  await store.updateCharacter("actor-1", {
    name: "After",
    image: ref("untrusted.png"),
    sourceArtifact: null,
    views: { front: ref("untrusted.png") },
    pending: [],
    promptId: null,
    seed: 999,
    looks: [],
    defaultLookId: null,
  });

  const saved = await store.getCharacter("actor-1");
  assert.equal(saved.name, "After");
  assert.deepEqual(saved.image, original.image);
  assert.deepEqual(saved.sourceArtifact, original.sourceArtifact);
  assert.deepEqual(saved.views, original.views);
  assert.deepEqual(saved.pending, original.pending);
  assert.equal(saved.promptId, original.promptId);
  assert.equal(saved.seed, original.seed);
  assert.deepEqual(saved.looks, original.looks);
  assert.equal(saved.defaultLookId, original.defaultLookId);
});
