/**
 * Isolated CPU browser qualification of the real Director conversation.
 * Real React chat, Director HTTP handlers, planning runner, Room Pass, Guided
 * candidate issuer, acceptance and one-Run admission owners; synthetic source PNGs and fixture
 * model HTTP/residency only. Never run against production data or a GPU.
 */
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkProject, mkShot, ref } from "../helpers.mjs";
import { artistDirection } from "../artist-direction-fixture.mjs";

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");
const nativeFetch = globalThis.fetch;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const JSON_HEADERS = { "content-type": "application/json" };

test("Director natural correction, exact chat save and next review survive browser refresh without production authority", { timeout: 150_000 }, async t => {
  assert.ok(process.env.NODE_TEST_CONTEXT, "Run through CPU launcher and tests/setup.mjs");
  for (const key of ["COCKPIT_DB_PATH", "ZB_TEST_PROJECT_DATA_DIR", "ZB_TEST_INGREDIENTS_DATA_DIR", "COMFY_INPUT_DIR", "COMFY_OUTPUT_DIR"])
    assert.ok(process.env[key]?.startsWith(`${os.tmpdir()}${path.sep}`), `${key} must be disposable`);
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, "landlock-device-tools/v2");
  const webdriver = process.env.ZB_BROWSER_DRIVER_CHANNEL;
  assert.ok(webdriver, "Supply the existing private native W3C filesystem controller");
  await fs.mkdir(webdriver, { recursive: true });
  const evidence = path.resolve(process.env.ZB_BROWSER_EVIDENCE_DIR ?? await fs.mkdtemp(path.join(os.tmpdir(), "director-motion-browser-evidence-")));
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "director-motion-browser-bundle-"));
  await fs.mkdir(evidence, { recursive: true });
  t.after(() => fs.rm(work, { recursive: true, force: true }));
  const activity = { requests: [], plannerCalls: 0, chatCalls: 0, forbidden: [], residencyReads: 0, suppressedWorkerWakes: 0, admittedMotionInputs: [], boundedWorkerStarts: 0 };
  const unexpected = operation => { activity.forbidden.push(operation); throw new Error(`Isolated motion browser forbids ${operation}`); };
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  process.env.COCKPIT_ENCODE_PROFILE = "spark-master";
  process.env.BRAIN_URL = "http://director-motion-chat.test";
  process.env.BRAIN_PLANNER_URL = "http://director-motion-planner.test";
  process.env.COMFY_URL = "http://director-motion-comfy.test";
  mock.module("@/lib/lab/lab-engines-server", { namedExports: { readLabEngines: async () => ({ observedAt: new Date().toISOString(), modelListingReadable: false, memoryPolicy: { id: "isolated-no-render" }, packages: [] }) } });
  const realRender = await import("@/lib/projects/render-job-server");
  // Only the shared admission function runs. Its existing worker-start seam is
  // disabled; every other render export remains forbidden in this CPU fixture.
  mock.module("@/lib/projects/render-job-server", { namedExports: {
    ...Object.fromEntries(Object.entries(realRender).map(([name, value]) => [name, typeof value === "function" ? () => unexpected(`render worker ${name}`) : value])),
    ensureGpuJobWorker: () => { activity.suppressedWorkerWakes++; },
    enqueueRenderStageJob: args => {
      activity.admittedMotionInputs.push(args);
      return realRender.enqueueRenderStageJob(args, { startGpuWorker() { activity.boundedWorkerStarts++; } });
    },
  } });
  const MODEL = "Qwen3.6-35B-A3B-FIXTURE.gguf";
  const fields = {
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: "The human lowers from standing into a balanced crouch while extending one hand toward the cracked crystal. His fingertips stop visibly short of its surface. The complete shifting light form hovers to the right of the crystal, clearly separated from it and the floor by visible dark air. The cracked crystal stays fixed in the fractured floor. He breathes." },
    interaction: { mode: "not-applicable" }, performance: { mode: "not-applicable" },
    camera: { mode: "text", text: "The view preserves the accepted opening composition, keeping the human, crystal and complete hovering form visible." },
    audio: { mode: "not-applicable" }, atmosphere: { mode: "source-owned" },
  };
  const plannerAnswer = JSON.stringify({ reply: "Review the proposed crouch and contact-free stopping point. Nothing has been saved or rendered.", motionProposal: { fields } });
  let releasePlanner;
  const plannerGate = new Promise(resolve => { releasePlanner = resolve; });
  let serverBase;
  mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url), planner = href.startsWith(process.env.BRAIN_PLANNER_URL + "/"), chat = href.startsWith(process.env.BRAIN_URL + "/");
    if (planner || chat) {
      if (href.endsWith("/health")) return Response.json({ status: "ok" });
      if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, total_slots: 1, model_path: planner ? `/fixture/${MODEL}` : "/fixture/Qwen3-4B-FIXTURE.gguf" });
      if (href.endsWith("/tokenize")) return Response.json({ tokens: Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
      if (href.endsWith("/v1/chat/completions")) {
        if (planner) activity.plannerCalls++; else activity.chatCalls++;
        const answer = planner ? plannerAnswer : "The motion instruction is saved. Next, review the opening image and exact motion package before authorizing a bounded animation test. No clip has been generated or approved.";
        const encoder = new TextEncoder();
        return new Response(new ReadableStream({ start(controller) {
          void (async () => {
            if (planner) await plannerGate;
            for (const piece of [answer.slice(0, 100), answer.slice(100)]) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece }, finish_reason: null }] })}\n\n`));
              await sleep(50);
            }
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')); controller.close();
          })();
        } }), { headers: { "content-type": "text/event-stream" } });
      }
      return unexpected(`model endpoint ${href}`);
    }
    if (serverBase && href.startsWith(serverBase + "/")) return nativeFetch(url, init);
    // Existing maintenance owner sees an explicitly synthetic empty queue.
    if (/^http:\/\/director-motion-comfy\.test\/(?:queue|system_stats)/.test(href)) return Response.json({ queue_running: [], queue_pending: [] });
    return new Response("No runtime or model inventory in isolated browser fixture", { status: 503 });
  });

  const profiles = await import("@/lib/system/hardware/profiles"); profiles.resetRuntimePolicyCache();
  const store = await import("@/lib/projects/store");
  const director = await import("@/lib/projects/director");
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const planning = await import("@/lib/projects/planning/runner");
  const candidateOwner = await import("@/lib/projects/prompt-candidate-server");
  const { readRoomPass } = await import("@/lib/brain/room-pass");
  const { promptCandidateAcceptanceInput } = await import("@/lib/projects/prompt-authorship");
  const directorRoute = await import("@/app/api/projects/[projectId]/director/route");
  const acceptRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/prompt-candidates/[candidateId]/accept/route");
  planning.ensurePlanningRunner({ heartbeatMs: 50, holdRetryMs: 50, kickGpuWorker: () => { activity.suppressedWorkerWakes++; }, plannerResidency: {
    configured: () => true, plannerUp: async () => { activity.residencyReads++; return true; }, plannerResident: async () => true,
    activeLedgerJobs: () => [], activeLabDrivers: () => [], comfyReturnPending: async () => false,
    startPlanner: async () => unexpected("start real model"), stopPlanner: async () => unexpected("stop real model"),
  } });
  t.after(() => { releasePlanner(); planning.abandonPlanningRunnerForTests(); });
  // Exercise the real source-geometry guard with a matching synthetic plate.
  // A 1×1 placeholder correctly refuses the planned 1920×1088 clip crop.
  const png = await (await import("sharp")).default({ create: {
    width: 1920, height: 1088, channels: 3, background: "#203040",
  } }).png().toBuffer();
  const opening = ref("synthetic-motion-source.png", "isolated-motion-browser");
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, opening.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, opening.subfolder, opening.filename), png);
  const at = "2026-10-20T10:00:00.000Z", projectId = randomUUID();
  const shot = { ...mkShot({ id: randomUUID(), index: 3, label: "TEST ONLY — contact-free preparation", prompt: "A synthetic human and light form beside a cracked crystal.", keyframe: opening }),
    stillDirection: artistDirection([], "Synthetic accepted opening, for isolated engineering verification only."),
    motionPrompt: "The human stands beside the fixed floor crystal.", updatedAt: at, keyframeRunId: randomUUID(), ltxPackageId: "ltx25-i2v-two-stage", motionEngine: "ltx", method: "motion", seed: 489287655, width: 1920, height: 1088, fps: 24, durationSeconds: 5 };
  const following = { ...mkShot({ id: randomUUID(), index: 4, label: "TEST ONLY — subsequent guidance", keyframe: opening }),
    stillDirection: artistDirection([], "Synthetic following opening for read-only scope qualification only."),
    motionPrompt: "The light form guides the hand in the following shot.", updatedAt: at, keyframeRunId: randomUUID(),
    ltxPackageId: "ltx25-i2v-two-stage", motionEngine: "ltx", method: "motion", seed: 489287656, width: 1920, height: 1088, fps: 24, durationSeconds: 5 };
  const project = mkProject([shot, following], { id: projectId, name: "TEST ONLY — isolated Director motion-save qualification", kind: "music-video", treatment: "A synthetic human prepares to approach a fixed crystal; guidance follows.", updatedAt: at });
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const previousFields = { ...fields, action: { mode: "text", text: "The human crouches near the crystal. The view eases backward." }, camera: { mode: "text", text: "The view eases backward." } };
  const previous = await candidateOwner.issueLtxI2vPromptCandidate(projectId, shot.id, { fields: previousFields });
  assert.equal(previous.outcome, "issued");
  const previousMessage = await director.appendDirectorMessage(projectId, { role: "assistant", shotId: shot.id, shotLabel: shot.label, text: "TEST ONLY: review this unsaved synthetic proposal.", conversation: { kind: "reply", source: "planner", motionCandidate: previous.candidate } });
  const baseline = await store.getProjectReadOnly(projectId);
  const events = new Set();
  const send = (res, value, status = 200) => { res.writeHead(status, JSON_HEADERS); res.end(JSON.stringify(value)); };
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, serverBase ?? "http://fixture"), entry = { method: request.method, path: url.pathname };
      activity.requests.push(entry);
      if (url.pathname === "/fixture.js") { response.writeHead(200, { "content-type": "text/javascript" }); response.end(await fs.readFile(path.join(work, "fixture.js"))); return; }
      if (url.pathname === "/__fixture/project") { send(response, { project: await store.getProjectReadOnly(projectId) }); return; }
      if (url.pathname === "/api/trace/events") { response.writeHead(200, { "content-type": "text/event-stream" }); response.write('data: {"receipts":[]}\n\n'); events.add(response); response.on("close", () => events.delete(response)); return; }
      if (url.pathname.endsWith("/director/proposals")) { send(response, { proposals: [] }); return; }
      if (url.pathname === `/api/projects/${projectId}`) { send(response, { project: await store.getProjectReadOnly(projectId) }); return; }
      if (url.pathname === "/api/comfy/view") { response.writeHead(200, { "content-type": "image/png" }); response.end(png); return; }
      let handler, params;
      if (url.pathname === `/api/projects/${projectId}/director`) { handler = directorRoute[request.method]; params = { projectId }; }
      const match = /^\/api\/projects\/([^/]+)\/shots\/([^/]+)\/prompt-candidates\/([^/]+)\/accept$/.exec(url.pathname);
      if (match) { handler = acceptRoute[request.method]; params = { projectId: match[1], shotId: match[2], candidateId: match[3] }; }
      if (handler) {
        const chunks = []; for await (const chunk of request) chunks.push(chunk); const body = Buffer.concat(chunks).toString();
        if (body) entry.body = JSON.parse(body);
        const result = await handler(new Request(`${serverBase}${request.url}`, { method: request.method, headers: request.headers, ...(body ? { body } : {}) }), { params: Promise.resolve(params) });
        const bytes = Buffer.from(await result.arrayBuffer()); entry.status = result.status; entry.response = JSON.parse(bytes.toString());
        response.writeHead(result.status, Object.fromEntries(result.headers)); response.end(bytes); return;
      }
      if (url.pathname.startsWith("/api/")) { send(response, { error: "Unavailable in isolated fixture" }, 404); return; }
      response.writeHead(200, { "content-type": "text/html" }); response.end('<!doctype html><html><head><title>TEST ONLY — Director motion save</title></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
    } catch (error) { send(response, { error: String(error) }, 500); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); serverBase = `http://127.0.0.1:${server.address().port}`;
  await fs.writeFile(path.join(webdriver, "fixture-target.json"), JSON.stringify({ serverBase, projectId }));
  t.after(() => { for (const client of events) client.destroy(); server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  await browserBundle(work);
  const session = await driver(webdriver, "/session", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { binary: process.env.ZB_BROWSER_FIREFOX_BINARY ?? "/snap/firefox/9035/usr/lib/firefox/firefox", args: ["-headless", "--width=1920", "--height=1080", "-no-remote"], prefs: { "layers.acceleration.disabled": true, "gfx.webrender.software": true, "webgl.disabled": true } } } } });
  const sessionId = session.sessionId, wd = (suffix, body, method) => driver(webdriver, `/session/${sessionId}${suffix}`, body, method);
  const js = (script, args = []) => wd("/execute/sync", { script, args });
  t.after(async () => { try { await fs.writeFile(path.join(evidence, "terminal-browser.json"), JSON.stringify(await js("return {text:document.body?.innerText,errors:window.fixtureErrors??[]}"), null, 2)); await fs.writeFile(path.join(evidence, "terminal-browser.png"), Buffer.from(await wd("/screenshot"), "base64")); await fs.writeFile(path.join(evidence, "terminal-activity.json"), JSON.stringify(activity, null, 2)); } finally { await driver(webdriver, `/session/${sessionId}`, undefined, "DELETE"); } });
  await wd("/timeouts", { script: 30_000, pageLoad: 30_000, implicit: 0 }); await wd("/window/rect", { width: 1920, height: 1080 });
  await wd("/url", { url: `${serverBase}/projects/${projectId}` });
  await until(() => js("return !!document.querySelector('[aria-label=\"Director message composer\"] textarea')"), Boolean);
  const dimensions = await js("return {width:innerWidth,height:innerHeight,outerWidth,outerHeight}");
  await wd("/window/rect", { width: dimensions.outerWidth + 1920 - dimensions.width, height: dimensions.outerHeight + 1080 - dimensions.height });
  assert.deepEqual(await js("return {width:innerWidth,height:innerHeight}"), { width: 1920, height: 1080 });
  const snapshot = async () => (await nativeFetch(`${serverBase}/api/projects/${projectId}/director`)).json();
  const capture = async name => { const dom = await js("return {text:document.querySelector('#director')?.innerText,errors:window.fixtureErrors??[]}"); await fs.writeFile(path.join(evidence, `${name}.json`), JSON.stringify({ dom, snapshot: await snapshot() }, null, 2)); await fs.writeFile(path.join(evidence, `${name}.png`), Buffer.from(await wd("/screenshot"), "base64")); return dom; };
  const sendText = async text => { await js("const e=document.querySelector('[aria-label=\"Director message composer\"] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,arguments[0]);e.dispatchEvent(new Event('input',{bubbles:true}));", [text]); const button = await until(() => js("return [...document.querySelectorAll('[aria-label=\"Director message composer\"] button')].find(b=>b.textContent.trim()==='Send'&&!b.disabled)"), Boolean); await wd(`/element/${button['element-6066-11e4-a52e-4f735466cecf']}/click`, {}); };
  const typed = async text => { const from = activity.requests.length; await sendText(text); return until(() => activity.requests.slice(from).find(row => row.body?.text === text && row.response), Boolean); };
  await until(() => js("return document.querySelector('#director')?.innerText??''"), value => value.includes(previous.candidate.motionPrompt));
  await capture("01-historical-synthetic-candidate");
  const correction = "Please fix that. The human should lower into a balanced crouch while extending one hand toward the crystal, stopping visibly short. Keep the light form to the right of the crystal and separate from it and the floor. The crystal stays fixed in the fractured floor. Preserve continuity with Shot 4; only Shot 4 guides the hand. State viewpoint and framing once. Return one new draft for review; do not save, accept or render.";
  await sendText(correction);
  await until(snapshot, value => value.state.execution?.planningJobId);
  await capture("02-governed-planning-in-progress");
  await wd("/refresh", {}); releasePlanner();
  const revised = await until(snapshot, value => value.state.execution?.phase === "complete" && value.messages.some(row => row.conversation?.motionCandidate?.id !== previous.candidate.id && row.conversation?.motionCandidate));
  const message = revised.messages.filter(row => row.conversation?.motionCandidate && row.conversation.motionCandidate.id !== previous.candidate.id).at(-1), candidate = message.conversation.motionCandidate;
  assert.deepEqual(candidate.sourceFields, fields); assert.equal(activity.plannerCalls, 1);
  assert.deepEqual(await store.getProjectReadOnly(projectId), baseline, "proposal and refresh cannot change the Shot");
  await until(() => js("return document.querySelector('#director')?.innerText??''"), value => value.includes(candidate.motionPrompt));
  const warning = await js("return [...document.querySelectorAll('[aria-label=\"Proposed motion instruction\"] [data-prompt-advisory=\"breathing\"]')].map(e=>e.textContent)");
  assert.ok(warning.some(text => text.includes("breathes") && text.includes("heavy, distracting breaths")), "the real Director proposal renders the existing Advanced breathing advisory");
  assert.match(await js("return document.querySelector('[aria-label=\"Proposed motion instruction\"]')?.innerText??''"), /does not guarantee static framing, travel amount or keeping the subject in frame/);
  assert.equal(candidate.motionPrompt.includes("He breathes."), true, "the advisory preserves the complete fixture-model instruction rather than repairing it");
  await capture("03-new-candidate-after-refresh");
  const approval = "Yes, save this exact motion proposal.";
  const savedRequest = await typed(approval);
  assert.ok(!savedRequest.response.error, JSON.stringify(savedRequest.response));
  assert.deepEqual(savedRequest.body.motionCandidate, { messageId: message.id, candidateId: candidate.id, candidateSha256: candidate.candidateSha256, shotId: shot.id }, "the real chat supplies exact candidate evidence; the artist need not type IDs");
  const savedProject = await until(() => store.getProjectReadOnly(projectId), value => value.shots.find(row => row.id === shot.id).promptAuthorship?.candidateId === candidate.id);
  const savedShot = savedProject.shots.find(row => row.id === shot.id);
  assert.equal(savedShot.motionPrompt, candidate.motionPrompt);
  assert.deepEqual(savedShot.keyframe, shot.keyframe); assert.equal(savedShot.keyframeRunId, shot.keyframeRunId); assert.equal(savedShot.seed, shot.seed); assert.deepEqual(savedShot.stillDirection, shot.stillDirection);
  assert.deepEqual(savedProject.shots.find(row => row.id === following.id), baseline.shots.find(row => row.id === following.id));
  assert.equal((await store.readStoredLtxI2vPromptCandidate(previous.candidate.id)).candidate.candidateSha256, previous.candidate.candidateSha256);
  assert.equal(activity.requests.filter(row => row.path.includes("/prompt-candidates/")).length, 0, "the qualification advances only through actual Director chat, not a manual Save HTTP call or card click");
  await capture("04-exact-chat-save");
  await wd("/refresh", {});
  await until(() => js("return document.querySelector('#director')?.innerText??''"), value => /motion instruction saved/i.test(value));
  const afterRefresh = await store.getProjectReadOnly(projectId); assert.deepEqual(afterRefresh, savedProject);
  // Replay the exact already-completed transport; this is recovery, not another artist decision.
  const replay = await wd("/execute/async", { script: "const done=arguments[arguments.length-1];window.fixtureCommand(arguments[0]).then(done,e=>done({error:String(e)}));", args: [savedRequest.body] });
  assert.equal(replay.replayed, true); assert.equal(replay.assistantMessage.id, savedRequest.response.assistantMessage.id);
  assert.deepEqual(await store.getProjectReadOnly(projectId), savedProject);
  const next = await typed("What happens next?");
  assert.ok(!next.response.error, JSON.stringify(next.response));
  assert.match(next.response.assistantMessage.text, /(?:motion|animation).*(?:review|qualif|authoriz)|(?:review|qualif|authoriz).*(?:motion|animation)/i);
  assert.ok(!/\b(?:rendered|generated|accepted)\s+(?:a|the|one|new)\s+(?:clip|video)\b/i.test(next.response.assistantMessage.text));
  await capture("05-saved-next-qualification-after-reconnect");
  const db = cockpitDb();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n, 0, "motion Save and next review did not admit work");
  const proposalRequest = await typed("Prepare a bounded motion test for Shot 3. Do not render yet.");
  assert.ok(!proposalRequest.response.error, JSON.stringify(proposalRequest.response));
  const proposalMessage = proposalRequest.response.assistantMessage;
  const proposal = proposalMessage.conversation.motionTestProposal;
  assert.equal(proposal.shotId, shot.id); assert.equal(proposal.maxNewRuns, 1);
  assert.equal(proposal.source.execution.rawPrompt, candidate.motionPrompt);
  assert.equal(proposal.source.execution.sourceKeyframeIdentity.sha256, digest(png));
  assert.equal(proposal.source.openingRunId, shot.keyframeRunId);
  assert.deepEqual([proposal.source.workflow.width, proposal.source.workflow.height, proposal.source.workflow.fps, proposal.source.workflow.requestedSeconds, proposal.source.workflow.encodedFrames, proposal.source.workflow.stage2Seed], [1920,1088,24,5,121,42]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n, 0, "preparing a proposal never creates a Run or allowance");
  assert.deepEqual(await store.getProjectReadOnly(projectId), savedProject);
  await capture("06-source-bound-test-proposal-before-authorization");
  const authorizationText = "Authorize one Run for this proposed test.";
  // Test-only focus state models selecting a different Shot in the real
  // workspace. It cannot perform a production operation or fabricate consent.
  await js("window.fixtureFocusShot(4)");
  await until(() => js("return document.querySelector('[aria-label=\"Director message composer\"]')?.innerText??''"), value => value.includes("@Shot 4"));
  const rejectedFrom = activity.requests.length;
  await sendText(authorizationText);
  const otherShot = await until(() => activity.requests.slice(rejectedFrom).find(row => row.method === "POST" && row.body?.text && row.response), Boolean);
  assert.equal(otherShot.body.shotId, following.id);
  assert.equal(otherShot.body.motionTest, undefined, "the UI cannot silently carry the old Shot 3 proposal while showing Shot 4");
  assert.ok(otherShot.response.error || /review|proposal|another|exact|select/i.test(otherShot.response.assistantMessage?.text ?? ""));
  assert.equal(activity.admittedMotionInputs.length, 0); assert.equal(activity.boundedWorkerStarts, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n, 0);
  assert.equal((await snapshot()).state.retrieval.budgets.filter(row => row.scope === "production-clips").length, 0, "wrong-focus assent creates neither Run nor grant");
  await capture("06b-other-shot-focus-cannot-authorize-old-proposal");
  await wd("/refresh", {});
  await until(() => js("return document.querySelector('[aria-label=\"Director message composer\"]')?.innerText??''"), value => value.includes("@Shot 4"));
  assert.equal(await js("return new URLSearchParams(location.search).get('shot')"), following.id, "refresh retains the actual selected Shot");
  await js("window.fixtureFocusShot(3)");
  await until(() => js("return document.querySelector('[aria-label=\"Director message composer\"]')?.innerText??''"), value => value.includes("@Shot 3"));
  const authorization = await typed(authorizationText);
  assert.ok(!authorization.response.error, JSON.stringify(authorization.response));
  assert.deepEqual(authorization.body.motionTest, { messageId: proposalMessage.id, proposalSha: proposal.proposalSha, shotId: shot.id }, "the chat supplies the exact displayed source and one-Run proposal");
  const runId = authorization.response.operation.runId;
  const { getJob } = await import("@/lib/projects/gpu-job-store");
  const { readGenerationReceipt } = await import("@/lib/receipts/read");
  const budgets = await import("@/lib/director/execution-budget");
  const admitted = getJob(runId), source = admitted.payload.referenceSnapshot;
  assert.equal(admitted.status, "queued"); assert.equal(admitted.stage, "clip");
  assert.equal(source.rawPrompt, candidate.motionPrompt); assert.deepEqual(source.sourceKeyframe, shot.keyframe);
  assert.equal(source.sourceKeyframeIdentity.sha256, digest(png));
  assert.equal(readGenerationReceipt(runId).status, "available", "the real canonical admission owner wrote its normal Run receipt");
  assert.equal(activity.admittedMotionInputs.length, 1); assert.equal(activity.boundedWorkerStarts, 1);
  const grant = () => budgets.readDirectorProductionClipAuthorizations(projectId)[0];
  assert.deepEqual([grant().maxNewRuns, grant().usedRuns, grant().remainingNewRuns], [1,1,0]);
  assert.equal(grant().reservations[0].runId, runId);
  await capture("07-one-run-admitted-worker-disabled");
  await wd("/refresh", {});
  await until(snapshot, value => value.state.retrieval?.budgets.some(row => row.scope === "production-clips" && row.usedRuns === 1));
  const authorizationReplay = await wd("/execute/async", { script: "const done=arguments[arguments.length-1];window.fixtureCommand(arguments[0]).then(done,e=>done({error:String(e)}));", args: [authorization.body] });
  assert.equal(authorizationReplay.replayed, true); assert.equal(authorizationReplay.operation.runId, runId);
  assert.equal(authorizationReplay.assistantMessage.id, authorization.response.assistantMessage.id);
  assert.equal(activity.admittedMotionInputs.length, 1); assert.equal(activity.boundedWorkerStarts, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n, 1);
  assert.equal(grant().usedRuns, 1); assert.equal(grant().remainingNewRuns, 0);
  const current = await store.getProjectReadOnly(projectId), currentShot = current.shots.find(row => row.id === shot.id);
  assert.equal(currentShot.motionPrompt, savedShot.motionPrompt); assert.deepEqual(currentShot.keyframe, savedShot.keyframe);
  assert.deepEqual(currentShot.stillDirection, savedShot.stillDirection); assert.equal(currentShot.seed, savedShot.seed);
  assert.deepEqual(current.shots.find(row => row.id === following.id), savedProject.shots.find(row => row.id === following.id));
  assert.equal(currentShot.clip ?? null, null, "no worker produced a video");
  await capture("08-exact-run-budget-after-refresh-and-replay");
  assert.equal(activity.plannerCalls, 1); assert.equal(activity.chatCalls, 0, "the next-action and motion proposal use records, not another model campaign");
  assert.deepEqual(activity.forbidden, []); assert.deepEqual(await js("return window.fixtureErrors??[]"), []);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM telemetry_preferences").get().n, 0);
  const jobs = db.prepare("SELECT id,status,stage,attempts FROM planning_jobs").all(); assert.equal(jobs.length, 1); assert.equal(jobs[0].status, "done");
  const room = readRoomPass(projectId, revised.state.execution.roomPassId); assert.equal(room.length, 1); assert.equal(room[0].model, MODEL);
  // Explicitly naming a different Shot is resolved by the real composer before
  // POST, then the workspace focus follows it. The server never rewrites a
  // frozen Shot 3 request into Shot 4 and this proposal admits no second Run.
  const namedFourth = await typed("Prepare a bounded motion test for Shot 4. Do not render yet.");
  assert.ok(!namedFourth.response.error, JSON.stringify(namedFourth.response));
  assert.equal(namedFourth.body.shotId, following.id);
  assert.equal(namedFourth.body.motionTest, undefined, "the composer did not carry Shot 3's proposal into a Shot 4 request");
  const fourthProposal = namedFourth.response.assistantMessage.conversation.motionTestProposal;
  assert.equal(fourthProposal.shotId, following.id);
  assert.equal(fourthProposal.source.execution.rawPrompt, following.motionPrompt);
  assert.equal(fourthProposal.source.openingRunId, following.keyframeRunId);
  await until(() => js("return {text:document.querySelector('[aria-label=\"Director message composer\"]')?.innerText??'',shot:new URLSearchParams(location.search).get('shot'),selected:document.querySelector('[data-fixture-selected-shot]')?.textContent??'',source:document.querySelector('[data-fixture-opening]')?.getAttribute('data-shot-id')}"),
    value => value.text.includes("@Shot 4") && value.shot === following.id && value.selected === following.label && value.source === following.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n, 1);
  assert.equal(budgets.readDirectorProductionClipAuthorizations(projectId).length, 1);
  assert.equal(activity.admittedMotionInputs.length, 1); assert.equal(activity.boundedWorkerStarts, 1);
  assert.equal(activity.plannerCalls, 1); assert.equal(activity.chatCalls, 0);
  assert.deepEqual((await store.getProjectReadOnly(projectId)).shots.find(row => row.id === following.id), savedProject.shots.find(row => row.id === following.id));
  await capture("09-explicit-fourth-shot-proposal-updates-visible-focus-without-work");
  const finalSnapshot = await snapshot();
  assert.equal(finalSnapshot.messages.filter(row => row.text === approval).length, 1);
  await fs.writeFile(path.join(evidence, "result.json"), JSON.stringify({ passed: true, scope: "Real Director chat, canonical planning/candidate/save and one bounded synthetic Run admission with normal receipt and budget. Synthetic test assets and fixture model; worker start disabled, no real model or GPU execution, no production artist verdicts.", projectId, previousCandidateId: previous.candidate.id, candidateId: candidate.id, candidateSha256: candidate.candidateSha256, sourceImageSha256: digest(png), exactMotion: candidate.motionPrompt, savedMotion: savedShot.motionPrompt, acceptanceProof: promptCandidateAcceptanceInput(candidate), revisionOf: previousMessage.id, motionTest: { proposal, runId, authorization: grant(), receiptAvailable: true, workerDisabled: true, wrongFocusRefused: true, explicitOtherShotProposal: { shotId: fourthProposal.shotId, proposalSha: fourthProposal.proposalSha, visibleFocusUpdated: true, noAdditionalRunOrGrant: true } }, syntheticAdmittedRuns: 1, jobs, activity, realModelCalls: 0, realGpuRuns: 0, productionArtistVerdicts: 0, viewport: { width: 1920, height: 1080 } }, null, 2));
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
  await fs.writeFile(navigation, "export const useRouter=()=>({push:url=>location.assign(url),replace:url=>history.replaceState(history.state,'',url),refresh:()=>location.reload(),prefetch(){}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);");
  await fs.writeFile(entry, `import React from "react";import{createRoot}from "react-dom/client";
import{DirectorChat}from ${JSON.stringify(path.join(root, "components/director-chat.tsx"))};import{postDirectorConversation,viewUrl}from ${JSON.stringify(path.join(root, "lib/api-client.ts"))};
window.fixtureErrors=[];addEventListener('error',e=>window.fixtureErrors.push(String(e.error??e.message)));addEventListener('unhandledrejection',e=>window.fixtureErrors.push(String(e.reason)));
const{project}=await(await fetch('/__fixture/project')).json();window.fixtureCommand=body=>postDirectorConversation(project.id,body);
document.head.insertAdjacentHTML('beforeend','<style>body{margin:0;background:#080c23;color:#e8eaff;font:14px Arial}main{display:grid;grid-template-columns:1fr 640px;gap:20px;padding:24px;height:100vh;box-sizing:border-box}#director{min-height:0;display:flex;flex-direction:column;overflow:hidden;border:1px solid #344878;padding:12px}#director>div{min-height:0}button,textarea{font:inherit}button{cursor:pointer;padding:6px;background:#25487a;color:white;border:1px solid #5784b5;border-radius:6px}textarea{width:90%;min-height:52px;background:#141c43;color:white}img{max-width:100%;height:100px}details{margin:8px}a{color:#41d9ef}.overflow-y-auto{overflow-y:auto}.grid{display:grid}.grid-cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}.gap-2{gap:8px}.min-h-0{min-height:0}.flex-1{flex:1}.shrink-0{flex-shrink:0}.flex-col{flex-direction:column}.flex{display:flex}</style>');
function Fixture(){
 const[current,setProject]=React.useState(project);
 const[focusId,setFocusId]=React.useState(()=>project.shots.find(s=>s.id===new URLSearchParams(location.search).get('shot'))?.id??project.shots[0].id);
 function selectShot(id){if(!current.shots.some(s=>s.id===id))throw new Error('Unknown fixture Shot');setFocusId(id);const query=new URLSearchParams(location.search);query.set('shot',id);history.replaceState(history.state,'',location.pathname+'?'+query);}
 window.fixtureFocusShot=index=>selectShot(current.shots.find(s=>s.index===index).id);
 const selected=current.shots.find(s=>s.id===focusId)??null;
 return React.createElement('main',null,React.createElement('section',null,React.createElement('h1',null,'TEST ONLY — isolated Director motion-save fixture'),React.createElement('p',null,'Synthetic test images and a fixture planner. No production project, GPU execution or artist verdict.'),React.createElement('p',null,current.name),React.createElement('p',{'data-fixture-selected-shot':true},selected?.label),selected?.keyframe&&React.createElement('img',{'data-fixture-opening':true,'data-shot-id':selected.id,src:viewUrl(selected.keyframe),alt:'Selected synthetic opening'})),React.createElement('aside',{id:'director'},React.createElement(DirectorChat,{project:current,selectedShot:selected,onSelectShot:selectShot,onClearSelection(){},onProjectUpdated:setProject,onBeforeSend(){throw new Error("Motion conversation must not use the legacy button-card acceptance interceptor.")}})));
}createRoot(document.getElementById('root')).render(React.createElement(Fixture));`);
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
