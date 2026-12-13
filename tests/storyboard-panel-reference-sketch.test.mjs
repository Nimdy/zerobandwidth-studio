/**
 * THE REFERENCE SKETCH ENGINE (2026-09-04): Qwen-Image-Edit on the
 * project-keyframe fork with two hash-bound Run inputs. Held here: the
 * instruction the edit model reads; the payload's selectors derive from the
 * anchor's and the character's hashes and are checked against their own
 * plan; a panel that names nobody takes the one-reference fork; the source
 * sha moves with the anchor, the character and the instruction; admission
 * refuses without an anchor, stages both inputs when the panel names the
 * official character, and sweeps them when the ledger write fails; the
 * board's own mutators save the engine and the anchor under the in-flight
 * guard; the staleness helper derives the same sha admission claims under.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "reference-sketch-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const C = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const T = await import("@/lib/projects/storyboard-board-types");
const SERVER = await import("@/lib/projects/storyboard-panel-workflow-package-server");
const store = await import("@/lib/projects/store");
const FORK = await import("@/lib/comfy/qwen-image-edit-2511-project-keyframe");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const ANCHOR_SHA = "a".repeat(64);
const CAST_SHA = "b".repeat(64);
const RUN = "0f1e2d3c-4b5a-4678-9abc-def012345678";
const CONTRACT = { version: 3, world: "a signal cosmos of light", staging: "the place alone unless the panel names Zero", light: "the light comes from the beings", filmLook: "neon steelwave", tags: "Cosmic", styleTags: "" };

const snapshot = (over = {}) => C.storyboardPanelReferenceSourceSnapshot({
  projectId: "proj-1", panelId: "panel-1",
  composedPrompt: "Create one new storyboard panel. THE PANEL: Zero reaches into the burst.",
  sketchStyleVersion: T.STORYBOARD_SKETCH_STYLE_VERSION, seed: 7, width: 1920, height: 1088,
  anchor: { sha256: ANCHOR_SHA, byteLength: 1000, extension: "png" },
  castReference: { sha256: CAST_SHA, byteLength: 2000, extension: "png", characterId: "char-1", name: "Zero" },
  ...over,
});

test("the instruction names Image 1 as the whole style, Image 2 as the character when one is in frame, and carries the panel, the band and the contract", () => {
  const withCast = T.composeStoryboardReferenceSketchInstruction({ panelWords: "Zero reaches into the burst.", styleContract: CONTRACT, sceneSetting: "the reaching field", castName: "Zero" });
  assert.match(withCast, /^Create one new storyboard panel: a completely new picture, never an edit of Image 1's layout\./);
  assert.match(withCast, /Use Image 1 as the sole visual authority for the rendering medium/);
  assert.match(withCast, /the being in Image 2, Zero: the DESIGN comes from Image 2 alone/, "the third sheet sketch took the anchor's dark silhouette over Zero's design; the instruction now draws the line");
  assert.match(withCast, /only the drawing technique comes from Image 1, never Image 1's figure/);
  assert.match(withCast, /THE PANEL: Zero reaches into the burst\./);
  assert.match(withCast, /three depths, the way Image 1's hand draws a place/, "depth is a standing rule of the instruction, not a hope on the panel words");
  assert.match(withCast, /WHERE: the reaching field/);
  assert.match(withCast, /THE WORLD: a signal cosmos of light/);
  assert.match(withCast, /STAGING: the place alone unless/);
  assert.match(withCast, /LIGHT: the light comes from the beings/);
  assert.match(withCast, /no text, lettering, captions, borders or document chrome\.$/);
  const nobodyDepth = () => T.composeStoryboardReferenceSketchInstruction({ panelWords: "a point of light", styleContract: null, sceneSetting: "", castName: null });
  const nobody = nobodyDepth();
  assert.match(nobody, /Nobody is in the frame; the place alone\./);
  assert.match(nobody, /three depths/, "the place alone is drawn at depth too");
  assert.doesNotMatch(nobody, /Image 2|WHERE:|THE WORLD:/);
});

test("the payload binds both selectors from the hashes on the two-reference fork, or one on the one-reference fork when nobody is in frame", () => {
  const two = C.createStoryboardPanelReferenceSketchPayload({ runId: RUN, source: snapshot() });
  const bound = new Map(two.bindings.map((b) => [b.slotId, b.value]));
  assert.equal(bound.get("referenceImage"), `zerobandwidth-runs/${RUN}/source-image-0-${ANCHOR_SHA}.png`);
  assert.equal(bound.get("secondReferenceImage"), `zerobandwidth-runs/${RUN}/second-source-image-0-${CAST_SHA}.png`);
  assert.equal(two.package.artifactId, FORK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID);
  assert.equal(two.engine, "qwen-image-edit");
  assert.equal(two.recipe.id, C.STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID);
  assert.equal(two.resource.type, C.STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE, "the same resource: the same claim, adoption and staleness");
  assert.equal(bound.get("outputPrefix"), "storyboard/proj-1/panel-1");
  const one = C.createStoryboardPanelReferenceSketchPayload({ runId: RUN, source: snapshot({ castReference: null }) });
  assert.equal(one.package.artifactId, FORK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.ok(!one.bindings.some((b) => b.slotId === "secondReferenceImage"));
  /* the shared parser reads it back, and the quick lane's payload still parses */
  assert.equal(C.assertStoryboardPanelSketchPayload(structuredClone(two)).recipe.id, C.STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID);
});

test("a tampered selector, a stray second image, or a moved hash is refused", () => {
  const good = C.createStoryboardPanelReferenceSketchPayload({ runId: RUN, source: snapshot() });
  const tampered = structuredClone(good);
  tampered.bindings.find((b) => b.slotId === "referenceImage").value = `zerobandwidth-runs/${RUN}/source-image-0-${"c".repeat(64)}.png`;
  assert.throws(() => C.assertStoryboardPanelSketchPayload(tampered), /exact source-image ordinal-zero Run input selector/);
  const stray = C.createStoryboardPanelReferenceSketchPayload({ runId: RUN, source: snapshot({ castReference: null }) });
  const withStray = structuredClone(stray);
  withStray.bindings.push({ slotId: "secondReferenceImage", value: `zerobandwidth-runs/${RUN}/second-source-image-0-${CAST_SHA}.png` });
  assert.throws(() => C.assertStoryboardPanelSketchPayload(withStray), /must bind exactly/);
  /* the character selector is checked against ITS OWN plan, not only against the slot list */
  const wrongCast = structuredClone(good);
  wrongCast.bindings.find((b) => b.slotId === "secondReferenceImage").value = `zerobandwidth-runs/${RUN}/second-source-image-0-${"e".repeat(64)}.png`;
  assert.throws(() => C.assertStoryboardPanelSketchPayload(wrongCast), /second-source-image ordinal-zero Run input selector/);
  const moved = structuredClone(good);
  moved.resource.sourceSnapshot = { ...moved.resource.sourceSnapshot, anchor: { ...moved.resource.sourceSnapshot.anchor, sha256: "d".repeat(64) } };
  assert.throws(() => C.assertStoryboardPanelSketchPayload(moved), /does not match its SHA-256/);
});

test("the source sha moves with the anchor, the character and the instruction, and not otherwise", () => {
  const base = C.storyboardPanelReferenceSourceSha256(snapshot());
  assert.equal(C.storyboardPanelReferenceSourceSha256(snapshot()), base);
  assert.notEqual(C.storyboardPanelReferenceSourceSha256(snapshot({ anchor: { sha256: "e".repeat(64), byteLength: 1000, extension: "png" } })), base, "a new sheet panel");
  assert.notEqual(C.storyboardPanelReferenceSourceSha256(snapshot({ castReference: { sha256: "f".repeat(64), byteLength: 2000, extension: "png", characterId: "char-1", name: "Zero" } })), base, "a new headshot");
  assert.notEqual(C.storyboardPanelReferenceSourceSha256(snapshot({ castReference: null })), base, "nobody in frame");
  assert.notEqual(C.storyboardPanelReferenceSourceSha256(snapshot({ composedPrompt: "other words" })), base);
});

test("a stored anchor parses, and a bad one never reaches a sketch", () => {
  const anchor = { ref: { filename: "p-anchor-x.png", subfolder: "storyboard-anchors", type: "input" }, sha256: ANCHOR_SHA, byteLength: 10, width: 800, height: 600, label: "sheet.png", uploadedAt: "2026-09-04T00:00:00.000Z" };
  assert.deepEqual(T.parseStoryboardSketchAnchor(anchor), anchor);
  assert.equal(T.parseStoryboardSketchAnchor({ ...anchor, sha256: "nope" }), null);
  assert.equal(T.parseStoryboardSketchAnchor({ ...anchor, ref: { ...anchor.ref, type: "output" } }), null, "an anchor lives in the input tree");
  assert.equal(T.storyboardBoardSketchEngine({ sketchEngine: "reference" }), "reference");
  assert.equal(T.storyboardBoardSketchEngine({}), "quick", "a board with no opinion draws quick, so nothing stored moves");
  /* every machine draws these two; the Spark's comparison engines (#165) are held in storyboard-panel-comparison-sketch.test.mjs */
  /*
   * `reference` became host-scoped on 2026-09-23: it is built on the two
   * `qwen-image-edit-2511-project-keyframe` packages, and those are 5090-only
   * now because Qwen must not draw on the DGX Spark, which has klein. Only the
   * quick sketch draws on every machine.
   */
  assert.deepEqual(T.STORYBOARD_SKETCH_ENGINES.filter((e) => !T.storyboardSketchEngineIsHostScoped(e.id)).map((e) => e.id), ["quick"]);
});

/* ---- admission, on the real compiler with a ledger stub, a character fake and input-staging fakes ---- */
const PROJECT = { id: "proj-1", width: 1920, height: 1088, castPolicy: "single", kind: "music-video", shots: [] };
const PANEL = { id: "panel-1", order: 0, sceneNumber: 1, beat: "reaching", camera: "static", sketchPrompt: "Zero reaches into the burst of gold particles.", seed: 7, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" };
const ANCHOR = { ref: { filename: "proj-1-anchor-a.png", subfolder: "storyboard-anchors", type: "input" }, sha256: ANCHOR_SHA, byteLength: 1000, width: 1920, height: 1088, label: "sheet.png", uploadedAt: "2026-09-04T00:00:00.000Z" };
const CARD = { id: "card-1", kind: "character", name: "Zero", role: "the one", description: "d", picture: "p", status: "kept", proofConceptId: null, officialId: "char-1", createdAt: "2026-09-04T00:00:00.000Z", updatedAt: "2026-09-04T00:00:00.000Z" };
const CHARACTER = { id: "char-1", name: "Zero", views: { headshot: { filename: "headshot.png", subfolder: "character-library/char-1", type: "output" } }, sourceArtifact: { ref: { filename: "headshot.png", subfolder: "character-library/char-1", type: "output" }, artifactId: `sha256:${CAST_SHA}`, artifactSha256: CAST_SHA, byteLength: 2000, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-04T00:00:00.000Z" } };
const board = (over = {}) => ({ id: "board-1", title: "b", panels: [PANEL], styleContract: CONTRACT, sketchEngine: "reference", sketchAnchor: ANCHOR, casting: [CARD], createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", ...over });

function fakes(over = {}) {
  const calls = { staged: [], discarded: [], captured: null };
  return { calls, deps: {
    getBoard: async () => board(over.board ?? {}),
    getProject: async () => PROJECT,
    getCharacter: async () => over.character === undefined ? CHARACTER : over.character,
    activeJob: () => null,
    latestJob: () => null,
    sourcePath: (ref) => `/fake/${ref.subfolder}/${ref.filename}`,
    stageInput: async (input) => { calls.staged.push(input); return { runId: input.runId, role: input.role, ordinal: input.ordinal, mediaKind: "image", sha256: input.expectedSource.sha256, byteLength: input.expectedSource.byteLength, extension: input.extension, filename: "f", subfolder: "s", relativePath: "s/f", locator: { filename: "f", subfolder: "s", type: "input" } }; },
    discardInput: async (prepared) => { calls.discarded.push(prepared.role); },
    createAdmitting: ({ payload }) => { calls.captured = payload; throw new Error("captured; the ledger is not written by this test"); },
  } };
}

test("admission on the reference engine stages the anchor and the official character, binds both selectors, and sweeps them when the ledger write fails", async () => {
  const { calls, deps } = fakes();
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch({ projectId: PROJECT.id, panelId: PANEL.id }, deps), /could not be initialized/);
  assert.deepEqual(calls.staged.map((s) => [s.role, s.ordinal, s.expectedSource.sha256, s.sourcePath]), [
    ["source-image", 0, ANCHOR_SHA, "/fake/storyboard-anchors/proj-1-anchor-a.png"],
    ["second-source-image", 0, CAST_SHA, "/fake/character-library/char-1/headshot.png"],
  ]);
  const bound = new Map(calls.captured.bindings.map((b) => [b.slotId, b.value]));
  const runId = calls.staged[0].runId;
  assert.equal(bound.get("referenceImage"), `zerobandwidth-runs/${runId}/source-image-0-${ANCHOR_SHA}.png`);
  assert.equal(bound.get("secondReferenceImage"), `zerobandwidth-runs/${runId}/second-source-image-0-${CAST_SHA}.png`);
  assert.match(bound.get("prompt"), /the being in Image 2, Zero/);
  assert.equal(calls.captured.package.artifactId, FORK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID);
  assert.deepEqual(calls.discarded, ["source-image", "second-source-image"], "the broom: a failed ledger write leaves no Run-owned bytes behind");
  /* the staleness helper derives exactly the sha the panel was claimed under */
  assert.equal(await SERVER.storyboardPanelCurrentSourceSha256(PROJECT, board(), PANEL, { getCharacter: deps.getCharacter }), calls.captured.resource.sourceSha256);
});

test("a panel that names nobody stages the anchor alone on the one-reference fork; no anchor refuses; an unselected source refuses by name", async () => {
  const alone = fakes({ board: { panels: [{ ...PANEL, sketchPrompt: "a single point of light in the void" }] } });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch({ projectId: PROJECT.id, panelId: PANEL.id }, alone.deps), /could not be initialized/);
  assert.deepEqual(alone.calls.staged.map((s) => s.role), ["source-image"]);
  assert.equal(alone.calls.captured.package.artifactId, FORK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.match(new Map(alone.calls.captured.bindings.map((b) => [b.slotId, b.value])).get("prompt"), /Nobody is in the frame/);
  const noAnchor = fakes({ board: { sketchAnchor: null } });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch({ projectId: PROJECT.id, panelId: PANEL.id }, noAnchor.deps), (e) => e.status === 409 && /upload the anchor panel/.test(e.message));
  assert.equal(noAnchor.calls.staged.length, 0);
  assert.equal(await SERVER.storyboardPanelCurrentSourceSha256(PROJECT, board({ sketchAnchor: null }), PANEL, { getCharacter: noAnchor.deps.getCharacter }), null, "nothing could be current without an anchor");
  const unselected = fakes({ character: { ...CHARACTER, sourceArtifact: undefined } });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch({ projectId: PROJECT.id, panelId: PANEL.id }, unselected.deps), (e) => e.status === 409 && /Zero is on this panel/.test(e.message));
  assert.equal(unselected.calls.staged.length, 0, "nothing is staged for a character that cannot be conditioned on");
});

test("the quick engine is untouched: the same board on quick composes the z-image payload it always did", async () => {
  const quick = fakes({ board: { sketchEngine: "quick" } });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch({ projectId: PROJECT.id, panelId: PANEL.id }, quick.deps), /could not be initialized/);
  assert.equal(quick.calls.captured.recipe.id, C.STORYBOARD_PANEL_SKETCH_RECIPE_ID);
  assert.equal(quick.calls.captured.engine, "z-image");
  assert.equal(quick.calls.staged.length, 0);
});

test("the store saves the engine under the contract's guard and the anchor under the same one, and refuses both while a panel sketches", async () => {
  const project = await store.createProject({ name: `Ref ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const saved = await store.updateStoryboardBoardStyleContract(project.id, CONTRACT, "drawn", "zb-filament", "reference");
  assert.equal(saved.outcome, "saved");
  assert.equal(saved.board.sketchEngine, "reference");
  const anchored = await store.setStoryboardSketchAnchor(project.id, ANCHOR);
  assert.equal(anchored.outcome, "saved");
  assert.deepEqual(anchored.board.sketchAnchor, ANCHOR);
  await assert.rejects(() => store.setStoryboardSketchAnchor(project.id, { ...ANCHOR, sha256: "bad" }), /malformed/);
  /* a panel mid-sketch holds both */
  const panel = await store.addStoryboardPanel(project.id, { sceneNumber: 1, beat: "b", sketchPrompt: "a raised walkway between two towers under a low sky", camera: "static", holdSeconds: 4 });
  const db = JSON.parse(await fs.readFile(path.join(dataDir, "db.json"), "utf8"));
  const stored = db.projects.find((p) => p.id === project.id);
  stored.storyboardBoard.panels = stored.storyboardBoard.panels.map((p) => (p.id === panel.id ? { ...p, artRunId: RUN } : p));
  await fs.writeFile(path.join(dataDir, "db.json"), JSON.stringify(db));
  assert.equal((await store.setStoryboardSketchAnchor(project.id, null)).outcome, "busy");
  assert.equal((await store.updateStoryboardBoardStyleContract(project.id, CONTRACT, "drawn", "zb-filament", "quick")).outcome, "busy");
  const cleared = await store.setStoryboardSketchAnchor("missing-project", null);
  assert.equal(cleared.outcome, "missing");
});
