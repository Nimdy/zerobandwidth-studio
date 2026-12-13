import assert from "node:assert/strict";
import { test } from "node:test";
import { mkProject, mkShot } from "./helpers.mjs";
import { createDirectorReorderProposal } from "@/lib/director/reorder-proposal";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";

function fixture() {
  const project = mkProject([
    mkShot({ id: "a", label: "Arrival", index: 0, audioStart: 0, audioEnd: 4, durationSeconds: 4, sceneNumber: 1 }),
    mkShot({ id: "b", label: "Departure", index: 1, audioStart: 4, audioEnd: 11, durationSeconds: 7, sceneNumber: 2 }),
    mkShot({ id: "c", label: "Coda", index: 2, audioStart: null, audioEnd: null, durationSeconds: 3, sceneNumber: 3 }),
  ]);
  project.updatedAt = "2026-09-07T20:00:00.000Z";
  return { project, view: { proposal: createDirectorReorderProposal(project, { shotId: "b", direction: "earlier" }, "canonical-id", "2026-09-07T20:01:00.000Z"), historySyncPending: false } };
}

test("edited reorder card previews contiguous cut positions and source frame selection", async () => {
  const { project } = fixture();
  project.timelineEditMode = { version: 1, fps: 24 };
  project.shots = project.shots.map((shot, index) => {
    const clip = { filename: `${shot.id}.mp4`, subfolder: "fixture", type: "output" };
    return { ...shot, clip, clipRunId: `run-${index}`, clipEdit: { version: 1,
      source: { ref: clip, clipRunId: `run-${index}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 120, fpsNumerator: 24, fpsDenominator: 1 },
      inFrame: 0, outFrame: (index + 1) * 24, holdFrames: 24, outputFps: 24 } };
  });
  const proposal = createDirectorReorderProposal(project, { shotId: "b", direction: "earlier" }, "edited-ui", project.updatedAt);
  const runtime = await componentRuntime();
  const { DirectorReorderProposalCard } = await runtime.load("@/components/director/reorder-proposal-card");
  const tree = runtime.render(DirectorReorderProposalCard, { view: { proposal, historySyncPending: false }, onDecision() {} });
  const text = renderedText(tree).replace(/\s+/g, " ");
  assert.match(text, /Cut window.*Edited duration.*Source selection/);
  assert.match(text, /Departure.*2 → 1.*2 → 2.*2\.000–5\.000 s → 0\.000–3\.000 s.*3\.000 s → 3\.000 s.*0\s*–\s*47.*24 hold frames/);
});

test("proposal card shows every shot's before/after position, scene, audio window, duration and restore order", async () => {
  const runtime = await componentRuntime();
  const { DirectorReorderProposalCard } = await runtime.load("@/components/director/reorder-proposal-card");
  const { view } = fixture(); const calls = [];
  const tree = runtime.render(DirectorReorderProposalCard, { view, onDecision: (...args) => calls.push(args) });
  assert.deepEqual(calls, [], "viewing a preview never confirms it");
  const text = node => renderedText(node).replace(/\s+/g, " ").trim();
  const rows = renderedNodes(tree, n => n.type === "tr").slice(1);
  assert.equal(rows.length, 3, "complete preview includes unchanged shots");
  assert.match(text(rows[0]), /Departure.*2 → 1.*2 → 1.*4–11 s → 0–4 s.*7 s → 4 s/);
  assert.match(text(rows[1]), /Arrival.*1 → 2.*1 → 2.*0–4 s → 4–11 s.*4 s → 7 s/);
  assert.match(text(rows[2]), /Coda.*3 → 3.*3 → 3.*Unscored → Unscored.*3 s → 3 s/);
  assert.match(text(tree), /Original order will be saved: Arrival → Departure → Coda/);
  assert.match(renderedText(tree), /You requested.*Departure.*earlier/);
  await clickRendered(renderedButton(tree, "Accept reorder"));
  assert.deepEqual(calls, [["canonical-id", "accept"]]);
});

test("refusal is a separate explicit decision; a click in flight cannot dispatch twice", async () => {
  const runtime = await componentRuntime();
  const { DirectorReorderProposalCard } = await runtime.load("@/components/director/reorder-proposal-card");
  const { view } = fixture(); const calls = []; let finish;
  const render = () => runtime.render(DirectorReorderProposalCard, { view, onDecision: (...args) => { calls.push(args); return new Promise(resolve => { finish = resolve; }); } });
  const refuse = renderedButton(render(), "Refuse reorder");
  const first = clickRendered(refuse); const duplicate = clickRendered(refuse);
  assert.deepEqual(calls, [["canonical-id", "refuse"]]);
  assert.equal(renderedButton(render(), "Accept reorder").props.disabled, true);
  finish(); await Promise.all([first, duplicate]);
});

test("terminal cards tell applied/refused/stale truth, with repair retry using the same recorded decision", async () => {
  for (const kind of ["accepted", "refused", "stale"]) {
    const runtime = await componentRuntime();
    const { DirectorReorderProposalCard } = await runtime.load("@/components/director/reorder-proposal-card");
    const { view } = fixture(); const calls = [];
    view.proposal.decision = kind === "stale" ? { kind, actor: "system", at: "2026-09-07T20:02:00.000Z", reason: "Project changed. Request a new proposal." } : { kind, actor: "producer", at: "2026-09-07T20:02:00.000Z" };
    view.historySyncPending = true;
    const tree = runtime.render(DirectorReorderProposalCard, { view, onDecision: (...args) => calls.push(args) });
    assert.match(renderedText(tree), kind === "accepted" ? /Reorder applied/ : kind === "refused" ? /Reorder refused/ : /Project changed/);
    assert.match(renderedText(tree), /decision is saved.*history needs syncing/i);
    assert.equal(renderedNodes(tree, n => n.type === "button" && /Accept reorder|Refuse reorder/.test(renderedText(n))).length, 0);
    await clickRendered(renderedButton(tree, "Retry history sync"));
    assert.deepEqual(calls, [["canonical-id", kind === "refused" ? "refuse" : "accept"]]);
  }
});

test("actual DirectorChat proposes only its explicitly selected shot and refreshes the project only after confirmation", async context => {
  const { project, view } = fixture(); const calls = []; const updated = [];
  const accepted = { ...view, proposal: { ...view.proposal, decision: { kind: "accepted", actor: "producer", at: "2026-09-07T20:02:00.000Z" } }, project: { ...project, name: "after explicit accept" } };
  context.mock.method(globalThis, "fetch", async (url, init) => {
    const method = init?.method ?? "GET"; const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), method, body });
    if (method === "GET") return Response.json(String(url).endsWith("/proposals") ? { proposals: [] } : { messages: [] });
    if (String(url).endsWith("/proposals")) return Response.json(view);
    assert.equal(String(url), "/api/director/execute");
    return Response.json(accepted);
  });
  const runtime = await componentRuntime({ mountEffects: true });
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const props = { project, selectedShot: project.shots[1], onClearSelection() {}, onProjectUpdated: p => updated.push(p) };
  const render = () => runtime.render(DirectorChat, props);
  render(); await runtime.flushEffects();
  assert.equal(calls.filter(c => c.method === "POST").length, 0);
  await clickRendered(renderedButton(render(), "Propose earlier"));
  assert.deepEqual(calls.filter(c => c.method === "POST"), [{ url: `/api/projects/${project.id}/director/proposals`, method: "POST", body: { shotId: "b", direction: "earlier" } }]);
  assert.deepEqual(updated, []);
  await clickRendered(renderedButton(render(), "Accept reorder"));
  assert.deepEqual(calls.at(-1), { url: "/api/director/execute", method: "POST", body: { proposalId: "canonical-id", decision: "accept" } });
  assert.deepEqual(updated, [JSON.parse(JSON.stringify(accepted.project))]);
  assert.match(renderedText(render()), /Reorder applied/);
  runtime.dispose();
});

test("no selected shot has no proposal control; selected boundary disables only the unavailable direction", async () => {
  const { project } = fixture();
  for (const selectedShot of [null, project.shots[0], project.shots[2]]) {
    const runtime = await componentRuntime(); const { DirectorChat } = await runtime.load("@/components/director-chat");
    const tree = runtime.render(DirectorChat, { project, selectedShot, onClearSelection() {}, onProjectUpdated() {} });
    if (!selectedShot) assert.equal(renderedNodes(tree, n => n.type === "button" && /Propose earlier|Propose later/.test(renderedText(n))).length, 0);
    else {
      assert.equal(renderedButton(tree, "Propose earlier").props.disabled, selectedShot.id === "a");
      assert.equal(renderedButton(tree, "Propose later").props.disabled, selectedShot.id === "c");
    }
  }
});

test("a late initial history read cannot hide a proposal issued while it was loading", async context => {
  const { project, view } = fixture(); let finishRead;
  context.mock.method(globalThis, "fetch", async (url, init) => {
    if ((init?.method ?? "GET") === "POST") return Response.json(view);
    if (String(url).endsWith("/proposals")) return new Promise(resolve => { finishRead = () => resolve(Response.json({ proposals: [] })); });
    return Response.json({ messages: [] });
  });
  const runtime = await componentRuntime({ mountEffects: true });
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const render = () => runtime.render(DirectorChat, { project, selectedShot: project.shots[1], onClearSelection() {}, onProjectUpdated() {} });
  render(); await runtime.flushEffects();
  await clickRendered(renderedButton(render(), "Propose earlier"));
  finishRead(); await runtime.flushEffects();
  assert.ok(renderedButton(render(), "Accept reorder"), "newly issued canonical preview stays visible after the stale read completes");
  runtime.dispose();
});

test("positions in the preview use cut order even when stored shot indices start at one", async () => {
  const { project, view } = fixture();
  project.shots.forEach(shot => { shot.index += 1; });
  view.proposal = createDirectorReorderProposal(project, { shotId: "b", direction: "earlier" }, "p", "2026-09-07T20:01:00.000Z");
  const runtime = await componentRuntime(); const { DirectorReorderProposalCard } = await runtime.load("@/components/director/reorder-proposal-card");
  const tree = runtime.render(DirectorReorderProposalCard, { view, onDecision() {} });
  const first = renderedNodes(tree, n => n.type === "tr")[1];
  const cells = renderedNodes(first, n => n.type === "td");
  assert.equal(renderedText(cells[1]).replace(/\s+/g, " ").trim(), "2 → 1");
});

test("an old project's delayed decision response cannot replace the newly opened project", async context => {
  const { project, view } = fixture(); let resolveDecision; const updated = [];
  context.mock.method(globalThis, "fetch", async (url, init) => {
    if ((init?.method ?? "GET") === "GET") return Response.json(String(url).endsWith("/proposals") ? { proposals: [view] } : { messages: [] });
    return new Promise(resolve => { resolveDecision = () => resolve(Response.json({ ...view, proposal: { ...view.proposal, decision: { kind: "accepted", actor: "producer", at: "2026-09-07T20:02:00.000Z" } }, project })); });
  });
  const runtime = await componentRuntime({ mountEffects: true }); const { DirectorChat } = await runtime.load("@/components/director-chat");
  let visible = project;
  const render = () => runtime.render(DirectorChat, { project: visible, selectedShot: visible.shots[1], onClearSelection() {}, onProjectUpdated: p => updated.push(p) });
  render(); await runtime.flushEffects();
  const pending = clickRendered(renderedButton(render(), "Accept reorder"));
  visible = { ...project, id: "new-project" }; render();
  resolveDecision(); await pending;
  assert.deepEqual(updated, [], "a saved old-project decision cannot replace the new page's project");
  runtime.dispose();
});

/* UI review, 2026-12-12: the decision line read "Source check saved at 2026-12-08T09:41:19.661Z". */
test("a saved decision says its time as the studio does, never the raw ISO stamp", async () => {
  const runtime = await componentRuntime();
  const { savedAt } = await runtime.load("@/components/director/reorder-proposal-card");
  const said = savedAt("2026-12-08T09:41:19.661Z");
  assert.match(said, /^on Dec 8, 2026, \d{1,2}:\d{2}\s?[AP]M$/);
  assert.doesNotMatch(said, /T09:41|\.661Z/);
  assert.equal(savedAt("not a time"), "at not a time", "an unreadable stamp is shown as recorded, not as Invalid Date");
});
