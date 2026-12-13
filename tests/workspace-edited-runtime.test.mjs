import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

function fixture() {
  const clip = ref("current.mp4");
  return mkProject([{ ...mkShot(), clip, clipRunId: "run", durationSeconds: 10,
    clipEdit: { version: 1, source: { ref: clip, clipRunId: "run", sha256: "a".repeat(64), byteLength: 100,
      frameCount: 97, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 12, outFrame: 72, holdFrames: 24, outputFps: 24 } }],
  { timelineEditMode: { version: 1, fps: 24 }, targetDurationSeconds: 4 });
}
async function draw(t, project) {
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  return runtime.render(ProjectWorkspace, { initialProject: project, ltxWorkflowPackages: {} });
}

test("Workspace header reports the shared edited cut duration and compares that duration to the target", async t => {
  const tree = await draw(t, fixture());
  assert.ok(renderedNodes(tree, n => n.type === "span" && renderedText(n) === "3.500s cut").length);
  assert.doesNotMatch(renderedText(tree), /0:10\s+runtime/);
  const target = renderedNodes(tree, n => n.type === "span" && /target\s+0:04/.test(renderedText(n)))[0];
  assert.ok(target);
  assert.doesNotMatch(target.props.className, /warm/, "a3.5s cut does not exceed a4s target merely because generation requested10s");
});

test("Workspace header explicitly refuses unknown edited duration when a take changes or lacks an edit", async t => {
  for (const mutate of [p => { p.shots[0].clipRunId = "replacement"; }, p => { delete p.shots[0].clipEdit; }]) {
    const project = fixture(); mutate(project);
    const tree = await draw(t, project);
    assert.match(renderedText(tree), /Cut needs verification/);
    assert.doesNotMatch(renderedText(tree), /0:10\s+runtime|3\.500s cut/);
  }
});

test("Workspace legacy runtime keeps the existing requested-duration behavior", async t => {
  const project = fixture(); delete project.timelineEditMode;
  const tree = await draw(t, project);
  assert.match(renderedText(tree), /0:10\s+runtime/);
  assert.doesNotMatch(renderedText(tree), /3\.500s cut|Cut needs verification/);
});
