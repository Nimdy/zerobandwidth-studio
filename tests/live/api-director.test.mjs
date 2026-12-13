/**
 * The AI Director, against the running server.
 *
 * Two things are being proven here, and they pull in opposite directions.
 *
 * It has to be ALIVE: the monitor beating on its own, findings from real
 * validators, and a brain that answers when you ask it something. A Director
 * that only speaks when clicked is the thing that got it switched off.
 *
 * And it has to be FENCED: it recommends, the producer commits. A render costs
 * ~25-29 GiB of a 32GB card and its receipt is the producer's record of intent,
 * so an agent that queues work on its own inserts an author nobody chose. Every
 * mutation route must refuse, and the refusal must say so in words.
 *
 * The suite asserts both, because either one alone is a different product.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  post,
  createLiveProject,
  createLiveShot,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
  BASE,
} from "./harness.mjs";
import { DIRECTOR_AUTHORITY } from "@/lib/director/authority";

const created = [];

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
});

async function directorState() {
  const res = await api("/api/director");
  assert.equal(res.status, 200, `GET /api/director -> ${res.status}`);
  return res.body;
}

test("the Director reports its own authority, and it is the fenced one", async () => {
  await requireStack();
  const state = await directorState();
  assert.deepEqual(
    state.authority,
    DIRECTOR_AUTHORITY,
    "the server must publish the same authority object the code declares — a UI that " +
      "inferred authority from anything else could offer a control the server refuses",
  );
  assert.equal(state.authority.canReview, true);
  assert.equal(state.authority.canChat, true);
  assert.equal(state.authority.canRecommend, true);
  assert.equal(state.authority.canMutateProjects, false);
  assert.equal(state.authority.canQueueRenders, false);
  assert.equal(state.authority.canAutoFix, false);
});

test("the monitor is beating on its own, without anyone opening the panel", async () => {
  // This is the whole of #62. `ensureDirectorHeartbeat` existed for months with
  // no caller, while the badge printed a hardcoded "automatic monitoring
  // paused" — two constants agreeing about a loop neither read. It now starts
  // in instrumentation-node at server boot, so by the time any request is
  // served it must already have run.
  const state = await directorState();
  assert.ok(state.heartbeat, "the Director must report its monitor state at all");
  assert.equal(
    state.heartbeat.active,
    true,
    "the monitor is not running. It starts in instrumentation-node.ts at server boot — " +
      "if this fails, either instrumentation did not run or nothing calls ensureDirectorHeartbeat.",
  );
  assert.equal(state.heartbeat.paused, false, "active and paused must not both be true");
  assert.equal(state.heartbeat.pausedReason, null, "an active monitor has no reason to be paused");
  assert.ok(
    state.heartbeat.lastRunAt,
    "an active monitor that has never run has not proven anything",
  );
  assert.ok(
    Date.parse(state.heartbeat.lastRunAt) > 0,
    `lastRunAt must be a real timestamp; got ${state.heartbeat.lastRunAt}`,
  );
  assert.ok(state.heartbeat.intervalMs > 0, "the cadence must be a real interval");
});

test("a re-check runs the validators and returns findings the panel can render", async () => {
  const project = await createLiveProject("director");
  created.push(project.id);
  await createLiveShot(project.id, { label: "Director shot", prompt: "a test shot" });

  const res = await post("/api/director", { projectId: project.id });
  assert.equal(res.status, 200, `POST /api/director -> ${res.status}`);
  assert.ok(Array.isArray(res.body.findings), "findings must be a list, even when empty");
  assert.equal(
    res.body.autoExecuted,
    0,
    "a review must never have executed anything — that number is the fence, reported",
  );

  for (const finding of res.body.findings) {
    // The 5W contract: a finding a producer cannot act on is noise. Every one
    // must say what, where, why and on what evidence.
    assert.ok(finding.title, "a finding must have a title");
    assert.ok(finding.where, "a finding must name the workflow stage it belongs to");
    assert.ok(["block", "warn", "info"].includes(finding.severity), `bad severity ${finding.severity}`);
    assert.ok(finding.thought, `finding "${finding.title}" has no reasoning`);
  }
});

test("the operational watchers are registered and run without crashing", async () => {
  // A crashed validator is a blind spot, and the Director is built to report its
  // own failures rather than hide them — so a crash surfaces AS a finding with a
  // recognisable title. Asserting none appear is how we know all the watchers,
  // including the three new operational ones, actually executed.
  const res = await post("/api/director", {});
  assert.equal(res.status, 200);
  const crashed = (res.body.findings ?? []).filter((f) => /Validator .* crashed/i.test(f.title));
  assert.deepEqual(
    crashed.map((f) => `${f.title}: ${f.evidence?.join("; ")}`),
    [],
    "a validator threw — the Director is running with a blind spot",
  );
});

test("the Director answers a question with evidence, and says whether the brain spoke", async () => {
  const res = await fetch(`${BASE}/api/director/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "What is the state of this project?" }),
    signal: AbortSignal.timeout(180_000),
  });
  assert.equal(res.status, 200, `chat -> ${res.status}`);

  const events = (await res.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  const statuses = events.filter((e) => e.type === "status");
  const tokens = events.filter((e) => e.type === "token");
  const done = events.find((e) => e.type === "done");

  assert.ok(statuses.length, "the glass box must narrate what it is doing, not spin");
  assert.ok(tokens.length, "the Director must actually answer");
  assert.ok(done, "the stream must terminate with a done event");

  const answer = tokens.map((t) => t.text).join("");
  assert.match(
    answer,
    /ADVISOR ONLY\. No setting was changed and no work was queued/,
    "every answer must state plainly that nothing was changed",
  );

  // Evidence before prose — the ordering IS the design, so it is asserted on the
  // stream rather than on the concatenated text: the deterministic block must be
  // its own earlier token, so a reader watching it arrive sees the measurement
  // before anything interprets it.
  const evidenceToken = tokens.findIndex((t) => t.text.includes("ADVISOR ONLY"));
  assert.equal(evidenceToken, 0, "the flight check must be the FIRST thing emitted");
  assert.match(
    answer.split("\n")[0],
    /ADVISOR ONLY/,
    "the very first line must say nothing was changed, before any prose",
  );

  assert.equal(typeof done.brainOnline, "boolean", "the stream must say whether the brain answered");
  if (done.brainOnline) {
    // The brain arrives as a LATER token, labelled as interpretation. If it were
    // merged into the evidence token a reader could not tell measurement from
    // narration, which is the failure mode the whole ordering exists to prevent.
    assert.ok(tokens.length > 1, "an online brain must contribute its own token, not rewrite the first");
    const prose = tokens.slice(1).map((t) => t.text).join("");
    assert.match(
      prose,
      /\*\*Director\*\*/,
      "the brain's contribution must be labelled so it is not read as measurement",
    );
    assert.match(
      prose,
      /interpretation; the block above it is the measurement/,
      "the label must say which half is which",
    );
  }
});

test("chat refuses an empty message instead of inventing a question", async () => {
  const res = await post("/api/director/chat", { message: "   " });
  assert.equal(res.status, 400, `an empty message should be refused; got ${res.status}`);
});

test("every Director mutation route refuses, in words a producer can read", async () => {
  const denials = [
    { path: "/api/director/execute", body: { findingId: "anything", action: "rerender_clip" } },
    { path: "/api/director/autonomy", body: { mode: "autonomous" } },
  ];
  for (const { path, body } of denials) {
    const res = await post(path, body);
    assert.equal(res.status, 409, `${path} must refuse; got ${res.status}`);
    assert.equal(res.body.ok, false, `${path}: the refusal must be explicit`);
    assert.equal(res.body.code, "director-advisor-only", `${path}: wrong denial code`);
    assert.match(
      res.body.detail,
      /Director recommends; you commit/,
      `${path}: the refusal must explain the rule, not just say no`,
    );
    assert.deepEqual(
      res.body.authority,
      DIRECTOR_AUTHORITY,
      `${path}: a denial must carry the authority that produced it`,
    );
  }
});

test("finding status stays validator-owned — a client cannot mark its own finding resolved", async () => {
  // Status is derived from whether a validator still observes the problem. If a
  // client could set it, "resolved" would mean "someone clicked", and the ledger
  // would stop being a record of what is true.
  const res = await post("/api/director/feedback", { id: "any-finding", status: "resolved" });
  assert.equal(res.status, 409, `feedback with a status must refuse; got ${res.status}`);
  assert.match(String(res.body?.error ?? ""), /validator-owned/i);
});

test("reward feedback IS accepted — the learning loop is not fenced off", async () => {
  // The fence is on mutation, not on learning. A producer rating a finding is
  // how the Director improves, and refusing that would fence the wrong thing.
  const state = await directorState();
  const target = (state.findings ?? [])[0] ?? (state.ledger ?? [])[0];
  if (!target?.id) {
    assert.ok(true, "no finding or ledger row to rate on this rig — nothing to assert");
    return;
  }
  const res = await post("/api/director/feedback", { id: target.id, reward: 1 });
  assert.ok(
    [200, 204].includes(res.status),
    `rating a finding should be accepted; got ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`,
  );
});

test("the glass box read does not start a durable writer", async () => {
  // Opening a status surface must remain a read. If a GET started the heartbeat,
  // observing would be indistinguishable from the thing observed — and the
  // monitor's start time would depend on who was looking.
  const before = (await directorState()).heartbeat.lastRunAt;
  await directorState();
  await directorState();
  const after_ = (await directorState()).heartbeat.lastRunAt;
  assert.equal(
    before,
    after_,
    "three GETs advanced the monitor — a projection is triggering work it should only report",
  );
});
