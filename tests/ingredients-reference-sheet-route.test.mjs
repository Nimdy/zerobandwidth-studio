import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { register } from "node:module";
import sharp from "sharp";
import { createProject, addShot, getProjectReadOnly, updateShot } from "@/lib/projects/store";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { cockpitDb } from "@/lib/server/sqlite";
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/ingredients-reference-sheet/route");

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
async function fixture(t) {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Sheet routes must never request ComfyUI or the GPU queue"); });
  const project = await createProject({ name: "Sheet route", ltxRenderBudgetId: "native" });
  const shot = await addShot(project.id, { prompt: "A reference-only scene." });
  const bytes = await sharp({ create: { width: 960, height: 544, channels: 3, background: "#934255" } }).png().toBuffer();
  return { project, shot, bytes, context: { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) } };
}
function upload(bytes, field = "file") {
  const body = new FormData(); body.set(field, new File([bytes], "sheet.png", { type: "image/png" }));
  return new Request("http://sandbox/api/reference-sheet", { method: "POST", body });
}
function json(value) {
  return new Request("http://sandbox/api/reference-sheet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
}

async function historicalSheet(f) {
  const sheetRef = await saveOutputFile("historical-reference-sheet", `${randomUUID()}.png`, f.bytes);
  const sheet = { version: 1, ref: sheetRef, sha256: sha(f.bytes), byteLength: f.bytes.length, width: 960, height: 544 };
  await updateShot(f.project.id, f.shot.id, {
    ltxPackageId: "ltx25-ingredients-reference-only", ingredientsReferenceSheet: sheet,
  });
  return sheet;
}

test("retired sheet HTTP uploads and composition refuse before parsing or writing and preserve saved evidence", async t => {
  const f = await fixture(t);
  const saved = await historicalSheet(f);
  const before = await getProjectReadOnly(f.project.id);
  const beforeFiles = await fs.readdir(process.env.COMFY_OUTPUT_DIR, { recursive: true });
  const requests = [
    upload(f.bytes), upload(f.bytes, "image"),
    json({ panels: [{ label: "My place", ref: saved.ref }] }),
  ];
  for (const request of requests) {
    t.mock.method(request, "formData", async () => { assert.fail("A retired preparation must refuse before consuming an upload"); });
    t.mock.method(request, "json", async () => { assert.fail("A retired preparation must refuse before reading panels"); });
    const response = await route.POST(request, f.context);
    assert.equal(response.status, 410, await response.clone().text());
    assert.match((await response.json()).error, /retired/i);
  }
  assert.deepEqual(await getProjectReadOnly(f.project.id), before);
  assert.deepEqual(await fs.readFile(refToPath(saved.ref)), f.bytes);
  assert.deepEqual(await fs.readdir(process.env.COMFY_OUTPUT_DIR, { recursive: true }), beforeFiles);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE project_id = ?").get(f.project.id).count, 0);
});

test("clearing a historical sheet retains its bytes and package pin", async t => {
  const f = await fixture(t);
  const saved = await historicalSheet(f);
  const response = await route.DELETE(new Request("http://sandbox", { method: "DELETE" }), f.context);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).sheet, null);
  const shot = (await getProjectReadOnly(f.project.id)).shots[0];
  assert.equal(shot.ingredientsReferenceSheet, null);
  assert.equal(shot.ltxPackageId, "ltx25-ingredients-reference-only");
  assert.deepEqual(await fs.readFile(refToPath(saved.ref)), f.bytes);
  const missingContext = { params: Promise.resolve({ projectId: f.project.id, shotId: "absent" }) };
  assert.equal((await route.DELETE(new Request("http://sandbox", { method: "DELETE" }), missingContext)).status, 404);
});

function queueJob(projectId, shotId) {
  const id = randomUUID(), stamp = new Date().toISOString();
  cockpitDb().prepare("INSERT INTO cockpit_jobs (id,kind,job_class,status,project_id,shot_id,stage,payload_json,result_json,created_at,updated_at) VALUES (?,'render-stage','gpu','queued',?,?,'clip','{}','{}',?,?)").run(id, projectId, shotId, stamp, stamp);
  return id;
}

test("historical sheet clearing blocks its active shot and leaves unrelated work alone", async t => {
  const f = await fixture(t);
  const saved = await historicalSheet(f);
  const id = queueJob(f.project.id, f.shot.id);
  try {
    const response = await route.DELETE(new Request("http://sandbox", { method: "DELETE" }), f.context);
    assert.equal(response.status, 409);
    assert.deepEqual((await response.json()).activeShotIds, [f.shot.id]);
    assert.deepEqual((await getProjectReadOnly(f.project.id)).shots[0].ingredientsReferenceSheet, saved);
    assert.deepEqual(await fs.readFile(refToPath(saved.ref)), f.bytes);
    cockpitDb().prepare("UPDATE cockpit_jobs SET shot_id='unrelated-shot' WHERE id=?").run(id);
    const allowed = await route.DELETE(new Request("http://sandbox", { method: "DELETE" }), f.context);
    assert.equal(allowed.status, 200, await allowed.clone().text());
    assert.deepEqual(await fs.readFile(refToPath(saved.ref)), f.bytes);
    assert.equal(cockpitDb().prepare("SELECT status FROM cockpit_jobs WHERE id = ?").get(id).status, "queued");
  } finally { cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id=?").run(id); }
});
