/**
 * THE GET-ONLY SCOPE REPLAY RUNS EVERY LINE BEFORE IT GOES LIVE (wave 2 corr-2; AGENTS.md: a syntax check is not a smoke
 * test). `scripts/revision-scope.mjs` is driven end to end with a stubbed fetch and synthetic conversations into a sandbox
 * directory, down both branches of `--check-eval`: the evaluation's numbers reproduced (a table), and not (PROBE INVALID
 * and no table). Its request guard refuses anything but a GET of the project list or a Director conversation.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { EVAL_PROJECT_ID, EVAL_EXPECTED, checkEval, lostSentences, main, parseArgs, projectPairs, requestGuard } from "../scripts/revision-scope.mjs";
import { FILM_FIX_NOTE_HEAD } from "@/lib/projects/planning/film-fix-note";

const STUDIO = "http://127.0.0.1:39999";
const sha = (c) => c.repeat(64);
const placeVersion = (version, content, inputs = {}, extra = {}) => ({ id: `place-v${version}`, projectId: EVAL_PROJECT_ID, kind: "film.design.place", key: "lake-jetty", version,
  inputs: { "source.film-words:": sha("a"), ...inputs }, content, findings: [], metrics: {}, origin: "brain", status: "draft", planningJobId: `job-${version}`, ...extra });
const jetty = (paragraph, furniture) => ({ id: "lake-jetty", name: "Lake Jetty", paragraph, furniture, timeOfDay: "dawn", facets: [] });
function conversation() {
  const v1 = placeVersion(1, jetty("A gate opens onto the dock. An iron cleat sits there.", ["gate", "dock", "iron cleat"]), {}, {
    findings: [{ severity: "block", code: "W", path: "paragraph", match: "cleat", message: "x" }] });
  const v2 = placeVersion(2, jetty("A gate opens onto the dock. Three lamps stand there.", ["gate", "dock", "lamp"]), { "source.planning-base:place-v1": sha("b"), "source.planning-guidance:x": sha("c") });
  const v3 = placeVersion(3, jetty("A path opens onto the dock. Three lamps stand there.", ["path", "dock", "lamp"]), { "source.planning-guidance:y": sha("d") });
  const jobs = [{ id: "job-2", artifactId: "place-v2", status: "done", note: `${FILM_FIX_NOTE_HEAD}\n- the cleat` }, { id: "job-3", artifactId: "place-v3", status: "done", note: "Make the gate a path." }];
  const story = (revision, outline, ts) => ({ id: `draft-${revision}`, ts, role: "assistant", text: "", conversation: { kind: "reply", story: {
    binding: { projectId: EVAL_PROJECT_ID, messageId: `draft-${revision}`, revision, contentSha: sha("e"), sourceSha: sha("f") },
    content: { title: "Still", outline, characters: [{ name: "Bandwidth", role: "lead", design: "x" }], locations: [{ name: "Stone Farmhouse", description: "A farmhouse." }] } } } });
  return { messages: [story(1, "She leaves. She walks. She turns back.", "2026-11-23T10:00:00Z"),
    { id: "u2", ts: "2026-11-23T10:01:00Z", role: "user", text: "Change only the ending: she stays." },
    story(2, "She leaves. She walks. She stays.", "2026-11-23T10:02:00Z")],
    state: { planningStages: [{ stage: "film-design-place", kind: "film.design.place", keys: [{ key: "lake-jetty", jobs }] }], artifacts: [v1, v2, v3] } };
}
function stubFetch(calls) {
  return async (url, init) => {
    calls.push([init?.method ?? "GET", new URL(url).pathname, init?.redirect]);
    const pathname = new URL(url).pathname;
    const body = pathname === "/api/projects" ? { projects: [{ id: EVAL_PROJECT_ID, name: "Director evaluation 2026-11-23 (agent test)", kind: "visual" },
      { id: "11111111-1111-4111-8111-111111111111", name: "Four Seasons take 7", kind: "visual" }] }
      : pathname === `/api/projects/${EVAL_PROJECT_ID}/director` ? conversation()
      : { messages: [], state: { planningStages: [], artifacts: [] } };
    return { ok: true, status: 200, json: async () => body };
  };
}
const SYNTHETIC_EXPECTED = [
  { case: "S1", stage: "film-design-place", key: "lake-jetty", from: 1, to: 2, index: [2, 7], readBase: true },
  { case: "S2", stage: "film-design-place", key: "lake-jetty", from: 2, to: 3, index: [2, 7], readBase: false },
  { case: "S3", stage: "story", from: 1, to: 2, outline: [3, 3, 2], lost: [3], changed: ["field:outline"], beyond: false },
  /* The same pair labelled the other way, so the agreement line is seen to name a disagreement. */
  { case: "S3x", stage: "story", from: 1, to: 2, outline: [3, 3, 2], lost: [3], changed: ["field:outline"], beyond: true },
];

test("the replay pairs each correction with what it revised and reads only by GET", async () => {
  const rows = projectPairs(EVAL_PROJECT_ID, conversation());
  assert.deepEqual(rows.map((row) => [row.stage, row.from, row.to, row.how]), [["film-design-place", 1, 2, "base"], ["film-design-place", 2, 3, "guidance"], ["story", 1, 2, "story"]]);
  const fix = rows[0];
  assert.equal(fix.scope.target.kind, "fix");
  assert.deepEqual(fix.scope.lostFurniture, ["iron cleat"]);
  assert.equal(rows[1].sentence, "A new pass; it did not revise version 2, and 2 of 4 parts differ from it.", "a pass that read no version is never read as a correction");
  assert.deepEqual([rows[1].scope.target.kind, rows[1].scope.counts.outsideTarget], ["none", null]);
  assert.deepEqual(rows[2].outline, { before: 3, after: 3, kept: 2, lost: [3] });
  assert.deepEqual(lostSentences(["a", "b", "c"], ["a", "c"]), [2]);
  assert.throws(() => requestGuard("POST", `${STUDIO}/api/projects/${EVAL_PROJECT_ID}/director`, STUDIO), /reads only/);
  assert.throws(() => requestGuard("GET", `${STUDIO}/api/projects/${EVAL_PROJECT_ID}/shots`, STUDIO), /reads only the project list/);
  assert.throws(() => requestGuard("GET", `http://elsewhere.test/api/projects`, STUDIO), /reads only the project list/);
  requestGuard("GET", `${STUDIO}/api/projects/${EVAL_PROJECT_ID}/director?mediaEvidence=omit`, STUDIO);
  assert.throws(() => parseArgs(["--project", "x"]), /usage/);
});

test("--check-eval down both branches: reproduced gives the table; not reproduced gives PROBE INVALID and no table", async () => {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "revision-scope-replay-"));
  const calls = [], logs = [];
  const ok = await main(["--out", path.join(sandbox, "ok"), "--studio", STUDIO, "--check-eval", "--takes"],
    { fetch: stubFetch(calls), log: (line) => logs.push(line), now: () => new Date("2026-11-24T12:00:00Z"), expected: SYNTHETIC_EXPECTED });
  assert.equal(ok.status, "ok", ok.failures.join("\n"));
  assert.ok(calls.every(([method]) => method === "GET"), "every request was a GET");
  assert.ok(calls.every(([, , redirect]) => redirect === "error"), "every request refuses a redirect rather than following it");
  assert.deepEqual(calls.map(([, pathname]) => pathname), ["/api/projects", `/api/projects/${EVAL_PROJECT_ID}/director`, "/api/projects/11111111-1111-4111-8111-111111111111/director"]);
  const index = readFileSync(path.join(sandbox, "ok", "INDEX.md"), "utf8");
  assert.match(index, /reproduced/);
  assert.match(index, /\| Director evaluation 2026-11-23 \(agent test\) \| film-design-place \| lake-jetty \| v2→v3 \| new pass \(read no version\) \|/);
  assert.match(logs.join("\n"), /\| story \|/);
  const record = JSON.parse(readFileSync(path.join(sandbox, "ok", "scope.json"), "utf8"));
  assert.equal(record.checkEval.reproduced, true);
  /* Its own "went beyond the ask" label against the evaluation's, a diagnostic beside the counts: the ending-only story
     revision stayed within its ask, so the case labelled "beyond" disagrees and is named. */
  assert.deepEqual(record.checkEval.labels.map((row) => [row.case, row.evaluation, row.instrument, row.target, row.agrees]),
    [["S3", false, false, "named", true], ["S3x", true, false, "named", false]]);
  assert.equal(record.checkEval.agreeing, 1);
  assert.ok(logs.includes("Label agreement with the evaluation: 1 of 2. S3x disagrees."), logs.join("\n"));
  assert.match(index, /agrees with the evaluation's on 1 of 2:\n\n- S3: evaluation within, instrument within \(target named\)\n- S3x: evaluation beyond, instrument within \(target named\) — DISAGREES/);
  /* The evaluation's own numbers are not this synthetic project's: PROBE INVALID, and no table. */
  const invalidLogs = [];
  const invalid = await main(["--out", path.join(sandbox, "bad"), "--studio", STUDIO, "--check-eval"], { fetch: stubFetch([]), log: (line) => invalidLogs.push(line), now: () => new Date() });
  assert.equal(invalid.status, "invalid");
  assert.equal(invalidLogs[0], "PROBE INVALID");
  assert.ok(invalid.failures.some((line) => /^P1: no film-design-style v1→v2 pair was read/.test(line)));
  assert.doesNotMatch(readFileSync(path.join(sandbox, "bad", "INDEX.md"), "utf8"), /\| project \| stage \|/);
  assert.equal(JSON.parse(readFileSync(path.join(sandbox, "bad", "scope.json"), "utf8")).checkEval.reproduced, false);
  assert.ok(existsSync(path.join(sandbox, "ok", "scope.json")));
  /* A mismatched count is named with both numbers. */
  const off = checkEval(projectPairs(EVAL_PROJECT_ID, conversation()), [{ ...SYNTHETIC_EXPECTED[0], index: [4, 7] }]);
  assert.deepEqual(off, ["S1: index leaves 2/7, the evaluation's 4/7"]);
  assert.equal(EVAL_EXPECTED.length, 11, "C1b, C2, v4 and P1-P8");
  await assert.rejects(main(["--out", path.join(sandbox, "none"), "--studio", STUDIO], { fetch: stubFetch([]), log: () => {} }), /Name a project/);
});

test("a label the reading agreed with that now disagrees fails loudly as LABEL DRIFT; a label it never agreed with is only named (fix round 3, part 1 item 5b)", async () => {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "revision-scope-drift-"));
  /* S3x was never agreed: it is named and the replay is ok. Marked as agreed, the same disagreement is drift. */
  const agreed = SYNTHETIC_EXPECTED.map((row) => row.case === "S3x" ? { ...row, agreed: true } : row);
  const logs = [];
  const drift = await main(["--out", path.join(sandbox, "drift"), "--studio", STUDIO, "--check-eval"], { fetch: stubFetch([]), log: (line) => logs.push(line), now: () => new Date("2026-11-24T12:00:00Z"), expected: agreed });
  assert.equal(drift.status, "drift");
  assert.deepEqual(drift.failures, ["S3x: label drifted"]);
  assert.ok(logs.includes("LABEL DRIFT"), logs.join("\n"));
  assert.ok(logs.includes("  S3x: the evaluation says beyond, the reading now says within"), logs.join("\n"));
  assert.match(readFileSync(path.join(sandbox, "drift", "INDEX.md"), "utf8"), /LABEL DRIFT: S3x agreed with the evaluation's label when the instrument was last measured, and now disagrees\./);
  const steady = await main(["--out", path.join(sandbox, "steady"), "--studio", STUDIO, "--check-eval"], { fetch: stubFetch([]), log: () => {}, now: () => new Date("2026-11-24T12:00:00Z"), expected: SYNTHETIC_EXPECTED });
  assert.equal(steady.status, "ok");
  assert.doesNotMatch(readFileSync(path.join(sandbox, "steady", "INDEX.md"), "utf8"), /LABEL DRIFT/);
  /* The evaluation's agreed labels are the nine the instrument matched when last measured. */
  assert.deepEqual(EVAL_EXPECTED.filter((row) => row.agreed).map((row) => row.case), ["P1", "P2", "P3", "P4", "P5", "P6", "C1b", "C2", "v4"]);
});

test("a redirect is refused, never followed: the guard checked the URL asked for, not where a redirect leads (fix round, finding 12)", async () => {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "revision-scope-redirect-"));
  const seen = [];
  const redirecting = async (_url, init) => { seen.push(init?.redirect); return { ok: false, status: 302, redirected: false, json: async () => ({}) }; };
  await assert.rejects(main(["--out", sandbox, "--studio", STUDIO, "--check-eval"], { fetch: redirecting, log: () => {} }), /redirected; revision-scope follows no redirect/);
  const followed = async (_url, init) => { seen.push(init?.redirect); return { ok: true, status: 200, redirected: true, json: async () => ({ projects: [] }) }; };
  await assert.rejects(main(["--out", sandbox, "--studio", STUDIO, "--check-eval"], { fetch: followed, log: () => {} }), /redirected/);
  assert.deepEqual(seen, ["error", "error"]);
});
