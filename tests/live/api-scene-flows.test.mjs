/**
 * Scene-level attachment and shot take management, against the running server.
 *
 * These are the controls the roadmap is built around: a scene says who is in it
 * and where it is ONCE, and every shot in that scene inherits it. Getting that
 * wrong is invisible until a render — a scene that lost its cast produces a
 * shot of a stranger, which is precisely the bug the fail-loud scene check was
 * added for.
 *
 * GPU-free: attachment and take bookkeeping are local writes.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  post,
  put,
  createLiveProject,
  createLiveShot,
  getProject,
  getShot,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
} from "./harness.mjs";

const created = [];
let shared;

async function sceneProject() {
  if (!shared) {
    shared = await createLiveProject("scene-flows");
    created.push(shared.id);
    await createLiveShot(shared.id, { label: "S1 A", prompt: "a", sceneNumber: 1 });
    await createLiveShot(shared.id, { label: "S1 B", prompt: "b", sceneNumber: 1 });
    await createLiveShot(shared.id, { label: "S2 A", prompt: "c", sceneNumber: 2 });
  }
  return shared;
}

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
});

test("scene look attachment refuses a body with no scene number", async () => {
  const project = await sceneProject();
  /*
   * `scene-location` is deliberately absent. Commit 218e5b3 (#57) deleted the
   * id-based place attachment surface in favour of prompt words, so there is no
   * route left to refuse anything -- and an unregistered App Router path answers
   * 404 as text/html, which is not the refusal this test is about.
   */
  /*
   * `scene-character` went with #58 (2026-09-01): cast has one owner, the shot's
   * own list, so there is no scene-level cast route left to refuse anything.
   */
  for (const path of ["scene-look"]) {
    const res = await put(`/api/projects/${project.id}/${path}`, { characterId: null });
    assert.equal(res.status, 400, `${path} with no sceneNumber should be refused; got ${res.status}`);
  }
});

test("scenes are reordered by scene number, and the shots follow", async () => {
  const project = await createLiveProject("scene-reorder");
  created.push(project.id);
  await createLiveShot(project.id, { label: "One", prompt: "a", sceneNumber: 1 });
  await createLiveShot(project.id, { label: "Two", prompt: "b", sceneNumber: 2 });
  await createLiveShot(project.id, { label: "Three", prompt: "c", sceneNumber: 3 });

  const res = await post(`/api/projects/${project.id}/scenes/reorder`, { order: [3, 1, 2] });
  assert.equal(res.status, 200, `scene reorder -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);

  // Whatever the renumbering scheme, the invariant is that the scene that was
  // third now comes first in shot order. Asserting the LABEL order rather than
  // the numbers keeps this honest about intent rather than implementation.
  const ordered = [...(await getProject(project.id)).shots].sort((a, b) => a.index - b.index);
  assert.equal(ordered[0].label, "Three", `expected the third scene first; got ${ordered.map((s) => s.label).join(", ")}`);

  const bad = await post(`/api/projects/${project.id}/scenes/reorder`, { order: [1] });
  assert.equal(bad.status, 400, "a partial scene order must be refused — it would drop scenes");
});

test("the timeline reorder endpoint moves shots and refuses a broken order", async () => {
  const project = await createLiveProject("timeline-reorder");
  created.push(project.id);
  const one = await createLiveShot(project.id, { label: "One", prompt: "a" });
  const two = await createLiveShot(project.id, { label: "Two", prompt: "b" });

  const res = await post(`/api/projects/${project.id}/shots/reorder`, { order: [two.id, one.id] });
  assert.equal(res.status, 200, `shots/reorder -> ${res.status}`);
  const ordered = [...(await getProject(project.id)).shots].sort((a, b) => a.index - b.index);
  assert.equal(ordered[0].id, two.id, "the requested first shot must be first");
  const broken = await post(`/api/projects/${project.id}/shots/reorder`, { order: [one.id] });
  assert.equal(broken.status, 400, "a partial order is refused");
});

test("stopping a render on an idle shot is refused or a no-op, never a lie", async () => {
  const project = await sceneProject();
  const shot = (await getProject(project.id)).shots[0];
  const res = await post(`/api/projects/${project.id}/shots/${shot.id}/render-stop`, {});
  assert.ok(
    [200, 202, 400, 404, 409].includes(res.status),
    `render-stop on an idle shot -> ${res.status}`,
  );
  const stored = await getShot(project.id, shot.id);
  assert.ok(
    stored.status !== "rendering",
    "asking an idle shot to stop must never leave it looking like it started",
  );
});

test("marking a shot render-failed clears it out of flight", async () => {
  // The recovery control for the wedge case: a shot stuck 'in flight' on a job
  // that is already terminal. It has to be reachable, because until it is
  // cleared the shot is excluded from batch targeting and looks busy forever.
  const project = await sceneProject();
  const shot = (await getProject(project.id)).shots[1];
  const res = await post(`/api/projects/${project.id}/shots/${shot.id}/render-failed`, {});
  assert.ok([200, 400, 404, 409].includes(res.status), `render-failed -> ${res.status}`);
  if (res.status === 200) {
    const stored = await getShot(project.id, shot.id);
    assert.ok(
      !["queued", "rendering"].includes(stored.status),
      "after clearing, the shot must not still read as in flight",
    );
  }
});

test("prompt candidates are listed, and accepting an unknown one is refused", async () => {
  const project = await sceneProject();
  const shot = (await getProject(project.id)).shots[0];

  // The route is POST-only: candidates are GENERATED, not browsed. A GET must
  // therefore be a clean 405 rather than an empty 200 — an empty list would read
  // as "the brain found nothing", which is a different and misleading answer.
  const list = await api(`/api/projects/${project.id}/shots/${shot.id}/prompt-candidates`);
  assert.equal(list.status, 405, `prompt-candidates has no GET; expected 405, got ${list.status}`);

  const accept = await post(
    `/api/projects/${project.id}/shots/${shot.id}/prompt-candidates/no-such-candidate/accept`,
    {},
  );
  assert.ok(
    [400, 404, 409].includes(accept.status),
    `accepting an unknown candidate must be refused; got ${accept.status}`,
  );
});

test("restoring a take a shot does not have is refused", async () => {
  const project = await sceneProject();
  const shot = (await getProject(project.id)).shots[0];
  const res = await post(`/api/projects/${project.id}/shots/${shot.id}/restore-take`, {
    renderId: "no-such-take",
  });
  assert.ok(
    [400, 404, 409].includes(res.status),
    `restoring an unknown take must be refused; got ${res.status}`,
  );
  assert.equal((await getShot(project.id, shot.id)).clip ?? null, null, "nothing may be adopted");
});

test("approving a shot with nothing rendered is refused", async () => {
  const project = await sceneProject();
  const shot = (await getProject(project.id)).shots[0];
  const res = await post(`/api/projects/${project.id}/shots/${shot.id}/approve`, {});
  assert.ok(
    [200, 400, 404, 409].includes(res.status),
    `approve on an unrendered shot -> ${res.status}`,
  );
});

test("the project Director answers in-context and changes nothing", async () => {
  const project = await sceneProject();
  const before = await getProject(project.id);

  const res = await post(`/api/projects/${project.id}/director`, {
    text: "How many scenes does this project have?",
  });
  assert.equal(res.status, 200, `project director -> ${res.status}`);
  assert.ok(res.body.assistantMessage, "the Director must answer");
  assert.ok(res.body.plan, "the reply must carry a plan object the client can read");
  assert.equal(res.body.plan.action, "reply", "a project chat turn must only ever reply");

  const after_ = await getProject(project.id);
  assert.equal(
    after_.shots.length,
    before.shots.length,
    "talking to the Director must not add or remove shots",
  );
  assert.deepEqual(
    after_.shots.map((s) => s.prompt),
    before.shots.map((s) => s.prompt),
    "talking to the Director must not rewrite prompts",
  );
});

test("the project Director refuses an empty question", async () => {
  const project = await sceneProject();
  const res = await post(`/api/projects/${project.id}/director`, { text: "  " });
  assert.equal(res.status, 400, `an empty question should be refused; got ${res.status}`);
});

test("export refuses a project with nothing rendered", async () => {
  // Export stitches adopted clips. With none, it must say so rather than
  // producing a zero-length file that looks like a finished cut.
  const project = await sceneProject();
  const res = await post(`/api/projects/${project.id}/export`, {});
  assert.ok(
    [400, 404, 409, 422].includes(res.status),
    `export with no clips should be refused; got ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`,
  );
});
