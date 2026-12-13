/**
 * A 4B WITH FOUR SLOTS RUNS FOUR CALLS AT ONCE, AS IT ALWAYS DID (2026-11-23). On the Spark the client now caps the chat
 * server at its /props `total_slots` (tests/brain-chat-one-slot.test.mjs holds why), so this pins the other side: at
 * llama.cpp's own four slots nothing that ran at once before waits now, and only a fifth call, which used to queue
 * inside llama-server with its timeout running, waits in the client instead. Off the Spark nothing waits in the client
 * (tests/brain-chat-off-spark.test.mjs).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fakeLlamaServer, fresh, until } from "./fake-llama-slots.mjs";

process.env.BRAIN_URL = "http://chat.test";
/* The Spark's pin, as its Next unit carries it: the 4B is capped at its slots only there (`brainSlotCapped`). */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const fake = fakeLlamaServer({ slots: 4, propsSlots: 4 });
globalThis.fetch = fake.fetch;
const { server } = fake;
after(() => server.close());

const { brainChat, brainBudgetSnapshot } = await import("@/lib/brain/client");
const ask = (name) => [{ role: "user", content: name }];
/* A call whose rejection a failed assertion might leave unawaited is marked handled; awaiting it still throws. */
const pending = (promise) => { promise.catch(() => {}); return promise; };

test("with four slots four calls reach the 4B at once and none waits in the client", async () => {
  await fresh(server, brainBudgetSnapshot, 4);
  let waits = 0;
  const timings = [];
  const names = ["a", "b", "c", "d"];
  const calls = names.map((name) => pending(brainChat(ask(name), { maxTokens: 50, onCapacityWait: () => { waits += 1; }, onTiming: (timing) => timings.push(timing) })));
  try {
    await until(() => server.started.length === 4, "four calls to run at once");
    assert.equal(waits, 0);
    assert.equal(server.peak, 4);
  } finally {
    for (const name of names) server.release(name);
  }
  assert.deepEqual(await Promise.all(calls), names.map((name) => `answer to ${name}`));
  assert.equal(timings.filter((timing) => "budgetWaitMs" in timing).length, 4);
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});

test("with four slots a fifth call waits in the client, not in the 4B's own queue", async () => {
  await fresh(server, brainBudgetSnapshot, 4);
  const names = ["p", "q", "r", "s"];
  const four = names.map((name) => pending(brainChat(ask(name), { maxTokens: 50 })));
  await until(() => server.started.length === 4, "four calls to hold the four slots");
  let waits = 0;
  server.release("fifth");
  const fifth = pending(brainChat(ask("fifth"), { maxTokens: 50, timeoutMs: 150, onCapacityWait: () => { waits += 1; } }));
  await until(() => waits >= 1, "the fifth call to wait in the client");
  assert.ok(!server.arrived.includes("fifth"));
  await new Promise((resolve) => setTimeout(resolve, 250));
  server.release("p");
  assert.equal(await fifth, "answer to fifth", "its 150 ms timeout started only once it held a slot");
  for (const name of names) server.release(name);
  await Promise.all(four);
  assert.equal(server.peak, 4);
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});
