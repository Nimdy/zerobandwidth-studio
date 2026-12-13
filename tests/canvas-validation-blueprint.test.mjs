import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import fs from "node:fs/promises";
import { test } from "node:test";

import {
  buildCanvasValidationBlueprint,
  selectCanvasValidationAssets,
} from "@/lib/projects/canvas-validation-blueprint";
import {
  finalizeCanvasValidationPreflight,
  readCanvasValidationPreflight,
} from "@/lib/projects/canvas-validation-preflight-server";
import { mkAsset, mkProject, ref } from "./helpers.mjs";

const SHA = "a".repeat(64);
const ARTIFACT = Object.freeze({
  ref: ref("headshot.png", "character-library/actor"),
  artifactId: `sha256:${SHA}`,
  artifactSha256: SHA,
  byteLength: 12_345,
  provenance: "generated-derivative",
  selectedFrom: { kind: "managed-view", view: "headshot" },
  selectedAt: "2026-07-18T12:00:00.000Z",
});

function character() {
  return {
    id: "actor",
    name: "Actor",
    description: "an adult performer with dark curly hair",
    image: ARTIFACT.ref,
    sourceArtifact: ARTIFACT,
    views: {
      headshot: ARTIFACT.ref,
      body: ref("body.png", "character-library/actor"),
    },
    looks: [
      {
        id: "look-reviewed",
        name: "Reviewed look",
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
      },
    ],
    promptId: null,
    createdAt: "2026-07-18T10:00:00.000Z",
    updatedAt: "2026-07-18T14:00:00.000Z",
  };
}

function item(id, updatedAt) {
  return {
    ...mkAsset({
    id,
    name: id,
    description: `${id} exact description`,
    image: ref(`${id}.png`, "item-library"),
    promptId: null,
    }),
    lastRenderRunId: `${id}-last-run`,
    imageRunId: `${id}-image-run`,
    renderError: null,
    createdAt: updatedAt,
    updatedAt,
  };
}

function location(id, updatedAt) {
  return {
    id,
    name: id,
    description: `${id} exact description`,
    image: ref(`${id}.png`, `location-library/${id}`),
    promptId: null,
    lastRenderRunId: `${id}-last-run`,
    imageRunId: `${id}-image-run`,
    renderError: null,
    createdAt: updatedAt,
    updatedAt,
  };
}

function fixture() {
  const project = mkProject([], {
    id: "source-project",
    slug: "source-project",
    name: "Canvas Integration Test 01",
    kind: "visual",
    keyframeEngine: undefined,
    character: null,
    location: null,
    itemIds: [],
    promptEnhance: false,
    updatedAt: "2026-07-18T15:00:00.000Z",
  });
  const characters = [character()];
  const items = [
    item("item-old", "2026-07-17T12:00:00.000Z"),
    item("item-new", "2026-07-18T12:00:00.000Z"),
  ];
  const locations = [
    location("location-old", "2026-07-17T12:00:00.000Z"),
    location("location-new", "2026-07-18T12:00:00.000Z"),
  ];
  return { project, characters, items, locations };
}

test("asset selection uses only baseline-ready and receipt-backed Canvas assets", () => {
  const input = fixture();
  const selection = selectCanvasValidationAssets(input);
  assert.equal(selection.character?.id, "actor");
  assert.equal(selection.look?.id, "look-reviewed");
  assert.deepEqual(selection.items.map((asset) => asset.id), ["item-new", "item-old"]);
  assert.deepEqual(selection.locations.map((asset) => asset.id), [
    "location-new",
    "location-old",
  ]);
  assert.deepEqual(selection.issues, []);
});

/*
 * RE-SPECIFIED 2026-08-19 with #57, from "Core 8" to three cases.
 *
 * The matrix was character x look x itemCount x locationIndex — nine cases over
 * three batches. Items and location are no longer facts a project or Shot can
 * carry (a place and a prop are prompt WORDS), so CORE-03..CORE-08 tested
 * combinations that cannot be constructed, and the whole "composite" batch went
 * with them: a composite WAS an id-bound item plus an id-bound location on top
 * of a character.
 *
 * This is a REDUCTION and is named as one. What survives is the coverage this
 * fixture always really had over the shipping lanes — the unconditioned lane,
 * identity from the Source Artifact, and identity plus a reviewed Look.
 *
 * The assertions that went with the deleted cases are NOT quietly dropped:
 * CORE-05's `location` blocker and its item bindings, and CORE-08's `cast-count`
 * refusal on an unbound composite. Each asserted a refusal that no longer has an
 * input to fire on. The property that outlives them — every case reports its own
 * readiness and its own blockers — is asserted by the three that remain.
 */
test("the validation blueprint creates compatible project batches with exact scene bindings", () => {
  const input = fixture();
  const blueprint = buildCanvasValidationBlueprint({
    sourceProject: input.project,
    selection: selectCanvasValidationAssets(input),
  });

  assert.equal(blueprint.templateId, "canvas-core-8");
  assert.equal(blueprint.version, 1);
  assert.equal(blueprint.applyAllowed, true);
  assert.equal(blueprint.sourceProject.id, "source-project");
  assert.equal(blueprint.sourceProject.disposition, "unchanged");
  assert.deepEqual(
    blueprint.batches.map((batch) => [batch.batchId, batch.keyframeEngine]),
    [
      ["plain-control", "z-image"],
      ["character", "qwen-edit"],
    ],
  );

  const cases = blueprint.batches.flatMap((batch) =>
    batch.scenes.flatMap((scene) => scene.shots),
  );
  assert.equal(cases.length, 3);
  assert.deepEqual(
    cases.map((shot) => shot.testId),
    ["CONTROL-00", "CORE-01", "CORE-02"],
  );
  assert.equal(cases[0].readiness, "ready");
  assert.equal(cases[0].animationReadiness, "after-keyframe");
  assert.deepEqual(cases[0].animationBlockers, []);
  assert.match(cases[0].prompt, /travels slowly/);
  assert.match(cases[0].prompt, /camera remains locked/i);
  assert.match(cases[0].prompt, /quiet room tone/i);
  assert.equal(cases[1].readiness, "ready");
  assert.equal(cases[1].animationReadiness, "after-keyframe");
  assert.equal(cases[2].readiness, "planning-only");
  assert.equal(cases[2].animationReadiness, "planning-only");
  assert.ok(cases[2].blockers.some((blocker) => blocker.code === "character-look"));

  assert.deepEqual(blueprint.summary, {
    projects: 2,
    scenes: 3,
    shots: 3,
    ready: 2,
    planningOnly: 1,
    blocked: 0,
  });
});

test("missing required inventory keeps the exact tests visible but disables Auto-build", () => {
  // Was starved of ITEMS and LOCATIONS. Neither is required inventory any more
  // (#57 removed both dimensions from the matrix), so starving them proves
  // nothing. The property is unchanged — missing inventory the cases actually
  // bind must keep the tests visible while disabling Auto-build — so the fixture
  // now starves the CHARACTER, which CORE-01 and CORE-02 both bind.
  const input = fixture();
  const selection = selectCanvasValidationAssets({
    ...input,
    characters: [],
  });
  const blueprint = buildCanvasValidationBlueprint({
    sourceProject: input.project,
    selection,
  });

  assert.equal(blueprint.applyAllowed, false);
  assert.ok(blueprint.issues.some((issue) => issue.code === "character-baseline"));
  assert.equal(blueprint.summary.shots, 3);
  assert.ok(blueprint.summary.blocked > 0);
  for (const shot of blueprint.batches.flatMap((batch) =>
    batch.scenes.flatMap((scene) => scene.shots),
  )) {
    assert.doesNotMatch(shot.prompt, /ITEM-|LOC-|actor|item-new|location-new/i);
  }
});

test("read-only preflight is deterministic and source-revision bound", async () => {
  const input = fixture();
  const dependencies = {
    getProject: async (id) => id === input.project.id ? input.project : null,
    getCharacters: async () => input.characters,
    getItems: async () => input.items,
    getLocations: async () => input.locations,
  };
  const first = await readCanvasValidationPreflight(input.project.id, dependencies);
  const second = await readCanvasValidationPreflight(input.project.id, dependencies);
  assert.ok(first);
  assert.equal(first.blueprintSha256, second.blueprintSha256);
  assert.match(first.blueprintSha256, /^[0-9a-f]{64}$/);
  assert.equal(await readCanvasValidationPreflight("missing", dependencies), null);

  const changed = structuredClone(first);
  delete changed.blueprintSha256;
  changed.sourceProject.updatedAt = "2026-07-18T15:00:01.000Z";
  assert.notEqual(
    finalizeCanvasValidationPreflight(changed).blueprintSha256,
    first.blueprintSha256,
  );
});

test("project workspace gates the no-GPU validation preview behind developer fixtures", async () => {
  const [workspace, component, page] = await Promise.all([
    fs.readFile(new URL("../components/artist-workspace.tsx", import.meta.url), "utf8"),
    fs.readFile(new URL("../components/canvas-validation-builder.tsx", import.meta.url), "utf8"),
    fs.readFile(new URL("../app/projects/[projectId]/page.tsx", import.meta.url), "utf8"),
  ]);
  assertOrdered(workspace, ["<CanvasValidationBuilder", "<StoryboardImport"], {
    label: "workspace mount order",
  });
  assert.match(
    workspace,
    /developerFixturesEnabled && <CanvasValidationBuilder/,
  );
  assert.match(workspace, /developerFixturesEnabled = false/);
  assert.match(page, /developerQualificationFixturesEnabled\(\)/);
  assert.match(page, /developerFixturesEnabled=\{developerQualificationFixturesEnabled\(\)\}/);
  assert.match(workspace, /Auto-built validation batch/);
  assert.match(workspace, /Back to validation suite source/);
  assert.match(workspace, /href=\{`\/projects\/\$\{project\.validationSuite\.sourceProjectId\}`\}/,
    "the provenance link uses the recorded source project, not this validation batch");
  assert.match(component, /getCanvasValidationPreflight/);
  assert.match(component, /fetchProjects/);
  assert.match(component, /const \[open, setOpen\] = useState\(false\)/);
  assert.doesNotMatch(component, /useEffect/);
  assert.match(component, /Nothing runs when a project loads/);
  assert.match(component, /Manual test tool/);
  assert.match(component, /Already built/);
  assert.match(component, /Nothing to add manually/);
  assert.match(component, /Source project stays unchanged/);
  assert.match(component, /Configuration only/);
  assert.match(component, /No GPU/);
  assert.match(component, /Keyframe ready/);
  assert.match(component, /Animation after keyframe/);
  assert.match(component, /planning-only cases stay blocked from execution/);
  assert.match(component, /buildCanvasValidationSuite/);
  assert.match(component, /Auto-build.*projects.*Shots/);
  assert.match(component, /jobsCreated.*render jobs/);
  assert.match(component, /Readback verified/);
});
