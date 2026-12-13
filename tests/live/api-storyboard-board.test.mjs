/**
 * The storyboard sketch board, against the running server.
 *
 * WHY THIS FILE EXISTS
 *
 * The hermetic suite proves the store's functions behave, but it sandboxes the
 * store and bypasses every route -- so it cannot tell a wired board from one
 * posting at an endpoint nobody implemented. Every LIVE control on the board
 * names a test in here.
 *
 * NOTHING HERE QUEUES A RENDER. Every route below is CPU-only planning work: a
 * board record, panels, an order. Panel ART is a separate lane and belongs to a
 * governed-render test. That is also why no wrapper claims the GPU slot and why
 * this does not need an idle rig.
 *
 * The REFUSALS matter as much as the writes. A board that accepted a partial
 * reorder would silently drop panels, and a board that accepted an edit to a
 * rendering panel would move a Run's source out from under it. Both are
 * asserted.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  post,
  patch,
  del,
  createLiveProject,
  cleanupLiveProjects,
  deleteLiveProject,
  postLong,
  requireStack,
} from "./harness.mjs";

const { STORYBOARD_CAMERA_MOVES, STORYBOARD_SKETCH_ENGINES } = await import("@/lib/projects/storyboard-board-types");
const { DIRECTION_REQUIRED_MESSAGE } = await import("@/lib/projects/directions");
const CAMERA_MOVE_IDS = STORYBOARD_CAMERA_MOVES.map((move) => move.id);

const created = [];
const track = (project) => (created.push(project.id), project);

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
});

async function boardProject(suffix) {
  const project = track(await createLiveProject(suffix));
  const opened = await post(`/api/projects/${project.id}/storyboard-board`, { title: "Live board" });
  assert.equal(opened.status, 201, "opening a board must succeed");
  return project;
}

async function addPanel(projectId, body) {
  const res = await post(`/api/projects/${projectId}/storyboard-board/panels`, {
    beat: "a beat",
    sketchPrompt: "a dark hall with floating scrolls",
    ...body,
  });
  assert.equal(res.status, 201, `adding a panel must succeed, got ${res.status}`);
  return res.body.panel;
}


/* An approval names the build preview it was given (Completion Matrix P0 #5): read it, then send its hashes. */
async function approveBoard(projectId) {
  const preview = await api(`/api/projects/${projectId}/storyboard-board/build`);
  assert.equal(preview.status, 200);
  return patch(`/api/projects/${projectId}/storyboard-board`, {
    approval: true,
    expectedContentSha256: preview.body.review.contentSha256,
    expectedFindingsSha256: preview.body.review.findingsSha256,
  });
}

test("the stack is up before anything claims to have tested the board", async () => {
  const state = await requireStack();
  assert.equal(state.cockpit, true);
});

test("a storyboard board opens, reads back, and opening it twice keeps the first one", async () => {
  const project = await boardProject("board-open");

  const read = await api(`/api/projects/${project.id}/storyboard-board`);
  assert.equal(read.status, 200);
  assert.equal(read.body.board.title, "Live board");
  assert.deepEqual(read.body.board.panels, []);

  // Idempotent by construction: a double click or a retried request must never
  // discard a board full of panels.
  await addPanel(project.id, { beat: "keep me" });
  const again = await post(`/api/projects/${project.id}/storyboard-board`, { title: "A different title" });
  assert.equal(again.status, 201);
  assert.equal(again.body.board.panels.length, 1, "re-opening must not clear the board");
});

test("a storyboard board is renamed", async () => {
  const project = await boardProject("board-rename");
  const renamed = await patch(`/api/projects/${project.id}/storyboard-board`, { title: "Renamed board" });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.board.title, "Renamed board");

  const empty = await patch(`/api/projects/${project.id}/storyboard-board`, { title: "   " });
  assert.equal(empty.status, 400, "an empty title must be refused, not silently substituted");
});

test("a storyboard board style contract is saved and read back", async () => {
  /*
   * The contract composes into every panel's prompt, so this route is the one
   * board mutation that moves a hashed surface. The hermetic suite proves the
   * store's behaviour; this proves the route is wired to it.
   */
  const project = await boardProject("board-style");
  const saved = await patch(`/api/projects/${project.id}/storyboard-board`, {
    styleContract: {
      world: "post-industrial rail infrastructure, wet and empty",
      staging: "wide and static, architecture carries the frame",
      light: "one hard source, deep shadow",
      filmLook: "cold blue-grey daylight against one warm sodium source",
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.board.styleContract.world, "post-industrial rail infrastructure, wet and empty");
  assert.equal(
    saved.body.board.styleContract.filmLook,
    "cold blue-grey daylight against one warm sodium source",
    "the film's look round-trips; it reaches the keyframe always, and a colour sketch too",
  );

  /* A blank contract collapses to absent, so nothing goes stale for nothing. */
  const cleared = await patch(`/api/projects/${project.id}/storyboard-board`, {
    styleContract: { world: "", staging: "", light: "", filmLook: "" },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.board.styleContract, null);

  /* Over-length is refused rather than silently truncated: a 2xx reads as
   * confirmation of what was sent. */
  const tooLong = await patch(`/api/projects/${project.id}/storyboard-board`, {
    styleContract: { world: "x".repeat(5_000) },
  });
  assert.equal(tooLong.status, 400);

  /* And the title arm still works, because both share one PATCH. */
  const renamed = await patch(`/api/projects/${project.id}/storyboard-board`, { title: "Still renameable" });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.board.title, "Still renameable");
});

test("the board proposes style contracts from a concept", async () => {
  /*
   * Runs against the LOCAL brain on :8090, which is CPU-only and queues no GPU
   * work. Three candidates come back in about 11 seconds warm because the route
   * fans them out across llama-server's four slots.
   *
   * The assertions are deliberately about SHAPE rather than wording: a language
   * model's prose is not a fixture, and pinning its words would make this test
   * fail for the one reason that does not matter.
   */
  const project = await boardProject("board-style-candidates");
  const proposed = await post(
    `/api/projects/${project.id}/storyboard-board/style-candidates`,
    { concept: "a lone synth player on a rainy rooftop at dawn, patient and cold" },
  );
  assert.equal(proposed.status, 200);
  assert.ok(proposed.body.candidates.length > 0, "at least one direction must survive parsing");
  for (const candidate of proposed.body.candidates) {
    assert.equal(typeof candidate.title, "string");
    assert.ok(candidate.title.length > 0);
    for (const key of ["world", "staging", "light", "filmLook"]) {
      assert.equal(typeof candidate.contract[key], "string", `${key} must be text`);
    }
    assert.ok(Array.isArray(candidate.advisories));
  }

  /* Proposing writes nothing: the board must be untouched until one is saved. */
  const board = await api(`/api/projects/${project.id}/storyboard-board`);
  assert.equal(board.body.board.styleContract ?? null, null, "proposing must not write");

  const empty = await post(
    `/api/projects/${project.id}/storyboard-board/style-candidates`,
    { concept: "   " },
  );
  assert.equal(empty.status, 400, "an empty concept must be refused");
});

test("a board is approved, built into shots, and refuses a second build", async () => {
  /*
   * The processor, end to end against the running server. CPU-only planning
   * work: it queues no ComfyUI prompt and claims no GPU slot.
   *
   * The assertion that matters most is the LAST one in the first block -- a
   * built Shot must carry NO keyframe. The clip lane already refuses a Shot
   * without one, so honouring that IS the whole "shown but not allowed to
   * animate" rule; breaking it would put a graphite drawing where a producer's
   * real start frame belongs.
   */
  const project = await boardProject("board-build");
  await addPanel(project.id, { beat: "the platform", sketchPrompt: "an empty platform at dawn" });
  await addPanel(project.id, { beat: "the underpass", sketchPrompt: "a tiled underpass", camera: "push-in" });

  /* Unapproved boards are refused, so approval is a real gate rather than a mood. */
  const early = await post(`/api/projects/${project.id}/storyboard-board/build`, {});
  assert.equal(early.status, 409);

  const preview = await api(`/api/projects/${project.id}/storyboard-board/build`);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.approved, false);
  assert.equal(preview.body.plan.shots.length, 2, "the preview writes nothing but plans everything");

  /* An approval names the preview it was given (P0 #5): none is refused, and nothing is approved. */
  const unbound = await patch(`/api/projects/${project.id}/storyboard-board`, { approval: true });
  assert.equal(unbound.status, 428);
  assert.equal(unbound.body.code, "review-required");
  const approved = await approveBoard(project.id);
  assert.equal(approved.status, 200);
  assert.ok(approved.body.board.approvedAt, "approval must be recorded, not merely acted on");

  const built = await post(`/api/projects/${project.id}/storyboard-board/build`, {});
  assert.equal(built.status, 201);
  assert.equal(built.body.shots.length, 2);
  for (const shot of built.body.shots) {
    assert.equal(shot.keyframe, null, "A SKETCH IS NEVER A KEYFRAME");
    assert.equal(shot.referenceImage, null, "nor a reference image");
    assert.ok(!shot.cameraMove, "the panel's move must never reach Shot.cameraMove");
    assert.ok(shot.prompt.length > 0);
  }
  /* The move reaches the CLIP text instead, through the vocabulary's clipPhrase. */
  const moved = built.body.shots.find((shot) => /underpass/i.test(shot.prompt));
  assert.match(moved.motionPrompt, /pushes in/i);

  /* Building twice would append a second set rather than replace, so it is refused. */
  const again = await post(`/api/projects/${project.id}/storyboard-board/build`, {});
  assert.equal(again.status, 409);

  /* Approval is revocable: a board is planning state, not a receipt. */
  const withdrawn = await patch(`/api/projects/${project.id}/storyboard-board`, { approval: false });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.body.board.approvedAt, null);
});

test("the board refuses to write itself before a direction is chosen, and says how", async () => {
  /*
   * DIRECTION A / B / C COMES FIRST (#167): the people, the board and every
   * picture are made inside the chosen direction, so writing the board before
   * one is chosen is refused in those words and writes nothing. An empty
   * concept is still refused before that, as a bad request.
   */
  const project = await boardProject("board-no-direction");
  const empty = await post(`/api/projects/${project.id}/storyboard-board/generate`, { concept: "  " });
  assert.equal(empty.status, 400);
  const refused = await post(`/api/projects/${project.id}/storyboard-board/generate`, {
    concept: "a lone synth player on a rainy rooftop at dawn, patient and cold",
    sceneCount: 1,
    panelsPerScene: 1,
  });
  assert.equal(refused.status, 409, JSON.stringify(refused.body).slice(0, 300));
  assert.equal(refused.body.error, DIRECTION_REQUIRED_MESSAGE);
  const board = (await api(`/api/projects/${project.id}/storyboard-board`)).body.board;
  assert.equal(board.panels.length, 0, "a refused write leaves the board empty");
});

test("the board writes itself from a concept", { timeout: 2_400_000 }, async () => {
  /*
   * Runs against the LOCAL brain on :8090, which is CPU-only. Assertions are
   * about SHAPE and about the board's own rules, never about wording: a
   * language model's prose is not a fixture, and pinning it would make this
   * fail for the one reason that does not matter.
   *
   * The producer's real order since #167: a brief, the Director reads it, the
   * Director writes Direction A, B and C from it, the producer chooses one, and
   * only then does the board write itself. Measured on the DGX Spark
   * (2026-11-07): the read 14 s, the three directions 351 s, the board 111 s,
   * so the long writes go through `postLong`.
   */
  const project = track(await createLiveProject("board-generate", {
    brief: "A lone synth player on a rainy rooftop at dawn, patient and cold. One performer, one place, the city waking below.",
  }));
  assert.equal((await post(`/api/projects/${project.id}/storyboard-board`, { title: "Live board" })).status, 201);

  for (let pass = 0; ; pass++) {
    const bible = (await api(`/api/projects/${project.id}/bible`)).body.bible;
    if (bible.read >= bible.total) break;
    assert.ok(pass < 6, `the Director reads the brief in a few passes: ${bible.read}/${bible.total}`);
    const read = await post(`/api/projects/${project.id}/bible`, {}, { timeoutMs: 600_000 });
    assert.equal(read.status, 200, JSON.stringify(read.body).slice(0, 300));
  }

  const directions = await postLong(`/api/projects/${project.id}/storyboard-board/directions`, {}, { timeoutMs: 1_200_000 });
  assert.equal(directions.status, 200, JSON.stringify(directions.body).slice(0, 300));
  const set = directions.body.directions;
  assert.equal(set.options.length, 3, "Direction A, B and C");
  const chosen = await post(`/api/projects/${project.id}/storyboard-board/directions/choose`, {
    optionId: set.options[0].id,
    expectedCreatedAt: set.createdAt,
  });
  assert.equal(chosen.status, 200, JSON.stringify(chosen.body).slice(0, 300));
  assert.equal(chosen.body.board.directions.chosenOptionId, set.options[0].id);

  const written = await postLong(`/api/projects/${project.id}/storyboard-board/generate`, {
    concept: "a lone synth player on a rainy rooftop at dawn, patient and cold",
    sceneCount: 2,
    panelsPerScene: 2,
  }, { timeoutMs: 900_000 });
  assert.equal(written.status, 201, JSON.stringify(written.body).slice(0, 300));
  assert.ok(written.body.panels.length > 0, "at least one scene must survive parsing");

  const moves = new Set(CAMERA_MOVE_IDS);
  for (const panel of written.body.panels) {
    assert.ok(panel.beat.length > 0);
    assert.ok(panel.sketchPrompt.length > 0);
    assert.ok(moves.has(panel.camera), `${panel.camera} must be one of the board's own moves`);
    assert.ok(panel.holdSeconds >= 1 && panel.holdSeconds <= 16.04, "a hold must be renderable");
    assert.equal(panel.art, null, "generating writes text, never art");
    assert.equal(panel.artRunId, null, "and queues no Run");
    assert.ok(panel.sceneNumber >= 1);
  }

  /* A populated board is refused rather than doubled. */
  const again = await post(`/api/projects/${project.id}/storyboard-board/generate`, {
    concept: "something else entirely",
    sceneCount: 1,
    panelsPerScene: 1,
  });
  assert.equal(again.status, 409);
  assert.notEqual(again.body.error, DIRECTION_REQUIRED_MESSAGE, "refused because the board is full, not for want of a direction");
});

test("a storyboard board scene cast is declared and cleared", async () => {
  const project = await boardProject("board-scene-cast");
  const declared = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneCast: { sceneNumber: 2, characterIds: ["some-character-id"] },
  });
  assert.equal(declared.status, 200);
  assert.deepEqual(declared.body.board.sceneCast["2"], ["some-character-id"]);

  /* An empty list CLEARS the band, so "nobody declared" has one representation. */
  const cleared = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneCast: { sceneNumber: 2, characterIds: [] },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.board.sceneCast["2"], undefined);

  const badScene = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneCast: { sceneNumber: 0, characterIds: [] },
  });
  assert.equal(badScene.status, 400);

  const badCast = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneCast: { sceneNumber: 1, characterIds: "nope" },
  });
  assert.equal(badCast.status, 400);
});

test("a storyboard board scene setting is declared and cleared", async () => {
  /*
   * THE OTHER HALF OF THE BAND HEADER (#58): where the scene is, as words. Hashed
   * -- the words compose into every panel of the band -- so the busy refusal is
   * pinned hermetically in the store test, where a panel can be marked as
   * sketching without a GPU. Here: the round trip, the clear, and the 400s.
   */
  const project = await boardProject("board-scene-setting");
  const declared = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneSetting: { sceneNumber: 2, text: "  the rooftop at dusk, wet gravel, the city below.  " },
  });
  assert.equal(declared.status, 200);
  assert.equal(
    declared.body.board.sceneSetting["2"],
    "the rooftop at dusk, wet gravel, the city below.",
    "stored trimmed, otherwise verbatim",
  );

  /* An empty string CLEARS the band, so "no setting" has one representation. */
  const cleared = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneSetting: { sceneNumber: 2, text: "   " },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.board.sceneSetting?.["2"], undefined);

  const badScene = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneSetting: { sceneNumber: 0, text: "anywhere" },
  });
  assert.equal(badScene.status, 400);

  const badText = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sceneSetting: { sceneNumber: 1, text: ["not", "text"] },
  });
  assert.equal(badText.status, 400);
});

test("which library styles suit a piece is answered without a render", async () => {
  /*
   * STYLE PICKS (#118): a read over the library plus one brain choice, or a
   * direct tag match when the words name a style. Nothing is written and
   * nothing is queued; the live check is the shape and the tag match, which
   * needs no brain to answer.
   */
  const project = await boardProject("style-picks");
  const byWords = await post(`/api/projects/${project.id}/storyboard-board/style-picks`, { concept: "cel animation anime" });
  assert.equal(byWords.status, 200);
  assert.ok(Array.isArray(byWords.body.picks) && byWords.body.picks.length > 0, "the library answers tagged words");
  for (const pick of byWords.body.picks) {
    assert.ok(["style", "artist"].includes(pick.kind), `${pick.name} is a style or an artist, never a shot framing`);
    assert.ok(Array.isArray(pick.tags) && typeof pick.name === "string" && typeof pick.id === "string");
  }
  const all = await post(`/api/projects/${project.id}/storyboard-board/style-picks`, { all: true });
  assert.equal(all.status, 200);
  assert.equal(all.body.all, true);
  assert.ok(all.body.picks.length >= byWords.body.picks.length, "the whole pool is at least the picks");
  const empty = await post(`/api/projects/${project.id}/storyboard-board/style-picks`, {});
  assert.equal(empty.status, 400, "no words and not the whole library is refused");
  const busy = await api("/api/gpu/busy");
  assert.equal(busy.status, 200);
  assert.equal(busy.body.busy, null, "nothing was queued on the GPU by any of that");
});

test("a concept preview is refused when the concept does not exist, and takes no settings", async () => {
  /*
   * THE CONCEPT LANE (#118): the route's refusals need no brain and no GPU.
   * A missing concept is 404 before any package is compiled; a body with
   * settings is 400, because prompt, seed and raster are the concept's own.
   */
  const project = await boardProject("concept-preview");
  const missing = await post(`/api/projects/${project.id}/storyboard-board/concepts/no-such-concept/preview`, {});
  assert.equal(missing.status, 404);
  const settings = await post(`/api/projects/${project.id}/storyboard-board/concepts/no-such-concept/preview`, { seed: 3 });
  assert.equal(settings.status, 400);
  assert.match(settings.body.error, /takes no settings/);
  const read = await api(`/api/projects/${project.id}/storyboard-board/concepts/no-such-concept/preview`);
  assert.equal(read.status, 404);
  const busy = await api("/api/gpu/busy");
  assert.equal(busy.body.busy, null, "nothing was queued");
});

test("the sheet's words are saved, merged and cleared through the board route", async () => {
  /*
   * THE SHEET (#110): the rail and the strip around the panels on the printed
   * page. Five text fields, one PATCH, merged field by field; a blank clears.
   * Nothing here reaches a sketch or a render, so there is no busy refusal.
   */
  const project = await boardProject("board-sheet");
  const saved = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sheet: { mood: "  Primordial · Vast · Curious  ", synopsis: "Before world. Before words.", title: "ignored" },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.board.sheet, { mood: "Primordial · Vast · Curious", synopsis: "Before world. Before words." }, "trimmed, and an unknown key never reaches the store");

  const merged = await patch(`/api/projects/${project.id}/storyboard-board`, {
    sheet: { synopsis: "", handoff: "The line divides into intervals → Compile the Night" },
  });
  assert.equal(merged.status, 200);
  assert.deepEqual(merged.body.board.sheet, { mood: "Primordial · Vast · Curious", handoff: "The line divides into intervals → Compile the Night" }, "mood kept, synopsis cleared, handoff added");

  const read = await api(`/api/projects/${project.id}/storyboard-board`);
  assert.deepEqual(read.body.board.sheet, merged.body.board.sheet, "what was saved is what reads back");

  const cleared = await patch(`/api/projects/${project.id}/storyboard-board`, { sheet: { mood: "", handoff: "   " } });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.board.sheet, null, "the last field cleared leaves no sheet");

  const badType = await patch(`/api/projects/${project.id}/storyboard-board`, { sheet: { mood: 7 } });
  assert.equal(badType.status, 400);
  assert.match(badType.body.error, /Mood must be text/);
  const tooLong = await patch(`/api/projects/${project.id}/storyboard-board`, { sheet: { handoff: "h".repeat(201) } });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.error, /Handoff is 201 characters/);
  const nothing = await patch(`/api/projects/${project.id}/storyboard-board`, { sheet: { title: "not a sheet field" } });
  assert.equal(nothing.status, 400);
  const notObject = await patch(`/api/projects/${project.id}/storyboard-board`, { sheet: "words" });
  assert.equal(notObject.status, 400);
});

test("a panel's motion line is saved, cleared, and refused when too long", async () => {
  const project = await boardProject("panel-motion");
  const panel = await addPanel(project.id, { beat: "the first core", motion: "  Core beats once every phrase  " });
  assert.equal(panel.motion, "Core beats once every phrase", "trimmed on the way in");

  const edited = await patch(`/api/projects/${project.id}/storyboard-board/panels/${panel.id}`, { motion: "Rings expand" });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.panel.motion, "Rings expand");

  const cleared = await patch(`/api/projects/${project.id}/storyboard-board/panels/${panel.id}`, { motion: "" });
  assert.equal(cleared.status, 200);
  assert.equal(Object.hasOwn(cleared.body.panel, "motion"), false, "a blank clears; there is one representation of none");

  const tooLong = await patch(`/api/projects/${project.id}/storyboard-board/panels/${panel.id}`, { motion: "m".repeat(401) });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.error, /Motion is 401 characters/);
  const notText = await patch(`/api/projects/${project.id}/storyboard-board/panels/${panel.id}`, { motion: ["no"] });
  assert.equal(notText.status, 400);
});

test("a storyboard panel is added, edited and deleted", async () => {
  const project = await boardProject("panel-crud");
  const panel = await addPanel(project.id, { beat: "archive hall revealed", camera: "push-in" });
  assert.equal(panel.order, 0, "panels are dense and 0-based; the caption prints order + 1");
  assert.equal(panel.camera, "push-in");
  assert.equal(panel.art, null);
  assert.equal(panel.artRunId, null);

  const edited = await patch(
    `/api/projects/${project.id}/storyboard-board/panels/${panel.id}`,
    { beat: "a different beat", camera: "crane-tilt-up", subjectArrows: [
      { id: "arrow-1", from: { x: 0.2, y: 0.8 }, to: { x: 0.2, y: 0.3 }, note: "scrolls rise" },
    ] },
  );
  assert.equal(edited.status, 200);
  assert.equal(edited.body.panel.beat, "a different beat");
  assert.equal(edited.body.panel.camera, "crane-tilt-up");
  assert.equal(edited.body.panel.subjectArrows.length, 1);

  const removed = await del(`/api/projects/${project.id}/storyboard-board/panels/${panel.id}`);
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.board.panels, []);
});

test("a storyboard panel edit is refused when it breaks a rule", async () => {
  const project = await boardProject("panel-refusals");
  const panel = await addPanel(project.id);

  const badCamera = await patch(
    `/api/projects/${project.id}/storyboard-board/panels/${panel.id}`,
    { camera: "dolly-zoom" },
  );
  assert.equal(badCamera.status, 400, "a move the board does not offer must be refused");
  assert.match(String(badCamera.body.error), /camera move/i);

  // Outside the panel frame. The editor clamps, so this can only arrive from a
  // client that is not the editor -- which is exactly why the server checks.
  const offFrame = await patch(
    `/api/projects/${project.id}/storyboard-board/panels/${panel.id}`,
    { subjectArrows: [{ id: "a", from: { x: -1, y: 0.5 }, to: { x: 0.5, y: 0.5 }, note: "" }] },
  );
  assert.equal(offFrame.status, 400);

  // A zero-length arrow would draw nothing at all.
  const zeroLength = await patch(
    `/api/projects/${project.id}/storyboard-board/panels/${panel.id}`,
    { subjectArrows: [{ id: "a", from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.5 }, note: "" }] },
  );
  assert.equal(zeroLength.status, 400);

  const emptyBeat = await patch(
    `/api/projects/${project.id}/storyboard-board/panels/${panel.id}`,
    { beat: "   " },
  );
  assert.equal(emptyBeat.status, 400);
});

test("storyboard panels are reordered, and a partial order is refused", async () => {
  const project = await boardProject("panel-reorder");
  const first = await addPanel(project.id, { beat: "one" });
  const second = await addPanel(project.id, { beat: "two" });
  const third = await addPanel(project.id, { beat: "three" });

  const reordered = await post(`/api/projects/${project.id}/storyboard-board/panels/reorder`, {
    orderedIds: [third.id, first.id, second.id],
  });
  assert.equal(reordered.status, 200);
  assert.deepEqual(
    reordered.body.board.panels.map((panel) => panel.beat),
    ["three", "one", "two"],
  );
  assert.deepEqual(reordered.body.board.panels.map((panel) => panel.order), [0, 1, 2]);

  /*
   * A partial list has to be REFUSED rather than applied. Applying it would
   * drop the omitted panels, which is data loss disguised as a drag gesture.
   */
  const partial = await post(`/api/projects/${project.id}/storyboard-board/panels/reorder`, {
    orderedIds: [first.id],
  });
  assert.equal(partial.status, 409);
  assert.match(String(partial.body.error), /exactly once/);

  // And a duplicate-laden list of the RIGHT length is the subtle one: it would
  // render one panel twice and drop another.
  const duplicated = await post(`/api/projects/${project.id}/storyboard-board/panels/reorder`, {
    orderedIds: [first.id, first.id, second.id],
  });
  assert.equal(duplicated.status, 409);

  const stillThere = await api(`/api/projects/${project.id}/storyboard-board`);
  assert.equal(stillThere.body.board.panels.length, 3, "a refused reorder must change nothing");
});

test("the storyboard board never appears in the generic project PATCH surface", async () => {
  /*
   * Board writes go through their own routes with their own validation. If the
   * key ever reached PROJECT_EDIT_FIELDS a browser could write arbitrary board
   * JSON with no shape checking whatsoever.
   */
  const project = await boardProject("board-not-patchable");
  const attempt = await patch(`/api/projects/${project.id}`, {
    storyboardBoard: { version: 1, id: "x", title: "hijacked", panels: [], createdAt: "", updatedAt: "" },
  });
  assert.ok(attempt.status < 500, "the generic PATCH must not crash on an unknown key");

  const read = await api(`/api/projects/${project.id}/storyboard-board`);
  assert.equal(read.body.board.title, "Live board", "the generic PATCH must not have written the board");
});

test("a storyboard panel sketch is refused when the panel does not exist", async () => {
  /*
   * The cheap half of the sketch lane's contract, asserted without spending GPU
   * time: a Run for a panel that is not there must 404 rather than admitting
   * work against nothing. The rendering half belongs to a governed-render test,
   * because it queues real GPU work and needs an idle rig.
   */
  const project = await boardProject("sketch-refusals");
  const missing = await post(
    `/api/projects/${project.id}/storyboard-board/panels/00000000-0000-4000-8000-000000000000/render`,
    {},
  );
  assert.equal(missing.status, 404);
  assert.match(String(missing.body.error), /Panel not found/);

  // And the request itself takes no settings: everything comes from the panel,
  // because everything is inside the source SHA the CAS re-derives.
  const panel = await addPanel(project.id);
  const withSettings = await post(
    `/api/projects/${project.id}/storyboard-board/panels/${panel.id}/render`,
    { seed: 7 },
  );
  assert.equal(withSettings.status, 400);
  assert.match(String(withSettings.body.error), /takes no settings/);
});

test("the built shots follow their panels through the refresh route, and a bad shot list is refused", async () => {
  /*
   * A look locked AFTER the build, and a camera changed on one panel, reach
   * the shots only through this route: the build never touches a shot again.
   * CPU-only planning writes, through the same updateShot the edit route uses.
   */
  const project = await boardProject("board-refresh");
  await addPanel(project.id, { beat: "the platform", sketchPrompt: "an empty platform at dawn", camera: "static" });
  const underpass = await addPanel(project.id, { beat: "the underpass", sketchPrompt: "a tiled underpass", camera: "static" });
  assert.equal((await approveBoard(project.id)).status, 200);
  const built = await post(`/api/projects/${project.id}/storyboard-board/build`, {});
  assert.equal(built.status, 201);
  const seeds = Object.fromEntries(built.body.shots.map((shot) => [shot.id, shot.seed]));

  const inLine = await post(`/api/projects/${project.id}/storyboard-board/refresh-shots`, {});
  assert.equal(inLine.status, 200);
  assert.deepEqual([inLine.body.refreshed.length, inLine.body.unchanged], [0, 2], "fresh from the build, nothing differs");

  const locked = await patch(`/api/projects/${project.id}/storyboard-board`, {
    styleContract: { version: 3, world: "cracked circuit terrain, glowing code in the fissures", staging: "close and tactile", light: "", filmLook: "cool blue and warm amber", tags: "", styleTags: "" },
  });
  assert.equal(locked.status, 200);
  const refreshed = await post(`/api/projects/${project.id}/storyboard-board/refresh-shots`, {});
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.body.refreshed.length, 2, "both shots' words were the old look's");
  for (const shot of refreshed.body.refreshed) {
    assert.match(shot.prompt, /cracked circuit terrain/);
    assert.equal(shot.seed, seeds[shot.id], "a refresh never re-rolls a seed");
    assert.equal(shot.keyframe, null);
  }
  const again = await post(`/api/projects/${project.id}/storyboard-board/refresh-shots`, {});
  assert.deepEqual([again.body.refreshed.length, again.body.unchanged], [0, 2], "idempotent");

  const moved = await patch(`/api/projects/${project.id}/storyboard-board/panels/${underpass.id}`, { camera: "push-in" });
  assert.equal(moved.status, 200);
  const shotOfUnderpass = refreshed.body.refreshed.find((shot) => shot.storyboardPanelId === underpass.id);
  const one = await post(`/api/projects/${project.id}/storyboard-board/refresh-shots`, { shotIds: [shotOfUnderpass.id] });
  assert.equal(one.status, 200);
  assert.deepEqual(one.body.refreshed.map((shot) => shot.id), [shotOfUnderpass.id]);
  assert.match(one.body.refreshed[0].motionPrompt, /pushes in/i, "the camera reached the clip text");

  const bad = await post(`/api/projects/${project.id}/storyboard-board/refresh-shots`, { shotIds: "x" });
  assert.equal(bad.status, 400);
  const missing = await post(`/api/projects/00000000-0000-4000-8000-000000000000/storyboard-board/refresh-shots`, {});
  assert.equal(missing.status, 404);
});

test("generate all stills and animate all refuse a bad phase, and refuse a shot with no still in words", async () => {
  /*
   * The cheap half of #111's two verbs, without spending GPU time: the phase
   * is validated, a missing project is not found, and the motion verb on a
   * shot with no still is refused in the policy's words rather than admitted.
   * The stills half admits real z-image work and belongs to a governed test.
   */
  const project = await boardProject("render-all");
  await addPanel(project.id, { beat: "the platform", sketchPrompt: "an empty platform at dawn" });
  assert.equal((await approveBoard(project.id)).status, 200);
  assert.equal((await post(`/api/projects/${project.id}/storyboard-board/build`, {})).status, 201);

  const badPhase = await post(`/api/projects/${project.id}/shots/render-all`, { phase: "nope" });
  assert.equal(badPhase.status, 400);
  const badIds = await post(`/api/projects/${project.id}/shots/render-all`, { phase: "clips", shotIds: [1] });
  assert.equal(badIds.status, 400);
  const missing = await post(`/api/projects/00000000-0000-4000-8000-000000000000/shots/render-all`, { phase: "clips" });
  assert.equal(missing.status, 404);

  const clips = await post(`/api/projects/${project.id}/shots/render-all`, { phase: "clips" });
  assert.equal(clips.status, 200);
  assert.deepEqual([clips.body.admitted, clips.body.refused], [[], []], "no still: not a target of the whole-piece verb, and nothing is admitted");
  const shotId = clips.body.project.shots[0].id;
  const one = await post(`/api/projects/${project.id}/shots/render-all`, { phase: "clips", shotIds: [shotId] });
  assert.equal(one.status, 200);
  assert.deepEqual(one.body.admitted, []);
  assert.equal(one.body.refused.length, 1, "named outright, the shot is refused in words rather than admitted");
  clips.body = one.body;
  assert.match(clips.body.refused[0].reason, /needs its still first/);
  assert.ok(clips.body.project, "the project rides back so the table can redraw");
});

test("the board writer takes a pasted treatment up to 6,000 characters and refuses longer in words", async () => {
  /*
   * The owner's standard is a treatment or manifest pasted whole; the first
   * real one condensed to 3,634 characters and the old 2,000 cap refused it.
   * Only the refusal is asserted here: a concept under the cap reaches the
   * brain, which a live test does not spend.
   */
  const project = await boardProject("board-generate-cap");
  const over = await post(`/api/projects/${project.id}/storyboard-board/generate`, { concept: "x".repeat(6_001), sceneCount: 1, panelsPerScene: 1 });
  assert.equal(over.status, 400);
  assert.match(String(over.body.error), /6001 characters; the limit is 6000/);
  const empty = await post(`/api/projects/${project.id}/storyboard-board/generate`, { concept: "   " });
  assert.equal(empty.status, 400);
});

test("an official record is refused for a card that does not exist, and made from nothing without a proof (#130)", async () => {
  /*
   * THE CASTING ROOM (#130): the official step's refusals need no brain and
   * no GPU. A missing card is 404 before any file is copied or any record is
   * created; the route writes a library record only from an approved proof.
   */
  const project = await boardProject("casting-official");
  const missing = await post(`/api/projects/${project.id}/storyboard-board/casting/no-such-card/official`, {});
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /not on the board/);
  const proof = await post(`/api/projects/${project.id}/storyboard-board/casting/no-such-card/proof`, {});
  assert.ok(proof.status === 404 || proof.status === 409, `a proof for a missing card, or before a look is locked, is refused: ${proof.status}`);
});

test("the sketch anchor refuses without an image, clears on a board, and the engine rides on the contract's PATCH (2026-09-04)", async () => {
  const project = await boardProject("sketch-anchor");
  const empty = await api(`/api/projects/${project.id}/storyboard-board/sketch-anchor`, { method: "POST" });
  assert.equal(empty.status, 400, "no image field is a refusal, not a silent no-op");
  assert.match(empty.body.error, /"image" field/);
  const cleared = await del(`/api/projects/${project.id}/storyboard-board/sketch-anchor`);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.board.sketchAnchor, null);
  /*
   * #165, AND WHAT THIS MACHINE ACTUALLY DRAWS WITH. The board read names the
   * engines this machine offers; an engine it does not offer is refused by name.
   * This test saved "reference" and asserted every machine draws it, which
   * stopped being true when the owner took every Qwen-Image-Edit lane off the
   * DGX Spark (2026-09-23): there "reference" is the refused engine and FLUX.2
   * klein draws instead. So it saves an engine the read offers and asks the
   * code for one it does not.
   */
  const read = await api(`/api/projects/${project.id}/storyboard-board`);
  const offered = read.body.sketchEngines;
  assert.ok(Array.isArray(offered) && offered.includes("quick"), "every machine draws the quick sketch");
  const chosen = offered.find((id) => id !== "quick");
  assert.ok(chosen, `every supported machine offers a second engine: ${JSON.stringify(offered)}`);
  const engine = await patch(`/api/projects/${project.id}/storyboard-board`, { styleContract: { version: 3, world: "a void of light", staging: "the place alone", light: "", filmLook: "neon steelwave", tags: "Cosmic", styleTags: "" }, sketchEngine: chosen });
  assert.equal(engine.status, 200, JSON.stringify(engine.body).slice(0, 300));
  assert.equal(engine.body.board.sketchEngine, chosen);
  const bad = await patch(`/api/projects/${project.id}/storyboard-board`, { styleContract: engine.body.board.styleContract, sketchEngine: "crayon" });
  assert.equal(bad.status, 400, "an engine the board does not offer is refused");
  const elsewhere = STORYBOARD_SKETCH_ENGINES.find((entry) => !offered.includes(entry.id));
  assert.ok(elsewhere, "the 5090 and the Spark each lack an engine the other draws with");
  const refused = await patch(`/api/projects/${project.id}/storyboard-board`, { styleContract: engine.body.board.styleContract, sketchEngine: elsewhere.id });
  assert.equal(refused.status, 409, `${elsewhere.id} is refused on a machine that does not offer it`);
  assert.match(String(refused.body.error), /runs only on/, "the refusal says where it runs");
  const offeredLabels = STORYBOARD_SKETCH_ENGINES.filter((entry) => offered.includes(entry.id)).map((entry) => entry.label);
  assert.ok(offeredLabels.every((label) => String(refused.body.error).includes(label)), `and names what this machine draws with: ${refused.body.error}`);
  assert.equal((await api(`/api/projects/${project.id}/storyboard-board`)).body.board.sketchEngine, chosen, "a refused engine leaves the saved one");
  const missing = await del(`/api/projects/no-such-project/storyboard-board/sketch-anchor`);
  assert.equal(missing.status, 404);
});
