import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";

// The case panel's summary is a count of loaded records. While the selected
// case's records are in flight, or after their read failed, there is no count
// to show: a zero there would assert an empty investigation nobody observed.
const moduleName = "@/components/rnd/forensics/forensics-workspace";
const clientModules = [moduleName, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/investigator-workbench", "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const caseRecord = n => ({ id: id(n), title: `Investigation ${n}`, status: "open", createdAt: new Date(Date.UTC(2026, 9, 1, 0, n)).toISOString() });
const detailFor = n => ({ case: caseRecord(n), evidence: [{ id: id(n * 100 + 1), originalFilename: `source-${n}.wav`, declaredMime: "audio/wav", receivedAt: "2026-10-01T00:00:00.000Z", original: { id: id(n * 100 + 2), sha256: "1".repeat(64), byteLength: 900 } }], experiments: [], attempts: [], receipts: [], audit: [], acquisitions: [] });
const row = (caseId, n, record, status = "CURRENT") => ({ event: { id: id(9000 + n), caseId }, eventSha256: String(n % 10).repeat(64), record: { ...record, entityId: id(8000 + n) }, payload: { record: { entityId: id(8000 + n) } }, status, supersededBy: [] });
function investigationFor(detail, { questions = 0, superseded = 0, findings = 0 } = {}) {
  const c = detail.case.id, q = { kind: "question", title: "What is audible?", description: "", evidence: [], status: "open" };
  const f = { kind: "finding", observation: "Observed event", anchor: null, interpretation: null, hypothesis: null, limitations: [], review: { status: "draft", note: "" }, citations: [], question: { eventId: id(9000) } };
  return { schema: "forensic-case-investigation-view/v1", caseId: c, limitations: [],
    questions: [...Array.from({ length: questions }, (_, i) => row(c, i, q)), ...Array.from({ length: superseded }, (_, i) => row(c, 50 + i, q, "SUPERSEDED"))],
    findings: Array.from({ length: findings }, (_, i) => row(c, 100 + i, f)) };
}
const analyzers = [{ id: "container", label: "Container", description: "Recorded container observations", available: true, reason: null, defaultParameters: { maxPackets: 256 }, resources: {}, capabilities: {} }];
const writes = calls => calls.filter(({ init }) => init.method && !["GET", "HEAD"].includes(init.method));
const panel = tree => { const found = renderedNodes(tree, n => n.props["aria-label"] === "Investigation questions and findings"); assert.equal(found.length, 1, "the case panel is rendered for the loaded case"); return found[0]; };
// The Findings view states its count beside its heading; it is never a toggle that could hide a loading state.
const summary = tree => { const found = renderedNodes(panel(tree), n => "data-investigation-summary" in n.props); assert.equal(found.length, 1, "one investigation summary"); return found[0]; };
const findingsTab = tree => { const found = renderedNodes(tree, n => n.type === "button" && n.props.role === "tab" && n.props.id === "Investigation-workspace-findings"); assert.equal(found.length, 1); return found[0]; };
const digest = tree => { const found = renderedNodes(tree, n => n.props["aria-label"] === "Investigator findings summary"); assert.equal(found.length, 1, "the overview summarises investigator findings"); return found[0]; };
const summaryText = tree => renderedText(summary(tree)).replace(/\s+/g, " ").trim();
const caseButton = (tree, detail) => renderedNodes(tree, n => n.type === "button" && n.props.title === `${detail.case.title}\n${detail.case.id}`)[0];

/** Each investigation read is held until the test answers it, so the loading
 * window between case detail and records is observed rather than raced. */
async function workspace(details) {
  const oldFetch = globalThis.fetch, calls = [], pending = new Map();
  globalThis.fetch = async (url, init = {}) => {
    url = String(url); calls.push({ url, init });
    if (url === "/api/forensics/cases") return Response.json({ cases: details.map(d => d.case) });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers });
    const detail = details.find(d => url === `/api/forensics/cases/${d.case.id}`);
    if (detail) return Response.json(detail);
    const asked = details.find(d => url === `/api/forensics/cases/${d.case.id}/investigation`);
    if (asked) return new Promise(resolve => { pending.set(asked.case.id, [...(pending.get(asked.case.id) ?? []), resolve]); });
    throw new Error(`Unexpected request ${url}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  try {
    const { ForensicsWorkspace } = await runtime.load(moduleName), draw = () => runtime.render(ForensicsWorkspace, {});
    const flush = async () => { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } return draw(); };
    return { calls, draw, flush,
      waiting: detail => (pending.get(detail.case.id) ?? []).length,
      async answer(detail, response) { const queue = pending.get(detail.case.id) ?? []; assert.ok(queue.length, `an investigation read for ${detail.case.title} is in flight`); pending.delete(detail.case.id); queue.forEach(resolve => resolve(response())); return flush(); },
      dispose() { runtime.dispose(); globalThis.fetch = oldFetch; } };
  } catch (error) { runtime.dispose(); globalThis.fetch = oldFetch; throw error; }
}

test("the case summary shows loading until the selected case's records arrive, and never a zero or another case's counts", async () => {
  const populated = detailFor(12), empty = detailFor(11), w = await workspace([populated, empty]);
  try {
    let tree = await w.flush();
    assert.equal(tree.props["data-case-id"], populated.case.id, "the most recent case opens first");
    assert.equal(w.waiting(populated), 1);
    assert.match(renderedText(digest(tree)), /Loading investigation records…/, "the overview digest waits for the records");
    assert.doesNotMatch(renderedText(digest(tree)), /\d+ (?:current )?findings?\b|\d+ questions?\b/, "the overview digest shows no count before the records arrive");
    await clickRendered(findingsTab(tree)); tree = await w.flush();
    assert.equal(summaryText(tree), "Loading investigation records…");
    assert.equal(panel(tree).props["aria-busy"], true);
    assert.doesNotMatch(renderedText(tree), /Questions \d/, "no count is asserted before the records arrive");
    assert.equal(renderedText(renderedNodes(panel(tree), n => n.props.role === "status")).trim(), "Loading investigation records…");
    assert.equal(renderedNodes(panel(tree), n => n.props["aria-label"] === "Saved investigation questions").length, 0, "no empty-list guidance stands in for unloaded records");

    tree = await w.answer(populated, () => Response.json({ investigation: investigationFor(populated, { questions: 3, superseded: 2, findings: 3 }) }));
    assert.equal(summaryText(tree), "Questions 3 · Findings 3", "only current revisions are counted");
    assert.equal(panel(tree).props["aria-busy"], false);

    await clickRendered(caseButton(tree, empty)); tree = await w.flush();
    assert.equal(tree.props["data-case-id"], empty.case.id);
    assert.equal(summaryText(tree), "Loading investigation records…");
    assert.doesNotMatch(renderedText(tree), /Questions 3|Findings 3/, "the previous case's counts never appear on the newly selected case");

    tree = await w.answer(empty, () => Response.json({ investigation: investigationFor(empty) }));
    assert.equal(summaryText(tree), "Questions 0 · Findings 0", "zero is shown once a loaded case genuinely has no records");
    assert.equal(renderedNodes(panel(tree), n => n.props["aria-label"] === "Saved investigation questions").length, 1, "the loaded empty case shows its real, empty lists");

    await clickRendered(caseButton(w.draw(), populated)); tree = await w.flush();
    assert.equal(summaryText(tree), "Loading investigation records…");
    assert.doesNotMatch(renderedText(tree), /Questions 0/, "the empty case's zero is not carried back");
    tree = await w.answer(populated, () => Response.json({ investigation: investigationFor(populated, { questions: 3, superseded: 2, findings: 3 }) }));
    assert.equal(summaryText(tree), "Questions 3 · Findings 3");

    assert.equal(writes(w.calls).length, 0, "opening and switching investigations writes nothing");
  } finally { w.dispose(); }
});

test("a failed investigation read is shown as unavailable with its error, never as an empty case", async () => {
  const failing = detailFor(13), w = await workspace([failing]);
  try {
    let tree = await w.flush();
    await clickRendered(findingsTab(tree)); tree = await w.flush();
    assert.equal(summaryText(tree), "Loading investigation records…");
    tree = await w.answer(failing, () => Response.json({ error: "Investigation index unreadable" }, { status: 500 }));
    assert.equal(summaryText(tree), "Investigation records unavailable");
    assert.equal(panel(tree).props["aria-busy"], false);
    assert.match(renderedText(renderedNodes(panel(tree), n => n.props.role === "alert")), /Investigation index unreadable/);
    assert.doesNotMatch(renderedText(tree), /Questions \d|Findings \d/, "a failed read is not presented as zero records");

    assert.equal(renderedNodes(panel(tree), n => n.props["aria-label"] === "Saved investigation questions").length, 0, "no empty lists are substituted for the failed read");
    assert.equal(renderedNodes(panel(tree), n => n.props.role === "status").length, 0, "the failure is not presented as still loading");
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});
