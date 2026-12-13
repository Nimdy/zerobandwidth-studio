import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedButton, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { viewUrl } from "@/lib/api-client";

const ltxWorkflowPackages = await readLtxShotWorkflowPackages();
const ref = (filename) => ({ filename, subfolder: "keyframes", type: "output" });
function fixture(runId = null) {
  const shot = { ...mkShot({ id: "shot-a", index: 1 }), castMemberIds: ["c1"],
    keyframe: runId ? ref(`${runId}.png`) : null, keyframeRunId: runId };
  return { ...mkProject([shot]), castPolicy: "single", castDescriptors: { c1: {
    name: "Zero", description: "A being of light", image: ref("source.png"), turnarounds: [],
    sourceArtifact: {
      ref: ref("source.png"), artifactId: `sha256:${"a".repeat(64)}`, artifactSha256: "a".repeat(64), byteLength: 123,
      provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-07",
    },
  } } };
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
function outputFor(project, runId) {
  const root = `/api/projects/${project.id}/shots/${project.shots[0].id}/keyframe/conditioned/runs/${runId}`;
  return {
    version: 1, projectId: project.id, shotId: project.shots[0].id, runId, status: "awaiting-human-review",
    sourceSha256: "a".repeat(64), outputCandidateSha256: "b".repeat(64),
    source: { href: `${root}/media/source/${"c".repeat(64)}`, artifactSha256: "c".repeat(64), byteLength: 123, characterId: "c1", characterName: "Zero" },
    outputReceipt: { eventId: "event-output", sha256: "d".repeat(64), byteLength: 456, mediaKind: "image" },
    output: { href: `${root}/media/output/${"d".repeat(64)}`, contentSha256: "d".repeat(64) },
    receiptHref: `/runs/${runId}`, review: null, adoption: null,
  };
}
const reviewButtons = (tree) => renderedNodes(tree, (node) => node.type === "button" && /Review Qwen candidate/.test(renderedText(node)));

async function setup(context, project) {
  const requests = [];
  const unexpected = [];
  const pendingStatus = deferred();
  const server = {
    project, latest: null, projectedRun: null, outputs: new Map(), requests, pendingStatus,
    async fetch(url, options = {}) {
      const method = options.method ?? "GET";
      requests.push({ url, method });
      if (method !== "GET") unexpected.push(`${method} ${url}`);
      const root = `/api/projects/${server.project.id}/shots/${server.project.shots[0].id}`;
      if (url === `${root}/keyframe/render`) {
        return Response.json({ shot: server.project.shots[0], latestAttempt: server.latest, run: server.projectedRun });
      }
      if (url.startsWith(`${root}/keyframe/conditioned/runs/`)) {
        const runId = url.slice(`${root}/keyframe/conditioned/runs/`.length);
        const output = server.outputs.get(runId);
        if (output instanceof Promise) return output;
        return output ? Response.json(output) : Response.json({ error: "Not a conditioned output" }, { status: 404 });
      }
      if (url.startsWith("/api/comfy/status/") && url.includes("?")) return pendingStatus.promise;
      if (url.startsWith("/api/comfy/status/")) return Response.json({ phase: "completed" });
      unexpected.push(`${method} ${url}`);
      return Response.json({ error: "Unexpected fixture request" }, { status: 500 });
    },
  };
  context.mock.method(globalThis, "fetch", server.fetch);
  context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const previousWindow = globalThis.window;
  globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
  const runtime = await componentRuntime({ mountEffects: true });
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const updates = [];
  let props;
  const render = (next = server.project) => {
    server.project = next;
    props = { project: next, shot: next.shots[0], ltxWorkflowPackages,
      onUpdated: (shot) => updates.push(shot), onDeleted() {}, onProjectUpdated() {} };
    return runtime.render(ShotCard, props);
  };
  context.after(() => {
    runtime.dispose();
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    assert.deepEqual(unexpected, [], "the recovery may only read known app routes");
  });
  return { server, runtime, render, updates };
}

test("ShotCard recovers conditioned review when project refresh settles the Run before its status poll", async (context) => {
  const project = fixture();
  project.shots[0] = { ...project.shots[0], status: "rendering", promptId: "rendering-run" };
  const { server, runtime, render, updates } = await setup(context, project);
  server.latest = { runId: "rendering-run", status: "running" };
  let tree = render();
  await runtime.flushEffects();
  assert.equal(reviewButtons(tree).length, 0);
  const completed = { ...project, shots: [{ ...project.shots[0], status: "draft", stage: "keyframe",
    keyframe: ref("accepted.png"), keyframeRunId: "rendering-run", promptId: null }] };
  server.latest = { runId: "rendering-run", status: "succeeded" };
  server.outputs.set("rendering-run", { projectId: project.id, shotId: project.shots[0].id, runId: "rendering-run" });
  render(completed);
  await runtime.flushEffects();
  server.pendingStatus.resolve(Response.json({ phase: "completed", provenance: {
    kind: "workflow-package", resourceType: "project-keyframe", runId: "rendering-run" }, queuePosition: -1 }));
  await runtime.flushEffects();
  tree = render();
  assert.equal(reviewButtons(tree).length, 1, "settled project props must recover review without the cancelled status callback");
  assert.deepEqual(updates, [], "recovery must not rewrite the adopted shot");
  assert.ok(renderedNodes(tree, (node) => node.type === "img" && node.props.src === viewUrl(completed.shots[0].keyframe)).length);
  assert.ok(server.requests.some(({ url }) => url.endsWith("/keyframe/conditioned/runs/rendering-run")), "generic status is not conditioned evidence");
});

test("ShotCard reload reviews the current conditioned Run even after a newer failed attempt", async (context) => {
  const project = fixture("accepted-run");
  const { server, runtime, render, updates } = await setup(context, project);
  server.latest = { runId: "failed-remake", status: "failed" };
  server.projectedRun = { id: "failed-remake", recipeId: "project-keyframe-artist-intent", recipeVersion: "1" };
  const output = outputFor(project, "accepted-run");
  server.outputs.set("accepted-run", output);
  render();
  await runtime.flushEffects();
  let tree = render();
  await clickRendered(renderedButton(tree, "🔬 Review Qwen candidate"));
  render();
  await runtime.flushEffects();
  tree = render();
  assert.ok(renderedNodes(tree, (node) => node.type === "a" && node.props.href === output.receiptHref).length,
    "the explicit review door must open the accepted Run's receipt");
  assert.ok(renderedNodes(tree, (node) => node.type === "img" && node.props.src === output.source.href).length,
    "review reads its frozen source rather than today's character choice");
  assert.ok(renderedNodes(tree, (node) => node.type === "img" && node.props.src === output.output.href).length);
  assert.deepEqual(updates, []);
  assert.ok(server.requests.every(({ method }) => method === "GET"), "reload and review are read-only");
});

test("ShotCard does not probe a known artist Run through conditioned recovery even when it uses the same Qwen package", async (context) => {
  const project = fixture("artist-run");
  const { server, runtime, render } = await setup(context, project);
  server.latest = { runId: "artist-run", status: "succeeded" };
  server.projectedRun = { id: "artist-run", recipeId: "project-keyframe-artist-intent", recipeVersion: "1",
    packageId: "qwen-image-edit-2511-project-keyframe" };
  render();
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 0);
  assert.equal(server.requests.filter(({ url }) => url.includes("/conditioned/runs/")).length, 0,
    "a known different recipe must not make a failing conditioned endpoint request");
  assert.ok(server.requests.some(({ url }) => url.endsWith("/keyframe/render")), "the current Run family comes from durable projection");
});

test("ShotCard removes a previous conditioned review when a plain Run becomes the current still", async (context) => {
  const project = fixture("old-conditioned");
  const { server, runtime, render } = await setup(context, project);
  server.latest = { runId: "old-conditioned", status: "succeeded" };
  server.outputs.set("old-conditioned", outputFor(project, "old-conditioned"));
  render();
  await runtime.flushEffects();
  await clickRendered(renderedButton(render(), "🔬 Review Qwen candidate"));
  render();
  await runtime.flushEffects();
  const plain = { ...project, shots: [{ ...project.shots[0], keyframeRunId: "new-plain", keyframe: ref("plain.png") }] };
  render(plain);
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 0, "a previous conditioned Run cannot masquerade as review for a newer plain still");
  assert.ok(server.requests.some(({ url }) => url.endsWith("/runs/new-plain")), "the current Run must prove its own conditioned output");
  const next = { ...plain, shots: [{ ...plain.shots[0], keyframeRunId: "new-conditioned", keyframe: ref("next.png") }] };
  const nextOutput = outputFor(next, "new-conditioned");
  server.outputs.set("new-conditioned", nextOutput);
  render(next);
  await runtime.flushEffects();
  const tree = render();
  assert.equal(reviewButtons(tree).length, 1);
  assert.equal(renderedNodes(tree, (node) => node.props.role === "dialog").length, 0,
    "a newly recovered Run must not reopen the previously selected review dialog");
});

test("ShotCard can inspect an accepted conditioned Run when today's draft cannot render that lane", async (context) => {
  const project = fixture("accepted-run");
  project.shots[0].conditionedReferenceView = "body";
  const { server, runtime, render } = await setup(context, project);
  server.latest = { runId: "accepted-run", status: "succeeded" };
  server.projectedRun = { id: "accepted-run", recipeId: "project-keyframe-character-qwen", recipeVersion: "2" };
  server.outputs.set("accepted-run", outputFor(project, "accepted-run"));
  render();
  await runtime.flushEffects();
  const tree = render();
  assert.match(renderedText(tree), /no verified adopted Full Body/);
  assert.equal(reviewButtons(tree).length, 1, "current render eligibility cannot erase a historical Run's verified review");
});

test("ShotCard recovers a succeeded candidate without current media but never substitutes it for an uploaded still", async (context) => {
  const project = fixture();
  const { server, runtime, render } = await setup(context, project);
  server.latest = { runId: "candidate-run", status: "succeeded" };
  server.outputs.set("candidate-run", outputFor(project, "candidate-run"));
  render();
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 1, "legacy candidates without an adopted still remain recoverable");
  const uploaded = { ...project, shots: [{ ...project.shots[0], keyframe: ref("uploaded.png"), keyframeRunId: null }] };
  render(uploaded);
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 0, "an upload has no current conditioned Run and must not inherit an older candidate");
});

test("ShotCard completion polling cannot label a generic project keyframe as a conditioned candidate", async (context) => {
  const project = fixture();
  project.shots[0] = { ...project.shots[0], status: "rendering", promptId: "plain-run" };
  const { server, runtime, render, updates } = await setup(context, project);
  server.latest = { runId: "plain-run", status: "running" };
  render();
  await runtime.flushEffects();
  server.project = { ...project, shots: [{ ...project.shots[0], status: "draft", promptId: null,
    keyframe: ref("plain.png"), keyframeRunId: "plain-run" }] };
  server.latest = { runId: "plain-run", status: "succeeded" };
  server.pendingStatus.resolve(Response.json({ phase: "completed", provenance: {
    kind: "workflow-package", resourceType: "project-keyframe", runId: "plain-run" }, queuePosition: -1 }));
  await runtime.flushEffects();
  assert.equal(updates.length, 1, "the completed current shot is still propagated to its parent");
  const tree = render();
  assert.equal(reviewButtons(tree).length, 0, "generic completion is not proof of a conditioned Recipe");
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 0, "the exact conditioned projection must also refuse the plain Run");
});

test("ShotCard discards a delayed conditioned response after a different current Run arrives", async (context) => {
  const project = fixture("old-conditioned");
  const { server, runtime, render } = await setup(context, project);
  const late = deferred();
  server.outputs.set("old-conditioned", late.promise);
  render();
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 0,
    "review must await the dedicated conditioned output projection");
  const plain = { ...project, shots: [{ ...project.shots[0], keyframeRunId: "new-plain", keyframe: ref("plain.png") }] };
  render(plain);
  await runtime.flushEffects();
  late.resolve(Response.json(outputFor(project, "old-conditioned")));
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 0, "a completed obsolete read must not restore the previous candidate");
});

test("ShotCard only recovers a settled candidate and retries when the Shot settles without adopted media", async (context) => {
  const project = fixture();
  project.shots[0].status = "rendering";
  const { server, runtime, render } = await setup(context, project);
  server.latest = { runId: "candidate-run", status: "running" };
  server.outputs.set("candidate-run", outputFor(project, "candidate-run"));
  render();
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 0, "an unfinished latest attempt is not a recovered output");
  assert.equal(server.requests.filter(({ url }) => url.includes("/conditioned/runs/")).length, 0);
  server.latest = { runId: "candidate-run", status: "succeeded" };
  render({ ...project, shots: [{ ...project.shots[0], status: "draft" }] });
  await runtime.flushEffects();
  assert.equal(reviewButtons(render()).length, 1, "the completed status is a recovery cursor for a legacy unadopted candidate");
});

test("ShotCard keeps an open review when only animation status changes on the same still", async (context) => {
  const project = fixture("accepted-run");
  const { server, runtime, render } = await setup(context, project);
  const output = outputFor(project, "accepted-run");
  server.outputs.set("accepted-run", output);
  render();
  await runtime.flushEffects();
  await clickRendered(renderedButton(render(), "🔬 Review Qwen candidate"));
  render();
  await runtime.flushEffects();
  assert.match(renderedText(render()), /Receipt-bound output Candidate/);
  render({ ...project, shots: [{ ...project.shots[0], status: "queued" }] });
  await runtime.flushEffects();
  assert.match(renderedText(render()), /Receipt-bound output Candidate/,
    "animation status cannot close review of the unchanged still");
});
