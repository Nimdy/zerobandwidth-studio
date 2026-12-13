/**
 * OFF THE SPARK THE 4B'S CALLERS REACH IT EXACTLY AS BEFORE (2026-11-23).
 *
 * The client caps the 4B at its /props `total_slots` because the Spark 4B now runs `-np 1` (MEASURED_REFERENCE §8dr),
 * and brain/brain-server.sh gives it that only under COCKPIT_HARDWARE_PROFILE=dgx-spark. Every other host's 4B runs
 * llama.cpp's own slots, and the RTX 5090 lane is frozen by owner order: there no call may start waiting in the client
 * where it used to go straight to the 4B, and the Director may not start showing "waiting-capacity". So off the pin the
 * 4B is never capped, whatever its /props say. Here they say ONE slot, the strongest case: five calls still reach the
 * fake 4B at once, as they did before the cap existed.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fakeLlamaServer, fresh, until } from "./fake-llama-slots.mjs";

process.env.BRAIN_URL = "http://chat.test";
const fake = fakeLlamaServer({ slots: 8, propsSlots: 1 });
globalThis.fetch = fake.fetch;
const { server } = fake;
after(() => server.close());

const { brainChat, brainBudgetSnapshot } = await import("@/lib/brain/client");
const ask = (name) => [{ role: "user", content: name }];
/* A call whose rejection a failed assertion might leave unawaited is marked handled; awaiting it still throws. */
const pending = (promise) => { promise.catch(() => {}); return promise; };

async function onProfile(profile, run) {
  const saved = process.env.COCKPIT_HARDWARE_PROFILE;
  if (profile === null) delete process.env.COCKPIT_HARDWARE_PROFILE;
  else process.env.COCKPIT_HARDWARE_PROFILE = profile;
  try { return await run(); }
  finally {
    if (saved === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE;
    else process.env.COCKPIT_HARDWARE_PROFILE = saved;
  }
}

for (const profile of ["rtx5090", "generic-nvidia", null]) {
  test(`${profile ?? "with no profile pin"}: five 4B calls reach it at once and none waits in the client, though its /props say one slot`, () => onProfile(profile, async () => {
    await fresh(server, brainBudgetSnapshot, 8);
    let waits = 0;
    const names = [1, 2, 3, 4, 5].map((n) => `${profile ?? "unpinned"} ${n}`);
    const calls = names.map((name) => pending(brainChat(ask(name), { maxTokens: 50, timeoutMs: 5_000, onCapacityWait: () => { waits += 1; } })));
    try {
      await until(() => server.started.length === 5, "all five calls to run in the 4B at once");
      assert.ok(server.propsAsked >= 1, "the 4B's /props were read, and said one slot");
      assert.equal(waits, 0, "nothing waited in the client");
      assert.equal(server.peak, 5);
    } finally {
      for (const name of names) server.release(name);
    }
    assert.deepEqual(await Promise.all(calls), names.map((name) => `answer to ${name}`));
    assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
  }));
}

test("the same 4B on the Spark pin admits one call at a time, so the cases above are the pin's doing", () => onProfile("dgx-spark", async () => {
  await fresh(server, brainBudgetSnapshot, 8);
  let waits = 0;
  const names = ["spark 1", "spark 2"];
  const calls = names.map((name) => pending(brainChat(ask(name), { maxTokens: 50, timeoutMs: 5_000, onCapacityWait: () => { waits += 1; } })));
  try {
    await until(() => waits >= 1, "the second call to wait in the client");
    assert.equal(server.started.length, 1, "one call holds the one slot; the other waits in the client");
  } finally {
    for (const name of names) server.release(name);
  }
  assert.deepEqual(await Promise.all(calls), names.map((name) => `answer to ${name}`));
  assert.equal(server.peak, 1);
}));
