import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  BAR_SECONDS,
  CAST_NAME,
  design,
  spec,
  timing,
} from "./fixtures/director-design-fixtures.mjs";

/**
 * `replaceStoryboardSection` (design §7.4, F12) against a REAL sandboxed store:
 * one scene's panels replaced under one lock and one write, or not at all.
 *
 * Every refusal is checked by reading the board back and finding it
 * byte-identical to what it was, because "all or nothing" is a claim about
 * what is on disk after a failure, not about what the function returned.
 */

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-replace-section-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const store = await import("@/lib/projects/store");
const compose = await import("@/lib/projects/planning/compose-panel");
const panelContract = await import("@/lib/projects/storyboard-panel-contract");
const boardTypes = await import("@/lib/projects/storyboard-board-types");
const contracts = await import("@/lib/projects/storyboard-board-contracts");
const packageContract = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const findingsStore = await import("@/lib/projects/board-findings-store");
const approval = await import("@/lib/projects/board-approval");
const characters = await import("@/lib/projects/character-store");
const build = await import("@/lib/projects/storyboard-build-server");
const { drawEveryPanel } = await import("./board-drawn-fixture.mjs");
const DB_FILE = path.join(dataDir, "db.json");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

/** A board with three scenes of hand panels: 1 (two), 2 (two), 3 (one). */
async function freshBoard() {
  const project = await store.createProject({ name: `Section ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "Sections");
  for (const [sceneNumber, beat] of [[1, "one-a"], [1, "one-b"], [2, "two-a"], [2, "two-b"], [3, "three-a"]]) {
    await store.addStoryboardPanel(project.id, { beat, sketchPrompt: `A hand panel for ${beat}.`, sceneNumber });
  }
  return { project, board: await store.getStoryboardBoard(project.id) };
}

/** Composed panels for scene 2, as the Director would write them. */
function composedSection(count = 3, sceneNumber = 2) {
  return Array.from({ length: count }, (_unused, slot) => {
    const result = compose.composeDirectorPanel({
      spec: spec({ sectionIndex: sceneNumber - 1, slot, beat: `planned ${slot}`, words: `The forecourt, view ${slot + 1}, the pumps standing in a row.` }),
      design: design(),
      timing: timing({ sceneNumber, bars: 2 + slot }),
      artifactId: "shots-artifact",
      runSeed: 5,
      mode: "director",
      castNames: [CAST_NAME],
    });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
    return result.panel;
  });
}

const handIds = (board, sceneNumber) => board.panels.filter((panel) => panel.sceneNumber === sceneNumber).map((panel) => panel.id);

function snapshot(board) {
  return JSON.stringify(board);
}

test("a section replaces one scene in place: dense order, other scenes untouched, plans and exact holds stored", async () => {
  const { project, board } = await freshBoard();
  const panels = composedSection(3);
  const next = await store.replaceStoryboardSection(project.id, 2, panels, board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  assert.deepEqual(next.panels.map((panel) => panel.order), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(next.panels.map((panel) => panel.beat), ["one-a", "one-b", "planned 0", "planned 1", "planned 2", "three-a"]);
  const kept = (b, beat) => b.panels.find((panel) => panel.beat === beat);
  for (const beat of ["one-a", "one-b", "three-a"]) {
    const before = kept(board, beat);
    const afterward = kept(next, beat);
    assert.equal(afterward.id, before.id);
    assert.equal(afterward.sketchPrompt, before.sketchPrompt);
  }
  const planned = next.panels.filter((panel) => panel.sceneNumber === 2);
  planned.forEach((panel, index) => {
    assert.deepEqual(panel.plan, panels[index].plan);
    assert.equal(panel.holdSeconds, (2 + index) * BAR_SECONDS, "stored exactly, bars x bar length");
    assert.equal(boardTypes.storyboardPanelHoldSeconds(panel), (2 + index) * BAR_SECONDS, "and built exactly");
    assert.equal(panel.castExcluded, true);
    assert.equal(Object.hasOwn(panel, "shotSize"), false, "unset stays absent");
    assert.equal(compose.storyboardPanelArtistEdited(panel), false);
  });
});

test("a scene with no panels yet goes before the first later scene; a last scene goes at the end", async () => {
  const { project, board } = await freshBoard();
  await store.replaceStoryboardSection(project.id, 3, [], board.updatedAt, { replaceArtistPanelIds: handIds(board, 3) });
  const emptied = await store.getStoryboardBoard(project.id);
  const inserted = await store.replaceStoryboardSection(project.id, 3, composedSection(1, 3), emptied.updatedAt);
  assert.deepEqual(inserted.panels.map((panel) => panel.beat), ["one-a", "one-b", "two-a", "two-b", "planned 0"]);
  const middle = await store.replaceStoryboardSection(project.id, 2, [], inserted.updatedAt, { replaceArtistPanelIds: handIds(inserted, 2) });
  const refilled = await store.replaceStoryboardSection(project.id, 2, composedSection(1, 2), middle.updatedAt);
  assert.deepEqual(refilled.panels.map((panel) => `${panel.sceneNumber}:${panel.beat}`), ["1:one-a", "1:one-b", "2:planned 0", "3:planned 0"]);
});

test("a stale board refuses, and nothing moves", async () => {
  const { project, board } = await freshBoard();
  /* The board's staleness is its updatedAt, to the millisecond: an edit in the same millisecond as the board's last
     write reads as no change (a full suite on the Spark did it, 2026-11-18). An artist cannot edit that fast; the test
     can, so it lets the clock move first. */
  await new Promise((resolve) => setTimeout(resolve, 2));
  await store.updateStoryboardPanel(project.id, board.panels[0].id, { beat: "edited meanwhile" });
  const current = await store.getStoryboardBoard(project.id);
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, composedSection(), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) }),
    /changed since this section was composed/,
  );
  assert.equal(snapshot(await store.getStoryboardBoard(project.id)), snapshot(current));
});

test("a panel of the scene being sketched refuses the whole section, and nothing moves", async () => {
  const { project, board } = await freshBoard();
  const busy = board.panels.find((panel) => panel.sceneNumber === 2);
  const sha = panelContract.storyboardPanelSourceSha256(panelContract.storyboardPanelSourceSnapshot({ id: project.id }, busy, null));
  assert.equal((await store.claimStoryboardPanelRender(project.id, busy.id, randomUUID(), sha)).outcome, "claimed");
  const claimed = await store.getStoryboardBoard(project.id);
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, composedSection(), claimed.updatedAt, { replaceArtistPanelIds: handIds(claimed, 2) }),
    /being sketched right now/,
  );
  assert.equal(snapshot(await store.getStoryboardBoard(project.id)), snapshot(claimed));
  /* Another scene's Run is none of this section's business. */
  const other = await store.replaceStoryboardSection(project.id, 3, composedSection(1, 3), claimed.updatedAt, { replaceArtistPanelIds: handIds(claimed, 3) });
  assert.equal(other.panels.filter((panel) => panel.sceneNumber === 3).length, 1);
});

test("one bad panel refuses the section before anything is written: all or nothing", async () => {
  const { project, board } = await freshBoard();
  const panels = composedSection(3);
  const bad = [panels[0], panels[1], { ...panels[2], beat: "   " }];
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, bad, board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) }),
    /Panel 3 of the section: Beat cannot be empty/,
  );
  const wrongScene = [panels[0], { ...panels[1], sceneNumber: 5 }];
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, wrongScene, board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) }),
    /names scene 5, not 2/,
  );
  const forged = [{ ...panels[0], sketchPrompt: `${panels[0].sketchPrompt} And more.` }];
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, forged, board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) }),
    /would read as edited by hand/,
  );
  const notAPlan = [{ ...panels[0], plan: { ...panels[0].plan, timing: "seconds" } }];
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, notAPlan, board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) }),
    /not a valid plan/,
  );
  assert.equal(snapshot(await store.getStoryboardBoard(project.id)), snapshot(board));
});

test("the artist's panels are replaced only when confirmed one by one, and a hand edit of a planned panel counts", async () => {
  const { project, board } = await freshBoard();
  const [firstHand] = handIds(board, 2);
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, composedSection(), board.updatedAt, { replaceArtistPanelIds: [firstHand] }),
    /1 panel of scene 2 was written or edited by hand \(panel 4\)/,
  );
  assert.equal(snapshot(await store.getStoryboardBoard(project.id)), snapshot(board));
  const planned = await store.replaceStoryboardSection(project.id, 2, composedSection(), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  /* A composed panel may be recomposed freely ... */
  const recomposed = await store.replaceStoryboardSection(project.id, 2, composedSection(2), planned.updatedAt);
  assert.equal(recomposed.panels.filter((panel) => panel.sceneNumber === 2).length, 2);
  /* ... until a person edits its words (R7). */
  const target = recomposed.panels.find((panel) => panel.sceneNumber === 2);
  await store.updateStoryboardPanel(project.id, target.id, { sketchPrompt: `${target.sketchPrompt} The artist's own line.` });
  const edited = await store.getStoryboardBoard(project.id);
  assert.equal(compose.storyboardPanelArtistEdited(edited.panels.find((panel) => panel.id === target.id)), true);
  await assert.rejects(
    () => store.replaceStoryboardSection(project.id, 2, composedSection(), edited.updatedAt),
    /written or edited by hand/,
  );
  const confirmed = await store.replaceStoryboardSection(project.id, 2, composedSection(), edited.updatedAt, { replaceArtistPanelIds: [target.id] });
  assert.equal(confirmed.panels.filter((panel) => panel.sceneNumber === 2).length, 3);
});

test("a browser cannot write a plan: the edit contract drops it and the writer keeps the stored one", async () => {
  const { project, board } = await freshBoard();
  const next = await store.replaceStoryboardSection(project.id, 2, composedSection(1), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const panel = next.panels.find((entry) => entry.sceneNumber === 2);
  const forged = { ...panel.plan, composedSha256: "0".repeat(64), presence: { kind: "cast", characterId: "someone", wardrobe: "full" } };
  assert.equal(Object.hasOwn(contracts.pickStoryboardPanelEdit({ beat: "renamed", plan: forged }), "plan"), false);
  await store.updateStoryboardPanel(project.id, panel.id, { beat: "renamed", plan: forged });
  const stored = (await store.getStoryboardBoard(project.id)).panels.find((entry) => entry.id === panel.id);
  assert.equal(stored.beat, "renamed");
  assert.deepEqual(stored.plan, { ...panel.plan, artistEdits: ["beat"] }, "the patch's plan never reached the store; the store recorded the edit");
  const added = await store.addStoryboardPanel(project.id, { beat: "added", sketchPrompt: "A hand panel.", plan: forged });
  assert.equal(Object.hasOwn(added, "plan"), false);
});

test("the plan is outside the CAS token: a claim hashed without it is accepted", async () => {
  const { project, board } = await freshBoard();
  const next = await store.replaceStoryboardSection(project.id, 2, composedSection(1), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const panel = next.panels.find((entry) => entry.sceneNumber === 2);
  const { plan, ...withoutPlan } = panel;
  assert.ok(plan);
  /* The store's own fingerprint, over the real project and board, with the plan taken off the panel. */
  const stored = await store.getProject(project.id);
  const sha = packageContract.storyboardPanelSketchSourceSha256Now({
    project: stored,
    projectNobody: false,
    board: stored.storyboardBoard,
    panel: withoutPlan,
    referenceCast: null,
  });
  assert.equal(sha, packageContract.storyboardPanelSketchSourceSha256Now({
    project: stored, projectNobody: false, board: stored.storyboardBoard, panel, referenceCast: null,
  }), "with and without the plan, one fingerprint");
  assert.equal((await store.claimStoryboardPanelRender(project.id, panel.id, randomUUID(), sha)).outcome, "claimed");
});

test("replacing a section clears an approval, through the one write path", async () => {
  const { project, board } = await freshBoard();
  const planned = await store.replaceStoryboardSection(project.id, 2, composedSection(1), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  /* Drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(DB_FILE, project.id);
  const approved = await store.setStoryboardBoardApproval(project.id, true);
  assert.ok(approved.approvedAt, "approved");
  const replaced = await store.replaceStoryboardSection(project.id, 2, composedSection(2), approved.updatedAt);
  assert.equal(replaced.approvedAt ?? null, null);
  assert.equal((await store.getStoryboardBoard(project.id)).approvedAt ?? null, null);
  assert.ok(planned);
});

test("an arrow, a motion line or a hold a person changed on a planned panel refuses a recompose until confirmed", async () => {
  const { project, board } = await freshBoard();
  const planned = await store.replaceStoryboardSection(project.id, 2, composedSection(2), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const panel = planned.panels.find((entry) => entry.sceneNumber === 2);
  await store.updateStoryboardPanel(project.id, panel.id, {
    motion: "He turns toward the pumps.",
    holdSeconds: 3.5,
    subjectArrows: [{ from: { x: 0.2, y: 0.5 }, to: { x: 0.8, y: 0.5 } }],
  });
  const edited = await store.getStoryboardBoard(project.id);
  const stored = edited.panels.find((entry) => entry.id === panel.id);
  assert.deepEqual(stored.plan.artistEdits, ["holdSeconds", "motion", "subjectArrows"]);
  assert.equal(compose.storyboardPanelArtistEdited(stored), false, "the words are still the composer's");
  assert.equal(compose.storyboardPanelArtistTouched(stored), true, "but the panel carries a person's work");
  const before = snapshot(edited);
  await assert.rejects(
    store.replaceStoryboardSection(project.id, 2, composedSection(2), edited.updatedAt),
    /written or edited by hand/,
  );
  assert.equal(snapshot(await store.getStoryboardBoard(project.id)), before, "nothing was replaced");
  const confirmed = await store.replaceStoryboardSection(project.id, 2, composedSection(2), edited.updatedAt, { replaceArtistPanelIds: [panel.id] });
  assert.ok(confirmed.panels.filter((entry) => entry.sceneNumber === 2).every((entry) => entry.plan && !entry.plan.artistEdits), "a fresh composition carries no edits");
});

test("a words edit on a planned panel is marked, so a reader that cannot hash still sees it", async () => {
  const { project, board } = await freshBoard();
  const planned = await store.replaceStoryboardSection(project.id, 2, composedSection(1), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const panel = planned.panels.find((entry) => entry.sceneNumber === 2);
  await store.updateStoryboardPanel(project.id, panel.id, { sketchPrompt: `${panel.sketchPrompt} A gull wheels overhead.` });
  const stored = (await store.getStoryboardBoard(project.id)).panels.find((entry) => entry.id === panel.id);
  assert.equal(boardTypes.storyboardPanelWordsMarkedEdited(stored), true);
  assert.equal(compose.storyboardPanelArtistEdited(stored), true);
});

test("a section write records the findings snapshot for the board it leaves", async () => {
  const { project, board } = await freshBoard();
  await store.replaceStoryboardSection(project.id, 2, composedSection(2), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const current = await store.getProject(project.id);
  const snapshot = findingsStore.readStoryboardBoardFindingsSnapshot(project.id, approval.storyboardBoardContentSha256(current));
  assert.ok(snapshot, "the Director write recorded what the checks find on the new board");
  assert.equal(snapshot.mode, "director");
});

test("a composed cast panel is built cast from its plan, and its keyframe text refers to him by form, never by name", async () => {
  const zero = await characters.createCharacter({ name: CAST_NAME, description: "" });
  const other = await characters.createCharacter({ name: "Bandwidth", description: "" });
  const project = await store.createProject({ name: `Cast ${randomUUID().slice(0, 8)}` });
  const board = await store.createStoryboardBoard(project.id, "Cast");
  const cast = (slot, fields) => {
    const result = compose.composeDirectorPanel({
      spec: spec({
        slot, beat: `planned ${slot}`, presence: { kind: "cast", characterId: zero.id, wardrobe: "upper" },
        frame: { kind: "size", size: "medium" }, ...fields,
      }),
      design: design({ presence: { ...design().presence, people: [{ ...design().presence.people[0], characterId: zero.id }] } }),
      timing: timing({ sceneNumber: 1, bars: 2 }),
      artifactId: "shots-artifact",
      runSeed: 5,
      mode: "director",
      castNames: [CAST_NAME],
      libraryNames: ["Bandwidth"],
    });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
    return result.panel;
  };
  const next = await store.replaceStoryboardSection(project.id, 1, [
    cast(0, { words: "He waits under the canopy." }),
    cast(1, { words: "Rain drifts through the amber light under the canopy.", placement: "left" }),
  ], board.updatedAt);
  const panels = next.panels.filter((panel) => panel.plan);
  const preview = await build.previewStoryboardBuild(project.id);
  const shots = preview.plan.shots.filter((shot) => panels.some((panel) => panel.id === shot.panelId));
  assert.deepEqual(shots.map((shot) => shot.castMemberIds), [[zero.id], [zero.id]], "the plan says who is in the shot");
  assert.deepEqual(preview.plan.warnings.filter((warning) => warning.code === "peopled-but-uncast"), []);
  for (const shot of shots) assert.doesNotMatch(shot.prompt, new RegExp(`\\b${CAST_NAME}\\b`), "no name reaches the keyframe text");
  /* An arrow places its mover by the words' own referent: "the man", never the name. */
  await store.updateStoryboardPanel(project.id, panels[1].id, { subjectArrows: [{ from: { x: 0.2, y: 0.6 }, to: { x: 0.8, y: 0.6 } }] });
  const arrowed = (await build.previewStoryboardBuild(project.id)).plan.shots.find((shot) => shot.panelId === panels[1].id);
  assert.match(arrowed.prompt, /At this first moment the man is at /);
  assert.doesNotMatch(arrowed.prompt, new RegExp(`\\b${CAST_NAME}\\b`));

  /* Once a person writes a name into the words, the words are theirs and cast like any hand panel. */
  await store.updateStoryboardPanel(project.id, panels[0].id, { sketchPrompt: "He waits while Bandwidth watches from the kiosk." });
  const edited = await build.previewStoryboardBuild(project.id);
  assert.deepEqual(edited.plan.shots.find((shot) => shot.panelId === panels[0].id).castMemberIds, [other.id]);
  assert.deepEqual(edited.plan.shots.find((shot) => shot.panelId === panels[1].id).castMemberIds, [zero.id]);
});

test("a plan written by a section carries no artist edits, whatever object the caller passed", async () => {
  const { project, board } = await freshBoard();
  const [panel] = composedSection(1);
  const forged = { ...panel, plan: { ...panel.plan, artistEdits: ["sketchPrompt"] } };
  const next = await store.replaceStoryboardSection(project.id, 2, [forged], board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const stored = next.panels.find((entry) => entry.sceneNumber === 2);
  assert.equal(Object.hasOwn(stored.plan, "artistEdits"), false);
});

test("without the server's hash, a plan the store marked edited is not trusted to cast (the browser's plan)", async () => {
  const shotPlan = await import("@/lib/projects/storyboard-shot-plan");
  const characterList = [{ id: "char-zero", name: CAST_NAME }, { id: "char-bw", name: "Bandwidth" }];
  const plan = (artistEdits) => ({
    artifactId: "a", slot: 0, placeId: null, facetId: null, presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
    composerVersion: "test", timing: "bars", composedSha256: "0".repeat(64), referent: "The man", ...(artistEdits ? { artistEdits } : {}),
  });
  const boardOf = (artistEdits) => ({
    id: "b", title: "b", createdAt: "", updatedAt: "",
    panels: [{ id: "p", order: 0, sceneNumber: 1, beat: "", sketchPrompt: "He waits while Bandwidth watches.", seed: 1, camera: "static", subjectArrows: [], plan: plan(artistEdits) }],
  });
  const castOf = (board) => shotPlan.planStoryboardShots({ board, characters: characterList }).shots[0].castMemberIds;
  assert.deepEqual(castOf(boardOf(null)), ["char-zero"], "an unmarked plan casts from its presence");
  assert.deepEqual(castOf(boardOf(["sketchPrompt"])), ["char-bw"], "a marked one casts from the words");
});

/* A section composed with one slot's words changed (review 2026-09-24: a re-projection replaced every panel). */
function composedWithSlotChanged(count, changedSlot, sceneNumber = 2) {
  return Array.from({ length: count }, (_unused, slot) => {
    const result = compose.composeDirectorPanel({
      spec: spec({ sectionIndex: sceneNumber - 1, slot, beat: `planned ${slot}`, words: slot === changedSlot ? "The forecourt, the canopy lamps burning over the pumps." : `The forecourt, view ${slot + 1}, the pumps standing in a row.` }),
      design: design(),
      timing: timing({ sceneNumber, bars: 2 + slot }),
      artifactId: "shots-artifact",
      runSeed: 5,
      mode: "director",
      castNames: [CAST_NAME],
    });
    assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
    return result.panel;
  });
}

test("a recompose keeps each slot's panel: whole when nothing changed, the same id when its words did, and no write at all when nothing did", async () => {
  const { project, board } = await freshBoard();
  const first = await store.replaceStoryboardSection(project.id, 2, composedSection(3), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const scene = (b) => b.panels.filter((panel) => panel.sceneNumber === 2);
  /* Drawn first, because a board is approved only once every panel is sketched; the scene is read back drawn. */
  await drawEveryPanel(DB_FILE, project.id);
  const before = scene(await store.getStoryboardBoard(project.id));

  /* The same section again: nothing is written, so an approval of the board stands. */
  const approved = await store.setStoryboardBoardApproval(project.id, true);
  const same = await store.replaceStoryboardSection(project.id, 2, composedSection(3), approved.updatedAt);
  assert.equal(same.updatedAt, approved.updatedAt, "no write");
  assert.ok((await store.getStoryboardBoard(project.id)).approvedAt, "the approval stands");

  /* One slot's words change: every slot keeps its id; the unchanged ones are the same panels, drawing and all. */
  const changed = await store.replaceStoryboardSection(project.id, 2, composedWithSlotChanged(3, 1), approved.updatedAt);
  const after = scene(changed);
  assert.deepEqual(after.map((panel) => panel.id), before.map((panel) => panel.id), "a slot keeps its panel's id");
  assert.equal(JSON.stringify(after[0]), JSON.stringify(before[0]), "an unchanged slot is kept whole");
  assert.equal(JSON.stringify(after[2]), JSON.stringify(before[2]));
  assert.notEqual(after[1].sketchPrompt, before[1].sketchPrompt);
  assert.equal(after[1].art, null, "a changed slot is a fresh composition, to be drawn again");
  assert.equal(after[1].createdAt, before[1].createdAt);
});

test("a panel with a built shot is removed from its scene only when confirmed", async () => {
  const { project, board } = await freshBoard();
  const planned = await store.replaceStoryboardSection(project.id, 2, composedSection(3), board.updatedAt, { replaceArtistPanelIds: handIds(board, 2) });
  const last = planned.panels.filter((panel) => panel.sceneNumber === 2)[2];
  await store.addShot(project.id, { label: "built", sceneNumber: 2, storyboardPanelId: last.id, durationSeconds: 4, prompt: last.sketchPrompt });
  const current = await store.getStoryboardBoard(project.id);
  await assert.rejects(
    store.replaceStoryboardSection(project.id, 2, composedSection(2), current.updatedAt),
    /that this write removes has a built shot \(panel \d+\)/,
  );
  assert.equal(snapshot(await store.getStoryboardBoard(project.id)), snapshot(current), "nothing moved");
  const confirmed = await store.replaceStoryboardSection(project.id, 2, composedSection(2), current.updatedAt, { replaceArtistPanelIds: [last.id] });
  assert.equal(confirmed.panels.filter((panel) => panel.sceneNumber === 2).length, 2);
});
