import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { ref } from "./helpers.mjs";
import * as store from "@/lib/projects/store";
import { projectExportSource } from "@/lib/projects/export-source";
import { patchProject } from "@/lib/api-client";
import { FinalCutApprovalChangedError } from "@/lib/projects/final-cut-approval";

register(`data:text/javascript,${encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context);
  }
`)}`);
const { PATCH } = await import("../app/api/projects/[projectId]/route.ts");

async function saveCut(projectId, clip = ref("master.mp4", "export/a")) {
  const project = await store.getProject(projectId);
  const result = await store.setProjectFinalCut(projectId, { ref: clip, enhanced: false, clipCount: 1 }, projectExportSource(project));
  assert.equal(result.outcome, "saved");
  return result.project;
}

async function fixture(approved = false) {
  const created = await store.createProject({ name: "Final cut approval" });
  const project = await saveCut(created.id);
  return approved ? store.updateProject(project.id, { finalCutApproved: true }) : project;
}

async function patch(projectId, body) {
  return PATCH(new Request(`http://localhost/api/projects/${projectId}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId }) });
}

function serve(context, project) {
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    assert.equal(url, `/api/projects/${project.id}`);
    assert.equal(options.method, "PATCH");
    const body = JSON.parse(options.body);
    const response = await patch(project.id, body);
    calls.push({ body, status: response.status });
    return response;
  });
  return calls;
}

function identity(project) { return { ref: project.finalCut.ref, createdAt: project.finalCut.createdAt }; }

async function editFixture(projectId, edit) {
  // Historical identity cases only, inside the two disposable test roots.
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  edit(db.projects.find(project => project.id === projectId));
  await fs.writeFile(file, JSON.stringify(db));
}

test("a stale FinalCutCard cannot approve a newer exported master", async (context) => {
  const project = await fixture();
  const calls = serve(context, project);
  const runtime = await componentRuntime();
  const { FinalCutCard } = await runtime.load("@/components/final-cut-card");
  const updates = [];
  const props = { project, onUpdated(next) { updates.push(next); } };
  const tree = runtime.render(FinalCutCard, props);
  const newer = await saveCut(project.id, ref("master.mp4", "export/b"));
  await clickRendered(renderedButton(tree, "✓ Approve release"));
  assert.equal(calls[0].status, 409, "approval belongs to displayed master A, not export B");
  const saved = await store.getProject(project.id);
  assert.deepEqual(saved.finalCut, newer.finalCut);
  assert.equal(saved.finalCutApproved, false);
  assert.equal(updates.length, 0, "stale master must not report approval");
  assert.match(renderedText(runtime.render(FinalCutCard, props)), /master changed.*review/i);
});

test("a stale Draft action cannot revoke the newer master's approval", async (context) => {
  const project = await fixture(true);
  const calls = serve(context, project);
  const runtime = await componentRuntime();
  const { FinalCutCard } = await runtime.load("@/components/final-cut-card");
  const updates = [];
  const props = { project, onUpdated(next) { updates.push(next); } };
  const tree = runtime.render(FinalCutCard, props);
  const newer = await saveCut(project.id, ref("master-b.mp4", "export/b"));
  await store.updateProject(project.id, { finalCutApproved: true });
  await clickRendered(renderedButton(tree, "↺ Draft"));
  assert.equal(calls[0].status, 409);
  const saved = await store.getProject(project.id);
  assert.deepEqual(saved.finalCut, newer.finalCut);
  assert.equal(saved.finalCutApproved, true, "revocation belongs only to the displayed master");
  assert.equal(updates.length, 0);
  assert.match(renderedText(runtime.render(FinalCutCard, props)), /master changed.*review/i);
});

test("exact approval and Draft bind the displayed master without persisting the precondition", async (context) => {
  const project = await fixture();
  const calls = serve(context, project);
  const runtime = await componentRuntime();
  const { FinalCutCard } = await runtime.load("@/components/final-cut-card");
  const updates = [];
  const props = { project, onUpdated(next) { updates.push(next); } };
  let tree = runtime.render(FinalCutCard, props);
  await clickRendered(renderedButton(tree, "✓ Approve release"));
  assert.equal(updates[0].finalCutApproved, true);
  assert.deepEqual(calls[0], { status: 200, body: { finalCutApproved: true, expectedFinalCut: identity(project) } });
  tree = runtime.render(FinalCutCard, { ...props, project: updates[0] });
  await clickRendered(renderedButton(tree, "↺ Draft"));
  assert.equal(updates[1].finalCutApproved, false);
  assert.deepEqual(calls[1].body, { finalCutApproved: false, expectedFinalCut: identity(project) });
  assert.deepEqual(updates[1].finalCut, project.finalCut, "approval never rewrites master metadata");
  const saved = await store.getProject(project.id);
  assert.equal(Object.hasOwn(saved, "expectedFinalCut"), false);
});

test("each field of the exact master identity matters, including legacy same-file exports", async (context) => {
  const project = await fixture();
  serve(context, project);
  for (const [field, value] of [["filename", "different.mp4"], ["subfolder", "export/different"], ["type", "input"], ["createdAt", "2026-01-01T00:00:00.000Z"]]) {
    await context.test(field, async () => {
      const expectedFinalCut = structuredClone(identity(project));
      if (field === "createdAt") expectedFinalCut.createdAt = value;
      else expectedFinalCut.ref[field] = value;
      assert.equal((await patch(project.id, { finalCutApproved: true, expectedFinalCut })).status, 409);
      assert.equal((await store.getProject(project.id)).finalCutApproved, false);
    });
  }
  await editFixture(project.id, saved => { saved.finalCut = null; });
  assert.equal((await patch(project.id, { finalCutApproved: true, expectedFinalCut: identity(project) })).status, 409, "a missing master is stale too");
  assert.equal((await store.getProject(project.id)).finalCutApproved, false);
});

test("unrelated project edits and older optional master metadata do not prevent exact approval", async (context) => {
  const project = await fixture();
  serve(context, project);
  await store.updateProject(project.id, { name: "A new title", brief: "Revised notes" });
  const result = await patchProject(project.id, { finalCutApproved: true }, identity(project));
  assert.equal(result.finalCutApproved, true);
  assert.equal(result.name, "A new title");
  assert.equal(result.brief, "Revised notes");
  assert.equal(Object.hasOwn(result.finalCut, "timeline"), false);
  assert.equal(Object.hasOwn(result.finalCut, "enhancedFps"), false);
});

test("legacy project PATCH callers keep the existing approval interface", async (context) => {
  const project = await fixture();
  const calls = serve(context, project);
  assert.equal((await patchProject(project.id, { finalCutApproved: true })).finalCutApproved, true);
  assert.deepEqual(calls[0].body, { finalCutApproved: true });
});

test("a rejected approval stays visible and never escapes its click handler", async (context) => {
  const project = await fixture();
  context.mock.method(globalThis, "fetch", async () => { throw new Error("The server is unavailable."); });
  const runtime = await componentRuntime();
  const { FinalCutCard } = await runtime.load("@/components/final-cut-card");
  const props = { project, onUpdated() { assert.fail("failed request cannot approve"); } };
  let tree = runtime.render(FinalCutCard, props);
  await assert.doesNotReject(clickRendered(renderedButton(tree, "✓ Approve release")));
  tree = runtime.render(FinalCutCard, props);
  assert.match(renderedText(tree), /The server is unavailable/);
  assert.equal(renderedButton(tree, "✓ Approve release").props.disabled, false, "failure releases the control");
  assert.equal((await store.getProject(project.id)).finalCutApproved, false);
});

test("a duplicate approval click sends one exact request before React rerenders", async (context) => {
  const project = await fixture();
  let resume;
  const held = new Promise(resolve => { resume = resolve; });
  let requests = 0;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    requests += 1;
    await held;
    return patch(project.id, JSON.parse(options.body));
  });
  const runtime = await componentRuntime();
  const { FinalCutCard } = await runtime.load("@/components/final-cut-card");
  const props = { project, onUpdated() {} };
  const tree = runtime.render(FinalCutCard, props);
  const button = renderedButton(tree, "✓ Approve release");
  const first = button.props.onClick();
  const duplicate = button.props.onClick();
  assert.equal(requests, 1);
  resume();
  await Promise.all([first, duplicate]);
  assert.equal(requests, 1);
  assert.equal((await store.getProject(project.id)).finalCutApproved, true);
});

test("approval compares the master after entering the store lock shared with export", async (context) => {
  const project = await fixture();
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const rename = fs.rename.bind(fs);
  let markHeld;
  let unlock;
  const held = new Promise(resolve => { markHeld = resolve; });
  const released = new Promise(resolve => { unlock = resolve; });
  let blocked = false;
  context.mock.method(fs, "rename", async (from, to) => {
    if (to === dbFile && !blocked) {
      blocked = true;
      markHeld();
      await released;
    }
    return rename(from, to);
  });
  const publishing = saveCut(project.id, ref("new-master.mp4", "export/new"));
  await held;
  // An outside-lock comparison would still see A here, then blindly approve B
  // once export's already-queued publication becomes visible.
  const approving = store.updateProject(project.id, { finalCutApproved: true, name: "Must not apply" }, identity(project));
  const refused = assert.rejects(approving, FinalCutApprovalChangedError);
  try { await delay(25); } finally { unlock(); }
  const newer = await publishing;
  await refused;
  const saved = await store.getProject(project.id);
  assert.deepEqual(saved.finalCut, newer.finalCut);
  assert.equal(saved.finalCutApproved, false);
  assert.equal(saved.name, project.name, "the entire stale patch stays unapplied");
});

test("malformed or incomplete master preconditions refuse without becoming a legacy approval", async (context) => {
  const project = await fixture();
  serve(context, project);
  const exact = identity(project);
  const cases = {
    null: null, array: [], empty: {}, missingTime: { ref: exact.ref },
    emptyTime: { ...exact, createdAt: " " }, numericTime: { ...exact, createdAt: 7 },
    extraKey: { ...exact, clipCount: 1 }, nullRef: { ...exact, ref: null },
    missingRefType: { ...exact, ref: { filename: "master.mp4", subfolder: "export/a" } },
    extraRefKey: { ...exact, ref: { ...exact.ref, bogus: true } },
    wrongRefType: { ...exact, ref: { ...exact.ref, type: "remote" } },
    wrongSubfolder: { ...exact, ref: { ...exact.ref, subfolder: null } },
    traversal: { ...exact, ref: { ...exact.ref, filename: "../outside.mp4" } },
  };
  for (const [label, expectedFinalCut] of Object.entries(cases)) {
    await context.test(label, async () => {
      const response = await patch(project.id, { finalCutApproved: true, expectedFinalCut });
      assert.equal(response.status, 400, `${label} must fail at the request boundary`);
      assert.equal((await store.getProject(project.id)).finalCutApproved, false);
    });
  }
  assert.equal((await patch(project.id, { name: "Must not apply", expectedFinalCut: exact })).status, 400, "the precondition is for an explicit approval decision");
  assert.equal((await store.getProject(project.id)).name, project.name);
});

test("direct store callers cannot bypass validation of a supplied master precondition", async () => {
  const project = await fixture();
  await assert.rejects(store.updateProject(project.id, { finalCutApproved: true }, null), /precondition requires/);
  await assert.rejects(store.updateProject(project.id, { name: "Must not apply" }, identity(project)), /precondition requires/);
  assert.equal((await store.getProject(project.id)).name, project.name);
  assert.equal((await store.getProject(project.id)).finalCutApproved, false);
});

test("the master monitor remounts for a different full ref or a legacy timestamp change", async () => {
  const project = await fixture();
  const runtime = await componentRuntime();
  const { FinalCutCard } = await runtime.load("@/components/final-cut-card");
  const video = next => renderedNodes(runtime.render(FinalCutCard, { project: next, onUpdated() {} }), node => node.type === "video")[0];
  const first = video(project);
  const nextRef = video({ ...project, finalCut: { ...project.finalCut, ref: { ...project.finalCut.ref, subfolder: "export/new" } } });
  assert.notEqual(nextRef.key, first.key, "the complete locator identifies the mounted master");
  assert.notEqual(nextRef.props.src, first.props.src);
  const nextTime = video({ ...project, finalCut: { ...project.finalCut, createdAt: "2026-01-01T00:00:00.000Z" } });
  assert.notEqual(nextTime.key, first.key, "legacy same-file masters still refresh by timestamp");
});
