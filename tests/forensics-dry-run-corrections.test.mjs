/** F15 dry-run product corrections: recorded outcomes, execution-scope presentation, the visible "Record a
 * finding" action, bounded status refresh and finding-citation guidance. Controlled UI contracts only; nothing
 * here is native execution evidence or scientific qualification. */
import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { reportDetail } from "./fixtures/case-report-ui-contract.mjs";
import { recordedOutcome, unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";
import { executionScopeFrom, scopeStanding, scopeRuntimeStatement, EXECUTION_SCOPE_SCHEMA } from "@/lib/forensics/execution-scope";
import { partitionGuideActions } from "@/lib/forensics/investigation-guide";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, sha = n => String(n).repeat(64);
const text = node => renderedText(node).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };

test("recorded outcome: a user cancellation reads as one, keeps the sealed failed completion, and never as a malfunction", () => {
  const receipt = (n, completion, execution = {}) => ({ id: id(n), attemptId: id(n + 100), completion, execution });
  const detail = { receipts: [receipt(1, "failed"), receipt(2, "failed", { failure: { code: "cancelled" } }), receipt(3, "complete"), receipt(4, "failed"), receipt(5, "partial"), receipt(6, "failed")],
    attempts: [{ id: id(101), status: "cancelled" }, { id: id(102), status: "failed" }, { id: id(103), status: "succeeded" }, { id: id(104), status: "refused" }, { id: id(105), status: "succeeded" }, { id: id(106), status: "failed" }] };
  const before = structuredClone(detail);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => recordedOutcome(detail, id(n)).outcome), ["cancelled", "cancelled", "completed", "refused", "partial", "failed"]);
  assert.equal(recordedOutcome(detail, id(1)).label, "Cancelled by user — recorded as failed completion");
  assert.match(recordedOutcome(detail, id(1)).explanation, /does not indicate an analyzer malfunction/);
  assert.equal(recordedOutcome(detail, id(6)).label, "Failed", "a genuine failure is never presented as a stop");
  assert.equal(recordedOutcome(detail, id(9)).outcome, "unknown"); assert.equal(recordedOutcome(null, id(1)).label, "Awaiting authoritative status");
  assert.deepEqual(detail, before, "the sealed completion is read, never rewritten");
  assert.equal(unreportedReceiptStatus(detail, id(1)), "Cancelled by user — recorded as failed completion");
  assert.equal(unreportedReceiptStatus(detail, id(6)), "Failed / refused");
});

test("execution scope: absent means no scope, anything malformed authorizes nothing, and production tools are unchanged", async () => {
  const known = ["container", "metadata", "jpeg-structure", "capture-residual", "frame-selection"], valid = JSON.stringify({ schema: EXECUTION_SCOPE_SCHEMA, name: "F15 evaluation scope", authorized: ["container", "jpeg-structure"] });
  assert.equal(executionScopeFrom({}, known), null); assert.equal(executionScopeFrom({ FORENSICS_EXECUTION_SCOPE: "" }, known), null);
  const scope = executionScopeFrom({ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: valid }, known);
  assert.deepEqual({ ...scope, authorized: [...scope.authorized] }, { schema: EXECUTION_SCOPE_SCHEMA, name: "F15 evaluation scope", authorized: ["container", "jpeg-structure"], valid: true });
  for (const [env, why] of [[{ FORENSICS_EXECUTION_SCOPE: valid }, "outside an evaluation instance"], [{ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: "{" }, "unparseable"],
    [{ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: valid.replace("jpeg-structure", "unknown-analyzer") }, "unknown analyzer"], [{ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: valid.replace('"jpeg-structure"', '"container"') }, "duplicate"],
    [{ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: JSON.stringify({ ...JSON.parse(valid), extra: true }) }, "extra key"], [{ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: JSON.stringify({ ...JSON.parse(valid), authorized: [] }) }, "empty"],
    [{ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: JSON.stringify({ ...JSON.parse(valid), name: "<script>" }) }, "unsafe name"], [{ ZB_FORENSICS_EVALUATION: "1", FORENSICS_EXECUTION_SCOPE: valid.replace(EXECUTION_SCOPE_SCHEMA, "other/v1") }, "schema"]]) {
    const bad = executionScopeFrom(env, known); assert.equal(bad.valid, false, why); assert.deepEqual([...bad.authorized], [], why);
    assert.equal(scopeStanding(bad, ["container"]).authorized, false, `${why}: nothing is presented as authorized`);
  }
  assert.deepEqual(scopeStanding(scope, ["container"]), { name: "F15 evaluation scope", authorized: true, valid: true });
  assert.equal(scopeStanding(scope, ["capture-residual"]).authorized, false); assert.equal(scopeStanding(scope, ["frame-selection", "container"]).authorized, true);
  assert.equal(scopeStanding(null, ["container"]), null); assert.equal(scopeStanding(scope, []), null, "an instrument that executes nothing has no standing");
  assert.match(scopeRuntimeStatement(scopeStanding(scope, ["capture-residual"]), true), /^Installed and available in the native runtime, but outside this instance's F15 evaluation scope: a run is refused by that scope .*Availability is not qualification$/);
  assert.match(scopeRuntimeStatement(scopeStanding(scope, ["container"]), true), /authorized by this instance's F15 evaluation scope\. Authorization by a scope is not scientific qualification$/);

  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/forensics/analyst-tools"] });
  try {
    const { analystTools, toolGuidance } = await runtime.load("@/components/rnd/forensics/analyst-tools");
    const analyzers = ["container", "capture-residual", "frame-selection"].map(a => ({ id: a, label: a, description: a, available: true, reason: null, defaultParameters: {}, resources: {}, revision: null, capabilities: {} }));
    const plain = analystTools(analyzers), scoped = analystTools(analyzers, scope);
    assert.ok(plain.every(t => !Object.hasOwn(t, "scope")), "without a scope the tool list is exactly as before");
    assert.deepEqual(scoped.map(({ scope: _, ...t }) => t), plain, "a scope changes no availability, qualification or reason");
    const by = (tools, tid) => tools.find(t => t.id === tid);
    assert.equal(by(scoped, "container").scope.authorized, true); assert.equal(by(scoped, "capture-residual").scope.authorized, false); assert.equal(by(scoped, "geometry").scope.authorized, false);
    assert.equal(by(scoped, "capture-residual").available, true, "availability is reported as it is; refusal is a separate fact");
    assert.equal(Object.hasOwn(by(scoped, "lego-scene"), "scope"), false);
    assert.equal(toolGuidance(by(plain, "container"), undefined, analyzers, null).runtime, "Analyzer available");
    assert.match(toolGuidance(by(scoped, "capture-residual"), undefined, analyzers, null).runtime, /^Installed and available in the native runtime, but outside/);
  } finally { runtime.dispose(); }
});

test("Guide: Record a finding stays among the visible next actions, in order, never duplicated", () => {
  const a = kinds => kinds.map((kind, i) => ({ key: `${kind}-${i}`, kind }));
  const late = partitionGuideActions(a(["run-instrument", "run-instrument", "open-analysis", "review-interval", "compare", "create-finding", "continue-report"]));
  assert.deepEqual(late.primary.map(x => x.kind), ["run-instrument", "run-instrument", "open-analysis", "create-finding"]);
  assert.deepEqual(late.more.map(x => x.kind), ["review-interval", "compare", "continue-report"]);
  const early = partitionGuideActions(a(["create-finding", "run-instrument", "compare", "open-analysis"]));
  assert.deepEqual(early.primary.map(x => x.kind), ["create-finding", "run-instrument", "compare"]); assert.deepEqual(early.more.map(x => x.kind), ["open-analysis"]);
  assert.deepEqual(partitionGuideActions(a(["run-instrument", "compare", "open-analysis", "review-interval"])).primary.length, 3, "nothing is pinned when no finding can be recorded");
});

test("status refresh is faster only while an attempt of the case is active", async () => {
  const delays = [], real = { setInterval: globalThis.setInterval, fetch: globalThis.fetch };
  globalThis.setInterval = (fn, ms, ...rest) => { delays.push(ms); return real.setInterval(() => {}, 2 ** 30, ...rest); };
  const render = async detail => {
    globalThis.fetch = async url => {
      if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
      if (url === "/api/forensics/analyzers") return Response.json({ service: { available: false, reason: "No native backend is needed." }, analyzers: [] });
      if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
      return Response.json({ error: "not used" }, { status: 404 });
    };
    const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/forensics/forensics-workspace", "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"] });
    try {
      const { ForensicsWorkspace } = await runtime.load("@/components/rnd/forensics/forensics-workspace"), { CASE_POLL_MS } = await runtime.load("@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES);
      for (let i = 0; i < 8; i++) { runtime.render(ForensicsWorkspace, {}); await runtime.flushEffects(); }
      return CASE_POLL_MS;
    } finally { runtime.dispose(); }
  };
  try {
    const idle = reportDetail(); idle.attempts = idle.attempts.map(x => ({ ...x, status: "succeeded" }));
    assert.deepEqual({ ...await render(idle) }, { active: 1500, idle: 5000 }); assert.ok(delays.includes(5000)); assert.equal(delays.includes(1500), false, "an idle case keeps the ordinary cadence");
    delays.length = 0; const active = reportDetail();
    active.attempts = [{ id: id(700), caseId: active.case.id, experimentId: active.experiments[0].id, status: "running", createdAt: "2026-11-04T00:00:00.000Z", updatedAt: "2026-11-04T00:00:01.000Z" }];
    await render(active); assert.ok(delays.includes(1500), "a running attempt is watched closely until it settles");
  } finally { globalThis.setInterval = real.setInterval; globalThis.fetch = real.fetch; }
});

function drawerFixture() {
  const original = { id: id(3), role: "encoded-original", storage: "originals", objectKey: sha(1), sha256: sha(1), byteLength: 100 }, source = { evidenceId: id(2), artifact: original };
  const question = { kind: "question", entityId: id(4), title: "What does the photo record?", description: "Controlled UI fixture", evidence: [source], status: "open" };
  const event = { id: id(5), caseId: id(1), at: "2026-11-04T00:00:00Z", actor: "local-analyst", kind: "human-note", subjectId: id(1), details: { note: "fixture", supersedes: null } };
  const q = { event, eventSha256: sha(4), record: question, payload: { record: question }, status: "CURRENT", supersededBy: [] };
  const receipt = { id: id(21), caseId: id(1), experimentId: id(20), analyzer: { id: "metadata", version: "2" }, completion: "complete", receiptSha256: sha(7), findings: [{ id: "make", name: "Camera make", kind: "observation" }, { id: "model", name: "Camera model", kind: "observation" }] };
  const calls = [], detail = { case: { id: id(1), status: "open" }, evidence: [{ id: id(2), caseId: id(1), original, originalFilename: "photo.jpg" }], experiments: [{ id: id(20), caseId: id(1), inputs: [{ evidenceId: id(2) }] }], receipts: [receipt] };
  const workspace = { caseId: id(1), evidenceId: id(2), detail, busy: null, investigation: { schema: "forensic-case-investigation-view/v1", caseId: id(1), questions: [q], findings: [], limitations: [] }, findingDraft: { source, editing: null }, closeFindingDraft() {},
    appendInvestigation: async mutation => { calls.push(structuredClone(mutation)); return { event: { ...event, id: mutation.requestId }, eventSha256: sha(8), record: mutation.record, status: "CURRENT", supersededBy: [] }; } };
  return { workspace, receipt, calls };
}

test("finding drawer: a cited receipt needs its findings, the incomplete citation is shown in place, and a refusal is summarized with a way to each fix", async () => {
  const f = drawerFixture(), before = globalThis.document, focused = [], opened = [];
  globalThis.document = { getElementById: target => ({ closest: () => ({ get open() { return false; }, set open(v) { opened.push([target, v]); } }), querySelector: () => ({ focus: () => focused.push(target) }), focus: () => focused.push(target) }) };
  const runtime = await componentRuntime({ memoizeHooks: true, clientModules: ["@/components/rnd/forensics/investigator-workbench"] });
  try {
    const { InvestigatorFindingDrawer } = await runtime.load("@/components/rnd/forensics/investigator-workbench"), draw = () => runtime.render(InvestigatorFindingDrawer, { workspace: f.workspace });
    const fieldset = () => renderedNodes(draw(), n => n.type === "fieldset" && n.props.id === `finding-citation-${f.receipt.id}`)[0];
    const submit = async () => { renderedNodes(draw(), n => n.type === "form")[0].props.onSubmit({ preventDefault() {} }); await new Promise(r => setImmediate(r)); };
    control(draw(), "Finding human observation").props.onChange({ target: { value: "The photo carries camera metadata." } });
    assert.match(text(draw()), /tick its receipt, then tick each of that receipt's recorded findings you rely on/);
    assert.match(text(fieldset()), /^Receipt metadata\s*\/v\s*2 · complete · 00000000/, "the receipt is named as a receipt, separately from its findings");
    renderedNodes(fieldset(), n => n.type === "input" && n.props.type === "checkbox")[0].props.onChange({ target: { checked: true } });
    let tree = draw();
    assert.equal(fieldset().props["data-citation-incomplete"], "true");
    assert.match(text(fieldset()), /Incomplete · this receipt is cited, but none of its 2 recorded findings are selected/);
    assert.match(text(control(tree, "Recorded findings of receipt 00000000")), /Recorded findings of this receipt.*Camera make.*Camera model/);
    assert.ok(renderedNodes(tree, n => n.type === "summary").some(n => /Recorded observations and measurements · 1\s*\/4\s*· 1 incomplete/.test(text(n))));
    assert.ok(renderedNodes(control(tree, "Recorded findings of receipt 00000000"), n => n.type === "input").every(n => n.props.checked === false), "no finding is associated automatically");

    await submit(); tree = draw();
    assert.equal(f.calls.length, 0, "validation is unchanged: nothing is appended");
    const alerts = renderedNodes(tree, n => n.props.role === "alert"); assert.equal(alerts.length, 1, "one announced refusal");
    assert.equal(alerts[0].props["aria-labelledby"], "finding-error-title"); assert.equal(alerts[0].props.tabIndex, -1, "the summary can take focus");
    assert.match(text(alerts[0]), /^Finding not saved\s*Each instrument reference needs an exact receipt and selected finding\./);
    await clickRendered(renderedButton(alerts[0], "Select a recorded finding of receipt metadata · 00000000"));
    assert.deepEqual(opened, [[`finding-citation-${f.receipt.id}`, true]]); assert.deepEqual(focused, [`finding-citation-${f.receipt.id}`]);
    assert.match(text(tree), /Not saved · see “Finding not saved” at the top of this form/);

    const make = renderedNodes(control(draw(), "Recorded findings of receipt 00000000"), n => n.type === "input")[0]; make.props.onChange({ target: { checked: true } });
    assert.equal(fieldset().props["data-citation-incomplete"], undefined); assert.match(text(fieldset()), /1 of 2 recorded findings of this receipt selected/);
    await submit(); assert.equal(f.calls.length, 1); assert.deepEqual(f.calls[0].record.citations.map(c => [c.receiptId, c.findingIds]), [[f.receipt.id, ["make"]]]);
  } finally { runtime.dispose(); if (before === undefined) delete globalThis.document; else globalThis.document = before; }
});

test("execution scope in the workspace: the picker and badge say refused-by-scope for an installed analyzer, and say nothing new without a scope", async () => {
  const analyzer = (a, available = true) => ({ id: a, label: a, description: a, available, reason: available ? null : "Unavailable", resources: {}, capabilities: {}, defaultParameters: {}, revision: null });
  const scope = { schema: EXECUTION_SCOPE_SCHEMA, name: "F15 evaluation scope", authorized: ["container"], valid: true }, before = globalThis.fetch;
  const render = async (executionScope, residualAvailable = true) => {
    const detail = reportDetail();
    globalThis.fetch = async url => {
      if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
      if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers: [analyzer("container"), analyzer("capture-residual", residualAvailable)], ...(executionScope ? { executionScope } : {}) });
      if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
      return Response.json({ error: "not used" }, { status: 404 });
    };
    const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/forensics/forensics-workspace", "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"] });
    try {
      const { ForensicsWorkspace } = await runtime.load("@/components/rnd/forensics/forensics-workspace"), draw = () => runtime.render(ForensicsWorkspace, {}), flush = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); } return draw(); };
      let tree = await flush(); await clickRendered(renderedButton(control(tree, "Investigation workspace"), "Analyze")); tree = await flush();
      const picker = control(tree, "Choose analyzer"), options = renderedNodes(picker, n => n.type === "option").map(text);
      picker.props.onChange({ target: { value: "capture-residual" } }); tree = await flush();
      const badges = renderedNodes(tree, n => n.type === "span").map(text); // StateBadge renders a span with its exact text
      return { options, badges };
    } finally { runtime.dispose(); }
  };
  try {
    const scoped = await render(scope);
    assert.ok(scoped.options.some(o => /^Capture residual comparison · F8\.1\s*· refused by scope$/.test(o)), JSON.stringify(scoped.options));
    assert.ok(scoped.options.some(o => /^Container & streams · F1–F3$/.test(o)), "an authorized, available analyzer keeps its ordinary label");
    assert.ok(scoped.badges.includes("Installed · Refused by F15 evaluation scope"), JSON.stringify(scoped.badges));
    assert.equal(scoped.badges.includes("Runtime available"), false, "an out-of-scope analyzer is never presented as runtime available alone");
    const down = await render(scope, false);
    assert.ok(down.badges.includes("Unavailable · Refused by F15 evaluation scope"), `an unavailable excluded analyzer states both facts: ${JSON.stringify(down.badges)}`);
    assert.ok(down.options.some(o => /^Capture residual comparison · F8\.1\s*· unavailable$/.test(o)));
    const plain = await render(null);
    assert.ok(plain.options.some(o => /^Capture residual comparison · F8\.1$/.test(o))); assert.ok(plain.badges.includes("Runtime available"), "production presentation is unchanged");
    assert.equal(plain.badges.some(b => /scope/.test(b)), false);
  } finally { globalThis.fetch = before; }
});

test("finding drawer: a Save disabled for want of a question says why, next to the control it describes", async () => {
  const f = drawerFixture(); f.workspace.investigation = { ...f.workspace.investigation, questions: [] };
  const runtime = await componentRuntime({ memoizeHooks: true, clientModules: ["@/components/rnd/forensics/investigator-workbench"] });
  try {
    const { InvestigatorFindingDrawer } = await runtime.load("@/components/rnd/forensics/investigator-workbench"), draw = () => runtime.render(InvestigatorFindingDrawer, { workspace: f.workspace });
    control(draw(), "Finding human observation").props.onChange({ target: { value: "An observation." } });
    const save = renderedButton(draw(), "Save finding");
    assert.equal(save.props.disabled, true); assert.equal(save.props["aria-describedby"], "finding-save-requirement");
    const hint = renderedNodes(draw(), n => n.props.id === "finding-save-requirement"); assert.equal(hint.length, 1);
    assert.match(text(hint[0]), /A finding answers an investigation question about this source\. Select one above, or add one inline, to save\./);
    assert.equal(f.calls.length, 0);
  } finally { runtime.dispose(); }
});
