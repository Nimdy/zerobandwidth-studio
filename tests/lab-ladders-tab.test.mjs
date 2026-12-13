/**
 * THE LADDERS TAB, mounted with HTTP intercepted (lab plan step 7).
 *
 * Driven through the real component and its real callbacks, fed the REAL
 * offer the server builds for the DGX Spark, so the knobs it offers are the
 * Lab fork's own Declared Slots and its precision twin. What is held:
 *  - Preview asks the server to plan (dryRun) and nothing else; Start sends
 *    the same bases, arms and seeds, and is not offered before a plan;
 *  - an arm is one knob and one value: typed numbers, ticked named values
 *    (the base's own left out), the precision twin, or a template's rungs;
 *  - the seeds per arm and the extra seeds are what is sent;
 *  - a ladder's grid is arms x seeds, Stop and Resume reach their routes, a
 *    cell opens its Run and a row opens Compare as the control and the arm
 *    at each seed;
 *  - a finished take's "Ladder from this take" hands it over as the base;
 *  - the bases are chosen in the take picker (any finished take, not the
 *    newest 120), locked to finished takes on the ladder's package.
 * The server side of every route is tests/lab-ladder-runner.test.mjs.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const plan = await import("@/lib/lab/lab-ladder-plan");
const { LTX25_LAB_STAGE2_LADDERS } = await import("@/lib/comfy/ltx25-lab-packages");

const OFFERS = labModeOffers("dgx-spark");
const BASE = "11111111-2222-4333-8444-555555555555";
const OTHER = "22222222-2222-4333-8444-555555555555";
const LADDER = "33333333-2222-4333-8444-555555555555";
const RUN = (n) => `${String(n).padStart(8, "0")}-2222-4333-8444-555555555555`;
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const vendorPython = LTX25_LAB_STAGE2_LADDERS.find((ladder) => ladder.id === "vendor-python-4").sigmas;
const house = LTX25_LAB_STAGE2_LADDERS[0].sigmas;

function listing(runId, packageId = "ltx25-lab-i2v-two-stage") {
  return {
    runId, mode: "i2v", packageId, sourceSha256: "d".repeat(64), prompt: "the tide comes in", seed: 4242,
    parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: null,
    createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:00:00Z", status: "succeeded", lastError: null, startedAt: null, finishedAt: null,
    output: { ref: { filename: `${runId}.mp4`, subfolder: `video/lab/${runId}`, type: "output" }, sha256: "e".repeat(64), byteLength: 1, mediaKind: "video" },
    memoryPolicy: null,
  };
}

const SPEC = {
  version: 1, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "ltx25-lab-i2v-two-stage@sha256:1", templateId: null,
  bases: [{ index: 0, runId: BASE, seed: 4242, label: "the tide comes in" }],
  arms: [
    { index: 0, knob: "control", value: null, packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "x", label: "Control (the base, unchanged)", rung: null },
    { index: 1, knob: "slot:saveCrf", value: 12, packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "x", label: "Save quality (x264 CRF): 12", rung: null },
  ],
  extraSeeds: [99],
  cells: [
    { ordinal: 0, base: 0, arm: 0, seed: 4242 }, { ordinal: 1, base: 0, arm: 0, seed: 99 },
    { ordinal: 2, base: 0, arm: 1, seed: 4242 }, { ordinal: 3, base: 0, arm: 1, seed: 99 },
  ],
  verification: [{ base: 0, arm: 1, differences: ["slot:saveCrf"], derived: [] }],
};

function ladderRow(state, extra = {}) {
  return { ladderId: LADDER, name: "save", templateId: null, spec: SPEC, specSha256: "f".repeat(64), cellCount: 4, state, cursor: 3, cursorAttempt: 1, terminalReason: state === "halted" ? "halted: guardian refused cell 4 of 4 (Save quality (x264 CRF): 12, seed 99): BF16 LTX OOM-killed ComfyUI" : null, waiting: null, createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:00:00Z", finishedAt: null, done: 3, ...extra };
}

function view(state) {
  const run = (n, status = "succeeded") => ({ runId: RUN(n), status, lastError: null, output: status === "succeeded" ? listing(RUN(n)).output : null, startedAt: null, finishedAt: null });
  return {
    ladder: ladderRow(state),
    done: 3,
    cells: [
      { ordinal: 0, base: 0, arm: 0, seed: 4242, attempts: [{ attempt: 1, runId: RUN(1), status: "succeeded", lastError: null }], run: run(1) },
      { ordinal: 1, base: 0, arm: 0, seed: 99, attempts: [{ attempt: 1, runId: RUN(2), status: "succeeded", lastError: null }], run: run(2) },
      { ordinal: 2, base: 0, arm: 1, seed: 4242, attempts: [{ attempt: 1, runId: RUN(3), status: "succeeded", lastError: null }], run: run(3) },
      { ordinal: 3, base: 0, arm: 1, seed: 99, attempts: [{ attempt: 1, runId: RUN(4), status: "failed", lastError: "refused" }], run: run(4, "failed") },
    ],
  };
}

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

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

function routes({ state = "halted", refuse = null } = {}) {
  return (url, init) => {
    if (url === "/api/lab/ladders?limit=50") return Response.json({ ladders: [ladderRow(state)], templates: plan.LAB_LADDER_TEMPLATES });
    if (url.startsWith("/api/lab/runs?ids=")) return Response.json({ runs: new URL(url, "http://x").searchParams.get("ids").split(",").map((id) => tile(id)) });
    if (url === `/api/lab/runs/${BASE}`) return Response.json({ run: listing(BASE), intent: { slotValues: { saveCrf: 23, stage2Ladder: house, width: 1920 } } });
    if (url === "/api/lab/ladders" && init.method === "POST") {
      const body = JSON.parse(init.body);
      if (refuse) return Response.json({ error: refuse }, { status: 409 });
      return Response.json({ ladder: body.dryRun ? null : ladderRow("running"), spec: SPEC, name: body.name ?? "save" }, { status: body.dryRun ? 200 : 202 });
    }
    if (url === `/api/lab/ladders/${LADDER}`) return Response.json(view(state));
    if (url === `/api/lab/ladders/${LADDER}/stop` && init.method === "POST") return Response.json({ ladder: ladderRow("stopping") });
    if (url === `/api/lab/ladders/${LADDER}/resume` && init.method === "POST") return Response.json({ ladder: ladderRow("running") }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
}

async function mount(handler, props = {}) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/ladders-tab"] });
  const { LabLaddersTab } = await runtime.load("@/components/rnd/lab/ladders-tab");
  const log = { opened: [], compared: [], consumed: 0 };
  const draw = () => runtime.render(LabLaddersTab, {
    offers: OFFERS,
    onOpenRun: (id) => log.opened.push(id),
    onCompare: (ids) => log.compared.push(ids),
    onBaseConsumed: () => { log.consumed += 1; },
    ...props,
  });
  draw();
  await runtime.flushEffects();
  const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
  await settle();
  return { runtime, draw, requests, log, settle };
}

const node = (tree, label) => {
  const [found] = renderedNodes(tree, (candidate) => candidate.props?.["aria-label"] === label);
  assert.ok(found, `no ${label}`);
  return found;
};
const checkbox = (tree, text) => {
  const [label] = renderedNodes(tree, (candidate) => candidate.type === "label" && renderedText(candidate).includes(text));
  assert.ok(label, `no checkbox for ${text}`);
  const [input] = renderedNodes(label, (candidate) => candidate.type === "input");
  return input;
};
const posts = (client) => client.requests.filter((request) => request.method === "POST").map((request) => [request.url, request.body]);
/* A take as the picker hands it back (the slim row of GET /api/lab/runs?fields=tile). */
function tile(runId, packageId = "ltx25-lab-i2v-two-stage") {
  const full = listing(runId, packageId);
  return {
    runId, mode: full.mode, packageId, seed: full.seed, status: full.status, createdAt: full.createdAt, startedAt: null, finishedAt: null, settledAt: null,
    starred: false, tags: [], hasNote: false, promptPreview: full.prompt, promptCut: { start: false, end: false }, promptBytes: 17,
    parentRunId: null, relation: null, variedKnob: null, output: { ref: full.output.ref, sha256: full.output.sha256, mediaKind: "video" }, lastError: null, children: 0, verdicts: 0,
  };
}
const picker = (tree) => {
  const [found] = renderedNodes(tree, (candidate) => candidate.type === "opaque-component" && candidate.props.component === "@/components/rnd/lab/take-browser/take-picker:LabTakePicker");
  assert.ok(found, "the take picker");
  return found;
};

/* A "What do you want to find out?" card, by the start of its title. */
const goalCard = (tree, title) => {
  const [found] = renderedNodes(tree, (candidate) => candidate.type === "button" && candidate.props.role === "radio" && renderedText(candidate).trim().startsWith(title));
  assert.ok(found, `no goal card ${title}`);
  return found;
};
const startButtons = (tree) => renderedNodes(tree, (candidate) => candidate.type === "button" && /^Start \d+ renders$/.test(renderedText(candidate).trim()));
async function chooseGoal(client, title) {
  await clickRendered(goalCard(client.draw(), title));
  return client.settle();
}

async function chooseBase(client, runId = BASE) {
  picker(client.draw()).props.onPick([tile(runId)]);
  return client.settle();
}

test("Preview plans on the server and admits nothing; Start sends the same bases, arms and seeds and is not offered before a plan", async () => {
  const client = await mount(routes());
  try {
    assert.equal(picker(client.draw()).props.lock, "is:succeeded is:take", "before a base, any finished take");
    let tree = await chooseBase(client);
    assert.equal(startButtons(tree).length, 0, "no Start before a plan");
    assert.equal(picker(tree).props.lock, "is:succeeded is:take pkg:=ltx25-lab-i2v-two-stage", "then only finished takes on the first base's package can join it");
    assert.equal(picker(tree).props.max, 3, "up to four bases in all");
    assert.deepEqual(picker(tree).props.picked, [BASE]);
    tree = await chooseGoal(client, "Another setting");
    node(tree, "Knob to step").props.onChange({ target: { value: "slot:saveCrf" } });
    tree = await client.settle();
    assert.match(text(tree), /Save quality \(x264 CRF\) \(now 23\)/, "the base's own value is shown beside the knob");
    node(tree, "Values to try").props.onChange({ target: { value: "12, 16 23" } });
    node(client.draw(), "Ladder name").props.onChange({ target: { value: "save" } });
    const seeds = renderedNodes(client.draw(), (candidate) => candidate.type === "span" && renderedText(candidate).includes("Seeds: the take's own seed"));
    const extra = Number(renderedText(seeds[0]).match(/then (\d+)/)[1]);
    const [cost] = renderedNodes(client.draw(), (candidate) => candidate.props?.["data-ladder-cost"] !== undefined);
    assert.match(text(cost), /^6 renders \(the take × 3 versions × 2 seeds\), one at a time\. Your other renders wait behind it\.$/, "the cost before anything is planned; no time without the take's own render time");
    await clickRendered(renderedButton(client.draw(), "Check the plan"));
    tree = await client.settle();
    assert.deepEqual(posts(client), [["/api/lab/ladders", {
      baseRunIds: [BASE],
      extraSeeds: [extra],
      name: "save",
      dryRun: true,
      arms: [{ knob: "slot:saveCrf", value: 12 }, { knob: "slot:saveCrf", value: 16 }],
    }]], "one arm per value, the base's own 23 left out");
    assert.match(text(tree), /save\s*: 4 renders, one at a time, 1 take/);
    assert.match(text(tree), /The take, unchanged · at its own seed this makes the take again exactly/);
    assert.match(text(tree), /✓ checked: only this setting changes \(slot:saveCrf\)/);
    await clickRendered(renderedButton(tree, "Start 4 renders"));
    await client.settle();
    const [, started] = posts(client);
    assert.deepEqual(started[1], { ...posts(client)[0][1], dryRun: false }, "Start sends exactly what was previewed");
    assert.ok(client.requests.some((request) => request.url === `/api/lab/ladders/${LADDER}`), "the new ladder opens");
  } finally {
    client.runtime.dispose();
  }
});

test("named values, the precision twin, a template and the seed count are what is sent; a refusal is shown in the server's words", async () => {
  const client = await mount(routes({ refuse: "Arm 1: the compiled graphs differ in 2 places (slot:saveCrf, slot:stage2Seed), not exactly slot:saveCrf." }));
  try {
    let tree = await chooseBase(client);
    tree = await chooseGoal(client, "Another setting");
    node(tree, "Knob to step").props.onChange({ target: { value: "slot:stage2Ladder" } });
    tree = await client.settle();
    assert.ok(!text(tree).includes("House · 3 steps from 0.85 (ComfyUI blueprint)"), "the base's own ladder is not an arm");
    checkbox(tree, "Vendor Python").props.onChange();
    node(client.draw(), "Seeds per arm").props.onChange({ target: { value: "1" } });
    await clickRendered(renderedButton(client.draw(), "Check the plan"));
    tree = await client.settle();
    assert.deepEqual(posts(client).at(-1)[1], { baseRunIds: [BASE], extraSeeds: [], dryRun: true, arms: [{ knob: "slot:stage2Ladder", value: vendorPython }] });
    assert.match(text(tree), /the compiled graphs differ in 2 places/, "the server's refusal, verbatim");

    node(tree, "Knob to step").props.onChange({ target: { value: "package" } });
    node(client.draw(), "Seeds per arm").props.onChange({ target: { value: "3" } });
    await client.settle();
    await clickRendered(renderedButton(client.draw(), "Roll the extra seeds"));
    await clickRendered(renderedButton(client.draw(), "Check the plan"));
    const precision = posts(client).at(-1)[1];
    assert.deepEqual(precision.arms, [{ knob: "package", value: "ltx25-lab-i2v-two-stage-bf16" }]);
    assert.equal(precision.extraSeeds.length, 2, "three seeds per arm: the base's and two more");

    tree = await chooseGoal(client, "Which quality settings look better?");
    assert.match(text(tree), /R1 as written changes two levers at once/, "the template says what it cannot express");
    await clickRendered(renderedButton(tree, "Check the plan"));
    const templated = posts(client).at(-1)[1];
    assert.equal(templated.templateId, plan.LAB_OWNER_QUALITY_LADDER.id);
    assert.equal(templated.arms, undefined, "a template's rungs come from the server");
  } finally {
    client.runtime.dispose();
  }
});

test("a ladder's grid is arms by seeds; Resume and Stop reach their routes; a cell opens its Run and a row opens Compare", async () => {
  const client = await mount(routes({ state: "halted" }));
  try {
    const [row] = renderedNodes(client.draw(), (candidate) => candidate.type === "button" && candidate.props["aria-pressed"] === false && renderedText(candidate).includes("save"));
    await clickRendered(row);
    let tree = await client.settle();
    assert.match(text(tree), /halted: guardian refused cell 4 of 4/);
    assert.match(text(tree), /Resume tries the refused render again as a new take/);
    assert.match(text(tree), /paused: needs you/, "a halted ladder says it needs you");
    assert.match(text(tree), /seed 4242 \(the take's own\)/);
    assert.equal(renderedNodes(tree, (candidate) => candidate.type === "video").length, 3, "three cells rendered, one refused");
    const [cell] = renderedNodes(tree, (candidate) => candidate.type === "button" && renderedText(candidate).trim().startsWith(RUN(3).slice(0, 8)));
    await clickRendered(cell);
    assert.deepEqual(client.log.opened, [RUN(3)]);
    await clickRendered(renderedButton(tree, "Compare with the take"));
    assert.deepEqual(client.log.compared, [[RUN(1), RUN(3), RUN(2)]], "the control and the arm at each seed, control first; the refused cell is left out");
    await clickRendered(renderedButton(client.draw(), "Resume from render 4"));
    assert.deepEqual(posts(client), [[`/api/lab/ladders/${LADDER}/resume`, null]]);
  } finally {
    client.runtime.dispose();
  }
  const running = await mount(routes({ state: "running" }));
  try {
    const [row] = renderedNodes(running.draw(), (candidate) => candidate.type === "button" && candidate.props["aria-pressed"] === false && renderedText(candidate).includes("save"));
    await clickRendered(row);
    await running.settle();
    await clickRendered(renderedButton(running.draw(), "Stop the ladder"));
    assert.deepEqual(posts(running), [[`/api/lab/ladders/${LADDER}/stop`, null]]);
  } finally {
    running.runtime.dispose();
  }
});

test("a finished take handed over from a result becomes the ladder's base", async () => {
  const client = await mount(routes(), { baseRunIds: [BASE] });
  try {
    const tree = await client.settle();
    assert.match(text(tree), new RegExp(`${BASE.slice(0, 8)} · ltx25-lab-i2v-two-stage · seed 4242`), "the base is listed, read by id");
    assert.ok(renderedNodes(tree, (candidate) => candidate.type === "button" && candidate.props["aria-label"] === `Remove base ${BASE.slice(0, 8)}`).length === 1);
    assert.equal(client.log.consumed, 1, "the hand-off is consumed once");
  } finally {
    client.runtime.dispose();
  }
});

test("a finished take offers 'Ladder from this take', which hands its id over", async () => {
  const finished = listing(BASE);
  const requests = intercept((url) => {
    if (url === `/api/lab/runs/${BASE}`) return Response.json({ run: finished, intent: null, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result"] });
  try {
    const { LabVideoResult } = await runtime.load("@/components/rnd/lab/video-result");
    const handed = [];
    const draw = () => runtime.render(LabVideoResult, { runId: BASE, offers: OFFERS, onAdmitted() {}, onLadder: (id) => handed.push(id) });
    draw();
    await runtime.flushEffects();
    await clickRendered(renderedButton(draw(), "Ladder from this take"));
    assert.deepEqual(handed, [BASE]);
    assert.equal(requests.filter((request) => request.method === "POST").length, 0, "handing over admits nothing");
  } finally {
    runtime.dispose();
  }
});

test("the quality ladder lists only takes on its package and says how to make one; an older take handed over still steers the knobs", async () => {
  const client = await mount(routes());
  try {
    const tree = await chooseGoal(client, "Which quality settings look better?");
    assert.equal(picker(tree).props.lock, `is:succeeded is:take pkg:=${plan.LAB_OWNER_QUALITY_LADDER.basePackageId}`, "the picker offers only takes on the template's package: a House take cannot be its base");
    assert.equal(picker(tree).props.lockLabel, `finished takes on ${plan.LAB_OWNER_QUALITY_LADDER.basePackageId}`);
    assert.match(text(tree), /It changes the settings of ltx25-lab-i2v-two-stage ?, so the take must be made on that engine: in Image → Video, render with the Custom preset left unchanged/);
  } finally {
    client.runtime.dispose();
  }

  /* A take older than the candidate list, handed over from a result: read on its own, it still names its package and knobs. */
  const OLD = "44444444-2222-4333-8444-555555555555";
  const older = await mount((url, init) => {
    if (url === `/api/lab/runs/${OLD}`) return Response.json({ run: listing(OLD), intent: { slotValues: { saveCrf: 23, stage2Ladder: house, width: 1920 } } });
    return routes()(url, init);
  }, { baseRunIds: [OLD] });
  try {
    let tree = await older.settle();
    assert.match(text(tree), new RegExp(`${OLD.slice(0, 8)} · `), "the handed-over take is listed and chosen");
    tree = await chooseGoal(older, "Another setting");
    const knobs = renderedNodes(node(tree, "Knob to step"), (candidate) => candidate.type === "option").map((option) => option.props.value);
    assert.ok(knobs.includes("slot:saveCrf"), "its package's knobs are offered although it is not in the newest 120");
  } finally {
    older.runtime.dispose();
  }
});

/*
 * A CELL WHOSE TAKE WAS DELETED (review of 2026-09-28: the grid drew a purged cell's old output as a broken
 * picture, looked the same for a trashed one, and "Compare with control" handed the purged take to Compare).
 * Break-tested: the grid without the purgedAt branch (red: a picture is drawn for it); runOf without the
 * purgedAt check (red: the deleted cell is compared).
 */
test("a cell whose take was deleted is drawn as deleted with its receipt, a trashed one says so, and neither deleted one is compared", async () => {
  const base = routes({ state: "completed" });
  const deletedView = () => {
    const shown = view("completed");
    const purgedAt = "2026-09-28T16:36:52.176Z";
    shown.cells[2] = { ...shown.cells[2], run: { ...shown.cells[2].run, output: null, purgedAt, trashedAt: "2026-09-28T10:00:00.000Z" } };
    shown.cells[1] = { ...shown.cells[1], run: { ...shown.cells[1].run, trashedAt: "2026-09-28T10:00:00.000Z", purgedAt: null } };
    shown.cells[3] = { ...shown.cells[3], run: { ...listing(RUN(4)), runId: RUN(4), status: "succeeded", lastError: null, startedAt: null, finishedAt: null, trashedAt: null, purgedAt: null } };
    return shown;
  };
  const client = await mount((url, init) => (url === `/api/lab/ladders/${LADDER}` ? Response.json(deletedView()) : base(url, init)));
  try {
    const [row] = renderedNodes(client.draw(), (candidate) => candidate.type === "button" && candidate.props["aria-pressed"] === false && renderedText(candidate).includes("save"));
    await clickRendered(row);
    const tree = await client.settle();
    const [gone] = renderedNodes(tree, (candidate) => candidate.props?.["data-ladder-cell-deleted"] === RUN(3));
    assert.ok(gone, "the deleted cell is drawn as deleted");
    assert.equal(gone.props.href, `/runs/${RUN(3)}`, "and links to its receipt");
    assert.match(text(gone), /deleted 2026-09-28 · receipt ↗/);
    assert.equal(renderedNodes(gone, (candidate) => candidate.type === "video" || candidate.type === "img").length, 0, "no picture for a file that is gone");
    assert.ok(renderedNodes(tree, (candidate) => candidate.props?.["data-ladder-cell-trashed"] !== undefined).length === 1, "the trashed cell says it is in the Trash");
    await clickRendered(renderedButton(tree, "Compare with the take"));
    assert.deepEqual(client.log.compared, [[RUN(1), RUN(2), RUN(4)]], "the deleted cell is left out of Compare");
  } finally {
    client.runtime.dispose();
  }
  /* Every cell of the arm deleted: nothing of it is left to compare, so the row offers no Compare (it would be the control against itself). */
  const allGone = await mount((url, init) => {
    if (url !== `/api/lab/ladders/${LADDER}`) return base(url, init);
    const shown = deletedView();
    shown.cells[3] = { ...shown.cells[3], run: { ...shown.cells[3].run, output: null, purgedAt: "2026-09-28T16:40:00.000Z", trashedAt: "2026-09-28T10:00:00.000Z" } };
    return Response.json(shown);
  });
  try {
    const [row] = renderedNodes(allGone.draw(), (candidate) => candidate.type === "button" && candidate.props["aria-pressed"] === false && renderedText(candidate).includes("save"));
    await clickRendered(row);
    const tree = await allGone.settle();
    assert.equal(renderedNodes(tree, (candidate) => candidate.type === "button" && renderedText(candidate) === "Compare with the take").length, 0);
  } finally {
    allGone.runtime.dispose();
  }
});

/*
 * "WHICH SAVE POINT LOOKS BEST?" (2026-11-15, owner: "cant we do more training ... until I see one that I love"). A take
 * made with a trained character offers its training run's OTHER save points as versions: same subject, same trigger,
 * only the weights change. Another run's checkpoint, or another subject's, is never offered. The page says what the
 * ladder will cost before anything is planned, timed from the take's own render.
 */
const LORA = (fill) => `cockpit/${fill.repeat(32)}.safetensors`;
const TRAINING_RUN = "93b8d96b-20c9-4727-8dd1-7ec6ec5f4965";
const trained = (fill, step, extra = {}) => ({
  sha256: fill.repeat(32), byteLength: 1, locator: `loras/${LORA(fill)}`, subject: "Bandwidth", engineFamily: "ltx25-22b",
  baseSha256: "792a2bad501ca03262c0bc2ce7a2949e85b142ce18e30894aad5bc849c8e7584", trigger: "hband", licence: "ltx-2.x-community",
  state: "candidate", stateReason: "imported", stateChangedAt: "2026-11-13T20:00:00.000Z",
  provenance: { path: "x", trainingRunId: TRAINING_RUN, checkpointStep: step, datasetSha256: null, recipeSha256: null },
  header: { headerLength: 1, tensors: 960, ranks: [32], dtypes: ["BF16"], targets: 480, audioTargets: 0, metadata: {} },
  keyMap: { source: "test", bases: [] }, importedAt: "2026-11-13T20:00:00.000Z", ...extra,
});
const STEPS = { "a1": 1000, "a2": 900, "a3": 800, "a4": 700, "a5": 600, "a6": 500, "a7": 100 };
const ADAPTERS = [
  ...Object.entries(STEPS).map(([fill, step]) => trained(fill, step)),
  trained("b1", 800, { provenance: { path: "x", trainingRunId: "ca1908e0-0000-4000-8000-000000000000", checkpointStep: 800, datasetSha256: null, recipeSha256: null } }),
  trained("b2", 800, { subject: "Wisp", trigger: "wspx" }),
];
const T2V = "ltx25-lab-t2v-two-stage-adapter";
/* The take as the picker hands it back: three minutes from start to finish. */
const trainedTile = () => ({ ...tile(BASE, T2V), mode: "t2v", startedAt: "2026-11-15T08:00:00.000Z", finishedAt: "2026-11-15T08:03:00.000Z" });
async function chooseTrainedBase(client) {
  picker(client.draw()).props.onPick([trainedTile()]);
  await client.settle();
  return client.settle();
}
function adapterRoutes() {
  const base = routes();
  return (url, init) => {
    if (url.startsWith("/api/lab/runs?ids=")) return Response.json({ runs: [trainedTile()] });
    if (url === `/api/lab/runs/${BASE}`) return Response.json({ run: { ...listing(BASE, T2V), mode: "t2v" }, intent: { slotValues: { adapter: LORA("a1"), adapterStrength: 1, width: 1920 } } });
    if (url === "/api/adapters?state=candidate,available&engineFamily=ltx25-22b") return Response.json({ adapters: ADAPTERS });
    return base(url, init);
  };
}

test("a take with a trained character offers its training run's other save points, and the plan sends exactly the ticked ones", async () => {
  const client = await mount(adapterRoutes());
  try {
    let tree = await chooseTrainedBase(client);
    const card = goalCard(tree, "Which save point of Bandwidth's training looks best?");
    assert.equal(card.props.disabled, false);
    assert.match(text(card), /7 save points in run 93b8d96b; this take uses step 1000\./);
    tree = await chooseGoal(client, "Which save point of Bandwidth's training looks best?");
    const offered = renderedNodes(tree, (candidate) => candidate.type === "label" && /^step \d+$/.test(text(candidate).trim())).map((label) => text(label).trim());
    assert.deepEqual(offered, ["step 900", "step 800", "step 700", "step 600", "step 500", "step 100"], "the same run only, the most trained first, the take's own step left out; another run's and another subject's step 800 are not offered");
    const ticked = offered.filter((label) => checkbox(tree, label).props.checked);
    assert.deepEqual(ticked, ["step 900", "step 700", "step 500"], "three to begin with, spread across the later half of the run");
    checkbox(tree, "step 700").props.onChange();
    tree = await client.settle();
    const [cost] = renderedNodes(tree, (candidate) => candidate.props?.["data-ladder-cost"] !== undefined);
    assert.match(text(cost), /^6 renders \(the take × 3 versions × 2 seeds\), one at a time, about 18 min judging by the take you started from\./);
    await clickRendered(renderedButton(tree, "Check the plan"));
    await client.settle();
    assert.deepEqual(posts(client).at(-1)[1].arms, [{ knob: "slot:adapter", value: LORA("a2") }, { knob: "slot:adapter", value: LORA("a6") }]);
  } finally {
    client.runtime.dispose();
  }
});

test("the strength question starts from three values around the take's own, and a take with no character offers neither character question", async () => {
  const client = await mount(adapterRoutes());
  try {
    await chooseTrainedBase(client);
    const tree = await chooseGoal(client, "How strongly should Bandwidth's adapter apply?");
    assert.equal(node(tree, "Values to try").props.value, "0.5, 0.75, 1.25");
    await clickRendered(renderedButton(tree, "Check the plan"));
    await client.settle();
    assert.deepEqual(posts(client).at(-1)[1].arms, [0.5, 0.75, 1.25].map((value) => ({ knob: "slot:adapterStrength", value })));
  } finally {
    client.runtime.dispose();
  }
  const plain = await mount(routes());
  try {
    const tree = await chooseBase(plain);
    for (const title of ["Which save point of a character's training looks best?", "How strongly should a character's adapter apply?"]) {
      const card = goalCard(tree, title);
      assert.equal(card.props.disabled, true);
      assert.match(text(card), /Needs a take with a trained character in it/);
    }
    assert.ok(!plain.requests.some((request) => request.url.startsWith("/api/adapters")), "no adapter read for a take without one");
  } finally {
    plain.runtime.dispose();
  }
});

test("the plain-word helpers: save points of one run, strengths, render counts and time", async () => {
  const form = await import("@/lib/lab/lab-ladder-form");
  assert.equal(form.labLadderCheckpointGoal(undefined, ADAPTERS), null, "no adapter on the take");
  assert.equal(form.labLadderCheckpointGoal(LORA("ff"), ADAPTERS), null, "an adapter the list does not hold");
  assert.equal(form.labLadderCheckpointGoal(LORA("b2"), ADAPTERS), null, "a run with no other save point");
  const noRun = [trained("c1", 1000, { provenance: { path: "x", trainingRunId: null, checkpointStep: 1000, datasetSha256: null, recipeSha256: null } }), trained("c2", 900)];
  assert.equal(form.labLadderCheckpointGoal(LORA("c1"), noRun), null, "an import that recorded no training run");
  const goal = form.labLadderCheckpointGoal(LORA("a5"), ADAPTERS);
  assert.equal(goal.baseLabel, "step 600");
  assert.deepEqual(goal.suggested, [LORA("a1"), LORA("a3"), LORA("a6")], "from step 600: 1000, 800 and 500");
  assert.deepEqual(form.labLadderStrengthSuggestions(1), [0.5, 0.75, 1.25]);
  assert.deepEqual(form.labLadderStrengthSuggestions(0.75), [0.5, 1, 1.25]);
  assert.deepEqual(form.labLadderStrengthSuggestions(undefined), [0.5, 0.75, 1.25]);
  assert.equal(form.labLadderRunCount(2, 3, 2), 16);
  assert.equal(form.labLadderDuration(8, 180), "about 24 min");
  assert.equal(form.labLadderDuration(40, 600), "about 6.5 hours");
  assert.equal(form.labLadderDuration(8, null), null);
});
