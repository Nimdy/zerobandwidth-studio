/**
 * THE PLAN OF A LONG FILM IS READ, IN ORDERED PARTS (#256). Every story-coverage request of the movie review carried the
 * whole sequence, so none of a 40-Shot Film's ever fitted the critic and each was stored as "not invoked". The fixture is
 * synthetic and sized like a real one (Four Seasons take 7: 40 Shots, about 270 characters of still words and 190 of
 * motion words each).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";

const { createDirectorQualityReviewEngine } = await import("@/lib/qa/director-quality-review-server");
const { AUTHORED_PASS_LIMIT, planAuthoredParts } = await import("@/lib/qa/director-quality-authored-parts");
const critic = await import("@/lib/qa/vlm-critic");
const { directorQualityIncompleteHeadline, directorQualityNotReviewed } = await import("@/lib/director/quality-review-stop");
const { qualityReviewCoverageNote, qualityReviewText } = await import("@/lib/director/quality-review-server");

// One thing per story beat, named in the beat and in the words of the Shot that shows it. The last is the payoff.
const THINGS = ["brass key", "rope bridge", "blue kite", "stone oven", "paper map", "copper bell", "green door", "torn sail", "glass jar", "snow sledge", "red scarf", "oil lamp", "oak chest", "wool blanket", "tin whistle", "harbour fire"];
const beat = thing => `The keeper must find the ${thing} and carry it on toward the harbour before the light of the season is gone.`;
// Two requirement passes of 3,200 characters: the second holds the later beats again.
const TREATMENT = THINGS.map(beat).join(" ").padEnd(3200, " The keeper walks on through the weather of the year.") + THINGS.slice(8).map(beat).join(" ");
const shotOf = beatIndex => Math.round(beatIndex * 39 / (THINGS.length - 1));

function film(count, { missing = [], words = "" } = {}) {
  const shots = Array.from({ length: count }, (_, index) => {
    const thing = THINGS.find((_thing, i) => shotOf(i) === index && !missing.includes(THINGS[i]));
    return { ...mkShot({ id: `plan-shot-${index + 1}`, index: index + 1, label: `Planned moment ${index + 1}` }), clip: null, clipRunId: null, clipEdit: null, keyframe: null,
      prompt: `${index + 1}. Naturalistic documentary photography. The keeper is small in the frame, with the space around the keeper filling most of the picture. ${thing ? `The keeper holds the ${thing}` : "The keeper stands at the weathered step"}, looking out toward the far gate as dawn light catches the damp earth.${words}`,
      motionPrompt: `${index + 1}. The keeper walks forward and arrives at the weathered step. Dawn light washes over the straight stone path. The weathered step shows years of wind and rain.` };
  });
  const panels = shots.map((shot, index) => ({ id: `panel-${index + 1}`, order: index, sceneNumber: Math.floor(index / 10) + 1, beat: `Beat ${index + 1}`, sketchPrompt: "", motion: "" }));
  return mkProject(shots.map((shot, index) => ({ ...shot, storyboardPanelId: panels[index].id })), { id: "authored-parts-film", name: "Authored parts", treatment: TREATMENT, storyboardBoard: { panels } });
}

/** A reader that answers from the request alone, so a beat is found only if its Shot's words were really sent. */
function reader(override = () => null) {
  const calls = [];
  const pass = async input => {
    calls.push(input);
    const broken = override(input, calls);
    if (broken) throw broken;
    let value = { requirements: [], findings: [] };
    if (input.kind === "requirements") {
      const things = calls.length === 1 ? THINGS.slice(0, 8) : calls.length === 2 ? THINGS.slice(8) : [];
      value.requirements = things.map(thing => ({ sourceId: input.sources[0].id, quote: beat(thing), feature: `Show the ${thing}`, category: "story-beat", shotIds: [] }));
    } else if (input.authored?.depicts.length) {
      const request = JSON.parse(input.text);
      value = { requirements: [], depicts: Object.fromEntries(request.shots.map(shot => [shot.shot, request.requirements.filter(r => shot.still.includes(r.asks.slice("Show the ".length))).map(r => r.ref)])), findings: [] };
    }
    const rawResponse = JSON.stringify(value);
    return { value: critic.parseDirectorQualityVlmResponse(rawResponse, input), rawResponse, durationMs: 1, model: "synthetic-critic", estimatedInputTokens: 1 };
  };
  return { calls, pass };
}
async function review(project, read = reader(), scope = "coverage") {
  const engine = createDirectorQualityReviewEngine({ getProject: async () => structuredClone(project), planning: async () => [], now: () => "2026-12-04T00:00:00.000Z",
    receipt: () => ({ status: "missing", run: null, evidenceEpoch: null, links: {}, artifacts: { inputs: [], outputs: [] }, history: [] }),
    reserve: async (_owner, action) => action(), ready: async () => ({ ok: true }), pass: read.pass, append: () => assert.fail("a Film with no Run has no receipt to write") });
  return { report: await engine.execute(await engine.prepare(project.id, scope), { requestId: "authored-parts" }), calls: read.calls, coverage: read.calls.filter(call => call.kind === "coverage") };
}
const said = report => ({ schema: "director-quality-reading-v1", requestId: "r", projectId: report.projectId, sourceSha: report.sourceSha, scope: report.scope, status: report.status, phase: "done", requestedAt: "", completedAt: "", report, error: null, stale: false });

test("a 40-Shot Film: every beat is put to every Shot, every cut is inside a part, and every request fits", async () => {
  const project = film(40), { report, coverage } = await review(project);
  const parts = coverage.filter(call => call.authored.depicts.length), last = coverage.at(-1);
  assert.ok(coverage.length <= AUTHORED_PASS_LIMIT);
  assert.equal(coverage.length, 7, "six parts and the pass over the whole order");
  for (const call of coverage) assert.ok(Buffer.byteLength(call.text) <= critic.directorQualityAuthoredTextBudget(call.authored), "within the critic's context");

  // Every word of every Shot is sent, in order, and every requirement is asked of every Shot.
  const asked = new Map(project.shots.map(shot => [shot.id, new Set()])), joins = new Set();
  for (const call of parts) {
    const request = JSON.parse(call.text);
    for (const [index, id] of call.shotIds.entries()) {
      const shot = project.shots.find(row => row.id === id);
      assert.equal(request.shots[index].still, shot.prompt); assert.equal(request.shots[index].motion, shot.motionPrompt);
      for (const requirement of request.requirements) asked.get(id).add(requirement.quote);
      if (index && call.authored.judge) joins.add(`${call.shotIds[index - 1]}>${id}`);
    }
    const first = project.shots.findIndex(shot => shot.id === call.shotIds[0]);
    if (first) assert.match(request.earlier.at(-1), new RegExp(`^S${first} · scene `), "a part carries the recorded facts of the Shots before it");
  }
  for (const [id, quotes] of asked) assert.equal(quotes.size, 16, `${id} was asked about every story beat`);
  for (let i = 1; i < 40; i++) assert.ok(joins.has(`${project.shots[i - 1].id}>${project.shots[i].id}`), `the cut into Shot ${i + 1} is inside a part`);

  // The last pass reads the whole order, where each beat is shown, and the ending's own words.
  const whole = JSON.parse(last.text);
  assert.equal(whole.plan.length, 40); assert.deepEqual(whole.requirements.at(-1).shots, ["S40"]); assert.equal(whole.ending.at(-1).still, project.shots.at(-1).prompt);

  assert.equal(report.authoredCoverage.complete, true); assert.equal(report.authoredCoverage.basis, "planned-words");
  assert.deepEqual(report.authoredCoverage.requirements.map(row => row.shotIds), THINGS.map((_thing, i) => [`plan-shot-${shotOf(i) + 1}`]));
  assert.ok(report.passes.every(pass => pass.status === "complete")); assert.equal(directorQualityIncompleteHeadline(report), null);
  assert.deepEqual(report.findings, []);
});

test("a beat no Shot shows is a gap in the plan, tied to its requirement and never to footage", async () => {
  const { report } = await review(film(40, { missing: ["copper bell"] }));
  assert.equal(report.findings.length, 1);
  const [gap] = report.findings, requirement = report.requirements.find(row => row.id === gap.requirementIds[0]);
  assert.equal(gap.classification, "authored-coverage-gap"); assert.equal(requirement.feature, "Show the copper bell");
  assert.ok(report.sources.find(source => source.id === requirement.sourceId).text.includes(requirement.quote));
  assert.deepEqual(gap.evidenceFrameIds, []); assert.deepEqual(gap.runIds, []);
});

test("a finding about a join names its Shots and no Run, even when the Shots have one", async () => {
  const read = reader(), base = read.pass;
  read.pass = async input => {
    const answer = await base(input);
    if (!input.shotIds.includes("plan-shot-9") || !input.authored?.depicts.length) return answer;
    const value = { ...JSON.parse(answer.rawResponse), findings: [{ shotIds: ["S8", "S9"], requirementIds: [], classification: "inconclusive", observed: "The gate is open in one and shut in the next.", confidence: "medium", evidenceFrameIds: [], limitations: ["Words only."], correction: { kind: "motion", proposalOnly: true, text: "Say when it shuts." } }] };
    return { ...answer, rawResponse: JSON.stringify(value) };
  };
  const { report } = await review(film(40), read);
  const joins = report.findings.filter(finding => /gate is open/.test(finding.observed));
  assert.ok(joins.length); assert.deepEqual(joins[0].shotIds, ["plan-shot-8", "plan-shot-9"]); assert.deepEqual(joins[0].runIds, []);
});

test("a part that fails, times out or does not fit leaves the review visibly incomplete, and claims no gap", async () => {
  const failures = { "timed out": new Error("The operation was aborted due to timeout"), refused: new Error("Local quality critic refused HTTP 500; no retry was made.") };
  const runs = Object.entries(failures).map(([name, error]) => [name, film(40, { missing: ["copper bell"] }), reader(input => input.shotIds.includes("plan-shot-12") && input.kind === "coverage" ? error : null), "the planned words of Shots 8 to 15"]);
  const long = film(40, { missing: ["copper bell"] });
  long.shots[20].prompt += " The room is described again.".repeat(900);
  runs.push(["does not fit", long, reader(), "the planned words of Shot 21"]);
  for (const [name, project, read, what] of runs) {
    const { report, coverage } = await review(project, read);
    assert.notEqual(report.status, "complete", name); assert.equal(report.authoredCoverage.complete, false, name);
    assert.ok(directorQualityNotReviewed(report).some(row => row.area === "story-coverage" && row.what === what && row.reason), `${name}: ${JSON.stringify(directorQualityNotReviewed(report))}`);
    assert.match(directorQualityIncompleteHeadline(report), /^This review is incomplete\. Not reviewed: /, name);
    assert.match(qualityReviewText(said(report)), /^This review is incomplete/, name);
    assert.doesNotMatch(qualityReviewCoverageNote(said(report)), /found nothing to flag/, name);
    assert.deepEqual(report.findings, [], `${name}: a part that was not read may hold the beat`);
    assert.ok(report.authoredCoverage.requirements.every(row => row.shotIds === null), name);
    assert.ok(coverage.every(call => call.authored.depicts.length), `${name}: the order of the whole plan is not judged from part of it`);
  }
});

test("past the pass limit the rest of the plan is reported as not reviewed", async () => {
  const project = film(40, { words: " The room is described again.".repeat(220) });
  const { report, coverage } = await review(project);
  assert.ok(coverage.length <= AUTHORED_PASS_LIMIT); assert.equal(report.authoredCoverage.complete, false);
  assert.ok(directorQualityNotReviewed(report).some(row => /parts of the plan/.test(row.what)));
});

test("a movie review says which footage it did not look at", async () => {
  const { report } = await review(film(40), reader(), "movie");
  assert.ok(directorQualityNotReviewed(report).some(row => row.area === "footage" && row.what === "the footage of Shots 1 to 40"));
  assert.equal(report.authoredCoverage.complete, true, "the plan was read whole; the footage was not");
  assert.ok(directorQualityIncompleteHeadline(report));
});

test("a short Film is still read whole", async () => {
  const project = film(4), { report, coverage } = await review(project);
  for (const call of coverage) {
    assert.equal(call.authored, undefined);
    assert.deepEqual(JSON.parse(call.text).authored.map(row => row.shotId), project.shots.map(shot => shot.id));
  }
  assert.equal(report.authoredCoverage.complete, true); assert.equal(directorQualityIncompleteHeadline(report), null);
});

test("a review stored before this one still says what it skipped", () => {
  const old = { shots: [{ shotId: "a", number: 1 }, { shotId: "b", number: 2 }], passes: [{ kind: "coverage", status: "failed", shotIds: ["a", "b"], error: "Required evidence identities do not fit the local critic context; inference was not invoked." }] };
  assert.match(directorQualityIncompleteHeadline(old), /the planned words of Shots 1 to 2/);
});

test("every Shot and every join is in some part, whatever the words weigh", () => {
  const shots = Array.from({ length: 23 }, (_, i) => ({ shotId: `s${i}`, ref: `S${i + 1}`, scene: null, title: "A moment", who: [], words: { still: "w".repeat([40, 900, 2600, 5200][i % 4]) } }));
  const requirements = Array.from({ length: 32 }, (_, i) => ({ ref: `R${i + 1}`, category: "story-beat", asks: "a".repeat(110), quote: "q".repeat(190) }));
  const budget = critic.directorQualityAuthoredTextBudget({ shots: [], depicts: ["S1"], judge: true }), parts = planAuthoredParts(shots, requirements, budget);
  const asked = new Set(), joins = new Set();
  for (const part of parts) {
    assert.ok(part.text === null || Buffer.byteLength(part.text) <= budget);
    for (const [i, shot] of part.shots.entries()) { for (const r of part.requirements) asked.add(`${shot.ref}${r.ref}`); if (i && part.judge) joins.add(shot.ref); }
  }
  assert.equal(asked.size, 23 * 32); assert.equal(joins.size, 22);
});

const context = { kind: "coverage", sources: [], shotIds: ["a", "b"], frames: [], requirements: [{ id: "R1", sourceId: "story", quote: "q", feature: "f", category: "story-beat", shotIds: [] }], authored: { shots: ["S1", "S2"], depicts: ["S1", "S2"], judge: true } };
test("a part answers for each of its Shots, and can call nothing missing from the film or wrong in a frame", () => {
  const finding = { shotIds: ["S1", "S2"], requirementIds: [], classification: "authored-coverage-gap", observed: "No step joins them.", confidence: "low", evidenceFrameIds: [], limitations: ["Words only."], correction: { kind: "board", proposalOnly: true, text: "Add the step." } };
  const parse = (value, ctx = context) => critic.parseDirectorQualityVlmResponse(JSON.stringify({ requirements: [], depicts: { S1: ["R1"], S2: [] }, findings: [finding], ...value }), ctx);
  assert.deepEqual(parse({}).depicts, { S1: ["R1"], S2: [] });
  assert.throws(() => parse({ depicts: { S1: ["R1"] } }), /missing/);
  assert.throws(() => parse({ depicts: { S1: ["R9"], S2: [] } }), /requirement/);
  assert.throws(() => parse({ findings: [{ ...finding, requirementIds: ["R1"] }] }), /requirement/);
  assert.throws(() => parse({ findings: [{ ...finding, shotIds: ["S7"] }] }), /shot/);
  assert.throws(() => parse({ findings: [{ ...finding, classification: "rendering-defect" }] }), /frame evidence/);
});

test("the request is counted by the critic's own tokenizer and context before it is sent", async t => {
  let tokens = 5000, sent = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 8192 }, total_slots: 1, model_path: "critic.gguf" });
    if (String(url).endsWith("/tokenize")) return Response.json({ tokens: Array.from({ length: tokens }, () => 1) });
    sent++;
    const body = JSON.parse(init.body), schema = body.response_format.schema;
    assert.match(body.messages[0].content, /shown no picture/); assert.deepEqual(Object.keys(schema.properties.depicts.properties), ["S1", "S2"]);
    return Response.json({ model: "critic", choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ requirements: [], depicts: { S1: [], S2: [] }, findings: [] }) } }] });
  });
  const answer = await critic.reviewDirectorQualityEvidence({ ...context, text: "{}", images: [] });
  assert.equal(answer.estimatedInputTokens, 5016); assert.equal(sent, 1);
  tokens = 6200;
  await assert.rejects(critic.reviewDirectorQualityEvidence({ ...context, text: "{}", images: [] }), /6216 tokens.*not read/);
  assert.equal(sent, 1, "a request that does not fit is never sent");
});
