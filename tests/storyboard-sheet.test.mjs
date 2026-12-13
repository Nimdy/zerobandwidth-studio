/**
 * THE SHEET (#110): the board printed the way `public/sample-storypack` lays
 * a track out. Held here: the clocks the panels print, the motion line's path
 * from the manifest column through the panel into the clip text (through the
 * same name stripping as the visual action, because a name in clip text is
 * sung), the sheet's own text, and the one thing the motion line must NOT do,
 * which is touch the sketch's hashed source.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-sheet-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const types = await import("@/lib/projects/storyboard-board-types");
const contracts = await import("@/lib/projects/storyboard-board-contracts");
const panelContract = await import("@/lib/projects/storyboard-panel-contract");
const store = await import("@/lib/projects/store");
const { importStoryboardPanels } = await import("@/lib/projects/storyboard-import-server");
const { parseStoryboard } = await import("@/lib/projects/storyboard");
const { planStoryboardShots } = await import("@/lib/projects/storyboard-shot-plan");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const panel = (o) => ({
  id: o.id, order: o.order, sceneNumber: o.sceneNumber ?? 1, beat: o.beat ?? "beat",
  sketchPrompt: o.sketchPrompt ?? "a frame", seed: 1, camera: o.camera ?? "static",
  subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null,
  createdAt: "2026-09-02T00:00:00.000Z", updatedAt: "2026-09-02T00:00:00.000Z",
  ...(o.holdSeconds !== undefined ? { holdSeconds: o.holdSeconds } : {}),
  ...(o.motion !== undefined ? { motion: o.motion } : {}),
});

test("panel clocks are the holds summed in BOARD ORDER, not array order, and the default hold counts", () => {
  const board = { panels: [
    panel({ id: "c", order: 2, holdSeconds: 4 }),
    panel({ id: "a", order: 0, holdSeconds: 6 }),
    panel({ id: "b", order: 1 }), // no hold: the default applies
    panel({ id: "d", order: 3, holdSeconds: 28 }), // over the measured take: clamped, as the animatic clamps it
  ] };
  const clocks = types.storyboardPanelClocks(board);
  assert.deepEqual(clocks.map((c) => c.panelId), ["a", "b", "c", "d"]);
  const hold = types.STORYBOARD_DEFAULT_HOLD_SECONDS;
  const ceiling = types.clampStoryboardHold(28);
  assert.ok(ceiling < 28, "the fixture must actually cross the ceiling");
  assert.deepEqual(clocks.map((c) => [c.startSeconds, c.endSeconds]), [
    [0, 6],
    [6, 6 + hold],
    [6 + hold, 10 + hold],
    [10 + hold, 10 + hold + ceiling],
  ]);
  assert.equal(clocks.at(-1).endSeconds, types.storyboardBoardDurationSeconds(board), "the last clock ends where the animatic ends");
  assert.deepEqual(types.storyboardPanelClocks({ panels: [] }), []);
  assert.equal(types.storyboardClock(28), "0:28");
  assert.equal(types.storyboardClock(334.9), "5:34");
  assert.equal(types.storyboardClock(-3), "0:00");
});

test("the motion line lands after the visual action and before the camera phrase, names stripped in BOTH", () => {
  const compose = types.composeStoryboardMotionPrompt;
  const without = compose("Zero stands on the roof edge", "push-in", ["Zero"]);
  const withMotion = compose("Zero stands on the roof edge", "push-in", ["Zero"], "Zero's core beats once every phrase");
  assert.match(without, /^The figure stands on the roof edge\. /);
  /* The sung-name check comes FIRST, so a composer that stops stripping the motion line fails on this line and its message. */
  assert.doesNotMatch(withMotion, /zero/i, "A NAME IN CLIP TEXT IS SUNG, and the motion column names people freely");
  assert.match(withMotion, /^The figure stands on the roof edge\. The figure's core beats once every phrase\. /, "action, then motion");
  assert.ok(withMotion.endsWith(without.slice(without.indexOf(". ") + 2)), "the camera phrase still closes the text");
  assert.equal(compose("a frame", "static", [], ""), "A frame.", "an empty motion line changes nothing");
  assert.equal(compose("a frame", "static", [], null), "A frame.");
  assert.equal(compose("", "static", [], "dust drifts"), "Dust drifts.", "a motion line alone is still clip text");
});

test("the sheet's text validates field by field, and unknown keys never reach the store", () => {
  assert.equal(contracts.validateStoryboardSheet({ mood: "Vast · Curious" }), null);
  assert.equal(contracts.validateStoryboardSheet({ synopsis: "" }), null, "blank clears");
  assert.match(String(contracts.validateStoryboardSheet({ mood: 7 })), /Mood must be text/);
  assert.match(String(contracts.validateStoryboardSheet({ handoff: "x".repeat(types.STORYBOARD_SHEET_LIMITS.handoff + 1) })), /Handoff is 201 characters/);
  assert.match(String(contracts.validateStoryboardSheet({})), /names none of its fields/);
  assert.match(String(contracts.validateStoryboardSheet([])), /must be an object/);
  assert.deepEqual(contracts.pickStoryboardSheetEdit({ mood: "a", panels: [], title: "no" }), { mood: "a" });
  assert.equal(panelContract.validateStoryboardPanelInput({ motion: "" }, { require: false }), null);
  assert.match(String(panelContract.validateStoryboardPanelInput({ motion: 3 }, { require: false })), /Motion must be text/);
  assert.match(String(panelContract.validateStoryboardPanelInput({ motion: "m".repeat(types.STORYBOARD_MAX_MOTION_CHARS + 1) }, { require: false })), /Motion is 401 characters/);
  assert.ok(contracts.STORYBOARD_PANEL_EDIT_FIELDS.includes("motion"), "the browser may write it");
});

test("the store keeps a panel's motion line, clears it on blank, and merges the sheet field by field", async () => {
  const project = await store.createProject({ name: "Sheet" });
  await store.createStoryboardBoard(project.id, "Source Before Syntax");
  const added = await store.addStoryboardPanel(project.id, { beat: "The first core", sketchPrompt: "one cyan core", motion: "  Core beats once every phrase  " });
  assert.equal(added.motion, "Core beats once every phrase", "trimmed on the way in");
  const blank = await store.addStoryboardPanel(project.id, { beat: "Void", sketchPrompt: "black field", motion: "   " });
  assert.equal(Object.hasOwn(blank, "motion"), false, "blank is absent, not an empty string");
  const edited = await store.updateStoryboardPanel(project.id, added.id, { motion: "Rings expand" });
  assert.equal(edited.motion, "Rings expand");
  const cleared = await store.updateStoryboardPanel(project.id, added.id, { motion: "" });
  assert.equal(Object.hasOwn(cleared, "motion"), false, "an empty string clears");

  let board = await store.setStoryboardSheet(project.id, { mood: "Primordial · Vast", synopsis: "Before words." });
  assert.deepEqual(board.sheet, { mood: "Primordial · Vast", synopsis: "Before words." });
  board = await store.setStoryboardSheet(project.id, { handoff: "→ Compile the Night", synopsis: "" });
  assert.deepEqual(board.sheet, { mood: "Primordial · Vast", handoff: "→ Compile the Night" }, "merged: mood kept, synopsis cleared, handoff added");
  board = await store.setStoryboardSheet(project.id, { mood: "", handoff: "" });
  assert.equal(board.sheet, null, "the last field cleared leaves no sheet");
  assert.equal(await store.setStoryboardSheet("nope", { mood: "x" }), null);
});

test("the manifest's motion column survives import onto the panel and reaches the built shot's clip text", async () => {
  const project = await store.createProject({ name: "Manifest" });
  const doc = [
    "# Track 01 — Source Before Syntax",
    "",
    "| # | Time | Shot | Visual action | Camera | Animation motion |",
    "|--:|:--|:--|:--|:--|:--|",
    "| 1 | 0:00–0:28 | BEFORE EXISTENCE | Only pressure moving through a black field. | Imperceptible drift | Sub-bass pressure expands the particle field |",
    "| 2 | 0:28–0:56 | THE FIRST CORE | Zero exists first as one circular core. | Macro push toward the core | Core beats once every musical phrase |",
  ].join("\n");
  const parsed = parseStoryboard(doc);
  /* A 28s row is longer than the measured take, so the parser cuts it in two; both halves carry the column. */
  assert.equal(parsed.shots.length, 4, `the table must parse: ${parsed.warnings.join(" | ")}`);
  assert.match(parsed.shots[0].motionPrompt, /^Sub-bass pressure expands the particle field\.?$/);
  const imported = await importStoryboardPanels({ projectId: project.id, shots: parsed.shots });
  assert.equal(imported.outcome, "imported");
  const panels = [...imported.board.panels].sort((a, b) => a.order - b.order);
  assert.match(panels[0].motion, /^Sub-bass pressure expands the particle field\.?$/);
  assert.match(panels[2].motion, /^Core beats once every musical phrase\.?$/);
  assert.ok(imported.notes.some((note) => /4 panels carry their motion line/.test(note)), imported.notes.join(" | "));
  assert.equal(panels[0].holdSeconds, 14, "half of the 28s range, inside the measured take");

  const plan = planStoryboardShots({
    project: await store.getProject(project.id),
    board: imported.board,
    characters: [{ id: "zero", name: "Zero" }],
  });
  const second = plan.shots.find((shot) => shot.panelId === panels[2].id);
  assert.ok(second, "the second panel plans a shot");
  assert.match(second.motionPrompt, /The figure exists first as one circular core\. Core beats once every musical phrase\./, "action, then the motion line, in the clip text");
  assert.doesNotMatch(second.motionPrompt, /\bZero\b/, "a name in clip text is sung");
});

test("the motion line is NOT in the sketch source snapshot: editing it never marks a sketch stale", () => {
  const base = panel({ id: "p", order: 0, sketchPrompt: "a vast dark archive hall", motion: "scrolls rise" });
  const project = { id: "proj", width: 1920, height: 1088 };
  const snap = (p) => panelContract.storyboardPanelSourceSha256(
    panelContract.storyboardPanelSourceSnapshot(project, p, null, "drawn", types.STORYBOARD_SKETCH_MEDIUM_DEFAULT, ""),
  );
  assert.equal(snap(base), snap({ ...base, motion: "everything dissolves" }), "a different motion line, the same sketch");
  const { motion: _dropped, ...without } = base;
  assert.equal(snap(base), snap(without), "no motion line, the same sketch");
  assert.notEqual(snap(base), snap({ ...base, sketchPrompt: "a different hall" }), "the sketch prompt still re-hashes, so the comparison is real");
});
