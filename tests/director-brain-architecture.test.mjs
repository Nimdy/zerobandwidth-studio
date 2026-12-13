/**
 * DIRECTOR BRAIN (2026-11-30): the architecture map is the code's, a turn is drawn only from what it recorded, and the
 * semantic view shows the stored record and nothing else.
 *  - every subsystem names modules that exist; every event kind the code records maps to a subsystem that claims it;
 *  - a transition is drawn only between CONSECUTIVE events (two subsystems that both ran are not joined because a static
 *    edge exists between them: the defect of the first map), repeats keep their order, observed differs from derived,
 *    and an observed hand-off with no static edge is flagged, not hidden;
 *  - a recorded-only turn marks what only a live capture could see as not captured;
 *  - the semantic view withholds words exactly where the Brain withholds them, and reads the press from the records;
 *  - the overview reads the server and writes nothing.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { planningRoute, flagOn } from "./semantic-planning-fixture.mjs";

const arch = await import("@/lib/director/brain-architecture");
const { directorBrainSemantic } = await import("@/lib/director/brain-semantic");
const { brainDiagnosticReport } = await import("@/lib/director/brain-report");
const { directorTraceEventFrom } = await import("@/lib/director/turn-trace-projection");
const { decodeDirectorTraceEvent, DIRECTOR_TRACE_MAX_KEYS, DIRECTOR_TRACE_MAX_REFS } = await import("@/lib/director/turn-trace");
const server = await import("@/lib/director/semantic-shot-server");
after(() => server.setDirectorSemanticForTests(null));

const ROOT = process.cwd();
const ev = (seq, node, kind, basis = "observed", status = "ok") => ({ seq, at: "2026-11-30T00:00:00.000Z", t: seq * 10, node, kind, status, basis, owner: "x", label: kind });
const trace = (events, source = "live") => ({ events, capture: { version: 1, source, events: events.length, dropped: 0, deduped: 0, overheadMs: null } });

test("every subsystem's modules exist in the repository", () => {
  for (const node of arch.BRAIN_ARCH_NODES) for (const owner of node.owners) assert.ok(existsSync(path.join(ROOT, owner)), `${node.id}: ${owner} does not exist`);
  for (const node of arch.BRAIN_ARCH_NODES) for (const dep of node.dependsOn) assert.ok(arch.BRAIN_ARCH_NODES.some(row => row.id === dep), `${node.id} depends on unknown ${dep}`);
});

test("every event kind the code records lands on a subsystem that claims its recorded node", () => {
  const files = [];
  const walk = (dir) => { for (const name of readdirSync(dir)) { const full = path.join(dir, name); if (statSync(full).isDirectory()) walk(full); else if (/\.tsx?$/.test(name)) files.push(full); } };
  walk(path.join(ROOT, "lib")); walk(path.join(ROOT, "app"));
  const pairs = new Set();
  for (const file of files) for (const match of readFileSync(file, "utf8").matchAll(/node:\s*"([a-z]+)",\s*kind:\s*"([a-z0-9.\-]+)"/g)) pairs.add(`${match[1]}|${match[2]}`);
  assert.ok(pairs.size > 40, `found ${pairs.size} recorded event kinds`);
  for (const pair of pairs) {
    const [node, kind] = pair.split("|");
    const id = arch.brainArchNodeOf({ node, kind });
    const spec = arch.BRAIN_ARCH_NODES.find(row => row.id === id);
    assert.ok(spec.events.some(rule => rule.node === node), `${node}/${kind} mapped to ${id}, which does not claim node ${node}`);
  }
  assert.equal(arch.brainArchNodeOf({ node: "intent", kind: "semantic.carried" }), "cross-turn");
  assert.equal(arch.brainArchNodeOf({ node: "intent", kind: "semantic.studio.validated" }), "proposal-validation");
  assert.equal(arch.brainArchNodeOf({ node: "intent", kind: "semantic.studio.selected" }), "capability");
  assert.equal(arch.brainArchNodeOf({ node: "intent", kind: "intent.editor" }), "word-intent");
});

test("a transition is drawn only between consecutive events; two subsystems that both ran are not joined by their static edge", () => {
  /* intake → route → (claims) with a static edge request→question-route and model-calls→claims, but the claims event did
     not follow the model here: it followed the route. */
  const t = trace([ev(0, "intake", "intake.request"), ev(1, "model", "model.call"), ev(2, "route", "route.decided"), ev(3, "claims", "claims.checked"), ev(4, "route", "route.decided")]);
  const sequence = arch.brainArchSequence(t);
  assert.deepEqual(sequence.map(row => row.node), ["request", "model-calls", "question-route", "claims", "question-route"], "repeats keep their order");
  const transitions = arch.brainArchTransitions(sequence);
  const pairs = transitions.map(row => `${row.from}>${row.to}`);
  assert.ok(!pairs.includes("model-calls>claims"), "the model and the claims both ran, but not one after the other: no arrow");
  assert.ok(pairs.includes("question-route>claims") && pairs.includes("claims>question-route"));
  const jump = transitions.find(row => row.from === "request" && row.to === "model-calls");
  assert.equal(jump.modelled, false, "an observed hand-off the static map does not model is flagged");
  assert.ok(transitions.every(row => row.kind === "observed"));
});

test("derived order is not observed, and a recorded-only turn marks the live-only subsystems as not captured", () => {
  const t = trace([ev(0, "intake", "intake.message", "recorded"), ev(1, "deliver", "deliver.message", "recorded")], "message-projection");
  const transitions = arch.brainArchTransitions(arch.brainArchSequence(t));
  assert.deepEqual(transitions.map(row => row.kind), ["derived"]);
  const states = arch.brainArchNodeStates(t);
  assert.equal(states["semantic-reading"], "not-captured");
  assert.equal(states["head"], "not-captured");
  assert.equal(states["typed-parsers"], "not-instrumented", "a subsystem no event can land on is said so, never 'idle'");
  assert.equal(states["delivered"], "ok");
  assert.equal(arch.brainArchNodeStates(null)["semantic-reading"], "idle");
});

const assistant = (conversation, id = "a1") => ({ id, ts: "2026-11-30T00:00:01.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Reply", conversation: { kind: "reply", source: "system", ...conversation } });
const record = { version: 5, interpretedBy: "model", operation: "studio", studioKind: "request-correction", shot: null, changes: ["warmer"], keep: [], mode: "do-now",
  intent: [{ act: "corrects", about: "waiting-question", words: "make it warmer" }], targetWords: "the light", candidates: [], stillWanted: ["keep the mist"],
  checks: ["studio request-correction"], carried: { kept: ["keep the mist"], dropped: [] }, decision: "studio", owner: "semantic card", reason: null, model: "planner", roomPassId: "p1", ms: 900 };
const card = { version: 1, kind: "request-correction", command: { kind: "request-correction", note: "keep the mist\nmake it warmer" }, commandSha: "a".repeat(64), title: "Ask the Planner", lines: ["Ask the Planner …"], button: "Ask", roomPassId: "p1" };

test("the semantic view shows the stored record, withholds words where the Brain does, and finds the press in the records", () => {
  const press = { id: "u2", ts: "2026-11-30T00:01:00.000Z", role: "user", shotId: null, shotLabel: null, text: "Ask", conversation: { kind: "reply", source: "artist", semanticPress: { proposalMessageId: "a1", commandSha: "a".repeat(64) } } };
  const answer = { id: "a2", ts: "2026-11-30T00:01:01.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Queued.", conversation: { kind: "reply", source: "system", outcome: { version: 1, changed: true, statements: [{ text: "A correction pass is queued." }], evidence: [], unsupported: [] } } };
  const shown = directorBrainSemantic({ assistant: assistant({ semantic: record, semanticProposal: card }), later: [press, answer], permitted: true });
  assert.equal(shown.acts[0].words, "make it warmer");
  assert.equal(shown.acts[0].about, "waiting-question");
  assert.deepEqual(shown.carried.kept, ["keep the mist"]);
  assert.equal(shown.card.source, "semantic-reading");
  assert.ok(shown.card.command.includes("keep the mist"));
  assert.equal(shown.press.commandSha, "a".repeat(64));
  assert.deepEqual(shown.press.reply.statements, ["A correction pass is queued."]);
  const hidden = directorBrainSemantic({ assistant: assistant({ semantic: record, semanticProposal: card }), later: [], permitted: false });
  assert.equal(hidden.acts[0].words, null, "an evaluation turn's words are not shown");
  assert.equal(hidden.card.command, null);
  assert.equal(hidden.carried.kept, null);
  assert.equal(hidden.carried.keptCount, 1, "the counts remain");
  assert.equal(hidden.press, null);
  assert.equal(hidden.checks, null, "the decision's checks quote the request, so they are withheld with the words");
  const hiddenOutcome = directorBrainSemantic({ assistant: assistant({ semantic: record, semanticProposal: card, outcome: { version: 1, changed: true, statements: [{ text: "Queued for the evaluation film." }], evidence: [], unsupported: [] } }), later: [press, answer], permitted: false });
  assert.equal(hiddenOutcome.outcome.statements, null, "outcome statements are withheld on an evaluation turn");
  assert.equal(hiddenOutcome.outcome.changed, true, "the outcome itself remains");
  assert.equal(hiddenOutcome.press.reply.statements, null, "so are the press reply's statements");
  const old = directorBrainSemantic({ assistant: assistant({ semantic: { ...record, candidates: undefined, targetWords: undefined, stillWanted: undefined, checks: undefined, carried: undefined } }), later: [], permitted: true });
  assert.ok(["candidates", "targetWords", "stillWanted", "checks", "carried"].every(key => old.notRecorded.includes(key)), "an older record says what it does not hold");
  const typed = directorBrainSemantic({ assistant: assistant({ semanticProposal: { ...card, roomPassId: null, origin: "typed" } }), later: [], permitted: true });
  assert.equal(typed.card.source, "typed-words");
  assert.equal(directorBrainSemantic({ assistant: assistant({}), later: [], permitted: true }), null);
});

test("the diagnostic report states its privacy boundary and carries words only when asked and permitted", () => {
  const t = { ...trace([ev(0, "intake", "intake.request")]), id: "t1", state: "complete", origin: "production", surface: "project-conversation", startedAt: "2026-11-30T00:00:00.000Z", durationMs: 10,
    build: null, summary: { branch: "reply", path: null, model: null, modelInvoked: false, delivered: true, removed: 0 } };
  const detail = { messages: { user: { id: "u", ts: "", text: "SECRET ARTIST WORDS" }, assistant: { id: "a", ts: "", text: "REPLY WORDS" }, omitted: null }, semantic: null };
  const plain = brainDiagnosticReport({ trace: t, detail, sequence: [], transitions: [], findings: [], withWords: false });
  assert.ok(!plain.includes("SECRET ARTIST WORDS") && /no artist or model words/.test(plain));
  assert.ok(brainDiagnosticReport({ trace: t, detail, sequence: [], transitions: [], findings: [], withWords: true }).includes("SECRET ARTIST WORDS"));
  assert.ok(!brainDiagnosticReport({ trace: t, detail: { ...detail, messages: { ...detail.messages, omitted: "evaluation" } }, sequence: [], transitions: [], findings: [], withWords: true }).includes("SECRET ARTIST WORDS"),
    "an evaluation turn's words never enter a report");
});

test("a real semantic turn's detail carries its semantic record, the verified carry-over and the press; the overview writes nothing", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "request-correction", intent: [{ act: "corrects", about: "waiting-question", words: "make the palette cooler" }], targetWords: "the palette" });
    const out = await r.say("make the palette cooler");
    const message = out.json.assistantMessage;
    assert.equal(message.conversation.semanticProposal?.kind, "request-correction");
    assert.equal(message.conversation.semantic.targetWords, "the palette", "the record keeps the reading's target words");
    assert.deepEqual(message.conversation.semantic.candidates, []);
    assert.ok(Array.isArray(message.conversation.semantic.checks) && message.conversation.semantic.checks.length > 0);
    await r.press(message);
    const { directorTurnDetail } = await import("@/lib/director/turn-trace-read-server");
    const detail = await directorTurnDetail(`msg:${message.id}`, { projectId: r.id });
    assert.equal(detail.semantic.acts[0].words, "make the palette cooler");
    assert.equal(detail.semantic.card.kind, "request-correction");
    assert.ok(detail.semantic.press, "the press is read from the conversation");
    const { directorBrainOverview } = await import("@/lib/director/brain-overview-server");
    const before = await r.state();
    const overview = await directorBrainOverview();
    assert.equal(overview.schema, "director-brain-overview-v1");
    assert.equal(overview.config.semantic, "on");
    assert.ok(overview.coverage.operations > 0 && overview.coverage.subsystems === arch.BRAIN_ARCH_NODES.length);
    assert.deepEqual(await r.state(), before, "the overview wrote nothing");
  } finally { restore(); }
});

test("what the capture bounds leave out of an event is recorded on it, survives a read, and is absent when nothing was left out", () => {
  const data = Object.fromEntries(Array.from({ length: DIRECTOR_TRACE_MAX_KEYS + 3 }, (_, i) => [`k${i}`, i]));
  data.nested = { a: 1 };
  const refs = Array.from({ length: DIRECTOR_TRACE_MAX_REFS + 2 }, (_, i) => ({ kind: "shot", id: `s${i}` }));
  const event = directorTraceEventFrom({ node: "intake", kind: "intake.request", status: "info", basis: "observed", owner: "x", label: "w".repeat(700), rule: "r".repeat(500), data, refs }, 0, "2026-11-30T00:00:00.000Z", 0);
  assert.equal(Object.keys(event.data).length, DIRECTOR_TRACE_MAX_KEYS);
  assert.deepEqual(event.uncaptured, { keys: 4, refs: 2, label: true, rule: true }, "three keys past the bound and one object value, two refs, label and rule cut");
  assert.deepEqual(decodeDirectorTraceEvent(JSON.parse(JSON.stringify(event))).uncaptured, event.uncaptured, "a stored event keeps the record");
  const whole = directorTraceEventFrom({ node: "intake", kind: "intake.request", status: "info", basis: "observed", owner: "x", label: "short", data: { a: 1 }, refs: [{ kind: "shot", id: "s" }] }, 1, "2026-11-30T00:00:00.000Z", 0);
  assert.equal(whole.uncaptured, undefined);
});

/* ── the redesign (2026-12-01): the layered map's connections, the execution phases, who wrote the reply, the filters ── */

const layout = await import("@/lib/director/brain-arch-layout");
const execution = await import("@/lib/director/brain-execution");
const view = await import("@/lib/director/turn-trace-view");

test("every drawn connection of the layered map stands for real dependencies, aggregated to what is visible, and no lane is shared by overlapping connections", () => {
  for (const expanded of [new Set(), new Set(["semantic"]), new Set(arch.BRAIN_ARCH_GROUPS.map(group => group.id))]) {
    const links = layout.brainArchLinks(expanded);
    const real = new Set(arch.BRAIN_ARCH_EDGES.map(([a, b]) => `${a}>${b}`));
    let counted = 0;
    for (const link of links) {
      assert.ok(link.pairs.length > 0, `${link.id} stands for at least one edge`);
      for (const [a, b] of link.pairs) {
        assert.ok(real.has(`${a}>${b}`), `${a}>${b} is a real static edge`);
        assert.equal(layout.brainArchVisibleKey(a, expanded), link.from);
        assert.equal(layout.brainArchVisibleKey(b, expanded), link.to);
      }
      counted += link.pairs.length;
    }
    const inner = arch.BRAIN_ARCH_EDGES.filter(([a, b]) => layout.brainArchVisibleKey(a, expanded) === layout.brainArchVisibleKey(b, expanded)).length;
    assert.equal(counted + inner, arch.BRAIN_ARCH_EDGES.length, "every edge is drawn once or listed as inside its collapsed group");
    /* Rows of 60px stacked; lanes must never carry two connections whose spans overlap. */
    const rows = layout.brainArchRows(expanded), boxes = rows.map((row, index) => ({ key: row.key, top: index * 70, height: 60 }));
    const routing = layout.brainArchRoute(links, boxes);
    assert.equal(routing.routes.length, links.length, "every connection is routed");
    for (const a of routing.routes) for (const b of routing.routes) {
      if (a === b || a.lane !== b.lane) continue;
      const [a0, a1] = [Math.min(a.fromY, a.toY), Math.max(a.fromY, a.toY)], [b0, b1] = [Math.min(b.fromY, b.toY), Math.max(b.fromY, b.toY)];
      assert.ok(a1 < b0 || b1 < a0, `${a.link.id} and ${b.link.id} share lane ${a.lane} over overlapping spans`);
    }
  }
  assert.equal(layout.brainArchRows(new Set()).length, arch.BRAIN_ARCH_GROUPS.length, "collapsed, the map is one row per group");
  assert.deepEqual([...new Set(layout.BRAIN_ARCH_ORDER)].sort(), arch.BRAIN_ARCH_NODES.map(node => node.id).sort(), "the reading order holds every subsystem once");
});

test("every subsystem belongs to exactly one execution phase; a step is a visit, repeats kept; a connector claims order and architecture only", () => {
  for (const node of arch.BRAIN_ARCH_NODES) assert.equal(execution.BRAIN_PHASES.filter(phase => phase.nodes.includes(node.id)).length, 1, `${node.id} is in one phase`);
  const turn = trace([ev(0, "intake", "intake.received"), ev(1, "interpret", "interpret.head"), ev(2, "route", "route.decided"), ev(3, "interpret", "interpret.head"),
    ev(4, "route", "route.decided", "recorded"), ev(5, "route", "route.evaluated", "observed", "skipped")]);
  const steps = execution.brainExecutionSteps(turn);
  assert.deepEqual(steps.map(step => [step.node, step.repeat]), [["request", 0], ["head", 0], ["question-route", 0], ["head", 1], ["question-route", 1]], "a second visit is its own step");
  assert.equal(execution.brainPassedBy(turn).length, 1, "a passed-by event is listed apart, never a step");
  assert.deepEqual(execution.brainStepRelation(steps[0], steps[1]), { order: "observed", architecture: "forward", shared: [] });
  assert.equal(execution.brainStepRelation(steps[3], steps[4]).order, "stored", "a recorded event makes the order the stored one");
  const recorded = execution.brainPhaseCoverage(trace([ev(0, "intake", "intake.message", "recorded")], "message-projection"), execution.brainExecutionSteps(trace([ev(0, "intake", "intake.message", "recorded")])));
  assert.ok(recorded.find(row => row.phase.id === "understanding").notCaptured.includes("semantic-reading"), "a recorded-only turn names what only a live capture could see");
});

test("who wrote the reply is the delivery record's: a server lead split off word for word, otherwise one part labelled as recorded", () => {
  const deliver = (portions) => ({ ...ev(9, "deliver", "deliver.message", "recorded"), data: { portions } });
  const detail = (text, portions, lead = null) => ({ messages: { user: null, assistant: { id: "a", ts: "", text }, omitted: null }, trace: { events: portions ? [deliver(portions)] : [] }, semantic: lead ? { lead: { text: lead, writer: "server" } } : null });
  assert.deepEqual(view.brainReplyParts(detail("Status here. The model's idea.", ["server lead", "model text"], "Status here.")).map(part => [part.writer, part.text]),
    [["server", "Status here."], ["model", "The model's idea."]]);
  assert.deepEqual(view.brainReplyParts(detail("All server.", ["server text"])).map(part => part.writer), ["server"]);
  assert.deepEqual(view.brainReplyParts(detail("Model words. Server words.", ["model text (trimmed) + server statement"])).map(part => part.writer), ["mixed"], "a part the record names as both is never called the model's");
  assert.deepEqual(view.brainReplyParts(detail("Words.", null)).map(part => [part.writer, part.recorded]), [["unrecorded", "not recorded"]], "no record, no attribution");
  assert.deepEqual(view.brainReplyParts(detail("Different start. Then more.", ["server lead", "model text"], "Status here.")).map(part => part.writer), ["unrecorded"], "a lead that is not the reply's start is not split off");
});

test("the turn filters work over what each row records", () => {
  const row = (id, extra) => ({ id, startedAt: "2026-11-30T12:00:00.000Z", state: "complete", origin: "production", surface: "project-conversation", projectId: "p1", preview: null,
    capture: { source: "live" }, summary: { branch: "reply", model: null, path: null }, ...extra });
  const rows = [row("a", { preview: "Make it warmer", summary: { branch: "reply", model: "planner", path: null } }), row("b", { state: "failed", capture: { source: "message-projection" } }),
    row("c", { startedAt: "2026-11-01T12:00:00.000Z", projectId: "p2", summary: { branch: "command:edit", model: null, path: null } })];
  const f = (extra) => view.brainFilterRows(rows, { ...view.BRAIN_NO_FILTER, ...extra }).map(r => r.id);
  assert.deepEqual(f({ words: "warmer" }), ["a"]);
  assert.deepEqual(f({ state: "failed" }), ["b"]);
  assert.deepEqual(f({ model: "planner" }), ["a"]);
  assert.deepEqual(f({ model: view.BRAIN_NO_MODEL }), ["b", "c"]);
  assert.deepEqual(f({ branch: "command:edit" }), ["c"]);
  assert.deepEqual(f({ capture: "recorded" }), ["b"]);
  assert.deepEqual(f({ project: "p2" }), ["c"]);
  assert.deepEqual(f({ from: "2026-11-15" }), ["a", "b"]);
  assert.deepEqual(f({ to: "2026-11-15" }), ["c"]);
  assert.equal(view.brainFilterCount({ ...view.BRAIN_NO_FILTER, state: "failed", from: "2026-11-01" }), 2);
});

const ring = await import("@/lib/director/brain-ring");
const storyLib = await import("@/lib/director/brain-story");

test("the ring places every part on its own region's arc, eight regions round the request", () => {
  assert.equal(ring.BRAIN_REGIONS.length, 8);
  for (const node of arch.BRAIN_ARCH_NODES) {
    const p = ring.BRAIN_RING_NODES[node.id];
    assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y), `${node.id} has a place`);
    if (node.group === "request") continue;
    const mid = ring.brainRegionAngle(node.group), delta = ((p.angle - mid + 540) % 360) - 180;
    assert.ok(Math.abs(delta) <= 360 / 16, `${node.id} sits on ${node.group}'s arc`);
  }
  const links = ring.brainRingRegionLinks();
  assert.equal(links.reduce((n, link) => n + link.pairs.length, 0) + arch.BRAIN_ARCH_EDGES.filter(([a, b]) => arch.brainArchNode(a).group === arch.brainArchNode(b).group).length, arch.BRAIN_ARCH_EDGES.length,
    "every static edge is a region connection or inside one region");
});

test("the story is read from the records: model output, the application's rules and the artist's words kept apart; nothing filled in", () => {
  const live = { ...trace([ev(0, "intake", "intake.received"), { ...ev(1, "route", "route.decided"), rule: "a creative question goes to the model", data: { decision: "model", answer: "model" } },
    { ...ev(2, "intent", "semantic.interpreted"), label: "The reading named an operation." }, ev(3, "deliver", "deliver.message", "recorded")]),
    summary: { branch: "reply", routeDecision: "model", routeAnswer: "model", model: null, delivered: true, withheldBy: [], removed: 0, httpStatus: 200, error: null } };
  const detail = { messages: { user: { id: "u", ts: "", text: "Make it warmer." }, assistant: null, omitted: null }, trace: live,
    semantic: { recorded: true, interpretedBy: "model", model: "planner", acts: [{ act: "corrects", about: "story", words: "warmer" }], operation: "revise-story", target: { words: null },
      stillWantedQuoted: null, decision: "owner", owner: "story", reason: null, checks: ["the reading asks to change the story"], withheld: null, card: null, press: null, outcome: null } };
  const chapters = storyLib.brainTurnStory(live, detail);
  const by = (id) => chapters.find(row => row.id === id);
  assert.deepEqual(by("asked").lines.map(line => [line.voice, line.text]), [["artist", "Make it warmer."]]);
  assert.ok(by("understood").lines.some(line => line.voice === "model" && line.text.includes("corrects (story): “warmer”")), "the reading is the model's");
  assert.ok(by("why").lines.some(line => line.voice === "application" && line.text.includes("Rule: a creative question goes to the model")), "the rule is the application's, quoted");
  assert.equal(by("proposed").state, "none");
  const recorded = storyLib.brainTurnStory({ ...live, capture: { ...live.capture, source: "message-projection" }, events: [ev(0, "intake", "intake.message", "recorded")] },
    { ...detail, messages: { user: null, assistant: null, omitted: "origin-unknown" }, semantic: null });
  assert.equal(recorded.find(row => row.id === "asked").state, "withheld");
  assert.equal(recorded.find(row => row.id === "understood").state, "not-captured");
  assert.ok(!JSON.stringify(recorded).includes("Make it warmer"), "withheld words appear nowhere");
});
