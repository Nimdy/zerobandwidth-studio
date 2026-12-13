import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

/**
 * THE DIRECTOR ROUTE'S CATCH BRANCHES NEVER SAY OR SAVE A FAILURE'S OWN TEXT (completion matrix P0 #18).
 *
 * Covered elsewhere: a failed model reply (tests/director-motion-proposal.test.mjs) and a planning job's recorded error,
 * which a failed motion draft repeats (tests/refusal-text.test.mjs, isInternalFailure).
 *
 * The conversation route had seven catch branches that answered `error instanceof Error ? error.message : "…"` and, in
 * six of them, wrote that text into the saved conversation: a SQLite or file system error naming the database file
 * became an assistant turn. Each branch now answers, and saves, a typed refusal's own words or the branch's fixed
 * sentence, and the failure itself goes to the server log.
 *
 * Each branch is driven for real through the route with only the owner it relays from replaced, and only while the
 * test that asks for it runs (otherwise the real function answers). Three checks per branch: the answer, every row this
 * project has in the Director ledger (conversation turns, the request record and its execution record), and the log.
 * A typed refusal keeps its words; the request ledger's own refusal (lib/projects/director.ts, which threw plain
 * `Error`s until this change) is driven unreplaced.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const SECRET = "SQLITE_ERROR: no such table: director_secret at /home/private-user/.zb-secret/cockpit.db";
const raw = () => { throw new Error(SECRET); };
/** name -> stand-in, for the running test only. */
const standIns = new Map();
async function replaceable(specifier, names) {
  const real = await import(specifier);
  const overrides = Object.fromEntries(names.map((name) => [name,
    (...args) => (standIns.get(name) ?? real[name])(...args)]));
  const mocked = mock.module(specifier, { namedExports: { ...real, ...overrides } });
  after(() => mocked.restore());
}
await replaceable("@/lib/projects/director", ["beginDirectorRequest"]);
await replaceable("@/lib/projects/edit-sequence-state", ["currentEditSequence"]);
await replaceable("@/lib/projects/edit-sequence-server", ["getEditSequenceReading"]);
await replaceable("@/lib/director/project-facts", ["directorFactRequest"]);
await replaceable("@/lib/director/edit-sequence-conversation", ["parseDirectorEditSequenceCommand"]);
await replaceable("@/lib/director/quality-review-server", ["requestDirectorQualityReview"]);
await replaceable("@/lib/director/motion-render-proposal", ["readDirectorMotionTestProposal"]);
await replaceable("@/lib/director/project-conversation-server", ["parseDirectorConversationCommand"]);
await replaceable("@/lib/director/motion-proposal", ["directorMotionProposalRequested"]);
await replaceable("@/lib/director/motion-planning-server", ["executeDirectorMotionDraft"]);

const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { PlanningError } = await import("@/lib/projects/planning/artifact-store");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

async function film() {
  const project = await store.createProject({ name: `Director error text ${randomUUID()}`, kind: "music-video" });
  const shot = await store.addShot(project.id, { label: "Opening", durationSeconds: 5, prompt: "She waits at the window." });
  return { projectId: project.id, shot };
}

/** Installs `stands`, posts `body`, and returns the answer with whether the failure itself reached the log. */
async function post(t, projectId, stands, body) {
  const logged = t.mock.method(console, "error", () => undefined);
  for (const [name, standIn] of Object.entries(stands)) standIns.set(name, standIn);
  let response;
  try {
    response = await POST(new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ projectId }) });
  } finally { standIns.clear(); }
  const text = await response.text();
  const reachedLog = logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && value.message === SECRET));
  logged.mock.restore();
  return { status: response.status, text, body: JSON.parse(text), reachedLog };
}

/** Every Director ledger row of the project: its conversation turns, its request records and their execution records. */
function ledger(projectId) {
  return cockpitDb().prepare("SELECT kind, title, thought, action_json FROM director_ledger WHERE project_id = ?").all(projectId);
}

function neverSaid(projectId, got, label) {
  assert.equal(got.text.includes("private-user"), false, `${label}: the answer carries the failure's own text`);
  for (const row of ledger(projectId)) {
    assert.equal(JSON.stringify(row).includes("private-user"), false, `${label}: the ${row.kind} row saved the failure's own text`);
  }
  assert.ok(got.reachedLog, `${label}: the failure itself goes to the server log`);
}

/** The assistant turn this answer saved, read back from the conversation. */
async function savedReply(projectId, got) {
  const id = got.body.assistantMessage?.id;
  assert.ok(id, "the branch saved an assistant turn");
  return (await readDirectorMessages(projectId, 1000)).find((row) => row.id === id);
}

test("recording a request: a store failure answers its fixed sentence; the request ledger's own refusal keeps its words", async (t) => {
  const { projectId } = await film();
  const failed = await post(t, projectId, { beginDirectorRequest: raw }, { text: "undo", requestId: randomUUID() });
  assert.equal(failed.status, 409);
  assert.deepEqual(failed.body, { error: "The request could not be recorded." });
  neverSaid(projectId, failed, "request ledger");

  /* The ledger's real refusal, unreplaced: one request identity cannot name two different turns. */
  const requestId = randomUUID();
  assert.equal((await post(t, projectId, {}, { text: "undo", requestId })).status, 200);
  const reused = await post(t, projectId, {}, { text: "undo that change", requestId });
  assert.equal(reused.status, 409);
  assert.equal(reused.body.error, "This request ID already names a different conversation turn. Use a new request ID for a different instruction.");
});

test("an edit-sequence confirmation saves its fixed sentence, never the failure; a typed refusal saves its words and status", async (t) => {
  const { projectId } = await film();
  const command = { kind: "apply-edit-sequence-review" };
  const failed = await post(t, projectId, { parseDirectorEditSequenceCommand: raw }, { text: "Apply this edit.", requestId: randomUUID(), command });
  assert.equal(failed.status, 409);
  assert.equal(failed.body.error, "The edit conversation could not finish.");
  assert.equal((await savedReply(projectId, failed)).text, "The edit conversation could not finish.");
  neverSaid(projectId, failed, "edit sequence");

  const refused = await post(t, projectId, { parseDirectorEditSequenceCommand: () => { throw new PlanningError("Choose the exact displayed edit proposal.", 422); } },
    { text: "Apply this edit.", requestId: randomUUID(), command });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.error, "Choose the exact displayed edit proposal.");
  assert.equal((await savedReply(projectId, refused)).text, "Choose the exact displayed edit proposal.");
});

test("a current-cut read saves its fixed sentence, never the failure", async (t) => {
  const { projectId } = await film();
  const editing = { currentEditSequence: () => ({ id: "sequence" }), directorFactRequest: () => ({ topics: ["cut"] }) };
  const failed = await post(t, projectId, { ...editing, getEditSequenceReading: raw }, { text: "What is in the current cut?" });
  assert.equal(failed.status, 409);
  assert.equal(failed.body.error, "The current edit could not be read.");
  assert.equal((await savedReply(projectId, failed)).text, "The current edit could not be read.");
  neverSaid(projectId, failed, "current cut");
});

test("a quality review request saves its fixed sentence, never the failure; a typed refusal saves its words", async (t) => {
  const { projectId } = await film();
  const failed = await post(t, projectId, { requestDirectorQualityReview: raw }, { text: "Review my entire movie.", requestId: randomUUID() });
  assert.equal(failed.status, 409);
  assert.equal(failed.body.error, "The quality review could not be requested.");
  assert.equal((await savedReply(projectId, failed)).text, "The quality review could not be requested.");
  neverSaid(projectId, failed, "quality review");

  const words = "Project sources changed before this quality review; request the current movie. The earlier request is preserved.";
  const refused = await post(t, projectId, { requestDirectorQualityReview: () => { throw new PlanningError(words, 409); } },
    { text: "Review my entire movie.", requestId: randomUUID() });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, words);
  assert.equal((await savedReply(projectId, refused)).text, words);
});

test("a motion-test proposal saves its fixed sentence, never the failure", async (t) => {
  const { projectId, shot } = await film();
  const failed = await post(t, projectId, { readDirectorMotionTestProposal: raw }, { text: "Prepare a bounded motion test.", shotId: shot.id });
  assert.equal(failed.status, 409);
  assert.equal(failed.body.error, "The exact motion-test source could not be read.");
  assert.equal((await savedReply(projectId, failed)).text, "The exact motion-test source could not be read.");
  neverSaid(projectId, failed, "motion test");
});

test("an explicit command saves its fixed sentence, never the failure; a typed refusal saves its words and status", async (t) => {
  const { projectId } = await film();
  const command = { kind: "authorize-proofs" };
  const failed = await post(t, projectId, { parseDirectorConversationCommand: raw }, { text: "Authorize the proofs.", command });
  assert.equal(failed.status, 409);
  assert.equal(failed.body.error, "The requested action could not be completed.");
  assert.equal((await savedReply(projectId, failed)).text, "The requested action could not be completed.");
  neverSaid(projectId, failed, "explicit command");

  const refused = await post(t, projectId, { parseDirectorConversationCommand: () => { throw new PlanningError("Name the exact current source and an explicit bounded action.", 400); } },
    { text: "Authorize the proofs.", command });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, "Name the exact current source and an explicit bounded action.");
  assert.equal((await savedReply(projectId, refused)).text, "Name the exact current source and an explicit bounded action.");
});

test("a specialist motion draft saves its fixed sentence, never the failure; the route's own refusal keeps its words", async (t) => {
  const { projectId, shot } = await film();
  const failed = await post(t, projectId, { directorMotionProposalRequested: () => true, executeDirectorMotionDraft: raw },
    { text: "Prepare a motion draft.", shotId: shot.id, requestId: randomUUID() });
  assert.equal(failed.status, 200, "a failed draft is answered as the Director's reply, as before");
  const saved = await savedReply(projectId, failed);
  assert.match(saved.text, /^The specialist motion draft could not be prepared\. No fallback model was called/);
  assert.equal(saved.conversation.motionProposalError, "The specialist motion draft could not be prepared.");
  neverSaid(projectId, failed, "motion draft");

  /* Unreplaced: this music video's shot has no opening image, so the route refuses in its own typed words. */
  const refused = await post(t, projectId, {}, { text: "Prepare a motion draft.", shotId: shot.id, requestId: randomUUID() });
  assert.match((await savedReply(projectId, refused)).text, /^Select the exact Shot with its current opening image and motion candidate before preparing a revision\./);
});
