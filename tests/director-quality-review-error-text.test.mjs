import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import * as store from "@/lib/projects/store";
import { readDirectorMessages } from "@/lib/projects/director";
import { cockpitDb } from "@/lib/server/sqlite";
import { requestDirectorQualityReview, readDirectorQualityReview, runNextDirectorQualityReview } from "@/lib/director/quality-review-server";

/**
 * A QUALITY REVIEW THAT STOPS SAYS WHY IN WORDS WRITTEN FOR THE ARTIST, OR IN A FIXED SENTENCE (completion matrix P0 #18).
 *
 * The review worker announces its outcome in the Director conversation and keeps it on its request record. It used to
 * keep `error.message` of whatever stopped it, so a file system or SQLite error naming a host path became a saved
 * conversation turn. Its own refusals ("Project sources changed before this quality review…") were plain `Error`s and
 * are typed now, so they keep their words; anything else is logged and the review says "Quality evidence could not be
 * reviewed." The source check that every reading of a review runs says the same of a failed preparation.
 */
const SECRET = "ENOENT: no such file or directory, open '/home/private-user/.zb-secret/take.mp4'";

async function prepare(projectId, scope) {
  const project = await store.getProjectReadOnly(projectId);
  return { schema: "director-quality-packet-v1", projectId, projectUpdatedAt: project.updatedAt, scope,
    sourceSha: createHash("sha256").update(JSON.stringify(project)).digest("hex"), preparedAt: new Date().toISOString(),
    sources: [], shots: [], omissions: ["Synthetic no-media fixture; not a visual quality qualification."] };
}

function savedRows(projectId) {
  return cockpitDb().prepare("SELECT kind, title, thought, action_json FROM director_ledger WHERE project_id = ?").all(projectId);
}

test("a review stopped by an unexpected failure saves a fixed sentence; the failure goes to the log", async (t) => {
  const logged = t.mock.method(console, "error", () => undefined);
  const project = await store.createProject({ name: `Quality error text ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope: "movie" }, { prepare, wake: async () => {} });
  const failing = { prepare: async () => { throw new Error(SECRET); }, wake: async () => {}, execute: async () => { throw new Error("not reached"); } };
  assert.equal((await runNextDirectorQualityReview(failing)).worked, true);

  const rows = savedRows(project.id);
  assert.ok(rows.some((row) => row.kind === "project-quality-request"), "the review's request record is saved");
  assert.ok(rows.some((row) => row.kind === "project-chat-director"), "the outcome is announced in the conversation");
  for (const row of rows) assert.equal(JSON.stringify(row).includes("private-user"), false, `the ${row.kind} row saved the failure's own text`);
  const cursor = JSON.parse(rows.find((row) => row.kind === "project-quality-request").action_json);
  assert.equal(cursor.reading.status, "failed");
  assert.equal(cursor.reading.error, "Quality evidence could not be reviewed.");
  assert.ok(logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && value.message === SECRET)),
    "the failure itself goes to the server log");

  /* Reading the review again re-checks its sources; a failure there is said the same way. */
  const reread = await readDirectorQualityReview(project.id, { prepare: async () => { throw new Error(SECRET); } });
  assert.equal(reread.error, "Current quality sources could not be verified: they could not be read");
  assert.equal(JSON.stringify(await readDirectorMessages(project.id)).includes("private-user"), false);
});

test("the review's own refusal keeps its words in the record and the conversation", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const project = await store.createProject({ name: `Quality refusal text ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope: "movie" }, { prepare, wake: async () => {} });
  /* The movie changed between the request and the review: the worker refuses in its own words. */
  const moved = async (id, scope) => ({ ...await prepare(id, scope), sourceSha: "c".repeat(64) });
  assert.equal((await runNextDirectorQualityReview({ prepare: moved, wake: async () => {}, execute: async () => { throw new Error("not reached"); } })).worked, true);
  const cursor = JSON.parse(savedRows(project.id).find((row) => row.kind === "project-quality-request").action_json);
  assert.equal(cursor.reading.status, "failed");
  assert.equal(cursor.reading.error, "Project sources changed before this quality review; request the current movie. The earlier request is preserved.");
});
