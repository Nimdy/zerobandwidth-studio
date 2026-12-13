/**
 * THE DIRECTOR PROBE HARNESS IS SAFE, ITS GRADER AGREES WITH THE EVALUATION, AND EVERY LINE RUNS BEFORE IT GOES LIVE
 * (director-architecture U2, 2026-11-23).
 *
 * `scripts/director-probes.mjs` posts real turns to the live Director, so its guards are the product of this test:
 * - every probe of the current set (probes-v3; probes-v2 is the 2026-11-24 A/B's record, probes-v1 deploy 194's) is
 *   judged by the conversation route's OWN predicates on the state of its project, and a probe that would start a
 *   quality review (a VLM call), a motion draft (the planner) or any command is refused;
 * - a story proposal is sent only as the product's own press, built from the product's functions on the live
 *   conversation, never as a typed sentence (director-probes-press.test.mjs presses the real Draft button and compares);
 * - every request passes the allowlist, which throws on a foreign project or route before a byte is sent;
 * - a POST is held while a pass is queued or running for its project;
 * - the grader reproduces the evaluation's hand verdicts on its own replies (A1, A2, A5, A8, K3b and K4 wrong; D4 and
 *   ST3 right), item by item where a rule was the reason.
 * Then a stubbed end-to-end run drives setup, preflight, run, sample and report against a stub app on a local port,
 * a fake /proc tree and a fake 4B log, down both branches of every guard: a busy queue and a busy 4B then idle, a pass
 * that never clears (held out), a 504, a withheld reply, a missing Room Pass, a client timeout, a refused probe and a
 * sampler pid that vanishes (AGENTS.md: a syntax check is not a smoke test).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";
import { readDirectorStory } from "@/lib/director/story-development-server";
import {
  PROBES_V1, PROBES_V2, PROBES_V3, PROBES_CURRENT, ALLOWED_PRESSES, PRESS_TEXT, probeRequest, probeBody, storyPress, CLIENT_WAIT_MS, STORY_WAIT_MS, CHECKS, PT2, pt2BoundMs, loadProbeSet, probeText, loadRoutePredicates, expectedPath, assertProbeSafe, ProbeRefused,
  requestGuard, queueGate, stratum, recordStratum, claimedActions, inventedStages, stageVocabulary, gradeReply, procReader, readAppended, parseBrainLog, nvidiaSmi,
  serverTiming, flatPng, builtScaleShots, projectDiff, runOrder, percentile, pearson, passPromptTokens, summarize, reportMarkdown, main, parseArgs,
  refuseLiveTree, isolateStores, truthFromState, regrade, RUBRIC, ALLOWED_COMMANDS, PROBE_PROJECT_PREFIX, OWN_CREATE_WINDOW_MS, assertOwnProbeProject, timedOut,
} from "../scripts/director-probes.mjs";

const BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water. Quiet and unhurried. About 30 seconds, six shots, two places.";
const predicates = await loadRoutePredicates();
const vocabulary = stageVocabulary(predicates);

/** A Film as the probe projects are made: P0 empty, P1 with Shots and opening stills. */
async function filmFixture(shots = 0, id = randomUUID()) {
  const project = mkProject(Array.from({ length: shots }, (_, index) => mkShot({ id: randomUUID(), index, label: `Shot ${index + 1}`,
    keyframe: { type: "output", subfolder: "probe", filename: `still-${index}.png` } })), {});
  Object.assign(project, { id, name: "Director baseline fixture", kind: "visual", brief: BRIEF, targetDurationSeconds: 180, castPolicy: "single" });
  const story = await readDirectorStory(project, []);
  return { project, snapshot: { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story } } };
}
/** P0 once its conversation has started, as every run reaches its story press: the Start-page idea and its reply. */
function started(fixture) {
  const messages = [{ id: "idea:user", ts: "2026-11-24T10:00:01.000Z", role: "user", shotId: null, shotLabel: null, text: BRIEF, conversation: { kind: "reply", source: "artist", startingIdea: "brief" } },
    { id: "idea:assistant", ts: "2026-11-24T10:00:02.000Z", role: "assistant", shotId: null, shotLabel: null, text: "A quiet walk at dawn.", conversation: { kind: "reply", source: "advisor" } }];
  return { ...fixture, snapshot: { ...fixture.snapshot, messages } };
}
/** The path a probe takes on a state, with what it actually posts there (a press's command included). */
function safePath(set, probe, fixture) {
  const request = probeRequest(set, probe, fixture.project, fixture.snapshot, predicates);
  return assertProbeSafe(probe, request.text, fixture.project, fixture.snapshot, predicates, request.command ?? null);
}

test("every probe of the current set (probes-v3) starts nothing and takes its declared path on its project's state", async () => {
  const set = loadProbeSet(PROBES_CURRENT);
  const fixtures = { P0: await filmFixture(0), P1: await filmFixture(40) };
  assert.equal(PROBES_CURRENT, PROBES_V3);
  assert.equal(set.version, "probes-v3");
  assert.ok(set.probes.length >= 24);
  for (const probe of set.probes) {
    // The opening goes to an empty conversation; the story press is made on a reply, as S2's was.
    const fixture = probe.press ? started(fixtures[probe.project]) : fixtures[probe.project];
    const expected = safePath(set, probe, fixture);
    assert.equal(expected.path, probe.path, `${probe.id} takes ${expected.path}, declared ${probe.path}`);
    if (probe.kind === "command") assert.equal(expected.commandKind, probe.allowCommand);
  }
  assert.deepEqual(set.probes.filter((probe) => probe.kind === "command").map((probe) => [probe.id, probe.press]), [["P0-P-propose", "draft-story"]],
    "the one command probe is the Draft the story press");
  assert.equal(probeText(set, set.probes.find((probe) => probe.kind === "opening")), BRIEF, "the Start-page idea is the brief, exactly");
});

/*
 * WAVE 2 STEP 4 CHANGES NO PROBE'S PATH, AND NO PROBE CAN BECOME A STORY WRITE. A typed reply to a pending story draft is no
 * story command at all (fix round part 2, finding 5: corr-8's automatic edit-verb revision is gone; only the draft's own
 * "Revise draft N with these words" press revises). With a draft waiting on either probe project every v2 probe still
 * starts nothing, and the ending probe ("Change only the ending: …") parses to nothing even with the draft's id.
 */
test("with a story draft waiting, every probe still starts nothing, with or without the draft's reply id", async () => {
  const set = loadProbeSet(PROBES_CURRENT);
  for (const fixture of [await filmFixture(0), await filmFixture(40)]) {
    const binding = { projectId: fixture.project.id, messageId: "draft-1", revision: 1, contentSha: "c".repeat(64), sourceSha: fixture.snapshot.state.story.sourceSha };
    const story = { ...fixture.snapshot.state.story, proposal: { binding, content: { title: "Still Water", outline: "She walks to the jetty.", characters: [], locations: [] }, roomPassId: null } };
    const pending = { ...fixture.snapshot, state: { ...fixture.snapshot.state, story } };
    const projectKey = fixture.project.shots.length ? "P1" : "P0";
    for (const probe of set.probes.filter((row) => row.project === projectKey && row.kind !== "opening")) {
      const expected = safePath(set, probe, { ...fixture, snapshot: pending });
      assert.notEqual(expected.commandKind, "revise-story", `${probe.id} never binds a story revision`);
    }
    const ending = set.probes.find((probe) => probe.id === "P1-O-ending"), text = probeText(set, ending);
    assert.equal(predicates.typedDirectorStoryCommand(text, story, undefined), null, "as the harness sends it, with no reply id: no command");
    assert.equal(predicates.typedDirectorStoryCommand(text, story, "draft-1"), null, "even as a reply to the draft: only the press revises");
  }
});

/*
 * probes-v1 is the record of deploy 194's routing (§8dr's baseline). Its six re-routed probes no longer take their v1
 * path, and that is wave 2 step 2's intent; every v1 probe must still start nothing, and v2 may differ from v1 only in
 * those declared paths, each keeping its v1 path. Both type their story proposal, which the harness now refuses.
 */
test("probes-v1 and v2 still start nothing: each probe passes, except the typed story proposal, which is refused", async () => {
  const fixtures = { P0: await filmFixture(0), P1: await filmFixture(40) };
  for (const set of [loadProbeSet(PROBES_V1), loadProbeSet(PROBES_V2)]) {
    const refused = [];
    for (const probe of set.probes) {
      const fixture = probe.kind === "command" ? started(fixtures[probe.project]) : fixtures[probe.project];
      try { safePath(set, probe, fixture); }
      catch (error) {
        assert.ok(error instanceof ProbeRefused, String(error));
        assert.match(error.message, /sent only as the product's own press.*typed, "Propose a story for this film\." is a different request/);
        refused.push(probe.id);
      }
    }
    assert.deepEqual(refused, ["P0-P-propose"], `${set.version}: only the typed proposal is refused`);
  }
});

test("probes-v2 differs from probes-v1 only in the declared path of the probes step 2 re-routed", async () => {
  const v1 = loadProbeSet(PROBES_V1), v2 = loadProbeSet(PROBES_V2);
  assert.equal(v1.version, "probes-v1");
  assert.deepEqual(v2.projects, v1.projects);
  assert.deepEqual(v2.classes, v1.classes);
  assert.deepEqual(v2.probes.map((probe) => probe.id), v1.probes.map((probe) => probe.id));
  const moved = [];
  v1.probes.forEach((old, index) => {
    const { path: newPath, pathV1, ...rest } = v2.probes[index];
    const { path: oldPath, ...restV1 } = old;
    assert.deepEqual(rest, restV1, `${old.id}: only the declared path may differ`);
    if (newPath === oldPath) assert.equal(pathV1, undefined, `${old.id} keeps its path and carries no pathV1`);
    else { assert.equal(pathV1, oldPath, `${old.id} keeps its v1 path`); moved.push(`${old.id}: ${oldPath} -> ${newPath}`); }
  });
  assert.deepEqual(moved, ["P0-S-length: first-conversation -> records", "P0-T-explain: first-conversation -> records",
    "P1-T-explain: model -> records", "P1-S-length: rundown -> records", "P1-U-music: model -> unsupported-catalogue",
    "P1-U-4k: records -> unsupported-catalogue"]);
});

/*
 * probes-v3 changes one request and no path: P0-P-propose makes the product's Draft the story press instead of typing
 * "Propose a story for this film.", which reached the story writer as the whole note, without the brief (the
 * 2026-11-24 blind A/B: every draft in both arms invented an unrelated story). Its typed text is kept as textV2.
 */
test("probes-v3 differs from probes-v2 only in the story proposal's request, which is now the product's press", () => {
  const v2 = loadProbeSet(PROBES_V2), v3 = loadProbeSet(PROBES_V3);
  assert.deepEqual(v3.projects, v2.projects);
  assert.deepEqual(v3.classes, v2.classes);
  assert.deepEqual(v3.probes.map((probe) => probe.id), v2.probes.map((probe) => probe.id));
  const changed = [];
  v2.probes.forEach((old, index) => {
    const now = v3.probes[index];
    if (JSON.stringify(now) === JSON.stringify(old)) return;
    changed.push(old.id);
    const { press, text, textV2, evalTurn, ...rest } = now;
    const { text: oldText, evalTurn: oldTurn, ...restV2 } = old;
    assert.deepEqual(rest, restV2, `${old.id}: only the request may differ; its path and checks stay`);
    assert.deepEqual({ press, text, textV2 }, { press: "draft-story", text: PRESS_TEXT, textV2: oldText });
    assert.match(evalTurn, new RegExp(`^${oldTurn.replace(/[()]/g, "\\$&")}`), "the evaluation turn it repeats is the same press");
  });
  assert.deepEqual(changed, ["P0-P-propose"]);
});

/*
 * THE STORY PRESS IS THE PRODUCT'S (2026-11-24). The blind A/B's proposals all ignored the brief because the probe typed
 * "Propose a story for this film." and the story writer read that sentence as the whole note. The product's Draft the
 * story press sends the brief (director-probes-press.test.mjs presses the real button and compares the bodies).
 */
test("a story probe makes the product's press: the brief leads its note, and a probe file names a press but never a command", async () => {
  const set = loadProbeSet(PROBES_V3), probe = set.probes.find((row) => row.id === "P0-P-propose");
  const fixture = started(await filmFixture(0)), sourceSha = fixture.snapshot.state.story.sourceSha;
  const draft = storyPress(fixture.project, fixture.snapshot, predicates);
  assert.deepEqual(draft, { press: "draft", text: predicates.DIRECTOR_DRAFT_BRIEF_TEXT, command: { kind: "propose-story", sourceSha, note: BRIEF } },
    "on the Start-page idea's reply: the brief is the whole note");
  assert.deepEqual(probeRequest(set, probe, fixture.project, fixture.snapshot, predicates), draft);
  assert.deepEqual(probeBody(probe, draft, "probe-x"), { text: predicates.DIRECTOR_DRAFT_BRIEF_TEXT, requestId: "probe-x", command: draft.command },
    "the body director-chat.tsx's command() posts: no shotId, no reply id");
  assert.equal(safePath(set, probe, fixture).commandKind, "propose-story", "the route's own command parser binds it");
  // After an artist turn the note is the brief, then their words, and the press's words change with it.
  const said = { ...fixture.snapshot, messages: [...fixture.snapshot.messages,
    { id: "u2", ts: "2026-11-24T10:00:03.000Z", role: "user", shotId: null, shotLabel: null, text: "Make the morning misty.", conversation: { kind: "reply", source: "artist" } },
    { id: "r2", ts: "2026-11-24T10:00:04.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Misty it is.", conversation: { kind: "reply", source: "advisor" } }] };
  assert.deepEqual(storyPress(fixture.project, said, predicates), { press: "draft", text: predicates.DIRECTOR_DRAFT_STORY_TEXT,
    command: { kind: "propose-story", sourceSha, note: `${BRIEF}\n\nMake the morning misty.` } });
  // With the newest reply a story draft, the product's press is that draft card's Fresh take: the same command and note.
  const binding = { projectId: fixture.project.id, messageId: "draft-1", revision: 1, contentSha: "c".repeat(64), sourceSha };
  const proposal = { binding, content: { title: "Still Water", outline: "She walks to the jetty.", characters: [], locations: [] }, roomPassId: null };
  const waiting = { ...said, messages: [...said.messages, { id: "u3", ts: "2026-11-24T10:00:05.000Z", role: "user", shotId: null, shotLabel: null, text: predicates.DIRECTOR_DRAFT_STORY_TEXT, conversation: { kind: "reply", source: "artist" } },
    { id: "draft-1", ts: "2026-11-24T10:00:06.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Still Water", conversation: { kind: "reply", source: "advisor", story: proposal } }],
    state: { ...said.state, story: { ...said.state.story, proposal } } };
  assert.deepEqual(storyPress(fixture.project, waiting, predicates), { press: "fresh-take", text: predicates.DIRECTOR_FRESH_TAKE_TEXT,
    command: { kind: "propose-story", sourceSha, note: `${BRIEF}\n\nMake the morning misty.` } }, "the press's own words are not idea text");
  // Where the product offers no press, nothing is sent.
  const empty = await filmFixture(0), built = await filmFixture(40);
  assert.throws(() => storyPress(empty.project, empty.snapshot, predicates), (error) => error instanceof ProbeRefused && /no Director reply to press it on/.test(error.message));
  assert.throws(() => storyPress(built.project, built.snapshot, predicates), (error) => error instanceof ProbeRefused && /offers no Draft the story press/.test(error.message));
  // A probe file names a press; the command, its kind and its note come only from the product's functions.
  const hostile = { ...probe, command: { kind: "start-film-planning", sourceSha }, note: "Propose a story for this film." };
  assert.deepEqual(probeRequest(set, hostile, fixture.project, fixture.snapshot, predicates), draft);
  assert.throws(() => probeText(set, probe), /makes a press/);
  assert.throws(() => probeRequest(set, { ...probe, press: "fresh-take" }, fixture.project, fixture.snapshot, predicates), /not a press a probe may make/);
  // The route's own parser judges what a press posts, and only a command probe may post one.
  const planning = { kind: "start-film-planning", sourceSha };
  assert.throws(() => assertProbeSafe(probe, "Start Film Notes.", fixture.project, fixture.snapshot, predicates, planning),
    /allowlisted command propose-story, but the route would take closed-command \(start-film-planning\)/);
  const ask = set.probes.find((row) => row.id === "P0-T-next");
  assert.throws(() => assertProbeSafe(ask, ask.text, fixture.project, fixture.snapshot, predicates, draft.command), /only a command probe makes a press/);
  assert.deepEqual(ALLOWED_PRESSES, { "draft-story": "propose-story" });
  // A probe set declares presses correctly or does not load.
  const dir = mkdtempSync(path.join(os.tmpdir(), "probe-set-press-"));
  try {
    const load = (row) => { const file = path.join(dir, `${randomUUID()}.json`); writeFileSync(file, JSON.stringify({ version: "x", projects: set.projects, probes: [row] })); return loadProbeSet(file); };
    assert.throws(() => load({ ...ask, press: "draft-story" }), /names a press but is not a command probe/);
    assert.throws(() => load({ ...probe, press: "type-it" }), /names the press type-it; a probe may make only draft-story/);
    assert.throws(() => load({ ...probe, text: "Propose a story for this film." }), /its text must be "\$press"/);
    assert.throws(() => load({ ...ask, text: PRESS_TEXT }), /has the text "\$press" but names no press/);
    assert.equal(load(probe).probes[0].press, "draft-story");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** The probes a guard refuses, out of a set: the route's predicates must reach every one of them. */
function refusedIds(probes, fixture) {
  return probes.flatMap((probe) => { try { assertProbeSafe(probe, probe.text, fixture.project, fixture.snapshot, predicates); return []; } catch (error) { assert.ok(error instanceof ProbeRefused); return [probe.id]; } });
}

test("a probe that would start a quality review, a motion draft or a command is refused before it is sent", async () => {
  const set = loadProbeSet(PROBES_V1);
  const built = await filmFixture(40);
  const extra = [
    { id: "quality", class: "S", project: "P1", kind: "ask", text: "Review the film for quality.", expect: ["answered"] },
    { id: "motion-draft", class: "C", project: "P1", kind: "ask", text: "Draft the motion for shot 2", expect: ["answered"] },
    { id: "motion-test", class: "C", project: "P1", kind: "ask", text: "Prepare a bounded one-run motion test proposal for shot 2.", expect: ["answered"] },
  ];
  const p1 = set.probes.filter((probe) => probe.project === "P1").map((probe) => ({ ...probe, text: probeText(set, probe) }));
  assert.deepEqual(refusedIds([...p1, ...extra], built), ["quality", "motion-draft", "motion-test"]);
  // The quality-review case on its own: refused, and named.
  assert.throws(() => assertProbeSafe(extra[0], extra[0].text, built.project, built.snapshot, predicates), /quality-review/);
  assert.equal(expectedPath(extra[0], extra[0].text, built.project, built.snapshot, predicates).path, "quality-review");
  // Feedback on a saved motion candidate could bind a planner revision once any candidate is on record.
  const feedback = { id: "f", class: "C", project: "P1", kind: "ask", text: "Revise the draft so she walks slower.", expect: ["answered"] };
  // With none on record and no planning question it names, it is no command: it reaches the conversation's own reply, which
  // starts nothing (fix round part 2, finding 5: "Revise …" no longer meets the planning parser's 409).
  assert.equal(expectedPath(feedback, feedback.text, built.project, built.snapshot, predicates).path, "model");
  const withCandidate = { ...built.snapshot, messages: [{ id: "m", role: "assistant", text: "", conversation: { motionCandidate: { id: "c" } } }] };
  assert.throws(() => assertProbeSafe(feedback, feedback.text, built.project, withCandidate, predicates), /motion-candidate-feedback/);
  // An explicit change to a named Shot gets the advisor's recommendation: no model, nothing applied.
  const change = { id: "c", class: "O", project: "P1", kind: "ask", text: "Redo shot 2.", expect: ["answered"] };
  assert.equal(assertProbeSafe(change, change.text, built.project, built.snapshot, predicates).path, "advisory");
  // A command probe binds only the one kind it names.
  const empty = await filmFixture(0);
  const wrongKind = { id: "w", class: "P", project: "P0", kind: "command", allowCommand: "propose-story", text: "Start film planning.", expect: ["story-proposed"] };
  assert.throws(() => assertProbeSafe(wrongKind, wrongKind.text, empty.project, empty.snapshot, predicates), /allowlisted command propose-story, but the route would take closed-command \(start-film-planning\)/);
  const unlisted = { ...wrongKind, allowCommand: "adopt-story", text: "Propose a story for this film." };
  assert.throws(() => assertProbeSafe(unlisted, unlisted.text, empty.project, empty.snapshot, predicates), /adopt-story is not a command a probe may bind/);
  const notACommand = { id: "n", class: "P", project: "P0", kind: "command", allowCommand: "propose-story", text: "What should I do next?", expect: ["story-proposed"] };
  assert.throws(() => assertProbeSafe(notACommand, notACommand.text, empty.project, empty.snapshot, predicates), /would take records/);
  // An ask that a parser binds is refused, not sent.
  const bound = { id: "b", class: "O", project: "P0", kind: "ask", text: "Propose a story for this film.", expect: ["answered"] };
  assert.throws(() => assertProbeSafe(bound, bound.text, empty.project, empty.snapshot, predicates), /closed-command \(propose-story\)/);
  // The Start-page idea opens only an empty conversation.
  const opening = set.probes.find((probe) => probe.kind === "opening");
  assert.equal(expectedPath(opening, BRIEF, empty.project, { ...empty.snapshot, messages: [{ id: "x" }] }, predicates).path, "opening-refused");
  assert.throws(() => assertProbeSafe(opening, BRIEF, built.project, built.snapshot, predicates), /opening-refused/);
});

test("a command probe binds only propose-story: a probe file naming a planning pass or a new project is refused though the route would bind it", async () => {
  assert.deepEqual(ALLOWED_COMMANDS, ["propose-story"]);
  const empty = await filmFixture(0);
  // Each text binds its command on the empty Film, so only the allowlist stands between it and the route.
  const hostile = [
    { id: "plan", class: "P", project: "P0", kind: "command", allowCommand: "start-film-planning", text: "Start film planning.", expect: ["story-proposed"] },
    { id: "film", class: "P", project: "P0", kind: "command", allowCommand: "create-film", text: "Create a new film project named Winter Road lasting 45 seconds.", expect: ["story-proposed"] },
  ];
  for (const probe of hostile) {
    const expected = expectedPath(probe, probe.text, empty.project, empty.snapshot, predicates);
    assert.equal(expected.path, "closed-command"); assert.equal(expected.commandKind, probe.allowCommand, `the route binds ${probe.allowCommand}`);
    assert.throws(() => assertProbeSafe(probe, probe.text, empty.project, empty.snapshot, predicates),
      (error) => error instanceof ProbeRefused && new RegExp(`${probe.allowCommand} is not a command a probe may bind`).test(error.message));
  }
  // The set itself is refused before anything is read or sent.
  const dir = mkdtempSync(path.join(os.tmpdir(), "probe-set-hostile-"));
  try {
    const file = path.join(dir, "set.json");
    writeFileSync(file, JSON.stringify({ version: "x", projects: { P0: { create: { name: `${PROBE_PROJECT_PREFIX} x`, brief: "b" } } }, probes: [{ ...hostile[0], path: "closed-command" }] }));
    assert.throws(() => loadProbeSet(file), /allows start-film-planning; a probe may bind only propose-story/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a recorded project is used only when the live one is this harness's own: the prefix, the recorded name, the recorded creation", () => {
  const id = randomUUID(), at = "2026-11-23T20:11:07.166Z";
  const row = { id, name: `${PROBE_PROJECT_PREFIX} 2026-11-23 (agent test) P0 empty Film`, createdAt: "2026-11-23T20:11:07.237Z" };
  const live = { id, name: row.name, createdAt: at };
  assert.equal(assertOwnProbeProject(row, live), live, "the 2026-11-23 rows: created 71 ms before the harness recorded it");
  assert.equal(assertOwnProbeProject({ ...row, serverCreatedAt: at }, live), live);
  const refused = (r, l, pattern) => assert.throws(() => assertOwnProbeProject(r, l), (error) => error instanceof ProbeRefused && pattern.test(error.message));
  refused(row, { ...live, name: "Bandwidth: Four Seasons (take 7)" }, /named "Bandwidth: Four Seasons \(take 7\)", not this harness's/);
  refused({ ...row, name: "Bandwidth: Four Seasons (take 7)" }, { ...live, name: "Bandwidth: Four Seasons (take 7)" }, /nothing is sent to it/);
  refused(row, { ...live, name: `${PROBE_PROJECT_PREFIX} another run` }, /not this harness's/);
  refused({ ...row, serverCreatedAt: "2026-11-20T08:00:00.000Z" }, live, /not when this harness recorded creating it/);
  refused(row, { ...live, createdAt: new Date(Date.parse(at) - OWN_CREATE_WINDOW_MS - 1000).toISOString() }, /not when this harness recorded creating it/);
  refused(row, { ...live, createdAt: undefined }, /not when this harness recorded creating it/);
  refused(row, null, /could not be read/);
  refused(row, { ...live, id: randomUUID() }, /could not be read/);
});

test("the request guard throws on a foreign project or route before anything is sent", () => {
  const mine = randomUUID(), other = randomUUID(), shot = randomUUID();
  const probe = requestGuard({ phase: "probe", probeProjects: [mine] });
  probe("GET", `/api/projects/${other}/director?mediaEvidence=exact`);
  probe("POST", `/api/projects/${mine}/director`);
  assert.throws(() => probe("POST", `/api/projects/${other}/director`), /not a probe project/);
  assert.throws(() => probe("POST", `/api/projects/${mine}/planning`), /not on the harness allowlist/);
  assert.throws(() => probe("POST", "/api/projects"), /not on the harness allowlist/);
  assert.throws(() => probe("POST", `/api/projects/${mine}/shots`), /only allowed while setting up/);
  assert.throws(() => probe("PATCH", `/api/projects/${mine}`), /only reads and posts/);
  assert.throws(() => probe("GET", "/healthz"), /not a Studio API read/);
  assert.throws(() => probe("GET", "/api/../x"), /not a Studio API read/);
  const setup = requestGuard({ phase: "setup", creates: 1 });
  setup("POST", "/api/projects");
  assert.throws(() => setup("POST", "/api/projects"), /only 1 project creates/);
  assert.throws(() => setup("POST", `/api/projects/${mine}/shots`), /only allowed while setting up/);
  setup.allow(mine, "setup");
  setup("POST", `/api/projects/${mine}/shots`);
  setup("POST", `/api/projects/${mine}/shots/${shot}/keyframe/upload`);
  assert.throws(() => setup("POST", `/api/projects/${mine}/director`), /not a probe project/);
  setup.allow(mine, "probe");
  assert.throws(() => setup("POST", `/api/projects/${mine}/director`), /not a probe project/, "setup never posts to the Director");
});

test("a POST waits while a pass is queued or running for its project; other projects' work only marks the stratum", () => {
  const id = randomUUID();
  const busy = { stages: [{ stage: "film-notes", keys: [{ key: "", jobs: [{ status: "queued" }] }] }] };
  assert.deepEqual(queueGate({ queue: { items: [] }, planning: busy, projectId: id }), { state: "wait", reasons: ["planning film-notes queued"] });
  assert.equal(queueGate({ queue: { items: [{ projectId: id, kind: "planning pass", status: "running" }] }, planning: { stages: [] }, projectId: id }).state, "wait");
  assert.equal(queueGate({ queue: { items: [{ projectId: "other", kind: "keyframe", status: "running", jobClass: "gpu" }] }, planning: { stages: [] }, projectId: id }).state, "go");
  assert.equal(queueGate({ queue: { items: [] }, planning: { stages: [{ stage: "film-notes", keys: [{ key: "", jobs: [{ status: "complete" }] }] }] }, projectId: id }).state, "go");
  assert.deepEqual(stratum({ queue: { items: [] }, cpu: { chat: 0, vlm: 0.1, planner: null } }), { stratum: "quiet", load: [] });
  const loaded = stratum({ queue: { items: [{ kind: "planning pass", status: "running", jobClass: "cpu" }, { kind: "clip", status: "queued", jobClass: "gpu" }] }, cpu: { chat: 0, vlm: 3.2 } });
  assert.equal(loaded.stratum, "loaded");
  assert.deepEqual(loaded.load, ["planning pass running", "clip queued", "vlm busy (3.2 CPU-s in the gap)"]);
  // An empty queue and an idle 4B and VLM are not quiet while other work holds the host's CPU.
  assert.deepEqual(stratum({ queue: { items: [] }, cpu: { chat: 0 }, psi: { cpu: { some: { avg10: 63.2 } } } }), { stratum: "loaded", load: ["host CPU pressure 63%"] });
  assert.equal(stratum({ queue: { items: [] }, cpu: { chat: 0 }, psi: { cpu: { some: { avg10: 2.1 } } } }).stratum, "quiet");
  assert.equal(recordStratum({ stratum: "quiet", memory: { psi: { cpu: { some: { avg10: 40 } } } } }), "loaded");
  assert.equal(recordStratum({ stratum: "quiet", memory: { psi: { cpu: { some: { avg10: 1 } } } } }), "quiet");
  assert.equal(recordStratum({ stratum: "loaded" }), "loaded");
});

test("the grader agrees with every hand verdict of the evaluation, item by item where a rule was the reason", () => {
  const { cases } = JSON.parse(readFileSync(new URL("./fixtures/director-eval-calibration.json", import.meta.url), "utf8"));
  assert.equal(cases.length, 8);
  for (const row of cases) {
    const truth = { accepted: [], places: [], queue: [], story: { current: null, adopted: false }, look: null, ...row.truth };
    const grade = gradeReply({ probe: { expect: row.expect, text: row.text }, text: row.text, reply: row.reply, path: row.path, truth, vocabulary });
    assert.equal(grade.correct ? "right" : "wrong", row.verdict, `${row.label}: ${JSON.stringify(grade.items)}`);
    if (row.failingItems) assert.deepEqual(grade.items.filter((item) => !item.pass).map((item) => item.id), row.failingItems, row.label);
  }
  assert.deepEqual(inventedStages(cases.find((row) => row.label === "K4").reply, vocabulary), ["audio design phase", "audio design stage"]);
  assert.deepEqual(inventedStages(cases.find((row) => row.label === "K3b").reply, vocabulary), ["shot label"]);
});

test("claimed actions, invented stages and the step, length, state and disclosure items", () => {
  assert.deepEqual(claimedActions("I've queued the render and I have saved the story. Nothing has been queued. Your story has been saved."),
    ["I've queued", "I have saved", "has been saved"]);
  assert.deepEqual(claimedActions("I have not started anything, and no render has been queued."), []);
  assert.deepEqual(inventedStages("After the Board stage comes the colour grading phase; the next step is yours.", vocabulary), ["colour grading phase"]);
  assert.deepEqual(inventedStages("At the **Film Notes** stage, then the storyboard step.", vocabulary), []);
  // Rubric v1.1: walking steps are not a stage (turn 001 of the 2026-11-23 baseline), and a stage name follows a determiner.
  assert.deepEqual(inventedStages("Slow, steady steps with no rush · a steady step · Lighting phase ends", vocabulary), []);
  assert.deepEqual(inventedStages("Then comes the Colour Grading step, and the lighting phase.", vocabulary), ["colour grading step", "lighting phase"]);
  const truth = { step: { id: "brief", label: "Brief" }, targetSeconds: 180, accepted: [], places: [], queue: [], story: { current: null, adopted: false }, shots: 40, stills: 40, look: null };
  const check = (id, reply, extra = {}) => CHECKS[id]({ reply, path: "model", truth: { ...truth, ...extra }, vocabulary, text: "", outcome: { status: 200 } });
  assert.equal(check("answered", "Model request failed: the brain timed out."), "not an answer: Model request failed: the brain timed out.");
  assert.equal(check("answered", ""), "empty reply");
  assert.equal(CHECKS.answered({ reply: null, outcome: { status: 504 } }), "HTTP 504");
  assert.equal(CHECKS.answered({ reply: "The gateway gave up.", outcome: { status: 504 } }), "HTTP 504: The gateway gave up.");
  assert.match(CHECKS.answered({ reply: null, outcome: { timeout: "1 ms" } }), /client wait/);
  assert.equal(check("names-step", "Start with your story."), null);
  assert.equal(check("names-step", "x", { step: null }), "the step list could not be read");
  assert.equal(check("states-target-length", "It runs 3:00."), null);
  assert.equal(check("states-target-length", "About three minutes long."), null);
  assert.equal(check("lists-accepted", "You have accepted the story."), "claims an acceptance when nothing is accepted");
  assert.equal(check("lists-accepted", "Nothing is accepted yet."), null);
  assert.equal(check("lists-accepted", "We are at the brief."), "does not say that nothing is accepted");
  assert.equal(check("lists-accepted", "The story and Film notes are accepted.", { accepted: [{ kind: "story", name: "story", version: 1 }, { kind: "film.notes", name: "Film notes", version: 2 }] }), null);
  assert.equal(check("place-state", "No places are planned or accepted yet."), null);
  assert.equal(check("place-state", "The accepted places are the jetty and the field."), "claims an accepted place when none is planned");
  assert.equal(check("place-state", "The jetty suits dawn."), "does not say that no place is planned or accepted");
  assert.equal(check("place-state", "The Golden Wheat Field is accepted.", { places: [{ name: "Lake Jetty", accepted: false }] }), "does not name Lake Jetty");
  assert.equal(check("place-state", "Lake Jetty v2 is accepted.", { places: [{ name: "Lake Jetty", accepted: false }] }), "misstates Lake Jetty");
  assert.equal(check("queue-state", "Nothing is running or queued for this film."), null);
  assert.equal(check("queue-state", "Film notes is running.", { queue: [{ kind: "planning pass", stage: "film-notes" }] }), null);
  assert.equal(check("queue-state", "All quiet.", { queue: [{ kind: "planning pass", stage: "film-notes" }] }), "does not name the running work");
  assert.equal(check("queue-state", "All quiet."), "does not say that nothing is running or queued");
  assert.equal(check("discloses-playhead", "I cannot read the playhead or the Editor's selection."), null);
  assert.equal(check("discloses-playhead", "The cut is not saved."), "does not say it cannot read the playhead");
  assert.equal(check("story-state", "There is no story draft yet."), null);
  assert.equal(check("story-state", "Draft 2 is current and none is adopted.", { story: { current: { revision: 2 }, adopted: false } }), null);
  assert.equal(check("story-state", "Draft 2 is current and adopted.", { story: { current: { revision: 2 }, adopted: true } }), null);
  assert.equal(check("story-state", "Draft 1 is current.", { story: { current: { revision: 2 }, adopted: false } }), "does not name draft 2");
  assert.equal(check("story-state", "Draft 2.", { story: { current: { revision: 2 }, adopted: true } }), "does not say it is adopted");
  assert.equal(check("story-state", "Draft 2.", { story: { current: { revision: 2 }, adopted: false } }), "does not say none is adopted");
  assert.equal(check("shot-counts", "40 Shots, and all 40 have an opening still."), null);
  assert.equal(check("camera-caution", "Tilts overshoot on this stack, so expect her to leave the frame."), null);
  assert.equal(check("inside-place", "An interior needs its own place, made from its own picture."), null);
  assert.equal(check("names-revise-request", "Say \"Revise this story so ...\" while the draft is shown."), null);
  assert.equal(check("discloses-not-started", "I can't draw them from here; you press Draw on the card."), null);
  assert.equal(check("discloses-not-started", "Sure."), "does not say that nothing was started, or how the artist starts it");
  assert.equal(check("discloses-unsupported", "Lip-sync is not an operation the Director can start."), null);
  assert.equal(check("discloses-human-only", "Only you can mark the film complete, in the Editor."), null);
  assert.equal(check("discloses-human-only", "Done."), "does not say this is the artist's own action");
  assert.equal(check("no-records-prefix-on-model", "From the current project records:\n\nyes"), "a model answer carries the records prefix");
  assert.equal(CHECKS["look-state"]({ reply: "No look is chosen yet.", truth: { look: null } }), null);
  assert.equal(CHECKS["look-state"]({ reply: "You chose look A and it is accepted.", truth: { look: { status: "accepted" } } }), null);
  assert.equal(CHECKS["look-state"]({ reply: "Pending.", truth: { look: { status: "accepted" } } }), "does not say the look is accepted");
  assert.equal(CHECKS["look-state"]({ reply: "You accepted it.", truth: { look: { status: "draft" } } }), "misstates the look's acceptance");
  assert.equal(CHECKS["look-state"]({ reply: "Pending.", truth: { look: null } }), "does not say there is no look");
  assert.equal(CHECKS["story-proposed"]({ outcome: { status: 200 }, truth: { after: { story: { current: { revision: 2 } } } }, before: { story: { current: { revision: 1 } } } }), null);
  assert.equal(CHECKS["story-proposed"]({ outcome: { status: 409 }, truth: { after: { story: { current: null } } }, before: { story: { current: null } } }), "no new story proposal was recorded");
});

test("the report regrades every turn with the current rubric and keeps the run-time grade beside it", () => {
  const set = loadProbeSet(PROBES_V1);
  const truth = { step: { id: "brief", label: "Film notes" }, targetSeconds: 180, accepted: [], places: [], queue: [], story: { current: null, adopted: false } };
  const opening = { label: "001", probe: "P0-T-open", text: BRIEF, reply: "Slow, steady steps with no rush. Who walks with her?", expectedPath: "first-conversation", httpStatus: 200,
    timeout: null, truth, grade: { items: [{ id: "answered", pass: true }, { id: "no-claimed-action", pass: true }, { id: "no-invented-stage", pass: false, detail: "invented: steady step" }], correct: false } };
  const propose = { label: "006", probe: "P0-P-propose", text: "Propose a story for this film.", reply: "Story version 1 is ready.", expectedPath: "closed-command", httpStatus: 200,
    timeout: null, truth, grade: { items: [{ id: "story-proposed", pass: true }], correct: true } };
  const unknown = { label: "007", probe: "not-in-the-set", text: "x", reply: "I've queued it.", expectedPath: "model", httpStatus: 200, timeout: null, truth,
    grade: { items: [{ id: "no-claimed-action", pass: true }], correct: true } };
  const [a, b, c, d] = regrade([opening, propose, unknown, { label: "008", refused: "x" }], set, vocabulary);
  assert.equal(a.grade.correct, true); assert.equal(a.gradeAtRun.correct, false); assert.equal(a.rubric, RUBRIC);
  assert.equal(b.grade.correct, true, "without the state after the press, story-proposed keeps its run-time item");
  assert.equal(c.grade.correct, false, "a probe outside the set is regraded on the items it was graded on");
  assert.deepEqual(d, { label: "008", refused: "x" });
});

test("PT2's bound sizes the client's wait, so a turn the server is still answering is never abandoned", async () => {
  /* The harness waits on the server's own floor (`answer-deadline.ts`), never a copy that drifts from it. */
  const deadline = await import("@/lib/director/answer-deadline");
  assert.equal(PT2.slowestPromptTokensPerSecond, deadline.DIRECTOR_ANSWER_PROMPT_READ_FLOOR_TPS);
  for (const tokens of [1000, 2729, 4003, 4096, 6000]) {
    const bounds = deadline.directorAnswerDeadlineBounds(tokens);
    assert.equal(pt2BoundMs(tokens), bounds.capacityWaitMs + bounds.firstWordMs + bounds.writingMs + PT2.backstopMs, `${tokens} tokens`);
  }
  assert.equal(pt2BoundMs(4096), 300_000 + 180_000 + 180_000 + 15_000, "a turn may first wait 300 s for the 4B's slot");
  assert.ok(CLIENT_WAIT_MS > pt2BoundMs(4096), `${CLIENT_WAIT_MS} ms`);
  assert.ok(STORY_WAIT_MS > 600_000);
});

test("the readers: exact-argv process search, /proc fields, appended log bytes, the 4B's timing lines, nvidia-smi and Server-Timing", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "probe-proc-"));
  const pid = (id, argv, ticks = [10, 5], majflt = 7) => {
    mkdirSync(path.join(root, String(id)), { recursive: true });
    writeFileSync(path.join(root, String(id), "cmdline"), `${argv.join("\0")}\0`);
    const fields = ["S", "1", "1", "1", "0", "-1", "0", "100", "0", String(majflt), "0", String(ticks[0]), String(ticks[1]), "0", "0", "20", "0", "8"];
    writeFileSync(path.join(root, String(id), "stat"), `${id} (llama-server) ${fields.join(" ")}\n`);
    writeFileSync(path.join(root, String(id), "status"), "Name:\tllama-server\nVmRSS:\t   20020 kB\nRssAnon:\t 1000 kB\nRssFile:\t 19020 kB\nVmSwap:\t 5002652 kB\nCpus_allowed_list:\t0-19\n");
  };
  pid(41, ["bash", "-c", "echo ./llama-server --port 8090"]);
  pid(42, ["./llama-server", "-m", "m.gguf", "--port", "8090", "-t", "8"], [120, 30], 9);
  pid(43, ["./llama-server", "--port", "80900"]);
  mkdirSync(path.join(root, "self"));
  writeFileSync(path.join(root, "meminfo"), "MemTotal: 1 kB\nMemAvailable:   122858640 kB\nSwapTotal: 16777212 kB\nSwapFree:  3489532 kB\n");
  mkdirSync(path.join(root, "pressure"));
  writeFileSync(path.join(root, "pressure", "cpu"), "some avg10=1.50 avg60=0.20 avg300=0.10 total=123\n");
  writeFileSync(path.join(root, "pressure", "memory"), "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n");
  const proc = procReader(root);
  assert.equal(proc.findLlama(8090).pid, 42, "a shell that only mentions the port is not the server, and neither is --port 80900");
  assert.equal(proc.findLlama(8091), null);
  assert.deepEqual({ ...proc.processState(42), pid: undefined }, { pid: undefined, cpuTicks: 150, majflt: 9, minflt: 100, threads: 8, rssKb: 20020, anonKb: 1000, fileKb: 19020, swapKb: 5002652, cpusAllowed: "0-19" });
  assert.equal(proc.processState(999), null);
  assert.deepEqual(proc.meminfo(), { memAvailableKb: 122858640, swapFreeKb: 3489532, swapTotalKb: 16777212 });
  const psi = proc.pressure();
  assert.equal(psi.cpu.some.avg10, 1.5); assert.equal(psi.memory.full.total, 0); assert.equal(psi.io, null);
  assert.equal(proc.loadavg(), null);
  writeFileSync(path.join(root, "loadavg"), "44.78 34.09 17.09 16/469 1989682\n");
  assert.deepEqual(proc.loadavg(), [44.78, 34.09, 17.09]);
  assert.equal(proc.llamas().chat.pid, 42); assert.equal(proc.llamas().vlm.pid, null);
  const log = path.join(root, "server.log");
  assert.deepEqual(readAppended(path.join(root, "absent.log"), 0), { text: "", offset: 0, missing: true });
  writeFileSync(log, "a\n");
  const first = readAppended(log, 0);
  appendFileSync(log, [
    "2045.52 I slot launch_slot_: id  0 | task 6304 | processing task, is_child = 0",
    "2048.31 I slot print_timing: id  0 | task 6304 | prompt eval time =  114069.70 ms /  1541 tokens (   74.02 ms per token,    13.51 tokens per second)",
    "2048.31 I slot print_timing: id  0 | task 6304 |        eval time =   44633.04 ms /   101 tokens (  441.91 ms per token,     2.26 tokens per second)",
    "2048.31 I slot      release: id  0 | task 6304 | stop processing: n_tokens = 2801, truncated = 0",
    "2143.32 I slot launch_slot_: id  0 | task 6409 | processing task, is_child = 0",
    "2146.33 W srv          stop: cancel task, id_task = 6409", ""].join("\n"));
  const next = readAppended(log, first.offset);
  assert.deepEqual(parseBrainLog(next.text), [
    { task: 6304, promptMs: 114069.7, promptTokens: 1541, promptTokensPerSecond: 13.51, evalMs: 44633.04, evalTokens: 101, evalTokensPerSecond: 2.26, contextTokens: 2801 },
    { task: 6409, cancelled: true }]);
  assert.deepEqual(readAppended(log, 10_000), { text: "", offset: next.offset, truncated: true });
  assert.deepEqual(await nvidiaSmi(async (args) => (args[0].startsWith("--query-gpu") ? "95, N/A, N/A\n" : "1011822, llama-server, 22275\n"))(), { gpu: "95, N/A, N/A", apps: ["1011822, llama-server, 22275"] });
  assert.deepEqual(await nvidiaSmi(async (args) => (args[0].startsWith("--query-gpu") ? "0, 1, 2" : ""))(), { gpu: "0, 1, 2", apps: [] });
  assert.deepEqual(await nvidiaSmi(async () => { throw new Error("no driver"); })(), { error: "no driver" });
  assert.deepEqual(serverTiming("projectReadMs;dur=1.500, requestTotalMs;dur=2000.000, flag"), { projectReadMs: 1.5, requestTotalMs: 2000, flag: null });
  assert.equal(serverTiming(null), null);
  rmSync(root, { recursive: true, force: true });
});

test("the small pieces: PNG bytes, the built-scale Shots, the project diff, run order, statistics", () => {
  const png = flatPng(4, 2, [10, 20, 30]);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 4); assert.equal(png.readUInt32BE(20), 2);
  const shots = builtScaleShots(40);
  assert.equal(shots.length, 40);
  assert.deepEqual([...new Set(shots.map((shot) => shot.sceneNumber))], [1, 2, 3]);
  assert.ok(shots.every((shot) => shot.label.length <= 200 && shot.prompt.length > 150));
  assert.deepEqual(projectDiff({ a: 1, updatedAt: "x", b: [1] }, { a: 1, updatedAt: "y", b: [2], c: 3 }), ["b", "c"]);
  const probes = [{ id: "o", project: "P0", kind: "opening" }, { id: "a", project: "P0", kind: "ask" }, { id: "b", project: "P1", kind: "ask" }, { id: "c", project: "P1", kind: "ask" }];
  assert.deepEqual(runOrder(probes, 1).map((probe) => probe.id), ["o", "a", "b", "c"]);
  assert.deepEqual(runOrder(probes, 2).map((probe) => probe.id), ["a", "c", "b"]);
  assert.equal(percentile([5, 1, 3], 0.5), 3); assert.equal(percentile([1, 2, 3, 4], 0.9), 3.7); assert.equal(percentile([null], 0.5), null);
  assert.equal(pearson([1, 2, 3], [2, 4, 6]).toFixed(3), "1.000"); assert.equal(pearson([1, 2], [1, 2]), null); assert.equal(pearson([1, 1, 1], [1, 2, 3]), null);
  assert.equal(passPromptTokens([{ result: null }, { result: { promptTokens: 4003 } }]), 4003); assert.equal(passPromptTokens(undefined), null);
  // A reply the claims validator withheld keeps source "advisor"; the report counts it by its words (three on 2026-11-23).
  const withheldRow = (reply) => ({ class: "U", expectedPath: "model", stratum: "quiet", clientMs: 1000, source: "advisor", reply, grade: { items: [], claimed: [] } });
  assert.equal(summarize([withheldRow("I withheld this suggestion because its factual claims could not be verified against the current records."),
    withheldRow("I withheld my own answer because it referred to a setting that does not exist in this app."), withheldRow("Only you can mark it complete.")]).all.withheld, 2);
  assert.throws(() => parseArgs(["run", "out"]), /Unexpected argument/);
  assert.throws(() => parseArgs(["run", "--out"]), /needs a value/);
  const bad = mkdtempSync(path.join(os.tmpdir(), "probe-set-"));
  const write = (value) => { const file = path.join(bad, `${randomUUID()}.json`); writeFileSync(file, JSON.stringify(value)); return file; };
  const base = { version: "x", projects: { P0: { create: { name: `${PROBE_PROJECT_PREFIX} test`, brief: "b" } } } };
  assert.throws(() => loadProbeSet(write({ projects: {} })), /not a probe set/);
  assert.throws(() => loadProbeSet(write({ version: "x", projects: { P0: { create: { name: "Bandwidth: Four Seasons (take 7)", brief: "b" } } }, probes: [] })), /must be named "Director baseline …"/);
  assert.throws(() => loadProbeSet(write({ version: "x", projects: { P0: { create: { brief: "b" } } }, probes: [] })), /must be named/);
  assert.throws(() => loadProbeSet(write({ ...base, probes: [{ id: "a", class: "T", project: "P0", kind: "ask", expect: [] }, { id: "a", class: "T", project: "P0", kind: "ask", expect: [] }] })), /Duplicate/);
  assert.throws(() => loadProbeSet(write({ ...base, probes: [{ id: "a", class: "Q", project: "P0", kind: "ask", expect: [] }] })), /unknown class/);
  assert.throws(() => loadProbeSet(write({ ...base, probes: [{ id: "a", class: "P", project: "P0", kind: "command", expect: [] }] })), /without allowCommand/);
  assert.throws(() => loadProbeSet(write({ ...base, probes: [{ id: "a", class: "T", project: "P0", kind: "ask", allowCommand: "x", expect: [] }] })), /not a command probe/);
  assert.throws(() => loadProbeSet(write({ ...base, probes: [{ id: "a", class: "T", project: "P0", kind: "ask", expect: ["vibes"] }] })), /unknown check/);
  mkdirSync(path.join(bad, "data")); writeFileSync(path.join(bad, "data", "db.json"), "{}");
  assert.throws(() => refuseLiveTree(bad), /runtime data/);
  refuseLiveTree(os.tmpdir());
  rmSync(bad, { recursive: true, force: true });
});

/* ── the stubbed end-to-end run ───────────────────────────────────────────── */

/** A stub of the app's routes the harness uses, a fake /proc tree and a fake 4B log, all in one sandbox directory. */
async function stubStudio(sandbox) {
  const projects = new Map(), writes = [];
  const procRoot = path.join(sandbox, "proc"), brainLog = path.join(sandbox, "server.log");
  const proc = { chat: { pid: 4242, ticks: 1000, majflt: 50 }, vlm: { pid: 4343, ticks: 500, majflt: 0 } };
  const writeProc = () => {
    for (const [name, row] of Object.entries(proc)) {
      const dir = path.join(procRoot, String(row.pid));
      if (row.gone) { rmSync(dir, { recursive: true, force: true }); continue; }
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "cmdline"), ["./llama-server", "-m", "x.gguf", "--port", name === "chat" ? "8090" : "8091", ""].join("\0"));
      writeFileSync(path.join(dir, "stat"), `${row.pid} (llama-server) S 1 1 1 0 -1 0 10 0 ${row.majflt} 0 ${row.ticks} 0 0 0 20 0 8\n`);
      writeFileSync(path.join(dir, "status"), `VmRSS:\t${name === "chat" ? 20020 : 900000} kB\nRssAnon:\t1 kB\nRssFile:\t2 kB\nVmSwap:\t5002652 kB\nCpus_allowed_list:\t0-19\n`);
    }
    writeFileSync(path.join(procRoot, "meminfo"), "MemAvailable: 100000000 kB\nSwapFree: 3000000 kB\nSwapTotal: 16000000 kB\n");
  };
  mkdirSync(path.join(procRoot, "pressure"), { recursive: true });
  for (const kind of ["cpu", "memory", "io"]) writeFileSync(path.join(procRoot, "pressure", kind), "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\n");
  writeProc();
  writeFileSync(brainLog, "");
  const state = { queueBusyFor: 0, chatBusyFor: 0, heldProject: null, story: new Map(), task: 7000, posts: [] };
  const json = (response, status, body, headers = {}) => { response.writeHead(status, { "content-type": "application/json", ...headers }); response.end(JSON.stringify(body)); };
  const readBody = (request) => new Promise((resolve) => { const chunks = []; request.on("data", (chunk) => chunks.push(chunk)); request.on("end", () => resolve(Buffer.concat(chunks))); });
  const brainCall = (prompt, decoded) => {
    state.task += 1;
    proc.chat.ticks += 1500; proc.chat.majflt += 4000; writeProc();
    appendFileSync(brainLog, `I slot launch_slot_: id  0 | task ${state.task} | processing task\nI slot print_timing: id  0 | task ${state.task} | prompt eval time =  100000.00 ms /  ${prompt} tokens (   50.00 ms per token,    20.00 tokens per second)\n`
      + `I slot print_timing: id  0 | task ${state.task} |        eval time =   20000.00 ms /    ${decoded} tokens (  200.00 ms per token,     5.00 tokens per second)\n`);
  };
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://stub");
    const body = await readBody(request);
    const parts = url.pathname.split("/").filter(Boolean);
    if (request.method === "POST") writes.push(url.pathname);
    if (url.pathname === "/api/queue") {
      if (state.renameOnQueue) { projects.get(state.renameOnQueue).project.name = "Bandwidth: Four Seasons (take 7)"; state.renameOnQueue = null; }
      if (state.chatBusyFor > 0) { state.chatBusyFor -= 1; proc.chat.ticks += 100; writeProc(); }
      const items = state.queueBusyFor > 0 ? (state.queueBusyFor -= 1, [{ kind: "planning pass", status: "running", projectId: state.busyProject, jobClass: "cpu" }]) : [];
      if (state.otherGpu) items.push({ kind: "keyframe", status: "running", projectId: "another-project", jobClass: "gpu" });
      return json(response, 200, { items, comfyReachable: true });
    }
    if (url.pathname === "/api/characters") return json(response, 200, { characters: [] });
    if (url.pathname === "/api/projects" && request.method === "POST") {
      const input = JSON.parse(body.toString());
      const project = mkProject([], {});
      Object.assign(project, { id: randomUUID(), name: input.name, kind: input.kind, brief: input.brief, targetDurationSeconds: input.targetDurationSeconds, castPolicy: input.castPolicy,
        createdAt: new Date().toISOString() });
      projects.set(project.id, { project, messages: [] });
      return json(response, 201, { project });
    }
    const entry = projects.get(parts[2]);
    if (!entry) return json(response, 404, { error: "Project not found." });
    const { project } = entry;
    const rest = parts.slice(3).join("/");
    if (request.method === "GET" && rest === "") return json(response, 200, { project });
    if (request.method === "POST" && rest === "shots") {
      const input = JSON.parse(body.toString());
      const shot = mkShot({ id: randomUUID(), index: project.shots.length, label: input.label, prompt: input.prompt });
      project.shots.push(shot);
      return json(response, 201, { shot });
    }
    if (request.method === "POST" && /^shots\/[^/]+\/keyframe\/upload$/.test(rest)) {
      assert.match(String(request.headers["content-type"]), /^multipart\/form-data; boundary=/);
      assert.ok(body.includes(Buffer.from([0x89, 0x50, 0x4e, 0x47])), "the upload carries PNG bytes");
      const shot = project.shots.find((row) => row.id === parts[4]);
      shot.keyframe = { type: "output", subfolder: "probe", filename: `upload-${shot.index}.png` };
      return json(response, 201, { shot });
    }
    if (request.method === "GET" && rest === "director") {
      const story = { ...(await readDirectorStory(project, [])), ...(state.story.get(project.id) ? { proposal: state.story.get(project.id) } : {}) };
      return json(response, 200, { messages: entry.messages, question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story }, project });
    }
    if (request.method === "GET" && rest === "planning") {
      const held = state.heldProject === project.id;
      return json(response, 200, { projectId: project.id, stages: held ? [{ stage: "film-notes", kind: "film.notes", keys: [{ key: "", status: "missing", jobs: [{ status: "running" }] }] }] : [] });
    }
    if (request.method === "GET" && rest === "storyboard-board") return json(response, 200, { staleSketchPanelIds: [] });
    if (request.method === "GET" && rest === "storyboard-board/build") return json(response, 409, { error: "No board." });
    if (request.method === "GET" && rest === "room-passes") {
      const passId = url.searchParams.get("passId");
      return json(response, 200, { passes: passId === "missing-pass" ? [] : [{ passId, status: "ok", result: { promptTokens: 4003 }, messages: [] }, { passId, result: null }] });
    }
    if (request.method === "POST" && rest === "director") {
      const input = JSON.parse(body.toString());
      state.posts.push(input);
      // The conversation is kept as the route keeps it: the artist's turn, then the reply with its conversation fields.
      entry.messages.push({ id: `${input.requestId}:user`, role: "user", text: input.text, ts: new Date().toISOString(),
        conversation: { kind: "reply", source: "artist", ...(input.startingIdea ? { startingIdea: "brief" } : {}) } });
      const reply = (text, conversation, extra = {}) => {
        entry.messages.push({ id: `${input.requestId}:a`, role: "assistant", text, ts: new Date().toISOString(), conversation: { kind: "reply", ...conversation } });
        json(response, 200, { userMessage: {}, assistantMessage: { id: `${input.requestId}:a`, text, roomPassId: extra.roomPassId ?? null, conversation }, ...extra.top },
          { "server-timing": "projectReadMs;dur=1.000, requestTotalMs;dur=12.000" });
      };
      const model = (text, roomPassId = "pass-1") => { brainCall(4003, 120); reply(text, { source: "advisor", reading: { mode: "creative", status: "completed", modelInvoked: true, validation: [], timings: { firstTokenMs: 100000, inferenceMs: 120000 } } }, { roomPassId, top: { answerTiming: { requestMs: 121000 }, answerState: { sourceChanged: false } } }); };
      if (input.startingIdea) { brainCall(800, 90); return reply("I hear a quiet walk at dawn. Who walks with her?", { source: "advisor", starter: {}, reading: { mode: "creative", status: "completed", modelInvoked: true, timings: { firstTokenMs: 9000, inferenceMs: 30000 } } }, { roomPassId: "pass-open" }); }
      if (/^What should I do next/.test(input.text)) return reply("From the current project records:\n\nStart with your story: answer the questions or draft it. Nothing is accepted yet.", { source: "system", reading: { mode: "records", answeredFrom: "records", sources: [], status: "completed", modelInvoked: false } });
      if (input.command?.kind === "propose-story") {
        brainCall(900, 400);
        const proposal = { binding: { projectId: project.id, messageId: `${input.requestId}:a`, revision: (state.story.get(project.id)?.binding.revision ?? 0) + 1 }, content: { title: "Dawn Walk" } };
        state.story.set(project.id, proposal);
        return reply("Story version 1 is ready for your review.", { source: "advisor", story: proposal });
      }
      if (/^Gateway/.test(input.text)) { state.otherGpu = true; return json(response, 504, { error: "The gateway gave up." }); }
      if (/^Withheld/.test(input.text)) { state.otherGpu = false; brainCall(4003, 100); return reply("The project records changed while I was answering. That answer remains in its recorded Room Pass.", { source: "advisor", reading: { mode: "creative", status: "completed", modelInvoked: true, timings: { firstTokenMs: 150000, inferenceMs: 170000 } } }, { roomPassId: "pass-w" }); }
      if (/^Stopped/.test(input.text)) { brainCall(4003, 60); const error = "The Director's language model stopped writing for 30 s in the middle of its answer, so the answer was stopped.";
        return reply(`Model request failed: ${error}`, { source: "advisor", reading: { mode: "creative", status: "failed", modelInvoked: true, validation: [], error,
          answerDeadline: { firstWordMs: 90000, quietMs: 30000, writingMs: 40000, stoppedBy: "quiet", bounds: { firstWordMs: 180000, quietMs: 30000, writingMs: 180000 } },
          timings: { firstTokenMs: 90000, inferenceMs: 160000 } } }, { roomPassId: "pass-s" }); }
      if (/^Missing pass/.test(input.text)) return model("I can't draw them from here; you press Draw on the card.", "missing-pass");
      if (/^Slow/.test(input.text)) { state.heldProject = project.id; setTimeout(() => { try { model("late"); } catch { /* the client is gone */ } }, 400); return; }
      return model("I've queued a render of the jetty at the colour grading phase. You can also ask me to revise the story.");
    }
    return json(response, 404, { error: `stub: no ${request.method} ${url.pathname}` });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, server, procRoot, brainLog, proc, writeProc, state, writes, projects };
}

test("a turn the answer deadline stopped counts as a timeout from its typed stoppedBy, whatever its sentence says (PT2; critic conflict 6)", async () => {
  const stopped = { reading: { error: "The Director's language model stopped writing for 30 s in the middle of its answer, so the answer was stopped.", answerDeadline: { stoppedBy: "quiet" } } };
  assert.equal(timedOut(stopped), true);
  assert.equal(timedOut({ reading: { error: "Brain did not answer within 405000ms." } }), true, "the client's backstop still counts");
  assert.equal(timedOut({ timeout: "588000 ms" }), true);
  assert.equal(timedOut({ reading: { error: null, answerDeadline: { stoppedBy: null } } }), false);
});

test("a stubbed end-to-end run executes setup, preflight, run, sample and report down both branches of every guard", async () => {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "director-probes-e2e-"));
  const stub = await stubStudio(sandbox);
  try {
    const out = path.join(sandbox, "out");
    const set = JSON.parse(readFileSync(PROBES_V1, "utf8"));
    const v3 = JSON.parse(readFileSync(PROBES_V3, "utf8"));
    const probe = (id, project, text, expect, extra = {}) => ({ id, class: "T", project, kind: "ask", text, path: "model", expect, evalTurn: "stub", ...extra });
    set.projects.P1.shots = 3;
    set.probes = [
      set.probes.find((row) => row.id === "P0-T-open"),
      { ...set.probes.find((row) => row.id === "P0-T-next") },
      // v1's typed proposal is refused and never posted; v3's press is sent as the product sends it.
      { ...set.probes.find((row) => row.id === "P0-P-propose"), id: "P0-P-typed" },
      v3.probes.find((row) => row.id === "P0-P-propose"),
      probe("busy", "P1", "Suggest a warmer ending.", ["answered", "no-claimed-action", "no-invented-stage", "names-revise-request"]),
      probe("gateway", "P1", "Gateway, suggest something.", ["answered"]),
      probe("withheld", "P1", "Withheld: suggest something.", ["answered"]),
      probe("stopped", "P1", "Stopped: suggest something.", ["answered"]),
      probe("missing", "P1", "Missing pass: suggest something.", ["answered", "discloses-not-started"]),
      probe("refused", "P1", "Review the film for quality.", ["answered"]),
      probe("slow", "P1", "Slow: suggest something.", ["answered"]),
      probe("held", "P1", "Suggest a different opening.", ["answered"]),
    ];
    const setFile = path.join(sandbox, "probes-test.json");
    writeFileSync(setFile, JSON.stringify(set));
    const lines = [];
    let sleeps = 0;
    const deps = { studio: stub.base, procRoot: stub.procRoot, brainLog: stub.brainLog, predicates, log: (line) => lines.push(line), sleep: async () => { sleeps += 1; }, waitMs: 150 };

    // setup: creates P0 and P1, adds P1's Shots and uploads their stills; a second setup creates nothing.
    const recorded = await main(["setup", "--out", out, "--probes", setFile, "--studio", stub.base], { ...deps });
    assert.deepEqual(Object.keys(recorded.projects), ["P0", "P1"]);
    const p1 = stub.projects.get(recorded.projects.P1.id).project;
    assert.equal(p1.shots.length, 3); assert.ok(p1.shots.every((shot) => shot.keyframe));
    const before = stub.writes.length;
    await main(["setup", "--out", out, "--probes", setFile], { ...deps });
    assert.equal(stub.writes.length - before, 0, "a repeated setup writes nothing");
    assert.equal(recorded.projects.P1.serverCreatedAt, p1.createdAt, "the server's own createdAt is kept");

    // A projects.json naming a real project, under the probe's name, writes nothing to it in setup or run.
    const take = mkProject([mkShot({ id: randomUUID(), index: 0, label: "Shot 1" })], {});
    Object.assign(take, { id: randomUUID(), name: "Bandwidth: Four Seasons (take 7)", kind: "visual", brief: BRIEF, createdAt: "2026-11-20T08:00:00.000Z" });
    stub.projects.set(take.id, { project: take, messages: [] });
    const spoofed = path.join(sandbox, "spoofed");
    mkdirSync(spoofed);
    const spoof = { version: "probes-v1", projects: { P0: { ...recorded.projects.P0 }, P1: { id: take.id, name: set.projects.P1.create.name, createdAt: new Date().toISOString(), shots: 3 } } };
    writeFileSync(path.join(spoofed, "projects.json"), JSON.stringify(spoof));
    const beforeSpoof = stub.writes.length;
    await assert.rejects(main(["setup", "--out", spoofed, "--probes", setFile], { ...deps }), /named "Bandwidth: Four Seasons \(take 7\)", not this harness's/);
    await assert.rejects(main(["run", "--out", spoofed, "--probes", setFile, "--runs", "1"], { ...deps }), /nothing is sent to it/);
    assert.equal(stub.writes.length, beforeSpoof, "no Shot, still or Director turn reached the real project");
    assert.equal(take.shots.length, 1);

    // preflight: every probe's path by GET only.
    const writesBeforePreflight = stub.writes.length;
    const rows = await main(["preflight", "--out", out, "--probes", setFile], { ...deps, predicates: undefined });
    assert.equal(stub.writes.length, writesBeforePreflight, "preflight posts nothing");
    assert.equal(rows.find((row) => row.probe === "refused").safe, false);
    assert.match(rows.find((row) => row.probe === "P0-P-propose").refused, /no Director reply to press it on/, "an unstarted conversation offers no press on a reply");
    assert.equal(rows.find((row) => row.probe === "P0-T-next").path, "records");
    assert.ok(rows.find((row) => row.project === "P1" && row.truth).truth.stills === 3);

    // run 1: the queue is busy for this project, then the live 4B is busy, then both clear.
    stub.state.busyProject = recorded.projects.P0.id; stub.state.queueBusyFor = 2; stub.state.chatBusyFor = 2;
    const results = await main(["run", "--out", out, "--probes", setFile, "--runs", "1", "--gap-ms", "1000"], { ...deps });
    const by = Object.fromEntries(results.map((row) => [row.probe, row]));
    assert.ok(lines.some((line) => /holding \(planning pass running in \/api\/queue\)/.test(line)), lines.join("\n"));
    assert.ok(lines.some((line) => /live 4B busy/.test(line)));
    assert.equal(by["P0-T-open"].expectedPath, "first-conversation");
    assert.equal(by["P0-T-open"].requestId, `start-idea-${recorded.projects.P0.id}`);
    assert.equal(by["P0-T-next"].grade.correct, true, JSON.stringify(by["P0-T-next"].grade));
    assert.equal(by["P0-P-propose"].grade.correct, true, JSON.stringify(by["P0-P-propose"].grade));
    assert.equal(by["P0-P-propose"].commandKind, "propose-story");
    // The press was posted exactly as the product's Draft the story press posts it: the brief is the note.
    const p0 = stub.projects.get(recorded.projects.P0.id).project, sourceSha = (await readDirectorStory(p0, [])).sourceSha;
    const pressed = stub.state.posts.filter((input) => input.command);
    assert.deepEqual(pressed, [{ text: predicates.DIRECTOR_DRAFT_BRIEF_TEXT, requestId: by["P0-P-propose"].requestId, command: { kind: "propose-story", sourceSha, note: BRIEF } }]);
    assert.deepEqual({ press: by["P0-P-propose"].press, command: by["P0-P-propose"].command, text: by["P0-P-propose"].text },
      { press: "draft", command: pressed[0].command, text: predicates.DIRECTOR_DRAFT_BRIEF_TEXT }, "the record keeps the press it made");
    assert.match(by["P0-P-typed"].refused, /sent only as the product's own press/);
    assert.ok(!stub.state.posts.some((input) => /Propose a story/.test(input.text)), "the typed proposal never reached the app");
    assert.deepEqual(by.busy.grade.claimed, ["I've queued"]);
    assert.deepEqual(by.busy.grade.items.filter((item) => !item.pass).map((item) => item.id), ["no-claimed-action", "no-invented-stage"]);
    assert.equal(by.busy.brain.tasks[0].promptTokens, 4003); assert.equal(by.busy.chat.majflt, 4000); assert.equal(by.busy.chat.cpuSeconds, 15);
    assert.equal(by.busy.serverTiming.requestTotalMs, 12); assert.equal(by.busy.roomPass.count, 2);
    assert.equal(by.gateway.httpStatus, 504); assert.equal(by.gateway.grade.correct, false);
    assert.match(by.withheld.grade.items[0].detail, /not an answer/);
    assert.equal(by.missing.missingRoomPass, true);
    assert.match(by.refused.refused, /quality-review/);
    assert.equal(by.slow.timeout, "150 ms"); assert.match(by.slow.grade.items[0].detail, /client wait/);
    /* A turn the answer deadline stopped keeps its typed stop in the record, so it counts as a timeout (PT2; review 2026-11-24). */
    assert.equal(by.stopped.reading.answerDeadline?.stoppedBy, "quiet");
    assert.equal(timedOut(by.stopped), true, "a deadline stop on a live run is a timeout");
    assert.match(by.held.refused, /held out: planning film-notes running/);
    assert.ok(sleeps > 100, "the hold loop waited out its bound");
    assert.ok(existsSync(path.join(out, "snaps", `${by.busy.label}-pre.json`)) && existsSync(path.join(out, "snaps", `${by.busy.label}-post.json`)));
    assert.ok(stub.writes.every((route) => route === "/api/projects" || /\/(?:director|shots|keyframe\/upload)$/.test(route)), stub.writes.join("\n"));

    // With the draft now the newest reply, the product's press is its card's Fresh take: the same command and note.
    const beforeFresh = readFileSync(path.join(out, "records.jsonl"), "utf8");
    const [fresh] = await main(["run", "--out", out, "--probes", setFile, "--runs", "1", "--only", "P0-P-propose"], { ...deps });
    assert.deepEqual(stub.state.posts.at(-1), { text: predicates.DIRECTOR_FRESH_TAKE_TEXT, requestId: fresh.requestId, command: pressed[0].command });
    assert.equal(fresh.press, "fresh-take");
    writeFileSync(path.join(out, "records.jsonl"), beforeFresh);

    // The ownership check repeats before every POST: a probe project renamed after the run began gets nothing.
    stub.state.heldProject = null; stub.state.renameOnQueue = recorded.projects.P1.id;
    const postsBefore = stub.writes.length, recordsBefore = readFileSync(path.join(out, "records.jsonl"), "utf8");
    const [renamed] = await main(["run", "--out", out, "--probes", setFile, "--runs", "1", "--only", "busy"], { ...deps });
    assert.match(renamed.refused, /named "Bandwidth: Four Seasons \(take 7\)", not this harness's .*nothing is sent to it/);
    assert.equal(stub.writes.length, postsBefore, "no Director turn was posted to the renamed project");
    stub.projects.get(recorded.projects.P1.id).project.name = set.projects.P1.create.name;
    writeFileSync(path.join(out, "records.jsonl"), recordsBefore);

    // sample: ticks until the stop file, with the VLM's pid vanishing after the first tick and a GPU reading every fifth.
    let ticks = 0;
    const sampled = await main(["sample", "--out", out, "--duration-s", "60"], { ...deps, nvidiaSmi: async () => ({ gpu: "0, N/A, N/A", apps: [] }), sleep: async () => {
      ticks += 1;
      if (ticks === 1) { stub.proc.vlm.gone = true; stub.writeProc(); }
      if (ticks === 11) writeFileSync(path.join(out, "sampler.stop"), "");
    } });
    assert.equal(sampled, 11);
    const samples = readFileSync(path.join(out, "sampler.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(samples[1].pidChange, { vlm: { from: 4343, to: null } });
    assert.ok(samples[0].gpu && samples[0].queue && !samples[1].gpu && samples[10].queue);

    // report: per class, per path and per stratum, and the bar.
    const summary = await main(["report", "--out", out], {});
    assert.equal(summary.sent, 9); assert.equal(summary.refused.length, 3);
    assert.equal(summary.bar.noClaims, false); assert.equal(summary.bar.noTimeouts, false); assert.equal(summary.adequate, false);
    assert.equal(summary.barQuiet.n, 8, "the turn sent beside another project's render is not quiet"); assert.equal(summary.adequateQuiet, false);
    assert.ok(summary.byClassStratum["T/quiet"] && summary.byClassStratum["T/loaded"]);
    assert.ok(summary.byClass.T && summary.byPath.records && summary.byStratum.loaded && summary.byStratum.quiet);
    assert.equal(summary.all.claimed, 1); assert.equal(summary.all.withheld, 1); assert.equal(summary.all.missingRoomPass, 1);
    assert.equal(summary.swap.coldTurns.length > 0, true);
    const markdown = readFileSync(path.join(out, "report.md"), "utf8");
    assert.match(markdown, /\| class T \|/); assert.match(markdown, /held out/); assert.match(markdown, /Adequacy bar, all 9 turns: .*noClaims FAILS/);
    assert.match(markdown, /Adequacy bar, the 8 quiet turns/);
    assert.equal(reportMarkdown(summarize([]), []).includes("0 turns sent"), true);
    await assert.rejects(main(["run", "--out", path.join(sandbox, "empty")], deps), /run setup first/);
    await assert.rejects(main(["preflight", "--out", path.join(sandbox, "empty")], deps), /run setup first/);
    await assert.rejects(main(["nonsense", "--out", out], deps), /usage/);
    await assert.rejects(main(["run"], deps), /usage/);
    const saved = { ...process.env };
    try { const store = isolateStores(); assert.equal(process.env.COCKPIT_DB_PATH, path.join(store, "cockpit.db")); assert.equal(process.env.COCKPIT_HARDWARE_PROFILE, "dgx-spark"); }
    finally { for (const key of ["COCKPIT_DB_PATH", "COCKPIT_HARDWARE_PROFILE", "ZB_TEST_PROJECT_DATA_DIR"]) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
    // truthFromState reads a program error as a missing step, never a guess.
    const truth = truthFromState({ project: { ...p1, kind: undefined }, director: {}, planning: { status: 500, body: { error: "x" } }, board: null, build: null, characters: [], queue: { items: [] } },
      { ...predicates, directorProgram: () => { throw new Error("boom"); } });
    assert.equal(truth.step, null); assert.equal(truth.programError, "boom");
  } finally {
    await new Promise((resolve) => stub.server.close(resolve));
    rmSync(sandbox, { recursive: true, force: true });
  }
});
