import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/*
 * SANDBOXED BEFORE THE STORE IS IMPORTED, and BOTH variables, because setting
 * one is how the real library got polluted once already.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "board-sha-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });
const store = await import("@/lib/projects/store");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

/**
 * THE GATE for putting a storyboard board on `Project`.
 *
 * The board is a new optional `Project` key. The whole design rests on it being
 * STRUCTURALLY INVISIBLE to every hashed surface — both keyframe source
 * snapshots enumerate the Project fields they read by hand rather than hashing
 * the whole record, so an unlisted key should not move a digest.
 *
 * "Should not" is not evidence. This asserts it against the REAL builders, with
 * a real project and a real shot, because AGENTS.md rule 5 says a hashed surface
 * is never a quick tweak and rule 4.1 says an absence is not evidence until you
 * have checked the field that carries the answer.
 *
 * If this ever fails, something began reading the board into a receipt and the
 * board must move off `Project` — do not "fix" it by changing the expected SHA.
 */
const plain = await import("@/lib/projects/project-keyframe-workflow-package-snapshot");
const conditioned = await import("@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot");
const clip = await import("@/lib/projects/ltx-reference-snapshot");

/** A board with content, so an accidental reader would produce a DIFFERENT digest. */
const BOARD = {
  version: 1,
  id: "11111111-1111-4111-8111-111111111111",
  title: "A board that must not be hashed",
  panels: [{
    id: "22222222-2222-4222-8222-222222222222",
    order: 0,
    sceneNumber: 1,
    beat: "archive hall revealed",
    sketchPrompt: "a vast dark archive hall",
    seed: 4242,
    camera: "push-in",
    subjectArrows: [{ id: "33333333-3333-4333-8333-333333333333", from: { x: 0.2, y: 0.8 }, to: { x: 0.2, y: 0.3 }, note: "scrolls rise" }],
    art: null,
    artRunId: null,
    renderError: null,
    createdAt: "2026-08-27T00:00:00.000Z",
    updatedAt: "2026-08-27T00:00:00.000Z",
  }],
  createdAt: "2026-08-27T00:00:00.000Z",
  updatedAt: "2026-08-27T00:00:00.000Z",
};

/**
 * A REAL STORE RECORD, WRITTEN BY THE REAL WRITERS, in a sandbox.
 *
 * The builders validate their input hard -- an invented project is rejected as
 * "not detached plain JSON" before any hashing happens -- so a hand-written
 * fixture would prove nothing while looking like it passed. That is why this
 * used to read `data/db.json`.
 *
 * BUT `data/db.json` IS NOT TRACKED. This gate therefore read a file that no
 * fresh clone, no CI run and no second machine has ever had, and it failed
 * unconditionally everywhere except a workstation that happened to be carrying
 * a project with a prompted shot. A gate that is red for everyone is not a
 * gate; it is noise, and noise is what people learn to skip past.
 *
 * Going through `store.createProject` and `store.addShot` keeps the property
 * that mattered -- the record is built by the writers, passes their validation,
 * and is detached plain JSON -- while making it true on any machine.
 */
async function storeProjectAndShot() {
  const created = await store.createProject({ name: "Board SHA invariance" });
  const shot = await store.addShot(created.id, {
    prompt: "a lone figure at the end of a long server aisle, wet floor",
  });
  assert.ok(shot?.prompt?.trim(), "the store did not write a prompted shot");
  const project = await store.getProject(created.id);
  assert.ok(project, "the store did not read back the project it just wrote");
  return { project, shot };
}

/**
 * And the workstation's own data too, WHEN it happens to have some.
 *
 * Kept as an extra rather than the source, because a real producer's project
 * carries combinations no fixture thinks of -- a cast pin, a sheet conditioning,
 * a look override -- and those are worth hashing when they are there. Absent, it
 * simply contributes nothing instead of failing.
 */
function liveProjectAndShot() {
  if (!existsSync("data/db.json")) return null;
  let db;
  try {
    db = JSON.parse(readFileSync("data/db.json", "utf8"));
  } catch {
    return null;
  }
  const projects = Array.isArray(db) ? db : (db.projects ?? []);
  for (const project of projects) {
    for (const shot of project.shots ?? []) {
      if (shot.prompt?.trim()) return { project, shot };
    }
  }
  return null;
}

/**
 * Every record this gate should be run against: always the store's, plus live.
 *
 * THE `store` CASE IS ASSERTED PRESENT, and that is not defensive noise. Every
 * test below is a `for` loop over this list, so an empty or live-only list on a
 * machine with no data makes the loop body never run and the gate pass GREEN
 * having checked nothing. Break-tested: without this assertion, deleting the
 * store case leaves all five tests passing.
 */
async function subjects() {
  const cases = [["store", await storeProjectAndShot()]];
  const live = liveProjectAndShot();
  if (live) cases.push(["live", live]);
  assert.ok(
    cases.some(([origin]) => origin === "store"),
    "the sandboxed store record is missing, so these loops would prove nothing",
  );
  return cases;
}

test("a storyboard PANEL LINK on a Shot moves no hashed source digest either", async () => {
  /*
   * THE SAME GATE, for the Shot field added with the processor (#78).
   *
   * `Shot.storyboardPanelId` is planning provenance, modelled on
   * `sceneBuilderProvenance`. Both keyframe snapshot builders enumerate the Shot
   * fields they read BY HAND rather than hashing the record, so an unlisted key
   * should move nothing -- and "should" is not evidence, which is the whole
   * reason this file exists.
   *
   * If this fails, something began reading the link into a receipt: move the
   * link off the Shot rather than changing an expected SHA.
   */
  const builders = [
    ["plain", plain.createProjectKeyframeWorkflowPackageSourceSnapshot, plain.projectKeyframeWorkflowPackageSourceSha256],
    ["conditioned", conditioned.createProjectKeyframeConditionedWorkflowPackageSourceSnapshot, conditioned.projectKeyframeConditionedWorkflowPackageSourceSha256],
  ];

  for (const [origin, { project, shot }] of await subjects()) {
    const linked = { ...shot, storyboardPanelId: "22222222-2222-4222-8222-222222222222" };
    const compared = [];
    const refused = [];
    for (const [name, build, digest] of builders) {
      let before;
      let after;
      try {
        before = digest(build(project, shot));
        after = digest(build(project, linked));
      } catch (error) {
        refused.push(`${name}: ${error.message.slice(0, 80)}`);
        continue;
      }
      assert.equal(after, before, `storyboardPanelId changed the ${name} keyframe source SHA (${origin})`);
      compared.push(name);
    }
    assert.ok(
      compared.length > 0,
      `no hashed surface was exercised for the ${origin} record, so this gate proved nothing. `
      + `Lanes refused: ${refused.join(" | ")}`,
    );
  }
});

test("the panel link is not producer-editable, because a browser must not fabricate provenance", () => {
  const contracts = readFileSync("lib/projects/contracts.ts", "utf8");
  const editList = contracts.slice(
    contracts.indexOf("SHOT_EDIT_FIELDS"),
    contracts.indexOf("SHOT_EDIT_FIELDS") + 1_200,
  );
  assert.ok(
    !/storyboardPanelId/.test(editList),
    "storyboardPanelId must stay out of the shot edit allowlist",
  );
});

test("a storyboard board does not move ANY hashed source digest", async () => {
 for (const [origin, { project, shot }] of await subjects()) {
  const withBoard = { ...project, storyboardBoard: BOARD };

  /*
   * Both keyframe lanes are tried, and at least ONE must actually produce a
   * digest or this test fails as vacuous. They refuse different shots -- the
   * plain lane refuses cast on any non-sheet pin, the conditioned lane is the
   * one that accepts a cast shot -- so which one runs depends on the store.
   */
  const builders = [
    ["plain", plain.createProjectKeyframeWorkflowPackageSourceSnapshot, plain.projectKeyframeWorkflowPackageSourceSha256],
    ["conditioned", conditioned.createProjectKeyframeConditionedWorkflowPackageSourceSnapshot, conditioned.projectKeyframeConditionedWorkflowPackageSourceSha256],
  ];

  const compared = [];
  const refused = [];
  for (const [name, build, digest] of builders) {
    let before;
    let after;
    try {
      before = digest(build(project, shot));
      after = digest(build(withBoard, shot));
    } catch (error) {
      // A lane refusing this shot is not a failure of this gate; it is recorded
      // so a fully-refused run reports vacuous rather than green.
      refused.push(`${name}: ${error.message.slice(0, 80)}`);
      continue;
    }
    assert.equal(after, before, `adding storyboardBoard changed the ${name} keyframe source SHA (${origin})`);
    assert.equal(typeof before, "string");
    assert.ok(before.length >= 32, `${name} produced a suspiciously short digest (${origin})`);
    compared.push(name);
  }

  assert.ok(
    compared.length > 0,
    `no hashed surface was exercised, so this gate proved nothing. Lanes refused: ${refused.join(" | ")}`,
  );
 }
});

test("the clip snapshot cannot see the board, structurally", () => {
  /*
   * `createLtxReferenceJobSnapshot` takes a Pick of exactly five Project keys.
   * That is a stronger guarantee than "it happens not to read the board": the
   * type makes the board unreachable, so a future edit that wanted it would
   * have to widen the Pick, which is a visible change in review.
   */
  const source = readFileSync("lib/projects/ltx-reference-snapshot.ts", "utf8");
  const signature = /createLtxReferenceJobSnapshot\(\s*project: Pick<Project,([^>]*)>/.exec(source);
  assert.ok(signature, "the clip snapshot must still take a Pick of named Project keys");
  assert.doesNotMatch(signature[1], /storyboardBoard/);
  for (const expected of ["id", "ltxRenderBudgetId", "negativePreset", "customNegative"]) {
    assert.match(signature[1], new RegExp(`"${expected}"`), `${expected} is part of the clip snapshot's declared surface`);
  }
});

test("the board key is absent from the generic project PATCH allowlist", () => {
  /*
   * Board writes go through dedicated routes with their own validation. If it
   * ever reached PROJECT_EDIT_FIELDS, a browser could write arbitrary board
   * JSON straight into the project record with no shape checking at all.
   */
  const contracts = readFileSync("lib/projects/contracts.ts", "utf8");
  const block = /export const PROJECT_EDIT_FIELDS = \[([\s\S]*?)\] as const;/.exec(contracts);
  assert.ok(block, "PROJECT_EDIT_FIELDS must exist");
  assert.doesNotMatch(block[1], /storyboardBoard/, "the board must not be writable by the generic project PATCH");
});
