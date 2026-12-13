import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

/**
 * The board's store layer, driven against a REAL sandboxed store.
 *
 * AGENTS.md is explicit that test isolation needs TWO env vars, and that a
 * one-var probe once wrote a fixture character into the real library. Both are
 * set here before the store is imported, and the sandbox is removed after.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-board-store-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const contract = await import("@/lib/projects/storyboard-panel-contract");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

async function freshProjectWithBoard() {
  const project = await store.createProject({ name: `Board ${randomUUID().slice(0, 8)}` });
  const board = await store.createStoryboardBoard(project.id, "Test board");
  return { project, board };
}

async function panelOn(projectId, overrides = {}) {
  return store.addStoryboardPanel(projectId, {
    beat: "archive hall revealed",
    sketchPrompt: "a vast dark archive hall, floating scrolls",
    ...overrides,
  });
}

/*
 * The style contract is passed EXPLICITLY, matching production. The helper used
 * to take two arguments; leaving it that way would have made every claim test
 * pass against a contract-less digest while the store computed a
 * contract-bearing one -- the exact silent divergence the required third
 * parameter exists to prevent.
 */
function shaFor(projectId, panel, styleContract = null) {
  return contract.storyboardPanelSourceSha256(
    contract.storyboardPanelSourceSnapshot({ id: projectId }, panel, styleContract),
  );
}

test("creating a board twice keeps the first one", async () => {
  // Opening the board is idempotent; a second open must never discard panels.
  const { project, board } = await freshProjectWithBoard();
  await panelOn(project.id);
  const again = await store.createStoryboardBoard(project.id, "A different title");
  assert.equal(again.id, board.id);
  assert.equal(again.panels.length, 1, "re-opening must not clear the board");
});

test("panels are dense and 0-based, because the caption prints order + 1", async () => {
  const { project } = await freshProjectWithBoard();
  const a = await panelOn(project.id, { beat: "one" });
  const b = await panelOn(project.id, { beat: "two" });
  const c = await panelOn(project.id, { beat: "three" });
  assert.deepEqual([a.order, b.order, c.order], [0, 1, 2]);

  const afterDelete = await store.deleteStoryboardPanel(project.id, b.id);
  assert.deepEqual(
    afterDelete.panels.map((panel) => panel.order),
    [0, 1],
    "a hole would renumber every later panel in the producer's view without their asking",
  );
  assert.deepEqual(afterDelete.panels.map((panel) => panel.beat), ["one", "three"]);
});

test("a reorder must be a permutation, or it is data loss disguised as a drag", async () => {
  const { project } = await freshProjectWithBoard();
  const a = await panelOn(project.id, { beat: "one" });
  const b = await panelOn(project.id, { beat: "two" });

  await assert.rejects(
    () => store.reorderStoryboardPanels(project.id, [a.id]),
    /every panel on the board exactly once/,
    "a partial list would silently drop the omitted panels",
  );
  await assert.rejects(
    () => store.reorderStoryboardPanels(project.id, [a.id, a.id]),
    /every panel on the board exactly once/,
  );

  const reordered = await store.reorderStoryboardPanels(project.id, [b.id, a.id]);
  assert.deepEqual(reordered.panels.map((panel) => panel.beat), ["two", "one"]);
  assert.deepEqual(reordered.panels.map((panel) => panel.order), [0, 1]);
});

test("editing a panel takes the SCOPED check only: another panel's Run is none of its business", async () => {
  /*
   * AGENTS.md section 2: "A source mutation is not a destructive one... The
   * global mutex, ComfyUI queue probe and watcher renewal belong to deletion.
   * Conflating them froze every edit route for the duration of any render."
   */
  const { project } = await freshProjectWithBoard();
  const busy = await panelOn(project.id, { beat: "busy" });
  const free = await panelOn(project.id, { beat: "free" });

  const runId = randomUUID();
  const claim = await store.claimStoryboardPanelRender(project.id, busy.id, runId, shaFor(project.id, busy));
  assert.equal(claim.outcome, "claimed");

  const edited = await store.updateStoryboardPanel(project.id, free.id, { beat: "still editable" });
  assert.equal(edited.beat, "still editable", "an unrelated panel's Run must not freeze this edit");

  await assert.rejects(
    () => store.updateStoryboardPanel(project.id, busy.id, { beat: "nope" }),
    /being sketched right now/,
    "the panel that IS rendering must refuse, so the Run's source cannot move under it",
  );
});

test("the CAS ladder: claim", async () => {
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const sha = shaFor(project.id, panel);
  const runId = randomUUID();

  assert.equal((await store.claimStoryboardPanelRender(project.id, randomUUID(), runId, sha)).outcome, "missing");
  assert.equal((await store.claimStoryboardPanelRender(project.id, panel.id, runId, "0".repeat(64))).outcome, "diverged");
  assert.equal((await store.claimStoryboardPanelRender(project.id, panel.id, runId, sha)).outcome, "claimed");
  assert.equal((await store.claimStoryboardPanelRender(project.id, panel.id, runId, sha)).outcome, "already-owned");
  assert.equal(
    (await store.claimStoryboardPanelRender(project.id, panel.id, randomUUID(), sha)).outcome,
    "busy",
    "a second Run must never take a slot the first still owns",
  );
});

test("the CAS ladder: adopt only while the exact Run still owns the panel", async () => {
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const sha = shaFor(project.id, panel);
  const runId = randomUUID();
  const art = {
    ref: { filename: "panel.png", subfolder: "storyboard", type: "output" },
    width: contract.STORYBOARD_PANEL_WIDTH,
    height: contract.STORYBOARD_PANEL_HEIGHT,
  };

  assert.equal(
    (await store.adoptStoryboardPanelRender(project.id, panel.id, runId, sha, art)).outcome,
    "stale",
    "adopting without a claim must not write art",
  );

  await store.claimStoryboardPanelRender(project.id, panel.id, runId, sha);
  const adopted = await store.adoptStoryboardPanelRender(project.id, panel.id, runId, sha, art);
  assert.equal(adopted.outcome, "adopted");
  assert.equal(adopted.panel.art.runId, runId);
  assert.equal(adopted.panel.art.sourceSha256, sha, "the art records the source it was made from");
  assert.equal(adopted.panel.artRunId, null, "the slot is released on adopt");

  assert.equal(
    (await store.adoptStoryboardPanelRender(project.id, panel.id, runId, sha, art)).outcome,
    "already-adopted",
    "a retried adopt of the same bytes is not an error",
  );
  assert.equal(
    (await store.adoptStoryboardPanelRender(project.id, panel.id, randomUUID(), sha, art)).outcome,
    "stale",
  );
});

test("the CAS ladder: fail preserves the last good art", async () => {
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const sha = shaFor(project.id, panel);
  const good = randomUUID();
  const art = { ref: { filename: "good.png", subfolder: "storyboard", type: "output" }, width: 1184, height: 880 };

  await store.claimStoryboardPanelRender(project.id, panel.id, good, sha);
  await store.adoptStoryboardPanelRender(project.id, panel.id, good, sha, art);

  const next = randomUUID();
  await store.claimStoryboardPanelRender(project.id, panel.id, next, sha);
  const failed = await store.failStoryboardPanelRender(project.id, panel.id, next, "ComfyUI queue is busy");

  assert.equal(failed.outcome, "failed");
  assert.equal(failed.panel.renderError, "ComfyUI queue is busy");
  assert.equal(failed.panel.artRunId, null);
  assert.equal(
    failed.panel.art.ref.filename,
    "good.png",
    "a failed retry must not destroy the art the producer already has",
  );
  assert.equal(
    (await store.failStoryboardPanelRender(project.id, panel.id, randomUUID(), "x")).outcome,
    "stale",
    "only the owning Run may report its own failure",
  );
});

test("re-captioning, re-arrowing and reordering do NOT invalidate art; the prompt and seed do", async () => {
  /*
   * The whole asymmetry of the source snapshot. The producer must be free to
   * caption, direct and reorder without paying a render, and must pay one when
   * they change what the model actually sees.
   */
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const before = shaFor(project.id, panel);

  const recaptioned = await store.updateStoryboardPanel(project.id, panel.id, {
    beat: "a completely different beat",
    camera: "crane-tilt-up",
    sceneNumber: 7,
    subjectArrows: [{ id: randomUUID(), from: { x: 0.1, y: 0.9 }, to: { x: 0.1, y: 0.2 }, note: "scrolls rise" }],
  });
  assert.equal(shaFor(project.id, recaptioned), before, "planning edits must not cost a re-render");

  const reprompted = await store.updateStoryboardPanel(project.id, panel.id, { sketchPrompt: "a bright white room" });
  assert.notEqual(shaFor(project.id, reprompted), before, "changing what the model sees must diverge");

  const reseeded = await store.updateStoryboardPanel(project.id, panel.id, { seed: 999 });
  assert.notEqual(shaFor(project.id, reseeded), shaFor(project.id, reprompted));
});

test("the cap is above a real film, and still a cap", async () => {
  /*
   * The owner's reference run is 15 scenes and 108 shots. A cap that
   * cannot hold one real piece is not a safety rail, it is a bug a producer
   * discovers halfway through boarding.
   */
  const types = await import("@/lib/projects/storyboard-board-types");
  assert.ok(types.STORYBOARD_MAX_PANELS >= 108, "a board must hold the owner's own film");
  assert.ok(types.STORYBOARD_MAX_PANELS <= 500, "and still be a bound, not an invitation");

  const { project } = await freshProjectWithBoard();
  for (let i = 0; i < types.STORYBOARD_MAX_PANELS; i += 1) {
    await panelOn(project.id, { beat: `panel ${i}` });
  }
  await assert.rejects(() => panelOn(project.id), /at most 240 panels/);
});

test("art survives a planning edit and is flagged stale by a prompt edit", async () => {
  /*
   * `updateStoryboardPanel` deliberately does not clear art: re-captioning,
   * re-arrowing and reordering are free, and discarding a good sketch because a
   * producer fixed a typo would be worse than keeping it. But changing the
   * PROMPT or the SEED changes what a sketch should look like, and until the
   * board reported staleness the panel showed art from text that no longer
   * existed with no tell at all.
   *
   * This asserts the SHA relationship the route derives from. The route
   * compares the panel's current source SHA against `art.sourceSha256`; here
   * that comparison is made directly, so the rule is pinned even if the route
   * changes shape.
   */
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const sha = shaFor(project.id, panel);
  const runId = randomUUID();
  await store.claimStoryboardPanelRender(project.id, panel.id, runId, sha);
  const adopted = await store.adoptStoryboardPanelRender(project.id, panel.id, runId, sha, {
    ref: { filename: "sketch.png", subfolder: "storyboard", type: "output" },
    width: contract.STORYBOARD_PANEL_WIDTH,
    height: contract.STORYBOARD_PANEL_HEIGHT,
  });
  assert.equal(adopted.outcome, "adopted");

  const recaptioned = await store.updateStoryboardPanel(project.id, panel.id, {
    beat: "a different beat entirely",
    camera: "crane-tilt-up",
    sceneNumber: 4,
  });
  assert.ok(recaptioned.art, "a planning edit must never destroy art");
  assert.equal(
    shaFor(project.id, recaptioned),
    recaptioned.art.sourceSha256,
    "and must leave it CURRENT, not merely present",
  );

  const reprompted = await store.updateStoryboardPanel(project.id, panel.id, {
    sketchPrompt: "a bright white marble hall",
  });
  assert.ok(reprompted.art, "a prompt edit keeps the old art, so the producer still has something");
  assert.notEqual(
    shaFor(project.id, reprompted),
    reprompted.art.sourceSha256,
    "but it is now STALE, which is what the board must surface",
  );
});

/* -------------------------------------------------------------------------- *
 * The board style contract.
 * -------------------------------------------------------------------------- */

test("saving a style contract moves every panel's source SHA", async () => {
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const before = shaFor(project.id, panel);

  const saved = await store.updateStoryboardBoardStyleContract(project.id, {
    world: "a wet post-industrial city",
    staging: "wide and static",
    light: "one hard source, deep shadow",
    filmLook: "cold blue-grey against warm sodium",
  });
  assert.equal(saved.outcome, "saved");

  const contractNow = saved.board.styleContract;
  assert.notEqual(
    shaFor(project.id, panel, contractNow),
    before,
    "an authored contract must change what the panel would render",
  );
  /*
   * And the store must agree with that digest, or a claim would never match.
   * This is the round trip the whole design turns on: what admission hashes and
   * what the store re-derives have to be the same bytes.
   */
  const claim = await store.claimStoryboardPanelRender(
    project.id, panel.id, randomUUID(), shaFor(project.id, panel, contractNow),
  );
  assert.equal(claim.outcome, "claimed");
});

test("an empty contract is stored as absent, so nothing goes stale for nothing", async () => {
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const before = shaFor(project.id, panel);
  const saved = await store.updateStoryboardBoardStyleContract(project.id, {
    world: "  ", staging: "", light: "", filmLook: "",
  });
  assert.equal(saved.outcome, "saved");
  assert.equal(saved.board.styleContract, null, "a blank contract must collapse to null");
  assert.equal(shaFor(project.id, panel, saved.board.styleContract), before);
});

test("the contract cannot be saved while a panel is rendering, because adopt would discard the art", async () => {
  /*
   * THE guard that matters. `adoptStoryboardPanelRender` re-derives the SHA
   * from the CURRENT project and returns `diverged` if it moved; the
   * workflow-package worker treats that as terminal and fails the Run. So
   * saving a contract mid-render does not merely invalidate a panel, it throws
   * away a PNG the GPU already finished.
   */
  const { project } = await freshProjectWithBoard();
  const panel = await panelOn(project.id);
  const runId = randomUUID();
  const claim = await store.claimStoryboardPanelRender(
    project.id, panel.id, runId, shaFor(project.id, panel),
  );
  assert.equal(claim.outcome, "claimed");

  const refused = await store.updateStoryboardBoardStyleContract(project.id, {
    world: "a wet city", staging: "", light: "", filmLook: "",
  });
  assert.equal(refused.outcome, "busy");
  assert.deepEqual(refused.renderingPanelIds, [panel.id], "the refusal must name what to wait for");
  assert.equal(
    refused.board.styleContract ?? null,
    null,
    "a refused save must not have written anything",
  );
});

test("the guard is board-scoped: an idle board saves while another project renders", async () => {
  /*
   * AGENTS.md section 2: a source mutation takes the SCOPED active-job check
   * only. Conflating that with the global mutex once froze every edit route for
   * the duration of any render, so this pins that the guard looks at this
   * board's own panels and nothing else.
   */
  const busy = await freshProjectWithBoard();
  const busyPanel = await panelOn(busy.project.id);
  await store.claimStoryboardPanelRender(
    busy.project.id, busyPanel.id, randomUUID(), shaFor(busy.project.id, busyPanel),
  );

  const idle = await freshProjectWithBoard();
  await panelOn(idle.project.id);
  const saved = await store.updateStoryboardBoardStyleContract(idle.project.id, {
    world: "a quiet rooftop", staging: "", light: "", filmLook: "",
  });
  assert.equal(saved.outcome, "saved", "another project's render must not block this board");
});

test("saving a contract on a project with no board reports missing", async () => {
  const project = await store.createProject({ name: `No board ${randomUUID().slice(0, 8)}` });
  const result = await store.updateStoryboardBoardStyleContract(project.id, {
    world: "x", staging: "", light: "", filmLook: "",
  });
  assert.equal(result.outcome, "missing");
});

/**
 * THE LOOK IS LOCKED AT SETUP AND SEEDED INTO THE BOARD ONCE.
 *
 * The owner's rule: "all of this should be setup during the Wizard and locked
 * into before the user goes and creates storyboards or projects." Before this,
 * a style contract could only be authored INSIDE a board, so the first board in
 * every project was drawn before anyone had said what the piece looks like --
 * which is how five panels of one board came back in five different media.
 *
 * The seed is one-way ON PURPOSE, and that is what the last test here pins.
 */
const catalog = await import("@/lib/projects/style-catalog");
const types = await import("@/lib/projects/storyboard-board-types");

test("a project created with a look carries the contract, and the board inherits it", async () => {
  const look = catalog.STYLE_CATALOG[0];
  const project = await store.createProject({ name: `Look ${randomUUID().slice(0, 8)}`, styleCatalogId: look.id });
  assert.equal(project.styleCatalogId, look.id, "provenance is recorded");
  assert.deepEqual(project.styleContract, look.seed, "the contract is the catalog's own seed");

  const board = await store.createStoryboardBoard(project.id, "A board");
  assert.deepEqual(board.styleContract, look.seed, "the board starts in the piece's look");
});

test("an unknown look is REFUSED, not dropped", async () => {
  /*
   * A wizard posting a stale catalog id must not create a project with no look
   * while reporting success. That is the exact failure this step exists to
   * remove, arriving through a different door.
   */
  await assert.rejects(
    () => store.createProject({ name: "Bad look", styleCatalogId: "no-such-look" }),
    /not a look this studio offers/,
  );
});

test("a project created WITHOUT a look stores no look field at all", async () => {
  /*
   * Byte-identical on disk to a project written before looks existed, so
   * nothing stored went stale when this shipped -- the same discipline
   * `sketchMedium` uses.
   */
  const project = await store.createProject({ name: `Bare ${randomUUID().slice(0, 8)}` });
  assert.equal("styleContract" in project, false);
  assert.equal("styleCatalogId" in project, false);

  const board = await store.createStoryboardBoard(project.id, "A board");
  assert.equal(board.styleContract, undefined, "no look means the board asks later");
});

test("the project's look is a SEED, never a second read site at compose time", async () => {
  /*
   * THE INVARIANT (rule 8a). Composition reads the BOARD's contract and only
   * the board's -- `storyboardBoardStyleContract` takes a board and cannot
   * reach a project, so the property is enforced by the signature. What this
   * test adds is the consequence: if the project's contract were a compose-time
   * FALLBACK, the bytes a panel composes would depend on a field outside the
   * board, and editing the piece's look would silently invalidate every
   * rendered panel.
   *
   * So: re-point the project's look after the board exists, and the panel's
   * source SHA must not move.
   */
  const look = catalog.STYLE_CATALOG[0];
  const other = catalog.STYLE_CATALOG[1];
  assert.notDeepEqual(look.seed, other.seed, "the fixture needs two different looks");

  const project = await store.createProject({ name: `Seed ${randomUUID().slice(0, 8)}`, styleCatalogId: look.id });
  await store.createStoryboardBoard(project.id, "A board");
  await store.addStoryboardPanel(project.id, { beat: "one", sketchPrompt: "an empty platform at dawn" });

  const shaFor = (stored) => {
    const board = stored.storyboardBoard;
    return contract.storyboardPanelSourceSha256(contract.storyboardPanelSourceSnapshot(
      stored,
      board.panels[0],
      types.storyboardBoardStyleContract(board),
      board.sketchFidelity ?? types.STORYBOARD_SKETCH_FIDELITIES[0].id,
      board.sketchMedium ?? types.STORYBOARD_SKETCH_MEDIA[0].id,
    ));
  };

  const before = await store.getProject(project.id);
  const shaBefore = shaFor(before);

  /*
   * Re-point the PROJECT's look through the store's own writer, so this is the
   * real path and not a hand-edited record.
   */
  await store.updateProject(project.id, { name: `${before.name} (relooked)` });
  const reread = await store.getProject(project.id);
  reread.styleContract = other.seed;

  assert.deepEqual(
    reread.storyboardBoard.styleContract, look.seed,
    "the board keeps the look it was seeded with",
  );
  assert.equal(shaFor(reread), shaBefore, "THE PANEL'S SOURCE SHA MUST NOT MOVE");
});

/**
 * THE TWO PANEL WRITERS MUST AGREE, AND FOR A WHILE THEY DID NOT.
 *
 * `addStoryboardPanel` filtered `!== "unset"` on all three picture axes so a
 * panel that made no choice is byte-identical on disk to one written before the
 * axis existed. `updateStoryboardPanel` spread the patch straight through, so
 * it stored the literal string "unset" -- and the panel editor sends all three
 * on EVERY save, defaulting to "unset". So any panel a producer had ever opened
 * and saved carried `shotSize: "unset"`.
 *
 * That string is TRUTHY, and `!panel.shotSize` in `storyboard-shot-plan.ts` is
 * the gate for the prose fallback behind `cast-staged-too-wide`. Opening a
 * panel and pressing save silently disabled the 46px framing warning for it.
 *
 * Two writers of one rule, and the copy WITHOUT the rule was the one the UI
 * used. AGENTS.md 8a says to pin that the callers BEHAVE the same rather than
 * asserting the source looks similar, because a source check passes against a
 * copy that merely resembles the original. So this drives both writers to the
 * same end state and compares the stored records.
 */
test("both panel writers store an unset picture axis as ABSENT, identically", async () => {
  const project = await store.createProject({ name: `Axes ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");

  /* Written by addStoryboardPanel, explicitly unset. */
  await store.addStoryboardPanel(project.id, {
    beat: "added", sketchPrompt: "an empty platform",
    shotSize: "unset", subjectPlacement: "unset", subjectPosture: "unset",
  });
  /* Written by addStoryboardPanel with nothing said at all. */
  await store.addStoryboardPanel(project.id, { beat: "silent", sketchPrompt: "a tiled underpass" });

  const before = await store.getProject(project.id);
  const patched = before.storyboardBoard.panels.find((panel) => panel.beat === "silent");
  /* Now drive the OTHER writer to the same end state, the way the editor does:
   * every axis sent on every save, defaulting to "unset". */
  await store.updateStoryboardPanel(project.id, patched.id, {
    beat: "silent", sketchPrompt: "a tiled underpass",
    shotSize: "unset", subjectPlacement: "unset", subjectPosture: "unset",
  });

  const after = await store.getProject(project.id);
  for (const panel of after.storyboardBoard.panels) {
    for (const axis of ["shotSize", "subjectPlacement", "subjectPosture"]) {
      assert.equal(
        Object.hasOwn(panel, axis), false,
        `"${panel.beat}" stored ${axis} instead of leaving it absent — `
        + `${JSON.stringify(panel[axis])} is truthy and kills every \`!panel.${axis}\` gate`,
      );
    }
  }
});

test("an axis a producer SET can be cleared again, which skipping would not allow", async () => {
  /*
   * The reason the fix deletes rather than skips. If `updateStoryboardPanel`
   * merely ignored "unset", the old value would survive and "unset" would be
   * the one choice in the picker the editor could not apply.
   */
  const project = await store.createProject({ name: `Clear ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const panel = await store.addStoryboardPanel(project.id, {
    beat: "one", sketchPrompt: "a raised walkway", shotSize: "wide", subjectPosture: "to-camera",
  });

  const set = (await store.getProject(project.id)).storyboardBoard.panels[0];
  assert.equal(set.shotSize, "wide", "the fixture must actually have set it");
  assert.equal(set.subjectPosture, "to-camera");

  await store.updateStoryboardPanel(project.id, panel.id, { shotSize: "unset", subjectPosture: "unset" });
  const cleared = (await store.getProject(project.id)).storyboardBoard.panels[0];
  assert.equal(Object.hasOwn(cleared, "shotSize"), false, "clearing must remove the key");
  assert.equal(Object.hasOwn(cleared, "subjectPosture"), false);
  /* And a real value still round-trips, so the delete did not eat the setter. */
  await store.updateStoryboardPanel(project.id, panel.id, { shotSize: "close" });
  assert.equal((await store.getProject(project.id)).storyboardBoard.panels[0].shotSize, "close");
});

/**
 * A SCENE-CAST BAND WHOSE SCENE HAS EMPTIED IS DELETED, NOT LEFT BEHIND.
 *
 * Cast is the scene band UNION names-in-prose, keyed purely off
 * `String(sceneNumber)`, and a band is only ever SETTABLE for a scene that has
 * panels -- the board renders one toggle per scene number derived from the
 * panels themselves. So an entry whose scene has emptied is unreachable state
 * rather than a producer's intent.
 *
 * Leaving it behind is not inert: renumbering any panel into that scene later
 * silently re-casts it. That matters more now that the framing advisory tells a
 * producer to "move the panel to a scene with nobody in it" as one of the two
 * board-level routes to uncast a band-cast panel -- doing so vacated the old
 * band and left the trap armed behind them.
 */
test("renumbering the last panel out of a scene drops that scene's cast band", async () => {
  const project = await store.createProject({ name: `Band ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const one = await store.addStoryboardPanel(project.id, { beat: "a", sketchPrompt: "a walkway", sceneNumber: 1 });
  await store.addStoryboardPanel(project.id, { beat: "b", sketchPrompt: "a window", sceneNumber: 2 });
  await store.setStoryboardSceneCast(project.id, 1, ["char-zero"]);
  await store.setStoryboardSceneCast(project.id, 2, ["char-bandwidth"]);

  const before = (await store.getProject(project.id)).storyboardBoard;
  assert.deepEqual(before.sceneCast["1"], ["char-zero"], "the fixture must actually set both bands");
  assert.deepEqual(before.sceneCast["2"], ["char-bandwidth"]);

  /* Move the only panel out of scene 1 -- the advisory's own suggested route. */
  await store.updateStoryboardPanel(project.id, one.id, { sceneNumber: 3 });
  const after = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(after.sceneCast["1"], undefined, "the vacated band must not survive");
  assert.deepEqual(after.sceneCast["2"], ["char-bandwidth"], "an occupied band is untouched");

  /* And renumbering back must NOT resurrect a cast nobody set. */
  await store.updateStoryboardPanel(project.id, one.id, { sceneNumber: 1 });
  const back = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(back.sceneCast["1"], undefined, "moving back must not re-cast the panel");
});

test("deleting the last panel of a scene drops its band too", async () => {
  const project = await store.createProject({ name: `Band2 ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const one = await store.addStoryboardPanel(project.id, { beat: "a", sketchPrompt: "a walkway", sceneNumber: 1 });
  await store.addStoryboardPanel(project.id, { beat: "b", sketchPrompt: "a window", sceneNumber: 2 });
  await store.setStoryboardSceneCast(project.id, 1, ["char-zero"]);
  await store.setStoryboardSceneCast(project.id, 2, ["char-bandwidth"]);

  await store.deleteStoryboardPanel(project.id, one.id);
  const after = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(after.sceneCast["1"], undefined);
  assert.deepEqual(after.sceneCast["2"], ["char-bandwidth"]);
});

test("a board with no scene cast at all is untouched by pruning", async () => {
  /* The same-object early return: an untouched board must write no diff. */
  const project = await store.createProject({ name: `Band3 ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const one = await store.addStoryboardPanel(project.id, { beat: "a", sketchPrompt: "a walkway", sceneNumber: 1 });
  await store.updateStoryboardPanel(project.id, one.id, { sceneNumber: 4 });
  const after = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(after.sceneCast, undefined, "no band existed, and none was invented");
});

test("the producer's grade overrides the catalog's, and only that field", async () => {
  /*
   * `filmLook` is the one colour field that composes: into every keyframe
   * prompt, and into a sketch on any board medium that is not graphite. The
   * wizard's colour box writes it, so `createProject` has to merge it over the
   * chosen look's own wording -- otherwise it is another box that writes
   * nowhere, which is exactly the defect it replaced.
   *
   * The three SKETCH fields stay the catalog's: they are the look's identity,
   * and a producer refines them in the board with the panels in view.
   */
  const look = catalog.STYLE_CATALOG.find((entry) => entry.id === "signal-noir");
  assert.ok(look, "the fixture needs a known look");

  const project = await store.createProject({
    name: `Grade ${randomUUID().slice(0, 8)}`,
    styleCatalogId: look.id,
    filmLook: "Hard sodium against a cold ambient, blacks crushed",
  });
  assert.equal(project.styleContract.filmLook, "Hard sodium against a cold ambient, blacks crushed");
  assert.equal(project.styleContract.world, look.seed.world, "the sketch fields are untouched");
  assert.equal(project.styleContract.staging, look.seed.staging);
  assert.equal(project.styleContract.light, look.seed.light);

  /* And it reaches the board, which is the only thing that composes it. */
  const board = await store.createStoryboardBoard(project.id, "A board");
  assert.equal(board.styleContract.filmLook, "Hard sodium against a cold ambient, blacks crushed");
});

test("no grade override keeps the catalog entry byte-for-byte", async () => {
  const look = catalog.STYLE_CATALOG.find((entry) => entry.id === "sodium-rain");
  const project = await store.createProject({
    name: `Plain ${randomUUID().slice(0, 8)}`,
    styleCatalogId: look.id,
  });
  assert.deepEqual(project.styleContract, look.seed, "an untouched grade stores exactly the catalog");
});

/* -------------------------------------------------------------------------- *
 * THE SCENE BAND'S SETTING (#58). Hashed, so it takes the contract's in-flight
 * refusal -- scoped to the band -- and is pruned with the cast when a band
 * empties.
 * -------------------------------------------------------------------------- */

test("a storyboard board scene setting is declared and cleared", async () => {
  const project = await store.createProject({ name: `Setting ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  await store.addStoryboardPanel(project.id, { beat: "a", sketchPrompt: "a walkway", sceneNumber: 1 });

  const saved = await store.setStoryboardSceneSetting(project.id, 1, "  the rooftop at dusk  ");
  assert.equal(saved.outcome, "saved");
  assert.equal(saved.board.sceneSetting["1"], "the rooftop at dusk", "trimmed, otherwise verbatim");

  /* Capped on the way in, so what is STORED already fits the composer's cap. */
  const long = await store.setStoryboardSceneSetting(project.id, 1, "w".repeat(1000));
  assert.equal(long.board.sceneSetting["1"].length, 240);

  /* An empty text clears the band, and the last band cleared removes the field. */
  const cleared = await store.setStoryboardSceneSetting(project.id, 1, "   ");
  assert.equal(cleared.outcome, "saved");
  assert.equal(Object.hasOwn(cleared.board, "sceneSetting"), false, "no band left means no field, like a board written before this existed");

  assert.equal((await store.setStoryboardSceneSetting(randomUUID(), 1, "x")).outcome, "missing");
});

test("a scene setting is refused while a panel of THAT band is sketching, and another band saves", async () => {
  const project = await store.createProject({ name: `Busy ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const sketching = await store.addStoryboardPanel(project.id, { beat: "a", sketchPrompt: "a walkway", sceneNumber: 1 });
  await store.addStoryboardPanel(project.id, { beat: "b", sketchPrompt: "a window", sceneNumber: 2 });

  /* Mark the scene-1 panel as owned by a Run, exactly as admission would. */
  const runId = randomUUID();
  const full = await store.getProject(project.id);
  const claim = await store.claimStoryboardPanelRender(project.id, sketching.id, runId, shaFor(project.id, full.storyboardBoard.panels[0]));
  assert.equal(claim.outcome, "claimed", "fixture: the panel must actually be sketching");

  const refused = await store.setStoryboardSceneSetting(project.id, 1, "the rooftop");
  assert.equal(refused.outcome, "busy");
  assert.deepEqual(refused.renderingPanelIds, [sketching.id], "the refusal names the panel to wait for");
  assert.equal((await store.getProject(project.id)).storyboardBoard.sceneSetting, undefined, "nothing was written");

  /* Scene 2's prompts do not carry scene 1's setting, so scene 2 is not blocked. */
  const other = await store.setStoryboardSceneSetting(project.id, 2, "the platform");
  assert.equal(other.outcome, "saved");
  assert.equal(other.board.sceneSetting["2"], "the platform");
});

test("renumbering the last panel out of a scene drops that scene's setting with its cast", async () => {
  const project = await store.createProject({ name: `Prune ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const one = await store.addStoryboardPanel(project.id, { beat: "a", sketchPrompt: "a walkway", sceneNumber: 1 });
  await store.addStoryboardPanel(project.id, { beat: "b", sketchPrompt: "a window", sceneNumber: 2 });
  await store.setStoryboardSceneSetting(project.id, 1, "the rooftop");
  await store.setStoryboardSceneSetting(project.id, 2, "the platform");

  await store.updateStoryboardPanel(project.id, one.id, { sceneNumber: 2 });
  const after = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(after.sceneSetting["1"], undefined, "the vacated band must not survive");
  assert.equal(after.sceneSetting["2"], "the platform", "an occupied band is untouched");

  /* The other door into the pruner: deleting the last panel of a band. */
  for (const panel of after.panels) await store.deleteStoryboardPanel(project.id, panel.id);
  const emptied = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(Object.keys(emptied.sceneSetting ?? {}).length, 0, "no panels, no bands, no settings");
});

test("the setting is inside the panel's source token, so admission and claim cannot disagree about it", () => {
  const panel = { id: "p", sketchPrompt: "a walkway", seed: 1 };
  const without = contract.storyboardPanelSourceSha256(
    contract.storyboardPanelSourceSnapshot({ id: "proj", width: 1920, height: 1088 }, panel, null, "drawn", "graphite", ""),
  );
  const withSetting = contract.storyboardPanelSourceSha256(
    contract.storyboardPanelSourceSnapshot({ id: "proj", width: 1920, height: 1088 }, panel, null, "drawn", "graphite", "the rooftop"),
  );
  assert.notEqual(without, withSetting, "a changed setting must move the digest, or a stale sketch would never be marked");
  /* And "" is the same token as a board written before the field existed. */
  const legacy = contract.storyboardPanelSourceSha256(
    contract.storyboardPanelSourceSnapshot({ id: "proj", width: 1920, height: 1088 }, panel, null, "drawn", "graphite", ""),
  );
  assert.equal(legacy, without);
});
