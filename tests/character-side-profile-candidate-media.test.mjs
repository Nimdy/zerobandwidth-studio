import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import { qwenImageEdit2511ManagedReferencePackage } from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";

// Registry 13 (2026-09-05): the live Side is v6, a SINGLE-INPUT Recipe on the
// single-reference package. The selected identity Source Artifact is Image 1
// and there is no wardrobe authority; measured three times on a being of
// light, a front-facing Full Body handed in as Image 2 made Qwen copy that
// pose and turn only the head. So every candidate this file seeds is built
// single-input under the LIVE constant with the FULL package's evidence, and
// the `supporting` media role has nothing to serve. The two-input fixture
// this file carried under registry 12 belongs to the retired v5.

const sidePackage = qwenImageEdit2511ManagedReferencePackage(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "character-side-media-"));
const inputDir = path.join(sandbox, "input");
const outputDir = path.join(sandbox, "output");
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");
await Promise.all([
  fs.mkdir(inputDir, { recursive: true }),
  fs.mkdir(outputDir, { recursive: true }),
]);

const record = await import("@/lib/projects/character-side-profile-candidate-record");
const store = await import("@/lib/projects/character-side-profile-candidate-store");
const mediaServer = await import(
  "@/lib/projects/character-side-profile-candidate-media-server"
);
const localIdentity = await import("@/lib/projects/local-artifact-identity");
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
const packageEvidence = {
  // Registry 15 (2026-09-05): the live Side's package facts come from the
  // adapter (a declared canvas on the project-keyframe fork), never an
  // official-full literal, which the candidate record now refuses.
  artifactId: sidePackage.packageId,
  revisionId: sidePackage.packageRevision,
  rawSourceSha256: sidePackage.rawSourceSha256,
  sourceGraphSha256: sidePackage.sourceGraphSha256,
  modelManifestSha256: sidePackage.modelManifestSha256,
  operationalStatusAtIssue: "unverified",
};

async function makeCandidate({ withTarget = true } = {}) {
  const characterId = `media-${randomUUID()}`;
  const sourceBytes = Buffer.from(`exact source ${characterId}`);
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
    targetBytes = Buffer.from(`exact target ${characterId}`);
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
  const candidate = record.createCharacterSideProfileCandidate({
    characterId,
    characterRevision: `revision-${randomUUID()}`,
    sourceArtifact: {
      ref: sourceRef,
      artifactId: `sha256:${digest(sourceBytes)}`,
      artifactSha256: digest(sourceBytes),
      byteLength: sourceBytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-14T14:00:00.000Z",
    },
    targetSlot,
    packageEvidence,
  });
  store.insertCharacterSideProfileCandidate(candidate);
  return {
    candidate,
    characterId,
    sourceBytes,
    sourceFile,
    targetBytes,
  };
}

test("candidate media serves exact source and target response bytes, and the single-input Side records no supporting media", async () => {
  const seeded = await makeCandidate();
  assert.equal("supportingArtifacts" in seeded.candidate, false);
  const source = await mediaServer.readCharacterSideProfileCandidateMedia(
    seeded.characterId,
    seeded.candidate.id,
    "source",
  );
  assert.deepEqual(Buffer.from(source.bytes), seeded.sourceBytes);
  assert.equal(source.sha256, digest(seeded.sourceBytes));
  assert.equal(source.contentType, "image/png");

  const sourceResponse = await mediaRoute.GET(
    new Request("http://localhost/candidate/source"),
    {
      params: Promise.resolve({
        targetView: "side",
        id: seeded.characterId,
        candidateId: seeded.candidate.id,
        role: "source",
      }),
    },
  );
  assert.equal(sourceResponse.status, 200);
  assert.equal(sourceResponse.headers.get("content-type"), "image/png");
  assert.equal(
    sourceResponse.headers.get("x-content-sha256"),
    digest(seeded.sourceBytes),
  );
  assert.deepEqual(
    Buffer.from(await sourceResponse.arrayBuffer()),
    seeded.sourceBytes,
  );

  const supportingResponse = await mediaRoute.GET(
    new Request("http://localhost/candidate/supporting"),
    {
      params: Promise.resolve({
        targetView: "side",
        id: seeded.characterId,
        candidateId: seeded.candidate.id,
        role: "supporting",
      }),
    },
  );
  assert.equal(supportingResponse.status, 404);
  assert.equal(supportingResponse.headers.get("cache-control"), "no-store");
  const supportingBody = await supportingResponse.json();
  assert.equal(supportingBody.code, "not-found");
  assert.match(supportingBody.error, /no supporting artifact at index 0/);

  const response = await mediaRoute.GET(
    new Request("http://localhost/candidate/source"),
    {
      params: Promise.resolve({
        targetView: "side",
        id: seeded.characterId,
        candidateId: seeded.candidate.id,
        role: "target",
      }),
    },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-content-sha256"), digest(seeded.targetBytes));
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), seeded.targetBytes);
});

test("candidate media substitutes no live bytes after same-path drift", async () => {
  const seeded = await makeCandidate();
  await fs.writeFile(seeded.sourceFile, Buffer.from("same path, different pixels"));
  await assert.rejects(
    mediaServer.readCharacterSideProfileCandidateMedia(
      seeded.characterId,
      seeded.candidate.id,
      "source",
    ),
    (error) => error.code === "artifact-drift" && error.status === 409,
  );

  const response = await mediaRoute.GET(
    new Request("http://localhost/candidate/source"),
    {
      params: Promise.resolve({
        targetView: "side",
        id: seeded.characterId,
        candidateId: seeded.candidate.id,
        role: "source",
      }),
    },
  );
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).code, "artifact-drift");
});

test("candidate identity and media reject an intermediate symlink escaping the configured root", async () => {
  const characterId = `escape-${randomUUID()}`;
  const outsideDirectory = path.join(sandbox, `outside-${randomUUID()}`);
  const outsideBytes = Buffer.from(`outside bytes ${characterId}`);
  const filename = "escaped-source.png";
  await fs.mkdir(outsideDirectory, { recursive: true });
  await fs.writeFile(path.join(outsideDirectory, filename), outsideBytes);

  const linkedSubfolder = `linked-${randomUUID()}`;
  await fs.symlink(
    outsideDirectory,
    path.join(outputDir, linkedSubfolder),
    "dir",
  );
  const sourceRef = {
    filename,
    subfolder: linkedSubfolder,
    type: "output",
  };
  const candidate = record.createCharacterSideProfileCandidate({
    characterId,
    characterRevision: `revision-${randomUUID()}`,
    sourceArtifact: {
      ref: sourceRef,
      artifactId: `sha256:${digest(outsideBytes)}`,
      artifactSha256: digest(outsideBytes),
      byteLength: outsideBytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-14T14:00:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence,
  });
  store.insertCharacterSideProfileCandidate(candidate);

  await assert.rejects(
    localIdentity.identifyLocalArtifact(sourceRef),
    /inside its configured ComfyUI root/,
  );
  await assert.rejects(
    mediaServer.readCharacterSideProfileCandidateMedia(
      characterId,
      candidate.id,
      "source",
    ),
    (error) => error.code === "artifact-drift" && error.status === 409,
  );
});

test("candidate identity and media reject an in-root hardlink alias", async () => {
  const characterId = `hardlink-${randomUUID()}`;
  const outsideDirectory = path.join(sandbox, `hardlink-origin-${randomUUID()}`);
  const outsideBytes = Buffer.from(`hardlinked outside bytes ${characterId}`);
  const filename = `hardlinked-${randomUUID()}.png`;
  await fs.mkdir(outsideDirectory, { recursive: true });
  const outsideFile = path.join(outsideDirectory, filename);
  await fs.writeFile(outsideFile, outsideBytes);
  await fs.link(outsideFile, path.join(outputDir, filename));

  const sourceRef = { filename, subfolder: "", type: "output" };
  const candidate = record.createCharacterSideProfileCandidate({
    characterId,
    characterRevision: `revision-${randomUUID()}`,
    sourceArtifact: {
      ref: sourceRef,
      artifactId: `sha256:${digest(outsideBytes)}`,
      artifactSha256: digest(outsideBytes),
      byteLength: outsideBytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-14T14:00:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence,
  });
  store.insertCharacterSideProfileCandidate(candidate);

  await assert.rejects(
    localIdentity.identifyLocalArtifact(sourceRef),
    /single-link regular non-symlink file/,
  );
  await assert.rejects(
    mediaServer.readCharacterSideProfileCandidateMedia(
      characterId,
      candidate.id,
      "source",
    ),
    (error) => error.code === "artifact-drift" && error.status === 409,
  );
});

test("candidate media fails closed for foreign identity, empty targets, and roles", async () => {
  const seeded = await makeCandidate({ withTarget: false });
  await assert.rejects(
    mediaServer.readCharacterSideProfileCandidateMedia(
      "another-character",
      seeded.candidate.id,
      "source",
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );
  await assert.rejects(
    mediaServer.readCharacterSideProfileCandidateMedia(
      seeded.characterId,
      seeded.candidate.id,
      "target",
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );
  await assert.rejects(
    mediaServer.readCharacterSideProfileCandidateMedia(
      seeded.characterId,
      seeded.candidate.id,
      "prompt",
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );
  const response = await mediaRoute.GET(
    new Request("http://localhost/candidate/prompt"),
    {
      params: Promise.resolve({
        targetView: "side",
        id: seeded.characterId,
        candidateId: seeded.candidate.id,
        role: "prompt",
      }),
    },
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
});
