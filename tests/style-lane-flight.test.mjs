/**
 * The playground marks a card busy BEFORE its admission round trip, and clears
 * the mark only when that round trip fails. Order is the property; a helper
 * that marks after the await is the bug this replaces (two clips queued from
 * one button, 2026-09-01).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { startStyleLane } = await import("@/lib/projects/style-lane-flight");

function recorder() {
  const events = [];
  return {
    events,
    flight: {
      mark: (id, lane) => events.push(["mark", id, lane]),
      clear: (id) => events.push(["clear", id]),
    },
  };
}

test("the card is marked in flight before the admission call returns", async () => {
  const { events, flight } = recorder();
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const run = startStyleLane(flight, "s1", "demo", () => pending);
  /* Synchronously after the call -- the request is still on the wire. */
  assert.deepEqual(events, [["mark", "s1", "demo"]], "the button must disable before the server has answered");
  release({ ok: true });
  assert.deepEqual(await run, { ok: true });
  assert.deepEqual(events, [["mark", "s1", "demo"]], "a successful admission leaves the mark for the poller to clear");
});

test("a failed admission clears the mark and rethrows", async () => {
  const { events, flight } = recorder();
  await assert.rejects(
    () => startStyleLane(flight, "s2", "preview", async () => { throw new Error("409: already rendering"); }),
    /already rendering/,
  );
  assert.deepEqual(events, [["mark", "s2", "preview"], ["clear", "s2"]]);
});
