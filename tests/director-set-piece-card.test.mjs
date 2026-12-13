/**
 * THE PLANNING CARD SHOWS A SET PIECE AS IT WILL BIND (the set-piece design,
 * 2026-09-26):
 *
 *   - a landing that waits for its opening's still reads as waiting, never as
 *     a failure;
 *   - the landing's edit instruction on the card is, byte for byte, the
 *     `exactInstruction` the Director binds onto the landing's shot -- the
 *     accepted shots projected onto a board, the shots built from it, the
 *     opening given a still, and the landing bound through the real binder;
 *   - the section plan shows each section's set piece and story state, the
 *     shots show each slot's lane, "Still:", a landing's "Edit of slot N:"
 *     and "Clip:", and a "Set pieces" list gains the renders once they exist;
 *   - a pitch committed to the artist's style shows its name and proof;
 *   - the board shows a derived landing as its opening's drawing and the change.
 *
 * On the DGX Spark, where a set piece bridges.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { setPieceRuntime } from "./director-set-piece-harness.mjs";

const rt = await setPieceRuntime("director-set-piece-card", { hardware: "dgx-spark" });
// Canned planner HTTP does not grant authority to start the host planner.
rt.runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3, plannerResidency: { configured: () => false } });
const model = await import("@/lib/projects/planning/planning-card-model");
const { bindDirectorStills } = await import("@/lib/projects/planning/director-stills-server");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const boardTypes = await import("@/lib/projects/storyboard-board-types");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
/* The words as read: the runtime puts a space around every JSX expression. */
const flat = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/\s+([:;,.)”])/g, "$1").replace(/([(“])\s+/g, "$1");

test("a landing refused until its opening has a still reads 'waits for <opening>' and is counted as waiting, not refused", () => {
  const shots = [{ id: "shot-a", label: "The wheel bay" }, { id: "shot-b", label: "The wheel bay, lit" }];
  const waiting = { shotId: "shot-b", label: "The wheel bay, lit", outcome: "refused", reason: "This panel is a landing ...", awaitingShotId: "shot-a" };
  const line = model.directorBindOutcomeLine(waiting, shots);
  assert.equal(line.waiting, true);
  assert.equal(line.tone, "muted", "never the danger tone of a failure");
  assert.match(line.text, /^The wheel bay, lit: waits for “The wheel bay”/);
  /* It names the step that draws it: the Still step's Generate binds a landing now, as the batch does (review of 82b624d5). */
  assert.match(line.text, /generating this one on the Still step \(or the render batch\) binds and draws it/);
  const refused = { shotId: "shot-c", label: "Other", outcome: "refused", reason: "Its panel has no drawing yet." };
  assert.deepEqual(model.directorBindOutcomeLine(refused, shots), { tone: "danger", waiting: false, text: "Other: refused · Its panel has no drawing yet." });
  assert.deepEqual(
    model.directorBindCounts({ bound: 1, alreadyBound: 0, skipped: 0, shots: [waiting, refused, { shotId: "shot-a", label: "The wheel bay", outcome: "bound" }] }),
    { bound: 1, alreadyBound: 0, skipped: 0, refused: 1, waiting: 1 },
  );
});

/** Section 0's shots accepted onto the board, a shot built from each of its panels, and the opening's shot and landing's shot. */
async function builtSetPiece() {
  const { project, plan } = await rt.plannedProject();
  const shots = await rt.settle(project.id, "shots", "0");
  const accepted = await rt.accept(project.id, "shots", shots.id);
  const artifact = accepted.body.artifact;
  let current = await rt.store.getProject(project.id);
  const panels = current.storyboardBoard.panels.filter((panel) => panel.sceneNumber === 1).sort((a, b) => a.plan.slot - b.plan.slot);
  for (const panel of panels) {
    await rt.store.addShot(project.id, { label: panel.beat, prompt: panel.sketchPrompt, storyboardPanelId: panel.id, durationSeconds: panel.holdSeconds, sceneNumber: panel.sceneNumber });
  }
  current = await rt.store.getProject(project.id);
  const shotOf = (slot) => current.shots.find((shot) => shot.storyboardPanelId === panels.find((panel) => panel.plan.slot === slot).id);
  return { project: current, plan, artifact, panels, opening: shotOf(0), landing: shotOf(1) };
}

test("the card's landing instruction is, byte for byte, the instruction the Director binds onto the landing's shot", async () => {
  const built = await builtSetPiece();
  const row = built.artifact.content.composed.find((entry) => entry.slot === 1);
  const cardText = row.stillPrompt;
  assert.ok(cardText.length > 0 && /stays? exactly as (?:it is|they are)\.$/.test(cardText), cardText);
  /* The opening's still, as a Run leaves it. */
  const still = await saveOutputFile("keyframes", `opening-${built.opening.id}.png`, new Uint8Array(PNG));
  await rt.store.updateShot(built.project.id, built.opening.id, { keyframe: still, keyframeRunId: "run-opening-still" });
  const result = await bindDirectorStills(built.project.id, { shotIds: [built.landing.id] });
  assert.equal(result.shots[0].outcome, "bound", JSON.stringify(result.shots[0]));
  const bound = (await rt.store.getProject(built.project.id)).shots.find((shot) => shot.id === built.landing.id).stillDirection;
  assert.equal(bound.exactInstruction, cardText, "the card showed exactly what binds");
  /* And the card, rendered, says those bytes. */
  const runtime = await componentRuntime({ clientModules: ["@/components/director/planning-card", "@/components/director/pitch-look-board"] });
  try {
    const { ShotsView } = await runtime.load("@/components/director/planning-card");
    const tree = runtime.render(ShotsView, { shots: built.artifact.content, project: built.project, artifactId: built.artifact.id });
    const landingItem = renderedNodes(tree, (node) => node.type === "li" && /^Slot 1\b/.test(flat(node).trim()))[0];
    const edit = renderedNodes(landingItem, (node) => node.type === "p" && /^Edit of slot 0:/.test(flat(node).trim()))[0];
    assert.equal(flat(edit).trim(), `Edit of slot 0: ${bound.exactInstruction}`);
  } finally {
    runtime.dispose();
  }
});

test("the section plan shows each section's set piece and story; the shots show each slot's lane, still, edit and clip, and a set pieces list that gains the renders", async () => {
  const built = await builtSetPiece();
  const runtime = await componentRuntime({ clientModules: ["@/components/director/planning-card", "@/components/director/pitch-look-board"] });
  try {
    const { SectionsView, ShotsView } = await runtime.load("@/components/director/planning-card");
    /* The section plan: a column for the set piece and one for the story object's state. */
    const plan = built.plan.content;
    const sections = runtime.render(SectionsView, { plan });
    const heads = renderedNodes(sections, (node) => node.type === "th").map((node) => flat(node).trim());
    assert.ok(heads.includes("Set piece") && heads.includes("Story"), heads.join(" | "));
    const first = plan.sections[0];
    const rowText = flat(renderedNodes(sections, (node) => node.type === "tr")[1]);
    assert.ok(rowText.includes(`${first.setPiece.scale} · ${first.setPiece.kind} · ${first.setPiece.name} · ${first.setPiece.placeId}`), rowText);
    assert.ok(rowText.includes(first.propStates[0].state), "the story object's state in this section");

    /* The shots: lanes, the still words, the landing's edit, the clip. */
    const content = built.artifact.content;
    const draw = (project) => runtime.render(ShotsView, { shots: content, project, artifactId: built.artifact.id });
    const tree = draw(built.project);
    const slots = renderedNodes(tree, (node) => node.type === "li" && /^Slot \d/.test(flat(node).trim()));
    const chips = slots.map((slot) => renderedNodes(slot, (node) => node.type === "span" && /rounded-full/.test(node.props.className ?? "")).map((chip) => flat(chip).trim())[0]);
    assert.deepEqual(chips.slice(0, 2), ["bridge", "landing"], "the opening bridges; the next slot is its landing");
    assert.ok(chips.slice(2).every((chip) => chip === "cut"));
    const opening = content.composed.find((entry) => entry.slot === 0);
    assert.ok(flat(slots[0]).includes(`Still: ${opening.stillPrompt}`));
    assert.ok(flat(slots[0]).includes(`Clip: ${content.shots[0].event.motion}`), "the bridge's clip is the event line");
    assert.doesNotMatch(flat(slots[1]), /Still:/, "a landing's still is an edit, said as one");

    /* The set pieces list: where, when, what, the three texts; no pictures before anything rendered. */
    const list = () => renderedNodes(draw(listProject), (node) => node.props["aria-label"] === "Set pieces")[0];
    let listProject = built.project;
    const text = flat(list());
    const piece = content.setPiece;
    assert.ok(text.includes(`${piece.name} · ${piece.scale} · ${piece.kind} · section 1 at ${piece.startSeconds.toFixed(2)} s · in ${piece.placeId}`), text);
    assert.ok(text.includes(`Opening still (slot 0, bridge holds ${opening.holdSeconds.toFixed(2)} s): ${opening.stillPrompt}`));
    assert.ok(text.includes(content.composed.find((entry) => entry.slot === 1).stillPrompt));
    assert.ok(text.includes(`Bridge clip: ${content.shots[0].event.motion}`));
    assert.equal(renderedNodes(list(), (node) => node.type === "img" || node.type === "video").length, 0);

    /* Rendered: the opening and landing stills and the bridge clip, from the board's shots. */
    const openingStill = await saveOutputFile("keyframes", `o-${built.opening.id}.png`, new Uint8Array(PNG));
    const landingStill = await saveOutputFile("keyframes", `l-${built.landing.id}.png`, new Uint8Array(PNG));
    const clip = await saveOutputFile("video", `b-${built.opening.id}.mp4`, new Uint8Array(PNG));
    listProject = {
      ...built.project,
      shots: built.project.shots.map((shot) => (shot.id === built.opening.id ? { ...shot, keyframe: openingStill, clip } : shot.id === built.landing.id ? { ...shot, keyframe: landingStill } : shot)),
    };
    const media = renderedNodes(list(), (node) => node.type === "img" || node.type === "video");
    assert.deepEqual(media.map((node) => node.props.alt ?? node.props["aria-label"]), [
      `${piece.name}: the opening's still`, `${piece.name}: the landing's still`, `${piece.name}: the bridge clip`,
    ]);
    assert.match(media[0].props.src, new RegExp(openingStill.filename));
    assert.match(media[2].props.src, new RegExp(clip.filename));
  } finally {
    runtime.dispose();
  }
});

test("a pitch committed to the artist's style shows its name and its Playground proof; a photograph says it has no surface line", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/pitch-look-board"] });
  try {
    const { PitchMedium } = await runtime.load("@/components/director/pitch-look-board");
    const styled = { letter: "B", medium: { family: "painted", phrase: "Gouache Painting, visible brushwork" }, capture: "paper tooth, wet wash layers", styleId: "ink", styleName: "Harbour Ink" };
    const proof = { shipped: "style-examples/harbour-ink.png" };
    const tree = runtime.render(PitchMedium, { pitch: styled, style: { id: "ink", name: "Harbour Ink", proof } });
    assert.match(flat(tree), /Medium: Gouache Painting, visible brushwork \(painted\)/);
    assert.match(flat(tree), /Surface: paper tooth, wet wash layers/);
    assert.match(flat(tree), /Style: Harbour Ink, from the Style Playground/);
    const img = renderedNodes(tree, (node) => node.type === "img")[0];
    assert.equal(img.props.src, "/style-examples/harbour-ink.png");
    assert.equal(img.props.alt, "Harbour Ink: its Style Playground proof");
    const photo = runtime.render(PitchMedium, { pitch: { letter: "A", medium: { family: "photographic", phrase: "photographic film still" }, capture: null }, style: null });
    assert.match(flat(photo), /Surface: none; a photograph is finished by its light/);
    assert.equal(renderedNodes(photo, (node) => node.type === "img").length, 0);
  } finally {
    runtime.dispose();
  }
});

test("the board shows a derived landing as its opening's drawing and the one change, and any other panel as itself", async () => {
  const built = await builtSetPiece();
  const board = built.project.storyboardBoard;
  const [openingPanel, landingPanel] = built.panels;
  const preview = boardTypes.storyboardLandingPreview(board, landingPanel);
  assert.equal(preview.opening.id, openingPanel.id);
  assert.equal(preview.change, landingPanel.plan.landing.change);
  assert.equal(boardTypes.storyboardLandingPreview(board, openingPanel), null);
  /* A landing whose words a person edited is theirs again: drawn as itself. */
  assert.equal(boardTypes.storyboardLandingPreview(board, landingPanel, [landingPanel.id]), null);
  /* Its opening gone from the board: nothing to stand for it. */
  assert.equal(boardTypes.storyboardLandingPreview({ panels: board.panels.filter((panel) => panel.id !== openingPanel.id) }, landingPanel), null);
});
