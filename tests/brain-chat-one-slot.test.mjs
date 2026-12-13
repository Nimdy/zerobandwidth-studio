/**
 * A 4B WITH ONE SLOT IS WAITED FOR IN THE CLIENT, NOT INSIDE ITSELF (2026-11-23, MEASURED_REFERENCE §8dr).
 *
 * The Spark 4B now runs `-np 1 -fa off`. llama-server queues a second request behind the first INSIDE itself, where
 * the caller's timeout is already running: a Director turn behind a story proposal would spend its 180 s there and
 * fail. So the client caps the chat server at its own /props `total_slots`, as it already did the planner: the second
 * caller waits in `reserveForCall`, reports it (`onCapacityWait`, which the Director shows as "waiting-capacity"), and
 * its timeout starts only once it holds the slot. A 4B whose /props does not answer is not capped, as before.
 *
 * Held against a fake llama-server that queues the way the real one does (tests/fake-llama-slots.mjs), so a call the
 * client let through early spends its timeout there and fails, exactly as it would on the Spark.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fakeLlamaServer, fresh, until } from "./fake-llama-slots.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "brain-chat-one-slot-"));
const dataDir = path.join(sandbox, "data");
const outputDir = path.join(sandbox, "outputs");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
process.env.BRAIN_URL = "http://chat.test";
/* The Spark's pin, as its Next unit carries it: the 4B is capped at its slots only there (`brainSlotCapped`). */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

/* The Director's reply from tests/director-motion-proposal.test.mjs, which its validators accept. */
const DIRECTOR_REPLY = "I suggest revising only the motion instruction and keeping the opening image. Review the exact proposal before saving it; no animation is authorized.";
const fake = fakeLlamaServer({ slots: 8, propsSlots: 1, held: (name) => !name.includes("Shot 3"), reply: (name) => name.includes("Shot 3") ? DIRECTOR_REPLY : `answer to ${name}` });
globalThis.fetch = fake.fetch;
const { server } = fake;
after(() => server.close());

const { brainChat, brainBudgetSnapshot, BrainError } = await import("@/lib/brain/client");
const ask = (name) => [{ role: "user", content: name }];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/* A call whose rejection a failed assertion might leave unawaited is marked handled; awaiting it still throws. */
const pending = (promise) => { promise.catch(() => {}); return promise; };

test("a 4B whose /props does not answer is not capped: five calls reach it at once, as before", async () => {
  /* First in the file on purpose: nothing has cached the 4B's /props yet. */
  await fresh(server, brainBudgetSnapshot, 8);
  server.propsDown = true;
  let waits = 0;
  const names = ["u1", "u2", "u3", "u4", "u5"];
  const calls = names.map((name) => pending(brainChat(ask(name), { maxTokens: 50, onCapacityWait: () => { waits += 1; } })));
  try {
    await until(() => server.arrived.length === 5, "all five calls to reach the server");
    assert.equal(waits, 0, "nothing waited in the client for a slot count it could not read");
    assert.equal(server.peak, 5);
  } finally {
    for (const name of names) server.release(name);
    server.propsDown = false;
  }
  assert.deepEqual(await Promise.all(calls), names.map((name) => `answer to ${name}`));
});

test("with one slot a second call waits in the client, says so, and keeps its whole timeout for its own answer", async () => {
  await fresh(server, brainBudgetSnapshot, 1);
  const holder = pending(brainChat(ask("holder"), { maxTokens: 50, timeoutMs: 5_000 }));
  await until(() => server.started.includes("holder"), "the first call to hold the slot");

  let waits = 0;
  const timing = {};
  let settled = null;
  server.release("second"); /* it answers at once when it runs; only the wait before it is under test */
  const second = pending(brainChat(ask("second"), {
    maxTokens: 50, timeoutMs: 150,
    onCapacityWait: () => { waits += 1; },
    onTiming: (observation) => Object.assign(timing, observation),
  }).then((text) => { settled = { text }; return text; }, (error) => { settled = { error }; throw error; }));

  /* Twice the second call's own timeout, while the slot stays taken. */
  await sleep(300);
  assert.equal(settled, null, `the second call is still waiting, its 150 ms timeout unspent (it ended: ${settled?.error?.message ?? settled?.text})`);
  assert.ok(!server.arrived.includes("second"), "it never reached the server, so the server's queue could not spend its timeout");
  assert.ok(waits >= 1, "the wait was reported, which the Director shows as waiting-capacity");
  assert.deepEqual(brainBudgetSnapshot().waiting, 1);

  server.release("holder");
  assert.equal(await holder, "answer to holder");
  assert.equal(await second, "answer to second", "it answered after waiting longer than its own timeout");
  assert.ok(timing.budgetWaitMs >= 290, `its wait is recorded as budgetWaitMs (${timing.budgetWaitMs} ms), outside its timeout`);
  assert.deepEqual(server.started, ["holder", "second"]);
  assert.equal(server.peak, 1, "the server never held two calls");
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});

test("with one slot, a call whose own answer outlasts its timeout still fails as a timeout", async () => {
  /* The cap moves the wait, not the bound: the timeout still ends a call that is too slow once it runs. */
  await fresh(server, brainBudgetSnapshot, 1);
  await assert.rejects(brainChat(ask("slow"), { maxTokens: 50, timeoutMs: 80 }),
    (error) => error instanceof BrainError && error.status === 504 && /within 80ms/.test(error.message));
  server.release("slow");
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});

/* ---------------------------------------------------------------- through the Director */

const IMAGE = Buffer.from("an immutable synthetic opening image\n");
const keyframe = ref("opening.png", "one-slot");
const revision = "2026-10-20T12:00:00.000Z";

async function directorFixture() {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(path.join(outputDir, keyframe.subfolder), { recursive: true });
  await fs.writeFile(path.join(outputDir, keyframe.subfolder, keyframe.filename), IMAGE);
  const shot = { ...mkShot({ id: "motion-shot", index: 3, label: "Instability", prompt: "The light form remains right of the human and the floor crystal.", keyframe,
    castMemberIds: ["human", "light"] }), motionPrompt: "The light form ripples while the human watches the crystal.", createdAt: revision, updatedAt: revision };
  const next = { ...mkShot({ id: "following-shot", index: 4, label: "Guidance", prompt: "The hand is near the crystal." }),
    motionPrompt: "The human reaches above the crystal while the light form hovers beside his palm.", createdAt: revision, updatedAt: revision };
  const project = mkProject([shot, next], { id: "one-slot-project", name: "Crystal chamber", kind: "visual", castPolicy: "ensemble",
    brief: "Earlier outline: a human and a light being meet.", treatment: "A human reaches toward a crystal while a light being guides his hand.", createdAt: revision, updatedAt: revision,
    castDescriptors: { human: { name: "Arin" }, light: { name: "Luma" } } });
  await fs.writeFile(path.join(dataDir, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
}

test("a Director turn behind another 4B call shows waiting-capacity, reaches the 4B only once the slot frees, and answers", async () => {
  await directorFixture();
  const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
  const { startRoomPass } = await import("@/lib/brain/room-pass");
  const store = await import("@/lib/projects/store");
  const project = await store.getProjectReadOnly("one-slot-project");
  await fresh(server, brainBudgetSnapshot, 1);

  /* A long 4B call already holds the one slot: a story proposal, a scene writer. */
  const proposal = pending(brainChat(ask("story proposal"), { maxTokens: 50, timeoutMs: 5_000 }));
  await until(() => server.started.includes("story proposal"), "the proposal to hold the slot");

  const phases = [];
  const turn = pending(answerDirectorConversation({
    project, focusShot: project.shots[0], turns: [], fieldSummary: "Existing opening and saved motion.",
    text: "Suggest revised motion for Shot 3: the human crouches, his hand stops short of the crystal, and the light being stays separate.",
    onExecution: (patch) => { if (patch.phase && phases.at(-1) !== patch.phase) phases.push(patch.phase); },
  }, {
    health: async () => true, contextTokens: async () => 16384,
    countTokens: async (messages) => Math.ceil(messages.map((row) => row.content).join("\n").length / 4),
    listCharacters: async () => [], staleSketchPanelIds: async () => [],
    planningTable: async () => ({ body: { stages: [] } }), planningBuild: async () => ({ outcome: "blocked" }),
    startPass: startRoomPass, brain: brainChat,
  }));

  await until(() => phases.includes("waiting-capacity"), "the Director turn to report waiting-capacity");
  assert.deepEqual(server.arrived, ["story proposal"], "the Director's call waits in the client, not in the 4B's own queue");
  server.release("story proposal");
  assert.equal(await proposal, "answer to story proposal");
  const answered = await turn;
  assert.equal(answered.text, DIRECTOR_REPLY);
  assert.equal(answered.reading.modelInvoked, true);
  assert.ok(answered.reading.timings.budgetWaitMs > 0, "the wait is recorded in the turn's own timings");
  assert.deepEqual(server.started.map((name) => name.includes("Shot 3") ? "director" : name), ["story proposal", "director"]);
  assert.equal(server.peak, 1);
  assert.ok(phases.indexOf("waiting-capacity") < phases.indexOf("model-processing") || phases.indexOf("waiting-capacity") < phases.indexOf("generating"),
    `waiting-capacity comes before the model reads (${phases.join(", ")})`);
});

test("a Director turn that waits 300 s for the 4B is refused with its own sentence, sends nothing, and leaves the slot to its holder", async () => {
  /*
   * Step 3 review, 2026-11-24: the wait had no bound, so a turn behind a board's scene writers, or a holder that was not
   * finishing, waited for as long as they held the slot. The deadline now stops it at 300 s, and the client ends its wait
   * on that signal at once. The deadline runs on a manual clock here; the client and the fake 4B run on real time.
   */
  await directorFixture();
  const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
  const { startRoomPass } = await import("@/lib/brain/room-pass");
  const store = await import("@/lib/projects/store");
  const project = await store.getProjectReadOnly("one-slot-project");
  await fresh(server, brainBudgetSnapshot, 1);

  let now = 0, nextId = 1;
  const timers = new Map();
  const clock = {
    now: () => now,
    setTimeout: (callback, ms) => { const id = nextId++; timers.set(id, { at: now + ms, callback }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
  };
  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, row]) => row.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].callback();
    }
    now = end;
  };

  const holder = pending(brainChat(ask("scene writer"), { maxTokens: 50, timeoutMs: 5_000 }));
  await until(() => server.started.includes("scene writer"), "the scene writer to hold the slot");

  const phases = [];
  let settled = false;
  const turn = pending(answerDirectorConversation({
    project, focusShot: project.shots[0], turns: [], fieldSummary: "Existing opening and saved motion.",
    text: "Suggest revised motion for Shot 3: the human crouches, his hand stops short of the crystal, and the light being stays separate.",
    onExecution: (patch) => { if (patch.phase && phases.at(-1) !== patch.phase) phases.push(patch.phase); },
  }, {
    health: async () => true, contextTokens: async () => 16384,
    countTokens: async (messages) => Math.ceil(messages.map((row) => row.content).join("\n").length / 4),
    listCharacters: async () => [], staleSketchPanelIds: async () => [],
    planningTable: async () => ({ body: { stages: [] } }), planningBuild: async () => ({ outcome: "blocked" }),
    startPass: startRoomPass, brain: brainChat, deadlineTimers: clock,
  }).finally(() => { settled = true; }));

  try {
    await until(() => phases.includes("waiting-capacity"), "the Director turn to report waiting-capacity");
    advance(299_999);
    await sleep(50);
    assert.equal(settled, false, "under 300 s the turn still waits");
    advance(1);
    const answered = await Promise.race([turn, sleep(2_000).then(() => null)]);
    assert.ok(answered, "the stopped turn ended at once, without waiting for the holder's slot");
    assert.equal(answered.source, "failed");
    assert.equal(answered.reading.answerDeadline.stoppedBy, "capacity");
    assert.equal(answered.reading.answerDeadline.bounds.capacityWaitMs, 300_000);
    assert.equal(answered.reading.provenance.delivery.stoppedBy, "capacity");
    assert.equal(answered.reading.provenance.delivery.delivered, false);
    assert.match(answered.lead, /^Model request failed: The Director's language model was busy with other work for 300 s, so this question was not sent to it\. No model answer was accepted\./);
    assert.deepEqual(server.arrived, ["scene writer"], "nothing reached the 4B for the stopped turn");
    assert.deepEqual(brainBudgetSnapshot().waiting, 0, "the stopped turn left no waiter behind");
  } finally {
    server.release("scene writer");
  }
  assert.equal(await holder, "answer to scene writer", "the holder was untouched");
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});
