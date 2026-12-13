/** Real guarded HTTP decisions on disposable projects; never queues a render. */
import test from "node:test";
import assert from "node:assert/strict";
import { api, post, patch, createLiveProject, createLiveShot, deleteLiveProject, getProject, requireIdleGpu } from "./harness.mjs";

test("live Director reorder proposals record accept or refuse and replay without a second edit", async () => {
  await requireIdleGpu();
  const project = await createLiveProject("director-reorder-decisions");
  const root = `/api/projects/${project.id}`;
  try {
    const a = await createLiveShot(project.id, { label: "Earlier", prompt: "A quiet opening" });
    const b = await createLiveShot(project.id, { label: "Later", prompt: "A quiet ending" });
    const before = await getProject(project.id);
    const issued = await post(`${root}/director/proposals`, { shotId: b.id, direction: "earlier" });
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    assert.equal(issued.body.proposal.decision, null);
    assert.equal(issued.body.historySyncPending, false);
    assert.deepEqual(await getProject(project.id), before, "a preview is not an edit");
    const refused = await post("/api/director/execute", { proposalId: issued.body.proposal.id, decision: "refuse" });
    assert.equal(refused.status, 200, JSON.stringify(refused.body));
    assert.equal(refused.body.proposal.decision.kind, "refused");
    assert.deepEqual(await getProject(project.id), before, "refusal preserves the entire project");

    const next = await post(`${root}/director/proposals`, { shotId: b.id, direction: "earlier" });
    assert.equal(next.status, 201);
    assert.notEqual(next.body.proposal.id, issued.body.proposal.id);
    const accepted = await post("/api/director/execute", { proposalId: next.body.proposal.id, decision: "accept" });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.proposal.decision.kind, "accepted");
    assert.equal(accepted.body.proposal.decision.actor, "producer");
    const order = p => [...p.shots].sort((x,y)=>x.index-y.index).map(s=>s.id);
    assert.deepEqual(order(accepted.body.project), [b.id,a.id]);
    for (const original of before.shots) {
      const current = accepted.body.project.shots.find(s=>s.id===original.id);
      for (const key of ["keyframe","keyframeRunId","clip","clipRunId","takes","status","prompt","motionPrompt","seed"]) {
        assert.deepEqual(current[key], original[key], `reorder changed ${key}`);
      }
    }
    const restored = await post(`${root}/shots/reorder`, { restore: true });
    assert.equal(restored.status, 200);
    const afterRestore = await getProject(project.id);
    assert.deepEqual(order(afterRestore), [a.id,b.id]);
    const replay = await post("/api/director/execute", { proposalId: next.body.proposal.id, decision: "accept" });
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body.proposal, accepted.body.proposal);
    assert.deepEqual(await getProject(project.id), afterRestore, "retry cannot undo a later manual restore");
    const history = await api(`${root}/director/proposals`);
    assert.equal(history.status, 200);
    assert.equal(history.body.proposals.length, 2);
    assert.ok(history.body.proposals.every(view=>!view.historySyncPending));
  } finally {
    const deletion = await deleteLiveProject(project.id);
    assert.equal(deletion.status, 200, `could not remove this test's project: ${project.id}`);
  }
});

test("live Director stale previews and injected action scope cannot change the cut", async () => {
  await requireIdleGpu();
  const project = await createLiveProject("director-reorder-stale");
  const root = `/api/projects/${project.id}`;
  try {
    await createLiveShot(project.id, { label: "One", prompt: "Opening" });
    const b = await createLiveShot(project.id, { label: "Two", prompt: "Ending" });
    const issued = await post(`${root}/director/proposals`, { shotId: b.id, direction: "earlier" });
    assert.equal(issued.status, 201);
    const injected = await post("/api/director/execute", { proposalId: issued.body.proposal.id, decision: "accept", projectId: "another-project" });
    assert.equal(injected.status, 409);
    assert.equal((await patch(`${root}/shots/${b.id}`, { label: "Changed after preview" })).status, 200);
    const current = await getProject(project.id);
    const stale = await post("/api/director/execute", { proposalId: issued.body.proposal.id, decision: "accept" });
    assert.equal(stale.status, 200, JSON.stringify(stale.body));
    assert.equal(stale.body.proposal.decision.kind, "stale");
    assert.deepEqual(await getProject(project.id), current);
  } finally {
    const deletion = await deleteLiveProject(project.id);
    assert.equal(deletion.status, 200, `could not remove this test's project: ${project.id}`);
  }
});
