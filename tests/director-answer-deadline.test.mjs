/**
 * A REPLY THAT IS BEING WRITTEN IS NOT CUT OFF AT 180 s (wave 2 step 3, PT2). The Director evaluation's A7 had its first
 * piece at 124 s and A14 at 150 s, and both were cut mid-sentence by one fixed 180 s timer while their text was on
 * screen. The deadline's three bounds are read on node:test's mock clock, then through the conversation with a stub brain
 * that enforces the client's own timeout from its start and honours the abort signal, as the real client does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { directorAnswerDeadline, directorFirstWordBudgetMs, directorAnswerDeadlineBounds, DIRECTOR_ANSWER_PROMPT_READ_FLOOR_TPS } = await import("@/lib/director/answer-deadline");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
const { mkProject } = await import("./helpers.mjs");

test("the first-word budget grows with the prompt at the measured floor, and never falls below 180 s", () => {
  assert.equal(DIRECTOR_ANSWER_PROMPT_READ_FLOOR_TPS, 30, "more than three times below the slowest arm-B read (92.8 tok/s, decision run 2026-11-24)");
  assert.equal(directorFirstWordBudgetMs(1000), 180_000);
  assert.equal(directorFirstWordBudgetMs(2729), 180_000, "K5b's 2,729-token pack");
  assert.equal(directorFirstWordBudgetMs(4003), 180_000, "take 7's built pack");
  assert.equal(directorFirstWordBudgetMs(4096), 180_000, "a dead 4B on a full Spark pack is stopped at 180 s again, not 333 s");
  assert.equal(directorFirstWordBudgetMs(4500), 180_000);
  assert.equal(directorFirstWordBudgetMs(6000), 230_000, "a larger prompt still gets its reading time");
  for (const tokens of [0, 500, 2000, 4096, 9000]) assert.ok(directorFirstWordBudgetMs(tokens) >= 180_000, "never sooner than the 180 s every answer had before PT2");
  const bounds = directorAnswerDeadlineBounds(4003);
  assert.equal(bounds.clientTimeoutMs, 180_000 + 30_000 + 180_000 + 15_000, "the client's timeout is a backstop past all three bounds");
});

test("no piece at all: stopped at the first-word budget, with its sentence", context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(179_999);
  assert.equal(deadline.signal.aborted, false);
  context.mock.timers.tick(1);
  assert.equal(deadline.signal.aborted, true);
  assert.equal(deadline.stoppedBy(), "first-word");
  assert.match(deadline.reason(), /wrote no word within 180 s/);
  deadline.dispose();
});

test("a first piece at 150 s and a piece every 5 s until 260 s is never stopped", context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(150_000);
  let pieces = 1;
  deadline.onPieces(pieces);
  while (Date.now() < 260_000) { context.mock.timers.tick(5_000); deadline.onPieces(++pieces); }
  assert.equal(deadline.signal.aborted, false, "an answer still forming is not cut at 180 s");
  assert.equal(deadline.stoppedBy(), null);
  deadline.dispose();
  const seen = deadline.observed();
  assert.equal(seen.firstWordMs, 150_000);
  assert.equal(seen.quietMs, 5_000);
  assert.equal(seen.writingMs, 110_000);
  context.mock.timers.tick(600_000);
  assert.equal(deadline.signal.aborted, false, "a disposed deadline never fires");
});

test("pieces that stop at 200 s are stopped 30 s later, with the quiet sentence", context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(150_000);
  let pieces = 0;
  while (Date.now() < 200_000) { deadline.onPieces(++pieces); context.mock.timers.tick(5_000); }
  deadline.onPieces(++pieces);
  context.mock.timers.tick(29_999);
  assert.equal(deadline.signal.aborted, false);
  context.mock.timers.tick(1);
  assert.equal(deadline.stoppedBy(), "quiet");
  assert.equal(Date.now(), 230_000);
  assert.match(deadline.reason(), /stopped writing for 30 s/);
  deadline.dispose();
});

test("steady pieces are stopped 180 s after the first one, with the writing sentence", context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(20_000);
  let pieces = 0;
  while (!deadline.signal.aborted) { deadline.onPieces(++pieces); context.mock.timers.tick(1_000); }
  assert.equal(deadline.stoppedBy(), "writing");
  assert.equal(Date.now(), 200_000, "180 s after the first piece at 20 s");
  assert.match(deadline.reason(), /still writing 180 s after its first word/);
  deadline.dispose();
});

test("a wait for capacity pauses the first-word clock, and the reservation starts it again", context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(10_000);
  deadline.capacityWait();
  context.mock.timers.tick(290_000);
  assert.equal(deadline.signal.aborted, false, "a call queued behind another 4B caller is waiting, not failing to write");
  deadline.reservationGranted();
  context.mock.timers.tick(179_999);
  assert.equal(deadline.signal.aborted, false, "the capacity clock stopped when the call got its slot");
  context.mock.timers.tick(1);
  assert.equal(deadline.stoppedBy(), "first-word");
  deadline.dispose();
});

test("a wait for capacity is stopped at 300 s, before anything is sent, with its own sentence (step 3 review)", context => {
  /* Without this bound a turn waited for as long as the calls ahead of it held the 4B's one slot. */
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  assert.equal(deadline.bounds.capacityWaitMs, 300_000);
  context.mock.timers.tick(10_000);
  deadline.capacityWait();
  context.mock.timers.tick(299_999);
  assert.equal(deadline.signal.aborted, false, "a turn behind one healthy story proposal (its own timeout is 300 s) still waits");
  context.mock.timers.tick(1);
  assert.equal(deadline.signal.aborted, true);
  assert.equal(deadline.stoppedBy(), "capacity");
  assert.equal(deadline.reason(), "The Director's language model was busy with other work for 300 s, so this question was not sent to it.");
  deadline.reservationGranted();
  assert.equal(deadline.stoppedBy(), "capacity", "a reservation reported after the stop changes nothing");
  deadline.dispose();
});

test("the client's repeated wait reports arm the capacity clock once, so they cannot extend the wait", context => {
  /* The client reports each wake that still finds no room (`reserveBrainTokens`); each report must not restart 300 s. */
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  deadline.capacityWait();
  for (let i = 0; i < 5; i += 1) { context.mock.timers.tick(50_000); deadline.capacityWait(); }
  assert.equal(deadline.signal.aborted, false);
  context.mock.timers.tick(50_000);
  assert.equal(deadline.stoppedBy(), "capacity", "stopped 300 s after the wait began, not 300 s after its last report");
  assert.equal(Date.now(), 300_000);
  deadline.dispose();
});

/* ── Through the conversation: a manual clock the stub brain drives, as the real client streams. ── */
function manualClock() {
  let now = 0, next = 1;
  const timers = new Map();
  const advance = ms => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, row]) => row.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].callback();
    }
    now = end;
  };
  return { now: () => now, advance,
    setTimeout: (callback, ms) => { const id = next++; timers.set(id, { at: now + ms, callback }); return id; },
    clearTimeout: id => { timers.delete(id); } };
}

/* A stub of the brain client: its timeout runs from its own start, it honours the signal, and it streams on the clock. */
function stubBrain(clock, { firstAt, every = 5_000, doneAt, text = "Keep the opening wide and let her walk into it." }) {
  const calls = [];
  const brain = async (_messages, opts = {}) => {
    calls.push(opts);
    const start = clock.now();
    const check = () => {
      if (opts.signal?.aborted) throw new Error("The brain's answer broke off.");
      if (opts.timeoutMs !== undefined && clock.now() - start >= opts.timeoutMs) throw new Error(`Brain did not answer within ${opts.timeoutMs}ms.`);
    };
    const until = target => { while (clock.now() < target) { clock.advance(Math.min(1_000, target - clock.now())); check(); } };
    if (firstAt === null) { until(start + 900_000); check(); return ""; }
    until(start + firstAt);
    let pieces = 0;
    for (;;) {
      pieces += 1; opts.onProgress?.({ pieces, reading: false, answerText: text.slice(0, pieces) });
      if (clock.now() - start >= doneAt) break;
      until(Math.min(start + doneAt, clock.now() + every));
    }
    check();
    return text;
  };
  return { brain, calls };
}

function conversation(clock, brain) {
  const project = { ...mkProject([]), id: "deadline-project", name: "Deadline", treatment: "She walks to the jetty and watches the still water." };
  const pass = { id: "deadline-pass", pass: "director", projectId: project.id, calls: [], attempt() {}, finish() {} };
  const deps = { health: async () => true, contextTokens: async () => 16_384, countTokens: async () => 1000, brain,
    startPass: (_input, d) => ({ ...pass, chat: (messages, options) => d.brain(messages, options) }),
    listCharacters: async () => [], staleSketchPanelIds: async () => [], deadlineTimers: clock };
  return { input: { project, text: "Suggest a calmer opening for the film.", focusShot: null, turns: [], fieldSummary: "" }, deps };
}

test("through the conversation, an answer whose first piece comes at 150 s and ends at 230 s is shown", async () => {
  const clock = manualClock(), stub = stubBrain(clock, { firstAt: 150_000, doneAt: 230_000 });
  const { input, deps } = conversation(clock, stub.brain);
  const answer = await answerDirectorConversation(input, deps);
  assert.equal(answer.source, "director", answer.text);
  assert.equal(answer.text, "Keep the opening wide and let her walk into it.");
  assert.ok(stub.calls[0].signal, "the call carries the deadline's signal");
  assert.ok(stub.calls[0].timeoutMs > 230_000, "the client's own timeout is a backstop, never the deadline");
  assert.equal(answer.reading.answerDeadline.stoppedBy, null);
  assert.equal(answer.reading.answerDeadline.firstWordMs, 150_000);
});

test("through the conversation, a silent brain fails at the first-word budget and says which bound it was", async () => {
  const clock = manualClock(), stub = stubBrain(clock, { firstAt: null });
  const { input, deps } = conversation(clock, stub.brain);
  const answer = await answerDirectorConversation(input, deps);
  assert.equal(answer.source, "failed");
  assert.equal(answer.reading.answerDeadline.stoppedBy, "first-word", "a timeout is read from the typed field");
  assert.match(answer.reading.error, /wrote no word within 180 s/);
  assert.doesNotMatch(answer.reading.error, /broke off/, "the client's sentence for an abort is not the reason");
  assert.equal(answer.roomPassId, "deadline-pass", "a Room Pass is set, so the turn stays retryable");
  assert.equal(clock.now(), 180_000, "stopped at the first-word bound, not later");
});
