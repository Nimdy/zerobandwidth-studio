import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

mock.module("react-dom", { namedExports: { createPortal: children => children } });
const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const stamp = "2026-10-22T12:00:00.000Z";
function reading(projectId = "quality-ui-project", status = "complete") {
  const report = {
    schema: "director-quality-review-v1", projectId, requestId: "quality-ui-request", scope: "movie", sourceSha: "a".repeat(64), status: "inconclusive", startedAt: stamp, completedAt: stamp,
    requirements: [{ id: "required-cuff", sourceId: "source-motion", quote: "The cuff remains attached to her jacket.", feature: "Attached jacket cuff", category: "wardrobe", shotIds: ["quality-shot-2"] }],
    findings: [{ id: "finding-cuff", projectId, shotIds: ["quality-shot-2"], runIds: ["quality-run-2"], requirementIds: ["required-cuff"], classification: "rendering-defect", observed: "A separate tan patch covers the joint while the blue sleeve remains visible.", confidence: "high", evidenceFrameIds: ["observed-frame"], limitations: ["Motion blur prevents a stronger attachment claim."], correction: { kind: "motion", proposalOnly: true, text: "Prepare a clearer sleeve-brushing action for review; do not rerender yet." } },
      { id: "finding-coverage", projectId, shotIds: [], runIds: [], requirementIds: [], classification: "authored-coverage-gap", observed: "The final planned shot never shows the light reaching water.", confidence: "high", evidenceFrameIds: [], limitations: ["The existing room view does not establish the exterior."], correction: { kind: "board", proposalOnly: true, text: "Propose an exterior payoff before requesting generation." } },
      { id: "finding-face", projectId, shotIds: ["quality-shot-2"], runIds: ["quality-run-2"], requirementIds: [], classification: "inconclusive", observed: "The face turns away from the source view.", confidence: "low", evidenceFrameIds: ["observed-frame"], limitations: ["Head rotation confounds face similarity; it does not prove changed identity."], correction: { kind: "better-evidence", proposalOnly: true, text: "Inspect a comparable face view before judging identity." } }],
    frames: [{ id: "observed-frame", projectId, shotId: "quality-shot-2", runId: "quality-run-2", artifactSha256: "b".repeat(64), sourceFrame: 12, sourceSeconds: 0.5, movieSeconds: 5, ref: ref("decoded-current-frame.png"), sha256: "c".repeat(64), byteLength: 1000, width: 1920, height: 1088, purpose: "sample" }],
    shots: [{ shotId: "quality-shot-2", number: 2, label: "Repair and entry", runId: "quality-run-2", clip: ref("current-take.mp4"), artifactSha256: "b".repeat(64), byteLength: 10000, fps: 24, totalFrames: 217, inFrame: 0, outFrame: 217, movieStartSeconds: 4.5, retainedSeconds: 217 / 24, sourceIds: ["source-motion"], existingMeasurements: null }],
    sources: [{ id: "source-motion", kind: "motion", sourcePath: "shots[1].motionPrompt", text: "The cuff remains attached to her jacket.", sha256: "d".repeat(64), shotId: "quality-shot-2", runId: "quality-run-2" }, { id: "approved-person", kind: "reference", sourcePath: "cast.selectedSource", text: "", sha256: "e".repeat(64), shotId: "quality-shot-2", runId: null, ref: ref("approved-source.png") }],
    passes: [{ id: "quality-pass", kind: "shot", shotIds: ["quality-shot-2"], status: "inconclusive", durationMs: 1250, model: "existing-local-vlm", inputSha256: "f".repeat(64), rawResponse: "The sampled frame does not establish the fingertip relationship.", error: null, omissions: ["No unseen interval was judged."] }],
    limitations: ["Human face measurements do not establish nonhuman morphology."], omissions: ["The unretained source tail was not judged as part of the movie."], artistAcceptance: "not-performed",
  };
  return { schema: "director-quality-reading-v1", requestId: report.requestId, projectId, sourceSha: report.sourceSha, scope: "movie", status, phase: status === "complete" ? "Evidence ready for review" : "Waiting for the existing shared reservation", requestedAt: stamp, completedAt: status === "complete" ? stamp : null, report: status === "complete" ? report : null, error: null, stale: false };
}
function globals(context) {
  const saved = new Map();
  for (const [name, value] of Object.entries({ EventSource: class { close() {} }, document: { body: {} }, localStorage: { getItem: () => null, setItem() {} } })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  context.after(() => { for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; } });
  context.mock.method(globalThis, "setInterval", () => 1); context.mock.method(globalThis, "clearInterval", () => {});
}

test("the shared quality card renders exact requirements, sampled frames/timecodes, limitations and proposal-only repairs", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review"), packet = reading();
  const tree = runtime.render(DirectorQualityReviewCard, { reading: packet });
  assert.equal(renderedNodes(tree, node => node.props["aria-label"] === "Director quality review").length, 1);
  assert.equal(renderedNodes(tree, node => node.props["aria-label"]?.startsWith("Quality finding ")).length, 3);
  for (const finding of renderedNodes(tree, node => node.props["aria-label"]?.startsWith("Quality finding "))) {
    assert.equal(finding.type, "details"); assert.notEqual(finding.props.open, true, "supporting evidence stays collapsed until the artist opens a finding");
  }
  assert.match(flat(tree), /Rendering defect.*high confidence/); assert.match(flat(tree), /Authored coverage gap/); assert.match(flat(tree), /Inconclusive.*low confidence/);
  assert.ok(flat(tree).includes(packet.report.requirements[0].quote)); assert.match(flat(tree), /Movie 00:05\.000.*Shot local 00:00\.500.*source frame 12/);
  assert.ok(flat(tree).includes("quality-run-2")); assert.ok(flat(tree).includes("b".repeat(64))); assert.ok(flat(tree).includes("c".repeat(64)));
  assert.match(flat(tree), /Head rotation confounds face similarity/); assert.match(flat(tree), /Human face measurements do not establish nonhuman morphology/);
  assert.match(flat(tree), /unretained source tail was not judged/); assert.match(flat(tree), /No unseen interval was judged/);
  assert.ok(flat(tree).includes(packet.report.passes[0].rawResponse));
  const images = renderedNodes(tree, node => node.type === "img"); assert.equal(images.length, 3, "two cited observations and the exact selected reference remain inspectable");
  assert.equal(new URL(images[0].props.src, "http://sandbox").searchParams.get("filename"), "decoded-current-frame.png");
  for (const image of images) {
    const link = renderedNodes(tree, node => node.type === "a" && renderedNodes(node, child => child === image).length > 0)[0];
    const shown = new URL(image.props.src, "http://sandbox").searchParams, opened = new URL(link.props.href, "http://sandbox").searchParams;
    assert.equal(shown.get("w"), "640", "an evidence frame or bound reference is shown at a card's width, not the 1920 px original");
    assert.deepEqual([opened.get("filename"), opened.get("w")], [shown.get("filename"), null], "its link opens the original frame");
  }
  assert.equal(renderedNodes(tree, node => node.type === "button" && /\b(?:accept|render|save (?:still|motion))\b/i.test(flat(node))).length, 0, "feedback controls cannot approve, save or render creative work");
  assert.match(flat(tree), /not artistic acceptance or quality qualification/);
  const stale = runtime.render(DirectorQualityReviewCard, { reading: { ...packet, stale: true } }); assert.match(flat(stale), /does not qualify the current movie/);
  const mismatched = runtime.render(DirectorQualityReviewCard, { reading: { ...packet, sourceSha: "0".repeat(64) } });
  assert.match(flat(mismatched), /does not match its recorded project sources/); assert.equal(renderedNodes(mismatched, node => node.type === "img").length, 0);
});

test("mounted ordinary movie review bypasses manual saves and updates the same chat evidence after refresh without another request", async context => {
  globals(context);
  const shot = mkShot({ id: "quality-shot-2", index: 2 }), project = mkProject([shot], { id: "quality-ui-project", kind: "music-video" });
  let current = { messages: [], question: null, summary: "Read the existing project.", state: { planningStages: [], artifacts: [], proofAuthorizations: [], proofs: [], error: null } };
  const requests = [], posts = []; let manualSaves = 0;
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const pathname = String(url).split("?")[0], method = init.method ?? "GET"; requests.push({ pathname, method });
    if (pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (pathname.endsWith("/director") && method === "GET") return Response.json(current);
    if (pathname.endsWith("/director") && method === "POST") {
      const body = JSON.parse(init.body); posts.push(body); const qualityReview = reading(project.id, "queued");
      const userMessage = { id: "quality-user", ts: stamp, role: "user", text: body.text, shotId: null, shotLabel: null, conversation: { kind: "reply", source: "agent" } };
      const assistantMessage = { id: "quality-ack", ts: stamp, role: "assistant", text: "The current-source review is queued.", shotId: null, shotLabel: null, conversation: { kind: "reply", source: "system", qualityReview } };
      current = { ...current, messages: [userMessage, assistantMessage], state: { ...current.state, qualityReview } };
      return Response.json({ project, userMessage, assistantMessage, conversation: current });
    }
    assert.equal(method, "GET", "no other mutation endpoint can be reached by review"); return Response.json({ project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: shot, onClearSelection() {}, onProjectUpdated() {}, onBeforeSend: async () => { manualSaves++; return true; } });
  async function until(check) { for (let tick = 0; tick < 100; tick++) { draw(); await runtime.flushEffects(); if (check(draw())) return; await new Promise(resolve => setImmediate(resolve)); } assert.fail(flat(draw())); }
  await until(tree => flat(tree).includes(current.summary));
  const text = "As the simulated filmmaker, Review my entire movie. What looks wrong, what doesn't match the original vision, and how would you fix it?";
  const composer = () => renderedNodes(draw(), node => node.props["aria-label"] === "Director message composer")[0];
  renderedNodes(composer(), node => node.type === "textarea")[0].props.onChange({ target: { value: text } });
  await clickRendered(renderedButton(composer(), "Send"));
  await until(tree => posts.length === 1 && flat(tree).includes("Waiting for the existing shared reservation"));
  assert.equal(posts[0].text, text, "a whole-film quality request cannot be rewritten as a selected-Shot command"); assert.equal(manualSaves, 0);
  current = { ...current, state: { ...current.state, qualityReview: reading(project.id) } };
  await clickRendered(renderedButton(draw(), "Refresh conversation"));
  await until(tree => flat(tree).includes("A separate tan patch covers the joint"));
  assert.equal(posts.length, 1, "refresh reads progress/results without queuing inference or a correction");
  assert.equal(renderedNodes(draw(), node => node.props["aria-label"] === "Director quality review").length, 1);
  current = { ...current, messages: [...current.messages, { id: "quality-terminal", ts: "2026-10-22T12:01:00.000Z", role: "assistant", shotId: null, shotLabel: null,
    text: "The evidence review is ready; no creative changes were made.", conversation: { kind: "reply", source: "system", qualityReview: reading(project.id) } }] };
  await clickRendered(renderedButton(draw(), "Refresh conversation"));
  await until(tree => flat(tree).includes("The evidence review is ready"));
  assert.equal(renderedNodes(draw(), node => node.props["aria-label"] === "Director quality review").length, 1, "terminal delivery keeps one evidence card for the request while preserving both immutable turns");
  assert.ok(renderedNodes(draw(), node => node.props["data-director-message-id"] === "quality-ack").length);
  assert.ok(renderedNodes(draw(), node => node.props["data-director-message-id"] === "quality-terminal").length);
  assert.equal(posts.length, 1);
  assert.ok(requests.every(row => row.method === "GET" || row.pathname === `/api/projects/${project.id}/director`));
});

test("the Operations Glass Box displays the same source-bound report through read-only overview polling", async context => {
  globals(context); const packet = reading(), requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET" });
    const parsed = new URL(String(url), "http://sandbox");
    if (parsed.pathname === `/api/projects/${packet.projectId}`) return Response.json({ project: mkProject([], { id: packet.projectId, kind: "visual" }) });
    if (parsed.pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (parsed.pathname === `/api/projects/${packet.projectId}/director`) return Response.json({ messages: [], question: null, summary: "Read the project conversation.", state: { planningStages: [], artifacts: [], proofAuthorizations: [], proofs: [], error: null } });
    assert.equal(parsed.pathname, "/api/director");
    const summary = parsed.searchParams.get("view") === "badge";
    return Response.json({ ledger: [], findings: [], pipeline: [], project: { id: packet.projectId, name: "Quality fixture" }, stats: { open: 0, blocks: 0, rewarded: 0, corrected: 0 }, evidenceEpoch: "fixture-epoch", review: { state: "not-run", completedAt: null }, brainOnline: true, qualityReview: summary ? null : packet });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, pathname: `/projects/${packet.projectId}`, clientModules: ["@/components/director/director-badge", "@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorBadge } = await runtime.load("@/components/director/director-badge"), draw = () => runtime.render(DirectorBadge, {});
  draw(); await runtime.flushEffects(); draw();
  assert.ok(requests.every(row => new URL(row.url, "http://sandbox").searchParams.get("view") === "badge"), "closed header reads only the lightweight projection");
  const badge = renderedNodes(draw(), node => node.type === "button" && node.props.title?.includes("full glass box"))[0];
  await clickRendered(badge); await clickRendered(renderedNodes(draw(), node => node.type === "button" && node.props.title === badge.props.title)[0]);
  for (let tick = 0; tick < 10 && !renderedNodes(draw(), node => node.props["aria-label"] === "Director quality review").length; tick++) { draw(); await runtime.flushEffects(); await new Promise(resolve => setImmediate(resolve)); }
  const tree = draw(), card = renderedNodes(tree, node => node.props["aria-label"] === "Director quality review")[0];
  assert.ok(card, "the actual shared evidence leaf is mounted in the existing Glass Box");
  assert.match(flat(card), /A separate tan patch covers the joint/); assert.match(flat(card), /Movie 00:05\.000/);
  assert.ok(flat(card).includes(packet.sourceSha)); assert.ok(flat(card).includes("quality-run-2"));
  const advisor = renderedNodes(tree, node => node.type === "span" && node.props.title?.startsWith("The legacy flight-check advisor"))[0];
  assert.ok(advisor, "the advisor badge describes the legacy flight check, rather than denying the project Director's working actions");
  assert.match(flat(advisor), /FLIGHT CHECK.*ADVISOR ONLY/);
  assert.match(advisor.props.title, /project Director conversation handles explicit reviewed production actions/);
  assert.match(flat(tree), /This flight check advises\. The project Director conversation handles your reviewed production actions/);
  assert.ok(requests.length > 0); assert.ok(requests.every(row => row.method === "GET"), "opening the Glass Box cannot run or mutate QA");
  assert.ok(requests.some(row => { const url = new URL(row.url, "http://sandbox"); return url.pathname === "/api/director" && url.searchParams.get("view") === null; }), "opening the Glass Box reads the unchanged complete historical view");
});

test("closed Director badge polls only its summary while opening reads full detail and late full replies cannot overwrite closed state", async context => {
  globals(context);
  const timers = new Map(); let serial = 0, releaseFull, fullReads = 0;
  context.mock.method(globalThis, "setInterval", (fn, ms) => { const id = ++serial; timers.set(id, { fn, ms }); return id; });
  context.mock.method(globalThis, "clearInterval", id => timers.delete(id));
  const requests = [], overview = title => ({ ledger: [], findings: [{ id: title, kind: "finding", severity: "block", projectId: "badge-project", title, thought: title, evidence: [], status: "open", where: "system", createdAt: stamp, updatedAt: stamp }], pipeline: [], project: { id: "badge-project", name: "Badge project" }, stats: { open: 1, blocks: 1, rewarded: 0, corrected: 0 }, evidenceEpoch: "fixture", review: { state: "complete", completedAt: stamp }, brainOnline: true, qualityReview: null });
  context.mock.method(globalThis, "fetch", async url => {
    const parsed = new URL(String(url), "http://sandbox"); requests.push(parsed);
    assert.equal(parsed.pathname, "/api/director"); assert.equal(parsed.searchParams.get("projectId"), "badge-project");
    if (parsed.searchParams.get("view") === "badge") return Response.json(overview("Current active warning"));
    if (++fullReads === 1) return new Promise(resolve => { releaseFull = () => resolve(Response.json(overview("Late obsolete full detail"))); });
    return Response.json(overview("Current complete detail"));
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, pathname: "/projects/badge-project", clientModules: ["@/components/director/director-badge"] });
  context.after(() => { releaseFull?.(); runtime.dispose(); });
  const { DirectorBadge } = await runtime.load("@/components/director/director-badge"), draw = () => runtime.render(DirectorBadge, {});
  async function settle() { for (let i = 0; i < 5; i++) { draw(); await runtime.flushEffects(); await new Promise(resolve => setImmediate(resolve)); } return draw(); }
  const badge = () => renderedNodes(draw(), node => node.type === "button" && node.props.title?.includes("full glass box"))[0];
  await settle(); for (const timer of [...timers.values()].filter(row => row.ms === 10_000)) await timer.fn(); await settle();
  assert.equal(requests.length, 2); assert.ok(requests.every(row => row.searchParams.get("view") === "badge"));
  await clickRendered(badge()); await settle(); assert.equal(fullReads, 1); assert.match(flat(draw()), /Current active warning/);
  await clickRendered(renderedButton(draw(), "✕")); await settle();
  releaseFull(); await settle();
  await clickRendered(badge());
  assert.doesNotMatch(flat(draw()), /Late obsolete full detail/, "a response for the previous detail scope must be ignored");
  await settle(); assert.match(flat(draw()), /Current complete detail/);
  assert.equal(fullReads, 2);
});

test("the chat shows a poll's saved reviews as the exact reading's cards and never renders a review's name as a review", async context => {
  globals(context);
  const ticks = [];
  context.mock.method(globalThis, "setInterval", (fn, ms) => { if (ms === 5_000) ticks.push(fn); return ticks.length + 100; });
  const { omitSavedQualityReport } = await import("@/lib/director/media-evidence-carry");
  // Its own project: the hook's store is per project, and an earlier test's turns must not join this conversation.
  const shot = mkShot({ id: "quality-shot-2", index: 2 }), project = mkProject([shot], { id: "quality-poll-project", kind: "music-video" });
  const turn = (completedAt = stamp) => { const saved = reading(project.id); return { id: "quality-saved", ts: stamp, role: "assistant", shotId: null, shotLabel: null,
    text: "The saved evidence review is ready.", conversation: { kind: "reply", source: "system", qualityReview: { ...saved, report: { ...saved.report, completedAt } } } }; };
  const retrieval = { projectId: project.id, observedAt: stamp, sourceSha: "9".repeat(64), evidenceKey: "k1", shots: [] };
  const state = { planningStages: [], artifacts: [], proofAuthorizations: [], proofs: [], error: null };
  let named = turn(), exactSummary = "Exact reading.";
  const queries = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const parsed = new URL(String(url), "http://sandbox");
    if (parsed.pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    assert.equal(init.method ?? "GET", "GET"); assert.equal(parsed.pathname, `/api/projects/${project.id}/director`);
    queries.push(parsed.search);
    return Response.json(parsed.search
      ? { messages: [omitSavedQualityReport(named)], question: null, summary: "Polled reading.", state: { ...state, retrieval: { ...retrieval, mediaEvidence: "omitted" } } }
      : { messages: [turn()], question: null, summary: exactSummary, state: { ...state, retrieval } });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: shot, onClearSelection() {}, onProjectUpdated() {} });
  async function until(check) { for (let tick = 0; tick < 100; tick++) { draw(); await runtime.flushEffects(); if (check(draw())) return; await new Promise(resolve => setImmediate(resolve)); } assert.fail(flat(draw())); }
  const cards = () => renderedNodes(draw(), node => node.props["aria-label"] === "Director quality review");
  await until(tree => flat(tree).includes("Exact reading."));
  assert.equal(cards().length, 1); assert.match(flat(cards()[0]), /A separate tan patch covers the joint/);
  for (const poll of ticks) await poll();
  await until(tree => flat(tree).includes("Polled reading."));
  assert.equal(cards().length, 1, "the saved review is still one card");
  assert.match(flat(cards()[0]), /A separate tan patch covers the joint/, "with the exact reading's report: findings, sources and passes");
  assert.ok(flat(cards()[0]).includes(reading(project.id).report.passes[0].rawResponse));
  // A poll naming a report the exact reading does not hold is never drawn; the exact reading follows.
  named = turn("2026-10-22T12:09:00.000Z"); exactSummary = "Exact reading again.";
  for (const poll of ticks) await poll();
  await until(tree => flat(tree).includes("Exact reading again."));
  assert.deepEqual(queries, ["", "?mediaEvidence=omit", "?mediaEvidence=omit", ""]);
  assert.equal(cards().length, 1);
});

test("a review the picture reader stopped leads with that, points to System, and offers no feedback on it", async context => {
  // Four Seasons take 6, 2026-11-22: the card said "Inconclusive" and "No grounded finding was recorded"; the reason was
  // only inside the collapsed pass details.
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review"), base = reading();
  const stopped = { reason: "reader-unreachable", atPass: 2, passId: "requirements-2", plannedPasses: 26, notRun: 24, error: "fetch failed" };
  const report = { ...base.report, status: "failed", findings: [], frames: [], stopped,
    omissions: ["The picture reader stopped answering at pass 2 of 26 (requirements-2: fetch failed). The remaining 24 passes were not run. Nothing was retried. Start the VLM on the System page, then ask for the review again."] };
  const tree = runtime.render(DirectorQualityReviewCard, { reading: { ...base, status: "failed", phase: "Stopped: the picture reader was not answering; no creative changes", report } });
  const card = renderedNodes(tree, node => node.props["aria-label"] === "Director quality review")[0];
  const headline = renderedNodes(card, node => node.props.role === "alert")[0];
  const words = node => flat(node).replace(/\s+([,.:])/g, "$1"); // the harness joins sibling text with a space
  assert.ok(headline, "the stop is the headline, announced");
  assert.equal(words(headline), "The picture reader stopped answering at pass 2 of 26, so the review stopped there and 24 passes were not run. It is not a verdict on the movie. Start the VLM on System, then ask the Director to review the movie again. Error at requirements-2: fetch failed");
  assert.equal(renderedNodes(headline, node => node.type === "a" && node.props.href === "/system").length, 1, "System is a link to the page with the VLM's Start button");
  assert.doesNotMatch(flat(card), /No grounded finding was recorded|Story coverage only/, "nothing reads as a review that looked at the movie");
  assert.equal(renderedNodes(card, node => node.type === "form").length, 0, "feedback is not taken on a stopped review");
  const started = runtime.render(DirectorQualityReviewCard, { reading: { ...base, status: "failed", report: { ...report, stopped: { ...stopped, reason: "reader-not-started", atPass: 1, passId: "requirements-1", notRun: 26, error: "it is not installed on this machine" } } } });
  assert.match(words(renderedNodes(started, node => node.props.role === "alert")[0]), /^The picture reader could not be started, so the review stopped before pass 1 of 26 and 26 passes were not run\..*Why it could not be started: it is not installed on this machine$/);
  const ordinary = runtime.render(DirectorQualityReviewCard, { reading: base });
  assert.equal(renderedNodes(ordinary, node => node.props.role === "alert").length, 0, "a review that ran its plan has no stop headline");
  assert.ok(renderedNodes(ordinary, node => node.type === "form").length > 0);
});

test("a review with a part it could not read leads with that, and a plan finding never reads as seen footage", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review"), base = reading();
  const passes = [...base.report.passes, { ...base.report.passes[0], id: "authored-coverage-2", kind: "coverage", status: "failed", rawResponse: null, error: "The operation was aborted due to timeout" }];
  const join = { ...base.report.findings[2], id: "plan-join", runIds: [], evidenceFrameIds: [], observed: "The gate is open, then shut." };
  const card = runtime.render(DirectorQualityReviewCard, { reading: { ...base, status: "inconclusive", report: { ...base.report, passes, findings: [join] } } });
  const alert = renderedNodes(card, node => node.props.role === "alert")[0];
  assert.match(flat(alert), /^This review is incomplete\. Not reviewed: the planned words of Shot 2\. It is not a verdict on the movie\./);
  assert.match(flat(alert), /aborted due to timeout/);
  assert.match(flat(card), /compares authored story coverage; it is not a claim about an unseen rendered action/);
});

test("an incomplete review says what is missing and is finished with one press; a running one can be stopped", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard, QUALITY_FINDINGS_SHOWN } = await runtime.load("@/components/director/quality-review"), base = reading();
  let presses = 0;
  const onFinish = () => { presses++; }, draw = (value, props = { onFinish }) => runtime.render(DirectorQualityReviewCard, { reading: value, ...props });
  const has = (tree, label) => renderedNodes(tree, node => node.type === "button" && flat(node) === label).length > 0;
  const missing = row => ({ ...base, status: "inconclusive", report: { ...base.report, passes: [], notReviewed: [{ area: "footage", what: "the footage of Shots 13 to 40", reason: "Its frames could not be read.", ...row }] } });
  const incomplete = draw(missing({}));
  assert.match(flat(incomplete), /Not reviewed: the footage of Shots 13 to 40\./); assert.match(flat(incomplete), /Asking again reads only those parts; what was already reviewed is kept\./);
  await clickRendered(renderedButton(incomplete, "Finish this review")); assert.equal(presses, 1);
  assert.match(flat(draw(missing({}), {})), /Ask the Director to review the movie again to finish it/, "where no conversation can send it");
  const never = draw(missing({ retry: false }));
  assert.equal(has(never, "Finish this review"), false, "a press that could change nothing is not offered"); assert.match(flat(never), /the film itself would have to change first/);
  assert.equal(has(draw({ ...missing({}), stale: true }), "Finish this review"), false, "an earlier movie's review is never continued");
  assert.equal(has(draw({ ...base, report: { ...base.report, passes: [] } }), "Finish this review"), false, "a complete review has nothing to finish");
  const stopped = draw({ ...missing({}), status: "failed", report: { ...missing({}).report, stopped: { reason: "cancelled", atPass: 5, passId: "shot-2", plannedPasses: 96, notRun: 92, error: "You stopped it." } } });
  assert.match(flat(renderedNodes(stopped, node => node.props.role === "alert")[0]), /^You stopped this review before pass 5 of 96 and 92 passes were not run\. It is not a verdict on the movie\.$/);
  assert.ok(has(stopped, "Finish this review")); assert.match(flat(stopped), /What was not reviewed, and why/); assert.doesNotMatch(flat(stopped), /Start the VLM/);

  const posts = [];
  context.mock.method(globalThis, "fetch", async (url, init) => { posts.push([String(url), JSON.parse(init.body)]); return Response.json({ killed: true }); });
  const running = { ...base, status: "running", report: null, completedAt: null, phase: "Looking at Shot 13; the movie has 40 Shots" };
  assert.match(flat(draw(running)), /Looking at Shot 13; the movie has 40 Shots/);
  await clickRendered(renderedButton(draw(running), "Stop this review"));
  assert.deepEqual(posts, [["/api/queue", { action: "kill", jobId: `quality-review:${base.projectId}:${base.requestId}` }]]);
  assert.match(flat(draw(running)), /Stopping after the part it is reading now/); assert.equal(has(draw(running), "Stop this review"), false);

  const many = { ...base, report: { ...base.report, findings: Array.from({ length: 60 }, (_, index) => ({ ...base.report.findings[0], id: `finding-${index}` })) } };
  const listed = () => renderedNodes(draw(many), node => node.props["aria-label"]?.startsWith("Quality finding ")).length;
  assert.equal(listed(), QUALITY_FINDINGS_SHOWN, "a long movie's findings are listed a screenful at a time");
  await clickRendered(renderedButton(draw(many), `Show ${QUALITY_FINDINGS_SHOWN} more of ${60 - QUALITY_FINDINGS_SHOWN} findings`));
  assert.equal(listed(), 2 * QUALITY_FINDINGS_SHOWN);
});

test("Finish this review in the conversation sends the artist's own request with the review command", async context => {
  globals(context);
  const shot = mkShot({ id: "quality-shot-2", index: 2 }), project = mkProject([shot], { id: "quality-ui-project", kind: "music-video" }), base = reading(project.id);
  const qualityReview = { ...base, status: "inconclusive", report: { ...base.report, passes: [], notReviewed: [{ area: "footage", what: "the footage of Shot 2", reason: "Its frames could not be read." }] } };
  const current = { messages: [{ id: "quality-done", ts: stamp, role: "assistant", text: "The review is ready.", shotId: null, shotLabel: null, conversation: { kind: "reply", source: "system", qualityReview } }],
    question: null, summary: "Read the existing project.", state: { planningStages: [], artifacts: [], proofAuthorizations: [], proofs: [], error: null, qualityReview } };
  const posts = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const pathname = String(url).split("?")[0];
    if (pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (init.method === "POST") posts.push([pathname, JSON.parse(init.body)]);
    return Response.json(pathname.endsWith("/director") ? init.method === "POST" ? { project, conversation: current } : current : { project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: shot, onClearSelection() {}, onProjectUpdated() {}, onBeforeSend: async () => true });
  async function until(check) { for (let tick = 0; tick < 100; tick++) { draw(); await runtime.flushEffects(); if (check(draw())) return; await new Promise(resolve => setImmediate(resolve)); } assert.fail(flat(draw())); }
  await until(tree => flat(tree).includes("Finish this review"));
  await clickRendered(renderedButton(draw(), "Finish this review"));
  await until(() => posts.length === 1);
  const [[pathname, body]] = posts;
  assert.equal(pathname, `/api/projects/${project.id}/director`); assert.deepEqual(body.command, { kind: "review-project-quality", scope: "movie" });
  assert.equal(body.text, "Review the movie: finish the parts that were not reviewed."); assert.ok(body.requestId);
});
