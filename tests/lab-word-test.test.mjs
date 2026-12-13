/**
 * THE WORD TEST'S WORDS, READINGS AND COMPARISON (issue #241, Tier 2), with the picture reader stubbed at its seam. The ladder half (planning, the compiled-graph check, the runner) is in
 * tests/lab-ladder-runner.test.mjs. What is held:
 *  - an arm's words are the take's with the phrase taken out and nothing else, and words that differ in more are
 *    refused (break: make labWordArmWordsRefusal return null, and the rewording and added-character cases fail);
 *  - cells are paired by the seed each Run's receipt bound, not the seed the ladder asked for (break: pair on
 *    requestedSeed in labWordTestComparison, and the retaken-cell case fails);
 *  - a cell is read by the picture reader with the exact instruction and recorded in lab_text_runs; it records no face
 *    count (face_census.py went with InsightFace, 2026-12-06); a reader that fails is recorded failed and read again;
 *  - a cell already read is not read again; a cell re-rendered is a new Run and is read anew;
 *  - GET and POST /api/word-test/[ladderId] read and start, refuse a ladder that is not a Word test, and admit nothing.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const plan = await import("@/lib/lab/lab-ladder-plan");
const wordTest = await import("@/lib/lab/lab-word-test");
const reading = await import("@/lib/projects/word-test-reading-server");
const store = await import("@/lib/lab/lab-word-readings-store");
const ladderStore = await import("@/lib/lab/lab-ladder-store");
const { listLabTextRuns } = await import("@/lib/lab/lab-text-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const route = await import("@/app/api/word-test/[ladderId]/route");

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

const sha = (n) => String(n).repeat(64).slice(0, 64);
const WORDS = "She kneels by the frozen stream, her reflection in the ice. A tripod stands in the snow.";

test("an arm's words are the take's with the phrase taken out, and words that differ in more are refused", () => {
  const taken = plan.labWordArmPrompt(WORDS, "her reflection");
  assert.deepEqual(taken, { prompt: "She kneels by the frozen stream, in the ice. A tripod stands in the snow.", removed: 1 });
  assert.equal(plan.labWordArmWordsRefusal(WORDS, taken.prompt, "her reflection"), null);
  assert.deepEqual(plan.labWordArmPrompt("Seen from behind, she walks.", "seen from behind"), { prompt: ", she walks.", removed: 1 }, "case aside; with no space beside it, only the phrase goes");
  assert.deepEqual(plan.labWordArmPrompt("the post by the post", "the post"), { prompt: "by", removed: 2 }, "every place it stands, each with one space beside it");
  assert.match(plan.labWordArmPrompt(WORDS, "tripods").refusal, /not in the take's words as whole words/);
  assert.match(plan.labWordArmPrompt("bird's-eye view", "eye").refusal, /not in the take's words/, "part of a hyphenated word is not a phrase");
  /* Words that differ in more than the phrase, however they were made. */
  assert.match(plan.labWordArmWordsRefusal(WORDS, "She kneels by the stream, in the ice. A tripod stands in the snow.", "her reflection"), /differ from the take's in more than "her reflection"/, "a second word taken out");
  assert.match(plan.labWordArmWordsRefusal(WORDS, "She kneels by the frozen stream, in the ice. A camera stands in the snow.", "her reflection"), /differ from the take's in more than/, "a word changed");
  assert.match(plan.labWordArmWordsRefusal(WORDS, "She kneels by the frozen stream; in the ice. A tripod stands in the snow.", "her reflection"), /characters the take's do not/, "punctuation changed");
  assert.match(plan.labWordArmWordsRefusal(WORDS, WORDS, "her reflection"), /still in the words|more than/, "nothing taken out");
  assert.match(plan.labWordArmWordsRefusal(WORDS, WORDS, "a camera"), /not among the take's words/);
  assert.ok(plan.isLabWordTest({ arms: [{ knob: "control" }, { knob: "prompt" }] }));
  assert.ok(!plan.isLabWordTest({ arms: [{ knob: "control" }, { knob: "slot:saveCrf" }] }));
});

test("the reader's answer is read one thing per line, and a listed thing is compared case, articles and a plain plural aside", () => {
  assert.deepEqual(wordTest.labWordObjectsFromAnswer("- A woman\n- person\n1. Two tripods\n* the frozen stream.\nperson\nThe picture shows a woman standing by a stream. She is alone.\n\nsnow"), [
    { name: "frozen stream", count: 1 }, { name: "person", count: 2 }, { name: "snow", count: 1 }, { name: "tripod", count: 1 }, { name: "woman", count: 1 },
  ]);
  assert.equal(wordTest.labWordObjectKey("Benches"), "benche", "a naive plural, the same on both sides of a comparison");
  assert.equal(wordTest.labWordObjectKey("the grass"), "grass");
  assert.equal(wordTest.labWordObjectKey("Ivy-covered bus"), "ivy-covered bus");
});

const SPEC = {
  arms: [
    { index: 0, knob: "control", value: null, label: "Control (the base, unchanged)" },
    { index: 1, knob: "prompt", value: "her reflection", label: "Without \"her reflection\"", prompt: "She kneels by the frozen stream, in the ice." },
  ],
};
const read = (runId, objects, faces) => ({ ladderId: "l", runId, instructionSha256: sha(1), outputSha256: sha(2), status: "read", objects: objects.map((name) => ({ name, count: name === "person" ? 2 : 1 })), faces, frames: [0], textRunId: null, error: null, createdAt: "2026-11-21T00:00:00.000Z" });

test("cells are paired by the seed each Run's receipt bound, never the seed the ladder asked for", () => {
  const cells = [
    { ordinal: 0, arm: 0, requestedSeed: 808, runId: "c808", status: "succeeded", receiptSeed: 808 },
    { ordinal: 1, arm: 0, requestedSeed: 99, runId: "c99", status: "succeeded", receiptSeed: 555 },
    { ordinal: 2, arm: 1, requestedSeed: 808, runId: "a808", status: "succeeded", receiptSeed: 808 },
    { ordinal: 3, arm: 1, requestedSeed: 99, runId: "a99", status: "succeeded", receiptSeed: 99 },
  ];
  const readings = [
    read("c808", ["woman", "frozen stream", "person", "tripod"], [2]),
    read("c99", ["woman", "person"], [2]),
    read("a808", ["woman", "frozen stream", "person"], [1]),
    read("a99", ["woman"], [1]),
  ];
  const result = wordTest.labWordTestComparison(SPEC, cells, readings);
  const [phrase] = result.phrases;
  assert.deepEqual(phrase.pairs.map((pair) => [pair.seed, pair.control.runId, pair.arm.runId]), [[808, "c808", "a808"]], "the control asked for 99 rendered at 555, so nothing is paired at 99");
  assert.deepEqual(phrase.unpaired, [{ ordinal: 3, runId: "a99", why: "no control rendered at seed 99, the seed its receipt bound" }]);
  assert.deepEqual(result.seedChanges, [{ ordinal: 1, runId: "c99", requestedSeed: 99, receiptSeed: 555 }]);
  const [pair] = phrase.pairs;
  assert.deepEqual([pair.onlyWithPhrase, pair.onlyWithout, pair.facesChange, pair.peopleChange], [["tripod"], [], -1, 0]);
  assert.deepEqual(phrase.onEverySeed, [], "one read seed says nothing about every seed");
  assert.deepEqual([result.finished, result.read], [4, 4]);

  /* Both seeds paired and read: what appears only with the phrase at both is what holds. */
  const both = wordTest.labWordTestComparison(SPEC, cells.map((cell) => ({ ...cell, receiptSeed: cell.requestedSeed })), [
    read("c808", ["woman", "person", "tripod", "second woman"], [2]), read("a808", ["woman"], [1]),
    read("c99", ["woman", "person", "tripod"], [2]), read("a99", ["woman", "lamp"], [1]),
  ]);
  assert.deepEqual(both.phrases[0].pairs.map((entry) => entry.seed), [99, 808]);
  assert.deepEqual(both.phrases[0].onEverySeed, ["person", "tripod"]);
  assert.deepEqual(both.phrases[0].pairs[0].onlyWithout, ["lamp"]);
  /* A receipt that cannot be read, and a cell not rendered, pair with nothing and say why. */
  const gaps = wordTest.labWordTestComparison(SPEC, [cells[0], { ...cells[2], receiptSeed: null }, { ...cells[3], runId: null, status: null }], []);
  assert.deepEqual(gaps.phrases[0].unpaired.map((entry) => entry.why), ["its receipt's seed could not be read", "not rendered yet"]);
  assert.equal(gaps.phrases[0].pairs.length, 0);
});

/* ---------------------------------------------------------------------------------------- the reading, stubbed */

function viewOf(ladderId, spec, runs) {
  return {
    ladder: { ladderId, name: "Word test", state: "completed", spec: { bases: [{ index: 0, runId: "base", seed: 808, label: "She kneels" }], ...spec, cells: [] } },
    done: runs.length,
    cells: runs.map((run, ordinal) => ({
      ordinal, base: 0, arm: run.arm, seed: run.seed, attempts: [],
      run: run.runId ? { runId: run.runId, status: run.status ?? "succeeded", lastError: null, output: run.output === undefined ? { ref: { filename: `${run.runId}.png`, subfolder: "lab", type: "output" }, sha256: sha(run.runId.length), byteLength: 1, mediaKind: run.mediaKind ?? "image" } : run.output, startedAt: null, finishedAt: null, trashedAt: null, purgedAt: null } : null,
    })),
  };
}

function stubs(answers = {}) {
  const calls = { vision: [], text: [], recorded: [], frames: [], ready: 0 };
  return {
    calls,
    deps: {
      readerReady: async () => { calls.ready += 1; return answers.ready?.() ?? { ok: true }; },
      outputPath: (ref) => `/sandbox/${ref.subfolder}/${ref.filename}`,
      picture: async (file) => Buffer.from(`png of ${file}`),
      sampleFrames: async (file, count) => { calls.frames.push([file, count]); return { images: [Buffer.from("f0"), Buffer.from("f1"), Buffer.from("f2")], seconds: [0, 2.5, 4.958] }; },
      vision: async (input) => {
        calls.vision.push(input);
        const answer = answers.vision?.(input);
        if (answer instanceof Error) throw answer;
        return { text: answer ?? "woman\ntripod\nperson", model: "qwen3-vl-8b", finishReason: "stop" };
      },
      recordText: (record) => { calls.text.push(record); return record; },
      record: (row) => { calls.recorded.push(row); return row; },
      readings: () => calls.recorded,
      receiptSeed: () => 808,
      now: () => new Date("2026-11-21T12:00:00.000Z"),
      newId: () => "00000000-0000-4000-8000-000000000001",
    },
  };
}

test("a still is read by the picture reader with the exact instruction and recorded, with no face count", async () => {
  const { calls, deps } = stubs();
  const result = await reading.readWordTestCell("ladder-1", { runId: "a808", output: { ref: { filename: "a808.png", subfolder: "lab", type: "output" }, sha256: sha(7), mediaKind: "image" } }, deps);
  assert.equal(calls.vision.length, 1);
  assert.equal(calls.vision[0].instruction, reading.WORD_TEST_STILL_INSTRUCTION, "the reader is asked in exactly these words");
  assert.deepEqual(calls.vision[0].images.map(String), ["png of /sandbox/lab/a808.png"]);
  assert.deepEqual([calls.vision[0].temperature, calls.vision[0].seed], [0, 241]);
  const [record] = calls.text;
  assert.deepEqual([record.task, record.presetId, record.presetVersion, record.engineRole, record.status, record.output], ["describe-image", "word-test-objects", 2, "vlm", "succeeded", "woman\ntripod\nperson"]);
  assert.equal(record.instructionSha256, result.instructionSha256);
  assert.deepEqual(record.input, { kind: "word-test-still", ladderId: "ladder-1", runId: "a808", outputSha256: sha(7), seconds: [0] });
  assert.deepEqual([result.status, result.objects.map((object) => object.name), result.faces, result.textRunId], ["read", ["person", "tripod", "woman"], [null], record.textRunId]);
  assert.deepEqual(calls.recorded, [result]);
});

test("a clip's first, middle and last frames go to the reader together; a reader that fails is recorded failed", async () => {
  const { calls, deps } = stubs();
  const clip = await reading.readWordTestCell("ladder-1", { runId: "v1", output: { ref: { filename: "v1.mp4", subfolder: "video", type: "output" }, sha256: sha(8), mediaKind: "video" } }, deps);
  assert.deepEqual(calls.frames, [["/sandbox/video/v1.mp4", 3]]);
  assert.equal(calls.vision[0].instruction, reading.WORD_TEST_CLIP_INSTRUCTION);
  assert.deepEqual(calls.vision[0].images.map(String), ["f0", "f1", "f2"]);
  assert.deepEqual([clip.frames, clip.faces, calls.text[0].task, calls.text[0].input.seconds], [[0, 2.5, 4.958], [null, null, null], "describe-clip", [0, 2.5, 4.958]]);

  const down = stubs({ vision: () => new Error("The vision model is not running at http://127.0.0.1:8091.") });
  const failed = await reading.readWordTestCell("ladder-1", { runId: "a1", output: { ref: { filename: "a1.png", subfolder: "lab", type: "output" }, sha256: sha(9), mediaKind: "image" } }, down.deps);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /the picture reader: The vision model is not running/);
  assert.deepEqual([down.calls.text[0].status, down.calls.text[0].output], ["failed", null], "the reader's failed call is recorded too");
  assert.equal("faceCensus" in reading, false, "the face census is gone, not stubbed out");
});

test("Read the pictures reads each finished cell once, one at a time, skips what is read, and refuses a ladder that is not a Word test", async () => {
  const { calls, deps } = stubs();
  const spec = { arms: SPEC.arms };
  const runs = [{ arm: 0, seed: 808, runId: "c808" }, { arm: 1, seed: 808, runId: "a808" }, { arm: 1, seed: 99, runId: null }, { arm: 0, seed: 99, runId: "c99", status: "failed", output: null }];
  const started = reading.startWordTestReading("ladder-2", { ...deps, readView: () => viewOf("ladder-2", spec, runs) });
  assert.deepEqual([started.started, started.pending], [true, 2], "the two finished cells");
  const again = reading.startWordTestReading("ladder-2", { ...deps, readView: () => viewOf("ladder-2", spec, runs) });
  assert.deepEqual([again.started, again.pending], [false, 2], "a second press while it reads changes nothing");
  await started.promise;
  assert.deepEqual(calls.recorded.map((row) => [row.runId, row.status]), [["c808", "read"], ["a808", "read"]]);
  assert.equal(calls.ready, 1, "the reader is made ready once a reading, not once a cell");
  const later = reading.startWordTestReading("ladder-2", { ...deps, readView: () => viewOf("ladder-2", spec, runs) });
  assert.deepEqual([later.started, later.pending], [false, 0], "a cell already read is not read again");
  /* A re-rendered cell is a new Run: it is read. */
  const rerun = reading.startWordTestReading("ladder-2", { ...deps, readView: () => viewOf("ladder-2", spec, [...runs.slice(0, 1), { arm: 1, seed: 808, runId: "a808-attempt-2" }]) });
  await rerun.promise;
  assert.deepEqual(calls.recorded.at(-1).runId, "a808-attempt-2");
  const view = reading.readWordTestView("ladder-2", { ...deps, readView: () => viewOf("ladder-2", spec, runs) });
  assert.deepEqual(view.comparison.phrases[0].pairs.map((pair) => [pair.seed, pair.control.runId, pair.arm.runId, pair.read]), [[808, "c808", "a808", true]]);
  assert.equal(view.instructions.still, reading.WORD_TEST_STILL_INSTRUCTION);
  assert.ok(view.outputs.c808 && !view.outputs.c99, "only finished cells' pictures");
  assert.throws(() => reading.startWordTestReading("ladder-3", { ...deps, readView: () => viewOf("ladder-3", { arms: [SPEC.arms[0], { index: 1, knob: "slot:saveCrf", value: 12, label: "Save" }] }, runs) }), (error) => error.status === 409 && /not a Word test/.test(error.message));
  assert.throws(() => reading.readWordTestView("nope", { ...deps, readView: () => null }), (error) => error.status === 404);
});

/*
 * Take 6's Word test, 2026-11-22: eight cells were recorded "not running" until the reader was started by hand, and five
 * clip readings ran out of their 600-token budget with nothing kept of what they had written.
 */
test("a reader that cannot be made ready is not asked, and each cell says why; one that is, is asked as before", async () => {
  const { calls, deps } = stubs({ ready: () => ({ ok: false, error: "only 3.1 GiB of host memory is free and it needs 12.0 GiB" }) });
  const runs = [{ arm: 0, seed: 808, runId: "c808" }, { arm: 1, seed: 808, runId: "a808" }];
  const started = reading.startWordTestReading("ladder-4", { ...deps, readView: () => viewOf("ladder-4", { arms: SPEC.arms }, runs) });
  await started.promise;
  assert.equal(calls.vision.length, 0, "the reader is not asked");
  assert.deepEqual(calls.recorded.map((row) => row.status), ["failed", "failed"]);
  for (const row of calls.recorded) assert.equal(row.error, "the picture reader: The vision model was not asked: only 3.1 GiB of host memory is free and it needs 12.0 GiB.");
  assert.deepEqual(calls.recorded.map((row) => row.faces), [[null], [null]], "no face count is recorded");
  assert.equal(calls.ready, 1);
});

test("the reader is started only when it is down, inside the heavy-work slot, and a held slot is not waited for", async () => {
  const log = [];
  const owner = (answers) => ({
    available: async () => { log.push("probe"); return answers.up; },
    reserve: async (action) => { log.push("reserve"); return answers.slot === false ? { admitted: false, reason: "a render holds the GPU" } : { admitted: true, value: await action() }; },
    start: async () => { log.push("start"); return answers.start ?? { ok: true }; },
  });
  assert.deepEqual(await reading.wordTestReaderReady(owner({ up: true })), { ok: true });
  assert.deepEqual(log.splice(0), ["probe"], "a reader that answers takes no reservation and starts nothing");
  assert.deepEqual(await reading.wordTestReaderReady(owner({ up: false })), { ok: true });
  assert.deepEqual(log.splice(0), ["probe", "reserve", "start"], "a reader that is down is started inside the slot");
  const held = await reading.wordTestReaderReady(owner({ up: false, slot: false }));
  assert.deepEqual(log.splice(0), ["probe", "reserve"]);
  assert.deepEqual(held, { ok: false, error: "it is not running, and it was not started because the heavy-work slot is held (a render holds the GPU)" });
  const refused = await reading.wordTestReaderReady(owner({ up: false, start: { ok: false, error: "it is not installed on this machine" } }));
  assert.deepEqual(refused, { ok: false, error: "it is not installed on this machine" }, "the review's own reason, word for word");
  const thrown = await reading.wordTestReaderReady({ ...owner({ up: false }), reserve: async () => { throw new Error("database is locked"); } });
  assert.deepEqual(thrown, { ok: false, error: "it could not be started (database is locked)" });
});

/* 2026-11-22: an answer that ran out of budget now keeps what it listed before it looped (tests/word-test-reader-v2.test.mjs). */
test("an answer that ran out of budget keeps its whole partial on the reader's record, and only its complete lines before any loop are read", async () => {
  const { LabPromptError } = await import("@/lib/lab/lab-prompt-server");
  const partial = "woman\njetty\nwater\ntree\ntree\ntree";
  const { calls, deps } = stubs({ vision: () => new LabPromptError("The vision model ran out of its 600-token budget before finishing; its partial answer was not used.", 502, { text: partial, finishReason: "length" }) });
  const result = await reading.readWordTestCell("ladder-1", { runId: "v2", output: { ref: { filename: "v2.mp4", subfolder: "video", type: "output" }, sha256: sha(8), mediaKind: "video" } }, deps);
  assert.deepEqual([result.status, result.cut, result.error], ["read", true, null]);
  assert.deepEqual(result.objects, [{ name: "jetty", count: 1 }, { name: "tree", count: 1 }, { name: "water", count: 1 }, { name: "woman", count: 1 }], "each thing once, and not the line the budget cut");
  assert.deepEqual([calls.text[0].status, calls.text[0].output, calls.text[0].finishReason], ["failed", partial, "length"], "what it had written is kept as evidence");
  assert.equal(calls.text[0].error, "The vision model ran out of its 600-token budget before finishing, and no loop was found in its 5 complete lines. The Word test kept the 4 things listed on them; the unfinished last line was not used.");
  const down = stubs({ vision: () => new Error("The vision model is not running at http://127.0.0.1:8091.") });
  await reading.readWordTestCell("ladder-1", { runId: "a1", output: { ref: { filename: "a1.png", subfolder: "lab", type: "output" }, sha256: sha(9), mediaKind: "image" } }, down.deps);
  assert.deepEqual([down.calls.text[0].output, down.calls.text[0].finishReason], [null, null], "a reader that never answered has nothing to keep");
});

test("the readings are stored as Lab evidence, and a failed reading is replaced when it is read again", () => {
  const ladderId = randomUUID();
  const failed = { ...read("r1", [], [null]), ladderId, status: "failed", error: "the picture reader: down" };
  store.recordLabWordReading(failed);
  assert.deepEqual(store.listLabWordReadings(ladderId).map((row) => [row.runId, row.status, row.error]), [["r1", "failed", "the picture reader: down"]]);
  store.recordLabWordReading({ ...read("r1", ["woman"], [1]), ladderId });
  assert.deepEqual(store.listLabWordReadings(ladderId).map((row) => [row.runId, row.status, row.objects]), [["r1", "read", [{ name: "woman", count: 1 }]]]);
});

test("GET and POST /api/word-test/[ladderId]: a Word test's results and its reading, refused for any other ladder, admitting nothing", async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error(`unexpected ${url}`); };
  restoreFetch = () => { globalThis.fetch = original; };
  const jobs = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n;
  const before = jobs();
  const cells = [{ ordinal: 0, base: 0, arm: 0, seed: 808 }, { ordinal: 1, base: 0, arm: 1, seed: 808 }];
  const spec = { version: 1, mode: "image", packageId: "p", expectedRevision: "p@1", templateId: null, bases: [{ index: 0, runId: randomUUID(), seed: 808, label: "She kneels" }], arms: SPEC.arms, extraSeeds: [], cells, verification: [] };
  const ladderId = randomUUID();
  ladderStore.insertLabLadder({ ladderId, name: "Word test", spec, createdAt: new Date().toISOString() });
  const at = (id) => ({ params: Promise.resolve({ ladderId: id }) });
  const got = await route.GET(new Request(`http://localhost/api/word-test/${ladderId}`), at(ladderId));
  assert.equal(got.status, 200);
  const body = await got.json();
  assert.deepEqual([body.comparison.finished, body.comparison.phrases.map((phrase) => phrase.phrase), body.unread, body.reading], [0, ["her reflection"], 0, null]);
  const posted = await route.POST(new Request(`http://localhost/api/word-test/${ladderId}`, { method: "POST" }), at(ladderId));
  assert.equal(posted.status, 200);
  assert.deepEqual(await posted.json(), { started: false, pending: 0 }, "nothing finished yet, so nothing to read");
  const settings = randomUUID();
  ladderStore.insertLabLadder({ ladderId: settings, name: "save", spec: { ...spec, arms: [SPEC.arms[0], { index: 1, knob: "slot:saveCrf", value: 12, label: "Save" }] }, createdAt: new Date().toISOString() });
  for (const handler of [route.GET, route.POST]) {
    const refused = await handler(new Request(`http://localhost/api/word-test/${settings}`, { method: "POST" }), at(settings));
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error, /not a Word test/);
    assert.equal((await handler(new Request("http://localhost/api/word-test/x"), at(randomUUID()))).status, 404);
  }
  assert.equal(jobs(), before, "no Run was admitted");
  assert.deepEqual(calls, [], "no model or service was called");
  assert.ok(listLabTextRuns(50).every((record) => record.input?.ladderId !== ladderId), "and no reader call was recorded");
  ladderStore.finishLabLadder(ladderId, "stopped", "stopped: test", new Date().toISOString());
  ladderStore.finishLabLadder(settings, "stopped", "stopped: test", new Date().toISOString());
});
