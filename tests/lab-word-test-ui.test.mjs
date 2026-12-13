/**
 * THE WORD TEST ON THE PAGE (issue #241, Tier 2), mounted with HTTP intercepted.
 *
 * The Ladders tab's "Which of its words get drawn?" and the results under a Word test's grid, driven through the real
 * components and their real callbacks. The Word check route is answered by the real labWordRisks, and the results by
 * the real labWordTestComparison. Held:
 *  - the question needs one finished take, shows its words exactly, and sends one "prompt" arm per typed phrase, at
 *    the seeds chosen, to the planner as a dry run first; a phrase not in the take's words is said and not sent;
 *  - Suggest fills the list from what the Word check flags in the take's own words, and changes nothing else;
 *  - the plan shows each arm's exact words and that only the words change;
 *  - the results set each phrase's version beside the take with it at the seed both receipts bound, with what the
 *    reader listed only with the phrase; Read the pictures asks the route and shows the reading's progress.
 * The server side: tests/lab-ladder-runner.test.mjs and tests/lab-word-test.test.mjs.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const plan = await import("@/lib/lab/lab-ladder-plan");
const wordTest = await import("@/lib/lab/lab-word-test");
const { labWordRisks, parseWordCheckRequest } = await import("@/lib/projects/word-risks");

const OFFERS = labModeOffers("dgx-spark");
const BASE = "11111111-2222-4333-8444-555555555555";
const LADDER = "33333333-2222-4333-8444-555555555555";
const WORDS = "She kneels by the frozen stream, her reflection in the ice. A tripod stands in the snow.";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    return handler(String(url), init);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

function tile(runId) {
  return {
    runId, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", seed: 4242, status: "succeeded", createdAt: "2026-11-21T12:00:00Z", startedAt: null, finishedAt: null, settledAt: null,
    starred: false, tags: [], hasNote: false, promptPreview: WORDS, promptCut: { start: false, end: false }, promptBytes: WORDS.length,
    parentRunId: null, relation: null, variedKnob: null, output: { ref: { filename: `${runId}.mp4`, subfolder: `video/lab/${runId}`, type: "output" }, sha256: "e".repeat(64), mediaKind: "video" }, lastError: null, children: 0, verdicts: 0,
  };
}

function wordSpec(phrases) {
  const arms = [
    { index: 0, knob: "control", value: null, packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "x", label: "Control (the base, unchanged)", rung: null },
    ...phrases.map((phrase, index) => {
      const taken = plan.labWordArmPrompt(WORDS, phrase);
      return { index: index + 1, knob: "prompt", value: phrase, packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "x", label: plan.labWordArmLabel(phrase), rung: null, prompt: taken.prompt };
    }),
  ];
  return {
    version: 1, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "x", templateId: null,
    bases: [{ index: 0, runId: BASE, seed: 4242, label: WORDS.slice(0, 80) }],
    arms, extraSeeds: [99], cells: plan.labLadderCells([{ seed: 4242 }], arms.length, [99]),
    verification: arms.slice(1).map((arm) => ({ base: 0, arm: arm.index, differences: ["slot:prompt"], derived: [] })),
  };
}

function ladderRoutes() {
  return (url, init) => {
    if (url === "/api/lab/ladders?limit=50") return Response.json({ ladders: [], templates: plan.LAB_LADDER_TEMPLATES });
    if (url.startsWith("/api/lab/runs?ids=")) return Response.json({ runs: [tile(BASE)] });
    if (url === `/api/lab/runs/${BASE}`) return Response.json({ run: { runId: BASE, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage" }, intent: { mode: "i2v", prompt: WORDS, slotValues: { width: 1920 } } });
    if (url === "/api/word-check" && init.method === "POST") {
      const { text: words, options } = parseWordCheckRequest(JSON.parse(init.body));
      return Response.json(labWordRisks(words, options));
    }
    if (url === "/api/lab/ladders" && init.method === "POST") {
      const body = JSON.parse(init.body);
      return Response.json({ ladder: null, spec: wordSpec(body.arms.map((arm) => arm.value)), name: "Word test" });
    }
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
}

async function mountLadders() {
  const requests = intercept(ladderRoutes());
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/ladders-tab"] });
  const { LabLaddersTab } = await runtime.load("@/components/rnd/lab/ladders-tab");
  const draw = () => runtime.render(LabLaddersTab, { offers: OFFERS, onOpenRun: () => undefined, onCompare: () => undefined });
  draw();
  await runtime.flushEffects();
  const settle = async () => { draw(); await runtime.flushEffects(); for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve)); draw(); await runtime.flushEffects(); return draw(); };
  await settle();
  return { runtime, draw, settle, requests };
}

const byAria = (tree, label) => {
  const [found] = renderedNodes(tree, (candidate) => candidate.props?.["aria-label"] === label);
  assert.ok(found, `no ${label}`);
  return found;
};
const goalCard = (tree, title) => {
  const [found] = renderedNodes(tree, (candidate) => candidate.type === "button" && candidate.props.role === "radio" && renderedText(candidate).trim().startsWith(title));
  assert.ok(found, `no goal card ${title}`);
  return found;
};
const posts = (client, url) => client.requests.filter((request) => request.method === "POST" && request.url === url).map((request) => request.body);

test("Which of its words get drawn? sends one prompt arm per phrase of the take's own words, refuses one it lacks, and Suggest fills the list from the Word check", async () => {
  const client = await mountLadders();
  try {
    const [picker] = renderedNodes(client.draw(), (candidate) => candidate.type === "opaque-component" && candidate.props.component === "@/components/rnd/lab/take-browser/take-picker:LabTakePicker");
    picker.props.onPick([tile(BASE)]);
    let tree = await client.settle();
    await clickRendered(goalCard(tree, "Which of its words get drawn?"));
    tree = await client.settle();
    const [shown] = renderedNodes(tree, (candidate) => candidate.props?.["data-word-test-form"] !== undefined);
    assert.ok(text(shown).includes(WORDS), "the take's words, exactly");

    byAria(tree, "Words to test").props.onChange({ target: { value: "her reflection\na figure\n" } });
    tree = await client.settle();
    const [cost] = renderedNodes(tree, (candidate) => candidate.props?.["data-ladder-cost"] !== undefined);
    assert.match(text(cost), /Not in the take's words as whole words: "a figure"\./, "a phrase the take lacks is said, before anything is sent");
    assert.match(text(tree), /"a figure" is not in the take's words/);

    byAria(client.draw(), "Words to test").props.onChange({ target: { value: "her reflection\nA tripod\nher reflection" } });
    tree = await client.settle();
    assert.match(text(renderedNodes(tree, (candidate) => candidate.props?.["data-ladder-cost"] !== undefined)[0]), /^6 renders \(the take × 3 versions × 2 seeds\)/, "the cost before anything is planned; a repeated phrase counts once");
    await clickRendered(renderedButton(tree, "Check the plan"));
    tree = await client.settle();
    const [planned] = posts(client, "/api/lab/ladders");
    assert.deepEqual([planned.baseRunIds, planned.dryRun, planned.arms], [[BASE], true, [{ knob: "prompt", value: "her reflection" }, { knob: "prompt", value: "A tripod" }]]);
    assert.equal(planned.extraSeeds.length, 1, "two seeds: the take's own and one more");
    const armWords = renderedNodes(tree, (candidate) => candidate.props?.["data-word-arm-words"] !== undefined).map((node) => renderedText(node));
    assert.deepEqual(armWords, [plan.labWordArmPrompt(WORDS, "her reflection").prompt, plan.labWordArmPrompt(WORDS, "A tripod").prompt], "each version's exact words");
    assert.match(text(tree), /✓ checked: only these words change \(slot:prompt\)/);

    await clickRendered(renderedButton(tree, "Suggest the words the Word check flags"));
    tree = await client.settle();
    assert.deepEqual(posts(client, "/api/word-check"), [{ text: WORDS, kind: "motion" }], "an Image → Video take's words are read as a clip's");
    const suggested = byAria(tree, "Words to test").props.value.split("\n");
    const flagged = labWordRisks(WORDS, { kind: "motion" }).spans.map((span) => span.text.toLowerCase());
    assert.ok(suggested.length >= 2 && suggested.every((phrase) => flagged.includes(phrase.toLowerCase())), `only flagged words: ${suggested.join(" | ")}`);
    assert.ok(suggested.includes("her reflection") && suggested.includes("tripod"), suggested.join(" | "));
    assert.equal(posts(client, "/api/lab/ladders").length, 1, "Suggest sends nothing to the planner");
  } finally {
    client.runtime.dispose();
  }
});

/* ---------------------------------------------------------------------------------------------- the results */

const SPEC = wordSpec(["her reflection"]);
const read = (runId, names, faces) => ({ ladderId: LADDER, runId, instructionSha256: "1".repeat(64), outputSha256: "2".repeat(64), status: "read", objects: names.map((name) => ({ name, count: 1 })), faces, frames: [0, 2.5, 4.958], textRunId: null, error: null, createdAt: "2026-11-21T12:00:00.000Z" });
const RUN = (n) => `${String(n).padStart(8, "0")}-2222-4333-8444-555555555555`;
function resultsView(reading = null) {
  const cells = [
    { ordinal: 0, arm: 0, requestedSeed: 4242, runId: RUN(1), status: "succeeded", receiptSeed: 4242 },
    { ordinal: 1, arm: 0, requestedSeed: 99, runId: RUN(2), status: "succeeded", receiptSeed: 99 },
    { ordinal: 2, arm: 1, requestedSeed: 4242, runId: RUN(3), status: "succeeded", receiptSeed: 4242 },
    { ordinal: 3, arm: 1, requestedSeed: 99, runId: RUN(4), status: "succeeded", receiptSeed: 99 },
  ];
  const readings = [
    read(RUN(1), ["woman", "person", "frozen stream", "second woman"], [1, 2, 2]), read(RUN(3), ["woman", "person", "frozen stream"], [1, 1, 1]),
    /* Seed 99 was read after 2026-12-06: no face count, as every reading since face_census.py was removed. */
    read(RUN(2), ["woman", "person", "second woman"], [null, null, null]), read(RUN(4), ["woman", "person"], [null, null, null]),
  ];
  const outputs = Object.fromEntries(cells.map((cell) => [cell.runId, { ref: { filename: `${cell.runId}.mp4`, subfolder: "video", type: "output" }, mediaKind: "video" }]));
  return {
    ladderId: LADDER, name: "Word test", state: "completed", baseLabel: WORDS.slice(0, 80),
    instructions: { still: "list things (still)", clip: "list things (clip)", preset: { id: "word-test-objects", version: 1 } },
    comparison: wordTest.labWordTestComparison(SPEC, cells, readings), outputs, reading, unread: reading ? 2 : 3,
  };
}

test("the results set each phrase's version beside the take with it, at the seed both receipts bound, and Read the pictures asks the route", async () => {
  let current = resultsView();
  const requests = intercept((url, init) => {
    if (url === `/api/word-test/${LADDER}` && init.method === "POST") { current = resultsView({ total: 3, done: 0, current: RUN(1), startedAt: "2026-11-21T12:00:00.000Z" }); return Response.json({ started: true, pending: 3 }, { status: 202 }); }
    if (url === `/api/word-test/${LADDER}`) return Response.json(current);
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/word-test-results"] });
  try {
    const { LabWordTestResults } = await runtime.load("@/components/rnd/lab/word-test-results");
    const draw = () => runtime.render(LabWordTestResults, { ladderId: LADDER, ladderActive: false });
    draw();
    await runtime.flushEffects();
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    let tree = draw();
    const [phrase] = renderedNodes(tree, (candidate) => candidate.props?.["data-word-test-phrase"] === "her reflection");
    assert.ok(phrase, "the phrase's block");
    assert.match(text(phrase), /only with it, at every seed: second woman/);
    const pairs = renderedNodes(phrase, (candidate) => candidate.props?.["data-word-test-pair"] !== undefined);
    assert.deepEqual(pairs.map((pair) => pair.props["data-word-test-pair"]), [99, 4242]);
    assert.deepEqual(renderedNodes(pairs[1], (candidate) => candidate.type === "img").map((img) => img.props.src), [`/api/lab/runs/${RUN(1)}/poster?w=640`, `/api/lab/runs/${RUN(3)}/poster?w=640`], "the take with the phrase beside the take without it");
    assert.match(text(pairs[1]), /Only with it\s*:\s*second woman/);
    assert.match(text(pairs[1]), /Only without it\s*:\s*nothing/);
    assert.match(text(pairs[1]), /Faces \(face_census\.py\): 2 → 1 \(-1\)/, "a reading made before 2026-12-06 keeps its face count");
    assert.doesNotMatch(text(pairs[0]), /Faces/, "a reading with no face count shows none");
    assert.match(text(pairs[0]), /People the reader listed: \d → \d/);
    assert.match(text(tree), /4 of 4 finished versions read/);

    await clickRendered(renderedButton(tree, "Read the pictures (3)"));
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    tree = draw();
    assert.deepEqual(requests.filter((request) => request.method === "POST").map((request) => request.url), [`/api/word-test/${LADDER}`]);
    const [reading] = renderedNodes(tree, (candidate) => candidate.type === "button" && /^Reading 1 of 3/.test(renderedText(candidate).trim()));
    assert.ok(reading, "the reading's progress");
    assert.equal(reading.props.disabled, true, "and no second press while it reads");
  } finally {
    runtime.dispose();
  }
});

/*
 * WHICH WORDS READ EACH SIDE (2026-11-22). The reader's words have versions (word-test-objects v1, v2), a cell read with
 * any of them counts as read, so a pair can hold two; and a reading cut short keeps only what the reader listed before
 * it looped. Both are said beside the lists, and the earlier words are shown under the current ones.
 */
test("the results say which version of the reader's words read each side, say when a reading was cut, and show the earlier words", async () => {
  const V1 = "1".repeat(64), V2 = "3".repeat(64);
  const versions = { [V1]: 1, [V2]: 2 };
  const view = resultsView();
  const cells = [
    { ordinal: 0, arm: 0, requestedSeed: 4242, runId: RUN(1), status: "succeeded", receiptSeed: 4242 },
    { ordinal: 1, arm: 0, requestedSeed: 99, runId: RUN(2), status: "succeeded", receiptSeed: 99 },
    { ordinal: 2, arm: 1, requestedSeed: 4242, runId: RUN(3), status: "succeeded", receiptSeed: 4242 },
    { ordinal: 3, arm: 1, requestedSeed: 99, runId: RUN(4), status: "succeeded", receiptSeed: 99 },
  ];
  const readings = [
    read(RUN(1), ["woman", "person", "frozen stream", "second woman"], [1, 2, 2]),
    { ...read(RUN(3), ["woman", "person", "frozen stream"], [1, 1, 1]), instructionSha256: V2, cut: true },
    { ...read(RUN(2), ["woman", "person", "second woman"], [2, 2, 2]), instructionSha256: V2 },
    { ...read(RUN(4), ["woman", "person"], [1, 1, 1]), instructionSha256: V2 },
  ];
  const current = {
    ...view,
    instructions: { still: "list things once (still)", clip: "list things once (clip)", preset: { id: "word-test-objects", version: 2 }, earlier: [{ version: 1, still: "list things (still)", clip: "list things (clip)" }] },
    comparison: wordTest.labWordTestComparison(SPEC, cells, readings, versions), unread: 0,
  };
  intercept((url) => {
    if (url === `/api/word-test/${LADDER}`) return Response.json(current);
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/word-test-results"] });
  try {
    const { LabWordTestResults } = await runtime.load("@/components/rnd/lab/word-test-results");
    const draw = () => runtime.render(LabWordTestResults, { ladderId: LADDER, ladderActive: false });
    draw();
    await runtime.flushEffects();
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const tree = draw();
    const pairs = renderedNodes(tree, (candidate) => candidate.props?.["data-word-test-pair"] !== undefined);
    const notes = (pair) => renderedNodes(pair, (candidate) => candidate.props?.["data-word-test-reader-note"] !== undefined).map((node) => renderedText(node).replace(/\s+/g, " ").trim());
    assert.deepEqual(pairs.map((pair) => pair.props["data-word-test-pair"]), [99, 4242]);
    assert.deepEqual(notes(pairs[0]), ["Both read with the reader's v2 words."]);
    assert.deepEqual(notes(pairs[1]), [
      "Read in different words: the reader's v1 with it, v2 without it. A list difference may come from the words; the pictures decide.",
      "Cut short (without it): the reader began repeating itself until its budget ran out, so only what it listed before the repeats is used, and anything it never reached is missing.",
    ]);
    const [earlier] = renderedNodes(tree, (candidate) => candidate.props?.["data-word-test-reader-version"] === 1);
    assert.ok(earlier, "the earlier words are shown");
    assert.match(text(earlier), /v1, which earlier readings were asked with: a still\s*list things \(still\)\s*a clip\s*list things \(clip\)/);
    assert.match(text(tree), /word-test-objects v2, a still\s*list things once \(still\)/);
  } finally {
    runtime.dispose();
  }
});
