import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE, ok, post, patch, del, requireStack } from "./harness.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1sAAAAASUVORK5CYII=", "base64");
const name = kind => `zb-live-e2e-library-${kind}-${process.pid}-${Date.now()}`;

async function upload(path, filename) {
  const form = new FormData();
  form.append("image", new Blob([PNG], { type: "image/png" }), filename);
  const response = await fetch(`${BASE}${path}`, { method: "POST", body: form });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body;
}

test("Canvas location record create, edit, upload and delete use the live library routes without generation", async () => {
  await requireStack();
  const created = await post("/api/locations", { name: name("location"), description: "A quiet hall at dawn.", config: { place: "hall", timeOfDay: "dawn" } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.location.id;
  let deleted = false;
  try {
    assert.equal(created.body.location.promptId, null);
    assert.equal(created.body.location.lastRenderRunId, null);
    const edited = await patch(`/api/locations/${id}`, { name: `${created.body.location.name}-edited`, description: "An empty hall in soft daylight." });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.location.description, "An empty hall in soft daylight.");
    const uploaded = await upload(`/api/locations/${id}/upload`, `${id}.png`);
    assert.ok(uploaded.location.image);
    assert.equal(uploaded.location.imageRunId, null);
    assert.equal(uploaded.location.lastRenderRunId, null);
    const listed = (await ok("/api/locations")).locations.find(location => location.id === id);
    assert.deepEqual(listed.image, uploaded.location.image);
    assert.equal(listed.name, edited.body.location.name);
    const projection = await ok(`/api/locations/${id}/render`);
    assert.equal(projection.runId, null);
    assert.equal((await del(`/api/locations/${id}`)).status, 200);
    deleted = true;
    assert.ok(!(await ok("/api/locations")).locations.some(location => location.id === id));
  } finally {
    if (!deleted) assert.equal((await del(`/api/locations/${id}`)).status, 200, `cleanup ${id}`);
  }
});

test("Canvas item record create, custom-type edit, upload and delete use the live library routes without generation", async () => {
  await requireStack();
  const created = await post("/api/items", { type: "prop", name: name("item"), description: "A glass bell on velvet." });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.item.id;
  let deleted = false;
  try {
    assert.equal(created.body.item.promptId, null);
    assert.equal(created.body.item.lastRenderRunId, null);
    const edited = await patch(`/api/items/${id}`, { type: "audited-custom-type", name: `${created.body.item.name}-edited`, description: "A small glass bell in blue velvet." });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.item.type, "audited-custom-type");
    const uploaded = await upload(`/api/items/${id}/upload`, `${id}.png`);
    assert.ok(uploaded.item.image);
    assert.equal(uploaded.item.imageRunId, null);
    assert.equal(uploaded.item.lastRenderRunId, null);
    const listed = (await ok("/api/items")).items.find(item => item.id === id);
    assert.deepEqual(listed.image, uploaded.item.image);
    assert.equal(listed.name, edited.body.item.name);
    const projection = await ok(`/api/items/${id}/render`);
    assert.equal(projection.runId, null);
    assert.equal((await del(`/api/items/${id}`)).status, 200);
    deleted = true;
    assert.ok(!(await ok("/api/items")).items.some(item => item.id === id));
  } finally {
    if (!deleted) assert.equal((await del(`/api/items/${id}`)).status, 200, `cleanup ${id}`);
  }
});

test("Canvas library render routes reject undeclared settings before a Run is admitted", async () => {
  await requireStack();
  for (const kind of ["items", "locations"]) {
    // Parsing precedes resource lookup and admission. A deliberately invalid
    // request against a nonexistent fixture cannot issue a GPU job.
    const refused = await post(`/api/${kind}/zb-live-invalid/render`, { undeclaredAuditSetting: true });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.match(refused.body.error, /unknown|unsupported|unexpected|only|undeclared/i);
  }
});
