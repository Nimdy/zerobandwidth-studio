import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { getPosePreset, DEFAULT_POSE_PRESET, clonePose } from "@/lib/projects/pose-presets";

function dragFrame(tree) { return renderedNodes(tree, node => node.props?.onPointerDown)[0]; }
function surface(width = 200, height = 200) {
  const captures = new Set();
  return { clientWidth: width, getBoundingClientRect: () => ({ left: 20, top: 30, width, height }),
    setPointerCapture: id => captures.add(id), hasPointerCapture: id => captures.has(id), releasePointerCapture: id => captures.delete(id), captures };
}
const point = (surface, clientX, clientY = 0) => ({ pointerId: 7, currentTarget: surface, target: surface, clientX, clientY });

test("reference comparison owns drag capture, clamps its divider, and never changes either source", async context => {
  context.mock.method(globalThis, "fetch", () => { throw new Error("comparison must not write or render"); });
  const runtime = await componentRuntime({ clientModules: ["@/components/cast/character-side-profile-workbench"] });
  const { EasyCharacterReferenceComparison } = await runtime.load("@/components/cast/character-side-profile-workbench");
  const render = () => runtime.render(EasyCharacterReferenceComparison, { currentSrc: "/current.png", newSrc: "/candidate.png", targetLabel: "Full Body" });
  const box = surface();dragFrame(render()).props.ref.current = box;
  const clip = () => renderedNodes(render(), node => !!node.props?.style?.clipPath)[0].props.style.clipPath;
  let prevented = 0;dragFrame(render()).props.onDragStart({ preventDefault() { prevented++; } });assert.equal(prevented, 1);
  dragFrame(render()).props.onPointerMove(point(box, 200));assert.equal(clip(), "inset(0 50% 0 0)", "hover cannot move the comparison");
  dragFrame(render()).props.onPointerDown(point(box, 70));assert.ok(box.captures.has(7));assert.equal(clip(), "inset(0 75% 0 0)");
  dragFrame(render()).props.onPointerMove(point(box, 400));assert.equal(clip(), "inset(0 0% 0 0)");
  dragFrame(render()).props.onPointerMove(point(box, -40));assert.equal(clip(), "inset(0 100% 0 0)");
  dragFrame(render()).props.onPointerUp(point(box, -40));assert.equal(box.captures.size, 0);
  dragFrame(render()).props.onPointerMove(point(box, 180));assert.equal(clip(), "inset(0 100% 0 0)");
  assert.deepEqual(renderedNodes(render(), node => node.type === "img").map(node => node.props.src), ["/candidate.png", "/current.png"]);
});

test("reference scrub drag selects stored Side and mirrored Side, snaps on release, and stops moving without another drag", async context => {
  context.mock.method(globalThis, "fetch", () => { throw new Error("reference scrub must not write or render"); });
  const runtime = await componentRuntime({ clientModules: ["@/components/character-turntable"] });
  const { CharacterTurntable } = await runtime.load("@/components/character-turntable");
  const ref = filename => ({ filename, type: "output", subfolder: "fixture" });
  const render = () => runtime.render(CharacterTurntable, { character: { id: "scrub", name: "Scrub", views: { body: ref("front.png"), side: ref("side.png"), back: ref("back.png") } }, onClose() {} });
  const box = surface(360);const current = () => renderedNodes(render(), node => node.type === "img")[0];
  assert.equal(current().props.alt, "Front Full-Body");
  dragFrame(render()).props.onPointerDown(point(box, 0));assert.ok(box.captures.has(7));
  dragFrame(render()).props.onPointerMove(point(box, 100));assert.equal(current().props.alt, "Side");
  dragFrame(render()).props.onPointerUp();assert.match(renderedText(render()), /90\s*°/);
  dragFrame(render()).props.onPointerMove(point(box, 280));assert.equal(current().props.alt, "Side");
  dragFrame(render()).props.onPointerDown(point(box, 0));dragFrame(render()).props.onPointerMove(point(box, 180));
  assert.equal(current().props.alt, "Side (mirrored)");assert.equal(current().props.style.transform, "scaleX(-1)");
  assert.match(current().props.src, /side.png/);
});

test("pose joint completion commits the exact settled draft on up, cancel and leave", async context => {
 for (const finish of ["onPointerUp", "onPointerCancel", "onPointerLeave"]) {
  await context.test(`pose joint drag updates locally and ${finish} commits the exact settled pose once`, async () => {
    const runtime = await componentRuntime({ clientModules: ["@/components/pose-editor"] });
    const { PoseEditor } = await runtime.load("@/components/pose-editor");
    let pose = clonePose(getPosePreset(DEFAULT_POSE_PRESET).pose);const original = clonePose(pose);const commits = [];
    const render = (readOnly = false) => runtime.render(PoseEditor, { pose, view: "front", width: 200, readOnly, onChange(next) { pose = next; }, onCommit(next) { commits.push(next); } });
    const canvas = () => renderedNodes(render(), node => node.type === "canvas")[0];
    const first = canvas();const box = surface(200, first.props.height);first.props.ref.current = box;
    const x = 20 + 100 + (pose.hips[0] - .5) * first.props.height;const y = 30 + pose.hips[1] * first.props.height;
    canvas().props.onPointerDown(point(box, x, y));assert.ok(box.captures.has(7));
    canvas().props.onPointerMove(point(box, x + 15, y + 12));assert.notDeepEqual(pose.hips, original.hips);assert.equal(commits.length, 0);
    canvas().props[finish]();assert.deepEqual(commits, [pose]);
    canvas().props[finish]();canvas().props.onPointerMove(point(box, x + 50, y + 50));assert.equal(commits.length, 1);
    const settled = pose;const readonly = renderedNodes(render(true), node => node.type === "canvas")[0];
    readonly.props.onPointerDown(point(box, x, y));readonly.props.onPointerMove(point(box, x + 30, y));readonly.props[finish]();
    assert.equal(pose, settled);assert.equal(commits.length, 1, "read-only canvas cannot begin a new edit");
  });
 }
});
