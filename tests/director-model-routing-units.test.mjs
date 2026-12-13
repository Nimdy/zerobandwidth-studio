/**
 * THE DIRECTOR'S MODEL ROUTING, PIECE BY PIECE (wave 2 U6). The route-level behaviour is tests/director-model-routing;
 * this file holds each owner on its own: the selection table, the residency owner's read-only answer, the planner's
 * give-way registry and the client's claim, the deadline's second attempt, the routed calls, the plain words, the host
 * scope and the value the routing ships with. No model is reached: the client meets a stub at its HTTP boundary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

process.env.BRAIN_URL = "http://chat.test";
process.env.BRAIN_PLANNER_URL = "http://planner.test";

const routing = await import("@/lib/director/model-routing");
const { DIRECTOR_MODEL_ROUTING, DIRECTOR_MODEL_ROUTING_LANES, DIRECTOR_MODEL_ROUTING_LANE_NAMES } = await import("@/lib/director/model-routing-mode");
const residency = await import("@/lib/projects/planner-residency");
const yieldRegistry = await import("@/lib/brain/planner-yield");
const client = await import("@/lib/brain/client");
const { directorAnswerDeadline } = await import("@/lib/director/answer-deadline");
const { directorModelRouteWords } = await import("@/lib/director/model-routing-words");
const profiles = await import("@/lib/system/hardware/profiles");
const services = await import("@/lib/system/services");

/* ------------------------------------------------------------ what ships */

test("the routing is on for the general answer, the first conversation and the Editor's proposal, and the planner's row says so", () => {
  assert.equal(DIRECTOR_MODEL_ROUTING, "on");
  assert.deepEqual([...DIRECTOR_MODEL_ROUTING_LANES], ["general", "first-conversation", "editor"], "the Editor's proposal is routed (C2E); the story writer stays on the 4B");
  assert.deepEqual([...DIRECTOR_MODEL_ROUTING_LANE_NAMES], ["general", "first-conversation", "story", "editor"]);
  assert.match(services.plannerChatWords(), /uses it for its answers, its first replies and its edit proposals only when it is already loaded and idle, never starts it/);
  assert.ok(services.SERVICES.find((row) => row.id === "planner").description.endsWith(` ${services.plannerChatWords()}`), "the System page's words match the value");
  assert.equal(services.plannerChatWords("off", ["general", "first-conversation"]), "Chat stays on the 4B.", "off with lanes is off");
  assert.equal(services.plannerChatWords("on", []), "Chat stays on the 4B.", "on with no lane is off");
});

test("the routing's mode is a constant with no runtime switch, and no product file opens its test seam", () => {
  /* The staging boundary, as the planner guard's is kept (tests/planner-guard-mode): activation is a reviewed commit. */
  const files = [];
  const walk = (dir) => { for (const entry of readdirSync(dir)) { const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full); else if (/\.(ts|tsx|mjs|js|sh|py)$/.test(entry)) files.push(full); } };
  for (const dir of ["app", "lib", "components", "scripts", "brain"]) walk(path.join(process.cwd(), dir));
  assert.ok(files.length > 100);
  const seam = files.filter((file) => !file.endsWith(path.join("lib", "director", "model-routing.ts")) && /setDirectorModelRoutingForTests\(/.test(readFileSync(file, "utf8")));
  assert.deepEqual(seam, [], "only the tests open the seam");
  const source = readFileSync(path.join(process.cwd(), "lib", "director", "model-routing-mode.ts"), "utf8");
  assert.match(source, /^export const DIRECTOR_MODEL_ROUTING: DirectorModelRoutingMode = "(off|on)";$/m, "a constant, not a reading");
  assert.match(source, /^export const DIRECTOR_MODEL_ROUTING_LANES: readonly DirectorModelRoutingLane\[\] = Object\.freeze\(\[[^\]]*\]\);$/m, "the lanes too");
  assert.doesNotMatch(source, /process\.env|^import /m, "nothing sets it at run time");
});

test("only the DGX Spark may route a Director turn to the planner", () => {
  assert.deepEqual([...profiles.DIRECTOR_PLANNER_ROUTING_PROFILES], ["dgx-spark"]);
  assert.deepEqual(profiles.FIRST_PARTY_PROFILE_IDS.map((id) => [id, profiles.directorPlannerRoutingAllowed(id)]),
    [["rtx5090", false], ["dgx-spark", true], ["generic-nvidia", false]]);
});

/* ------------------------------------------------------------ the choice */

const spark = { mode: "on", lanes: ["general", "first-conversation", "story", "editor"], profile: () => "dgx-spark", plannerWorkInFlight: () => false, plannerStopping: () => false };
const select = (deps, lane = "general") => routing.selectDirectorModel(lane, deps);

test("the selection table: off, off the Spark, every reason for the 4B, and the 35B only when loaded and idle", async () => {
  let read = 0;
  const counted = (answer) => async () => { read += 1; return answer; };
  assert.equal(await select({ ...spark, mode: "off", availability: counted({ available: true }) }), null, "off: today's turn");
  for (const lane of ["story", "editor"]) assert.equal(await select({ ...spark, lanes: ["general", "first-conversation"], availability: counted({ available: true }) }, lane), null, `${lane}: not listed`);
  assert.equal((await select({ ...spark, lanes: ["general", "first-conversation"], availability: async () => ({ available: true }) }, "first-conversation")).role, "planner", "a listed lane is routed");
  read = 0;
  for (const profile of ["rtx5090", "generic-nvidia"]) assert.equal(await select({ ...spark, profile: () => profile, availability: counted({ available: true }) }), null, profile);
  assert.equal(read, 0, "off, or off the Spark, nothing is read about the planner");
  const rows = [
    [{ available: true }, false, "planner", "planner-idle"],
    [{ available: false, why: "not-configured" }, false, "chat", "planner-not-configured"],
    [{ available: false, why: "planning" }, false, "chat", "planning-pass"],
    [{ available: false, why: "renders" }, false, "chat", "renders"],
    [{ available: false, why: "gpu" }, false, "chat", "gpu-work"],
    [{ available: false, why: "not-up" }, false, "chat", "planner-not-loaded"],
    [{ available: true }, true, "chat", "planner-busy"],
    [{ available: true }, "stopping", "chat", "planner-stopping"],
  ];
  for (const [availability, work, role, basis] of rows) {
    const chosen = await select({ ...spark, availability: async () => availability, plannerWorkInFlight: () => work === true, plannerStopping: () => work === "stopping" });
    assert.deepEqual([chosen.role, chosen.basis], [role, basis], JSON.stringify(availability));
    assert.match(chosen.reason, role === "planner" ? /loaded and idle, so it answered/ : /the 4B chat model answered/);
    assert.doesNotMatch(chosen.reason, /\.gguf|:\d{4}|\//, "plain words: no file, port or path");
  }
  const unreadable = await select({ ...spark, availability: async () => { throw new Error("SQLITE_BUSY"); } });
  assert.deepEqual([unreadable.role, unreadable.basis], ["chat", "planner-unreadable"]);
});

/* --------------------------------------------- the residency owner's answer */

test("the residency owner's answer reads in order, stops at the first reason, and never starts, stops or waits", async () => {
  const reads = [];
  const deps = (over) => ({ configured: () => { reads.push("configured"); return true; }, activePlanningPasses: () => { reads.push("passes"); return []; },
    activeLedgerJobs: () => { reads.push("ledger"); return []; }, activeLabDrivers: () => { reads.push("lab"); return []; },
    plannerUp: async () => { reads.push("up"); return true; },
    startPlanner: async () => { throw new Error("started"); }, stopPlanner: async () => { throw new Error("stopped"); },
    sleep: async () => { throw new Error("waited"); }, ...over });
  const answer = async (over) => { reads.length = 0; return { result: await residency.plannerTurnAvailability(deps(over)), reads: [...reads] }; };
  assert.deepEqual(await answer({}), { result: { available: true }, reads: ["configured", "passes", "ledger", "lab", "up"] });
  assert.deepEqual(await answer({ configured: () => { reads.push("configured"); return false; } }), { result: { available: false, why: "not-configured" }, reads: ["configured"] });
  assert.deepEqual(await answer({ activePlanningPasses: () => { reads.push("passes"); return [{ id: "queued-pass", status: "queued" }]; } }),
    { result: { available: false, why: "planning" }, reads: ["configured", "passes"] }, "a queued pass counts, and the planner is not asked");
  assert.deepEqual((await answer({ activeLedgerJobs: () => [{ kind: "render-chain", jobClass: "cpu", resourceType: null, payload: {} }] })).result, { available: false, why: "renders" });
  assert.deepEqual((await answer({ activeLabDrivers: () => ["lab ladder x"] })).result, { available: false, why: "renders" });
  assert.deepEqual((await answer({ activeLedgerJobs: () => [{ kind: "workflow-package", jobClass: "gpu", resourceType: "storyboard-sketch", payload: {} }] })).result,
    { available: false, why: "gpu" });
  assert.deepEqual(await answer({ plannerUp: async () => { reads.push("up"); return false; } }), { result: { available: false, why: "not-up" }, reads: ["configured", "passes", "ledger", "lab", "up"] });
});

/* ------------------------------------------- the give-way registry, and the client's claim */

test("planner work makes every Director turn on the planner give way at once, and a turn cannot enter while work runs", () => {
  const gave = [];
  const a = yieldRegistry.enterPlannerTurn((why) => gave.push(`a:${why}`)), b = yieldRegistry.enterPlannerTurn((why) => gave.push(`b:${why}`));
  assert.ok(a.entered && b.entered);
  assert.equal(yieldRegistry.plannerTurnsInFlight(), 2);
  const work = yieldRegistry.claimPlannerForWork();
  assert.ok(work.entered);
  assert.deepEqual(gave, ["a:planning-work", "b:planning-work"], "synchronously, inside the claim");
  assert.equal(yieldRegistry.plannerTurnsInFlight(), 0);
  assert.equal(yieldRegistry.plannerWorkInFlight(), true);
  const refused = yieldRegistry.enterPlannerTurn(() => gave.push("c"));
  assert.deepEqual([refused.entered, refused.why], [false, "planning-work"], "no turn enters while work is in flight");
  work.leave(); work.leave();
  assert.equal(yieldRegistry.plannerWorkInFlight(), false, "a second leave changes nothing");
  const d = yieldRegistry.enterPlannerTurn(() => gave.push("d"));
  d.leave();
  yieldRegistry.claimPlannerForWork().leave();
  assert.deepEqual(gave, ["a:planning-work", "b:planning-work"], "a turn that left is not called");
});

test("a stop ends every planner call at once, turns giving way and work ending with its words, and nothing enters until it is let go", () => {
  const seen = [];
  const turn = yieldRegistry.enterPlannerTurn((why) => seen.push(`turn:${why}`));
  const lab = yieldRegistry.claimPlannerForWork((words) => seen.push(`lab:${words}`));
  assert.equal(turn.entered, true, "precondition");
  const late = yieldRegistry.enterPlannerTurn((why) => seen.push(`late:${why}`));
  assert.equal(late.entered, false, "precondition: work was in flight");
  const release = yieldRegistry.holdPlannerForStop("released", "The planner brain was released for a still.");
  assert.deepEqual(seen, ["turn:planning-work", "lab:The planner brain was released for a still."], "the work's own words; the turn had already given way to the work");
  assert.equal(yieldRegistry.plannerStopping(), true);
  const blocked = yieldRegistry.claimPlannerForWork(() => seen.push("never"));
  assert.deepEqual([blocked.entered, blocked.why, blocked.words], [false, "released", "The planner brain was released for a still."], "new work is refused with the stop's words");
  const blockedTurn = yieldRegistry.enterPlannerTurn(() => seen.push("never"));
  assert.deepEqual([blockedTurn.entered, blockedTurn.why], [false, "released"]);
  release(); release();
  assert.equal(yieldRegistry.plannerStopping(), false);
  const after = yieldRegistry.enterPlannerTurn((why) => seen.push(`after:${why}`));
  assert.equal(after.entered, true, "let go: turns enter again");
  const stopped = yieldRegistry.holdPlannerForStop("stopped", "Stopped from the System page.");
  assert.deepEqual(seen.at(-1), "after:stopped", "a turn in flight gives way to the stop, saying which");
  stopped();
  lab.leave();
});

test("a callback that throws cannot keep a stop registered or a claim counted: the release is returned and the others are still told", (context) => {
  context.mock.method(console, "error", () => undefined);
  const told = [];
  const bad = yieldRegistry.enterPlannerTurn(() => { throw new Error("a turn's abort threw"); });
  const good = yieldRegistry.enterPlannerTurn((why) => told.push(`turn:${why}`));
  assert.ok(bad.entered && good.entered);
  /* A claim whose notification throws still returns its entry, so it can be left. */
  const work = yieldRegistry.claimPlannerForWork(() => { throw new Error("a call's ending threw"); });
  assert.equal(work.entered, true);
  assert.deepEqual(told, ["turn:planning-work"], "the other turn was still told");
  const other = yieldRegistry.claimPlannerForWork((words) => told.push(`work:${words}`));
  let release = null;
  assert.doesNotThrow(() => { release = yieldRegistry.holdPlannerForStop("released", "released for a still"); }, "the stop returns its release");
  assert.deepEqual(told, ["turn:planning-work", "work:released for a still"], "and every other call was still ended");
  assert.equal(yieldRegistry.claimPlannerForWork().entered, false, "refused during the stop, as ever");
  release();
  assert.equal(yieldRegistry.plannerStopping(), false, "let go: nothing is refused once the stop is done");
  work.leave(); other.leave();
  const after = yieldRegistry.claimPlannerForWork();
  assert.equal(after.entered, true);
  after.leave();
  assert.equal(yieldRegistry.plannerWorkInFlight(), false);
  assert.equal(console.error.mock.calls.length, 2, "both throws were logged");
});

/*
 * ONE REGISTRY ACROSS BUNDLES. Next evaluates a module once per bundle: the planning runner (instrumentation) and the
 * Director route each get their own copy of planner-yield.ts. A second copy, evaluated again in this process the way
 * tests/gpu-worker-successor-runs loads a hot-reload successor, must see the first copy's turns, work and stops.
 */
test("a claim in one module copy makes a turn entered in another give way, and a stop in either holds both", async () => {
  const second = await import(new URL("../lib/brain/planner-yield.ts?copy=route-bundle", import.meta.url).href);
  assert.notEqual(second, yieldRegistry, "two module instances, one process");
  const gave = [];
  const turn = second.enterPlannerTurn((why) => gave.push(why));
  assert.equal(turn.entered, true);
  assert.equal(yieldRegistry.plannerTurnsInFlight(), 1, "the runner's copy sees the route's turn");
  const work = yieldRegistry.claimPlannerForWork();
  assert.deepEqual(gave, ["planning-work"], "work claimed in the runner's copy ends the route's turn at once");
  assert.equal(second.plannerWorkInFlight(), true);
  assert.equal(second.enterPlannerTurn(() => gave.push("late")).entered, false, "and keeps the route's next turn out");
  work.leave();
  const release = second.holdPlannerForStop("released", "released for a still");
  assert.equal(yieldRegistry.claimPlannerForWork().entered, false, "a stop in the route's copy refuses work in the runner's");
  release();
  assert.equal(yieldRegistry.plannerStopping(), false);
});

function stubModels() {
  const seen = [];
  seen.fail = false;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    seen.push({ host: u.host, path: u.pathname, body: init.body ? JSON.parse(init.body) : null, work: yieldRegistry.plannerWorkInFlight() });
    if (seen.fail && u.pathname === "/v1/chat/completions") return new Response("the planner fell over", { status: 500 });
    /* Like llama.cpp reading a prompt: nothing is sent until the client disconnects. */
    if (seen.hold && u.pathname === "/v1/chat/completions") return new Response(new ReadableStream({ start(controller) {
      init.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")), { once: true }); } }),
      { headers: { "content-type": "text/event-stream" } });
    if (u.pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 65_536 }, total_slots: 1, model_path: `/m/${u.host}.gguf` });
    if (u.pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    if (u.pathname === "/v1/chat/completions") return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      { headers: { "content-type": "text/event-stream" } });
    throw new Error(`unexpected ${u}`);
  };
  return seen;
}

test("the client: a planner call that is not a Director turn claims the planner; a turn's call and the chat brain's do not", async () => {
  const seen = stubModels();
  const gave = [];
  const { leave } = yieldRegistry.enterPlannerTurn(() => gave.push("turn"));
  await client.brainChatResult([{ role: "user", content: "x" }], { role: "chat" });
  assert.deepEqual(gave, [], "the chat brain claims nothing");
  await client.brainChatResult([{ role: "user", content: "x" }], { role: "planner", yieldToPlannerWork: true });
  assert.deepEqual(gave, [], "a Director turn's own call does not make turns give way");
  const pass = client.brainChatResult([{ role: "user", content: "x" }], { role: "planner", thinking: true });
  assert.deepEqual(gave, ["turn"], "a planning pass's call makes the turn give way before it sends anything");
  await pass;
  leave();
  const completions = seen.filter((row) => row.path === "/v1/chat/completions");
  assert.deepEqual(completions.map((row) => [row.host, row.work]), [["chat.test", false], ["planner.test", false], ["planner.test", true]],
    "the pass's request is sent while it holds its claim");
  for (const row of completions) assert.equal("yieldToPlannerWork" in row.body, false, "the flag is never part of a request");
  assert.equal(yieldRegistry.plannerWorkInFlight(), false, "the claim is released when the call ends");
  seen.fail = true;
  await assert.rejects(client.brainChatResult([{ role: "user", content: "x" }], { role: "planner" }));
  assert.equal(yieldRegistry.plannerWorkInFlight(), false, "and when it fails");
});

test("the client: planner work in flight when the planner is stopped ends at once with the stop's words; work during the stop is never sent", async () => {
  const seen = stubModels();
  seen.hold = true;
  const WORDS = "The planner brain was released for a still, so this call to it was stopped and nothing it wrote was used.";
  const lab = client.brainChatResult([{ role: "user", content: "a Lab prompt" }], { role: "planner", maxTokens: 50 });
  for (let i = 0; i < 500 && !seen.some((row) => row.path === "/v1/chat/completions"); i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.ok(seen.some((row) => row.path === "/v1/chat/completions"), "precondition: the call is reading its prompt");
  const release = yieldRegistry.holdPlannerForStop("released", WORDS);
  try {
    await assert.rejects(lab, (error) => error instanceof client.BrainError && error.code === "not-running" && error.message === WORDS, "ended with the stop's own words, not left lingering");
    const sent = seen.length;
    await assert.rejects(client.brainChatResult([{ role: "user", content: "another" }], { role: "planner" }), (error) => error.code === "not-running" && error.message === WORDS);
    assert.equal(seen.length, sent, "a call made during the stop sends nothing, not even /props");
    assert.equal(yieldRegistry.plannerWorkInFlight(), false);
  } finally {
    release();
  }
});

/* ------------------------------------------------------- the deadline's second attempt */

test("a second attempt early in the turn gets the whole first-word bound; its pieces count from none", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(2_000);
  deadline.onPieces(40);
  context.mock.timers.tick(3_000);
  assert.equal(deadline.retry(), true);
  assert.equal(deadline.observed().firstWordMs, null, "the new attempt has written nothing");
  context.mock.timers.tick(179_999);
  assert.equal(deadline.signal.aborted, false, "a fresh 180 s for the 4B's first word, the old quiet clock gone");
  deadline.onPieces(1);
  assert.equal(deadline.observed().firstWordMs, 179_999, "its first piece counts, though the 35B had written 40");
  context.mock.timers.tick(25_000); deadline.onPieces(2);
  assert.equal(deadline.stoppedBy(), null);
  deadline.dispose();
});

test("a late second attempt is held inside what one answer could take: its bounds are cut to what remains", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  /* The 35B's first word at 100 s, then writing to 250 s (gaps under 30 s), then it went away: 110 s of the turn's 360 s remain. */
  context.mock.timers.tick(100_000); deadline.onPieces(1);
  for (let n = 2; n <= 8; n += 1) { context.mock.timers.tick(20_000); deadline.onPieces(n); }
  context.mock.timers.tick(10_000); deadline.onPieces(9);
  assert.equal(deadline.stoppedBy(), null, "precondition: still writing");
  assert.equal(Date.now(), 250_000);
  assert.equal(deadline.retry(), true);
  context.mock.timers.tick(109_999);
  assert.equal(deadline.signal.aborted, false);
  context.mock.timers.tick(1);
  assert.equal(deadline.stoppedBy(), "first-word", "stopped where the turn's own bound ends, not 180 s later");
  assert.match(deadline.reason(), /wrote no word within 110 s/, "the sentence names the bound it was given");
  assert.equal(deadline.retry(), false, "a stopped turn is never retried");
  deadline.dispose();
});

test("a wait for capacity after the second attempt does not spend the turn; nothing left, or a disposed deadline, retries nothing", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(100_000); deadline.onPieces(1);
  for (let n = 2; n <= 7; n += 1) { context.mock.timers.tick(20_000); deadline.onPieces(n); }
  assert.equal(Date.now(), 220_000);
  assert.equal(deadline.retry(), true, "140 s of the turn remain");
  deadline.capacityWait();
  context.mock.timers.tick(100_000);
  deadline.reservationGranted();
  context.mock.timers.tick(139_999);
  assert.equal(deadline.signal.aborted, false, "the 100 s wait for the 4B's slot moved the turn's end");
  context.mock.timers.tick(1);
  assert.equal(deadline.stoppedBy(), "first-word");
  deadline.dispose();
  const spentDeadline = directorAnswerDeadline({ promptTokens: 1000 });
  spentDeadline.dispose();
  assert.equal(spentDeadline.retry(), false, "disposed");
});

test("a turn a bound has stopped is never retried, even with most of the turn left", (context) => {
  /* The 4B is never asked after the turn's own deadline ended it: a quiet stop at 31 s leaves 329 s, and still no retry. */
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const deadline = directorAnswerDeadline({ promptTokens: 1000 });
  context.mock.timers.tick(1_000); deadline.onPieces(1);
  context.mock.timers.tick(30_000);
  assert.equal(deadline.stoppedBy(), "quiet", "precondition: stopped with time left");
  assert.equal(deadline.retry(), false);
  assert.equal(deadline.stoppedBy(), "quiet");
  context.mock.timers.tick(400_000);
  assert.equal(deadline.observed().firstWordMs, 1_000, "nothing was re-armed");
  deadline.dispose();
});

/* ------------------------------------------------------------ the routed calls */

const PLANNER_PICK = { role: "planner", basis: "planner-idle", reason: "fixture" };
const CHAT_PICK = { role: "chat", basis: "planner-not-loaded", reason: "fixture" };
const fixed = { now: () => 0, releasedForRenders: () => false };

test("with no selection the call is today's call, with the caller's very options object, and nothing is recorded", async () => {
  const calls = [];
  const routed = routing.directorRoutedCalls({ selection: null, call: async (messages, options) => { calls.push(options); return "today"; }, dependencies: fixed });
  const options = { temperature: 0.6, maxTokens: 600 };
  assert.equal(await routed.chat([{ role: "user", content: "x" }], options), "today");
  assert.equal(calls[0], options, "the same object, untouched");
  assert.deepEqual(routed.attempts, []);
  assert.deepEqual(routed.model("m.gguf"), { id: "m.gguf" }, "today's provenance model");
});

test("the 35B's call: the planner role, thinking off, the turn's flag, the caller's limit, and a capacity wait gives way", async () => {
  const calls = [];
  const routed = routing.directorRoutedCalls({ selection: PLANNER_PICK, dependencies: fixed, call: async (messages, options) => {
    calls.push({ ...options });
    if (options.role === "planner") { options.onCapacityWait(); throw Object.assign(new client.BrainError("The call was cancelled.", 499)); }
    options.onResult?.({ model: "chat.gguf" });
    return "the 4B's answer";
  } });
  assert.equal(await routed.chat([{ role: "user", content: "x" }], { temperature: 0.6, maxTokens: 1200, timeoutMs: 400_000 }), "the 4B's answer");
  assert.deepEqual(calls.map(({ role, thinking, yieldToPlannerWork, maxTokens, temperature }) => ({ role, thinking, yieldToPlannerWork, maxTokens, temperature })),
    [{ role: "planner", thinking: false, yieldToPlannerWork: true, maxTokens: 1200, temperature: 0.6 }, { role: undefined, thinking: undefined, yieldToPlannerWork: undefined, maxTokens: 1200, temperature: 0.6 }]);
  assert.deepEqual(routed.attempts.map(({ role, outcome, cause, model }) => [role, outcome, cause, model]), [["planner", "gave-way", "busy", null], ["chat", "answered", undefined, "chat.gguf"]]);
  assert.equal(routed.model("chat.gguf").role, "chat");
});

test("the turn's own bound ends it: a timeout or the caller's abort on the 35B asks no other model", async () => {
  for (const [error, signal] of [[new client.BrainError("Brain did not answer within 1ms.", 504), undefined], [new client.BrainError("The call was cancelled.", 499), AbortSignal.abort()]]) {
    const calls = [];
    const routed = routing.directorRoutedCalls({ selection: PLANNER_PICK, dependencies: fixed, call: async (messages, options) => { calls.push(options.role); throw error; } });
    await assert.rejects(routed.chat([{ role: "user", content: "x" }], { ...(signal ? { signal } : {}) }), (thrown) => thrown === error);
    assert.deepEqual(calls, ["planner"], "the 4B was not asked");
    assert.deepEqual(routed.attempts.map(({ outcome, cause }) => [outcome, cause]), [["failed", "turn-ended"]]);
  }
});

test("an unusable 35B answer falls back; a turn with no room left does not; and once fallen back, the turn stays on the 4B", async () => {
  const cut = new client.BrainError("cut", 502, "truncated", { truncated: "length", model: "planner.gguf" });
  const calls = [];
  const routed = routing.directorRoutedCalls({ selection: PLANNER_PICK, dependencies: fixed, call: async (messages, options) => {
    calls.push(options.role ?? "chat");
    if (options.role === "planner") throw cut;
    return "ok";
  } });
  assert.equal(await routed.chat([{ role: "user", content: "a" }], {}, { purpose: "answer" }), "ok");
  assert.equal(await routed.chat([{ role: "user", content: "b" }], {}, { purpose: "repair" }), "ok");
  assert.deepEqual(calls, ["planner", "chat", "chat"], "the repair stays on the 4B");
  assert.deepEqual(routed.attempts.map(({ purpose, role, outcome, cause, model }) => [purpose, role, outcome, cause, model]),
    [["answer", "planner", "failed", "unusable", "planner.gguf"], ["answer", "chat", "answered", undefined, null], ["repair", "chat", "answered", undefined, null]]);
  const none = [];
  const refused = routing.directorRoutedCalls({ selection: PLANNER_PICK, dependencies: fixed, beforeFallback: () => false,
    call: async (messages, options) => { none.push(options.role ?? "chat"); throw cut; } });
  await assert.rejects(refused.chat([{ role: "user", content: "x" }], {}), (thrown) => thrown === cut);
  assert.deepEqual(none, ["planner"], "no room left: the 4B is not asked");
  const chatOnly = routing.directorRoutedCalls({ selection: CHAT_PICK, dependencies: fixed, call: async (messages, options) => { none.push(options.role ?? "chat"); return "ok"; } });
  await chatOnly.chat([{ role: "user", content: "x" }], {});
  assert.deepEqual(chatOnly.attempts.map(({ role, outcome }) => [role, outcome]), [["chat", "answered"]]);
});

test("the 4B in the 35B's place gets a whole-millisecond timeout, which AbortSignal.timeout requires", async () => {
  /* A fractional one made AbortSignal.timeout throw inside the client, which reads it as "cannot reach the brain". */
  let clock = 0.25;
  const calls = [];
  const routed = routing.directorRoutedCalls({ selection: PLANNER_PICK, dependencies: { now: () => (clock += 10.3), releasedForRenders: () => false },
    beforeFallback: (spent) => { assert.ok(Number.isInteger(spent), "the attempt's time is whole milliseconds"); return { timeoutMs: 300_000 - spent - 0.5 }; },
    call: async (messages, options) => { calls.push(options); if (options.role === "planner") throw new client.BrainError("down", 503, "not-running"); return "ok"; } });
  assert.equal(await routed.chat([{ role: "user", content: "x" }], { timeoutMs: 300_000 }), "ok");
  assert.ok(Number.isInteger(calls[1].timeoutMs) && calls[1].timeoutMs > 299_000, String(calls[1].timeoutMs));
  assert.doesNotThrow(() => AbortSignal.timeout(calls[1].timeoutMs));
  assert.deepEqual(routed.attempts.map(({ outcome, cause }) => [outcome, cause]), [["stopped", "went-away"], ["answered", undefined]]);
});

/* ------------------------------------------------------------ the plain words */

test("the artist reads which model wrote a reply in plain words, made from structure only: no file, id, reason or error", () => {
  const record = (attempts, basis = "planner-idle", rule = "director-model-routing") => ({ model: { id: "SECRET-MODEL.gguf", role: attempts.at(-1)?.role ?? "chat",
    selection: { rule, reason: "SECRET-REASON", basis }, attempts: attempts.map((row) => ({ model: "SECRET-MODEL.gguf", why: "SECRET-WHY", callMs: 1, ...row })) } });
  const cases = [
    [record([{ role: "planner", outcome: "answered" }]), "Written by the 35B planner model: it was loaded and idle."],
    [record([{ role: "chat", outcome: "answered" }], "planner-not-loaded"), "Written by the 4B chat model: the 35B planner model was not loaded."],
    [record([{ role: "chat", outcome: "answered" }], "planning-pass"), "Written by the 4B chat model: a planning pass needed the 35B planner model."],
    [record([{ role: "planner", outcome: "stopped", cause: "released" }, { role: "chat", outcome: "answered" }]), "The 35B planner model was released for a render mid-answer, so the 4B chat model wrote this reply."],
    [record([{ role: "planner", outcome: "gave-way", cause: "busy" }, { role: "chat", outcome: "failed", cause: "unusable" }]), "The 35B planner model was busy, and the 4B chat model did not answer either."],
    [record([{ role: "planner", outcome: "failed", cause: "turn-ended" }]), "The 35B planner model did not answer."],
    [record([{ role: "planner", outcome: "answered" }, { role: "planner", outcome: "gave-way", cause: "planning-work" }, { role: "chat", outcome: "answered" }]),
      "The 35B planner model gave way to a planning pass, so the 4B chat model wrote this reply."],
  ];
  for (const [provenance, words] of cases) {
    assert.equal(directorModelRouteWords(provenance), words);
    assert.doesNotMatch(words, /SECRET|gguf/);
  }
  assert.equal(directorModelRouteWords(record([{ role: "chat", outcome: "answered" }], undefined, "chat-brain-only")), null, "off: nothing new");
  assert.equal(directorModelRouteWords({ model: null }), null, "no model: nothing");
  assert.equal(directorModelRouteWords(undefined), null);
});
