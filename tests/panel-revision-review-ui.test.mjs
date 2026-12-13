/**
 * THE PANEL REVISION REVIEW (#156): the DP's and the reviser's proposals shown
 * before beside after, nothing ticked, nothing written until "Apply N
 * selected", and then only the ticked changes, each with the values it was
 * read against. The mounted component and the real API client run; only HTTP
 * is answered here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const MODULE = "@/components/director/panel-revision-review";
const LINE = "The first light reaches the wet roof, finds the puddles one by one, and holds on the far edge.";
const arrow = { id: "dp-1-1", from: { x: 0.2, y: 0.8 }, to: { x: 0.8, y: 0.2 }, note: "the light crosses" };

const dpProposal = {
  changes: [
    { panelId: "panel-7f3a", sceneNumber: 1, beat: "the roof", before: { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" }, motion: LINE, camera: "push-in", note: "no verb before" },
    { panelId: "panel-91bc", sceneNumber: 1, beat: "the city", before: { motion: "the cloud lifts", camera: "static", subjectArrows: [], cameraDestination: "" }, camera: "crane-pull-back", note: "reveal the city" },
    { panelId: "panel-c02d", sceneNumber: 2, beat: "the signal", before: { motion: "a light pulses", camera: "push-in", subjectArrows: [], cameraDestination: "" }, subjectArrows: [arrow], note: "" },
  ],
  notes: ["Scene 3 could not be read: brain down"],
  refused: [{ what: "the city motion", reason: "3 words, under the floor of 8" }],
};

async function review(context, props, answer) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    return answer(call);
  });
  const runtime = await componentRuntime({ clientModules: [MODULE] });
  context.after(() => runtime.dispose());
  const { PanelRevisionReview } = await runtime.load(MODULE);
  const state = { boards: [], done: [] };
  const draw = () => runtime.render(PanelRevisionReview, { projectId: "p", ...props, onBoardChanged: (board) => state.boards.push(board), onDone: (summary) => state.done.push(summary) });
  return { draw, requests, state };
}

const checkbox = (tree, beat) => {
  const [box] = renderedNodes(tree, (node) => node.type === "input" && String(node.props["aria-label"]).endsWith(`: ${beat}`));
  return box;
};

test("the DP review shows each change before beside after, ticks nothing, and writes nothing until Apply N selected", async (context) => {
  const view = await review(context, { kind: "dp", proposal: dpProposal }, (call) => {
    assert.equal(call.url, "/api/projects/p/storyboard-board/dp-pass/apply");
    return Response.json({
      applied: [{ ...dpProposal.changes[0] }],
      refused: [{ panelId: "panel-c02d", beat: "the signal", sceneNumber: 2, reason: "its red arrows changed after the DP read it, so the panel keeps its current words." }],
      board: { id: "board", panels: [] },
    });
  });
  let tree = view.draw();
  const text = renderedText(tree).replace(/\s+/g, " ").replace(/ ([.:,)])/g, "$1");
  assert.match(text, /Scene 1 the roof Camera static → slow push-in Motion a sense of dawn → The first light reaches/);
  assert.match(text, /The DP says: no verb before/);
  assert.match(text, /Scene 2 .*the signal .*Red arrows none → 1 arrow: the light crosses/);
  assert.match(text, /Scene 3 could not be read: brain down/);
  assert.match(text, /Not proposed .*the city motion ?: 3 words, under the floor of 8/);
  assert.doesNotMatch(text, /panel-|dp-1-1/, "no ids on the page");
  for (const beat of ["the roof", "the city", "the signal"]) assert.equal(checkbox(tree, beat).props.checked, false, `${beat} starts unticked`);
  assert.equal(renderedButton(tree, "Apply 0 selected").props.disabled, true, "nothing to apply until a panel is ticked");
  assert.equal(view.requests.length, 0, "showing the proposal sends nothing");

  checkbox(tree, "the roof").props.onChange({ target: { checked: true } });
  checkbox(view.draw(), "the signal").props.onChange({ target: { checked: true } });
  tree = view.draw();
  assert.equal(view.requests.length, 0, "ticking panels sends nothing");
  await clickRendered(renderedButton(tree, "Apply 2 selected"));
  assert.equal(view.requests.length, 1);
  assert.deepEqual(view.requests[0].body, { changes: [
    { panelId: "panel-7f3a", before: { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" }, motion: LINE, camera: "push-in" },
    { panelId: "panel-c02d", before: { motion: "a light pulses", camera: "push-in", subjectArrows: [], cameraDestination: "" }, subjectArrows: [arrow] },
  ] }, "only the ticked changes go, each with the values the DP read and nothing else");

  tree = view.draw();
  const after = renderedText(tree).replace(/\s+/g, " ");
  assert.match(after, /1 panel written\. 1 panel was not written; the reason is under each\./);
  assert.match(after, /Not written: its red arrows changed after the DP read it/);
  assert.equal(checkbox(tree, "the roof"), undefined, "a written panel cannot be sent again");
  assert.match(renderedText(renderedNodes(tree, (node) => node.type === "li")[0]), /Written/);
  assert.deepEqual(view.state.boards, [{ id: "board", panels: [] }], "the board the server returned is handed up");
  assert.deepEqual(view.state.done, [{ kind: "dp", applied: 1, refused: 1, discarded: false }]);
});

test("A CAMERA DESTINATION THE DP PROPOSES SURVIVES THE ACCEPT, and is shown before it is accepted", async (context) => {
  /*
   * THE FIELD THE PRODUCT MEASURED AND COULD NOT REACH.
   *
   * §8as and §8bo measured that a camera destination carries the whole effect
   * of a move: naming real furniture ("the concrete ceiling and the lamps
   * burning above") produced a directed move, while a RELATION ("what stands
   * above the opening frame") made the model DRAW A MAN standing in an aperture
   * cut into the ceiling, at two independent seeds. §8bp then qualified the
   * shipped composer by render. The validator, the store, the composer and the
   * template all ship.
   *
   * And no human could put one on a panel. `dpSubmission` copied motion, camera
   * and subjectArrows BY NAME; `cameraDestination` is optional on both
   * `DpPassPanelChange` and `DpChangeSubmission`, so omitting it was type-clean
   * and silent. `DpDetail` did not render it either, so an artist could not even
   * see one proposed before accepting it away.
   *
   * THIS TEST FILE COULD NOT HAVE CAUGHT IT. `cameraDestination` appeared only
   * inside `before`, never as a proposed value, so every assertion passed over
   * a field that would have been discarded. A fixture that never exercises a
   * field cannot protect it.
   */
  const DEST = "the concrete ceiling and the lamps burning above";
  const proposal = {
    ...dpProposal,
    changes: [{
      panelId: "panel-7f3a", sceneNumber: 1, beat: "the roof",
      before: { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" },
      camera: "push-in", cameraDestination: DEST, note: "name what it lands on",
    }],
  };
  const view = await review(context, { kind: "dp", proposal }, (call) => {
    assert.equal(call.url, "/api/projects/p/storyboard-board/dp-pass/apply");
    return Response.json({ applied: [{ ...proposal.changes[0] }], refused: [], board: { id: "board", panels: [] } });
  });

  /* The artist must SEE it before accepting it. */
  const shown = renderedText(view.draw()).replace(/\s+/g, " ");
  assert.match(shown, /Camera lands on/, "the destination must be visible in the review");
  assert.match(shown, new RegExp(DEST.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    "the proposed destination itself must be on the page, not just its label");
  assert.match(shown, /nothing named/, "and what it is replacing must be stated");

  checkbox(view.draw(), "the roof").props.onChange({ target: { checked: true } });
  await clickRendered(renderedButton(view.draw(), "Apply 1 selected"));
  assert.equal(view.requests.length, 1);
  assert.deepEqual(view.requests[0].body, { changes: [{
    panelId: "panel-7f3a",
    before: { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" },
    camera: "push-in",
    cameraDestination: DEST,
  }] }, "the destination must reach the server; dropping it here is type-clean and silent");
});

test("BREAK-TEST: dpSubmission must name every field the DP can propose", () => {
  /*
   * The deliberate check. Remove `cameraDestination` from `dpSubmission` and the
   * test above goes red — but nothing else in this file does, and tsc stays
   * clean, because the field is optional on both sides. That combination is
   * exactly how it went unnoticed, so the source is asserted directly too.
   */
  const source = readFileSync(path.join(process.cwd(), "components/director/panel-revision-review.tsx"), "utf8");
  assert.match(source, /change\.cameraDestination !== undefined \? \{ cameraDestination: change\.cameraDestination \}/,
    "dpSubmission must carry cameraDestination, or an accepted destination is silently discarded");
  assert.match(source, /label="Camera lands on"/,
    "DpDetail must render it, or an artist accepts a value they were never shown");
});

test("Select all ticks every open change, and Discard puts the proposal away without a request", async (context) => {
  const view = await review(context, { kind: "dp", proposal: dpProposal }, () => { throw new Error("nothing may be sent"); });
  await clickRendered(renderedButton(view.draw(), "Select all"));
  let tree = view.draw();
  assert.ok(["the roof", "the city", "the signal"].every((beat) => checkbox(tree, beat).props.checked));
  assert.ok(renderedButton(tree, "Apply 3 selected"));
  await clickRendered(renderedButton(tree, "Clear selection"));
  tree = view.draw();
  assert.ok(renderedButton(tree, "Apply 0 selected"));
  await clickRendered(renderedButton(tree, "Discard"));
  tree = view.draw();
  assert.match(renderedText(tree), /Nothing was written\./);
  assert.equal(view.requests.length, 0);
  assert.deepEqual(view.state.done, [{ kind: "dp", applied: 0, refused: 0, discarded: true }]);
});

test("the hue review marks the colour words it takes out and sends only the ticked rewrite with the words it replaces", async (context) => {
  const before = "A ring of amber light pulses under him, the void deep violet.";
  const after = "A ring of light pulses under him, the void deep and still.";
  const proposal = {
    changes: [
      { panelId: "one", sceneNumber: 1, beat: "stubborn", hues: ["violet", "amber"], before, after, attempts: 2 },
      { panelId: "two", sceneNumber: 1, beat: "reaching", hues: ["gold"], before: "Gold light on his hands, wide and slow.", after: "Light on his hands, wide and slow, bright.", attempts: 1 },
    ],
    notes: [],
    refused: [],
  };
  const view = await review(context, { kind: "hues", proposal }, (call) => {
    assert.equal(call.url, "/api/projects/p/storyboard-board/revise-hues/apply");
    return Response.json({ applied: [], refused: [{ panelId: "one", beat: "stubborn", sceneNumber: 1, reason: "the rewrite was refused: still names a hue (violet)." }], board: null });
  });
  let tree = view.draw();
  assert.deepEqual(renderedNodes(tree, (node) => node.type === "mark").map(renderedText), ["amber", "violet", "Gold"], "the words the finder names are marked, and only those");
  assert.match(renderedText(tree).replace(/\s+/g, " "), /Colour words taken out: violet, amber/);
  assert.match(renderedText(tree).replace(/\s+/g, " "), /needed 2 tries/);
  checkbox(tree, "stubborn").props.onChange({ target: { checked: true } });
  tree = view.draw();
  await clickRendered(renderedButton(tree, "Apply 1 selected"));
  assert.deepEqual(view.requests.map((r) => r.body), [{ changes: [{ panelId: "one", before, after }] }]);
  tree = view.draw();
  assert.match(renderedText(tree).replace(/\s+/g, " "), /No panel was written\. 1 panel was not written/);
  assert.match(renderedText(tree).replace(/\s+/g, " "), /Not written: the rewrite was refused: still names a hue \(violet\)\./);
  assert.equal(checkbox(tree, "stubborn").props.checked, false, "a refused panel stays open and unticked");
  assert.deepEqual(view.state.boards, [], "no board, nothing handed up");
});
