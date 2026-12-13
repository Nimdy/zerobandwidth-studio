import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { register } from "node:module";
import { mkProject, mkShot, ref, ltxReferenceSnapshotV3 } from "./helpers.mjs";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { getProject, updateShot } from "@/lib/projects/store";
import { cockpitDb } from "@/lib/server/sqlite";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { createProjectKeyframeWorkflowPackageSourceSnapshot, projectKeyframeWorkflowPackageSourceSha256 } from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import { createLtxReferenceJobSnapshot } from "@/lib/projects/ltx-reference-snapshot";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const projectRoute = await import("@/app/api/projects/[projectId]/timeline-edit/route");
const shotRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/timeline-edit/route");

const execFileP = promisify(execFile), RUN = "11111111-1111-4111-8111-111111111111";
const req = (method = "GET", value) => new Request("http://sandbox/api/timeline-edit", { method, ...(value === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(value) }) });
function noGpu(t) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(String(url)); assert.ok(String(url).endsWith("/queue")); assert.equal(options?.method ?? "GET", "GET");
    return Response.json({ queue_running: [], queue_pending: [] });
  });
  return calls;
}
async function persist(project) {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
}
async function fixture() {
  const clip = ref(`${randomUUID()}.mp4`, "timeline-route");
  await fs.mkdir(path.dirname(refToPath(clip)), { recursive: true });
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=24", "-frames:v", "12", "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", refToPath(clip)], { timeout: 30000 });
  const shot = mkShot({ id: "timeline-route-shot", clip, clipRunId: RUN, keyframe: ref("start.png"), castMemberIds: [], status: "completed", stage: "done", prompt: "  exact shot words\n" });
  const project = mkProject([shot], { id: `timeline-route-${randomUUID()}`, slug: "timeline-route", keyframeEngine: "z-image", promptEnhance: false, character: null });
  project.fps = 24;
  await persist(project);
  return { project, shot, projectCtx: { params: Promise.resolve({ projectId: project.id }) }, shotCtx: { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) } };
}
async function previewAndEnable(f) {
  const preview = await projectRoute.GET(req(), f.projectCtx);
  assert.equal(preview.status, 200, await preview.clone().text());
  const value = await preview.json();
  const response = await projectRoute.POST(req("POST", { action: "enable", expected: value.expected, edits: value.edits }), f.projectCtx);
  assert.equal(response.status, 200, await response.clone().text());
  return { preview: value, project: (await response.json()).project };
}
function generationSources(project) {
  const shot = project.shots[0];
  const keyframe = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const frozen = { filename: `ltx_reference_${RUN}.png`, subfolder: "", type: "input" };
  const identity = { sha256: "a".repeat(64), byteLength: 123 };
  const evidence = ltxReferenceSnapshotV3({ runId: RUN, recordedAt: "2026-09-07T00:00:00.000Z", projectId: project.id, shotId: shot.id,
    prompt: shot.prompt, seed: shot.seed, sourceKeyframe: shot.keyframe, frozenKeyframe: frozen, sourceKeyframeIdentity: identity, outputPrefix: ltxReferenceOutputPrefix(project, shot) }).intent.runEvidence;
  const ltx = createLtxReferenceJobSnapshot(project, shot, identity, frozen, evidence);
  return { keyframe, keyframeHash: projectKeyframeWorkflowPackageSourceSha256(keyframe), ltx, ltxHash: stableJsonSha256(ltx) };
}

test("actual timeline routes preview, explicitly convert and trim a verified take without changing generation snapshots", async t => {
  noGpu(t); const f = await fixture();
  const before = generationSources(await getProject(f.project.id));
  const converted = await previewAndEnable(f);
  assert.equal(converted.preview.totalSeconds, 0.5, "conversion uses twelve decoded frames, not requested generation seconds");
  assert.deepEqual(converted.project.timelineEditMode, { version: 1, fps: 24 });
  const read = await shotRoute.GET(req(), f.shotCtx); assert.equal(read.status, 200);
  const value = await read.json();
  const edited = { ...value.edit, inFrame: 2, outFrame: 10, holdFrames: 4 };
  const saved = await shotRoute.PUT(req("PUT", { expected: value.expected, edit: edited }), f.shotCtx);
  assert.equal(saved.status, 200, await saved.clone().text());
  const project = (await saved.json()).project;
  assert.deepEqual(project.shots[0].clipEdit, edited);
  assert.equal(project.shots[0].approved, f.shot.approved, "editorial save does not create an artist verdict");
  assert.deepEqual(generationSources(project), before, "plain keyframe and LTX source objects and stored hashes remain byte-identical");
  assert.equal((await shotRoute.PUT(req("PUT", { expected: value.expected, edit: { ...edited, holdFrames: 5 } }), f.shotCtx)).status, 409, "a stale prior-edit precondition cannot overwrite the saved edit");
});

test("actual timeline save refuses malformed bounds, forged decoded metadata and changed bytes", async t => {
  noGpu(t); const f = await fixture(); await previewAndEnable(f);
  const value = await (await shotRoute.GET(req(), f.shotCtx)).json();
  assert.equal((await shotRoute.PUT(req("PUT", { expected: value.expected, edit: { ...value.edit, outFrame: 13 } }), f.shotCtx)).status, 400);
  const forged = { ...value.edit, source: { ...value.edit.source, frameCount: 13 } };
  assert.equal((await shotRoute.PUT(req("PUT", { expected: value.expected, edit: forged }), f.shotCtx)).status, 422);
  await fs.appendFile(refToPath(f.shot.clip), "changed bytes at the same locator");
  assert.equal((await shotRoute.PUT(req("PUT", { expected: value.expected, edit: value.edit }), f.shotCtx)).status, 422);
  assert.deepEqual((await getProject(f.project.id)).shots[0].clipEdit, value.edit, "failed verification preserves the previous saved edit");
});

test("actual timeline save refuses a new Run at the same clip filename", async t => {
  noGpu(t); const f = await fixture(); await previewAndEnable(f);
  const value = await (await shotRoute.GET(req(), f.shotCtx)).json();
  await updateShot(f.project.id, f.shot.id, { clipRunId: "22222222-2222-4222-8222-222222222222" });
  assert.equal((await shotRoute.PUT(req("PUT", { expected: value.expected, edit: value.edit }), f.shotCtx)).status, 409);
});

test("actual timeline save rechecks source bytes under the lock after full decoding has finished", async t => {
  noGpu(t); const f = await fixture(); await previewAndEnable(f);
  const value = await (await shotRoute.GET(req(), f.shotCtx)).json();
  const originalRemove = fs.rm.bind(fs);
  let replaced = false;
  t.mock.method(fs, "rm", async (file, ...args) => {
    const result = await originalRemove(file, ...args);
    if (!replaced && String(file).includes("cockpit-timeline-probe-")) {
      replaced = true;
      await fs.appendFile(refToPath(f.shot.clip), "changed after full decode");
    }
    return result;
  });
  const response = await shotRoute.PUT(req("PUT", { expected: value.expected, edit: { ...value.edit, holdFrames: 2 } }), f.shotCtx);
  assert.equal(replaced, true, "the real full-decode completion boundary was reached");
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /changed after timeline verification/);
  assert.deepEqual((await getProject(f.project.id)).shots[0].clipEdit, value.edit);
});

test("actual timeline save uses the scoped active ledger and leaves unrelated queued work alone", async t => {
  const calls = noGpu(t), f = await fixture(); await previewAndEnable(f);
  const value = await (await shotRoute.GET(req(), f.shotCtx)).json();
  const id = randomUUID(), stamp = new Date().toISOString();
  cockpitDb().prepare("INSERT INTO cockpit_jobs (id,kind,job_class,status,project_id,shot_id,stage,payload_json,result_json,created_at,updated_at) VALUES (?,'render-stage','gpu','queued',?,?,'clip','{}','{}',?,?)").run(id, f.project.id, f.shot.id, stamp, stamp);
  try {
    calls.length = 0;
    const blocked = await shotRoute.PUT(req("PUT", { expected: value.expected, edit: value.edit }), f.shotCtx);
    assert.equal(blocked.status, 409); assert.equal(calls.length, 0, "own active ledger refuses before any queue request");
    cockpitDb().prepare("UPDATE cockpit_jobs SET shot_id='unrelated-shot' WHERE id=?").run(id);
    const allowed = await shotRoute.PUT(req("PUT", { expected: value.expected, edit: value.edit }), f.shotCtx);
    assert.equal(allowed.status, 200, await allowed.clone().text());
    assert.equal(calls.length, 0, "a source-only shot edit does not take the global queue gate");
  } finally { cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id=?").run(id); }
});

test("actual timeline metadata preview refuses missing media and conversion refuses stale selected takes", async t => {
  noGpu(t); const f = await fixture();
  const preview = await (await projectRoute.GET(req(), f.projectCtx)).json();
  await updateShot(f.project.id, f.shot.id, { clipRunId: "22222222-2222-4222-8222-222222222222" });
  assert.equal((await projectRoute.POST(req("POST", { action: "enable", expected: preview.expected, edits: preview.edits }), f.projectCtx)).status, 409);
  assert.equal((await getProject(f.project.id)).timelineEditMode, undefined);
  await fs.rm(refToPath(f.shot.clip));
  assert.equal((await shotRoute.GET(req(), f.shotCtx)).status, 422);
  assert.equal((await projectRoute.GET(req(), f.projectCtx)).status, 422);
});

test("actual timeline conversion ignores unrelated queued GPU work and blocks its own project without a Comfy queue probe", async t => {
  const calls = noGpu(t), f = await fixture();
  const preview = await (await projectRoute.GET(req(), f.projectCtx)).json();
  const id = randomUUID(), stamp = new Date().toISOString();
  cockpitDb().prepare("INSERT INTO cockpit_jobs (id,kind,job_class,status,project_id,shot_id,stage,payload_json,result_json,created_at,updated_at) VALUES (?,'render-stage','gpu','queued','unrelated-project','unrelated-shot','clip','{}','{}',?,?)").run(id, stamp, stamp);
  try {
    const converted = await projectRoute.POST(req("POST", { action: "enable", expected: preview.expected, edits: preview.edits }), f.projectCtx);
    assert.equal(converted.status, 200, await converted.clone().text());
    assert.equal(calls.length, 0, "conversion only edits timeline metadata; it never probes or claims the GPU queue");
    const before = await getProject(f.project.id);
    const nextPreview = await (await projectRoute.GET(req(), f.projectCtx)).json();
    cockpitDb().prepare("UPDATE cockpit_jobs SET project_id=?,shot_id=? WHERE id=?").run(f.project.id, f.shot.id, id);
    const blocked = await projectRoute.POST(req("POST", { action: "enable", expected: nextPreview.expected, edits: nextPreview.edits }), f.projectCtx);
    assert.equal(blocked.status, 409);
    assert.match((await blocked.json()).error, /active|queued|generation|work/i);
    assert.equal(calls.length, 0);
    assert.deepEqual(await getProject(f.project.id), before);
  } finally { cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id=?").run(id); }
});
