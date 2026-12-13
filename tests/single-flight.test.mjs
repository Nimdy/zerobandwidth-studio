/**
 * ONE CLICK, ONE REQUEST (2026-09-03): the second call on a held key is
 * answered "busy" before the first has settled, the key is released when the
 * work settles either way, and different keys do not block each other.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSingleFlight } from "@/lib/projects/single-flight";

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("a second run on a held key is busy, synchronously, and the work runs once", async () => {
  const flight = createSingleFlight();
  let calls = 0;
  let finish;
  const first = flight.run("card-1", () => { calls += 1; return new Promise((resolve) => { finish = resolve; }); });
  assert.equal(flight.has("card-1"), true, "held before any await");
  const second = await flight.run("card-1", async () => { calls += 1; return "second"; });
  assert.deepEqual(second, { outcome: "busy" });
  assert.equal(calls, 1, "the second click called nothing");
  finish("first");
  assert.deepEqual(await first, { outcome: "ran", value: "first" });
  assert.equal(flight.has("card-1"), false, "released when the work settled");
});

test("a key is released when the work throws, and the next run goes through", async () => {
  const flight = createSingleFlight();
  await assert.rejects(flight.run("k", async () => { throw new Error("the proof failed"); }), /the proof failed/);
  assert.equal(flight.has("k"), false);
  assert.deepEqual(await flight.run("k", async () => 2), { outcome: "ran", value: 2 });
});

test("different keys run side by side", async () => {
  const flight = createSingleFlight();
  let release;
  const a = flight.run("a", () => new Promise((resolve) => { release = resolve; }));
  const b = await flight.run("b", async () => "b ran");
  assert.deepEqual(b, { outcome: "ran", value: "b ran" });
  release("a ran");
  assert.deepEqual(await a, { outcome: "ran", value: "a ran" });
  await settle();
  assert.equal(flight.has("a"), false);
});
