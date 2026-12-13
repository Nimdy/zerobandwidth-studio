import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/projects/store";
import { cockpitDb } from "@/lib/server/sqlite";
import { decideDirectorReorder, issueDirectorReorder, readDirectorReorders, projectDirectorReorderHistory } from "@/lib/director/reorder-proposal-server";
import { GET, POST } from "@/app/api/projects/[projectId]/director/proposals/route";
import { POST as execute } from "@/app/api/director/execute/route";

const request = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function fixture() {
  const project = await store.createProject({ name: "Director route sandbox" });
  const a = await store.addShot(project.id, { label: "A", prompt: "A" });
  const b = await store.addShot(project.id, { label: "B", prompt: "B" });
  return { id: project.id, a, b, context: { params: Promise.resolve({ projectId: project.id }) } };
}
function onlyQueue(context) {
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([String(url), init?.method ?? "GET"]);
    assert.ok(String(url).endsWith("/queue"), "only the existing read-only maintenance queue probe may reach the network");
    assert.equal(init?.method ?? "GET", "GET");
    return Response.json({ queue_running: [], queue_pending: [] });
  });
  return calls;
}

test("actual scoped routes issue then explicitly accept canonical ID; legacy or injected actions refuse", async context => {
  const calls = onlyQueue(context); const f = await fixture();
  for (const body of [{ shotId: f.b.id, direction: "earlier", order: [f.b.id,f.a.id] }, { shotId: f.b.id, direction: "guess" }]) {
    assert.equal((await POST(request(body), f.context)).status, 400);
  }
  const before = await store.getProject(f.id);
  const response = await POST(request({ shotId: f.b.id, direction: "earlier" }), f.context);
  assert.equal(response.status, 201);
  const view = await response.json();
  assert.equal(view.historySyncPending, false);
  assert.deepEqual(await store.getProject(f.id), before);
  for (const body of [{ id: view.proposal.id }, { proposalId: view.proposal.id }, { proposalId: view.proposal.id, decision: "accept", order: [f.b.id,f.a.id] }]) {
    assert.equal((await execute(request(body))).status, 409);
  }
  const accepted = await execute(request({ proposalId: view.proposal.id, decision: "accept" }));
  assert.equal(accepted.status, 200);
  const result = await accepted.json();
  assert.equal(result.proposal.decision.kind, "accepted");
  assert.equal(result.project.shots.find(s => s.id === f.b.id).index, 1, "the accepted reorder stores the creation convention: the first shot's index is 1");
  assert.deepEqual((await (await execute(request({ proposalId: view.proposal.id, decision: "accept" }))).json()).proposal, result.proposal);
  assert.deepEqual(calls, [], "the accept takes the project's own fence, which never asks ComfyUI's queue (P3)");
  const rows = cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE project_id=? AND kind='director-reorder-proposal'").all(f.id);
  assert.equal(rows.length, 2, "issue + accepted history remains idempotent");
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_trace_events WHERE parent_id=?").get(view.proposal.id).n, 2);
});

test("canonical project maintenance refusal precedes a decision and leaves the journal pending", async () => {
  const f = await fixture(); const view = await issueDirectorReorder(f.id, { shotId: f.b.id, direction: "earlier" });
  let scope;
  await assert.rejects(decideDirectorReorder(view.proposal.id, "accept", {
    maintain: async (projectId) => { scope = projectId; throw new Error("active scoped work"); },
  }), /active scoped work/);
  assert.equal(scope, f.id);
  assert.equal((await store.readDirectorReorderProposal(view.proposal.id)).decision, null);
});

test("projection failure returns applied truth; a later retry repairs history without reapplying", async context => {
  onlyQueue(context); const f = await fixture(); const view = await issueDirectorReorder(f.id, { shotId: f.b.id, direction: "earlier" });
  const result = await decideDirectorReorder(view.proposal.id, "accept", { projectHistory: () => { throw new Error("disk full"); } });
  assert.equal(result.proposal.decision.kind, "accepted");
  assert.equal(result.historySyncPending, true);
  assert.equal((await readDirectorReorders(f.id))[0].historySyncPending, true, "reload reads the missing projection without writing it");
  await store.restoreShotOrder(f.id);
  const restored = await store.getProject(f.id);
  const retry = await decideDirectorReorder(view.proposal.id, "accept");
  assert.equal(retry.historySyncPending, false);
  assert.deepEqual(retry.project, restored);
  assert.deepEqual(retry.proposal, result.proposal);
  assert.equal((await readDirectorReorders(f.id))[0].historySyncPending, false);
});

test("GET only reads the canonical journal and history: no file or database initialization", async () => {
  const f = await fixture();
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const before = { bytes: await readFile(file, "utf8"), mtime: (await stat(file)).mtimeMs };
  const response = await GET(new Request("http://sandbox/api"), f.context);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { proposals: [] });
  assert.deepEqual({ bytes: await readFile(file, "utf8"), mtime: (await stat(file)).mtimeMs }, before);
});

test("a trace failure rolls back the history projection and retry records it once", async () => {
  const f = await fixture(); const proposal = await store.issueDirectorReorderProposal(f.id, { shotId: f.b.id, direction: "earlier" });
  cockpitDb().exec("CREATE TRIGGER director_trace_test_failure BEFORE INSERT ON cockpit_trace_events BEGIN SELECT RAISE(ABORT, 'trace unavailable'); END;");
  try {
    assert.throws(() => projectDirectorReorderHistory(proposal), /trace could not be recorded/);
    assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM director_ledger WHERE project_id=? AND kind='director-reorder-proposal'").get(f.id).n, 0);
    assert.equal((await readDirectorReorders(f.id))[0].historySyncPending, true);
  } finally { cockpitDb().exec("DROP TRIGGER director_trace_test_failure"); }
  projectDirectorReorderHistory(proposal);
  projectDirectorReorderHistory(proposal);
  assert.equal((await readDirectorReorders(f.id))[0].historySyncPending, false);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM director_ledger WHERE project_id=? AND kind='director-reorder-proposal'").get(f.id).n, 1);
});

test("refusal and terminal replay/history repair stay available while source mutation is busy", async () => {
  const maintain = async () => assert.fail("source maintenance must not block a refusal or recorded decision");
  const refused = await fixture(); const pending = await issueDirectorReorder(refused.id, { shotId: refused.b.id, direction: "earlier" });
  const result = await decideDirectorReorder(pending.proposal.id, "refuse", { maintain });
  assert.equal(result.proposal.decision.kind, "refused");
  const accepted = await fixture(); const proposal = await store.issueDirectorReorderProposal(accepted.id, { shotId: accepted.b.id, direction: "earlier" });
  await store.decideDirectorReorderProposal(proposal.id, "accept");
  const replay = await decideDirectorReorder(proposal.id, "accept", { maintain });
  assert.equal(replay.proposal.decision.kind, "accepted");
  assert.equal(replay.historySyncPending, false);
});

test("actual durable active work blocks only pending acceptance; refusal remains available", async context => {
  const calls = onlyQueue(context); const f = await fixture();
  const proposal = await store.issueDirectorReorderProposal(f.id, { shotId: f.b.id, direction: "earlier" });
  const stamp = new Date().toISOString();
  cockpitDb().prepare("INSERT INTO cockpit_jobs (id,kind,job_class,status,project_id,shot_id,stage,payload_json,result_json,created_at,updated_at) VALUES ('director-active-test','render-stage','gpu','queued',?,?,'clip','{}','{}',?,?)").run(f.id, f.a.id, stamp, stamp);
  try {
    const blocked = await execute(request({ proposalId: proposal.id, decision: "accept" }));
    assert.equal(blocked.status, 409);
    assert.equal((await store.readDirectorReorderProposal(proposal.id)).decision, null);
    assert.equal(calls.length, 0, "durable scope blocks before any network probe");
    const refused = await execute(request({ proposalId: proposal.id, decision: "refuse" }));
    assert.equal(refused.status, 200);
    assert.equal((await refused.json()).proposal.decision.kind, "refused");
    assert.equal((await store.getProject(f.id)).shots.find(s => s.id === f.a.id).index, f.a.index);
  } finally { cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id='director-active-test'").run(); }
});
