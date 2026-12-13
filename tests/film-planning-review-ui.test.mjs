import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { fixture, store, artifacts } from "./film-projection-writer-fixture.mjs";

const routes = await import("@/lib/projects/planning/planning-route-server");
const jobs = await import("@/lib/projects/planning/job-store");
const modules = ["@/components/director/planning-card", "@/components/director/film-planning-views",
  "@/components/director/film-look-board", "@/components/director/pitch-look-board"];
const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();

async function until(runtime, draw, pattern, within = draw) {
  for (let tick = 0; tick < 600; tick += 1) {
    draw(); await runtime.flushEffects();
    if (pattern.test(flat(within()))) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.match(flat(within()), pattern);
}

async function readingHistory() {
  const f = await fixture();
  const created = await store.createProject({ name: "Film reading history", kind: "visual", castPolicy: "ensemble" });
  await store.updateProject(created.id, { treatment: f.project.treatment, brief: f.project.brief });
  const project = await store.getProject(created.id);
  const reading = f.rows.find(row => row.kind === "film.notes").content;
  const common = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain",
    inputs: { "source.film-words:": reading.notes.sourceSha256 } };
  const historical = artifacts.createPlanningDraft({ ...common, content: { ...reading, notes: { ...reading.notes, scenes: [] } },
    findings: [{ code: "FILM-NO-SCENES", severity: "report", path: "notes.scenes", message: "This recorded reading resolved no scenes." }] });
  const proposed = artifacts.createPlanningDraft({ ...common, content: reading, findings: [] });
  const current = artifacts.acceptPlanningArtifact(project.id, "film.notes", proposed.id, { decidedBy: "artist" }).artifact;
  return { project, reading, historical, current, common };
}

async function noteRow(projectId) {
  return (await routes.readPlanningStageTable(projectId)).body.stages.find(row => row.stage === "film-notes");
}

async function stageView(context, history, extra = {}) {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: modules });
  context.after(() => runtime.dispose());
  const { PlanningStage } = await runtime.load(modules[0]);
  const state = { project: history.project, row: await noteRow(history.project.id), reads: [], writes: [] };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const parsed = new URL(String(url), "http://sandbox");
    state.reads.push(parsed.pathname);
    if ((options.method ?? "GET") !== "GET") { state.writes.push(options); assert.fail("Reading a version cannot write"); }
    if (extra.read) return extra.read(parsed);
    const id = parsed.pathname.split("/")[3];
    return routes.planningResponse(() => routes.readPlanningStage(id, "film-notes", parsed.searchParams.get("key") ?? ""));
  });
  const view = { runtime, state, draw() { return runtime.render(PlanningStage, { project: state.project, row: state.row, characters: [],
    onChanged: async () => {}, onProjectChanged: async () => {} }); } };
  await until(runtime, view.draw, /Version \d+ · (?:draft|accepted)/);
  return view;
}

test("accepted Notes defaults to the exact current artifact while an older empty draft and its findings remain historical", async context => {
  const h = await readingHistory();
  const before = structuredClone(artifacts.getPlanningArtifact(h.historical.id));
  const row = await noteRow(h.project.id), key = row.keys[0];
  assert.equal(key.status, "accepted");
  assert.equal(key.acceptedId, h.current.id);
  assert.equal(key.acceptedVersion, 2);
  assert.deepEqual(key.draftIds, [h.historical.id]);
  assert.deepEqual(key.findingCounts, { accepted: 0, drafts: 1 });
  const view = await stageView(context, h);
  assert.match(flat(view.draw()), /Version 2 · accepted/);
  assert.match(flat(view.draw()), /accepted v\s*2 · current/);
  assert.doesNotMatch(flat(view.draw()), /FILM-NO-SCENES|Historical v\s*1/);
  const versions = renderedNodes(view.draw(), node => node.props["aria-label"] === "Film notes versions")[0];
  const historyChip = renderedNodes(versions, node => node.type === "button" && /^v\s*1 draft/.test(flat(node)))[0];
  assert.ok(historyChip, "The preserved older draft remains explicitly available as history");
  await clickRendered(historyChip);
  assert.match(flat(view.draw()), /Historical v\s*1.*Accepted v\s*2 is the current reading/);
  assert.match(flat(view.draw()), /Historical findings \(not current blockers\)/);
  assert.match(flat(view.draw()), /FILM-NO-SCENES/);
  const currentChip = renderedNodes(view.draw(), node => node.type === "button" && /^v\s*2 accepted/.test(flat(node)))[0];
  assert.ok(currentChip, "The accepted reading can be explicitly selected after viewing history");
  await clickRendered(currentChip);
  assert.match(flat(view.draw()), /Version 2 · accepted/);
  assert.doesNotMatch(flat(view.draw()), /Historical v\s*1|FILM-NO-SCENES/);
  assert.deepEqual(view.state.writes, []);
  assert.deepEqual(artifacts.getPlanningArtifact(h.historical.id), before);
});

test("only newer drafts change review status; stale, queued and running retain priority without losing history", async context => {
  const h = await readingHistory();
  const later = artifacts.createPlanningDraft({ ...h.common, content: h.reading, findings: [] });
  let key = (await noteRow(h.project.id)).keys[0];
  assert.equal(key.status, "draft");
  assert.deepEqual(new Set(key.draftIds), new Set([h.historical.id, later.id]));
  const view = await stageView(context, h);
  assert.match(flat(view.draw()), /Version 2 · accepted/);
  assert.match(flat(view.draw()), /A newer proposal awaits review/);
  assert.match(flat(view.draw()), /v\s*3 draft · new proposal/);
  const proposalChip = renderedNodes(view.draw(), node => node.type === "button" && /^v\s*3 draft/.test(flat(node)))[0];
  assert.ok(proposalChip, "A newer proposal is available for explicit artist review");
  await clickRendered(proposalChip);
  assert.match(flat(view.draw()), /Version 3 · draft/);
  await store.updateProject(h.project.id, { brief: `${h.project.brief ?? ""} The source changed.` });
  key = (await noteRow(h.project.id)).keys[0];
  assert.equal(key.status, "stale");
  const queued = jobs.createPlanningJob({ projectId: h.project.id, stage: "film-notes", key: "", inputsSha: h.current.inputsSha, passVersion: "film-notes@4" });
  context.after(() => jobs.cancelPlanningJob(queued.id));
  assert.equal((await noteRow(h.project.id)).keys[0].status, "queued");
  const claim = jobs.claimNextPlanningJob("fixture-reader", { stages: ["film-notes"], foreignFreshAfter: new Date(0).toISOString() });
  assert.equal(claim.job.id, queued.id);
  assert.equal((await noteRow(h.project.id)).keys[0].status, "running");
  assert.deepEqual(new Set((await noteRow(h.project.id)).keys[0].draftIds), new Set([h.historical.id, later.id]));
});

test("project changes fence delayed history reads and an acceptedId advance never defaults to cached older drafts", async context => {
  const first = await readingHistory(), second = await readingHistory();
  let delayed = false, refreshing = false, release, releaseCurrent;
  const pending = new Promise(resolve => { release = resolve; });
  const pendingCurrent = new Promise(resolve => { releaseCurrent = resolve; });
  const view = await stageView(context, first, { read: async parsed => {
    const id = parsed.pathname.split("/")[3];
    if (id === first.project.id && delayed) return pending;
    if (id === second.project.id && refreshing) return pendingCurrent;
    return routes.planningResponse(() => routes.readPlanningStage(id, "film-notes", ""));
  } });
  context.after(() => { view.runtime.dispose(); release(Response.json({ versions: [], jobs: [] })); releaseCurrent(Response.json({ versions: [], jobs: [] })); });
  const historyChip = renderedNodes(view.draw(), node => node.type === "button" && /^v\s*1 draft/.test(flat(node)))[0];
  assert.ok(historyChip, "An older draft is available as an explicit history choice");
  await clickRendered(historyChip);
  assert.match(flat(view.draw()), /Historical v\s*1/);
  delayed = true;
  artifacts.createPlanningDraft({ ...first.common, content: first.reading, findings: [] });
  view.state.row = await noteRow(first.project.id);
  view.draw(); await view.runtime.flushEffects();
  view.state.project = second.project; view.state.row = await noteRow(second.project.id);
  assert.doesNotMatch(flat(view.draw()), /Historical v\s*1|FILM-NO-SCENES/);
  await until(view.runtime, view.draw, /Version 2 · accepted/);
  assert.match(flat(view.draw()), /Version 2 · accepted/);
  const old = await routes.readPlanningStage(first.project.id, "film-notes", "");
  release(Response.json(old.body)); await view.runtime.flushEffects();
  assert.match(flat(view.draw()), /Version 2 · accepted/);
  assert.doesNotMatch(flat(view.draw()), /Historical v\s*1|FILM-NO-SCENES/);
  const next = artifacts.createPlanningDraft({ ...second.common, content: second.reading, findings: [] });
  const acceptedNext = artifacts.acceptPlanningArtifact(second.project.id, "film.notes", next.id, { decidedBy: "artist" }).artifact;
  refreshing = true; view.state.row = await noteRow(second.project.id);
  const waiting = flat(view.draw());
  assert.equal(view.state.row.keys[0].acceptedId, acceptedNext.id);
  assert.match(waiting, /accepted v\s*3 · current/);
  assert.match(waiting, /Refreshing the accepted version/);
  assert.doesNotMatch(waiting, /Version [12] ·|Historical v\s*1|FILM-NO-SCENES|Nothing written yet/);
  await view.runtime.flushEffects();
  const olderChip = renderedNodes(view.draw(), node => node.type === "button" && /^v\s*1 draft/.test(flat(node)))[0];
  assert.ok(olderChip, "Cached history remains available without becoming the default");
  await clickRendered(olderChip);
  assert.match(flat(view.draw()), /Historical v\s*1.*Accepted v\s*3 is the current reading/);
  const refreshed = await routes.readPlanningStage(second.project.id, "film-notes", "");
  releaseCurrent(Response.json(refreshed.body));
  await until(view.runtime, view.draw, /v\s*3 accepted/);
  assert.match(flat(view.draw()), /Historical v\s*1.*Accepted v\s*3 is the current reading/);
  const latestChip = renderedNodes(view.draw(), node => node.type === "button" && /^v\s*3 accepted/.test(flat(node)))[0];
  assert.ok(latestChip, "The refreshed current reading remains available alongside the explicit history choice");
  await clickRendered(latestChip);
  assert.match(flat(view.draw()), /Version 3 · accepted/);
  assert.doesNotMatch(flat(view.draw()), /Historical v\s*1|FILM-NO-SCENES/);
  assert.deepEqual(view.state.writes, []);
});

const sevenFindings = [
  ["W2", "report", "pitches[0].idea", "Review the framing wording."],
  ["GRAIN", "report", "pitches[0].medium.phrase", "The recorded style includes grain."],
  ["W1", "gate", "pitches[1].keyFrames[2].words", "Review the monitor wording."],
  ["MUSICWORD", "gate", "pitches[1].keyFrames[5].words", "Review the pulse wording."],
  ["GRAIN", "report", "pitches[1].medium.phrase", "The recorded style includes grain."],
  ["MUSICWORD", "gate", "pitches[2].worldSentence", "Review the mechanical rhythm wording."],
  ["GRAIN", "report", "pitches[2].medium.phrase", "The recorded style includes grain."],
].map(([code, severity, path, message]) => ({ code, severity, path, message }));

test("completed written pitches show all seven findings and header choices while eighteen missing proofs stay optional and compact", async context => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const f = await fixture(), runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: modules });
  context.after(() => runtime.dispose());
  const { PlanningStage } = await runtime.load(modules[0]);
  const look = structuredClone(f.rows.find(row => row.kind === "film.look").content); look.chosen = null;
  for (const pitch of look.pitches) pitch.keyFrames = Array.from({ length: 6 }, (_, at) => ({ ...pitch.keyFrames[0], title: `Proof ${at + 1}`, words: `A person stands beside the door at view ${at + 1}.` }));
  const artifact = artifacts.createPlanningDraft({ projectId: f.project.id, kind: "film.look", key: "", schemaVersion: 1,
    passVersion: "film-look@3", origin: "brain", inputs: f.rows.find(row => row.kind === "film.look").inputs,
    content: look, findings: sevenFindings });
  const row = (await routes.readPlanningStageTable(f.project.id)).body.stages.find(row => row.stage === "film-look");
  const requests = [], proofs = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method ?? "GET" });
    if (String(url) === "/api/gpu/busy") return Response.json({ busy: null });
    if (String(url).endsWith("/proofs")) return Response.json({ engines: ["z-image-turbo"], defaultEngine: "z-image-turbo" });
    assert.equal(options.method ?? "GET", "GET");
    return routes.planningResponse(() => routes.readPlanningStage(f.project.id, "film-look", ""));
  });
  const props = { project: f.project, row, characters: [f.character], onChanged: async () => {}, onProjectChanged: async () => {},
    planning: { actions: { drawPitchProofs: async (...args) => { proofs.push(args.slice(0, 3)); return { drawn: 0, total: 6, stopped: null }; } } } };
  const draw = () => runtime.render(PlanningStage, props);
  await until(runtime, draw, new RegExp(`v\\s*${artifact.version} draft`));
  const proposalChip = renderedNodes(draw(), node => node.type === "button" && new RegExp(`^v\\s*${artifact.version} draft`).test(flat(node)))[0];
  assert.ok(proposalChip, "The newly written pitch proposal remains explicitly available beside its accepted predecessor");
  await clickRendered(proposalChip);
  await until(runtime, draw, /Written proposals complete · pending your review/);
  await until(runtime, draw, /Generate C proofs · GPU/, () => renderedNodes(draw(), node => node.type === "button"
    && flat(node) === "Generate C proofs · GPU" && node.props.disabled !== true)[0] ?? []);
  let tree = draw();
  assert.match(flat(tree), /Written proposals complete · pending your review/);
  assert.match(flat(tree), /Next stage: awaiting your direction choice/);
  assert.match(flat(tree), /no character reference is bound at the pitch stage/);
  assert.equal(renderedNodes(tree, node => node.type === "img").length, 0);
  assert.equal(renderedNodes(tree, node => node.type === "div" && node.props.className?.includes("aspect-video")).length, 0);
  const cards = renderedNodes(tree, node => node.type === "article" && /^Film pitch [ABC]$/.test(node.props["aria-label"] ?? ""));
  assert.equal(cards.length, 3);
  const all = [];
  for (const card of cards) {
    const letter = card.props["aria-label"].at(-1);
    const header = renderedNodes(card, node => node.type === "header")[0];
    assert.ok(renderedButton(header, `Choose ${letter}`));
    assert.ok(renderedButton(header, `Generate ${letter} proofs · GPU`));
    assert.match(flat(header), /6 proposed proof frames · 0 images available/);
    const list = renderedNodes(card, node => node.type === "ul" && node.props["aria-label"] === `Pitch ${letter} findings`)[0];
    assert.ok(list); all.push(...renderedNodes(list, node => node.type === "li"));
    const optional = renderedNodes(card, node => node.type === "details" && flat(node.props.children).startsWith("Optional proof images"))[0];
    assert.ok(optional); assert.notEqual(optional.props.open, true);
  }
  assert.equal(all.length, 7);
  assert.equal(all.filter(node => /\bgate\b/.test(flat(node))).length, 3);
  assert.equal(all.filter(node => /\breport\b/.test(flat(node))).length, 4);
  assert.deepEqual(proofs, []);
  assert.ok(requests.every(request => request.method === "GET"));
  const generate = renderedButton(tree, "Generate C proofs · GPU");
  assert.ok(generate, "The pitch header exposes the existing scoped GPU proof action");
  await clickRendered(generate); await runtime.flushEffects();
  assert.deepEqual(proofs, [[artifact.id, "C", { stage: "film-look", engine: "z-image-turbo" }]]);
  assert.equal(artifacts.getPlanningArtifact(artifact.id).content.chosen, null);
});

test("a recorded proof request or failure does not masquerade as an active render or an approved identity image", async context => {
  const f = await fixture(), runtime = await componentRuntime({ clientModules: modules });
  context.after(() => runtime.dispose());
  const { FilmLookBoard } = await runtime.load(modules[2]);
  const { filmPitchProofBlocks } = await import("@/lib/projects/planning/film-look-proofs");
  const look = structuredClone(f.rows.find(row => row.kind === "film.look").content); look.chosen = null;
  const blocks = filmPitchProofBlocks(look.pitches[0], 0);
  const concept = { ...blocks, id: "recorded-proof", role: "film-pitch", pitchLetter: "A", pitchFrameIndex: 0,
    art: null, artRunId: "historical-request", renderError: null, updatedAt: "2026-10-13T22:00:00Z" };
  const props = { project: { ...f.project, storyboardBoard: { ...f.project.storyboardBoard, concepts: [concept] } }, look,
    artifactId: "recorded-look", characters: [f.character], draft: true, busy: null, blocked: () => null, onChoose: () => assert.fail("Reading cannot choose") };
  let tree = runtime.render(FilmLookBoard, props);
  assert.match(flat(tree), /Proof requested; result unavailable/);
  assert.doesNotMatch(flat(tree), /Proof in progress|rendering|identity qualified/i);
  tree = runtime.render(FilmLookBoard, { ...props, project: { ...props.project, storyboardBoard: { ...props.project.storyboardBoard,
    concepts: [{ ...concept, artRunId: null, renderError: "The guarded request was refused." }] } } });
  assert.match(flat(tree), /Proof request failed: The guarded request was refused/);
  assert.match(flat(tree), /0 images available · 1 failed request/);
  assert.ok(renderedNodes(tree, node => node.type === "summary" && flat(node) === "Optional proof images · 1 failed request").length);
  assert.doesNotMatch(flat(tree), /Proof in progress|rendering|identity qualified/i);
  assert.equal(renderedNodes(tree, node => node.type === "img").length, 0);
});

/* An accept that dropped a press kept for its picture says so on the card, in the accept's own words (fix round 3, part 2 D). */
test("the card's accept notice says a kept press the accept dropped, in the same words as the Director's reply", async context => {
  const h = await readingHistory();
  const later = artifacts.createPlanningDraft({ ...h.common, content: h.reading, findings: [] });
  const dropped = "The new take you asked for, waiting for its picture, was dropped: you accepted version 3.";
  const posts = [], pending = new Set();
  /* Every answer is tracked, so the card's own reads after the accept settle before the sandbox is removed. */
  context.mock.method(globalThis, "fetch", (url, options = {}) => {
    const answer = (async () => {
      const parsed = new URL(String(url), "http://sandbox");
      if ((options.method ?? "GET") !== "GET") {
        posts.push([parsed.pathname, JSON.parse(options.body)]);
        return Response.json({ artifact: { ...later, version: 3, status: "accepted" }, projection: { status: "unchanged" }, stale: false, staleSummary: [], droppedKept: dropped });
      }
      return routes.planningResponse(() => routes.readPlanningStage(parsed.pathname.split("/")[3], "film-notes", parsed.searchParams.get("key") ?? ""));
    })();
    pending.add(answer);
    answer.then(() => pending.delete(answer), () => pending.delete(answer));
    return answer;
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: modules });
  context.after(() => runtime.dispose());
  const { PlanningStage } = await runtime.load(modules[0]);
  const row = await noteRow(h.project.id);
  const draw = () => runtime.render(PlanningStage, { project: h.project, row, characters: [], onChanged: async () => {}, onProjectChanged: async () => {} });
  await until(runtime, draw, /Version \d+ · (?:draft|accepted)/);
  await clickRendered(renderedNodes(draw(), node => node.type === "button" && /^v\s*3 draft/.test(flat(node)))[0]);
  assert.match(flat(draw()), /Version 3 · draft/);
  await clickRendered(renderedButton(draw(), "Accept"));
  await until(runtime, draw, /Version 3 accepted\. The new take you asked for, waiting for its picture, was dropped: you accepted version 3\./);
  assert.deepEqual(posts.map(([path, body]) => [path, body.artifactId]), [[`/api/projects/${h.project.id}/planning/film-notes/accept`, later.id]]);
  for (let tick = 0; tick < 40 && (pending.size || tick < 3); tick += 1) { await Promise.allSettled([...pending]); await runtime.flushEffects(); await new Promise(resolve => setTimeout(resolve, 10)); }
});
