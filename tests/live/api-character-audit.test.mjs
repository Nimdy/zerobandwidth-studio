/** No GPU or immutable candidate admission: scoped metadata and refusal probes. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getPosePreset, DEFAULT_POSE_PRESET, POSE_DENOISE_DEFAULT } from "../../lib/projects/pose-presets.ts";
import { ok, post, patch, del, liveName, requireStack, requireIdleGpu } from "./harness.mjs";

await requireStack();
await requireIdleGpu();
const created = [];
async function fixture() {
  const character = (await ok("/api/characters", { method: "POST", body: JSON.stringify({ name: liveName("audit-pose-look"), description: "Disposable character control audit." }) })).character;
  created.push(character.id);
  return character;
}
after(async () => {
  for (const id of created) {
    const result = await del(`/api/characters/${id}`);
    assert.ok(result.status === 200 || result.status === 404, `own disposable character cleanup refused: ${JSON.stringify(result.body)}`);
  }
});

test("character pose controls persist valid planning metadata without replacing identity or generating media", async () => {
  const character = await fixture();
  const pose = { enabled: true, samePoseAllViews: false, denoise: POSE_DENOISE_DEFAULT, views: { front: getPosePreset(DEFAULT_POSE_PRESET).pose } };
  assert.equal((await patch(`/api/characters/${character.id}`, { pose })).status, 200);
  const read = (await ok(`/api/characters/${character.id}`)).character;
  assert.deepEqual(read.pose, pose);
  assert.equal(read.description, character.description);
  assert.deepEqual(read.views, character.views);
  assert.deepEqual(read.sourceArtifact, character.sourceArtifact);
});

test("Look Generate and both decisions refuse missing source or Run without changing the saved Look", async () => {
  const character = await fixture();
  const saved = await post(`/api/characters/${character.id}/looks`, { name: "Silver coat", description: "Exact saved Look plan" });
  assert.equal(saved.status, 200);
  const look = saved.body.character.looks[0];
  const base = `/api/characters/${character.id}/looks/${look.id}/runs`;
  const before = await ok(base);
  assert.equal(before.run, null);
  const refused = await post(base, {});
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  for (const decision of ["use-new", "discard"]) {
    const result = await post(`${base}/${randomUUID()}/decision`, { decision });
    assert.equal(result.status, 404, JSON.stringify(result.body));
    assert.equal(result.body.code, "not-found");
  }
  const after = await ok(base);
  assert.equal(after.run, null, "missing baseline cannot admit GPU work");
  assert.deepEqual(after.look, before.look);
});
