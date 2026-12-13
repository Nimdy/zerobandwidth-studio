/**
 * Explicit CPU-only browser integration fixture. Run on the DGX through the
 * existing CPU launcher, with tests/setup.mjs and a dedicated native browser
 * controller. W3C requests cross a private filesystem channel; this CPU test
 * never connects to an external browser, model or GPU service.
 *
 * This bundles the real DirectorChat/React DOM and dispatches real Director
 * GET/POST handlers against disposable stores. It is not a full Next layout,
 * a real-model qualification, or a visual-generation test. Only the model HTTP
 * response, event invalidation transport and GPU worker wake-up are fixtures.
 * Compilation, accepted-source checks, Run/receipt creation and budget charge
 * transactions remain the real application owners. No render worker runs.
 */
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");
const nativeFetch = globalThis.fetch;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const JSON_HEADERS = { "content-type": "application/json" };

test("real Director browser preserves request identity, exact image review and scoped new-Run budgets", { timeout: 150_000 }, async t => {
  assert.ok(process.env.NODE_TEST_CONTEXT, "Use the CPU launcher and tests/setup.mjs, never the operator server");
  for (const name of ["COCKPIT_DB_PATH", "ZB_TEST_PROJECT_DATA_DIR", "ZB_TEST_INGREDIENTS_DATA_DIR", "COMFY_INPUT_DIR", "COMFY_OUTPUT_DIR"])
    assert.ok(process.env[name]?.startsWith(`${os.tmpdir()}${path.sep}`), `${name} must use disposable test data`);
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, "landlock-device-tools/v2");
  const webdriver = process.env.ZB_BROWSER_DRIVER_CHANNEL;
  assert.ok(webdriver, "Supply a private filesystem channel to the external native browser controller via ZB_BROWSER_DRIVER_CHANNEL");
  await fs.mkdir(webdriver, { recursive: true });
  const evidence = path.resolve(process.env.ZB_BROWSER_EVIDENCE_DIR ?? await fs.mkdtemp(path.join(os.tmpdir(), "director-browser-evidence-")));
  await fs.mkdir(evidence, { recursive: true });
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "director-browser-bundle-"));
  t.after(() => fs.rm(work, { recursive: true, force: true }));
  const activity = { requests: [], modelCalls: 0, suppressedWorkerWakes: 0, forbidden: [], events: 0 };
  const workerExports = ["persistAcceptedReferenceSubmission", "preserveAmbiguousReferenceSubmission", "preserveUnknownReferenceSubmissionProbe",
    "confirmReferencePromptStop", "resolveReferenceStopRequest", "settleReferenceRender", "driveReferenceSettlement", "reconcileLtxReferenceAdmissions",
    "gpuWorkerStatus", "runGpuWorkerIteration", "recordShotEngineEvidence", "recordShotMemoryPolicyRefusal", "enqueueRenderStageJob", "statusForRenderJob"];
  const unexpected = operation => { activity.forbidden.push(operation); throw new Error(`Browser fixture forbids ${operation}`); };
  mock.module("@/lib/projects/render-job-server", { namedExports: {
    ...Object.fromEntries(workerExports.map(name => [name, () => unexpected(`render worker ${name}`)])),
    ensureGpuJobWorker: () => { activity.suppressedWorkerWakes++; },
  } });
  mock.module("@/lib/lab/lab-engines-server", { namedExports: { readLabEngines: async () => ({ observedAt: new Date().toISOString(), modelListingReadable: false,
    memoryPolicy: { id: "fixture-no-render" }, packages: [] }) } });
  process.env.BRAIN_URL = "http://director-browser-brain.test";
  let releaseBrain;
  const brainGate = new Promise(resolve => { releaseBrain = resolve; });
  const ANSWER = "Fixture model reply: review these exact opening images before authorizing any animation.";
  let serverBase;
  mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith(process.env.BRAIN_URL + "/")) {
      if (href.endsWith("/health")) return Response.json({ status: "ok" });
      if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/fixture/no-model.gguf" });
      if (href.endsWith("/tokenize")) return Response.json({ tokens: Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
      if (href.endsWith("/v1/chat/completions")) {
        activity.modelCalls++;
        const encoder = new TextEncoder();
        return new Response(new ReadableStream({ start(controller) {
          void brainGate.then(async () => {
            for (const text of [ANSWER.slice(0, 36), ANSWER.slice(36)]) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`));
              await sleep(150);
            }
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
            controller.close();
          });
        } }), { headers: { "content-type": "text/event-stream" } });
      }
      return unexpected(`unknown fixture model endpoint ${href}`);
    }
    if (serverBase && href.startsWith(serverBase + "/")) return nativeFetch(url, init);
    return unexpected(`outbound network ${href}`);
  });

  // Existing accepted-artifact fixture, all in the disposable project/SQLite roots.
  const film = await import("../film-projection-writer-fixture.mjs");
  const fixture = await film.fixture();
  const store = film.store;
  const { artistDirection } = await import("../artist-direction-fixture.mjs");
  const { stillDirectionExpected } = await import("@/lib/projects/artist-still-direction-authority");
  const { appendDirectorMessage } = await import("@/lib/projects/director");
  const budgets = await import("@/lib/director/execution-budget");
  const { createProjectKeyframeArtistSourceSnapshot } = await import("@/lib/projects/project-keyframe-artist-workflow-package-contract");
  const { admitProjectKeyframeArtistWorkflowPackage } = await import("@/lib/projects/project-keyframe-artist-workflow-package-server");
  const { appendGenerationReceiptArtifact } = await import("@/lib/receipts/artifacts");
  const { readGenerationReceipt } = await import("@/lib/receipts/read");
  const { getJob, updateJob, createRenderStageJob, stopLtxReferenceJobAdmission } = await import("@/lib/projects/gpu-job-store");
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
  const directorRoute = await import("@/app/api/projects/[projectId]/director/route");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");
  const projectId = fixture.project.id;
  async function completeSynthetic(runId, label) {
    const job = getJob(runId);
    assert.equal(job.projectId, projectId);
    assert.equal(job.stage, "keyframe");
    const ref = await saveOutputFile("browser-fixture-only", `${label}-${runId}.png`, png);
    appendGenerationReceiptArtifact({ runId, evidenceEpoch: job.payload.evidenceEpoch, link: "output-artifact", role: "review-image", ordinal: 0,
      mediaKind: "image", producer: { state: "present", runId, bindingId: "output:review-image:0" },
      derivedFrom: { state: "not-applicable", reason: "Synthetic browser fixture only; no image engine ran." }, state: "present",
      artifact: { sha256: digest(png), byteLength: png.length, locator: ref } });
    const adopted = await store.adoptProjectKeyframeRenderForSource(projectId, job.shotId, runId, job.payload.resource.sourceSha256, ref, "artist-intent");
    assert.ok(["adopted", "already-adopted"].includes(adopted.outcome), JSON.stringify(adopted));
    assert.equal(updateJob(runId, { status: "succeeded", result: { fixtureOnly: true, output: ref }, finishedAt: new Date().toISOString() }).status, "succeeded");
    return { runId, ref, sha256: digest(png) };
  }
  const shots = [];
  for (let index = 1; index <= 2; index++) {
    const shot = await store.addShot(projectId, { label: `Synthetic opening ${index}`, prompt: `A test room ${index}.`, motionPrompt: "The view holds on the test room." });
    const project = await store.getProject(projectId);
    const saved = await store.commitStillDirection(projectId, shot.id, stillDirectionExpected(project, project.shots.find(row => row.id === shot.id)), artistDirection([], `A test room ${index}.`));
    assert.equal(saved.outcome, "saved");
    const admitted = await admitProjectKeyframeArtistWorkflowPackage({ projectId, shotId: shot.id });
    const media = await completeSynthetic(admitted.runId, `opening-${index}`);
    shots.push({ shotId: shot.id, index, ...media });
  }
  const target = async shotId => {
    const project = await store.getProject(projectId), shot = project.shots.find(row => row.id === shotId);
    const source = createProjectKeyframeArtistSourceSnapshot(project, shot);
    return { shotId, sourceSha: budgets.productionStillAuthorizationSourceSha(source), directionRevision: source.direction.revision };
  };
  const oldActor = await appendDirectorMessage(projectId, { role: "user", shotId: null, shotLabel: null, text: "Fixture history: authorize one older Shot 2 still." });
  const unrelated = budgets.createDirectorProductionStillAuthorization({ projectId, requestId: "old-unrelated-budget", userMessageId: oldActor.id,
    maxNewRuns: 1, targets: [await target(shots[1].shotId)] });
  budgets.reserveProductionStill({ projectId, authorizationId: unrelated.authorizationId, authorizationSha: unrelated.authorizationSha,
    ...await target(shots[1].shotId), requestId: "old-unrelated-consumed", runId: randomUUID() });
  const originalProject = await store.getProject(projectId);
  const events = new Set();
  let failReads = 0;
  const send = (response, value, status = 200) => { response.writeHead(status, JSON_HEADERS); response.end(JSON.stringify(value)); };
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, serverBase ?? "http://fixture");
      const entry = { method: request.method, path: url.pathname, at: new Date().toISOString() };
      activity.requests.push(entry);
      if (url.pathname === "/fixture.js") { response.writeHead(200, { "content-type": "text/javascript" }); response.end(await fs.readFile(path.join(work, "fixture.js"))); return; }
      if (url.pathname === "/__fixture/project") { send(response, { project: await store.getProject(projectId) }); return; }
      if (url.pathname === "/__fixture/release-chat") { releaseBrain(); send(response, { released: true }); return; }
      if (url.pathname === "/__fixture/disconnect") { failReads = 2; for (const client of events) client.destroy(); send(response, { disconnected: true }); return; }
      if (url.pathname === "/api/trace/events") {
        activity.events++; response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        response.write('data: {"receipts":[]}\n\n'); events.add(response); response.on("close", () => events.delete(response)); return;
      }
      if (url.pathname === `/api/projects/${projectId}/director/proposals`) { send(response, { proposals: [] }); return; }
      if (url.pathname === `/api/projects/${projectId}`) { send(response, { project: await store.getProject(projectId) }); return; }
      if (url.pathname === `/api/projects/${projectId}/director`) {
        if (request.method === "GET" && failReads-- > 0) { send(response, { error: "Isolated fixture connection interrupted." }, 503); return; }
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString();
        if (body) entry.body = JSON.parse(body);
        const input = new Request(`${serverBase}${request.url}`, { method: request.method, headers: request.headers, ...(body ? { body } : {}) });
        const context = { params: Promise.resolve({ projectId }) };
        const result = await directorRoute[request.method](input, context);
        const bytes = Buffer.from(await result.arrayBuffer());
        entry.status = result.status;
        entry.response = JSON.parse(bytes.toString());
        response.writeHead(result.status, Object.fromEntries(result.headers)); response.end(bytes); return;
      }
      if (url.pathname === "/api/comfy/view") { response.writeHead(200, { "content-type": "image/png" }); response.end(png); return; }
      if (url.pathname.startsWith("/api/")) { send(response, { error: `Fixture does not expose ${url.pathname}` }, 404); return; }
      response.writeHead(200, { "content-type": "text/html" });
      response.end('<!doctype html><html><head><meta charset="utf-8"><title>Director isolated CPU browser fixture</title><script>window.fixtureErrors=[];addEventListener("error",e=>window.fixtureErrors.push(String(e.error??e.message)));addEventListener("unhandledrejection",e=>window.fixtureErrors.push(String(e.reason)));</script></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
    } catch (error) { send(response, { error: String(error) }, 500); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  serverBase = `http://127.0.0.1:${server.address().port}`;
  await fs.writeFile(path.join(webdriver, "fixture-target.json"), JSON.stringify({ serverBase, projectId }));
  t.after(() => { releaseBrain(); for (const client of events) client.destroy(); server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  await browserBundle(work);

  const session = await driver(webdriver, "/session", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": {
    binary: process.env.ZB_BROWSER_FIREFOX_BINARY ?? "/snap/firefox/9035/usr/lib/firefox/firefox", args: ["-headless", "--width=1920", "--height=1080", "-no-remote"],
    prefs: { "layers.acceleration.disabled": true, "gfx.webrender.software": true, "webgl.disabled": true } } } } });
  const sessionId = session.sessionId;
  assert.ok(sessionId);
  const wd = (suffix, body, method) => driver(webdriver, `/session/${sessionId}${suffix}`, body, method);
  const js = (script, args = []) => wd("/execute/sync", { script, args });
  const asyncJs = (script, args = []) => wd("/execute/async", { script, args });
  t.after(async () => {
    try {
      await fs.writeFile(path.join(evidence, "terminal-browser.json"), JSON.stringify(await js("return {url:location.href,text:document.body?.innerText,errors:window.fixtureErrors??[]}"), null, 2));
      await fs.writeFile(path.join(evidence, "terminal-browser.png"), Buffer.from(await wd("/screenshot"), "base64"));
      await fs.writeFile(path.join(evidence, "terminal-activity.json"), JSON.stringify(activity, null, 2));
    } finally { await driver(webdriver, `/session/${sessionId}`, undefined, "DELETE"); }
  });
  await wd("/timeouts", { script: 30_000, pageLoad: 30_000, implicit: 0 });
  await wd("/window/rect", { width: 1920, height: 1080 });
  await wd("/url", { url: `${serverBase}/projects/${projectId}` });
  await until(() => js("return {ready:!!document.querySelector('[aria-label=\"Director message composer\"] textarea'),errors:window.fixtureErrors??[],text:document.body?.innerText}"), value => value.ready);
  const dimensions = await js("return {width:innerWidth,height:innerHeight,outerWidth,outerHeight}");
  await wd("/window/rect", { width: dimensions.outerWidth + 1920 - dimensions.width, height: dimensions.outerHeight + 1080 - dimensions.height });
  assert.deepEqual(await js("return {width:innerWidth,height:innerHeight}"), { width: 1920, height: 1080 });
  const snapshot = async () => (await nativeFetch(`${serverBase}/api/projects/${projectId}/director`)).json();
  const command = body => asyncJs("const done=arguments[arguments.length-1];window.fixtureCommand(arguments[0]).then(done,e=>done({transportError:String(e)}));", [body]);
  const capture = async name => {
    const dom = await js("return {url:location.href,viewport:{width:innerWidth,height:innerHeight},text:document.querySelector('#director')?.innerText,images:[...document.querySelectorAll('#director img')].map(i=>({alt:i.alt,loaded:i.complete&&i.naturalWidth>0,src:i.src})),errors:window.fixtureErrors??[]}");
    await fs.writeFile(path.join(evidence, `${name}.json`), JSON.stringify({ dom, snapshot: await snapshot() }, null, 2));
    await fs.writeFile(path.join(evidence, `${name}.png`), Buffer.from(await wd("/screenshot"), "base64"));
    return dom;
  };
  const sendText = async text => {
    await js("const e=document.querySelector('[aria-label=\"Director message composer\"] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,arguments[0]);e.dispatchEvent(new Event('input',{bubbles:true}));", [text]);
    const button = await until(() => js("const b=[...document.querySelectorAll('[aria-label=\"Director message composer\"] button')].find(b=>b.textContent.trim()==='Send');return b&&!b.disabled?b:null;"), Boolean);
    await wd(`/element/${button["element-6066-11e4-a52e-4f735466cecf"]}/click`, {});
  };
  const typed = async text => {
    const previous = activity.requests.length;
    await sendText(text);
    return (await until(() => activity.requests.slice(previous).find(row => row.body?.text === text && row.response), Boolean)).response;
  };
  await until(snapshot, value => value.state.retrieval?.shots.length === 2);
  assert.equal((await snapshot()).state.retrieval.budgets.find(row => row.authorizationId === unrelated.authorizationId).remainingNewRuns, 0);
  await until(() => js("const images=[...document.querySelectorAll('[aria-label=\"Current production review\"] img')];return images.length===2&&images.every(i=>i.complete&&i.naturalWidth>0)"), Boolean);
  await capture("01-initial-isolated-openings");

  // Real text composer, durable request owner, browser refresh while model waits.
  const question = "Recommend one visual composition change for the saved openings, without changing the source or approving any image. Advice only; do not generate anything.";
  await sendText(question);
  const active = await until(snapshot, value => value.state.execution?.phase === "model-processing");
  const requestId = active.state.execution.requestId;
  const originalBody = activity.requests.find(row => row.body?.requestId === requestId).body;
  await capture("02-model-waiting-before-refresh");
  await wd("/refresh", {});
  await until(() => js("return document.querySelector('#director')?.innerText??''"), value => value.includes(question));
  await capture("03-same-request-restored-after-refresh");
  releaseBrain();
  await until(snapshot, value => value.state.execution?.phase === "complete");
  await until(() => js("return document.querySelector('#director')?.innerText??''"), value => value.includes(ANSWER));
  const finished = await snapshot();
  assert.equal(finished.messages.filter(row => row.text === question).length, 1);
  assert.equal(finished.messages.filter(row => row.text === ANSWER).length, 1);
  const replay = await command(originalBody);
  assert.equal(replay.assistantMessage.id, finished.state.execution.assistantMessageId);
  assert.equal(activity.modelCalls, 1, "request replay cannot invoke the fixture model twice");
  assert.deepEqual(await store.getProject(projectId), originalProject, "free chat and replay preserve all creative state despite old exhausted budget");
  await capture("04-chat-complete-and-replayed");

  await sendText("Approve opening image shot 1");
  await until(snapshot, value => value.state.retrieval.shots.find(row => row.shotId === shots[0].shotId).still?.verdict?.verdict === "approved");
  const reviewed = readGenerationReceipt(shots[0].runId);
  assert.equal(reviewed.links["human-verdict"].latestEvent.payload.artifactSha256, shots[0].sha256);
  const wrong = await command({ requestId: randomUUID(), text: "Fixture: reject stale image identity.", command: { kind: "record-image-verdict", shotId: shots[0].shotId,
    runId: shots[0].runId, output: shots[0].ref, artifactSha256: "0".repeat(64), verdict: "rejected" } });
  assert.ok(wrong.error);
  const wrongRun = await command({ requestId: randomUUID(), text: "Fixture: refuse a different Shot's Run identity.", command: { kind: "record-image-verdict", shotId: shots[0].shotId,
    runId: shots[1].runId, output: shots[0].ref, artifactSha256: shots[0].sha256, verdict: "rejected" } });
  assert.ok(wrongRun.error);
  assert.deepEqual(readGenerationReceipt(shots[0].runId).links["human-verdict"], reviewed.links["human-verdict"], "stale bytes cannot receive a verdict");
  await capture("05-exact-image-verdict");

  const exact = await target(shots[0].shotId);
  const authorized = await typed("Authorize 1 new still for Shot 1");
  assert.ok(!authorized.error, JSON.stringify(authorized));
  const grant = authorized.operation.authorization;
  const renderBody = { requestId: randomUUID(), text: "Fixture artist requests the one authorized still Run.", command: { kind: "render-authorized-still",
    authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha, ...exact } };
  const generated = await command(renderBody);
  assert.ok(!generated.error, JSON.stringify(generated));
  const newRun = generated.operation.runId;
  assert.equal(getJob(newRun).status, "queued");
  const counts = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE project_id = ?").get(projectId).n;
  const afterFirst = counts();
  const runReplay = await command(renderBody);
  assert.equal(runReplay.operation.runId, newRun);
  assert.equal(counts(), afterFirst);
  const currentBudget = () => budgets.readDirectorProductionStillAuthorizations(projectId).find(row => row.authorizationId === grant.authorizationId);
  assert.equal(currentBudget().usedRuns, 1);
  await completeSynthetic(newRun, "fixture-replacement");
  const refused = await command({ ...renderBody, requestId: randomUUID(), text: "Fixture attempts a second new Run beyond one-image authority." });
  assert.ok(refused.error, "a new Run beyond the exact allowance is refused");
  assert.equal(currentBudget().usedRuns, 1);
  assert.equal(currentBudget().remainingNewRuns, 0);
  assert.equal(counts(), afterFirst, "exhausted admission rolls back the attempted Run and charge");
  const incrementText = `Add 1 additional still to budget ${grant.authorizationId}`;
  const increased = await typed(incrementText);
  const incrementBody = activity.requests.find(row => row.body?.text === incrementText).body;
  assert.ok(!increased.error, JSON.stringify(increased));
  await command(incrementBody);
  assert.equal(currentBudget().effectiveMaxNewRuns, 2);
  assert.equal(currentBudget().increments.length, 1);
  assert.equal(currentBudget().remainingNewRuns, 1);
  assert.equal(budgets.readDirectorProductionStillAuthorizations(projectId).find(row => row.authorizationId === unrelated.authorizationId).remainingNewRuns, 0);
  const additionalBody = { ...renderBody, requestId: randomUUID(), text: "Fixture artist spends the one explicitly added new still unit." };
  const additional = await command(additionalBody);
  assert.ok(!additional.error, JSON.stringify(additional));
  assert.notEqual(additional.operation.runId, newRun);
  assert.equal(getJob(additional.operation.runId).status, "queued");
  await command(additionalBody);
  assert.equal(currentBudget().usedRuns, 2);
  assert.equal(currentBudget().remainingNewRuns, 0);
  assert.equal(currentBudget().baseMaxNewRuns, 1, "the original grant is preserved rather than rewritten");
  assert.equal(counts(), afterFirst + 1);
  await capture("06-scoped-increment-one-time-only");
  await wd("/refresh", {});
  await until(snapshot, value => value.state.retrieval.budgets.find(row => row.authorizationId === grant.authorizationId)?.effectiveMaxNewRuns === 2);
  assert.equal(currentBudget().usedRuns, 2, "refresh cannot consume another new-Run unit");

  await nativeFetch(`${serverBase}/__fixture/disconnect`, { method: "POST" });
  await until(() => js("return document.querySelector('#director')?.innerText??''"), value => /reconnect|interrupted|could not/i.test(value));
  await capture("07-real-network-interruption");
  await until(snapshot, value => value.state?.retrieval?.budgets?.some(row => row.authorizationId === grant.authorizationId));
  await until(() => js("return {text:document.querySelector('#director')?.innerText??'',images:[...document.querySelectorAll('[aria-label=\"Current production review\"] img')].filter(i=>i.complete&&i.naturalWidth>0).length}"),
    value => value.images === 2 && !/Reconnecting to project activity|Isolated fixture connection interrupted/.test(value.text));
  await capture("08-reconnected-final-review");
  assert.deepEqual(await js("return window.fixtureErrors??[]"), [], "the real component mounts and reconnects without browser runtime errors");
  assert.deepEqual(activity.forbidden, []);
  assert.equal(activity.modelCalls, 1);
  assert.equal((await store.getProject(projectId)).shots.some(shot => shot.clip || shot.clipRunId), false);
  const jobs = cockpitDb().prepare("SELECT id,kind,stage,status FROM cockpit_jobs WHERE project_id = ?").all(projectId);
  assert.ok(jobs.every(job => job.kind === "workflow-package" && job.stage === "keyframe"));
  assert.equal(jobs.length, 4, "two explicit synthetic fixture outputs and two budgeted no-worker Runs only");
  // Finish the deliberately queued fixture still before requesting a clip on
  // the same Shot. The real admission owner correctly refuses overlapping work.
  await completeSynthetic(additional.operation.runId, "fixture-final-still");

  // A motion verdict must finish through the ordinary composer and the same
  // authority as Advanced. These bytes are deliberately synthetic receipt
  // fixtures; no video is generated and no production verdict is impersonated.
  const { ltxReferenceSnapshotV3 } = await import("../helpers.mjs");
  const { appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
  const { GENERATION_EVIDENCE_EPOCH } = await import("@/lib/receipts/ltx-reference");
  const clipBytes = Buffer.from("Synthetic clip for the conversational review authority test only.");
  const clipRef = await saveOutputFile("browser-fixture-only", "synthetic-review-clip.mp4", clipBytes);
  const clipRun = createRenderStageJob({ projectId, shotId: shots[0].shotId, stage: "clip", lane: "ltx-template-reference",
    referenceSnapshot: ltxReferenceSnapshotV3({ projectId, shotId: shots[0].shotId }) });
  appendGenerationReceiptEvidence({ runId: clipRun.id, evidenceEpoch: GENERATION_EVIDENCE_EPOCH, link: "output-artifact", eventKey: "output-artifact:terminal",
    state: "present", payload: { contractVersion: 1, artifactId: `sha256:${digest(clipBytes)}`, sha256: digest(clipBytes),
      byteLength: clipBytes.length, mediaKind: "video", locator: clipRef } });
  stopLtxReferenceJobAdmission(clipRun);
  await store.updateShot(projectId, shots[0].shotId, { clip: clipRef, clipRunId: clipRun.id, output: clipRef, status: "completed", stage: "done" });
  const beforeClipDecision = await store.getProjectReadOnly(projectId);
  const unchangedBudgets = (await snapshot()).state.retrieval.budgets;
  await wd("/refresh", {});
  await until(() => js("return !!document.querySelector('[aria-label=\"Synthetic opening 1 current clip\"]')"), Boolean);
  const kept = await typed("Keep Shot 1 clip.");
  assert.ok(!kept.error, JSON.stringify(kept));
  assert.equal((await store.getProjectReadOnly(projectId)).shots[0].status, "approved");
  assert.equal(readGenerationReceipt(clipRun.id).links["human-verdict"].latestEvent.payload.artifactSha256, digest(clipBytes));
  const keepBody = activity.requests.findLast(row => row.body?.text === "Keep Shot 1 clip.").body;
  assert.equal(keepBody.clipReview.runId, clipRun.id, "the browser freezes the displayed Run before POST");
  assert.equal(keepBody.clipReview.artifactSha256, digest(clipBytes));
  const historyCount = () => readGenerationReceipt(clipRun.id).history.filter(row => row.link === "human-verdict" && row.state === "present").length;
  await command(keepBody);
  assert.equal(historyCount(), 1);
  await capture("09-conversational-clip-keep");
  const rejected = await typed("Reject Shot 1 clip.");
  assert.ok(!rejected.error, JSON.stringify(rejected));
  const afterReject = await store.getProjectReadOnly(projectId);
  assert.equal(afterReject.shots[0].review.verdict, "reshoot");
  assert.deepEqual(afterReject.shots[0].clip, clipRef);
  assert.deepEqual(afterReject.shots.map(shot => shot.keyframe), beforeClipDecision.shots.map(shot => shot.keyframe));
  assert.equal(readGenerationReceipt(clipRun.id).links["human-verdict"].latestEvent.payload.verdict, "rejected");
  await command(keepBody);
  assert.deepEqual(await store.getProjectReadOnly(projectId), afterReject, "replaying an old KEEP cannot erase a later rejection");
  assert.equal(historyCount(), 2);
  assert.deepEqual((await snapshot()).state.retrieval.budgets, unchangedBudgets, "review and replay consume no generation budget");
  await wd("/refresh", {});
  await until(() => js("return document.querySelector('[aria-label=\"Current production review\"]')?.innerText??''"), text => text.includes("rejected"));
  await capture("10-rejected-clip-after-refresh");
  assert.equal(counts(), jobs.length + 1, "the only additional Run is the explicit synthetic receipt fixture");
  assert.equal(activity.modelCalls, 1, "clip review never invokes another model");
  assert.deepEqual(activity.forbidden, [], "clip review never wakes a generation path");
  await fs.writeFile(path.join(evidence, "result.json"), JSON.stringify({ passed: true, viewport: { width: 1920, height: 1080 }, projectId,
    scope: "Actual DirectorChat, real Director HTTP handlers and isolated stores; fixture model/event transport/synthetic outputs; GPU worker disabled.",
    requestReplay: { requestId, fixtureModelCalls: activity.modelCalls }, exactImageVerdict: { shotId: shots[0].shotId, runId: shots[0].runId, sha256: shots[0].sha256 },
    budget: currentBudget(), unrelatedAuthorizationId: unrelated.authorizationId, jobs, activity,
    clipReview: { syntheticRunId: clipRun.id, sha256: digest(clipBytes), keepAndRejectThroughComposer: true, verdictEvents: historyCount(),
      budgetUnchanged: true, oldKeepReplayPreservesRejection: true },
    productionProjectWrites: false, realModelCalls: 0, realGpuRuns: 0, animationRuns: 0 }, null, 2));
});

async function until(read, predicate, timeout = 30_000) {
  const start = Date.now(); let last;
  while (Date.now() - start < timeout) { last = await read(); if (predicate(last)) return last; await sleep(100); }
  assert.fail(`Browser fixture condition timed out; last=${JSON.stringify(last).slice(0, 1200)}`);
}
let driverSequence = 0;
async function driver(channel, route, body, method = body === undefined ? "GET" : "POST") {
  // The external controller owns only its dedicated WebDriver. It reads these
  // atomic request files and writes {httpStatus,body}; no CPU-fence exemption,
  // proxy, added trusted port or inherited GPU authority is involved.
  const id = String(++driverSequence).padStart(6, "0"), request = path.join(channel, `${id}.request.json`), response = path.join(channel, `${id}.response.json`);
  const temporary = `${request}.pending`;
  await fs.writeFile(temporary, JSON.stringify({ route, method, ...(body === undefined ? {} : { body }) }));
  await fs.rename(temporary, request);
  const received = await until(async () => { try { return JSON.parse(await fs.readFile(response, "utf8")); } catch (error) { if (error.code === "ENOENT") return null; throw error; } }, Boolean, 35_000);
  const result = received.body;
  // execute/async may legitimately return the application's recorded refusal
  // object, including its `error` field. W3C command failures use non-2xx HTTP.
  assert.ok(received.httpStatus >= 200 && received.httpStatus < 300,
    `${method} ${route}: ${JSON.stringify(received).slice(0, 1000)}`);
  return result.value;
}
async function browserBundle(work) {
  const root = process.cwd(), loader = path.join(work, "typescript.cjs"), entry = path.join(work, "entry.jsx"), navigation = path.join(work, "navigation.mjs");
  await fs.writeFile(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;};`);
  await fs.writeFile(navigation, "export const useRouter=()=>({push:url=>location.assign(url),replace:url=>location.replace(url),refresh:()=>location.reload(),prefetch(){}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);");
  await fs.writeFile(entry, `import React from "react";import{createRoot}from "react-dom/client";
import{DirectorChat}from ${JSON.stringify(path.join(root, "components/director-chat.tsx"))};import{postDirectorConversation}from ${JSON.stringify(path.join(root, "lib/api-client.ts"))};
window.fixtureErrors=[];addEventListener('error',e=>window.fixtureErrors.push(String(e.error??e.message)));addEventListener('unhandledrejection',e=>window.fixtureErrors.push(String(e.reason)));
const{project}=await(await fetch('/__fixture/project')).json();window.fixtureCommand=body=>postDirectorConversation(project.id,body);
document.head.insertAdjacentHTML('beforeend','<style>body{margin:0;background:#080c23;color:#e8eaff;font:14px Arial}main{display:grid;grid-template-columns:1fr 640px;gap:20px;padding:24px;height:100vh;box-sizing:border-box}#director{min-height:0;display:flex;flex-direction:column;overflow:hidden;border:1px solid #344878;padding:12px}#director>div{min-height:0}button,textarea{font:inherit}button{cursor:pointer;padding:6px;background:#25487a;color:white;border:1px solid #5784b5;border-radius:6px}textarea{width:90%;min-height:52px;background:#141c43;color:white}img{max-width:100%;height:100px}details{margin:8px}a{color:#41d9ef}.overflow-y-auto{overflow-y:auto}.grid{display:grid}.grid-cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}.gap-2{gap:8px}.min-h-0{min-height:0}.flex-1{flex:1}.shrink-0{flex-shrink:0}.flex-col{flex-direction:column}.flex{display:flex}</style>');
createRoot(document.getElementById('root')).render(React.createElement('main',null,React.createElement('section',null,React.createElement('h1',null,'Isolated Director browser fixture'),React.createElement('p',null,'Synthetic test images and a fixture model. No production project, GPU execution or animation.'),React.createElement('p',null,project.name)),React.createElement('aside',{id:'director'},React.createElement(DirectorChat,{project,selectedShot:null,onClearSelection(){},onProjectUpdated(){}}))));`);
  const compiler = webpack({ mode: "development", context: root, target: "web", devtool: false, entry,
    experiments: { topLevelAwait: true }, output: { path: work, filename: "fixture.js" },
    // Next normally replaces public client environment reads. This standalone
    // component bundle receives only its development-mode public environment;
    // no process, private configuration or machine policy is exposed.
    plugins: [new webpack.DefinePlugin({ "process.env": JSON.stringify({ NODE_ENV: "development" }) })],
    resolve: { extensions: [".tsx", ".ts", ".jsx", ".mjs", ".js", ".json"], conditionNames: ["browser", "import", "require", "default"], alias: { "@": root, "next/navigation$": navigation }, modules: [path.join(root, "node_modules"), "node_modules"] },
    module: { rules: [{ test: /\.[jt]sx?$/, exclude: /node_modules/, use: { loader } }] } });
  try { await new Promise((resolve, reject) => compiler.run((error, stats) => error ? reject(error) : stats.hasErrors() ? reject(new Error(stats.toString({ all: false, errors: true }))) : resolve())); }
  finally { await new Promise(resolve => compiler.close(resolve)); }
}
