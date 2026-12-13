/**
 * READING A RUN IN PLAIN WORDS (lib/training/training-run-reading.ts; owner 2026-11-13: "lets give better educational
 * data too so people can learn what is happening and why these metrics matter"). Pure.
 *
 * What is held: each row reads THIS run's numbers and says what they mean, and its tone is about the machine, never
 * the likeness:
 *   1. the loss: flat is normal (good), a climb is worth a look, a NaN names its step and is bad, and too few steps
 *      read nothing; its meaning always says it cannot tell whether it looks like the subject;
 *   2. memory: the least free GiB against the watchdog's floor (room, close, under), or not measured;
 *   3. checkpoints: saved of planned, hashed and checked; weights that differ from the reference are bad;
 *   4. previews drawn of planned, and a run without previews says so;
 *   5. speed: the median step time and, once ended, the wall time.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { trainingRunReading, RUN_READING_MIN_LOSSES } = await import("@/lib/training/training-run-reading");

const flat = (n, at = 0.45) => Array.from({ length: n }, (_, index) => ({ step: index + 1, loss: at + ((index % 5) - 2) * 0.03, dt: 4 + (index % 3) * 0.1 }));
const checkpoint = (extra = {}) => ({ sha256: "c".repeat(64), keysMatchReference: true, complete: true, ...extra });

function input(overrides = {}) {
  return {
    who: "her",
    series: flat(1000),
    previews: { cells: 4, points: 11, drawn: 44 },
    checkpoints: { planned: 10, saved: Array.from({ length: 10 }, () => checkpoint()) },
    memory: { leastFreeGiB: 43.0, totalGiB: 121.7, floorGiB: 8 },
    wallSeconds: 9000,
    settled: true,
    ...overrides,
  };
}

const row = (rows, id) => {
  const found = rows.find((entry) => entry.id === id);
  assert.ok(found, `a ${id} row`);
  return found;
};

test("the run reading: five rows in order, each a fact of this run and why it matters", () => {
  const rows = trainingRunReading(input());
  assert.deepEqual(rows.map((entry) => entry.id), ["previews", "loss", "memory", "checkpoints", "speed"]);
  assert.equal(row(rows, "previews").fact, "44 of 44 drawn: 4 test scenes at 11 points.");
  assert.equal(row(rows, "checkpoints").fact, "10 of 10 saved, each hashed and checked.");
  assert.equal(row(rows, "checkpoints").tone, "good");
  assert.equal(row(rows, "memory").fact, "The least free memory was 43 GiB, 35 GiB above the 8 GiB floor: plenty of room.");
  assert.equal(row(rows, "memory").tone, "good");
  assert.match(row(rows, "memory").meaning, /one 122 GiB memory pool/);
  assert.equal(row(rows, "speed").fact, "about 4.1 s a step; the run took 2 h 30 m with its previews.");
  for (const entry of rows) assert.ok(entry.meaning.length > 40, `${entry.id} says why it matters`);
});

test("the run reading: the loss is read from its own trend, and never as likeness", () => {
  const steady = row(trainingRunReading(input()), "loss");
  assert.equal(steady.tone, "good");
  assert.match(steady.fact, /^Flat and jumpy around 0\.45, most steps between 0\.39 and 0\.51: normal for a LoRA\.$/);
  assert.match(steady.meaning, /cannot tell you whether it looks like her/);

  const climbing = flat(200).map((entry, index) => ({ ...entry, loss: index < 100 ? 0.3 : 0.9 }));
  const up = row(trainingRunReading(input({ series: climbing })), "loss");
  assert.equal(up.tone, "watch");
  assert.match(up.fact, /^It climbed: about 0\.30 at the start, 0\.90 at the end/);

  const falling = flat(200).map((entry, index) => ({ ...entry, loss: index < 100 ? 0.9 : 0.3 }));
  assert.match(row(trainingRunReading(input({ series: falling })), "loss").fact, /^It fell: about 0\.90 at the start, 0\.30 at the end/);

  const broken = flat(200).map((entry) => (entry.step === 150 ? { ...entry, loss: Number.NaN } : entry));
  const nan = row(trainingRunReading(input({ series: broken })), "loss");
  assert.equal(nan.tone, "bad");
  assert.equal(nan.fact, "It turned into NaN at step 150: training broke there, and checkpoints after it are not usable.");

  const few = row(trainingRunReading(input({ series: flat(RUN_READING_MIN_LOSSES - 1), settled: false, wallSeconds: null })), "loss");
  assert.equal(few.tone, "info");
  assert.equal(few.fact, `${RUN_READING_MIN_LOSSES - 1} steps logged so far: too few to read a trend.`);
  assert.equal(row(trainingRunReading(input({ series: [] })), "loss").fact, "No loss logged yet.");
  /* A line that carried no loss is not a broken run. */
  assert.equal(row(trainingRunReading(input({ series: flat(100).map((entry, index) => (index % 2 ? { ...entry, loss: null } : entry)) })), "loss").tone, "good");
});

test("the run reading: memory against the watchdog's floor, and checkpoints against the reference", () => {
  const close = row(trainingRunReading(input({ memory: { leastFreeGiB: 12.4, totalGiB: 121.7, floorGiB: 8 } })), "memory");
  assert.equal(close.tone, "watch");
  assert.equal(close.fact, "The least free memory was 12 GiB, only 4 GiB above the floor. Close other GPU work before the next run.");
  assert.equal(row(trainingRunReading(input({ memory: { leastFreeGiB: 7.5, totalGiB: 121.7, floorGiB: 8 } })), "memory").tone, "bad");
  const unmeasured = row(trainingRunReading(input({ memory: { leastFreeGiB: null, totalGiB: null, floorGiB: 8 } })), "memory");
  assert.equal(unmeasured.fact, "Not measured for this run.");
  assert.match(unmeasured.meaning, /share one memory pool/);
  assert.match(row(trainingRunReading(input({ settled: false, wallSeconds: null })), "memory").fact, /^The least free memory so far is 43 GiB/);

  const differ = row(trainingRunReading(input({ checkpoints: { planned: 10, saved: [checkpoint(), checkpoint({ keysMatchReference: false })] } })), "checkpoints");
  assert.equal(differ.tone, "bad");
  assert.equal(differ.fact, "1 checkpoint's weights differ from the reference: do not use it.");
  const stopped = row(trainingRunReading(input({ checkpoints: { planned: 10, saved: [checkpoint(), checkpoint(), checkpoint({ sha256: null })] } })), "checkpoints");
  assert.equal(stopped.tone, "watch");
  assert.equal(stopped.fact, "3 of 10 saved, 2 hashed so far.");
  const live = row(trainingRunReading(input({ settled: false, wallSeconds: null, checkpoints: { planned: 10, saved: [checkpoint({ complete: false })] } })), "checkpoints");
  assert.equal(live.fact, "None saved so far: the first lands at the first save point.");
});

test("the run reading: previews drawn of planned, a run without them, and speed before a step is timed", () => {
  const short = row(trainingRunReading(input({ previews: { cells: 4, points: 11, drawn: 40 } })), "previews");
  assert.equal(short.tone, "watch");
  assert.equal(short.fact, "40 of 44 drawn: 4 test scenes at 11 points.");
  assert.equal(row(trainingRunReading(input({ settled: false, wallSeconds: null, previews: { cells: 4, points: 11, drawn: 12 } })), "previews").tone, "info");
  assert.equal(row(trainingRunReading(input({ previews: { cells: 0, points: 11, drawn: 0 } })), "previews").fact, "This run draws no previews.");
  assert.equal(row(trainingRunReading(input({ series: [], settled: false, wallSeconds: null })), "speed").fact, "no step timed yet.");
});
