import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { register } from "node:module";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";
import { createRenderStageJob, updateJob } from "@/lib/projects/gpu-job-store";
import { getProjectReadOnly } from "@/lib/projects/store";
import { projectWithLiveRenderState } from "@/lib/projects/project-render-state";
import { activeRenderJobPhase } from "@/lib/projects/render-job-lifecycle";
import { createProjectKeyframeWorkflowPackageSourceSnapshot } from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import { createProjectKeyframeWorkflowPackagePayload } from "@/lib/projects/project-keyframe-workflow-package-contract";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const { GET } = await import("../app/api/projects/[projectId]/route.ts");

test("project GET displays the running durable owner without changing raw Shot state or media", async (t) => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("project projection must not contact ComfyUI"));
  const project = mkProject([mkShot({ status: "queued", stage: "clip", keyframe: ref("opening.png"), clip: ref("prior.mp4") })]);
  const job = createRenderStageJob({ projectId: project.id, shotId: project.shots[0].id, stage: "clip" });
  project.shots[0].promptId = job.id;
  const projectFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  await fs.writeFile(projectFile, JSON.stringify({ projects: [project], __itemsMigrated: true }));
  updateJob(job.id, { status: "running" });
  const before = await fs.readFile(projectFile);
  const raw = await getProjectReadOnly(project.id);
  const response = await GET(new Request(`http://localhost/api/projects/${project.id}`), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(response.status, 200);
  const displayed = (await response.json()).project;
  assert.equal(displayed.shots[0].status, "rendering", "project refresh must agree with the status poll for the same running Run");
  assert.deepEqual(displayed, { ...raw, shots: [{ ...raw.shots[0], status: "rendering" }] });
  assert.equal((await getProjectReadOnly(project.id)).shots[0].status, "queued", "source authority retains the stored lifecycle");
  assert.deepEqual(await fs.readFile(projectFile), before, "GET writes no project bytes");
});

function ownedFixture() {
  const shot = { ...mkShot({ status: "queued", stage: "clip", keyframe: ref("opening.png"), clip: ref("prior.mp4") }),
    promptId: "run-a", clipRunId: "previous-run", originalClip: ref("original.mp4"), takes: [{ createdAt: "before", clip: ref("take.mp4") }] };
  const project = mkProject([shot]);
  const job = { id: "run-a", projectId: project.id, shotId: shot.id, stage: "clip", jobClass: "gpu", kind: "render-stage", status: "running", payload: {}, result: {} };
  return { project, shot, job };
}

test("project render display accepts only the exact active project, Shot, Run and stage owner", () => {
  const { project, job } = ownedFixture();
  for (const changed of [
    { projectId: "another-project" }, { shotId: "another-shot" }, { id: "another-run" },
    { stage: "keyframe" }, { jobClass: "cpu" }, { kind: "motion-polish" },
  ]) {
    assert.equal(projectWithLiveRenderState(project, [{ ...job, ...changed }]), project, JSON.stringify(changed));
  }
  const before = structuredClone(project);
  const displayed = projectWithLiveRenderState(project, [job]);
  assert.equal(displayed.shots[0].status, "rendering");
  assert.deepEqual(displayed.shots[0], { ...project.shots[0], status: "rendering" });
  assert.deepEqual(project, before, "projection cannot mutate the stored input object");
});

test("project render display follows a real requeue and preserves terminal or changed-Run media", () => {
  const { project, job } = ownedFixture();
  const rendering = projectWithLiveRenderState(project, [job]);
  for (const status of ["admitting", "queued", "claimed"]) {
    assert.equal(projectWithLiveRenderState(rendering, [{ ...job, status }]).shots[0].status, "queued", status);
  }
  for (const status of ["succeeded", "failed", "stopped"]) {
    assert.equal(projectWithLiveRenderState(project, [{ ...job, status }]), project, "GET cannot settle a terminal Run");
  }
  const terminal = { ...project, shots: [{ ...project.shots[0], status: "completed", stage: "done", promptId: null,
    clip: ref("adopted.mp4"), output: ref("adopted.mp4"), clipRunId: "run-a", error: null }] };
  assert.equal(projectWithLiveRenderState(terminal, [job]), terminal, "a late active read cannot overwrite adopted media");
  const next = { ...project, shots: [{ ...project.shots[0], promptId: "run-b" }] };
  assert.equal(projectWithLiveRenderState(next, [job]), next, "an old Run cannot become the new shot's progress");
  assert.equal(projectWithLiveRenderState(project, []), project, "absence is not invented failure or completion");
});

test("the shared lifecycle keeps existing claim semantics and has no terminal adoption rule", () => {
  for (const kind of ["render-stage", "render-chain", "workflow-package"]) {
    for (const status of ["admitting", "queued"]) assert.equal(activeRenderJobPhase({ kind, status }), "queued");
    assert.equal(activeRenderJobPhase({ kind, status: "claimed" }), kind === "workflow-package" ? "rendering" : "queued");
    assert.equal(activeRenderJobPhase({ kind, status: "running" }), "rendering");
    for (const status of ["succeeded", "failed", "stopped"]) assert.equal(activeRenderJobPhase({ kind, status }), null);
  }
  assert.equal(activeRenderJobPhase({ kind: "motion-polish", status: "running" }), null);
});

test("Workflow Package progress preserves its identity and hold checks before projecting a claim", () => {
  const shot = mkShot({ includeCharacter: false });
  const project = mkProject([shot], { keyframeEngine: "z-image", character: null, location: null });
  const source = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const payload = createProjectKeyframeWorkflowPackagePayload({ source, promptAuthorship: exactPromptAuthorshipEvidence({ projectId: project.id, shotId: shot.id, prompt: shot.prompt }) });
  const keyframe = { ...project, shots: [{ ...shot, status: "queued", stage: "keyframe", promptId: "package-run" }] };
  const job = { ...ownedFixture().job, id: "package-run", projectId: project.id, shotId: shot.id, kind: "workflow-package", stage: "keyframe", status: "claimed", resourceType: "project-keyframe", resourceId: shot.id, payload };
  assert.equal(projectWithLiveRenderState(keyframe, [job]).shots[0].status, "rendering", "a valid package claim retains its existing status semantics");
  for (const changed of [
    { resourceType: "item" }, { resourceId: "another-shot" }, { payload: {} },
    { result: { workflowPackageHold: { reason: "Receipt evidence needs recovery." } } },
  ]) assert.equal(projectWithLiveRenderState(keyframe, [{ ...job, ...changed }]), keyframe, JSON.stringify(changed));
});
