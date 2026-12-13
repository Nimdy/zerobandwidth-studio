import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { ltxReferenceSnapshotV3, ref } from "./helpers.mjs";
import * as store from "@/lib/projects/store";
import { register } from "node:module";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRenderStageJob, stopLtxReferenceJobAdmission } from "@/lib/projects/gpu-job-store";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { GENERATION_EVIDENCE_EPOCH } from "@/lib/receipts/ltx-reference";
import { approveShot } from "@/lib/api-client";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";

register(`data:text/javascript,${encodeURIComponent(`
  export function resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context);
  }
`)}`);
const { POST } = await import("../app/api/projects/[projectId]/shots/[shotId]/approve/route.ts");
const ltxWorkflowPackages = await readLtxShotWorkflowPackages();

// Seed only the persisted facts approval consumes: one Run and its immutable
// terminal output binding. No worker or renderer runs in this test.
async function receiptFor(project, shot, clip) {
  const bytes = Buffer.from(`clip bytes for ${clip.filename}`);
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, clip.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, clip.subfolder, clip.filename), bytes);
  const run = createRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip", lane: "ltx-template-reference",
    referenceSnapshot: ltxReferenceSnapshotV3({ projectId: project.id, shotId: shot.id }),
  });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  appendGenerationReceiptEvidence({ runId: run.id, evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "output-artifact:terminal", link: "output-artifact", state: "present",
    payload: { contractVersion: 1, artifactId: `sha256:${sha256}`, sha256, byteLength: bytes.length, mediaKind: "video", locator: clip },
  });
  stopLtxReferenceJobAdmission(run);
  return run.id;
}

const verdicts = (runId) => readGenerationReceipt(runId).history.filter((event) => event.link === "human-verdict" && event.state === "present");

async function requestApproval(project, shot, body) {
  return POST(new Request("http://localhost/approve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), {
    params: Promise.resolve({ projectId: project.id, shotId: shot.id }),
  });
}

async function fixture() {
  const project = await store.createProject({ name: "Displayed take approval" });
  const shot = await store.addShot(project.id, { label: "Opening" });
  await store.updateShot(project.id, shot.id, {
    keyframe: ref("still.png", "approval"),
    clip: ref("take-a.mp4", "approval"), clipRunId: null,
    output: ref("take-a.mp4", "approval"), status: "completed", stage: "done",
  });
  const saved = await store.getProject(project.id);
  return { project: saved, shot: saved.shots[0] };
}

function serveApproval(context, project, shot) {
  const responses = [];
  let settled;
  responses.done = new Promise((resolve) => { settled = resolve; });
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url.endsWith("/approve")) {
      const response = await POST(new Request(`http://localhost${url}`, options), {
        params: Promise.resolve({ projectId: project.id, shotId: shot.id }),
      });
      responses.push({ status: response.status, body: await response.clone().json() });
      settled();
      return response;
    }
    if (url === `/api/projects/${project.id}`) return Response.json({ project: await store.getProject(project.id) });
    assert.fail(`Unexpected request ${url}`);
  });
  return responses;
}

test("a stale Timeline Keep cannot approve a restored take the artist has not seen", async (context) => {
  const { project, shot } = await fixture();
  const responses = serveApproval(context, project, shot);
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const props = { project, shot, onProjectUpdated() { assert.fail("stale approval must not report success"); } };
  const tree = runtime.render(TimelineShotReview, props);
  const takeB = ref("restored-b.mp4", "approval");
  await store.useShotTake(project.id, shot.id, takeB);
  await clickRendered(renderedButton(tree, "Keep current take"));
  assert.equal(responses[0].status, 409, "the displayed A must not approve restored B");
  const current = (await store.getProject(project.id)).shots[0];
  assert.deepEqual(current.clip, takeB);
  assert.equal(current.status, "completed");
  assert.match(renderedText(runtime.render(TimelineShotReview, props)), /current take.*approve again/i);
});

test("a same-file newer Run refuses stale approval before recording a verdict", async () => {
  const { project, shot } = await fixture();
  const runA = await receiptFor(project, shot, shot.clip);
  const runB = await receiptFor(project, shot, shot.clip);
  await store.updateShot(project.id, shot.id, { clipRunId: runB });
  const response = await requestApproval(project, shot, { expectedTake: { clip: shot.clip, clipRunId: runA } });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /current take.*approve again/i);
  assert.equal(verdicts(runB).length, 0, "an unseen same-file Run must receive no human verdict");
  assert.equal((await store.getProject(project.id)).shots[0].status, "completed");
});

test("ShotCard approval carries the displayed take through the same guarded route", async (context) => {
  const { project, shot } = await fixture();
  const responses = serveApproval(context, project, shot);
  const runtime = await componentRuntime();
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const props = { project, shot, ltxWorkflowPackages, onUpdated() {}, onDeleted() {} };
  let tree = runtime.render(ShotCard, props);
  await clickRendered(renderedNodes(tree, (node) => node.props["aria-label"] === "Expand")[0]);
  tree = runtime.render(ShotCard, props);
  await store.useShotTake(project.id, shot.id, ref("new-shot-card.mp4", "approval"));
  await clickRendered(renderedButton(tree, "✓ Approve"));
  assert.equal(responses[0].status, 409, "ShotCard must pass its displayed identity too");
});

test("Guided Keep carries the displayed take through the same guarded route", async (context) => {
  const { project, shot } = await fixture();
  const responses = serveApproval(context, project, shot);
  const runtime = await componentRuntime();
  const { GuidedTable } = await runtime.load("@/components/guided/guided-table");
  const tree = runtime.render(GuidedTable, { project, stage: { table: "animate" },
    renderVerbs: { busy: null, watch: null }, onProjectUpdated() {}, onOpenWorkshop() {},
  });
  await store.useShotTake(project.id, shot.id, ref("new-guided.mp4", "approval"));
  await clickRendered(renderedButton(tree, "Keep"));
  await responses.done;
  assert.equal(responses[0].status, 409, "Guided Keep must pass its displayed identity too");
});

test("Approve all binds each displayed take instead of approving later replacements", async (context) => {
  const { project, shot } = await fixture();
  const responses = serveApproval(context, project, shot);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "workshop" } });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  const runtime = await componentRuntime();
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const props = { initialProject: project, ltxWorkflowPackages };
  await clickRendered(renderedButton(runtime.render(ProjectWorkspace, props), "Edit"));
  const tree = runtime.render(ProjectWorkspace, props);
  await store.useShotTake(project.id, shot.id, ref("new-bulk.mp4", "approval"));
  const bulk = renderedNodes(tree, (node) => node.type === "button" && /Approve all/.test(renderedText(node)));
  assert.equal(bulk.length, 1, renderedText(tree));
  await clickRendered(bulk[0]);
  assert.equal(responses[0].status, 409, "Approve all must bind the takes in its displayed project");
});

test("exact displayed approval preserves the artist note and duplicate retries remain idempotent", async (context) => {
  const { project, shot } = await fixture();
  const runId = await receiptFor(project, shot, shot.clip);
  const displayed = await store.updateShot(project.id, shot.id, { clipRunId: runId });
  serveApproval(context, project, shot);
  const first = await approveShot(project.id, displayed, "  The ribbons hold their shape.  ");
  assert.equal(first.status, "approved");
  const retry = await approveShot(project.id, displayed, "  The ribbons hold their shape.  ");
  assert.equal(retry.status, "approved");
  assert.equal(retry.updatedAt, first.updatedAt, "a duplicate approval does not rewrite the Shot");
  assert.equal(verdicts(runId).length, 1, "a retry must not duplicate the immutable verdict");
  assert.equal(verdicts(runId)[0].payload.note, "The ribbons hold their shape.");
  assert.equal(verdicts(runId)[0].payload.actor, "human");
});

test("a completed replacement refuses stale approval before its receipt receives a verdict", async () => {
  const { project, shot } = await fixture();
  const replacement = ref("completed-b.mp4", "approval");
  const runId = await receiptFor(project, shot, replacement);
  await store.updateShot(project.id, shot.id, { clip: replacement, clipRunId: runId });
  const response = await requestApproval(project, shot, { expectedTake: { clip: shot.clip, clipRunId: null } });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /current take.*approve again/i);
  assert.equal(verdicts(runId).length, 0);
  assert.equal((await store.getProject(project.id)).shots[0].status, "completed");
});

test("a replacement during receipt verification cannot inherit the displayed take's approval", { timeout: 3000 }, async (context) => {
  const { project, shot } = await fixture();
  const runA = await receiptFor(project, shot, shot.clip);
  const runB = await receiptFor(project, shot, shot.clip);
  await store.updateShot(project.id, shot.id, { clipRunId: runA });
  let observed;
  let resume;
  const started = new Promise((resolve) => { observed = resolve; });
  const held = new Promise((resolve) => { resume = resolve; });
  const stat = fs.stat.bind(fs);
  const clipPath = path.join(process.env.COMFY_OUTPUT_DIR, shot.clip.subfolder, shot.clip.filename);
  context.mock.method(fs, "stat", async (file, ...args) => {
    if (String(file) === clipPath) {
      observed();
      await held;
    }
    return stat(file, ...args);
  });
  const pending = requestApproval(project, shot, { expectedTake: { clip: shot.clip, clipRunId: runA } });
  await started;
  await store.updateShot(project.id, shot.id, { clipRunId: runB });
  resume();
  const response = await pending;
  assert.equal(response.status, 409, "the store must compare again after verification");
  const current = (await store.getProject(project.id)).shots[0];
  assert.equal(current.clipRunId, runB);
  assert.equal(current.status, "completed");
  assert.equal(verdicts(runA).length, 1, "the artist's verdict still belongs to the displayed A");
  assert.equal(verdicts(runB).length, 0, "B never receives that verdict");
});

test("matching displayed identity still requires its exact receipt-bound bytes", async () => {
  const { project, shot } = await fixture();
  const runId = await receiptFor(project, shot, shot.clip);
  await store.updateShot(project.id, shot.id, { clipRunId: runId });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, shot.clip.subfolder, shot.clip.filename), "different bytes");
  const response = await requestApproval(project, shot, { expectedTake: { clip: shot.clip, clipRunId: runId } });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Generation Receipt/);
  assert.equal(verdicts(runId).length, 0);
  assert.equal((await store.getProject(project.id)).shots[0].status, "completed");
});

test("legacy ID-only callers and takes without a Run retain their existing approval path", async (context) => {
  const { project, shot } = await fixture();
  serveApproval(context, project, shot);
  assert.equal((await approveShot(project.id, shot.id)).status, "approved");
  await store.updateShot(project.id, shot.id, { status: "completed" });
  assert.equal((await approveShot(project.id, shot)).status, "approved");
  await store.updateShot(project.id, shot.id, { status: "completed" });
  const withoutRun = { ...shot };
  delete withoutRun.clipRunId;
  assert.equal((await approveShot(project.id, withoutRun)).status, "approved", "an old Shot with no Run field sends an explicit null identity");
});

test("approval cannot fall back to a server take when the displayed Shot has no clip", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("no displayed clip means no approval request"));
  await assert.rejects(approveShot("project", { id: "shot", clip: null }), /Nothing to approve/);
});

test("supplied expectedTake is closed and complete; malformed evidence never falls back to legacy approval", async (context) => {
  const { project, shot } = await fixture();
  const exact = { clip: shot.clip, clipRunId: null };
  const cases = {
    null: null, array: [], empty: {}, missingRun: { clip: shot.clip },
    extraTakeKey: { ...exact, artifactSha256: "a".repeat(64) },
    emptyRun: { ...exact, clipRunId: "  " }, numericRun: { ...exact, clipRunId: 1 },
    nullClip: { ...exact, clip: null },
    extraRefKey: { ...exact, clip: { ...shot.clip, bogus: true } },
    missingRefType: { ...exact, clip: { filename: "take-a.mp4", subfolder: "approval" } },
    wrongRefType: { ...exact, clip: { ...shot.clip, type: "remote" } },
    wrongSubfolder: { ...exact, clip: { ...shot.clip, subfolder: null } },
    traversal: { ...exact, clip: { ...shot.clip, filename: "../outside.mp4" } },
    missingFilename: { ...exact, clip: { filename: "", subfolder: "approval", type: "output" } },
  };
  for (const [label, expectedTake] of Object.entries(cases)) {
    await context.test(label, async () => {
      const response = await requestApproval(project, shot, { expectedTake });
      assert.equal(response.status, 400, `${label} must not become a legacy approval`);
      assert.equal((await store.getProject(project.id)).shots[0].status, "completed");
    });
  }
});

test("matching the filename alone cannot approve a different subfolder or storage type", async (context) => {
  const { project, shot } = await fixture();
  for (const [field, value] of [["filename", "different.mp4"], ["subfolder", "different"], ["type", "input"]]) {
    await context.test(field, async () => {
      const expectedTake = { clip: { ...shot.clip, [field]: value }, clipRunId: null };
      assert.equal((await requestApproval(project, shot, { expectedTake })).status, 409);
      assert.equal((await store.getProject(project.id)).shots[0].status, "completed");
    });
  }
});

test("Timeline Keep suppresses a duplicate click before React rerenders", async (context) => {
  const { project, shot } = await fixture();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let requests = 0;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/approve")) {
      requests += 1;
      await held;
      return POST(new Request(`http://localhost${url}`, options), { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) });
    }
    return Response.json({ project: await store.getProject(project.id) });
  });
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const tree = runtime.render(TimelineShotReview, { project, shot, onProjectUpdated() {} });
  const button = renderedButton(tree, "Keep current take");
  const first = button.props.onClick();
  const duplicate = button.props.onClick();
  assert.equal(requests, 1, "the immediate guard precedes the first HTTP await");
  release();
  await Promise.all([first, duplicate]);
  assert.equal(requests, 1);
  assert.equal((await store.getProject(project.id)).shots[0].status, "approved");
});
