/**
 * A SIZE THE LANE CANNOT RENDER IS REFUSED AT ADMISSION AND SHOWN AS SUCH IN THE MENU (deploy 212, 2026-11-27).
 *
 * Found live: a Film whose project size was "Native" with no lane pin sent three clips through Animate all; all three
 * were ADMITTED and failed at once in the worker, because the unpinned lane is two-stage, the 1920x1088 canvas
 * resolves to 960x544 at Native, and the two-stage lane needs both sides to be multiples of 64. "Upscaled 2x" rendered.
 *
 * Held here: the render-all route refuses each shot BEFORE queueing, with a reason naming the size and the lane's
 * constraint, and writes nothing; the single-shot admission (the owner render-all, the clip route and the Director
 * share) refuses the same way; a renderable size on the same Film is not refused for size; the size menus mark a size
 * the lane cannot render as unavailable, with its reason, and name a lane change in the option instead of making it
 * silently. Nothing here renders or reaches a GPU.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

/* A dead ComfyUI address: should a regression let the route admit and start the in-process worker, it can reach
 * nothing real. (The Spark's own ComfyUI listens on the default address.) */
process.env.COMFY_URL = "http://127.0.0.1:9";
const renderAll = await import("@/app/api/projects/[projectId]/shots/render-all/route");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { ltxRenderSizeRefusal, ltxRenderSizeChoice, LTX_RENDER_BUDGETS } = await import("@/lib/projects/ltx-render-budget");
const { readLtxShotWorkflowPackages } = await import("@/lib/projects/ltx-shot-package-server");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const SIZE_REFUSAL = /size cannot render on this lane/;

async function withProfile(profileId, fn) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = profileId;
  resetRuntimePolicyCache();
  try { return await fn(); } finally { process.env.COCKPIT_HARDWARE_PROFILE = previous; resetRuntimePolicyCache(); }
}

/** The deploy-212 Film: three shots on a 1920x1088 canvas, each with its still, no lane pin, the size on the project. */
async function film(budgetId, { packageId = null } = {}) {
  const id = `size-${randomUUID().slice(0, 8)}`;
  const shots = [];
  for (const [n, label] of [[1, "Lantern"], [2, "Rowboat"], [3, "Teapot"]]) {
    const keyframe = { filename: `${id}-${n}.png`, subfolder: "keyframes", type: "output" };
    await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder), { recursive: true });
    await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, keyframe.subfolder, keyframe.filename), Buffer.from(`still ${id} ${n}\n`));
    shots.push({
      ...mkShot({ id: `${id}-${n}`, index: n, label, prompt: `A ${label.toLowerCase()} at dusk.`, width: 1920, height: 1088, fps: 24, durationSeconds: 5, status: "completed", stage: "keyframe_ready", keyframe }),
      motionPrompt: `The ${label.toLowerCase()} sways gently.`, keyframeRunId: null, motionEngine: "ltx", ltxPackageId: null, ltxRenderBudgetId: null,
    });
  }
  const project = mkProject(shots, { id, slug: id, castPolicy: "none", width: 1920, height: 1088, ltxRenderBudgetId: budgetId, ltxPackageId: packageId });
  await fs.writeFile(DB_FILE(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return project;
}

const jobsFor = (projectId) => cockpitDb().prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE project_id = ?").get(projectId).count;
const post = (projectId, body) => renderAll.POST(
  new Request(`http://127.0.0.1/api/projects/${projectId}/shots/render-all`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ projectId }) },
);

for (const profile of ["dgx-spark", "rtx5090"]) {
  test(`Animate all refuses every shot at a size its lane cannot render, before queueing, and writes nothing (${profile})`, async () => {
    await withProfile(profile, async () => {
      const project = await film("native");
      const before = await fs.readFile(DB_FILE(), "utf8");
      const response = await post(project.id, { phase: "clips", shotIds: project.shots.map((s) => s.id) });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body.admitted, [], "nothing that cannot render is admitted");
      assert.deepEqual(body.refused.map((r) => r.label), ["Lantern", "Rowboat", "Teapot"], "refused per shot, by name");
      for (const { reason } of body.refused) {
        assert.match(reason, /"Native" size cannot render on this lane/, "names the size chosen");
        assert.match(reason, /960x544/, "names the geometry it resolves to");
        assert.match(reason, /multiples of 64/, "names the lane's constraint");
        assert.match(reason, /Nothing was queued/);
      }
      assert.equal(jobsFor(project.id), 0, "no Run, no job row");
      assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, "the store is byte-identical: no claim, no status, no lane or size change");
    });
  });
}

test("the single-shot clip admission refuses the same size before any claim or worker start", async () => {
  await withProfile("dgx-spark", async () => {
    const project = await film("native");
    let workerStarts = 0; let claims = 0;
    await assert.rejects(
      enqueueRenderStageJob({ projectId: project.id, shotId: project.shots[0].id, stage: "clip" }, {
        startGpuWorker() { workerStarts++; }, beforePersistShotClaim() { claims++; },
      }),
      (error) => error.status === 409 && SIZE_REFUSAL.test(error.message) && /multiples of 64/.test(error.message),
    );
    assert.deepEqual([workerStarts, claims, jobsFor(project.id)], [0, 0, 0]);
  });
});

test("a renderable size on the same Film is admitted, on the two-stage and the single-stage lane", async () => {
  /* Through the shared admission with the worker stubbed: the route would start the real in-process GPU worker. */
  await withProfile("dgx-spark", async () => {
    for (const [budgetId, packageId] of [["upscaled-2x", null], ["native", "ltx25-i2v"]]) {
      const project = await film(budgetId, { packageId });
      let workerStarts = 0;
      const result = await enqueueRenderStageJob({ projectId: project.id, shotId: project.shots[0].id, stage: "clip" }, { startGpuWorker() { workerStarts++; } })
        .catch((error) => ({ refused: error.message }));
      assert.equal(result.refused, undefined, `${budgetId} on ${packageId ?? "the unpinned lane"} was refused: ${result.refused}`);
      assert.equal(result.ok, true);
      assert.equal(jobsFor(project.id), 1, "one Run is queued");
      assert.equal(workerStarts, 1);
    }
  });
});

test("the size rule: two-stage needs /64 at this canvas, single-stage refuses an upscale, valid pairs pass", () => {
  const canvas = { width: 1920, height: 1088 };
  const px = (id) => LTX_RENDER_BUDGETS[id].targetPixels;
  assert.match(ltxRenderSizeRefusal({ packageId: "ltx25-i2v-two-stage", canvas, targetPixels: px("native") }), /960x544.*multiples of 64|multiples of 64.*960x544/s);
  assert.equal(ltxRenderSizeRefusal({ packageId: "ltx25-i2v-two-stage", canvas, targetPixels: px("upscaled-2x") }), null);
  assert.equal(ltxRenderSizeRefusal({ packageId: "ltx25-i2v", canvas, targetPixels: px("native") }), null);
  assert.ok(ltxRenderSizeRefusal({ packageId: "ltx25-i2v", canvas, targetPixels: px("upscaled-2x") }));
  // A 1:1 canvas at Upscaled resolves to 1440x1440 on two-stage, which is not /64; the menu has to say so.
  const square = ltxRenderSizeChoice({ budgetId: "upscaled-2x", resolvedPackageId: "ltx25-i2v-two-stage", canvas: { width: 1440, height: 1440 } });
  assert.equal(square.ok, false);
  assert.match(square.reason, /1440x1440/);
  // Native on the unpinned lane is renderable only by the declared move to the single-stage lane.
  assert.deepEqual(ltxRenderSizeChoice({ budgetId: "native", resolvedPackageId: "ltx25-i2v-two-stage", canvas }), { ok: true, switchesTo: "ltx25-i2v" });
});

const packages = await readLtxShotWorkflowPackages();
async function projectSettings(t, project) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => { calls.push({ url, body: init.body ? JSON.parse(init.body) : null }); return Response.json({ ...project, ...calls.at(-1).body }); });
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const draw = () => runtime.render(ProjectWorkspace, { initialProject: project, ltxWorkflowPackages: packages });
  await clickRendered(renderedButton(draw(), "Project settings"));
  const select = () => renderedNodes(draw(), (n) => n.type === "select" && n.props.id === "project-render-budget")[0];
  const option = (value) => renderedNodes(select(), (n) => n.type === "option" && n.props.value === value)[0];
  return { draw, calls, select, option };
}

test("the project size menu marks a size its lane cannot render for this canvas, with the reason, and writes nothing", async (t) => {
  const page = await projectSettings(t, { ...mkProject([], { width: 1440, height: 1440, aspect: "1:1" }), ltxPackageId: null, ltxRenderBudgetId: "native" });
  const upscaled = page.option("upscaled-2x");
  assert.equal(upscaled.props.disabled, true);
  assert.match(renderedText(upscaled), /unavailable on this lane/);
  assert.match(renderedText(page.draw()), /Upscaled 2x \(two-stage\)\s*:\s*The two-stage lane .*multiples of 64.*1440x1440/s, "the reason is shown beside the menu");
  await page.select().props.onChange({ target: { value: "upscaled-2x" } });
  assert.equal(page.calls.length, 0, "an unrenderable size is never saved");
  assert.equal(page.select().props.value, "native");
});

test("the project size menu names a lane change in the option and flags a saved size its lane cannot render", async (t) => {
  // The deploy-212 state: Native written with no lane pin, so the unpinned two-stage lane cannot render it.
  const page = await projectSettings(t, { ...mkProject([], { width: 1920, height: 1088 }), ltxPackageId: null, ltxRenderBudgetId: "native" });
  assert.match(renderedText(page.option("native")), /switches to LTX 2\.5/, "the lane change is declared before the click");
  assert.equal(page.option("upscaled-2x").props.disabled, false);
  assert.match(renderedText(page.draw()), /saved size cannot render on the project's lane: .*960x544/s);
  await page.select().props.onChange({ target: { value: "upscaled-2x" } });
  assert.deepEqual(page.calls.map((c) => c.body), [{ ltxRenderBudgetId: "upscaled-2x" }], "a renderable size on the lane in force saves the size alone");
});

test("the artist Motion size menu marks a size the resolved graph cannot render at the shot's canvas", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/ltx-motion-capabilities"] });
  try {
    const { LtxMotionCapabilities } = await runtime.load("@/components/ltx-motion-capabilities");
    const changes = [];
    const props = { packageId: "ltx25-i2v-two-stage", budgetId: "native", canvas: { width: 1440, height: 1440 }, disabled: false, onChange(change) { changes.push(change); } };
    const size = (tree) => renderedNodes(tree, (n) => n.props["aria-label"] === "Motion output size")[0];
    const tree = runtime.render(LtxMotionCapabilities, props);
    const upscaled = renderedNodes(size(tree), (n) => n.type === "option" && n.props.value === "upscaled")[0];
    assert.equal(upscaled.props.disabled, true);
    assert.match(renderedText(upscaled), /unavailable/);
    size(tree).props.onChange({ target: { value: "upscaled" } });
    assert.deepEqual(changes, [], "no graph or size substitute is chosen");
    assert.match(renderedText(runtime.render(LtxMotionCapabilities, props)), /1440x1440.*Current settings are unchanged/s);
    const film = runtime.render(LtxMotionCapabilities, { ...props, canvas: { width: 1920, height: 1088 } });
    assert.equal(renderedNodes(size(film), (n) => n.type === "option" && n.props.value === "upscaled")[0].props.disabled, false, "16:9 at Upscaled renders on two-stage");
  } finally { runtime.dispose(); }
});
