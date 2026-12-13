import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import {
  shotCharacterSnapshot,
  shotCharacterSnapshotResolutions,
  shotCharacterSourceArtifact,
} from "@/lib/projects/prompt";
import { mkProject, mkShot } from "./helpers.mjs";

const source = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

const ref = (name) => ({
  filename: `${name}.png`,
  subfolder: "character-library",
  type: "output",
});

const sourceArtifact = (name) => {
  const sha = createHash("sha256").update(name).digest("hex");
  return {
    ref: ref(name),
    artifactId: `sha256:${sha}`,
    artifactSha256: sha,
    byteLength: name.length,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-13T12:00:00.000Z",
  };
};

const leadSnapshot = (id, sourceName = id) => ({
  characterId: id,
  description: `${id} description`,
  image: ref(sourceName),
  sourceArtifact: sourceArtifact(sourceName),
  promptId: null,
});

const sceneSnapshot = (id, sourceName = id) => ({
  characterId: id,
  name: id,
  description: `${id} description`,
  image: ref(sourceName),
  sourceArtifact: sourceArtifact(sourceName),
});

const castDescriptor = (id, sourceName = id) => ({
  name: id,
  description: `${id} description`,
  image: ref(sourceName),
  sourceArtifact: sourceArtifact(sourceName),
});


test("an explicitly chosen shot snapshot without source never falls through", () => {
  const shot = mkShot({ id: "shot-1", sceneNumber: 1 });
  shot.castMemberIds = ["shot-actor"];
  const project = mkProject([shot], {
    character: leadSnapshot("lead-actor"),
    sceneCharacters: { "1": sceneSnapshot("scene-actor") },
    castDescriptors: {
      "shot-actor": {
        name: "shot-actor",
        description: "chosen shot actor without bound source",
        image: ref("unbound-shot"),
      },
    },
  });

  const selected = shotCharacterSnapshot(project, shot);
  assert.equal(selected.characterId, "shot-actor");
  assert.equal(selected.sourceArtifact, undefined);
  assert.equal(shotCharacterSourceArtifact(project, shot), null);

  shot.castMemberIds = ["missing-descriptor"];
  assert.equal(shotCharacterSnapshot(project, shot), null);
  assert.equal(shotCharacterSourceArtifact(project, shot), null);

  shot.castMemberIds = [];
  assert.equal(shotCharacterSnapshot(project, shot), null);
  assert.equal(shotCharacterSourceArtifact(project, shot), null);
});





test("render and QA consume frozen project sources without live library lookup", async () => {
  const [stage, batch] = await Promise.all([
    source("lib/projects/render-stage-server.ts"),
    source("lib/projects/render-batch-server.ts"),
  ]);

  const resolveSnapshot = stage.indexOf(
    "const castSnapshot = shotCharacterSnapshot(project, shot)",
  );
  const rejectMissing = stage.indexOf("if (castCharId && !castSnapshot)");
  const verifyFrozen = stage.indexOf(
    "await verifiedCharacterSourceArtifact(castSnapshot?.sourceArtifact)",
  );
  assert.ok(resolveSnapshot >= 0);
  assert.ok(rejectMissing > resolveSnapshot);
  assert.ok(verifyFrozen > rejectMissing);
  assert.match(stage, /no frozen character snapshot/);
  assert.doesNotMatch(stage, /character-store/);
  assert.doesNotMatch(stage, /\bgetCharacter\s*\(/);

  /* The batch's keyframe and clip face-identity QA read the frozen shot source until 2026-12-06, when it went with
   * InsightFace (§8dz); the batch now reads no character source at all, live or frozen. */
  assert.doesNotMatch(batch, /faceSimilarity|clipIdentity|face-identity|clip-identity/);
  assert.doesNotMatch(batch, /character-store/);
  assert.doesNotMatch(batch, /\bgetCharacter\s*\(/);
});

/* -------------------------------------------------------------------------- *
 * ONE OWNER (#58, 2026-09-01). A shot's cast resolves from its own list and the
 * project's frozen descriptors, and from nothing else: the scene and project
 * origins are deleted, so a snapshot can no longer fall through to a lead.
 * -------------------------------------------------------------------------- */
test("snapshot resolution reads only the shot's own cast and the project's frozen descriptors", () => {
  const shot = mkShot({ id: "s1", castMemberIds: ["shot-actor", "unfrozen"] });
  const project = mkProject([shot], {
    castDescriptors: {
      "shot-actor": { name: "A", description: "the frozen actor", image: null,
        sourceArtifact: { artifactId: "sha256:" + "a".repeat(64), ref: { filename: "a.png", subfolder: "", type: "input" } } },
    },
  });
  const resolved = shotCharacterSnapshotResolutions(project, shot);
  assert.deepEqual(resolved.map((r) => ({ characterId: r.characterId, origin: r.origin, frozen: r.snapshot !== null })), [
    { characterId: "shot-actor", origin: "shot", frozen: true },
    /* An id with no frozen descriptor is reported, never invented and never inherited. */
    { characterId: "unfrozen", origin: "shot", frozen: false },
  ]);
  assert.deepEqual(shotCharacterSnapshotResolutions(project, mkShot({ id: "s2" })), [], "no cast, no snapshots");
});

test("character deletion is refused by frozen descriptors and shot cast alone", async () => {
  const retirement = await readFile("lib/projects/legacy-character-retirement-server.ts", "utf8");
  assert.match(retirement, /characterId in \(project\.castDescriptors \?\? \{\}\)/);
  assert.match(retirement, /shot\.castMemberIds\?\.includes\(characterId\)/);
  assert.doesNotMatch(retirement, /project\.character\b/, "the project lead is gone");
  assert.doesNotMatch(retirement, /sceneCharacters/, "the scene map is gone");
});
