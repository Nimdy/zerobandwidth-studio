/**
 * THE WORD TEST'S READER, v2, AND ITS CUT-SHORT ANSWERS (issue #241, 2026-11-22).
 *
 * Take 6's Word test was read with `word-test-objects` v1: 11 of its 44 cells ran out of their 600-token budget, and the
 * answers kept since #251 show loops after 40 to 100 sound things. The four real ones are in
 * tests/fixtures/word-test-cut-answers.json, copied byte for byte from the Spark's lab_text_runs. Held here:
 *  - v2's words are v1's with "Name each thing only once." where MEASURED_REFERENCE §8dh's L5 put it, and v1's words are
 *    still the ones whose SHA-256 take 6's readings carry (break: move or drop the sentence, or touch v1's words);
 *  - a cut-short answer keeps what it listed before its loop, judged from the list (break: make the repeat checks
 *    return nothing, or stop at the first repeat, and the four real answers keep the wrong lines);
 *  - an answer that finished is read whole, exactly as before;
 *  - a looped answer is a read reading marked cut; the reader's record keeps the whole partial (break: drop the
 *    salvage in readWordTestCell);
 *  - an answer with nothing usable before its loop is still a failure;
 *  - a cell read with v1 counts as read, a v1 failure is read again with v2, and each side says which words read it
 *    (break: count only the current words as read, and every v1 cell is read again);
 *  - the store marks a reading cut from its reader's own record, and v1 rows read back as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";

const wordTest = await import("@/lib/lab/lab-word-test");
const reading = await import("@/lib/projects/word-test-reading-server");
const store = await import("@/lib/lab/lab-word-readings-store");
const { insertLabTextRun } = await import("@/lib/lab/lab-text-store");
const { LabPromptError } = await import("@/lib/lab/lab-prompt-server");

const ANSWERS = JSON.parse(readFileSync(new URL("./fixtures/word-test-cut-answers.json", import.meta.url), "utf8")).answers;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
/* The SHA-256 of v1's words, as take 6's 44 readings and 96 reader records carry them on the Spark (2026-11-22). */
const V1_STILL_SHA = "159b745bcb922a8f5b7d4e7bc9d16f9c51d5ef3bf858e628fbb399bc2e3eb063";
const V1_CLIP_SHA = "03f94a3d8cc0b340d306a41ce361a8cb9226457fc324e1052d53df981af31221";
const PEOPLE = /^(?:person|people|man|men|woman|women|girl|boy|child|children|figure|figures)$/;
const people = (objects) => objects.filter((object) => PEOPLE.test(object.name)).reduce((sum, object) => sum + object.count, 0);

test("word-test-objects v2 is v1's words with \"Name each thing only once.\" where §8dh's L5 put it, and v1's words are the ones take 6 was read with", () => {
  const [v1, v2] = reading.WORD_TEST_READER_VERSIONS;
  assert.deepEqual(reading.WORD_TEST_READER_VERSIONS.map((entry) => entry.version), [1, 2]);
  assert.deepEqual([sha256(v1.still), sha256(v1.clip)], [V1_STILL_SHA, V1_CLIP_SHA], "v1's words, byte for byte");
  assert.equal(ANSWERS.fence.instructionSha256, V1_STILL_SHA);
  assert.equal(ANSWERS.c15.instructionSha256, V1_CLIP_SHA);
  /* L5: "Name each thing by what it is, ... Name each thing only once." - right after the sentence that says how a thing is written. */
  const how = "Write one short noun phrase per line, with no numbering, no sentences, and nothing you cannot see.";
  assert.equal(v2.still, v1.still.replace(`${how} `, `${how} Name each thing only once. `));
  assert.equal(v2.clip, v1.clip.replace(`${how} `, `${how} Name each thing only once. `));
  assert.match(v2.still, /Name each thing only once\. Write "person" once for each person you can see/, "the person sentence still follows it");
  assert.deepEqual({ ...reading.WORD_TEST_READER_PRESET }, { id: "word-test-objects", version: 2 });
  assert.deepEqual([reading.WORD_TEST_STILL_INSTRUCTION, reading.WORD_TEST_CLIP_INSTRUCTION], [v2.still, v2.clip], "new readings are asked in v2's words");
  assert.deepEqual({ ...reading.WORD_TEST_READER_VERSION_BY_SHA }, { [V1_STILL_SHA]: 1, [V1_CLIP_SHA]: 1, [sha256(v2.still)]: 2, [sha256(v2.clip)]: 2 });
});

test("a cut-short answer keeps what it listed before its loop, judged from the list: take 6's four looped answers", () => {
  /* The S23 control's still: sound things, then a six-thing cycle of fence parts over and over. */
  const fence = wordTest.labWordObjectsBeforeLoop(ANSWERS.fence.text);
  assert.deepEqual({ ...fence.loop }, { line: 43, text: "wooden fence rail board", why: "repeats-earlier" });
  assert.deepEqual([fence.lines, fence.kept, fence.objects.length, people(fence.objects)], [116, 40, 40, 1]);
  assert.ok(fence.objects.every((object) => object.count === 1), "each thing once: the second \"wooden post\" (line 29) is dropped, and the list goes on");
  assert.ok(fence.objects.some((object) => object.name === "wooden fence rail support"), "the cycle's first pass is before its repeat");
  /* A jetty clip: sound things, then one line growing a word at a time. */
  const jetty = wordTest.labWordObjectsBeforeLoop(ANSWERS.jetty.text);
  assert.deepEqual({ ...jetty.loop }, { line: 71, text: "person's tear duct gland duct duct", why: "repeats-itself" });
  assert.deepEqual([jetty.lines, jetty.kept, people(jetty.objects)], [89, 70, 1]);
  assert.ok(!jetty.objects.some((object) => /duct duct/.test(object.name)));
  /* The C15 control: about fifty sound things, then reflections of reflections. */
  const c15 = wordTest.labWordObjectsBeforeLoop(ANSWERS.c15.text);
  assert.deepEqual({ ...c15.loop }, { line: 107, text: "water reflection of water reflection of dock", why: "repeats-itself" });
  assert.deepEqual([c15.lines, c15.kept, people(c15.objects)], [126, 106, 4], "\"person\", \"person\", \"woman\", \"man\": a person is never dropped as a repeat");
  assert.ok(!c15.objects.some((object) => /water reflection of water reflection/.test(object.name)));
  assert.ok(c15.objects.some((object) => object.name === "dock") && c15.objects.some((object) => object.name === "lamp"), "its leading things");
  /* A clip that cycles through "person shoe ... variation". */
  const shoe = wordTest.labWordObjectsBeforeLoop(ANSWERS.shoe.text);
  assert.deepEqual({ ...shoe.loop }, { line: 145, text: "person shoe color variation", why: "repeats-earlier" });
  assert.deepEqual([shoe.lines, shoe.kept, people(shoe.objects)], [164, 144, 3]);
  /* Every one of them ran out mid-line, and that line is never a thing. */
  for (const answer of [ANSWERS.fence, ANSWERS.jetty, ANSWERS.c15, ANSWERS.shoe]) assert.equal(answer.finishReason, "length");
  assert.deepEqual(wordTest.labWordObjectsBeforeLoop("woman\nbench\nlamp po").objects.map((object) => object.name), ["bench", "woman"]);
  /* A person listed over and over to the end is a loop from the second; persons at the start are counted. */
  const crowd = wordTest.labWordObjectsBeforeLoop("person\nperson\nbench\nlamp\nperson\nperson\nperson\nperson\npers");
  assert.deepEqual([crowd.loop?.why, crowd.loop?.line, people(crowd.objects)], ["people-without-end", 6, 3]);
  /* No loop at all: the answer simply ran out, and every complete line is kept. */
  assert.deepEqual(wordTest.labWordObjectsBeforeLoop("woman\ntree\ntree\nbench\nlam"), { objects: [{ name: "bench", count: 1 }, { name: "tree", count: 1 }, { name: "woman", count: 1 }], lines: 4, kept: 3, loop: null });
});

test("an answer that finished is read whole, as before, even with lines a cut answer would call a loop", () => {
  const finished = ANSWERS.finished;
  assert.equal(finished.finishReason, "stop");
  const whole = wordTest.labWordObjectsFromAnswer(finished.text);
  assert.equal(whole.length, 142);
  assert.ok(whole.some((object) => object.name === "lamp position position"), "a finished answer is not cut");
  assert.equal(wordTest.labWordObjectsBeforeLoop(finished.text).objects.length, 106, "the loop reading, which only a cut answer gets, would have cut it");
});

/* ---------------------------------------------------------------------------------------- the reading, stubbed */

const sha = (n) => String(n).repeat(64).slice(0, 64);

function viewOf(ladderId, runs) {
  return {
    ladder: { ladderId, name: "Word test", state: "completed", spec: { bases: [{ index: 0, runId: "base", seed: 808, label: "She kneels" }], arms: [
      { index: 0, knob: "control", value: null, label: "Control (the base, unchanged)" },
      { index: 1, knob: "prompt", value: "her reflection", label: "Without \"her reflection\"", prompt: "She kneels by the frozen stream, in the ice." },
    ], cells: [] } },
    done: runs.length,
    cells: runs.map((run, ordinal) => ({
      ordinal, base: 0, arm: run.arm, seed: 808, attempts: [],
      run: { runId: run.runId, status: "succeeded", lastError: null, output: { ref: { filename: `${run.runId}.${run.mediaKind === "video" ? "mp4" : "png"}`, subfolder: "lab", type: "output" }, sha256: sha(7), byteLength: 1, mediaKind: run.mediaKind ?? "image" }, startedAt: null, finishedAt: null, trashedAt: null, purgedAt: null },
    })),
  };
}

function stubs({ vision, readings = [] } = {}) {
  const calls = { vision: [], text: [], recorded: [] };
  return {
    calls,
    deps: {
      readerReady: async () => ({ ok: true }),
      outputPath: (ref) => `/sandbox/${ref.subfolder}/${ref.filename}`,
      picture: async (file) => Buffer.from(`png of ${file}`),
      sampleFrames: async () => ({ images: [Buffer.from("f0"), Buffer.from("f1"), Buffer.from("f2")], seconds: [0, 2.5, 4.958] }),
      vision: async (input) => {
        calls.vision.push(input);
        const answer = vision?.(input);
        if (answer instanceof Error) throw answer;
        return { text: answer ?? "woman\nbench\nperson", model: "qwen3-vl-8b", finishReason: "stop" };
      },
      faceCensus: async (files) => files.map(() => 1),
      recordText: (record) => { calls.text.push(record); return record; },
      record: (row) => { calls.recorded.push(row); return row; },
      readings: () => [...readings, ...calls.recorded],
      receiptSeed: () => 808,
      now: () => new Date("2026-11-22T19:00:00.000Z"),
      newId: () => "00000000-0000-4000-8000-000000000002",
    },
  };
}

const budget = (text) => new LabPromptError("The vision model ran out of its 600-token budget before finishing; its partial answer was not used.", 502, { text, finishReason: "length" });
const clip = (runId) => ({ runId, output: { ref: { filename: `${runId}.mp4`, subfolder: "video", type: "output" }, sha256: sha(8), mediaKind: "video" } });

test("a looped answer is a read, cut reading of its leading things; the reader's record keeps the whole partial and says where the loop began", async () => {
  const { calls, deps } = stubs({ vision: () => budget(ANSWERS.c15.text) });
  const result = await reading.readWordTestCell("ladder-v2", clip("c15"), deps);
  assert.deepEqual([result.status, result.cut, result.error], ["read", true, null]);
  assert.deepEqual(result.objects, wordTest.labWordObjectsBeforeLoop(ANSWERS.c15.text).objects, "the things before the loop, and nothing after");
  assert.equal(calls.vision[0].instruction, reading.WORD_TEST_CLIP_INSTRUCTION);
  const [record] = calls.text;
  assert.deepEqual([record.status, record.output, record.finishReason, record.presetVersion], ["failed", ANSWERS.c15.text, "length", 2], "the reader's call did not finish, and its whole answer is kept");
  assert.equal(record.error, "The vision model ran out of its 600-token budget before finishing: it began repeating words inside a line at line 107 of 126 (\"water reflection of water reflection of dock\"). The Word test kept the 106 things listed before that line; nothing from it on was used.");
  /* The cycle shape, on a still. */
  const still = stubs({ vision: () => budget(ANSWERS.fence.text) });
  const fence = await reading.readWordTestCell("ladder-v2", { runId: "s23", output: { ref: { filename: "s23.png", subfolder: "lab", type: "output" }, sha256: sha(9), mediaKind: "image" } }, still.deps);
  assert.deepEqual([fence.status, fence.cut, fence.objects.length], ["read", true, 40]);
  assert.match(still.calls.text[0].error, /began repeating earlier lines at line 43 of 116 \("wooden fence rail board"\)\. The Word test kept the 40 things/);
});

test("a cut answer with nothing usable before its loop, or one that broke off, is still a failed reading", async () => {
  for (const partial of ["person's tear duct duct duct duct duct duct", "water reflection of water reflection of dock\nwater reflection of water reflection of lamp\nwater"]) {
    const { calls, deps } = stubs({ vision: () => budget(partial) });
    const result = await reading.readWordTestCell("ladder-v2", clip("empty"), deps);
    assert.deepEqual([result.status, result.cut, result.objects], ["failed", false, []], partial);
    assert.match(result.error, /^the picture reader: The vision model ran out of its 600-token budget before finishing; its partial answer was not used\.$/);
    assert.deepEqual([calls.text[0].output, calls.text[0].finishReason], [partial, "length"]);
  }
  const broke = stubs({ vision: () => new LabPromptError("The vision model's answer broke off; its partial answer was not used.", 502, { text: "woman\nbench\nlamp\n", finishReason: null }) });
  const result = await reading.readWordTestCell("ladder-v2", clip("broke"), broke.deps);
  assert.deepEqual([result.status, result.cut, result.objects], ["failed", false, []], "only an answer that ran out of its budget is read up to its loop");
});

test("a cell read with v1 counts as read; a v1 failure is read again with v2, and each side says which words read it", async () => {
  const [v1] = reading.WORD_TEST_READER_VERSIONS;
  const old = (runId, status) => ({ ladderId: "ladder-v1", runId, instructionSha256: sha256(v1.still), outputSha256: sha(7), status, objects: status === "read" ? [{ name: "woman", count: 1 }, { name: "tripod", count: 1 }] : [], faces: [1], frames: [0], textRunId: null, error: status === "read" ? null : "the picture reader: The vision model ran out of its 600-token budget before finishing; its partial answer was not used.", createdAt: "2026-11-22T06:00:00.000Z" });
  const { calls, deps } = stubs({ readings: [old("c808", "read"), old("a808", "failed")] });
  const runs = [{ arm: 0, runId: "c808" }, { arm: 1, runId: "a808" }];
  const started = reading.startWordTestReading("ladder-v1", { ...deps, readView: () => viewOf("ladder-v1", runs) });
  assert.deepEqual([started.started, started.pending], [true, 1], "only the cell whose v1 reading failed");
  await started.promise;
  assert.deepEqual(calls.vision.map((input) => input.instruction), [reading.WORD_TEST_STILL_INSTRUCTION], "read with v2's words");
  assert.deepEqual(calls.recorded.map((row) => [row.runId, row.status, row.instructionSha256]), [["a808", "read", sha256(reading.WORD_TEST_STILL_INSTRUCTION)]]);

  const view = reading.readWordTestView("ladder-v1", { ...deps, readView: () => viewOf("ladder-v1", runs) });
  assert.equal(view.unread, 0, "nothing is offered for reading again");
  const [pair] = view.comparison.phrases[0].pairs;
  assert.deepEqual([pair.read, pair.control.readerVersion, pair.arm.readerVersion, pair.readersDiffer], [true, 1, 2, true]);
  assert.deepEqual([pair.onlyWithPhrase, pair.onlyWithout], [["tripod"], ["bench", "person"]]);
  assert.deepEqual([view.instructions.preset.version, view.instructions.earlier.map((entry) => entry.version)], [2, [1]]);
  assert.equal(view.instructions.earlier[0].still, v1.still);

  /* A Run's read reading is compared, never a later failed one under other words. */
  const later = { ...old("c808", "failed"), instructionSha256: sha256(reading.WORD_TEST_STILL_INSTRUCTION), createdAt: "2026-11-22T20:00:00.000Z" };
  const compared = wordTest.labWordTestComparison(viewOf("x", runs).ladder.spec, [
    { ordinal: 0, arm: 0, requestedSeed: 808, runId: "c808", status: "succeeded", receiptSeed: 808 },
    { ordinal: 1, arm: 1, requestedSeed: 808, runId: "a808", status: "succeeded", receiptSeed: 808 },
  ], [old("c808", "read"), later, calls.recorded[0]], reading.WORD_TEST_READER_VERSION_BY_SHA);
  assert.deepEqual([compared.phrases[0].pairs[0].control.reading.status, compared.phrases[0].pairs[0].control.readerVersion, compared.read], ["read", 1, 2]);
  /* Both sides read in the same words: nothing to say about the words. */
  const same = wordTest.labWordTestComparison(viewOf("x", runs).ladder.spec, [
    { ordinal: 0, arm: 0, requestedSeed: 808, runId: "c808", status: "succeeded", receiptSeed: 808 },
    { ordinal: 1, arm: 1, requestedSeed: 808, runId: "a808", status: "succeeded", receiptSeed: 808 },
  ], [old("c808", "read"), old("a808", "read")], reading.WORD_TEST_READER_VERSION_BY_SHA);
  assert.deepEqual([same.phrases[0].pairs[0].readersDiffer, same.phrases[0].pairs[0].arm.readerVersion], [false, 1]);
});

test("the store marks a reading cut from its reader's own record, and v1 readings read back as before", () => {
  const ladderId = randomUUID();
  const record = (finishReason, status) => {
    const textRunId = randomUUID();
    insertLabTextRun({ textRunId, task: "describe-clip", presetId: "word-test-objects", presetVersion: finishReason === "length" ? 2 : 1, instruction: "x", instructionSha256: sha(3), engineRole: "vlm", endpoint: "http://127.0.0.1:8091", model: null, params: { seed: 241 }, input: { ladderId }, status, output: "woman\nbench", reasoning: null, finishReason, error: null, durationMs: 1, createdAt: "2026-11-22T19:00:00.000Z" });
    return textRunId;
  };
  const row = (runId, status, textRunId, at) => ({ ladderId, runId, instructionSha256: sha(4), outputSha256: sha(5), status, objects: [{ name: "woman", count: 1 }], faces: [1], frames: [0], textRunId, error: status === "failed" ? "the picture reader: down" : null, createdAt: `2026-11-22T19:00:0${at}.000Z` });
  store.recordLabWordReading(row("v1-read", "read", record("stop", "succeeded"), 1));
  store.recordLabWordReading({ ...row("v2-cut", "read", record("length", "failed"), 2), cut: true });
  store.recordLabWordReading(row("v1-cut-failed", "failed", record("length", "failed"), 3));
  store.recordLabWordReading(row("never-asked", "failed", null, 4));
  assert.deepEqual(store.listLabWordReadings(ladderId).map((entry) => [entry.runId, entry.status, entry.cut, entry.objects.length]), [
    ["v1-read", "read", false, 1],
    ["v2-cut", "read", true, 1],
    ["v1-cut-failed", "failed", false, 1],
    ["never-asked", "failed", false, 1],
  ]);
});
