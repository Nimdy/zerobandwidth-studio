import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { createStyle, getStyle, listStyles, attachStyleProof } from "@/lib/projects/style-store";
import { cockpitDb } from "@/lib/server/sqlite";
import { DELETE } from "@/app/api/styles/[id]/route";

const request = () => new Request("http://sandbox/api/styles/example", { method: "DELETE" });
const ctx = id => ({ params: Promise.resolve({ id }) });
const make = () => createStyle({ name: `Removal ${randomUUID()}`, tags: ["ink"], styleTags: [] });

test("style DELETE refuses an active job through the shared maintenance owner", async () => {
  const style = await make();
  const id = randomUUID();
  const db = cockpitDb();
  const time = new Date().toISOString();
  db.prepare(`INSERT INTO cockpit_jobs
    (id, kind, job_class, status, created_at, updated_at, project_id, shot_id)
    VALUES (?, 'render-stage', 'gpu', 'queued', ?, ?, 'unrelated-project', 'unrelated-shot')`)
    .run(id, time, time);
  try {
    const response = await DELETE(request(), ctx(style.id));
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Active generation work must settle/);
    assert.equal((await getStyle(style.id)).id, style.id);
  } finally {
    db.prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(id);
  }
});

test("idle style DELETE removes its menu entry and preserves media and old Runs", async context => {
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(String(url));
    assert.ok(String(url).endsWith("/queue"));
    assert.equal(init?.method ?? "GET", "GET");
    return Response.json({ queue_running: [], queue_pending: [] });
  });
  const style = await make();
  const media = path.join(process.env.COMFY_OUTPUT_DIR, "preserved-style.png");
  await writeFile(media, "existing media bytes");
  await attachStyleProof(style.id, {
    ref: { filename: "preserved-style.png", subfolder: "", type: "output" },
    prompt: "An ink drawing.", seed: 77001,
  });
  const id = randomUUID();
  const time = new Date().toISOString();
  const db = cockpitDb();
  db.prepare(`INSERT INTO cockpit_jobs
    (id, kind, job_class, status, created_at, updated_at, project_id, resource_type, resource_id)
    VALUES (?, 'render-stage', 'gpu', 'succeeded', ?, ?, 'old-demo-project', 'style-preview', ?)`)
    .run(id, time, time, style.id);
  assert.equal((await DELETE(request(), ctx(style.id))).status, 200);
  assert.equal(await getStyle(style.id), null);
  assert.ok(!(await listStyles()).some(entry => entry.id === style.id));
  assert.equal(await readFile(media, "utf8"), "existing media bytes");
  assert.equal(db.prepare("SELECT status FROM cockpit_jobs WHERE id = ?").get(id).status, "succeeded");
  assert.ok(calls.length > 0, "the existing maintenance queue check was reached");
  assert.equal((await DELETE(request(), ctx(style.id))).status, 404);
});
