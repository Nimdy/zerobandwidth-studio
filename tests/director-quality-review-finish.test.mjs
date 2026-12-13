/**
 * THE WHOLE MOVIE IS REVIEWED, AND AN INCOMPLETE REVIEW IS FINISHED (#392). Footage used to be looked at for the first 12
 * Shots only, and a review with a failed pass answered for its movie for good. The fixture is a synthetic 40-Shot Film
 * (Shot words sized like Four Seasons take 7) under the real engine and the real request owner; only the critic, the
 * frames and the receipts are stand-ins. The critic answers from the request it is sent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { mkShot, ref } from "./helpers.mjs";
import * as store from "@/lib/projects/store";
import { cockpitDb } from "@/lib/server/sqlite";

const { createDirectorQualityReviewEngine, sampleDirectorQualityFrames, FOOTAGE_BATCH_SHOTS, readDirectorQualityReviews } = await import("@/lib/qa/director-quality-review-server");
const critic = await import("@/lib/qa/vlm-critic");
const owner = await import("@/lib/director/quality-review-server");
const { recordDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
const { killQueueItem } = await import("@/lib/projects/queue-admin");
const { directorQualityFinishable, directorQualityFinishRequest, directorQualityIncompleteHeadline, directorQualityNotReviewed, directorQualityUnfinished, directorQualityWorkId } = await import("@/lib/director/quality-review-stop");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { refToPath, resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");

const THINGS = ["brass key", "rope bridge", "blue kite", "stone oven", "paper map", "copper bell", "green door", "harbour fire"];
const beat = thing => `The keeper must find the ${thing} and carry it on toward the harbour before the light of the season is gone.`;
const sha = value => createHash("sha256").update(value).digest("hex");
const hang = () => new Promise(() => {});

async function movie(count = 40, { unclipped = [] } = {}) {
  const created = await store.createProject({ name: `Synthetic movie review ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  const at = index => Math.round(index * (count - 1) / (THINGS.length - 1));
  const shots = Array.from({ length: count }, (_, index) => {
    const n = index + 1, clip = ref(`clip-${n}.mp4`), runId = `${created.id}-run-${n}`, thing = THINGS.find((_thing, i) => at(i) === index);
    const still = `${n}. Naturalistic documentary photography. The keeper is small in the frame, with the space around the keeper filling most of the picture. ${thing ? `The keeper holds the ${thing}` : "The keeper stands at the weathered step"}, looking out toward the far gate as dawn light catches the damp earth.`;
    const inputs = [{ role: "composition", origin: { kind: "location", locationId: "harbour" } }, { role: "identity", origin: { kind: "character", characterId: "keeper", view: "source" } }]
      .map((input, i) => ({ ...input, ref: ref(`reference-${i}.png`), sha256: sha(`reference-${i}.png`), byteLength: 100 }));
    const bare = { ...mkShot({ id: `shot-id-${n}`, index: n, label: `Moment ${n}` }), keyframe: null, prompt: still, stillDirection: { version: 1, exactInstruction: still, inputs },
      motionPrompt: `${n}. The keeper walks forward and arrives at the weathered step. Dawn light washes over the straight stone path. The weathered step shows years of wind and rain.` };
    return unclipped.includes(n) ? { ...bare, clip: null, clipRunId: null, clipEdit: null } : { ...bare, clip, clipRunId: runId,
      clipEdit: { version: 1, source: { ref: clip, clipRunId: runId, sha256: sha(clip.filename), byteLength: 100, frameCount: 121, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 0, outFrame: 108, holdFrames: 0, outputFps: 24 } };
  });
  const f = { id: created.id, shots, treatment: THINGS.map(beat).join(" "), calls: [], order: [], reserved: 0, waiting: 0, heldFrames: 0, mostHeld: 0, fail: () => null, sampleFails: () => null, imageFails: () => false, work: () => null, clock: 0 };
  const receipts = new Map(shots.filter(shot => shot.clip).map(shot => [shot.clipRunId, { status: "available", runId: shot.clipRunId, run: { id: shot.clipRunId, projectId: created.id, shotId: shot.id, status: "succeeded" }, evidenceEpoch: "epoch",
    links: { intent: { latestEvent: { payload: { runEvidence: { currentInputs: { bindings: { prompt: shot.motionPrompt } } } } } }, "declared-bindings": { latestEvent: null } }, artifacts: { inputs: [], outputs: [{ identity: { sha256: sha(shot.clip.filename) } }] }, history: [] }]));
  f.receipts = receipts;
  const number = shotId => Number(shotId.slice("shot-id-".length));
  /** What a critic call is about: "shot-7", "cut-7-8", "coverage 1 to 8", "requirements". */
  const about = input => input.kind === "shot" || input.kind === "cut" ? `${input.kind}-${input.shotIds.map(number).join("-")}`
    : input.kind === "requirements" ? "requirements" : input.authored ? input.authored.depicts.length ? `coverage ${number(input.shotIds[0])} to ${number(input.shotIds.at(-1))}` : "coverage order" : `coverage of the whole plan: ${input.requirements.map(row => row.feature)}`;
  const engine = createDirectorQualityReviewEngine({
    getProject: async id => ({ ...await store.getProjectReadOnly(id), treatment: f.treatment, shots: structuredClone(f.shots), timelineEditMode: { version: 1, fps: 24 } }),
    planning: async () => [], now: () => new Date(Date.UTC(2026, 11, 4) + f.clock++ * 1000).toISOString(),
    identify: async file => ({ sha256: sha(file.filename), byteLength: 100 }), receipt: runId => structuredClone(receipts.get(runId)),
    append: input => {
      const history = receipts.get(input.runId).history;
      assert.ok(!history.some(event => event.eventKey === input.eventKey), "an event is appended once, never rewritten");
      history.push(structuredClone(input)); return { inserted: true, event: input };
    },
    sample: async (projectId, shot) => {
      assert.equal(f.reserved, 0, "frames are cut without holding the shared reservation");
      const error = f.sampleFails(shot.number); if (error) throw error;
      f.order.push(`frames-${shot.number}`); f.heldFrames += 5; f.mostHeld = Math.max(f.mostHeld, f.heldFrames);
      return [0, 12, 24, 54, 107].map((index, i) => ({ id: `${shot.shotId}-frame-${index}`, projectId, shotId: shot.shotId, runId: shot.runId, artifactSha256: shot.artifactSha256, sourceFrame: index, sourceSeconds: index / 24,
        movieSeconds: shot.movieStartSeconds + index / 24, ref: ref(`${shot.shotId}-frame-${index}.png`), sha256: sha(`${shot.shotId}-${index}`), byteLength: 100, width: 1920, height: 1088, purpose: i === 0 ? "start" : i === 4 ? "end" : "sample" }));
    },
    image: async source => { if (f.imageFails(source.id)) throw new Error("the file could not be opened"); return { id: source.id, bytes: new Uint8Array([1, 2, 3]), width: 448, height: 254 }; },
    ready: async () => ({ ok: true }),
    reserve: async (_owner, action) => { assert.equal(f.reserved, 0, "one pass at a time holds the reservation"); f.reserved++; try { return await action(); } finally { f.reserved--; } },
    pass: async input => {
      const what = about(input); f.calls.push({ ...input, what }); f.order.push(what);
      const error = f.fail(what); if (error) { if (error instanceof Error) throw error; await error; }
      if (input.kind === "shot") f.heldFrames -= 5;
      let value = { requirements: [], findings: [] };
      if (input.kind === "requirements") value.requirements = THINGS.filter(thing => input.sources[0].text.includes(beat(thing))).map(thing => ({ sourceId: input.sources[0].id, quote: beat(thing), feature: `Show the ${thing}`, category: "story-beat", shotIds: [] }));
      else if (input.authored?.depicts.length) {
        const request = JSON.parse(input.text);
        value = { requirements: [], depicts: Object.fromEntries(request.shots.map(shot => [shot.shot, request.requirements.filter(r => shot.still.includes(r.asks.slice("Show the ".length))).map(r => r.ref)])), findings: [] };
      } else if (what === "shot-3") value.findings = [{ requirementIds: [input.requirements[0].id], classification: "rendering-defect", observed: "A second keeper stands behind the step.", confidence: "high", evidenceFrameIds: [input.frames[0].id], limitations: ["Five samples."], correction: { kind: "still", proposalOnly: true, text: "Show one keeper." } }];
      const rawResponse = JSON.stringify(value);
      return { value: critic.parseDirectorQualityVlmResponse(rawResponse, input), rawResponse, durationMs: 1, model: "synthetic-critic", estimatedInputTokens: 1 };
    },
  });
  f.deps = { prepare: engine.prepare, execute: engine.execute, wake: async () => {}, otherWork: () => f.work() };
  /** One press: the artist asks, and the worker runs until nothing is pending. Returns what the critic was asked. */
  f.ask = async (extra = {}) => {
    const before = f.calls.length;
    const asked = await owner.requestDirectorQualityReview(f.id, { requestId: randomUUID(), scope: "movie", userMessageId: "artist-turn", finish: true, ...extra }, f.deps);
    for (let i = 0; i < 400 && owner.hasPendingDirectorQualityReview(); i++) await owner.runNextDirectorQualityReview(f.deps);
    return { asked, calls: f.calls.slice(before).map(call => call.what) };
  };
  f.read = () => owner.readDirectorQualityReview(f.id, { prepare: engine.prepare });
  f.records = () => cockpitDb().prepare("SELECT id, action_json FROM director_ledger WHERE kind = 'project-quality-review' AND project_id = ? ORDER BY created_at, rowid").all(f.id).map(row => ({ ...row }));
  return f;
}
const cuts = count => Array.from({ length: count - 1 }, (_, i) => `cut-${i + 1}-${i + 2}`);
const timeout = () => new Error("The operation was aborted due to timeout");
const gone = () => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });

test("a 40-Shot movie: every Shot and every cut is looked at, a bounded batch at a time, and the review ends complete", async t => {
  const f = await movie(40), { calls } = await f.ask(), reading = await f.read(), { report } = reading;
  assert.equal(reading.status, "complete"); assert.equal(directorQualityIncompleteHeadline(report), null); assert.equal(directorQualityUnfinished(reading), false);
  assert.deepEqual(calls.filter(what => what.startsWith("shot-")), Array.from({ length: 40 }, (_, i) => `shot-${i + 1}`));
  assert.deepEqual(calls.filter(what => what.startsWith("cut-")), cuts(40), "with the cut from the last Shot of a batch to the first of the next");
  for (const call of f.calls.filter(row => row.kind === "cut")) {
    const [left, right] = call.frames;
    assert.equal(left.sourceFrame, 107); assert.equal(right.sourceFrame, 0); assert.deepEqual([left.shotId, right.shotId], call.shotIds, "each cut is looked at from both sides");
  }
  // Bounded: one batch's frames at most are cut and not yet looked at, and no batch starts before the one before it ended.
  assert.equal(f.mostHeld, 60, "12 Shots of 5 frames"); assert.equal(FOOTAGE_BATCH_SHOTS, 12);
  for (let first = FOOTAGE_BATCH_SHOTS + 1; first <= 40; first += FOOTAGE_BATCH_SHOTS) {
    const start = f.order.indexOf(`frames-${first}`);
    assert.ok(f.order.indexOf(`shot-${first - 1}`) < start && f.order.indexOf(`cut-${first - 2}-${first - 1}`) < start, `Shot ${first}'s batch waits for the one before`);
  }
  // Every request fits the critic's 8,192-token context, its 1,800-token answer included.
  let largest = { tokens: 0 };
  for (const call of f.calls) {
    assert.ok(call.images.length <= 8);
    const bytes = Buffer.byteLength(call.text), budget = call.authored ? critic.directorQualityAuthoredTextBudget(call.authored) : critic.directorQualityVlmTextBudget(call.kind, call.images);
    assert.ok(bytes <= budget, call.what);
    const tokens = 8192 - Math.floor((budget - bytes) / (call.authored ? 3 : 2)); // what the request is budgeted at, answer and reserve included
    if (tokens > largest.tokens) largest = { tokens, what: call.what };
  }
  assert.equal(report.frames.length, 200); assert.ok(report.passes.every(pass => pass.status === "complete"));
  t.diagnostic(`40 Shots: ${calls.length} passes; ${f.mostHeld} frames held at most; largest request ${largest.what}, budgeted at ${largest.tokens} of 8192 tokens; the record is ${JSON.stringify(report).length} bytes`);
});

test("finishing asks only what was missing, keeps the findings and what the artist said about them, and adds a record", async () => {
  const f = await movie(40);
  f.fail = what => what === "shot-20" ? timeout() : null;
  f.sampleFails = number => number === 30 ? new Error("ffmpeg failed") : null;
  const first = await f.ask(), incomplete = await f.read(), [before] = f.records();
  assert.equal(incomplete.status, "inconclusive"); assert.ok(directorQualityFinishable(incomplete.report));
  assert.deepEqual(directorQualityNotReviewed(incomplete.report).map(row => row.what), ["the footage of Shot 30", "the footage of Shot 20"]);
  assert.match(directorQualityIncompleteHeadline(incomplete.report), /^This review is incomplete\. Not reviewed: the footage of Shot 30; the footage of Shot 20\./);
  assert.match(owner.qualityReviewText(incomplete), /Asking again reads only those parts/);
  const [defect] = incomplete.report.findings;
  const feedback = recordDirectorQualityFeedback({ requestId: randomUUID(), projectId: f.id, sourceSha: incomplete.sourceSha, reportRequestId: incomplete.report.requestId, findingId: defect.id, meaning: "expected", note: "She has a twin.", actor: "human" });

  // Nothing but a press finishes it: not the export hook, not a review a take proposal asks for, not the worker.
  const hook = await owner.requestDirectorQualityReview(f.id, { requestId: `export-${randomUUID()}`, scope: "movie", oncePerSource: true }, f.deps);
  assert.equal(hook.report.requestId, incomplete.report.requestId);
  assert.equal((await f.ask({ finish: false })).calls.length, 0);

  f.fail = () => null; f.sampleFails = () => null;
  const second = await f.ask(), finished = await f.read();
  assert.equal(second.asked.status, "queued");
  assert.deepEqual(second.calls, ["shot-20", "shot-30", "cut-29-30", "cut-30-31"], "nothing that answered is asked again");
  assert.equal(finished.status, "complete"); assert.equal(directorQualityUnfinished(finished), false);
  assert.equal(finished.report.passes.length, first.calls.length + 3);
  assert.deepEqual(finished.report.findings, incomplete.report.findings);
  assert.deepEqual(finished.feedback.assessments.map(row => [row.findingId, row.disposition, row.feedbackIds]), [[defect.id, "expected", [feedback.id]]], "a finding the artist assessed is still assessed");
  assert.throws(() => recordDirectorQualityFeedback({ requestId: randomUUID(), projectId: f.id, sourceSha: finished.sourceSha, reportRequestId: finished.report.requestId, findingId: defect.id, meaning: "correct-action", note: "Fix it.", actor: "human" }), /supersede/);

  // The earlier record and its receipt events are as they were; the new ones stand beside them.
  const records = f.records();
  assert.equal(records.length, 2); assert.deepEqual(records[0], before);
  assert.deepEqual(finished.report.continues, [{ reportId: before.id, reportSha256: sha(before.action_json), requestId: incomplete.report.requestId, completedAt: incomplete.report.completedAt }]);
  const onRun = n => readDirectorQualityReviews(`${f.id}-run-${n}`, runId => f.receipts.get(runId)).map(review => review.requestId);
  assert.deepEqual(onRun(20), [incomplete.report.requestId, finished.report.requestId]);
  assert.deepEqual(onRun(1), [incomplete.report.requestId], "a Run this review did not look at keeps the record that did");

  // Complete, so asking again returns it.
  const again = await f.ask();
  assert.deepEqual(again.calls, []); assert.equal(again.asked.report.requestId, finished.report.requestId, "readers get the newest record");
  assert.equal(f.records().length, 2);
});

test("each press is one attempt: a part that fails again stays missing, and nothing retries it", async () => {
  const f = await movie(6);
  f.fail = what => what === "shot-4" ? timeout() : null;
  await f.ask();
  for (let press = 0; press < 2; press++) {
    assert.deepEqual((await f.ask()).calls, ["shot-4"]);
    const reading = await f.read();
    assert.notEqual(reading.status, "complete"); assert.match(directorQualityIncompleteHeadline(reading.report), /the footage of Shot 4/);
    assert.match(directorQualityNotReviewed(reading.report)[0].reason, /timeout/, "the artist sees why");
    assert.equal((await owner.runNextDirectorQualityReview(f.deps)).worked, false);
  }
  assert.equal(f.records().length, 3);
  f.fail = () => null;
  assert.deepEqual((await f.ask()).calls, ["shot-4"]); assert.equal((await f.read()).status, "complete");
});

test("two presses before the first is read are one attempt", async () => {
  const f = await movie(4);
  f.fail = what => what === "shot-2" ? timeout() : null;
  await f.ask();
  await owner.requestDirectorQualityReview(f.id, { requestId: randomUUID(), scope: "movie", userMessageId: "one", finish: true }, f.deps);
  assert.deepEqual((await f.ask()).calls, ["shot-2"]);
  assert.equal(f.records().length, 2);
});

test("what rests on a part that was missing is worked out again when that part is read", async () => {
  const f = await movie(40);
  f.shots[17] = { ...f.shots[17], stillDirection: { ...f.shots[17].stillDirection, exactInstruction: f.shots[17].stillDirection.exactInstruction.replace(/holds the \w+ \w+/, "stands") } };
  f.fail = what => /^coverage 8 to/.test(what) ? timeout() : null;
  const first = await f.ask(), incomplete = (await f.read()).report, part = first.calls.find(what => /^coverage 8 to/.test(what));
  assert.ok(part); assert.equal(incomplete.authoredCoverage.complete, false); assert.ok(incomplete.authoredCoverage.requirements.every(row => row.shotIds === null));
  assert.equal(first.calls.includes("coverage order"), false, "the order of the whole plan is not judged from part of it");
  f.fail = () => null;
  assert.deepEqual((await f.ask()).calls, [part, "coverage order"], "the part, and the pass that rests on every part");
  const finished = (await f.read()).report;
  assert.equal(finished.authoredCoverage.complete, true); assert.ok(finished.authoredCoverage.requirements.every(row => row.shotIds));
});

test("a requirement read only now is put to the whole plan again; the footage answers are kept", async () => {
  const f = await movie(40);
  f.fail = what => what === "requirements" ? timeout() : null;
  await f.ask();
  assert.equal(directorQualityUnfinished(await f.read()), true);
  f.fail = () => null;
  const { calls } = await f.ask();
  assert.equal(calls[0], "requirements"); assert.ok(calls.slice(1).every(what => what.startsWith("coverage")), calls.join()); assert.ok(calls.length > 5);
  assert.equal((await f.read()).status, "complete");
});

test("the reader goes away: what it answered is kept, and finishing goes on from there", async () => {
  const f = await movie(16);
  f.fail = what => what === "cut-12-13" || what === "shot-14" ? gone() : null;
  const first = await f.ask(), stopped = await f.read();
  assert.equal(stopped.report.stopped.reason, "reader-unreachable"); assert.ok(directorQualityUnfinished(stopped)); assert.equal(f.records().length, 0);
  assert.deepEqual(directorQualityNotReviewed(stopped.report).map(row => row.what), ["the footage of Shots 15 to 16", "the footage of Shot 14"]);
  f.fail = () => null;
  const second = await f.ask();
  assert.equal(new Set([...first.calls, ...second.calls]).size, first.calls.length + second.calls.length - 1, "only the pass it died in is asked twice");
  assert.equal((await f.read()).status, "complete");
});

test("the artist stops a review, and stops one that was finishing; each time what was answered is kept", async () => {
  const f = await movie(16), workId = requestId => directorQualityWorkId({ projectId: f.id, requestId });
  let stopAt = "shot-5", running = null;
  f.fail = what => { if (what === stopAt) running = killQueueItem({ jobId: workId(f.requestId) }); return running ? running.then(() => { running = null; }) : null; };
  const press = async () => { f.requestId = randomUUID(); return f.ask({ requestId: f.requestId }); };
  const first = await press(), stopped = await f.read();
  assert.equal(first.calls.at(-1), "shot-5", "the part being read is finished, and nothing after it is asked");
  assert.equal(stopped.report.stopped.reason, "cancelled"); assert.equal(stopped.phase, "Stopped by you; no creative changes");
  assert.match((await readDirectorMessages(f.id)).at(-1).text, /^You stopped this review before pass \d+ of \d+ and \d+ passes were not run\. It is not a verdict on the movie\./);
  assert.equal(stopped.report.findings.length, 1, "what it found is shown"); assert.equal(f.records().length, 0);

  stopAt = "shot-9";
  const second = await press();
  assert.equal(second.calls[0], "shot-6"); assert.equal(second.calls.at(-1), "shot-9"); assert.equal((await f.read()).report.findings.length, 1);
  stopAt = null;
  const third = await press(), done = await f.read();
  assert.equal(new Set([...first.calls, ...second.calls, ...third.calls]).size, first.calls.length + second.calls.length + third.calls.length, "no pass is asked twice");
  assert.equal(done.status, "complete");
  assert.equal((await killQueueItem({ jobId: workId(f.requestId) })).killed, false, "a review that has ended cannot be stopped");
  assert.equal((await killQueueItem({ jobId: "quality-review:nobody:nothing" })).killed, false);
});

test("stopping a review that still waits says so at once and asks the critic nothing", async () => {
  const f = await movie(4), requestId = randomUUID();
  await owner.requestDirectorQualityReview(f.id, { requestId, scope: "movie", userMessageId: "artist-turn" }, f.deps);
  const mark = owner.readDirectorQualityReviewWatermark(f.id);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await killQueueItem({ jobId: directorQualityWorkId({ projectId: f.id, requestId }) })).killed, true);
  assert.notEqual(owner.readDirectorQualityReviewWatermark(f.id), mark, "the page's poll sees it");
  assert.equal((await f.read()).phase, "Stopping after the part it is reading now");
  await owner.runNextDirectorQualityReview(f.deps);
  assert.equal(f.calls.length, 0); assert.equal((await f.read()).report.stopped.notRun, 9);
});

test("a restart in the middle of a pass: the review ends without that answer, and finishing asks for it", async () => {
  const f = await movie(8);
  f.fail = what => what === "shot-5" ? hang() : null;
  await owner.requestDirectorQualityReview(f.id, { requestId: randomUUID(), scope: "movie", userMessageId: "artist-turn" }, f.deps);
  void owner.runNextDirectorQualityReview(f.deps); // the process this models never comes back
  for (let i = 0; i < 500 && f.calls.at(-1)?.what !== "shot-5"; i++) await new Promise(resolve => setImmediate(resolve));
  f.reserved = 0; f.fail = () => null;
  const before = f.calls.length;
  await owner.runNextDirectorQualityReview(f.deps);
  const after = f.calls.slice(before).map(call => call.what), reading = await f.read();
  assert.equal(after[0], "shot-6"); assert.equal(after.includes("shot-5"), false, "an answer that may have been given is not asked for again by itself");
  assert.notEqual(reading.status, "complete"); assert.match(directorQualityIncompleteHeadline(reading.report), /the footage of Shot 5/);
  assert.deepEqual((await f.ask()).calls, ["shot-5"]); assert.equal((await f.read()).status, "complete");
});

test("a changed movie is reviewed from the start, and its earlier review is not continued", async () => {
  const f = await movie(5);
  f.fail = what => what === "shot-2" ? timeout() : null;
  const first = await f.ask(); f.fail = () => null;
  f.treatment += " The keeper rests.";
  const second = await f.ask(), reading = await f.read();
  assert.deepEqual(second.calls, first.calls); assert.equal(reading.status, "complete"); assert.equal(reading.report.continues, undefined); assert.equal(f.records().length, 2);
});

test("a part that can never be read is not offered again, and asking returns the record that says so", async () => {
  const f = await movie(6, { unclipped: [2, 3, 5] });
  await f.ask();
  const reading = await f.read();
  assert.deepEqual(directorQualityNotReviewed(reading.report).map(row => [row.what, row.retry]), [["the footage of Shots 2 to 3 and 5", false]]);
  assert.equal(directorQualityUnfinished(reading), true); assert.equal(directorQualityFinishable(reading.report), false);
  assert.match(owner.qualityReviewText(reading), /the film itself would have to change first/);
  const again = await f.ask();
  assert.deepEqual(again.calls, []); assert.equal(again.asked.report.requestId, reading.report.requestId); assert.equal(f.records().length, 1);
});

test("a record stored before this one, of the first 12 Shots only, still reads and is finished from Shot 13", async () => {
  const f = await movie(40);
  await f.ask();
  const [row] = f.records(), whole = JSON.parse(row.action_json), early = pass => !/^(?:shot|cut)-/.test(pass.id) || pass.id.match(/\d+/g).every(n => Number(n) <= 12);
  const { continues: _none, ...stored } = { ...whole, status: "inconclusive", passes: whole.passes.filter(early), frames: whole.frames.slice(0, 60),
    notReviewed: [{ area: "footage", what: "the footage of the last 28 Shots", reason: "One review looks at the first 12 Shots." }] };
  cockpitDb().prepare("DELETE FROM director_ledger WHERE project_id = ?").run(f.id);
  for (const receipt of f.receipts.values()) receipt.history = [];
  cockpitDb().prepare("INSERT INTO director_ledger (id, kind, project_id, title, evidence_json, action_json, status, created_at, updated_at) VALUES (?, 'project-quality-review', ?, 'stored', '[]', ?, 'inconclusive', ?, ?)")
    .run(row.id, f.id, JSON.stringify(stored), stored.completedAt, stored.completedAt);
  const returned = await owner.requestDirectorQualityReview(f.id, { requestId: randomUUID(), scope: "movie", oncePerSource: true }, f.deps);
  assert.match(directorQualityIncompleteHeadline(returned.report), /the footage of the last 28 Shots/);
  const { calls } = await f.ask();
  assert.equal(calls.length, 56); assert.ok(calls.includes("cut-12-13")); assert.ok(calls.every(what => /^(?:shot|cut)-/.test(what)));
  assert.equal((await f.read()).status, "complete"); assert.equal(f.records().length, 2);
});

test("other work of the same worker goes between passes, and the review still ends", async () => {
  const f = await movie(4);
  f.work = () => "Waiting for a shorter reading to finish first";
  await owner.requestDirectorQualityReview(f.id, { requestId: randomUUID(), scope: "movie", userMessageId: "artist-turn" }, f.deps);
  assert.deepEqual(await owner.runNextDirectorQualityReview(f.deps), { worked: false, deferred: true, pending: true });
  assert.equal(f.calls.length, 1, "one pass, then the other work");
  const waiting = await f.read();
  assert.equal(waiting.status, "queued"); assert.equal(waiting.phase, "Waiting for a shorter reading to finish first");
  for (let i = 0; i < 40 && owner.hasPendingDirectorQualityReview(); i++) await owner.runNextDirectorQualityReview(f.deps);
  assert.equal((await f.read()).status, "complete"); assert.equal(new Set(f.calls.map(call => call.what)).size, f.calls.length, "waiting repeats no pass");
});

test("the words behind \"Finish this review\" are the same read-only request the artist can type", async () => {
  const { typedDirectorQualityReviewCommand } = await import("@/lib/director/quality-review-intent");
  for (const scope of ["movie", "coverage"]) assert.deepEqual(typedDirectorQualityReviewCommand(directorQualityFinishRequest(scope)), { kind: "review-project-quality", scope });
});

test("a Shot whose pictures could not all be shown was not looked at: its pass fails, and finishing shows them", async () => {
  const f = await movie(4);
  f.imageFails = id => id === "shot-id-2-frame-24";
  const first = await f.ask(), reading = await f.read();
  assert.equal(first.calls.includes("shot-2"), false, "the critic is not asked about part of the evidence");
  assert.match(directorQualityIncompleteHeadline(reading.report), /the footage of Shot 2\./);
  f.imageFails = () => false;
  assert.deepEqual((await f.ask()).calls, ["shot-2"]); assert.equal((await f.read()).status, "complete");
});

test("a Shot's evidence frames are cut once for a movie: a review that waits or is finished later reads the same files", async () => {
  const clip = { filename: `evidence-${randomUUID()}.mp4`, subfolder: "quality-clips", type: "output" }, sourceSha = sha("one movie");
  await mkdir(path.dirname(refToPath(clip)), { recursive: true });
  await promisify(execFile)(await resolveFfmpeg(), ["-nostdin", "-n", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:r=24", "-frames:v", "72", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", refToPath(clip)]);
  const shot = { shotId: "shot-a", runId: "run-a", clip, artifactSha256: sha("clip"), fps: 24, inFrame: 0, outFrame: 60, movieStartSeconds: 2 };
  const first = await sampleDirectorQualityFrames("project-a", shot, sourceSha), folder = path.dirname(refToPath(first[0].ref)), files = await readdir(folder), cut = (await stat(refToPath(first[0].ref))).mtimeMs;
  assert.deepEqual(first.map(frame => frame.sourceFrame), [0, 12, 24, 30, 59]); assert.equal(files.length, 5, "no partial file is left");
  assert.deepEqual(await sampleDirectorQualityFrames("project-a", shot, sourceSha), first);
  assert.equal((await stat(refToPath(first[0].ref))).mtimeMs, cut, "evidence an earlier record links is never written over");
});
