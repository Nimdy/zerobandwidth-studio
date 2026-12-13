/**
 * THE SYSTEM PAGE'S BRAIN START, STOP OR RESTART MAKES THE CLIENT READ THE 4B'S /props AGAIN (2026-11-23).
 *
 * The client caches the 4B's /props for the process, and it now caps the 4B at their `total_slots`
 * (tests/brain-chat-one-slot.test.mjs). The live change to `-np 1` is a restart of the 4B through
 * `POST /api/system/service {id:"brain", action:"restart"}` while Next keeps running. Had the cached four-slot answer
 * survived it, a second caller would have gone straight into the one-slot server's own queue with its timeout
 * running, the defect the cap exists to prevent. So the control path forgets the cached answer once the script has
 * run, whatever it reported. A restart made outside Next (a shell) is not seen; the RIG says to restart Next then.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fakeLlamaServer, fresh, until } from "./fake-llama-slots.mjs";

process.env.BRAIN_URL = "http://chat.test";
/* The Spark's pin, as its Next unit carries it: the 4B is capped at its slots only there (`brainSlotCapped`). */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const fake = fakeLlamaServer({ slots: 4, propsSlots: 4 });
globalThis.fetch = fake.fetch;
const { server } = fake;
after(() => server.close());

const { brainChat, brainBudgetSnapshot } = await import("@/lib/brain/client");
const { controlService } = await import("@/lib/system/services");
const ask = (name) => [{ role: "user", content: name }];
/* A call whose rejection a failed assertion might leave unawaited is marked handled; awaiting it still throws. */
const pending = (promise) => { promise.catch(() => {}); return promise; };

/** Runs `controlService` with the control script replaced: `effect` is what the script did to the fake 4B. */
async function control(id, action, { ok = true, effect = () => {} } = {}) {
  const original = childProcess.execFile;
  const calls = [];
  childProcess.execFile = (command, args, _options, callback) => {
    calls.push([command, ...args]);
    effect();
    callback(ok ? null : new Error("fixture refusal"), ok ? "brain online" : "", ok ? "" : "brain did not come up");
    return {};
  };
  syncBuiltinESMExports();
  try {
    return { result: await controlService(id, action), calls };
  } finally {
    childProcess.execFile = original;
    syncBuiltinESMExports();
  }
}

async function secondCallWaits(label) {
  const holder = pending(brainChat(ask(`${label} holder`), { maxTokens: 50, timeoutMs: 5_000 }));
  await until(() => server.started.includes(`${label} holder`), "the first call to hold the slot");
  let waits = 0;
  server.release(`${label} second`);
  const second = pending(brainChat(ask(`${label} second`), { maxTokens: 50, timeoutMs: 150, onCapacityWait: () => { waits += 1; } }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const reachedServer = server.arrived.includes(`${label} second`);
  server.release(`${label} holder`);
  await holder;
  const answer = await second.catch((error) => error);
  return { waits, reachedServer, answer };
}

test("after the System page restarts the 4B into one slot, the next call reads /props again and a second caller waits in the client", async () => {
  await fresh(server, brainBudgetSnapshot, 4);
  server.release("before");
  assert.equal(await brainChat(ask("before"), { maxTokens: 50 }), "answer to before", "the four-slot answer is now cached");
  const asked = server.propsAsked;

  const { result, calls } = await control("brain", "restart", { effect: () => { server.slots = 1; server.propsSlots = 1; } });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.ok(calls[0][1].endsWith("/brain/brain-server.sh") && calls[0][2] === "--restart");

  const { waits, reachedServer, answer } = await secondCallWaits("after");
  assert.equal(server.propsAsked, asked + 1, "the first call after the restart read the 4B's /props again, once");
  assert.equal(reachedServer, false, "the second caller did not enter the one-slot server's own queue");
  assert.ok(waits >= 1, "it waited in the client, where the Director shows waiting-capacity");
  assert.equal(answer, "answer to after second", `its 150 ms timeout started only once it held the slot (${answer?.message ?? answer})`);
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});

test("a refused start still forgets the cached /props, and another service's control does not", async () => {
  await fresh(server, brainBudgetSnapshot, 1);
  server.propsSlots = 1;
  server.release("warm");
  await brainChat(ask("warm"), { maxTokens: 50 });
  let asked = server.propsAsked;
  await control("vlm", "restart");
  server.release("after vlm");
  await brainChat(ask("after vlm"), { maxTokens: 50 });
  assert.equal(server.propsAsked, asked, "the VLM's restart leaves the 4B's /props cached");

  asked = server.propsAsked;
  const { result } = await control("brain", "start", { ok: false });
  assert.equal(result.ok, false);
  server.release("after refused start");
  await brainChat(ask("after refused start"), { maxTokens: 50 });
  assert.equal(server.propsAsked, asked + 1, "a script that failed may still have changed the 4B, so its /props are read again");
});

test("off the Spark a System-page restart of the 4B leaves its /props cached, as before", async () => {
  /* The 4B is capped only on the Spark pin (`brainSlotCapped`), so elsewhere, the frozen RTX 5090 lane included, its request sequence stays what it was. */
  await fresh(server, brainBudgetSnapshot, 4);
  server.propsSlots = 4;
  server.release("warm elsewhere");
  await brainChat(ask("warm elsewhere"), { maxTokens: 50 });
  const asked = server.propsAsked;
  process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";
  try {
    const { result } = await control("brain", "restart");
    assert.equal(result.ok, true);
    server.release("after restart elsewhere");
    await brainChat(ask("after restart elsewhere"), { maxTokens: 50 });
    assert.equal(server.propsAsked, asked, "no /props read was added");
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  }
});
