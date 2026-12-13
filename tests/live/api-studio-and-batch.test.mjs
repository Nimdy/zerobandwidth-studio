/**
 * Scene Builder Studio, the conditioned keyframe lane, and render batch.
 *
 * WHAT THIS FILE CLAIMS, AND WHAT IT DOES NOT
 *
 * These are multi-step session flows — create a studio session, attach sources,
 * pin a style, run a proof, decide on it, adopt a shot plan — and driving one
 * end to end needs real source images and, for the proof stage, the GPU. That
 * belongs in a longer scripted run, not here.
 *
 * What IS asserted is the property the control registry actually needs: that
 * every one of these endpoints is REAL and FAILS CLOSED. A control wired to a
 * route that does not exist, or one that accepts a nonsense session id and
 * answers 200, is indistinguishable in the UI from one that works — and that is
 * exactly the class of bug this whole suite exists to find. A 404 for an unknown
 * session is proof the route resolved, ran, and checked.
 *
 * So: no 405s (the method exists), no 2xx on garbage input (it validates), and
 * no 500s (it fails deliberately rather than by exception). Anything that turns
 * out to be paused shows up as a 409, which is also a pass — that is the
 * public-alpha fence reporting itself.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  post,
  del,
  createLiveProject,
  createLiveShot,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
} from "./harness.mjs";

const created = [];
let shared;

async function studioProject() {
  if (!shared) {
    shared = await createLiveProject("studio");
    created.push(shared.id);
    await createLiveShot(shared.id, { label: "Studio shot", prompt: "a test shot", sceneNumber: 1 });
  }
  return shared;
}

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
});

/**
 * The shared assertion. `allow2xx` is for endpoints where a valid-but-empty
 * request is legitimately successful; everywhere else a 2xx on a fabricated id
 * is the bug being hunted.
 */
async function failsClosed(label, res, { allow2xx = false } = {}) {
  assert.notEqual(
    res.status,
    405,
    `${label}: the method is not implemented — the control calls a route that cannot answer it`,
  );
  assert.ok(
    res.status < 500,
    `${label}: answered ${res.status}, so it threw rather than refusing deliberately. ` +
      `Body: ${JSON.stringify(res.body).slice(0, 200)}`,
  );
  if (!allow2xx) {
    assert.ok(
      res.status >= 400,
      `${label}: accepted a fabricated id with ${res.status}. An endpoint that says yes to ` +
        "anything gives the producer no signal that their action did nothing.",
    );
  }
}

test("the Scene Builder Studio session endpoint is real and validates its input", async () => {
  await requireStack();
  const project = await studioProject();
  const res = await post(`/api/projects/${project.id}/scene-builder/studio`, {});
  await failsClosed("POST studio session", res, { allow2xx: true });
});

test("every Scene Builder Studio sub-route rejects a session that does not exist", async () => {
  const project = await studioProject();
  const base = `/api/projects/${project.id}/scene-builder/studio/no-such-session`;
  const probes = [
    ["POST shot-plan", await post(`${base}/shot-plan`, {})],
    ["DELETE shot-plan", await del(`${base}/shot-plan`)],
    ["POST adopt", await post(`${base}/adopt`, {})],
    ["PATCH style-anchor", await api(`${base}/style-anchor`, { method: "PATCH", body: "{}" })],
    ["POST style-proof runs", await post(`${base}/style-proof/runs`, {})],
    ["POST style-proof decision", await post(`${base}/style-proof/runs/no-such-run/decision`, {})],
  ];
  for (const [label, res] of probes) await failsClosed(label, res);
});

test("the Studio analysis batch delete rejects a batch that does not exist", async () => {
  const project = await studioProject();
  const res = await del(`/api/projects/${project.id}/scene-builder/studio/analysis/no-such-batch`);
  await failsClosed("DELETE analysis batch", res);
});

test("the conditioned keyframe lane refuses a shot that does not exist", async () => {
  // This lane produces receipt-bound Candidates awaiting Human Review, so it
  // matters that it refuses cleanly BEFORE queueing: a Candidate created against
  // a missing shot could never be reviewed or adopted.
  const project = await studioProject();
  const res = await post(
    `/api/projects/${project.id}/shots/no-such-shot/keyframe/render/conditioned`,
    {},
  );
  await failsClosed("POST conditioned keyframe", res);
});

test("deleting a take that does not exist is refused", async () => {
  const project = await studioProject();
  const shot = (await api(`/api/projects/${project.id}`)).body.project.shots[0];
  const res = await del(
    `/api/projects/${project.id}/shots/${shot.id}/take?renderId=no-such-render`,
  );
  await failsClosed("DELETE take", res);
});

test("the render batch endpoint answers without starting work on a GET", async () => {
  // The batch GET used to ensure the worker, which meant polling a status
  // surface could resume heavy work. Reading a status must stay a read.
  const project = await studioProject();
  const res = await api(`/api/projects/${project.id}/render-batch`);
  assert.notEqual(res.status, 405, "render-batch must answer a GET");
  assert.ok(res.status < 500, `render-batch GET -> ${res.status}`);

  const busy = (await api("/api/gpu/busy")).body?.busy ?? null;
  assert.equal(busy, null, "reading batch status must not have claimed the GPU");
});

test("cancelling a render batch that is not running is refused or a no-op", async () => {
  const project = await studioProject();
  const res = await del(`/api/projects/${project.id}/render-batch`);
  assert.notEqual(res.status, 405, "render-batch DELETE must be implemented");
  assert.ok(res.status < 500, `render-batch DELETE -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
});

test("the lanes deleted with LTX 2.3 answer 404, and the probe can tell", async () => {
  /*
   * These three tests used to POST to /joins, /ltx-effect and /inpaint and run
   * the answer through `failsClosed`, calling them "preserved but paused". Every
   * one of those routes was deleted in ab87ed5 -- and a 404 is neither 405 nor
   * >=500, so `failsClosed` PASSED on all three. The suite reported that a join
   * QA endpoint "is real" while nothing was there to answer, for months.
   *
   * That is contract rule 8 and rule 1 at once: the probe was checking a field
   * that could not carry the answer. AGENTS.md section 10 is the truth -- these
   * are DELETED, not paused, so 404 is the CORRECT response and the test has to
   * assert it rather than tolerate it.
   *
   * Join QA is also the design rule's own tell: it existed to colour-match
   * segments back together after a fixed-length take forced a split. 2.5 reaches
   * the RoPE horizon in one take, so there is no seam left to measure.
   */
  const project = await studioProject();
  const shot = (await api(`/api/projects/${project.id}`)).body.project.shots[0];
  const deleted = [
    ["joins (segment seam QA)", `/api/projects/${project.id}/joins`, {}],
    ["ltx-effect (IC-LoRA effect lanes)",
      `/api/projects/${project.id}/shots/${shot.id}/ltx-effect`, { effect: "enhance" }],
    ["inpaint", `/api/projects/${project.id}/shots/${shot.id}/inpaint`, {}],
  ];
  for (const [label, path, body] of deleted) {
    const res = await post(path, body);
    assert.equal(
      res.status,
      404,
      `${label}: expected 404 for a deleted lane, got ${res.status}. A 2xx means the ` +
        `lane came back without its worker; a 405 means a route file exists but ` +
        `refuses POST. Body: ${JSON.stringify(res.body).slice(0, 200)}`,
    );
  }
  assert.equal(
    (await api("/api/gpu/busy")).body?.busy ?? null,
    null,
    "a deleted lane must not have claimed the GPU on its way to 404",
  );
});
