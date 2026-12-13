import assert from "node:assert/strict";
import { test } from "node:test";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

/**
 * THE MOTION ROOM (2026-11-16; before it, the media beside the form, 2026-09-26). The opening frame and the take sat
 * ~2,300px below the first Motion control, so the artist wrote the motion words without the picture in view. Now the
 * take, or before there is one the opening still, leads on its own screen, held in view from xl (STICKY_MEDIA), with
 * Animate on the screen's own label line; the direction is beside it as numbered steps, and hiding it gives the screen
 * the whole width. Advanced's shot list keeps its stacked card. Placement only: the same controls and handlers.
 */
const packages = await readLtxShotWorkflowPackages();

async function mount(t, { artistMotionOnly, shot }) {
  t.mock.method(globalThis, "fetch", async (url) => { throw new Error(`no request expected: ${url}`); });
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const { STICKY_MEDIA } = await runtime.load("@/components/ui/primitives");
  const props = { project: mkProject([shot], { castPolicy: "none" }), shot, artistMotionOnly, ltxWorkflowPackages: packages, onUpdated() {}, onDeleted() {}, onProjectUpdated() {} };
  let tree = runtime.render(ShotCard, props);
  const expand = renderedNodes(tree, (n) => n.props["aria-label"] === "Expand")[0];
  if (expand) { await expand.props.onClick(); tree = runtime.render(ShotCard, props); }
  assert.ok(renderedNodes(tree, (n) => n.props["aria-label"] === "Collapse")[0], "the card is open");
  return { tree, STICKY_MEDIA, draw: () => runtime.render(ShotCard, props) };
}

const classOf = (node) => node.props.className ?? "";
/** The element that holds the given descendant, nearest first. */
function holders(tree, found) {
  const path = [];
  function walk(node, trail) {
    if (Array.isArray(node)) return node.some((child) => walk(child, trail));
    if (!node || typeof node !== "object") return false;
    if (node === found) { path.push(...trail); return true; }
    return walk(node.props.children, [node, ...trail]);
  }
  walk(tree, []);
  return path;
}
/** Every element in document order. */
function inOrder(tree) {
  const all = [];
  const walk = (n) => { if (Array.isArray(n)) return n.forEach(walk); if (!n || typeof n !== "object") return; all.push(n); walk(n.props.children); };
  walk(tree);
  return all;
}
const before = (tree, a, b) => { const all = inOrder(tree); return all.indexOf(a) < all.indexOf(b); };
const viewerOf = (tree) => renderedNodes(tree, (n) => n.props["data-motion-viewer"] !== undefined)[0];
const composerOf = (tree) => renderedNodes(tree, (n) => n.props["data-motion-composer"] !== undefined)[0];

const withKeyframe = () => ({ ...mkShot({ keyframe: ref("opening.png"), width: 1920, height: 1088 }), motionPrompt: "The view drifts toward the window." });

test("on the artist's Motion the opening still leads on its screen, held in view from xl, beside the direction in tabs, its words first", async (t) => {
  const { tree, STICKY_MEDIA, draw } = await mount(t, { artistMotionOnly: true, shot: withKeyframe() });
  const keyframe = renderedNodes(tree, (n) => n.type === "img" && n.props.alt === "keyframe")[0];
  assert.ok(keyframe, "the opening still is on the card");
  const viewer = viewerOf(tree);
  assert.ok(classOf(viewer).includes(STICKY_MEDIA), "the viewer is held in view from xl");
  assert.ok(holders(tree, keyframe).includes(viewer), "and holds the opening still");
  assert.ok(holders(tree, keyframe).some((n) => n.props["data-production-screen"] !== undefined), "on the screen");
  const words = renderedNodes(tree, (n) => n.type === "textarea" && n.props.value === "The view drifts toward the window.")[0];
  assert.ok(words, "the motion words are on the card");
  const composer = composerOf(tree);
  assert.ok(holders(tree, words).includes(composer), "the words are in the direction");
  assert.ok(!holders(tree, words).includes(viewer), "not in the held viewer");
  assert.ok(before(tree, viewer, composer), "the picture comes first, on a phone too");
  const grid = holders(tree, viewer)[0];
  assert.equal(grid, holders(tree, composer)[0], "viewer and direction are siblings in one grid");
  assert.match(classOf(grid), /xl:grid-cols-\[minmax\(0,1\.35fr\)_minmax\(22rem,1fr\)\]/);
  /* One tab at a time (owner, 2026-12-07): the words lead, and every panel stays mounted so a tab change loses nothing. */
  const tabs = renderedNodes(composer, (n) => n.props.role === "tab");
  assert.deepEqual(tabs.map((n) => n.props["data-motion-tab"]), ["words", "movement", "shot", "run"]);
  assert.deepEqual(tabs.map((n) => n.props["aria-selected"]), [true, false, false, false], "the words are open first");
  const panels = renderedNodes(composer, (n) => n.props.role === "tabpanel");
  assert.deepEqual(panels.map((n) => n.props.hidden), [false, true, true, true]);
  assert.ok(holders(tree, words).includes(panels[0]), "the words are on The words tab");
  assert.ok(renderedNodes(composer, (n) => n.props["data-motion-save"] !== undefined)[0], "saving sits outside every tab");
  await tabs[1].props.onClick();
  const moved = composerOf(draw());
  assert.deepEqual(renderedNodes(moved, (n) => n.props.role === "tabpanel").map((n) => n.props.hidden), [true, false, true, true], "a tab shows its own panel");
  assert.deepEqual(renderedNodes(moved, (n) => n.props.role === "tab").map((n) => n.props["aria-selected"]), [false, true, false, false]);
});

test("hiding the direction gives the screen the whole width, and showing it brings the same direction back", async (t) => {
  const { draw } = await mount(t, { artistMotionOnly: true, shot: withKeyframe() });
  await renderedNodes(draw(), (n) => n.props["aria-label"] === "Collapse")[0].props.onClick();
  const hidden = draw();
  assert.equal(composerOf(hidden), undefined, "the direction is hidden");
  const grid = holders(hidden, viewerOf(hidden))[0];
  assert.doesNotMatch(classOf(grid), /xl:grid-cols-/, "the screen spans the room");
  assert.ok(renderedNodes(hidden, (n) => n.type === "button" && /^\s*▶\s*Animate\s*$/.test(renderedText(n)))[0], "Animate stays on the screen");
  await renderedNodes(hidden, (n) => n.props["aria-label"] === "Expand")[0].props.onClick();
  assert.ok(composerOf(draw()), "and it comes back");
});

test("Advanced's shot card keeps the stacked layout, and a Motion shot with no still says where to make one", async (t) => {
  const advanced = await mount(t, { artistMotionOnly: false, shot: withKeyframe() });
  assert.equal(renderedNodes(advanced.tree, (n) => classOf(n).includes(advanced.STICKY_MEDIA)).length, 0, "Advanced keeps its stacked card");
  assert.ok(renderedNodes(advanced.tree, (n) => /\bsm:grid-cols-2\b/.test(classOf(n))).length > 0, "frame and take side by side, as before");
  assert.equal(viewerOf(advanced.tree), undefined, "no motion room in Advanced");

  const empty = await mount(t, { artistMotionOnly: true, shot: { ...mkShot({ keyframe: null, width: 1920, height: 1088 }), motionPrompt: "" } });
  const viewer = viewerOf(empty.tree);
  assert.match(renderedText(viewer), /No opening still yet/);
  assert.match(renderedText(viewer), /Create or upload the opening image in Still before animating/);
  assert.equal(renderedNodes(empty.tree, (n) => n.type === "button" && /Animate/.test(renderedText(n))).length, 0, "nothing to animate yet");
  assert.match(renderedText(composerOf(empty.tree)), /Create or upload the opening still in Still first/, "the direction says the still comes first");
});

/** The words a person sees without opening anything: a closed <details> shows only its summary, a hidden box nothing. */
function visibleText(node) {
  if (node == null || typeof node === "boolean") return "";
  if (Array.isArray(node)) return node.map(visibleText).join(" ");
  if (typeof node !== "object") return String(node);
  if (node.props.hidden === true) return "";
  if (node.type === "details" && !node.props.open) {
    return [node.props.children].flat(Infinity).filter((child) => child && typeof child === "object" && child.type === "summary").map(visibleText).join(" ");
  }
  return visibleText(node.props.children);
}

/*
 * NO DEVELOPER STRINGS IN THE ARTIST'S MOTION VIEW (2026-09-27). The Spark's Motion view carried twelve
 * `["1007","inputs","text"]` workflow paths, the keyframe's full ComfyUI path with three UUIDs (project,
 * shot, Run), a UUID filename under the frame and "8.7957s" in the header. The paths and exact values
 * are kept, whole, behind one "Graph paths" disclosure; the download keeps the whole file name.
 */
test("the artist's Motion view shows no workflow path and no UUID; the paths and exact values are one disclosure away, the length one tab away", async (t) => {
  const run = "1f03612f-1597-464f-8f75-b509e8dee811";
  const folder = "keyframe/projects/845ad9fd-109f-4901-ae03-5c420e45749d/shots/b9592da1-7963-4e83-9fe3-28830adaa609/runs";
  const shot = { ...mkShot({ keyframe: ref(`${run}_00001_.png`, folder), width: 1920, height: 1088, durationSeconds: 8.7957 }), motionPrompt: "The view drifts toward the window." };
  const { tree, draw } = await mount(t, { artistMotionOnly: true, shot });
  const seen = visibleText(tree);
  assert.doesNotMatch(seen, /\["/, "no API Workflow path in view");
  assert.doesNotMatch(seen, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, "no 36-character UUID in view");
  const badge = renderedNodes(tree, (n) => n.type === "span" && /^A 8\.7957 s take$/.test(n.props.title ?? ""))[0];
  assert.match(renderedText(badge), /^\s*8\.8s\s*·/, "the header's take length reads as a label, the exact length in its title");
  assert.match(seen, /1f03612f…_00001_\.png/, "the keyframe's file by its short name");
  const paths = renderedNodes(tree, (n) => n.props["aria-label"] === "Exact API Workflow paths")[0];
  assert.ok(paths, "the paths are kept on the card");
  assert.match(renderedText(paths), /\["\d+","inputs","text"\]/, "whole");
  assert.ok(renderedText(paths).includes(`${folder}/${run}_00001_.png`), "with the exact bound value");
  const download = renderedNodes(tree, (n) => n.type === "a" && typeof n.props.download === "string")[0];
  assert.equal(download.props.download, `${run}_00001_.png`, "the download keeps the whole name");
  assert.ok(renderedNodes(tree, (n) => n.type === "input" && String(n.props.value) === "8.7957")[0], "the exact length stays in its field");
  assert.doesNotMatch(seen, /Take length/, "the take's length waits on the Movement tab, not among the words");
  await renderedNodes(tree, (n) => n.props["data-motion-tab"] === "movement")[0].props.onClick();
  assert.match(visibleText(draw()), /Take length/, "one press away, not behind a disclosure");
});

/*
 * ANIMATE IN VIEW, AND THE TAKE WITH IT (2026-09-27, kept in the motion room 2026-11-16). Each action sits beside what
 * it acts on, on the screen's own label line: Re-animate and Review once there is a take, with their panels under the
 * line and above the screen; before there is a take, Animate on the opening still's line. The reading, Approve, Motion
 * Polish and Delete follow the take, in the held viewer, never in a bar pinned over it. Advanced keeps its one bar.
 */
const inLabelLine = (tree, node, label) => holders(tree, node).find((n) => /\bmin-h-\[24px\]/.test(classOf(n)) && new RegExp(`^\\s*${label}`, "i").test(renderedText(n)));
const button = (tree, pattern) => renderedNodes(tree, (n) => n.type === "button" && pattern.test(renderedText(n)))[0];
test("on the artist's Motion, New variation (Re-animate) and Review sit on the take's own line with their panels under it, and the rest follows the take", async (t) => {
  const shot = { ...withKeyframe(), clip: ref("take.mp4") };
  const { tree, draw } = await mount(t, { artistMotionOnly: true, shot });
  const animate = button(tree, /^\s*▶\s*New variation\s*$/);
  assert.ok(animate, "New variation is on the card");
  const viewer = viewerOf(tree);
  assert.ok(holders(tree, animate).includes(viewer), "New variation is inside the held viewer");
  const takeLine = inLabelLine(tree, animate, "Take");
  assert.ok(takeLine, "on the take's own label line, not a bar of its own");
  assert.equal(inLabelLine(tree, button(tree, /Review/), "Take"), takeLine, "Review shares the take's line");
  const take = renderedNodes(viewer, (n) => n.type === "video" && String(n.props.src ?? "").includes("take.mp4"))[0];
  assert.ok(take, "the take plays on the screen");
  assert.ok(holders(tree, take).some((n) => n.props["data-production-screen"] !== undefined));
  const keyframe = renderedNodes(viewer, (n) => n.type === "img" && n.props.alt === "keyframe")[0];
  assert.ok(keyframe, "the opening still stays in view, small, under the take");
  assert.ok(before(tree, take, keyframe), "the take leads");
  for (const pattern of [/Approve/, /^\s*Delete\s*$/]) {
    const after = button(tree, pattern);
    assert.ok(after, `${pattern} is on the card`);
    assert.ok(holders(tree, after).includes(viewer), `${pattern} stays in the held viewer`);
    assert.ok(before(tree, take, after), `${pattern} follows the take`);
    const inside = holders(tree, after).slice(0, holders(tree, after).indexOf(viewer));
    assert.equal(inside.filter((n) => /\bsticky\b/.test(classOf(n))).length, 0, `${pattern} is not a bar pinned over the media`);
  }
  assert.ok(renderedNodes(tree, (n) => n.props["aria-label"] === "Approval note")[0], "the approval note too");

  /* New variation's panel (Re-animate, named for its default new seed, 2026-12-01) and the take's notes open under the take's line. */
  await button(draw(), /^\s*▶\s*New variation\s*$/).props.onClick();
  await button(draw(), /Review/).props.onClick();
  const open = draw();
  const openViewer = viewerOf(open);
  const openTake = renderedNodes(openViewer, (n) => n.type === "video")[0];
  const line = inLabelLine(open, button(open, /^\s*▶\s*New variation\s*$/), "Take");
  /* Its panel says what a new take does to the one on screen. */
  const said = renderedNodes(open, (n) => n.props?.["data-motion-variation-consequence"] !== undefined);
  assert.equal(said.length, 1);
  assert.match(renderedText(said[0]), /The current take stays in Clip takes and can be put back; the cut keeps playing it until you update the cut in Edit\. The new seed is the clip's own: the still and its seed stay as they are\./);
  const start = button(open, /Start render/);
  const notes = renderedNodes(open, (n) => n.type === "textarea" && /What worked, what didn't/.test(n.props.placeholder ?? ""))[0];
  assert.ok(start && notes, "both panels are open");
  for (const [name, node] of [["Re-animate's panel", start], ["the notes", notes]]) {
    assert.ok(holders(open, node).includes(openViewer), `${name} opens in the viewer`);
    assert.ok(before(open, line, node) && before(open, node, openTake), `${name} opens under the line, above the take`);
  }
});

test("before there is a take, Animate sits on the opening still's line and opens its panel under it; Advanced keeps its one bar", async (t) => {
  const { tree, draw } = await mount(t, { artistMotionOnly: true, shot: withKeyframe() });
  const animate = button(tree, /^\s*▶\s*Animate\s*$/);
  assert.ok(animate, "Animate is on the card");
  assert.ok(inLabelLine(tree, animate, "Keyframe"), "on the opening still's own label line");
  await animate.props.onClick();
  const armed = draw();
  const start = button(armed, /Start render/);
  const still = renderedNodes(armed, (n) => n.type === "img" && n.props.alt === "keyframe")[0];
  assert.ok(holders(armed, start).includes(viewerOf(armed)), "its panel opens in the viewer");
  assert.ok(before(armed, start, still), "under the line, above the still it animates");

  const shot = { ...withKeyframe(), clip: ref("take.mp4") };
  const advanced = await mount(t, { artistMotionOnly: false, shot });
  const advancedAnimate = button(advanced.tree, /^\s*▶\s*Re-animate\s*$/);
  assert.ok(advancedAnimate);
  assert.equal(inLabelLine(advanced.tree, advancedAnimate, "(Keyframe|Clip|Take)"), undefined, "Advanced: Animate is in its bar, not on a media line");
  assert.equal(holders(advanced.tree, advancedAnimate).filter((n) => /\bsticky\b|\border-\d\b/.test(classOf(n))).length, 0, "Advanced: the bar is not held or reordered");
  assert.equal(holders(advanced.tree, button(advanced.tree, /Review/))[0], holders(advanced.tree, advancedAnimate)[0], "Advanced: Review shares Animate's bar");

  const failed = await mount(t, { artistMotionOnly: true, shot: { ...mkShot({ keyframe: null, width: 1920, height: 1088, stage: "failed" }), error: "The last take failed.", motionPrompt: "" } });
  assert.match(renderedText(viewerOf(failed.tree)), /The last take failed\./, "a failure is said on the screen's column, where the artist is looking");
});

/* Owner, 2026-11-19: "we need to see the still shot that was created verse what was animated". The still had been a 56-pixel thumbnail under the take. */
test("on Motion, a take plays beside the still it was animated from, at one size, the take first", async (t) => {
  const shot = { ...withKeyframe(), clip: ref("take.mp4") };
  const { tree } = await mount(t, { artistMotionOnly: true, shot });
  const pair = renderedNodes(viewerOf(tree), (n) => n.props["data-still-clip-pair"] !== undefined)[0];
  assert.ok(pair, "the pair is on the screen");
  const take = renderedNodes(pair, (n) => n.type === "video")[0], still = renderedNodes(pair, (n) => n.type === "img" && n.props.alt === "keyframe")[0];
  assert.ok(take && still, "the take and the still are both in it");
  assert.ok(before(tree, take, still), "the take leads");
  assert.doesNotMatch(still.props.className, /\bh-14\b/, "the still is not a thumbnail");
  assert.match(renderedText(pair), /The still\s+·\s+the picture this take was animated from/);
  assert.equal(renderedNodes(viewerOf(tree), (n) => n.type === "img" && /\bh-14\b/.test(n.props.className ?? "")).length, 0, "no second, thumbnail copy");
});
