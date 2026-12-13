/**
 * SKETCH STYLES AND FIGURES (#165, owner 2026-09-14): "people draw sketches in
 * different ways... what type of sketchboard style do you want" and "these
 * people in the sketches need to be wisps... just like the example". Held here:
 * the new styles are monochrome and positive; figures drawn as silhouettes or
 * wisps add one positive clause after the framing and frame by the head, and
 * compose nothing on "people" or on a piece with nobody in it; a board that
 * never chose composes byte-for-byte what it did; the choice is inside every
 * sketch's source sha, so changing it restales drawn panels; and the board
 * route saves it and refuses what it does not offer.
 */
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const T = await import("@/lib/projects/storyboard-board-types");
const C = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const { STORYBOARD_MONOCHROME_MEDIA } = await import("@/lib/projects/storyboard-style-contract");
const store = await import("@/lib/projects/store");
const boardRoute = await import("@/app/api/projects/[projectId]/storyboard-board/route");

const CONTRACT = { version: 3, world: "a black void of suspended particles", staging: "", light: "", filmLook: "", tags: "", styleTags: "" };
const PANEL = { id: "panel-1", order: 0, sceneNumber: 1, beat: "THE RING", sketchPrompt: "Zero releases one small geometric ring from his chest core.", seed: 7, camera: "static", shotSize: "medium", art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "" };
const compose = (figures, over = {}) => T.composeStoryboardSketchPrompt(PANEL.sketchPrompt, CONTRACT, "drawn", { shotSize: over.shotSize ?? "medium" }, over.medium ?? "storyboard-pencil", "", over.nobody ?? false, figures);

test("the new sketch styles are monochrome, said positively, and chosen by id", () => {
  for (const id of ["ink-marker", "blue-line-rough", "charcoal-thumbnail"]) {
    const entry = T.STORYBOARD_SKETCH_MEDIA.find((medium) => medium.id === id);
    assert.ok(entry, `${id} is offered`);
    assert.ok(STORYBOARD_MONOCHROME_MEDIA.has(id), `${id} keeps the film look out of the sketch`);
    assert.doesNotMatch(entry.clause, /\bno\b|\bnot\b|\bnever\b|\bwithout\b/i, `${id} says what to draw, for the CFG 1 lane`);
    assert.equal(T.isStoryboardSketchMedium(id), true);
  }
});

test("figures drawn as silhouettes or wisps add one positive clause after the framing and frame by the head", () => {
  const people = compose("people");
  assert.equal(people, T.composeStoryboardSketchPrompt(PANEL.sketchPrompt, CONTRACT, "drawn", { shotSize: "medium" }, "storyboard-pencil", "", false), "people is the call every existing site already makes");
  const wisps = compose("wisps", { medium: "graphite" });
  assert.match(wisps, /from the waist up, the head large enough to read clearly\. Every figure is a wisp: a being made of flowing filaments of light around a glowing core in its chest/);
  assert.doesNotMatch(wisps, /the face/, "a wisp is framed by the head");
  assert.ok(wisps.indexOf("Every figure is a wisp") < wisps.indexOf("Rendered "), "the figure clause comes before the medium");
  const silhouettes = compose("silhouettes", { medium: "ink-marker" });
  assert.match(silhouettes, /Every figure is a proportional silhouette with body volume, its head a smooth rounded shape/);
  for (const entry of T.STORYBOARD_SKETCH_FIGURES) {
    assert.doesNotMatch(entry.clause, /\bno\b|\bnot\b|\bnever\b|\bwithout\b|\bfaceless\b/i, `${entry.id} is said positively`);
  }
  assert.doesNotMatch(compose("wisps", { nobody: true }), /Every figure/, "a piece with nobody in it has no figure to describe");
  assert.doesNotMatch(compose("wisps", { shotSize: "unset" }), /Every figure/, "a panel that frames no figure (a core, a pulse, a field) gets no wisp drawn into it");
  assert.match(compose("wisps", { shotSize: "wide" }), /The figure is small in the frame, with the space around them filling most of the picture\. Every figure is a wisp/);
  for (const size of T.STORYBOARD_SHOT_SIZES) {
    assert.doesNotMatch(`${size.clause} ${size.emptyClause}`, /architecture|structures|ground and sky/, `${size.id} framing builds no buildings or horizon into the place`);
  }
  assert.equal(T.storyboardBoardSketchFigures({}), "people");
  assert.equal(T.storyboardBoardSketchFigures({ sketchFigures: "dragons" }), "people", "an unknown stored value reads as people, so nothing stored moves");
});

test("the figures are inside every sketch's source sha, so choosing them restales, and people hashes what it always did", () => {
  const inputs = (board) => ({ project: { id: "p", width: 1920, height: 1088 }, projectNobody: false, board: { id: "b", title: "b", panels: [PANEL], styleContract: CONTRACT, sketchMedium: "storyboard-pencil", createdAt: "", updatedAt: "", ...board }, panel: PANEL, referenceCast: null });
  const before = C.storyboardPanelSketchSourceSha256Now(inputs({}));
  assert.equal(C.storyboardPanelSketchSourceSha256Now(inputs({ sketchFigures: "people" })), before);
  assert.notEqual(C.storyboardPanelSketchSourceSha256Now(inputs({ sketchFigures: "wisps" })), before);
  assert.notEqual(C.storyboardPanelSketchSourceSha256Now(inputs({ sketchFigures: "wisps" })), C.storyboardPanelSketchSourceSha256Now(inputs({ sketchFigures: "silhouettes" })));
  assert.notEqual(C.storyboardPanelSketchSourceSha256Now(inputs({ sketchFigures: "wisps", sketchEngine: "flux2-klein" })), C.storyboardPanelSketchSourceSha256Now(inputs({ sketchEngine: "flux2-klein" })), "the comparison engines read the same words, figures included");
});

test("the board route saves the figures under the contract's guard and refuses what it does not offer", async () => {
  const project = await store.createProject({ name: `Figures ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const patch = (body) => boardRoute.PATCH(new Request(`http://local/api/projects/${project.id}/storyboard-board`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ projectId: project.id }) });
  const saved = await patch({ styleContract: CONTRACT, sketchMedium: "ink-marker", sketchFigures: "wisps" });
  assert.equal(saved.status, 200);
  const board = (await saved.json()).board;
  assert.equal(board.sketchFigures, "wisps");
  assert.equal(board.sketchMedium, "ink-marker");
  assert.equal((await patch({ styleContract: CONTRACT, sketchFigures: "dragons" })).status, 400);
  const back = await patch({ styleContract: CONTRACT, sketchFigures: "people" });
  assert.equal((await back.json()).board.sketchFigures, "people");
});
