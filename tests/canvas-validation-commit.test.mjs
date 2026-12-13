import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  buildCanvasValidationBlueprint,
  selectCanvasValidationAssets,
} from "@/lib/projects/canvas-validation-blueprint";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { decideRecoveryRenderLane } from "@/lib/projects/ltx-recovery-lane";
import { mkAsset, mkProject, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-canvas-validation-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
const { commitCanvasValidationSuite } = await import("@/lib/projects/store");

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const SHA = "a".repeat(64);
const sourceArtifact = {
  ref: ref("headshot.png", "character-library/actor"),
  artifactId: `sha256:${SHA}`,
  artifactSha256: SHA,
  byteLength: 12_345,
  provenance: "generated-derivative",
  selectedFrom: { kind: "managed-view", view: "headshot" },
  selectedAt: "2026-07-18T12:00:00.000Z",
};
const character = {
  id: "actor",
  name: "Actor",
  description: "an adult performer with dark curly hair",
  image: sourceArtifact.ref,
  sourceArtifact,
  views: { headshot: sourceArtifact.ref, body: ref("body.png", "character-library/actor") },
  looks: [{
    id: "look",
    name: "Reviewed Look",
    description: "a fitted silver jacket over a charcoal shirt",
    image: ref("look.png", "character-look-previews"),
    imageProvenance: {
      version: 1,
      kind: "reviewed-character-look-adoption",
      runId: "look-run",
      sourceSha256: SHA,
      outputReceiptEventId: "receipt",
      artifactSha256: "b".repeat(64),
      byteLength: 10_000,
      humanVerdictEventId: "verdict",
      adopterId: "operator",
      adoptedAt: "2026-07-18T13:00:00.000Z",
    },
  }],
  promptId: null,
  createdAt: "2026-07-18T10:00:00.000Z",
  updatedAt: "2026-07-18T14:00:00.000Z",
};

function item(id, updatedAt) {
  return {
    ...mkAsset({
      id,
      name: id,
      description: `${id} description`,
      image: ref(`${id}.png`, "item-library"),
    }),
    lastRenderRunId: `${id}-run`,
    imageRunId: `${id}-run`,
    renderError: null,
    createdAt: updatedAt,
    updatedAt,
  };
}

function location(id, updatedAt) {
  return {
    id,
    name: id,
    description: `${id} description`,
    image: ref(`${id}.png`, `location-library/${id}`),
    promptId: null,
    lastRenderRunId: `${id}-run`,
    imageRunId: `${id}-run`,
    renderError: null,
    createdAt: updatedAt,
    updatedAt,
  };
}

function makePreflight(sourceProject) {
  const selection = selectCanvasValidationAssets({
    characters: [character],
    items: [item("item-a", "2026-07-18T12:00:00.000Z"), item("item-b", "2026-07-17T12:00:00.000Z")],
    locations: [
      location("location-a", "2026-07-18T12:00:00.000Z"),
      location("location-b", "2026-07-17T12:00:00.000Z"),
    ],
  });
  const blueprint = buildCanvasValidationBlueprint({ sourceProject, selection });
  return { ...blueprint, blueprintSha256: stableJsonSha256(blueprint) };
}

test("Auto-build atomically creates exact configuration and never mutates its source", async () => {
  const source = mkProject([], {
    id: "source-project",
    slug: "source-project",
    name: "Canvas Integration Test 01",
    kind: "visual",
    character: null,
    location: null,
    itemIds: [],
    updatedAt: "2026-07-18T15:00:00.000Z",
  });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [source], __itemsMigrated: true }),
    "utf8",
  );
  const preflight = makePreflight(source);
  const result = await commitCanvasValidationSuite(preflight);
  assert.equal(result.outcome, "created");
  assert.equal(result.projects.length, 2);

  const stored = JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8"));
  assert.equal(stored.projects.length, 3);
  assert.deepEqual(
    stored.projects.find((project) => project.id === source.id),
    JSON.parse(JSON.stringify(source)),
  );
  const created = stored.projects.filter((project) => project.id !== source.id);
  assert.deepEqual(
    created.map((project) => [
      project.validationSuite.batchId,
      project.keyframeEngine,
      project.shots.length,
    ]),
    [
      ["plain-control", "z-image", 1],
      ["character", "qwen-edit", 2],
    ],
  );
  assert.deepEqual(
    created.flatMap((project) => project.shots.map((shot) => shot.validationCase.testId)),
    ["CONTROL-00", "CORE-01", "CORE-02"],
  );
  assert.ok(created.every((project) =>
    project.validationSuite.blueprintSha256 === preflight.blueprintSha256
    && !Object.hasOwn(project, "ltxAudioDefault")
    && project.shots.every((shot) =>
      shot.status === "draft"
      && shot.stage === "idle"
      && shot.promptId === null
      && shot.keyframePromptId === null,
    ),
  ));
  assert.deepEqual(
    created.flatMap((project) =>
      project.shots.flatMap((shot) =>
        decideRecoveryRenderLane({
          project,
          shot,
          stage: "clip",
          requestedLane: "ltx-template-reference",
        }).blockers.filter((blocker) => blocker.field === "ltxAudio"),
      ),
    ),
    [],
  );
  const control = created
    .find((project) => project.validationSuite.batchId === "plain-control")
    .shots[0];
  assert.equal(control.validationCase.readiness, "ready");
  assert.equal(control.validationCase.animationReadiness, "after-keyframe");
  assert.deepEqual(control.validationCase.animationBlockers, []);
  assert.match(control.prompt, /travels slowly/);
  /*
   * The "composite" batch went with #57 — a composite WAS an id-bound item plus
   * an id-bound location on top of a character, and two of those three are no
   * longer facts a project can carry. The assertions here checked that Auto-build
   * wrote those bindings onto the created project; there is nothing left to
   * write. The batches that survive still assert their own bindings above.
   */

  const beforeReplay = await fs.readFile(path.join(tmp, "db.json"), "utf8");
  const replay = await commitCanvasValidationSuite(preflight);
  assert.equal(replay.outcome, "replayed");
  assert.equal(await fs.readFile(path.join(tmp, "db.json"), "utf8"), beforeReplay);

  const drifted = JSON.parse(beforeReplay);
  drifted.projects.find((project) =>
    project.validationSuite?.batchId === "character"
  ).shots[0].prompt = "changed after Auto-build";
  await fs.writeFile(path.join(tmp, "db.json"), JSON.stringify(drifted), "utf8");
  assert.equal((await commitCanvasValidationSuite(preflight)).outcome, "conflict");
  await fs.writeFile(path.join(tmp, "db.json"), beforeReplay, "utf8");
});

test("stale or invalid Blueprints fail before any write", async () => {
  const stored = await fs.readFile(path.join(tmp, "db.json"), "utf8");
  const source = JSON.parse(stored).projects.find((project) => project.id === "source-project");
  const stale = makePreflight({ ...source, updatedAt: "2026-07-18T15:00:01.000Z" });
  assert.equal((await commitCanvasValidationSuite(stale)).outcome, "stale");
  const invalid = { ...stale, applyAllowed: false };
  assert.equal((await commitCanvasValidationSuite(invalid)).outcome, "invalid");
  assert.equal(await fs.readFile(path.join(tmp, "db.json"), "utf8"), stored);
});
