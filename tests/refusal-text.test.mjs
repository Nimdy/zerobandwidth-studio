import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Readable, Writable, pipeline } from "node:stream";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { inflateSync } from "node:zlib";
import { isInternalFailure, isTypedRefusal, refusalText } from "@/lib/server/refusal-text";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { PlanningRefusalError } from "@/lib/projects/planning/staleness";
import { EditSequenceRefusalError } from "@/lib/projects/edit-sequence-state";
import { ForensicRecordError } from "@/lib/forensics/record-error";
import { ForensicError } from "@/lib/forensics/contracts";

/**
 * WHICH FAILURES KEEP THEIR WORDS (completion matrix P0 #18, lib/server/refusal-text.ts).
 *
 * The rule is read off REAL failures, not hand-made look-alikes: each runtime case below is what Node itself throws when
 * a file is missing, a database statement fails, a child process exits badly or cannot start, a body is not JSON or
 * not UTF-8, a stream is not zlib, a connection is refused, or a call is aborted. Their text can name host paths and
 * command lines, so none of them may keep its words. The application's own classes may; a plain `Error` may not, even
 * one the application wrote, because nothing tells it apart from Node's own.
 */
async function caught(action) {
  try { await action(); } catch (error) { return error; }
  throw new Error("expected a failure");
}

const RUNTIME_FAILURES = {
  "a missing file (ENOENT, a plain Error naming the path)": () => readFileSync("/nonexistent-zb-refusal-test/cockpit.db"),
  "Node's own argument check (ERR_INVALID_ARG_TYPE, a TypeError subclass)": () => readFileSync({}),
  "zlib (a plain Error with errno)": () => inflateSync(Buffer.from("not zlib")),
  "JSON (SyntaxError, quoting the body)": () => JSON.parse("{\"path\": /home/private-user"),
  "UTF-8 (TypeError)": () => new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from([0xff])),
  "SQLite (ERR_SQLITE_ERROR)": () => {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
    new DatabaseSync(":memory:").prepare("SELECT * FROM missing_private_table");
  },
  "a child process that cannot start (spawnSync ENOENT)": () => execFileSync("/nonexistent-zb-refusal-test/ffmpeg"),
  "a child process that exits badly (its command line in the text)": () => new Promise((_resolve, reject) => {
    execFile(process.execPath, ["-e", "process.exit(3)", "/home/private-user/secret-arg"], (error) => reject(error));
  }),
  "a refused connection (fetch's TypeError, or its timeout's DOMException)": () => fetch("http://127.0.0.1:9/", { signal: AbortSignal.timeout(5000) }),
  "an aborted signal (DOMException)": () => { AbortSignal.abort().throwIfAborted(); },
  "an aborted Node timer (AbortError, code ABORT_ERR)": () => delay(10, undefined, { signal: AbortSignal.abort() }),
  /* A coded Node error that is neither a runtime kind nor a system error: only its ERR_ code tells it apart. */
  "a stream closed early (ERR_STREAM_PREMATURE_CLOSE)": () => new Promise((resolve, reject) => {
    const source = new Readable({ read() {} });
    pipeline(source, new Writable({ write(_chunk, _encoding, done) { done(); } }), (error) => (error ? reject(error) : resolve()));
    source.destroy();
  }),
  "a plain Error written by the application": () => { throw new Error("The new character vanished before its picture was attached."); },
  "a thrown string": () => { throw "/home/private-user/raw"; },
};

test("a failure Node itself raised is never a typed refusal; the application's own classes are", async () => {
  for (const [label, action] of Object.entries(RUNTIME_FAILURES)) {
    assert.equal(isTypedRefusal(await caught(action)), false, label);
  }
  const typed = [
    new PlanningError("This request ID already names a different conversation turn.", 409),
    new PlanningRefusalError("The Film version was made from earlier inputs."),
    new EditSequenceRefusalError("There is no earlier edit to undo."),
    new ForensicRecordError("Recorded JPEG report: segments[2] is not an object"),
    new ForensicError("Audio navigation receipt not found in this case.", 404),
    new (class FreshRefusalError extends Error {})("A class written next week is typed too."),
  ];
  for (const error of typed) assert.equal(isTypedRefusal(error), true, error.constructor.name);
});

test("a typed refusal answers its own words and logs nothing; anything else is logged and answers the fallback", async (t) => {
  const logged = t.mock.method(console, "error", () => undefined);
  assert.equal(refusalText(new PlanningError("Name the exact Shot.", 409), "Fixed.", "context"), "Name the exact Shot.");
  assert.equal(logged.mock.callCount(), 0, "a typed refusal is an answer, not a server fault");
  const missing = await caught(RUNTIME_FAILURES["a missing file (ENOENT, a plain Error naming the path)"]);
  assert.equal(refusalText(missing, "The take could not be read.", "Reading a take failed"), "The take could not be read.");
  assert.equal(logged.mock.callCount(), 1);
  assert.deepEqual(logged.mock.calls[0].arguments, ["Reading a take failed", missing], "the failure itself, path and all, goes to the server log");
  assert.equal(refusalText("/home/private-user/raw", "Fixed.", "context"), "Fixed.");
});

test("isInternalFailure (the planning runner's rule): everything Node raised is internal; the application's own words, plain or typed, are not", async () => {
  const PLAIN = "a plain Error written by the application";
  for (const [label, action] of Object.entries(RUNTIME_FAILURES)) {
    if (label === PLAIN) continue;
    assert.equal(isInternalFailure(await caught(action)), true, label);
  }
  /* The lenient half: a planning pass writes its refusals as plain Errors, and those must keep their words. */
  assert.equal(isInternalFailure(await caught(RUNTIME_FAILURES[PLAIN])), false, PLAIN);
  assert.equal(isInternalFailure(new PlanningRefusalError("The Film version was made from earlier inputs.")), false);
  assert.equal(isInternalFailure(Object.assign(new Error("SQLITE_BUSY: database is locked"), { code: "SQLITE_BUSY" })), true, "better-sqlite3's code");
  assert.equal(isInternalFailure(Object.assign(new Error("near FROM: syntax error"), { name: "SqliteError" })), true, "better-sqlite3's class name");
});

test("the store's and the Source Artifact's own refusals are typed, so the answer boundaries keep their words (review of P0 #18)", async () => {
  /* Before the classes, "Project not found." and "Wait for the current render to finish before reviewing a take." were
   * plain Errors, and every strict boundary answered them as "The requested action could not be completed." */
  const { commitProjectEditSequence, StoreRefusalError } = await import("@/lib/projects/store");
  const { SourceArtifactError } = await import("@/lib/projects/local-artifact-identity");
  const refused = await caught(() => commitProjectEditSequence({ projectId: "no-such-project-refusal-text", expected: "x", requestId: "r", payloadSha256: "p",
    change: {}, recheckBytes: async () => {} }));
  assert.ok(refused instanceof StoreRefusalError, String(refused));
  assert.equal(isTypedRefusal(refused), true);
  assert.equal(refusalText(refused, "Fixed.", "context"), "Project not found.");
  assert.equal(isTypedRefusal(new SourceArtifactError("Source Artifact is unavailable.")), true);
});
