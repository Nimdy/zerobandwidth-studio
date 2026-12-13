import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createStyle, getStyle } from "@/lib/projects/style-store";
import { cockpitDb } from "@/lib/server/sqlite";
import { PATCH } from "@/app/api/styles/[id]/route";

/**
 * A STYLE EDIT TAKES THE LIBRARY SOURCE-MUTATION FENCE (completion matrix P0 #12), like an item, location, motion or
 * character edit: a style can feed any project's render, so the edit is refused while any job in the ledger is
 * active, and lands once none is. No global heavy-work slot, no ComfyUI queue probe. Real route, store and fence.
 */
const ctx = (id) => ({ params: Promise.resolve({ id }) });
const patch = async (id, body) => {
  const response = await PATCH(new Request(`http://sandbox/api/styles/${id}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), ctx(id));
  return { status: response.status, body: await response.json() };
};

test("a style edit is refused while any job is active, and saved once none is", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => assert.fail(`a style edit made a request: ${url}`));
  const style = await createStyle({ name: `Edit ${randomUUID()}`, tags: ["ink"], styleTags: [] });
  const id = randomUUID(), stamp = new Date().toISOString();
  cockpitDb().prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, payload_json, result_json, created_at, updated_at)
    VALUES (?, 'render-stage', 'gpu', 'running', 'another-project', 'another-shot', '{}', '{}', ?, ?)`).run(id, stamp, stamp);
  try {
    const refused = await patch(style.id, { note: "Reads warmer than its tags." });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.error, /Active generation work must settle/);
    assert.deepEqual(await getStyle(style.id), style, "a refused edit leaves the entry a render may be reading");
  } finally {
    cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(id);
  }
  const saved = await patch(style.id, { note: "Reads warmer than its tags." });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await getStyle(style.id)).note, "Reads warmer than its tags.");
  assert.equal((await patch(style.id, { name: "" })).status, 400, "invalid input is still a 400");
  assert.equal((await patch(randomUUID(), { note: "x" })).status, 404);
});
