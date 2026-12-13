/**
 * THE DIRECTOR BRAIN'S ROUTING EXPLORER (2026-11-30): what `GET /api/director/brain/routing` reports is the Director's own
 * routing, derived from its sources, never a second registry. Held here against those sources, imported (never copied):
 *  - every catalogue kind appears exactly once, under its catalogue family; every studio kind is semantic-reachable and no
 *    other kind is; direct/card, deciding, running, outcome family and the typed-words exceptions match their sets;
 *  - the typed Board exceptions are shown as what they are: approving the Board builds Shots and a panel sketch starts GPU
 *    work, both straight from typed words while their review is on screen, and the server's switch is reported;
 *  - each owner the route dispatches to exists, exports its executor and validators, and is called by the route;
 *  - on a real planning-phase Film (pitches waiting), availability is the planning question's: choosing a pitch is
 *    available, showing the cut is not, with its reason; and the GET writes nothing, asks no model and queues nothing.
 * Mutations tried while writing it: marking every kind semantic-reachable fails the reachability test; dropping the
 * typed-bound lookup fails the Board-exception test; reading availability from the general adapters instead of the
 * planning reading fails the planning test (review-cut's reason changes).
 *
 * The explorer (redesigned 2026-12-01): every operation sits in exactly one of the seven artist workflows, read from its
 * command family through `BRAIN_ROUTING_WORKFLOW_OF_FAMILY` (a family no workflow names fails here, rather than vanishing
 * from the view); each status is computed from the response's own fields; and the rendered view keeps the known authority
 * exceptions in view (the typed confirmations that run directly, the bound save, the typed reach gaps), shows the
 * selected project's availability with its reason word for word, and makes no request of its own. Mutations tried:
 * dropping `location` from the workflow table fails the mapping test (select-location's family is in no workflow) and the
 * explorer test ("In no workflow" appears); not drawing the typed-reach-gaps line fails the explorer test.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { planningRoute, flagOn } from "./semantic-planning-fixture.mjs";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";

const REPO = path.resolve(import.meta.dirname, "..");
const catalogue = await import("@/lib/director/operation-catalogue");
const shotIntent = await import("@/lib/director/semantic-shot-intent");
const intent = await import("@/lib/director/semantic-intent");
const typed = await import("@/lib/director/typed-authority");
const studio = await import("@/lib/director/semantic-studio");
const basis = await import("@/lib/director/semantic-basis");
const outcome = await import("@/lib/director/command-outcome-server");
const routing = await import("@/lib/director/brain-routing-server");
const view = await import("@/lib/director/brain-routing");
const server = await import("@/lib/director/semantic-shot-server");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { GET } = await import("@/app/api/director/brain/routing/route");
after(() => server.setDirectorSemanticForTests(null));

const get = async (query = "") => {
  const response = await GET(new Request(`http://sandbox/api/director/brain/routing${query}`));
  return { status: response.status, json: await response.json() };
};
const byKind = (json) => new Map(json.operations.map(op => [op.kind, op]));
const withSwitch = async (value, run) => {
  const before = process.env.ZB_DIRECTOR_SEMANTIC;
  if (value === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = value;
  try { return await run(); } finally { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }
};

test("without a project: every catalogue kind exactly once, in its catalogue family, and no availability", async () => {
  const { status, json } = await get();
  assert.equal(status, 200);
  assert.equal(json.schema, view.DIRECTOR_BRAIN_ROUTING_SCHEMA);
  assert.equal(json.project, null);
  const kinds = json.operations.map(op => op.kind);
  assert.deepEqual([...kinds].sort(), [...catalogue.DIRECTOR_OPERATION_KINDS].sort(), "the catalogue's kinds, no more and no fewer");
  assert.equal(new Set(kinds).size, kinds.length, "each kind exactly once");
  assert.deepEqual(json.families.flatMap(row => row.kinds).sort(), [...kinds].sort(), "every kind sits in exactly one family group");
  for (const op of json.operations) {
    const entry = catalogue.DIRECTOR_OPERATIONS[op.kind];
    assert.equal(op.family, entry.family, op.kind);
    assert.equal(op.example, entry.example, op.kind);
    assert.equal(op.needs, entry.needs, op.kind);
    assert.equal(op.generation, entry.generation, op.kind);
    assert.equal(op.name, catalogue.directorOperationName(op.kind));
    assert.equal(op.availability, null, `${op.kind}: no project, no availability`);
    assert.ok(json.families.find(row => row.family === op.family).kinds.includes(op.kind));
  }
});

test("semantic reachability, direct/card, deciding, running and outcome family are the sources' own sets", async () => {
  const { json } = await get();
  const studioKinds = new Set(shotIntent.DIRECTOR_STUDIO_KINDS);
  for (const op of json.operations) {
    assert.equal(op.semantic.reachable, studioKinds.has(op.kind), `${op.kind}: semantic-reachable only as a studio kind`);
    if (op.semantic.reachable) {
      assert.equal(op.semantic.mode, basis.DIRECTOR_SEMANTIC_DIRECT_KINDS.has(op.kind) ? "direct" : "card", op.kind);
      assert.equal(op.semantic.mode, studio.directorStudioMode(op.kind), op.kind);
      assert.ok(op.semantic.says && op.semantic.says.length > 10, `${op.kind}: its adapter's line`);
    } else {
      assert.equal(op.semantic.mode, null, op.kind);
      assert.equal(op.semantic.says, null, op.kind);
    }
    assert.equal(op.semantic.hasCard, studio.directorStudioHasCard(op.kind), op.kind);
    assert.equal(op.semantic.planningQuestion, shotIntent.DIRECTOR_PLANNING_STUDIO_KINDS.includes(op.kind), op.kind);
    assert.equal(op.semantic.planningBoard, shotIntent.DIRECTOR_PLANNING_BOARD_KINDS.includes(op.kind), op.kind);
    assert.equal(op.deciding, intent.DIRECTOR_DECIDING_KINDS.has(op.kind), `${op.kind}: deciding`);
    assert.equal(op.running, intent.DIRECTOR_RUNNING_KINDS.has(op.kind), `${op.kind}: running`);
    assert.equal(op.outcomeFamily, outcome.directorCommandFamily(op.kind), op.kind);
    assert.equal(op.typed.bound !== null, typed.DIRECTOR_TYPED_BOUND_KINDS.has(op.kind), `${op.kind}: typed-bound`);
  }
  /* A pointed kind (`DIRECTOR_TYPED_POINTED`): typed words without its displayed binding are pointed at its own card. */
  assert.deepEqual(json.typedPointed, typed.DIRECTOR_TYPED_POINTED.map(row => ({ kind: row.kind, needsBinding: row.needsBinding, reply: row.reply })));
  for (const op of json.operations) {
    const pointed = typed.DIRECTOR_TYPED_POINTED.find(row => row.kind === op.kind);
    assert.deepEqual(op.typed.pointed, pointed ? { needsBinding: pointed.needsBinding, reply: pointed.reply } : null, op.kind);
  }
  /* save-motion-candidate (owner decision 2026-12-01): typed words never save it, on screen or not; the reply points at the
     candidate's own Save button, and it is not listed as an authority exception. */
  const save = byKind(json).get("save-motion-candidate");
  assert.equal(save.typed.bound, null);
  assert.equal(save.typed.withSemanticOn, "pointed");
  const said = view.brainRoutingTypedSentence(save);
  assert.ok(said.startsWith(view.BRAIN_ROUTING_TYPED_WORDS.pointed), said);
  assert.ok(view.brainRoutingPlainText(save, json).includes(said));
  /* The Board's decisions are cards now, not exceptions (owner decision 2026-12-01). */
  for (const kind of ["approve-build-board-production", "authorize-board-panel-sketch", "accept-board-picture-edit", "edit-board-panel-words"])
    assert.equal(byKind(json).get(kind).typed.withSemanticOn, "card", kind);
  /* A semantic card kind outside the typed exceptions is offered as its card when typed (r17). */
  assert.equal(byKind(json).get("choose-pitch").typed.withSemanticOn, "card");
  assert.equal(byKind(json).get("review-cut").typed.withSemanticOn, "direct");
  /* Studio kinds and non-studio kinds both exist, so the reachability test above checks both directions. */
  assert.ok(json.operations.some(op => op.semantic.reachable) && json.operations.some(op => !op.semantic.reachable));
});

test("the typed exceptions still running directly are shown with their effects, the Board's decisions are cards, and the server's switch is reported", async () => {
  const { json } = await withSwitch("on", () => get());
  assert.equal(json.switches.semantic, "on");
  assert.deepEqual(json.typedBound, typed.DIRECTOR_TYPED_BOUND.map(row => ({ kind: row.kind, boundTo: row.boundTo, effect: row.effect })));
  const ops = byKind(json);
  /* Owner decision 2026-12-01: typed Board decisions are offered as their cards; they are not exceptions any more. */
  for (const kind of ["approve-build-board-production", "authorize-board-panel-sketch", "accept-board-picture-edit", "edit-board-panel-words"]) {
    const op = ops.get(kind);
    assert.equal(op.typed.withSemanticOn, "card", kind);
    assert.equal(op.typed.bound, null, kind);
    assert.ok(!view.brainRoutingHasFlag(op, "typed-exception"), kind);
  }
  assert.ok(view.brainRoutingHasFlag(ops.get("authorize-board-panel-sketch"), "resources"), "a panel sketch still starts GPU work, behind its card");
  /* An exception that remains: the take proposal's own confirmation, bound to the proposal on screen. */
  const clip = ops.get("authorize-production-clip"), source = typed.DIRECTOR_TYPED_BOUND.find(row => row.kind === "authorize-production-clip");
  assert.equal(clip.typed.withSemanticOn, "bound-direct");
  assert.deepEqual(clip.typed.bound, { boundTo: source.boundTo, effect: source.effect });
  assert.ok(view.brainRoutingHasFlag(clip, "typed-exception"));
  const text = view.brainRoutingPlainText(clip, json);
  assert.match(text, /Typed authority exception: bound to the take proposal on screen/);
  assert.match(text, /ZB_DIRECTOR_SEMANTIC=on/);
  assert.deepEqual(json.operations.filter(op => view.brainRoutingHasFlag(op, "typed-exception")).map(op => op.kind).sort(), [...typed.DIRECTOR_TYPED_BOUND_KINDS].sort());
  const off = await withSwitch(undefined, () => get());
  assert.equal(off.json.switches.semantic, "off", "unset is off");
  assert.match(view.brainRoutingPlainText(byKind(off.json).get("authorize-production-clip"), off.json), /ZB_DIRECTOR_SEMANTIC=off/);
});

/* ── typed reach, per kind, from each typed parser's own source ─────────────────────────────────────────────────────── */
const ts = (await import("typescript")).default;
const KINDS = new Set(catalogue.DIRECTOR_OPERATION_KINDS);
/** Every catalogue kind a typed parser can return: the literal kinds in every `kind` property of the objects built by the
    parser and by the same-module functions it reaches (by name), followed transitively. */
async function returnedKinds(module, name) {
  const text = await readFile(path.join(REPO, module), "utf8");
  const file = ts.createSourceFile(module, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const functions = new Map();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) functions.set(statement.name.text, statement);
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations)
      if (ts.isIdentifier(declaration.name) && declaration.initializer && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer)))
        functions.set(declaration.name.text, declaration.initializer);
  }
  assert.ok(functions.has(name), `${module} defines ${name}`);
  const found = new Set(), seen = new Set(), queue = [name];
  const literals = (node) => { if (ts.isStringLiteralLike(node) && KINDS.has(node.text)) found.add(node.text); ts.forEachChild(node, literals); };
  const visit = (node) => {
    if (ts.isIdentifier(node) && functions.has(node.text) && !seen.has(node.text)) queue.push(node.text);
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && node.name.text === "kind") literals(node.initializer);
    ts.forEachChild(node, visit);
  };
  while (queue.length) { const next = queue.pop(); if (seen.has(next)) continue; seen.add(next); visit(functions.get(next)); }
  return [...found].sort();
}

test("typed reach is per kind: each typed parser returns exactly the kinds the explorer marks typed-reachable", async () => {
  const { json } = await get();
  const extracted = {};
  for (const parser of typed.DIRECTOR_TYPED_PARSERS) extracted[parser.name] = await returnedKinds(parser.module, parser.name);
  const held = Object.fromEntries(Object.entries(routing.DIRECTOR_TYPED_REACH).map(([name, kinds]) => [name, [...kinds].sort()]));
  assert.deepEqual(held, extracted, `DIRECTOR_TYPED_REACH must equal what the parsers return: ${JSON.stringify(extracted)}`);
  for (const op of json.operations) {
    const parsers = typed.DIRECTOR_TYPED_PARSERS.filter(parser => extracted[parser.name].includes(op.kind)).map(parser => parser.name);
    assert.deepEqual(op.typed.parsers.map(parser => parser.name), parsers, `${op.kind}: its typed parsers`);
    assert.equal(op.typed.withSemanticOn === "none", parsers.length === 0, `${op.kind}: "none" exactly when no parser returns it`);
    /* A kind whose catalogue example a parser accepts (tests/director-operation-catalogue.test.mjs) is typed-reachable here. */
    if (op.example) assert.ok(parsers.length > 0, `${op.kind} has a typed example but no parser returns it`);
  }
  const ops = byKind(json);
  assert.deepEqual(ops.get("prepare-assets").typed.parsers.map(parser => parser.name), ["typedDirectorAssetCommand"]);
  for (const kind of ["draw-asset-variant", "animate-asset-variant", "cancel-asset-candidates", "pick-asset-variant", "make-asset-variant-official"]) {
    assert.deepEqual(ops.get(kind).typed.parsers, [], `${kind} is not typed-reachable`);
    assert.equal(ops.get(kind).typed.withSemanticOn, "none", kind);
    assert.match(view.brainRoutingPlainText(ops.get(kind), json), /Not reachable from typed words \(sent by a displayed control or card press\)/);
    assert.ok(!view.brainRoutingHasFlag(ops.get(kind), "typed"), kind);
  }
});

test("every execution owner exists, exports its executor and validators, and is dispatched to by the route", async () => {
  const { json } = await get();
  const route = await readFile(path.join(REPO, routing.DIRECTOR_ROUTE_MODULE), "utf8");
  for (const owner of json.owners) {
    for (const ref of [owner.executor, ...owner.validators]) {
      await access(path.join(REPO, ref.module));
      const loaded = await import(`@/${ref.module.replace(/\.ts$/, "")}`);
      assert.equal(typeof loaded[ref.name], "function", `${ref.module} exports ${ref.name}`);
    }
    assert.ok(route.includes(owner.executor.name), `the route calls ${owner.executor.name}`);
    if (owner.typedParser) assert.ok(typed.DIRECTOR_TYPED_PARSERS.some(row => row.name === owner.typedParser.name && row.module === owner.typedParser.module));
    assert.ok(json.operations.some(op => op.owner === owner.id), `${owner.id} owns at least one kind`);
  }
  for (const op of json.operations) assert.ok(json.owners.some(owner => owner.id === op.owner), `${op.kind}: its owner is listed`);
  /* The route's own predicates choose the owner (spot checks across families). */
  const ops = byKind(json);
  assert.equal(ops.get("export-exact-cut").owner, "cut");
  assert.equal(ops.get("authorize-board-panel-sketch").owner, "board");
  assert.equal(ops.get("create-film").owner, "story");
  assert.equal(ops.get("authorize-proofs").owner, "proof");
  assert.equal(ops.get("choose-pitch").owner, "planning");
  assert.equal(ops.get("apply-edit-sequence-review").owner, "edit-sequence");
});

test("unsupported operations: the catalogue's ids with the fixed reply the route sends", async () => {
  const { json } = await get();
  assert.deepEqual(json.unsupported.map(row => row.id), [...catalogue.DIRECTOR_UNSUPPORTED_OPERATION_IDS]);
  for (const row of json.unsupported) {
    assert.equal(row.reply, catalogue.directorUnsupportedOperationReply(row.id));
    assert.equal(row.elsewhere, catalogue.directorUnsupportedOperationElsewhere(row.id).elsewhere);
    for (const kind of row.closest) assert.ok(row.reply.includes(catalogue.directorOperationWithExample(kind)), `${row.id}: ${kind}`);
  }
  assert.ok(json.unsupported.find(row => row.id === "lip-sync").closest.includes("preview-literal-motion"));
});

test("a planning-phase Film: the planning question's availability, with reasons; the GET writes nothing and asks no model", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const before = { state: await r.state(), project: await r.store.getProjectReadOnly(r.id), messages: await readDirectorMessages(r.id, 1000), passes: r.roomPasses(),
      readings: r.counts().readings, completions: r.completions.length };
    const { status, json } = await get(`?projectId=${r.id}`);
    assert.equal(status, 200, JSON.stringify(json.error ?? null));
    assert.equal(json.project.id, r.id);
    assert.equal(json.project.error, null);
    assert.equal(json.project.reading, "planning", json.project.readingWhy);
    assert.equal(json.switches.semantic, "on");
    const ops = byKind(json);
    assert.deepEqual(ops.get("choose-pitch").availability, { available: true, reason: null, basis: "planning-question" });
    const cut = ops.get("review-cut").availability;
    assert.equal(cut.available, false);
    assert.equal(cut.basis, "planning-question");
    /* The reason is the planning reading's own, as the route builds its context. */
    const ctx = { project: before.project, snapshot: await readDirectorConversation(before.project), history: before.messages, text: "", selectedShot: null };
    const told = studio.directorStudioPlanningReading(ctx).capabilities.find(row => row.kind === "review-cut");
    assert.ok(told.notNow && told.notNow.length > 10);
    assert.equal(cut.reason, told.notNow);
    assert.match(view.brainRoutingAvailabilityWords(ops.get("review-cut"), json), /^Not available now/);
    /* The statuses for this project: read from the same fields. */
    assert.equal(view.brainRoutingNow(ops.get("choose-pitch"), json), "available");
    assert.equal(view.brainRoutingNow(ops.get("review-cut"), json), "not-now");
    assert.equal(view.brainRoutingNow(ops.get("preview-literal-motion"), json), "not-read", "no adapter: availability is not read");
    /* Rendered: the Export and review workflow's row says it, and its detail quotes the reason word for word. */
    const ui = await explorer(context, json);
    await clickRendered(navButton(ui.draw(), "export"));
    assert.equal(opButton(ui.draw(), "review-cut").props["data-brain-routing-now"], "not-now");
    await clickRendered(opButton(ui.draw(), "review-cut"));
    const availability = one(ui.draw(), (n) => n.props["data-brain-routing-availability"] !== undefined, "the availability note");
    assert.equal(availability.props["data-brain-routing-availability"], "not-now");
    assert.ok(text(availability).includes(cut.reason), `the reason, verbatim: ${text(availability)}`);
    await clickRendered(navButton(ui.draw(), "story"));
    assert.equal(opButton(ui.draw(), "choose-pitch").props["data-brain-routing-now"], "available");
    assert.equal(ui.calls.length, 0, "the explorer makes no request of its own");
    for (const op of json.operations) {
      if (!op.semantic.reachable) assert.equal(op.availability, null, `${op.kind}: no adapter, no availability`);
      else assert.equal(typeof op.availability.available, "boolean", op.kind);
    }
    assert.ok(json.project.question, "the question waiting is named");
    await get(`?projectId=${r.id}`);
    assert.deepEqual(await r.state(), before.state, "no planning version, job or adoption written");
    assert.deepEqual(await r.store.getProjectReadOnly(r.id), before.project, "the project is unchanged");
    assert.deepEqual(await readDirectorMessages(r.id, 1000), before.messages, "no message written");
    assert.equal(r.roomPasses(), before.passes, "no Room Pass opened");
    assert.equal(r.counts().readings, before.readings, "no reading asked");
    assert.equal(r.completions.length, before.completions, "no model asked");
  } finally { restore(); }
});

/* ── the explorer: workflows, statuses, the exceptions in view ─────────────────────────────────────────────────── */

test("every operation sits in exactly one of the seven workflows, read from its command family; a family no workflow names fails here", async () => {
  const { json } = await get();
  const keys = new Set(Object.keys(view.BRAIN_ROUTING_WORKFLOW_OF_FAMILY));
  const workflows = new Set(view.BRAIN_ROUTING_WORKFLOWS.map(row => row.id));
  assert.equal(workflows.size, 7);
  const used = new Set();
  for (const op of json.operations) {
    const key = outcome.directorCommandFamily(op.kind) ?? catalogue.DIRECTOR_OPERATIONS[op.kind].family;
    assert.equal(view.brainRoutingFamilyKey(op), key, op.kind);
    assert.ok(keys.has(key), `${op.kind}: its family "${key}" is in no workflow; name it in BRAIN_ROUTING_WORKFLOW_OF_FAMILY`);
    assert.ok(workflows.has(view.brainRoutingWorkflowOf(op)), `${op.kind}: one of the seven workflows`);
    used.add(key);
  }
  assert.deepEqual([...keys].filter(key => !used.has(key)), [], "every family the table names is some operation's");
  /* Every catalogue family's kinds land in a workflow, and every outcome family is named, read from the sources. */
  for (const kind of catalogue.DIRECTOR_OPERATION_KINDS) {
    const family = outcome.directorCommandFamily(kind);
    assert.ok(family === null || keys.has(family), `outcome family ${family}`);
    if (family === null) assert.ok(keys.has(catalogue.DIRECTOR_OPERATIONS[kind].family), `catalogue family ${catalogue.DIRECTOR_OPERATIONS[kind].family}`);
  }
  for (const row of view.BRAIN_ROUTING_WORKFLOWS) assert.ok(json.operations.some(op => view.brainRoutingWorkflowOf(op) === row.id), `${row.id} holds at least one operation`);
  /* Where an artist looks for them. */
  const ops = byKind(json);
  for (const [kind, workflow] of [["choose-pitch", "story"], ["authorize-proofs", "story"], ["select-location", "cast"], ["adopt-character-reference", "cast"],
    ["make-asset-official", "assets"], ["authorize-board-panel-sketch", "board"], ["save-still-direction", "board"], ["save-motion-candidate", "motion"],
    ["authorize-production-clip", "motion"], ["apply-edit-sequence-review", "editor"], ["export-exact-cut", "export"], ["review-project-quality", "export"]])
    assert.equal(view.brainRoutingWorkflowOf(ops.get(kind)), workflow, kind);
  /* A family no workflow names is said to be in none (the view lists it under "In no workflow"), never forced into one. */
  assert.equal(view.brainRoutingWorkflowOf({ family: "sound", outcomeFamily: null }), null);
  assert.equal(view.brainRoutingWorkflowLabel(null), "In no workflow");
});

test("each status is computed from the response's own fields, and each has a one-sentence meaning", async () => {
  const { json } = await withSwitch("on", () => get());
  const ops = byKind(json);
  for (const op of json.operations) {
    assert.equal(view.brainRoutingNow(op, json), "no-project", `${op.kind}: no project, no availability status`);
    assert.equal(view.brainRoutingPath(op), !op.semantic.reachable ? "deterministic" : op.semantic.mode === "direct" ? "semantic-direct" : "semantic-card", op.kind);
    assert.equal(view.brainRoutingConfirm(op) === "confirm", op.semantic.mode === "card" || op.deciding || op.running, op.kind);
  }
  assert.ok(!ops.get("preview-literal-motion").semantic.reachable);
  assert.equal(view.brainRoutingPath(ops.get("preview-literal-motion")), "deterministic");
  assert.equal(view.brainRoutingPath(ops.get("choose-pitch")), "semantic-card");
  assert.equal(view.brainRoutingPath(ops.get("review-cut")), "semantic-direct");
  assert.equal(view.brainRoutingConfirm(ops.get("review-cut")), "none", "a read needs no confirmation");
  assert.equal(view.brainRoutingConfirm(ops.get("authorize-board-panel-sketch")), "confirm");
  const errored = { ...json, project: { id: "p", name: "P", reading: "none", readingWhy: "", question: null, error: "unreadable" } };
  assert.equal(view.brainRoutingNow(ops.get("choose-pitch"), errored), "unknown");
  const planned = { ...json, project: { id: "p", name: "P", reading: "general", readingWhy: "", question: null, error: null } };
  assert.equal(view.brainRoutingNow({ ...ops.get("choose-pitch"), availability: { available: false, reason: "No Film Pitches are waiting for a choice.", basis: "adapter" } }, planned), "not-now");
  assert.equal(view.brainRoutingNow({ ...ops.get("choose-pitch"), availability: { available: true, reason: null, basis: "adapter" } }, planned), "available");
  assert.equal(view.brainRoutingNow(ops.get("preview-literal-motion"), planned), "not-read");
  for (const words of [...Object.values(view.BRAIN_ROUTING_NOW), ...Object.values(view.BRAIN_ROUTING_PATH), ...Object.values(view.BRAIN_ROUTING_CONFIRM), ...Object.values(view.BRAIN_ROUTING_MARKS)]) {
    assert.match(words.meaning, /^[A-Z][^]*\.$/, words.label);
    assert.doesNotMatch(words.meaning.slice(0, -1), /\.\s/, `${words.label}: one sentence`);
  }
  /* Each status filter selects exactly the operations wearing that status. */
  for (const op of json.operations) {
    assert.equal(view.brainRoutingHasFlag(op, "confirmation"), view.brainRoutingConfirm(op) === "confirm");
    assert.equal(view.brainRoutingHasFlag(op, "not-semantic"), view.brainRoutingPath(op) === "deterministic");
  }
});

test("the typed reach gaps are the kinds no typed parser returns although their owner has one", async () => {
  const { json } = await get();
  const gaps = view.brainRoutingTypedGaps(json);
  const expected = json.operations.filter(op => !op.typed.parsers.length && json.owners.find(owner => owner.id === op.owner).typedParser).map(op => op.kind);
  assert.deepEqual(gaps.map(gap => gap.kind), expected);
  for (const kind of ["cancel-proofs", "draw-asset-variant", "animate-asset-variant", "cancel-asset-candidates", "pick-asset-variant", "make-asset-variant-official"])
    assert.ok(gaps.some(gap => gap.kind === kind), `${kind} is a typed reach gap`);
  assert.equal(gaps.find(gap => gap.kind === "cancel-proofs").parser.name, "typedDirectorPlanningCommand");
  assert.equal(gaps.find(gap => gap.kind === "draw-asset-variant").parser.name, "typedDirectorAssetCommand");
  assert.ok(!gaps.some(gap => gap.kind === "prepare-assets"), "a kind the asset parser returns is not a gap");
});

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const one = (tree, predicate, what) => { const found = renderedNodes(tree, predicate); assert.equal(found.length, 1, `one ${what}, saw ${found.length}`); return found[0]; };
const navButton = (tree, id) => one(tree, (n) => n.type === "button" && n.props["data-brain-routing-nav"] === id, `nav ${id}`);
const opButton = (tree, kind) => one(tree, (n) => n.type === "button" && n.props["data-brain-routing-op"] === kind, `operation ${kind}`);
const CLIENT = ["@/components/director-brain/brain-routing", "@/components/director-brain/brain-ui", "@/components/director-brain/brain-workspace", "@/components/director-brain/brain-copy"];
async function explorer(t, data) {
  const runtime = await componentRuntime({ clientModules: CLIENT });
  t.after(() => runtime.dispose());
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => { calls.push(String(url)); throw new Error("the explorer must not request anything"); });
  const { BrainRoutingExplorer } = await runtime.load("@/components/director-brain/brain-routing");
  return { calls, draw: () => runtime.render(BrainRoutingExplorer, { data }) };
}

test("the explorer: workflows with their counts, statuses as words, the authority exceptions always in view, the detail on a press", async (t) => {
  const { json } = await withSwitch("on", () => get());
  const ui = await explorer(t, json);
  let tree = ui.draw();
  assert.deepEqual(renderedNodes(tree, (n) => n.type === "button" && n.props["data-brain-routing-nav"] !== undefined).map(n => n.props["data-brain-routing-nav"]),
    ["all", ...view.BRAIN_ROUTING_WORKFLOWS.map(row => row.id), "exceptions", "unsupported", "owners"], "every workflow, then the references; nothing in no workflow");
  /* The first workflow lists exactly its operations, in catalogue order, each with its three statuses as words. */
  const story = json.operations.filter(op => view.brainRoutingWorkflowOf(op) === "story");
  const rows = renderedNodes(tree, (n) => n.type === "button" && n.props["data-brain-routing-op"] !== undefined);
  assert.deepEqual(rows.map(n => n.props["data-brain-routing-op"]), story.map(op => op.kind));
  const pitch = opButton(tree, "choose-pitch");
  assert.equal(pitch.props["data-brain-routing-path"], "semantic-card");
  assert.match(text(pitch), /No project \S+ Semantic · card \S+ Requires confirmation/, "three statuses, each a glyph and words");
  assert.match(text(navButton(tree, "story")).trim(), new RegExp(`^Story and planning ${story.length} operations · ${story.filter(op => op.semantic.reachable).length} semantic`));

  /* The exceptions, in view above the workspace: every class, read from the response. */
  const notice = one(tree, (n) => n.props["data-brain-routing-exceptions-notice"] !== undefined, "the exceptions notice");
  assert.match(text(notice), new RegExp(`${json.typedBound.length} typed confirmations run directly`));
  assert.doesNotMatch(text(notice), /approves the Board and builds its production Shots|admits one panel sketch on the GPU/, "the Board's decisions are no longer exceptions");
  assert.doesNotMatch(text(notice), /save motion candidate/, "nor is a typed motion save, which runs nothing");
  assert.match(text(notice), new RegExp(`${view.brainRoutingTypedGaps(json).length} kinds are never read from typed words`));
  assert.match(text(notice), /cancel proofs, continue from look, new looks \(typedDirectorPlanningCommand\)/);
  assert.match(text(notice), /draw asset variant/);

  /* Its page lists every kind of every class; each opens its detail. */
  await clickRendered(renderedNodes(tree, (n) => n.type === "opaque-component" || n.type === "button").find(n => text(n).trim() === "Show the exceptions"));
  tree = ui.draw();
  assert.equal(one(tree, (n) => n.props["data-brain-routing-scope"] !== undefined, "the centre").props["data-brain-routing-scope"], "exceptions");
  assert.deepEqual(renderedNodes(tree, (n) => n.type === "button" && n.props["data-brain-routing-exception"] !== undefined).map(n => n.props["data-brain-routing-exception"]),
    [...json.typedBound.map(row => row.kind), ...json.typedPointed.map(row => row.kind), ...view.brainRoutingTypedGaps(json).map(gap => gap.kind)]);
  assert.ok(!renderedNodes(tree, (n) => n.type === "button" && n.props["data-brain-routing-exception"] === "approve-build-board-production").length, "the Board approval is no longer listed");
  await clickRendered(one(tree, (n) => n.type === "button" && n.props["data-brain-routing-exception"] === "authorize-production-clip", "the take authorization"));
  let detail = one(ui.draw(), (n) => n.props["data-brain-routing-op-detail"] !== undefined, "the detail");
  assert.equal(detail.props["data-brain-routing-op-detail"], "authorize-production-clip");
  assert.match(text(detail), /Legacy exception: typed words run it directly, with no card, while bound to the take proposal on screen/);

  /* An operation's detail: its owner, validators, authority, entry paths and admission. */
  await clickRendered(navButton(ui.draw(), "motion"));
  await clickRendered(opButton(ui.draw(), "authorize-production-clip"));
  detail = one(ui.draw(), (n) => n.props["data-brain-routing-op-detail"] !== undefined, "the detail");
  assert.equal(detail.props["data-brain-routing-op-detail"], "authorize-production-clip");
  for (const words of ["executeDirectorProductionCommand", "lib/director/production-commands.ts", "parseDirectorProductionCommand", "isDirectorProductionCommand",
    "Requires confirmation", "GPU or budget", "Legacy typed exception", "Semantic reading", "Typed legacy parser", "Direct UI command", "Card press", "admits the work"])
    assert.ok(text(detail).includes(words), `the detail says ${words}`);

  /* Search and a status filter work across workflows: the totals say how many match elsewhere, and "All operations" shows them. */
  const search = one(ui.draw(), (n) => n.type === "input" && n.props["aria-label"] === "Search operations in every workflow", "the search");
  search.props.onChange({ target: { value: "panel sketch" } });
  tree = ui.draw();
  const inOrder = (flags, query = "") => view.BRAIN_ROUTING_WORKFLOWS.flatMap(row => json.operations.filter(op => view.brainRoutingWorkflowOf(op) === row.id
    && view.brainRoutingMatches(op, json, { query, flags }))).map(op => op.kind);
  const board = json.operations.filter(op => view.brainRoutingWorkflowOf(op) === "board");
  const boardMatches = board.filter(op => view.brainRoutingMatches(op, json, { query: "panel sketch", flags: [] })).length;
  assert.ok(boardMatches >= 1, "the panel sketch is on the Board");
  assert.match(text(navButton(tree, "board")).trim(), new RegExp(`^Board and stills ${boardMatches} of ${board.length} match`));
  await clickRendered(navButton(tree, "all"));
  const listedOps = () => renderedNodes(ui.draw(), (n) => n.type === "button" && n.props["data-brain-routing-op"] !== undefined).map(n => n.props["data-brain-routing-op"]);
  assert.deepEqual(listedOps(), inOrder([], "panel sketch"));
  /* A status filter, across every workflow: only the legacy typed exceptions. */
  one(ui.draw(), (n) => n.type === "input" && n.props["aria-label"] === "Search operations in every workflow", "the search").props.onChange({ target: { value: "" } });
  await clickRendered(one(ui.draw(), (n) => n.type === "button" && text(n).trim() === view.BRAIN_ROUTING_MARKS.exception.label && n.props["aria-pressed"] === false, "the exception filter"));
  assert.deepEqual([...listedOps()].sort(), [...typed.DIRECTOR_TYPED_BOUND_KINDS].sort());
  assert.deepEqual(listedOps(), inOrder(["typed-exception"]));
  assert.equal(ui.calls.length, 0, "no request");
});

test("an unknown project is 404 and a malformed id is 400", async () => {
  assert.equal((await get("?projectId=00000000-0000-4000-8000-000000000000")).status, 404);
  assert.equal((await get("?projectId=..%2Fetc")).status, 400);
});
