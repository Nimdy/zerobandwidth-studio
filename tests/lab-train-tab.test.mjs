/**
 * THE LAB'S TRAIN TAB, THE TRAINING STUDIO (issue #181, slice 2), mounted
 * with HTTP intercepted and answered in the real routes' shapes (the routes
 * themselves run for real in tests/training-set-routes.test.mjs,
 * training-set-studio.test.mjs, training-studio-start.test.mjs,
 * training-job.test.mjs, training-live-route.test.mjs and
 * training-columns-route.test.mjs, and the adapter routes in
 * adapter-registry.test.mjs).
 *
 * What is held:
 *   1. Brief: a set is made with the trigger exactly as typed; the judging
 *      words are stored exactly as typed or copied from a take (the trigger is
 *      inserted only by the Insert button), with the seeds, look target and
 *      before reel, in one PATCH;
 *   2. Set: picked takes are added one POST each, in order, with the words
 *      the artist typed, stopping at the first refusal and showing it verbatim;
 *      an item's Save sends its caption, role, why and tags in one PATCH;
 *      Replace in captions sends one PATCH per changed item;
 *   3. Run: the sheet's labelled button only opens a confirm; Start is the
 *      confirm's, and it sends the set, the recipe and the preview plan built
 *      from the Brief's words and seeds; every GPU button on the status line
 *      opens a confirm with its cost and only the confirm's button reaches the
 *      stop or resume route; Resume is not offered while another run holds
 *      the one training slot; a refused run shows the refusal verbatim with no
 *      button that starts or resumes;
 *   4. every preview carries data-provenance="preview" and the stamp says
 *      PREVIEW and UNJUDGED;
 *   5. Use: one save point on show, chosen from the artist's Judge verdicts when there are any (the reason starts in
 *      their words, the winning take plays), Finalize sends the state and the reason, Try opens Text → Video with that
 *      exact SHA, and a save point nothing judged sends the artist to Judge;
 *   6. a faceless subject is judged by eye: its Brief says so;
 *   7. the Lab queue line names a training run for what it is (kept from the
 *      minimal tab's tests);
 *   8. (review of 2026-09-28) the Brief's bar is the subject's own, with a
 *      measured tag only where one was measured on it; every sentence is in
 *      the subject's own words; the home reads the run that trains (whose,
 *      the step, the estimated finish) and opens it; the sheet names each
 *      licence for what it covers; the light box takes a comma; previews off
 *      sends no plan and refuses nothing; a refused Resume offers Resume
 *      again behind its confirm; a Before cell hands its words and seed to
 *      Text → Video.
 *
 * Break-tested 2026-09-28 by hand, each seen red and restored: the sheet's
 * button posting Start itself (3 red: a POST before any confirm); the status
 * line's Stop now posting without its confirm (3 red); the Brief inserting
 * the trigger on "Start from a take's words" (1 red); the add loop carrying
 * on past a refusal (2 red); PreviewImage without data-provenance (4 red);
 * Resume enabled while another run holds the slot (3 red).
 * Break-tested 2026-09-28 (review of the Studio), each seen red, restored:
 * every subject given Bandwidth's bar (the bar test and the words test red);
 * the height line naming Zero, and the home's "Write her brief" (the words
 * test red); the home reading no run (the home test red); the old licence
 * line (the licence test red); the light box re-joined from its parsed list
 * ("nightneon", red); the sheet sending an off plan with its cells, alone and
 * with the server's check of an off plan's cells (red both ways); the
 * refused Resume read as a refused Start (red); the Before hand-off without
 * its words (red).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { TRAINING_RECIPES } = await import("@/lib/training/training-recipes");
const { parseTrainingSetAudit, TRAINING_AUDIT_TRANSFORM, TRAINING_AUDIT_MODELS } = await import("@/lib/training/training-set-audit");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const STILLS_RECIPE_DIGEST = stableJsonSha256(TRAINING_RECIPES.find((recipe) => recipe.id === "ltx25-subject-stills-v2"));
const { lintTrainingCaption } = await import("@/lib/training/training-contract");
const { PREVIEW_HOUSE, parsePreviewPlan } = await import("@/lib/training/training-preview-plan");
const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { labHouseImageToVideoRequest } = await import("@/lib/lab/lab-house-video-request");
const I2V_OFFER = labModeOffers("dgx-spark").find((offer) => offer.mode === "i2v");
const { trainingNow, trainingNarration } = await import("@/lib/training/training-narration");

const SUBJECT = "1ccb94f6-38ce-413e-b65c-d61b46248e0a";
const WISP = "0183dc5b-ec49-4a24-a8cf-4f24eee38f23";
const ZERO = "253f5c0b-acdb-4a2c-9081-824fa66375db";
const SET = "11111111-2222-4333-8444-555555555555";
const RUN = "44444444-2222-4333-8444-555555555555";
const TAKE = "33333333-2222-4333-8444-555555555555";
const TAKE2 = "66666666-2222-4333-8444-555555555555";
const ITEM = "22222222-2222-4333-8444-555555555555";
const ITEM2 = "77777777-2222-4333-8444-555555555555";
const ITEM3 = "88888888-2222-4333-8444-555555555555";
const ADAPTER = "a".repeat(64);
const TRIGGER = "bndw";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

const CHARACTERS = [
  { id: SUBJECT, name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, views: { headshot: { filename: "h.png", subfolder: "", type: "input" } } },
  { id: WISP, name: "Zero Wisp", castForm: { embodiment: "light-being", form: "a being of light", pronoun: "it" }, views: {} },
  { id: ZERO, name: "Zero", castForm: { embodiment: "human", form: "a man", pronoun: "he" }, views: {} },
];

function itemView(itemId, position, caption, role = "train", extra = {}) {
  return {
    itemId, position, kind: "take-frame", role, caption, droppedReason: null, why: null, tags: {},
    source: { runId: TAKE, takeSha256: "e".repeat(64), frame: 12 * position, width: 960, height: 544, takePrompt: "A woman stands on the rooftop in the rain", ref: { filename: `${position}.png`, subfolder: "lab/inputs", type: "output" } },
    bytesSha256: String(position).repeat(64).slice(0, 64), byteLength: 10, extension: "png",
    lint: lintTrainingCaption(caption, TRIGGER, { castForm: "a woman" }),
    lineage: { rootRunId: TAKE, rootPrompt: "A woman stands on the rooftop", chain: [{ runId: TAKE, mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", seed: 424242 }], kleinInChain: false, madeBy: "ltx-drawn", derivedAt: "2026-09-28T10:00:00Z" },
    createdAt: "2026-09-28T10:00:00Z", updatedAt: "2026-09-28T10:00:00Z",
    ...extra,
  };
}

function setView({ items = [itemView(ITEM, 1, "bndw on the rooftop in the rain"), itemView(ITEM2, 2, "A woman in the fog, bndw")], brief = null } = {}) {
  return {
    setId: SET, name: "Bandwidth · bndw", subjectKind: "character", subjectId: SUBJECT, subjectName: "Bandwidth", trigger: TRIGGER,
    digest: "d".repeat(64), counts: { train: items.filter((entry) => entry.role === "train").length, "held-out": items.filter((entry) => entry.role === "held-out").length, dropped: 0 },
    createdAt: "2026-09-28T10:00:00Z", updatedAt: "2026-09-28T10:00:00Z", items, brief,
  };
}

const BRIEF = {
  judging: [
    { prompt: "bndw stands on the rooftop in the rain", label: "rooftop", source: `from-take:${TAKE}` },
    { prompt: "bndw waits on the subway platform", label: "subway", source: "typed" },
  ],
  seeds: [424242, 77], lookTargetRunIds: [], beforeReelRunIds: [], updatedAt: "2026-09-28T10:00:00Z",
};

const RECIPE = TRAINING_RECIPES.find((recipe) => recipe.id === "ltx25-subject-clips121-v2");
const PLAN = { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: [0, 1].map((index) => ({ index, prompt: BRIEF.judging[index].prompt, seed: 424242, label: BRIEF.judging[index].label, purpose: "held-out", source: BRIEF.judging[index].source })) };

function runSummary(status) {
  return {
    run: { runId: RUN, setId: SET, setDigest: "d".repeat(64), manifest: { version: 1, setId: SET, subjectKind: "character", subjectId: SUBJECT, subjectName: "Bandwidth", trigger: TRIGGER, items: [] }, subjectId: SUBJECT, subjectName: "Bandwidth", trigger: TRIGGER, recipeId: RECIPE.id, recipeVersion: 2, recipeDigest: "r".repeat(64), recipe: RECIPE, backendId: "ai-toolkit", runDir: "/runs/x", previewPlan: PLAN, previewPlanDigest: "p".repeat(64), status: status === "stopping" ? "running" : status, record: {}, createdAt: "2026-09-28T05:00:00Z", updatedAt: "2026-09-28T05:00:00Z" },
    status,
    attempts: [],
    active: ["queued", "running", "stopping"].includes(status) ? { jobId: "job-1", status: "running", phase: "training", label: "Training Bandwidth · step 412 of 1000", stopMode: null } : null,
  };
}

const estimate = (pointS, steps = pointS, previews = 0) => ({ label: "estimate", basis: "this-run", pointS, lowS: pointS * 0.9, highS: pointS * 1.1, finishAt: "2026-09-28T17:00:00.000Z", lowAt: "2026-09-28T16:40:00.000Z", highAt: "2026-09-28T17:20:00.000Z", arithmetic: "588 steps × 19.5 s", basisWords: "this run", parts: { steps: { pointS: steps, lowS: 0, highS: 0, words: "" }, previews: { pointS: previews, lowS: 0, highS: 0, words: "" }, saves: { pointS: 0, lowS: 0, highS: 0, words: "" }, load: { pointS: 0, lowS: 0, highS: 0, words: "" } }, target: { step: 1000, includePreviews: true } });

function sample(step, index) {
  return { launchId: "L1", step, index, file: `1__${String(step).padStart(9, "0")}_${index}.png`, sha256: `${step}${index}`.padEnd(64, "f"), bytes: 1, width: 960, height: 544, frames: 1, renderS: 130, renderBasis: "bar", t: 0, at: "2026-09-28T06:00:00Z" };
}

function liveView(kind, { sentence = null, outcome = null, mode = "start", kept = null } = {}) {
  const now = trainingNow({ runStatus: kind === "refused" ? "failed" : kind === "stopped" ? "stopped" : "running", jobStatus: ["refused", "stopped"].includes(kind) ? null : "running", jobPhase: "training", activity: kind === "training" ? { kind: "training", step: 412, k: null, n: null, t: 1 } : null, step: 412, maxSteps: 1000, stopMode: null, outcome, outcomeSentence: sentence, events: [] });
  const settled = ["refused", "stopped"].includes(kind);
  return {
    run: { runId: RUN, status: settled ? (kind === "refused" ? "failed" : "stopped") : "running", subjectName: "Bandwidth", trigger: TRIGGER, setDigest: "d".repeat(64), recipe: { id: RECIPE.id, label: RECIPE.label, steps: 1000, checkpointEvery: 100, clipFrames: 121, rank: 32 }, launchId: "L1", phase: "training", step: kind === "refused" ? null : 412, maxSteps: 1000, startStep: 0, stopRequest: null, previewPlan: PLAN, previewPlanDigest: "p".repeat(64), attempts: [{ jobId: "job-1", launchId: "L1", mode, status: settled ? "stopped" : "running", createdAt: "2026-09-28T05:00:00Z", startedAt: "2026-09-28T05:00:10Z", endedAt: settled ? "2026-09-28T09:00:00Z" : null, outcome, outcomeSentence: sentence, startStep: 0, lastStep: 412 }] },
    series: kind === "refused" ? [] : Array.from({ length: 30 }, (_, index) => ({ launchId: "L1", t: 100 + index * 20, at: new Date(Date.parse("2026-09-28T06:00:00Z") + index * 20_000).toISOString(), step: 383 + index, loss: 0.3 + (index % 7) * 0.02, lr: 1e-4, dt: index ? 20 : null })),
    events: [], memory: [], nvsmi: [],
    samples: kind === "refused" ? [] : [sample(0, 0), sample(0, 1), sample(100, 0), sample(100, 1), sample(400, 0), sample(400, 1)],
    checkpoints: (kept ?? (kind === "refused" ? [] : [100, 200, 300, 400])).map((step) => ({ step, file: `lora_${String(step).padStart(9, "0")}.safetensors`, sha256: String(step).padEnd(64, "c"), bytes: 1, keys: 960, loraModules: 480, rank: 32, keysMatchReference: true, complete: true, adapter: { sha256: String(step).padEnd(64, "c"), state: "candidate" } })),
    queue: { ahead: [], behind: [] },
    log: { lines: ["[ 100.0] lora:  41%| 412/1000"], nextByte: 10, lastLineAgoS: 4, lastLineAt: "2026-09-28T09:00:00Z" },
    activity: kind === "training" ? { kind: "training", step: 412, k: null, n: null, t: 1 } : null,
    now,
    narration: trainingNarration(now, { subjectName: "Bandwidth", trainItems: 2, rank: 32, bucket: "x121", sPerStep: 19.5, refusedResume: kind === "refused" && mode === "resume" }),
    eta: kind === "training" ? estimate(15_000) : null,
    stops: kind === "training" ? { atCheckpoint: { step: 500, estimate: estimate(2_460, 1_740, 720) }, now: { lastCheckpoint: 400, fromStep: 401, toStep: 412, steps: 12, seconds: 470 } } : { atCheckpoint: null, now: null },
    cursors: { series: 1, events: 1, memory: 1, nvsmi: 1, samples: 1, log: 1 },
    provenance: {},
    etag: `"${kind}"`,
  };
}

/* The ai-toolkit backend exactly as GET /api/training/runs offers it (lib/training/trainer-backends.ts). */
const OFFERS = (extra = {}) => ({ recipes: TRAINING_RECIPES, backends: [{ id: "ai-toolkit", label: "ai-toolkit (ostris) ecee894 · LTX 2.5 dev INT8 ConvRot", licence: "MIT (Copyright (c) 2024 Ostris, LLC). An adapter it trains on LTX 2.5 is an LTX-2.x Derivative under LICENSE-2_x.", status: "built", notBuiltReason: null }], host: "dgx-spark", hostRefusal: null, active: null, ...extra });

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const request = { url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null };
    requests.push(request);
    return handler(request.url, init, request);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

/* The caption writer's answer for a request body, as the route shapes it: the trigger first, and what the picture is. */
const WRITTEN = (body) => Response.json({ suggestion: { caption: `bndw seen in ${body.kind === "take-frame" ? `frame ${body.frame}` : body.kind === "character-view" ? `the ${body.view}` : "the picture"}, on a plain grey backdrop`, model: "vlm", writerVersion: 1, attempts: 1, durationMs: 6000 } });
/* A take's frame facts as GET /api/lab/runs/[id]/frames reads them: Bandwidth's portrait shape, 121 frames at 24 fps. */
const FACTS = { frames: 121, fps: 24, width: 1086, height: 1448, pixelFormat: "yuv420p", streamFormat: "yuv420p", takeSha256: "e".repeat(64) };

function routes({ sets = [setView()], set = setView({ brief: BRIEF }), runs = [], live = null, refuseItem = null, refusePatch = null, adapters = [], canvasOffers = [], audit = null, auditSha256 = null, inspectAudit = audit, writer = WRITTEN, judgeRows = [], evaluations = {} } = {}) {
  let added = 0;
  let patched = 0;
  return (url, init, request) => {
    const method = init.method ?? "GET";
    if (url === `/api/training/sets/${SET}/caption-suggestion` && method === "POST") return writer(request.body);
    if (/^\/api\/lab\/runs\/[0-9a-f-]{36}\/frames$/.test(url)) return Response.json({ facts: FACTS });
    if (/^\/api\/lab\/runs\/[0-9a-f-]{36}\/poster/.test(url)) return new Response(null, { status: 404 });
    if (url === "/api/characters") return Response.json({ characters: CHARACTERS });
    if (url === "/api/training/sets" && method === "GET") return Response.json({ sets });
    if (url === "/api/training/runs" && method === "GET") return Response.json({ runs, offers: OFFERS({ active: runs.some((entry) => entry.active) ? RUN : null }) });
    if (url === `/api/training/sets/${SET}` && method === "GET") return Response.json({ set });
    if (url === `/api/training/sets/${SET}/audit` && method === "GET") return Response.json({ audit, auditSha256, currentRecipeDigest: audit ? STILLS_RECIPE_DIGEST : null });
    if (url === `/api/training/sets/${SET}/audit` && method === "POST") return Response.json({ audit: inspectAudit, auditSha256: "9".repeat(64), currentRecipeDigest: stableJsonSha256(TRAINING_RECIPES.find((recipe) => recipe.id === inspectAudit.recipeId)) });
    if (url.startsWith(`/api/training/runs/${RUN}/live`)) return Response.json(live);
    if (url.startsWith("/api/training/columns")) return Response.json({ cells: [], reels: {} });
    if (url.startsWith("/api/lab/runs?q=")) return Response.json({ runs: judgeRows });
    if (url.startsWith(`/api/training/runs/${RUN}/evaluation?checkpoint=`) && evaluations[url.split("checkpoint=")[1]]) return Response.json(evaluations[url.split("checkpoint=")[1]]);
    if (url.startsWith("/api/lab/runs?ids=")) return Response.json({ runs: url.slice("/api/lab/runs?ids=".length).split(",").map((runId) => ({ runId, mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt: runId === TAKE ? "words of the take: a rooftop in the rain" : "another take's words", seed: 1, status: "succeeded", output: null })) });
    if (url.startsWith("/api/training/compile")) {
      /* The dry compile's refusals, from the real plan check against this set's trigger and train captions. */
      const raw = new URL(url, "http://localhost").searchParams.get("plan");
      const plan = raw ? JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) : null;
      const current = set ?? setView();
      const { refusals } = parsePreviewPlan(plan, { trigger: TRIGGER, trainCaptions: current.items.filter((item) => item.role === "train").map((item) => item.caption) });
      return Response.json({ setId: SET, recipeId: RECIPE.id, setDigest: "d".repeat(64), config: { job: "extension" }, configSha256: "c".repeat(64), runIdPlaceholder: "{runId}", previewPlan: null, previewPlanDigest: null, previewSteps: [], previewCost: null, refusals, fields: [] });
    }
    if (url === "/api/adapters") return Response.json({ adapters });
    if (url === "/api/characters/adopted-pictures") return Response.json({ characters: canvasOffers });
    if (url === "/api/training/sets" && method === "POST") return Response.json({ set: setView({ items: [] }) }, { status: 201 });
    if (url === `/api/training/sets/${SET}` && method === "PATCH") return Response.json({ set: setView({ brief: { ...BRIEF, updatedAt: "2026-09-28T11:00:00Z" } }) });
    if (url === `/api/training/sets/${SET}/items` && method === "POST") {
      added += 1;
      if (refuseItem === added) return Response.json({ error: 'This caption does not carry the trigger "bndw". Type it into the caption yourself; the Cockpit never adds it.', code: "training-caption" }, { status: 400 });
      return Response.json({ item: itemView(ITEM, 3, "x") }, { status: 201 });
    }
    if (url.startsWith(`/api/training/sets/${SET}/items/`) && method === "PATCH") {
      patched += 1;
      if (refusePatch === patched) return Response.json({ error: "A dropped item needs a reason: say why it is out." }, { status: 400 });
      return Response.json({ item: itemView(ITEM, 1, "x") });
    }
    if (url === "/api/training/runs" && method === "POST") return Response.json({ run: runSummary("queued").run, jobId: "job-2" }, { status: 202 });
    if (url === `/api/training/runs/${RUN}/stop` && method === "POST") return Response.json({ run: runSummary("running").run, jobId: "job-1" });
    if (url === `/api/training/runs/${RUN}/resume` && method === "POST") return Response.json({ run: runSummary("queued").run, jobId: "job-2" }, { status: 202 });
    if (url === `/api/adapters/${ADAPTER}` && method === "PATCH") return Response.json({ adapter: adapters[0] });
    throw new Error(`unexpected ${method} ${url}`);
  };
}

const CLIENT = ["train-tab", "extend-sheet", "train-home", "brief-stop", "set-stop", "starter-pack", "fill-set", "set-audit-view", "run-stop", "run-guide", "judge-stop", "adapters-stop", "train-sheet", "emergence-stage", "caption-editor", "use-caption-writer", "train-ui", "use-train-data", "use-window-fit", "use-chart-tones", "loss-chart", "train-pool"].map((name) => `@/components/rnd/lab/train/${name}`);

async function mount(handler, link, props = {}) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [...CLIENT, "@/components/rnd/lab/viz/use-chart-width"] });
  const { LabTrainTab } = await runtime.load("@/components/rnd/lab/train/train-tab");
  let current = { subject: SUBJECT, stop: "brief", run: null, step: null, cell: null, ...link };
  const opened = [];
  const draw = () => runtime.render(LabTrainTab, { link: current, onLinkChange: (next) => { current = next; }, onOpenTool: (tab, handoff) => opened.push(handoff ? [tab, handoff] : tab), ...props });
  const settle = async () => {
    for (let pass = 0; pass < 5; pass += 1) {
      draw();
      await runtime.flushEffects();
      for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    }
    return draw();
  };
  await settle();
  return { runtime, draw, settle, requests, opened, link: () => current };
}

const byLabel = (tree, label) => {
  const found = renderedNodes(tree, (candidate) => candidate.props?.["aria-label"] === label);
  assert.equal(found.length, 1, `one control labelled ${label}, saw ${found.length}`);
  return found[0];
};
const writes = (client) => client.requests.filter((request) => request.method !== "GET" && !request.url.endsWith("/caption-suggestion")).map((request) => [request.method, request.url, request.body]);
/* What the caption writer was asked, in order: the route writes nothing, so these are not writes. */
const captionAsks = (client) => client.requests.filter((request) => request.url.endsWith("/caption-suggestion")).map((request) => request.body);
const buttonStarting = (tree, prefix) => {
  const matches = renderedNodes(tree, (node) => node.type === "button" && text(node).trim().startsWith(prefix));
  assert.ok(matches.length >= 1, `a button starting ${JSON.stringify(prefix)}`);
  return matches[0];
};
const opaque = (tree, name) => renderedNodes(tree, (node) => node.type === "opaque-component" && String(node.props.component).endsWith(`:${name}`));

test("Train Brief: Make her set sends the subject and the trigger exactly as typed", async () => {
  const client = await mount(routes({ sets: [] }));
  try {
    byLabel(client.draw(), "Trigger word").props.onChange({ target: { value: "bndw" } });
    await clickRendered(renderedButton(await client.settle(), "Make her set"));
    assert.deepEqual(writes(client), [["POST", "/api/training/sets", { subjectId: SUBJECT, trigger: "bndw" }]]);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: an empty subject's Make the set sends the trigger exactly as typed", async () => {
  const client = await mount(routes({ sets: [] }), { stop: "set" });
  try {
    byLabel(await client.settle(), "Trigger for a new set").props.onChange({ target: { value: "bndw" } });
    await clickRendered(renderedButton(await client.settle(), "Make the set"));
    assert.deepEqual(writes(client), [["POST", "/api/training/sets", { subjectId: SUBJECT, trigger: "bndw" }]]);
    await clickRendered(renderedNodes(await client.settle(), (node) => node.type === "button" && text(node).trim() === "Grow in the Lab →")[0]);
    assert.deepEqual(client.opened, ["t2v"]);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Brief: Save the brief stores the judging words as typed or copied, the trigger only by Insert, with the seeds, look target and before reel", async () => {
  const client = await mount(routes({ set: setView({ brief: null }) }));
  try {
    let tree = await client.settle();
    assert.match(text(tree), /Test how Bandwidth learns/);
    assert.match(text(tree), /Empty: choose an example below or type a scene with bndw/, "an empty scene says what it needs before Start does");
    assert.match(text(tree), /Empty: type a scene with bndw, or choose one of the examples above/, "the examples are offered once, under the first empty scene");
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^bndw stands beside a rain-streaked window/.test(text(node).trim())).length, 1);
    byLabel(tree, "Test scene 1 short name").props.onChange({ target: { value: "rooftop" } });
    /* Start from a take's words: the take's whole words copied in, visibly; the trigger is NOT inserted. */
    await clickRendered(renderedNodes(await client.settle(), (node) => node.type === "button" && text(node).trim() === "Start from a take's words…")[0]);
    tree = await client.settle();
    const [picker] = opaque(tree, "LabTakePicker");
    assert.ok(picker, "the take picker opens");
    picker.props.onPick([{ runId: TAKE, promptPreview: "cut" }]);
    tree = await client.settle();
    assert.equal(byLabel(tree, "Test scene 1").props.value, "words of the take: a rooftop in the rain", "the take's words, exactly, with nothing added");
    assert.match(text(tree), /✗ it does not carry the trigger "bndw"/, "Start's own refusal, shown while the words are in the box");
    /* Insert at cursor: the only way the trigger gets in. */
    byLabel(tree, "Test scene 1").props.onSelect({ currentTarget: { selectionStart: 0 } });
    const inserts = renderedNodes(await client.settle(), (node) => node.type === "button" && text(node).trim() === "Insert bndw at cursor");
    assert.equal(inserts.length, 1, "the scene holding words without the trigger offers the button; the empty one offers examples instead");
    await clickRendered(inserts[0]);
    tree = await client.settle();
    assert.equal(byLabel(tree, "Test scene 1").props.value, "bndw words of the take: a rooftop in the rain");
    byLabel(tree, "Test scene 2").props.onChange({ target: { value: "a woman dances in the rave crowd", selectionStart: 0 } });
    byLabel(client.draw(), "Preview seed 2").props.onChange({ target: { value: "78" } });
    await clickRendered(renderedButton(await client.settle(), "Save the brief"));
    assert.deepEqual(writes(client), [["PATCH", `/api/training/sets/${SET}`, { brief: {
      judging: [
        { prompt: "bndw words of the take: a rooftop in the rain", label: "rooftop", source: `from-take:${TAKE}` },
        { prompt: "a woman dances in the rave crowd", label: "", source: "typed" },
      ],
      seeds: [424242, 78], lookTargetRunIds: [], beforeReelRunIds: [],
    } }]], "the second words stay without the trigger: the Brief stores what was typed, and the take keeps the scene its trigger was inserted into");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Brief: two drawn test scenes, explained; examples only by a press; Start's refusals as you type; seeds never 0; stored scenes 3–4 kept unused, in place", async () => {
  const stored = { ...BRIEF, judging: [...BRIEF.judging, { prompt: "bndw in an old scene three", label: "three", source: "typed" }, { prompt: "bndw scene four", label: "", source: "typed" }] };
  const client = await mount(routes({ set: setView({ brief: stored }) }));
  try {
    let tree = await client.settle();
    /* Only the two scenes a run draws are editable; the stored third and fourth are listed as unused under Advanced. */
    assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Test scene 3").length, 0);
    assert.equal(byLabel(tree, "Test scene 1").props.value, BRIEF.judging[0].prompt);
    assert.match(text(tree), /Your training set teaches the LoRA\. These two scenes don't/);
    assert.match(text(tree), /Unused stored scenes .* No run draws or judges them/);
    assert.match(text(tree), /bndw in an old scene three/);

    /* Start's own refusal, while typing: words without the trigger. */
    byLabel(tree, "Test scene 2").props.onChange({ target: { value: "a quiet subway platform", selectionStart: 0 } });
    tree = await client.settle();
    assert.match(text(tree), /✗ it does not carry the trigger "bndw"\. Type it into the words yourself; nothing adds it\./);

    /* A take's words rewritten are typed words: the badge no longer credits the take. */
    byLabel(tree, "Test scene 1").props.onChange({ target: { value: "bndw stands on the rooftop at night", selectionStart: 0 } });
    tree = await client.settle();
    assert.doesNotMatch(text(tree), /from take /, "no scene is credited to a take whose words it no longer holds");

    /* An empty seed box is not seed 0: Save waits, and nothing is sent. */
    byLabel(tree, "Preview seed 1").props.onChange({ target: { value: "" } });
    tree = await client.settle();
    assert.equal(renderedButton(tree, "Save the brief").props.disabled, true);
    assert.match(text(tree), /fix the seeds under Advanced to save/);
    byLabel(tree, "Preview seed 1").props.onChange({ target: { value: "424242" } });

    /* Clear scene 2, then choose an example: copied only by the press, the trigger in it as stored, the short name filled only because it was empty. */
    await clickRendered(renderedNodes(await client.settle(), (node) => node.type === "button" && text(node).trim() === "Clear")[1]);
    tree = await client.settle();
    assert.equal(byLabel(tree, "Test scene 2").props.value, "");
    const examples = renderedNodes(tree, (node) => node.type === "button" && /^bndw /.test(text(node).trim()));
    assert.ok(examples.length >= 3, "the empty scene offers examples");
    assert.equal(writes(client).length, 0, "showing examples sends nothing");
    const chosen = text(examples[0]).trim();
    await clickRendered(examples[0]);
    tree = await client.settle();
    assert.equal(byLabel(tree, "Test scene 2").props.value, chosen);
    assert.match(text(tree), /✓ ready: drawn at both seeds at every save point/);

    await clickRendered(renderedButton(tree, "Save the brief"));
    const [[method, url, body]] = writes(client);
    assert.deepEqual([method, url], ["PATCH", `/api/training/sets/${SET}`]);
    assert.deepEqual(body.brief.judging, [
      { prompt: "bndw stands on the rooftop at night", label: "rooftop", source: "typed" },
      { prompt: chosen, label: "rain window", source: "typed" },
      stored.judging[2],
      stored.judging[3],
    ], "scenes stay in their places: the unused third and fourth are kept exactly, and nothing moved into a drawn slot");
    assert.deepEqual(body.brief.seeds, [424242, 77]);
  } finally {
    client.runtime.dispose();
  }
});

/*
 * ADD TAKES, REBUILT (owner 2026-11-12, on a sheet of frame numbers and empty boxes: "this will be way
 * to hard for users... AI suggest auto populate or the user can do it manually"). Break-tested
 * 2026-11-12, each by hand, seen red, reverted: the sheet starting on frame 0 (the frame bodies red);
 * the writer's answer written over a box typed in while it was asked (take 2's caption red); the add
 * loop carrying on past a refusal (the third-POST assertion red); Add enabled with a caption lacking the
 * trigger (the disabled assertion red).
 */
test("Train Set: picked takes start on their middle frame with captions written from the pictures; a typed box is never written over; one POST per picture, stopping at the first refusal", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const client = await mount(routes({
    refuseItem: 3,
    writer: async (body) => { if (body.runId === TAKE2) await gate; return WRITTEN(body); },
  }), { stop: "set" });
  try {
    await clickRendered(renderedButton(await client.settle(), "Add from takes…"));
    let tree = await client.settle();
    opaque(tree, "LabTakePicker")[0].props.onPick([
      { runId: TAKE, mode: "i2v", seed: 1, promptPreview: "She turns to face the viewer", output: { mediaKind: "video" } },
      { runId: TAKE2, mode: "image", seed: 2, promptPreview: "a still", output: { mediaKind: "image" } },
      { runId: ITEM3, mode: "image", seed: 3, promptPreview: "another still", output: { mediaKind: "image" } },
    ]);
    tree = await client.settle();
    assert.equal(byLabel(tree, "Frame 5 of 9 of take 1").props["aria-pressed"], true, "the middle frame starts picked");
    assert.equal(byLabel(tree, "Frame 1 of 9 of take 1").props["aria-pressed"], false, "not frame 0, the start picture");
    /* Take 2's answer is held: the artist types into its box while the writer is still looking. */
    byLabel(tree, "Caption for take 2").props.onChange({ target: { value: "bndw at dusk", selectionStart: 0 } });
    release();
    tree = await client.settle();
    assert.equal(byLabel(tree, "Caption for take 1 · frame 5 of 9").props.value, "bndw seen in frame 60, on a plain grey backdrop", "written from frame 60 of 121, the middle cell's frame");
    assert.equal(byLabel(tree, "Caption for take 2").props.value, "bndw at dusk", "the artist's words stand");
    assert.equal(byLabel(tree, "Caption for take 3").props.value, "bndw seen in the picture, on a plain grey backdrop");
    assert.match(text(tree), /✨ 2 captions written from their pictures/);

    /* Another frame of the clip: picked by its picture, and captioned too. */
    await clickRendered(byLabel(tree, "Frame 9 of 9 of take 1"));
    tree = await client.settle();
    assert.equal(byLabel(tree, "Caption for take 1 · frame 9 of 9").props.value, "bndw seen in frame 120, on a plain grey backdrop");
    /* One ask per picture, one at a time; the clip's frame waits for its length, so the order of the first three may vary. */
    const asked = captionAsks(client).map((body) => JSON.stringify(body));
    assert.deepEqual(asked.slice(0, 3).sort(), [
      { kind: "take-frame", runId: TAKE, frame: 60 },
      { kind: "take-still", runId: TAKE2 },
      { kind: "take-still", runId: ITEM3 },
    ].map((body) => JSON.stringify(body)).sort());
    assert.deepEqual(asked.slice(3), [JSON.stringify({ kind: "take-frame", runId: TAKE, frame: 120 })]);

    await clickRendered(buttonStarting(await client.settle(), "Add 4 to Bandwidth's set"));
    tree = await client.settle();
    assert.deepEqual(writes(client), [
      ["POST", `/api/training/sets/${SET}/items`, { kind: "take-frame", runId: TAKE, frame: 60, caption: "bndw seen in frame 60, on a plain grey backdrop", role: "train" }],
      ["POST", `/api/training/sets/${SET}/items`, { kind: "take-frame", runId: TAKE, frame: 120, caption: "bndw seen in frame 120, on a plain grey backdrop", role: "train" }],
      ["POST", `/api/training/sets/${SET}/items`, { kind: "take-still", runId: TAKE2, caption: "bndw at dusk", role: "train" }],
    ], "the fourth picture was not sent: the third's refusal stopped the loop");
    assert.match(text(tree), /This caption does not carry the trigger "bndw"\. Type it into the caption yourself; the Cockpit never adds it\./);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: with the caption writer not running, the sheet says so and Add waits for captions that name the trigger", async () => {
  const client = await mount(routes({ writer: () => Response.json({ error: "The vision model is not running at http://127.0.0.1:8091. Start it with brain/vlm-server.sh.", code: "training-caption-writer" }, { status: 503 }) }), { stop: "set" });
  try {
    await clickRendered(renderedButton(await client.settle(), "Add from takes…"));
    let tree = await client.settle();
    opaque(tree, "LabTakePicker")[0].props.onPick([{ runId: TAKE2, mode: "image", seed: 2, promptPreview: "a still", output: { mediaKind: "image" } }]);
    tree = await client.settle();
    assert.match(text(tree), /The caption writer is not running here/);
    assert.match(text(tree), /The vision model is not running at http:\/\/127\.0\.0\.1:8091/);
    assert.equal(captionAsks(client).length, 1, "asked once, then stopped");
    assert.equal(buttonStarting(tree, "Add 1 to Bandwidth's set").props.disabled, true);
    assert.match(text(tree), /1 caption does not name bndw yet/);
    byLabel(tree, "Caption for take 1").props.onChange({ target: { value: "bndw on the roof", selectionStart: 0 } });
    await clickRendered(buttonStarting(await client.settle(), "Add 1 to Bandwidth's set"));
    assert.deepEqual(writes(client), [["POST", `/api/training/sets/${SET}/items`, { kind: "take-still", runId: TAKE2, caption: "bndw on the roof", role: "train" }]]);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: the caption writer is tried again after it was down, stopped and resumed, and asked again for one picture; the whole clip and test only are sent as chosen", async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const client = await mount(routes({
    writer: async () => {
      calls += 1;
      if (calls === 1) return Response.json({ error: "The vision model is not running at http://127.0.0.1:8091. Start it with brain/vlm-server.sh.", code: "training-caption-writer" }, { status: 503 });
      if (calls === 4) await gate;
      return Response.json({ suggestion: { caption: `bndw answer ${calls}`, model: "vlm", writerVersion: 1, attempts: 1, durationMs: 1 } });
    },
  }), { stop: "set" });
  try {
    await clickRendered(renderedButton(await client.settle(), "Add from takes…"));
    let tree = await client.settle();
    opaque(tree, "LabTakePicker")[0].props.onPick([{ runId: TAKE, mode: "i2v", seed: 1, promptPreview: "a turn", output: { mediaKind: "video" } }]);
    tree = await client.settle();
    assert.match(text(tree), /The caption writer is not running here/);
    await clickRendered(renderedButton(tree, "Try the writer again"));
    tree = await client.settle();
    assert.equal(byLabel(tree, "Caption for take 1 · frame 5 of 9").props.value, "bndw answer 2");
    await clickRendered(renderedButton(tree, "＋ the whole clip"));
    tree = await client.settle();
    assert.equal(byLabel(tree, "Caption for take 1 · the clip").props.value, "bndw answer 3");

    /* Stop while the writer is looking at frame 1: that answer still lands, and frame 2, picked after, is left to you. */
    await clickRendered(byLabel(tree, "Frame 1 of 9 of take 1"));
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Stop, I'll write them"));
    await clickRendered(byLabel(await client.settle(), "Frame 2 of 9 of take 1"));
    release();
    tree = await client.settle();
    assert.equal(calls, 4, "nothing asked after Stop");
    assert.equal(byLabel(tree, "Caption for take 1 · frame 1 of 9").props.value, "bndw answer 4");
    assert.equal(byLabel(tree, "Caption for take 1 · frame 2 of 9").props.value, "");
    assert.match(text(tree), /1 caption is yours to write/);
    await clickRendered(renderedButton(tree, "✨ Write the empty ones for me"));
    tree = await client.settle();
    assert.equal(byLabel(tree, "Caption for take 1 · frame 2 of 9").props.value, "bndw answer 5");
    await clickRendered(byLabel(tree, "Write the caption for take 1 · frame 5 of 9 again"));
    tree = await client.settle();
    assert.equal(byLabel(tree, "Caption for take 1 · frame 5 of 9").props.value, "bndw answer 6", "asked again, and the new answer replaces the old");
    byLabel(tree, "Hold out take 1 · the clip").props.onChange();
    await clickRendered(buttonStarting(await client.settle(), "Add 4 to Bandwidth's set"));
    assert.deepEqual(captionAsks(client), [
      { kind: "take-frame", runId: TAKE, frame: 60 },
      { kind: "take-frame", runId: TAKE, frame: 60 },
      { kind: "take-clip", runId: TAKE },
      { kind: "take-frame", runId: TAKE, frame: 0 },
      { kind: "take-frame", runId: TAKE, frame: 15 },
      { kind: "take-frame", runId: TAKE, frame: 60 },
    ]);
    assert.deepEqual(writes(client), [
      ["POST", `/api/training/sets/${SET}/items`, { kind: "take-frame", runId: TAKE, frame: 0, caption: "bndw answer 4", role: "train" }],
      ["POST", `/api/training/sets/${SET}/items`, { kind: "take-frame", runId: TAKE, frame: 15, caption: "bndw answer 5", role: "train" }],
      ["POST", `/api/training/sets/${SET}/items`, { kind: "take-frame", runId: TAKE, frame: 60, caption: "bndw answer 6", role: "train" }],
      ["POST", `/api/training/sets/${SET}/items`, { kind: "take-clip", runId: TAKE, caption: "bndw answer 3", role: "held-out" }],
    ], "in frame order, the clip last, held out as ticked");
  } finally {
    client.runtime.dispose();
  }
});

/*
 * BACK FOR MORE FRAMES (owner 2026-11-12, after adding the pack's middle frames): what the set holds is
 * shown and never picked again, and a clip whose middle frame is in the set starts on the next free
 * one, because the route refuses the same bytes twice and that refusal would stop every add after it.
 * Break-tested 2026-11-12, seen red, reverted: the start frame left on the held middle (the frame ask
 * and POST red); the held cell left enabled (the disabled assertion red).
 */
test("Train Set: re-opening Add takes shows the frames and pictures already in the set, never picks them, and starts each clip on its next free frame", async () => {
  const frameItem = itemView(ITEM, 1, "bndw in profile", "train", { source: { runId: TAKE, takeSha256: "e".repeat(64), frame: 60, width: 1152, height: 1536, takePrompt: "a turn", ref: { filename: "1.png", subfolder: "lab/inputs", type: "output" } } });
  const stillItem = itemView(ITEM2, 2, "bndw on the roof", "train", { kind: "take-still", source: { runId: TAKE2, takeSha256: "f".repeat(64), width: 1152, height: 1536, takePrompt: "a still", ref: { filename: "2.png", subfolder: "lab/runs", type: "output" } } });
  const client = await mount(routes({ set: setView({ brief: BRIEF, items: [frameItem, stillItem] }) }), { stop: "set" });
  try {
    await clickRendered(renderedButton(await client.settle(), "Add from takes…"));
    let tree = await client.settle();
    opaque(tree, "LabTakePicker")[0].props.onPick([
      { runId: TAKE, mode: "i2v", seed: 1, promptPreview: "a turn", output: { mediaKind: "video" } },
      { runId: TAKE2, mode: "image", seed: 2, promptPreview: "a still", output: { mediaKind: "image" } },
    ]);
    tree = await client.settle();
    const middle = byLabel(tree, "Frame 5 of 9 of take 1");
    assert.equal(middle.props.disabled, true, "frame 60 is item 1 already");
    assert.equal(middle.props["aria-pressed"], false);
    assert.equal(middle.props.title, "Already item 1 of the set");
    assert.equal(byLabel(tree, "Frame 3 of 9 of take 1").props["aria-pressed"], true, "the next free frame, beside the middle, is picked instead");
    assert.match(text(tree), /Already in the set \(item 2\)\./);
    assert.deepEqual(captionAsks(client), [{ kind: "take-frame", runId: TAKE, frame: 30 }], "nothing is asked about what the set holds");
    await clickRendered(buttonStarting(await client.settle(), "Add 1 to Bandwidth's set"));
    assert.deepEqual(writes(client), [["POST", `/api/training/sets/${SET}/items`, { kind: "take-frame", runId: TAKE, frame: 30, caption: "bndw seen in frame 30, on a plain grey backdrop", role: "train" }]]);
  } finally {
    client.runtime.dispose();
  }
});

/*
 * FILL THE SET, ONE PRESS (owner 2026-11-12: "an easy button to generate the rest ... user choice or manually").
 * Break-tested 2026-11-12, seen red, reverted: the sheet handed no plan (the asks red); the plan's test-only
 * picks left as train (red).
 */
test("Train Set: Fill the set opens Add takes with the pack's missing frames picked, captions written and a few kept to test; it adds nothing by itself", async () => {
  const views = Object.fromEntries(["headshot", "body", "side", "back"].map((view) => [view, { filename: `${view}.png`, subfolder: "", type: "input" }]));
  const ids = ["turnaround", "laughing", "walking"];
  const rowsOf = ids.map((id, index) => ({
    runId: `${index}${index}${index}${index}${index}${index}${index}${index}-2222-4333-8444-555555555555`, mode: "i2v", packageId: "ltx25-i2v-two-stage-crf12", seed: index + 1, status: "succeeded",
    createdAt: "2026-11-12T12:00:00Z", startedAt: "2026-11-12T12:00:00Z", finishedAt: "2026-11-12T12:04:00Z", settledAt: "2026-11-12T12:04:00Z", starred: false,
    tags: ["starter-pack", "pack-1ccb94f638ce", id], hasNote: false, promptPreview: `the ${id} take`, promptCut: { start: false, end: false }, promptBytes: 10,
    parentRunId: null, relation: null, variedKnob: null, output: { ref: { filename: `${id}.mp4`, subfolder: "video/lab", type: "output" }, sha256: "a".repeat(64), mediaKind: "video" },
    lastError: null, children: 0, verdicts: 0, trashedAt: null, purgedAt: null,
  }));
  const base = routes();
  const client = await mount((url, init, request) => {
    if (url === "/api/characters" && (init.method ?? "GET") === "GET") return Response.json({ characters: [{ ...CHARACTERS[0], views }, ...CHARACTERS.slice(1)] });
    if (url.startsWith("/api/lab/runs?q=")) return Response.json({ runs: url.includes("fields=tile") ? rowsOf : [] });
    return base(url, init, request);
  }, { stop: "set" }, { videoOffer: I2V_OFFER, masterEncode: "crf12" });
  try {
    let tree = await client.settle();
    assert.match(text(tree), /✨ Fill her set: 2 → 13 pictures/);
    assert.match(text(tree), /That still leaves it 20 short of 33/);
    assert.deepEqual(writes(client), [], "the card sends nothing");
    await clickRendered(renderedButton(tree, "✨ Fill the set (11)"));
    tree = await client.settle();
    tree = await client.settle();
    assert.match(text(tree), /Filling Bandwidth's set: the frames it does not have yet are picked/);
    const frame = (cell) => Math.round((cell * 120) / 8);
    const expected = [
      ...[2, 6, 8, 1, 7].map((cell) => ({ kind: "take-frame", runId: rowsOf[0].runId, frame: frame(cell) })),
      ...[7, 2, 8].map((cell) => ({ kind: "take-frame", runId: rowsOf[1].runId, frame: frame(cell) })),
      ...[7, 2, 8].map((cell) => ({ kind: "take-frame", runId: rowsOf[2].runId, frame: frame(cell) })),
    ];
    const key = (body) => JSON.stringify(body);
    /* The writer asks one picture at a time: let it finish. */
    for (let pass = 0; pass < 8 && captionAsks(client).length < expected.length; pass += 1) tree = await client.settle();
    assert.deepEqual(captionAsks(client).map(key).sort(), expected.map(key).sort(), "each planned frame captioned from its picture");
    assert.deepEqual(writes(client), [], "still nothing added");
    await clickRendered(buttonStarting(await client.settle(), "Add 11 to Bandwidth's set"));
    const posts = writes(client).map(([, , body]) => body);
    assert.equal(posts.length, 11);
    assert.equal(posts.filter((body) => body.role === "held-out").length, 3, "one from each take kept to test");
    assert.ok(posts.every((body) => body.caption.startsWith("bndw seen in frame ")), "the written captions");
  } finally {
    client.runtime.dispose();
  }
});

/*
 * DROP FROM THE SELECTION (owner, 2026-09-29: "I cannot remove them"). He
 * ticked four pictures and the selection could only Replace in captions.
 * Break-tested: with Drop removed from the bar the first test is red; with
 * the loop carrying on past a refusal the second is red.
 */
const threeItems = () => setView({ brief: BRIEF, items: [itemView(ITEM, 1, "bndw on the rooftop in the rain"), itemView(ITEM2, 2, "bndw in the fog"), itemView(ITEM3, 3, "bndw on the salt flat", "dropped", { droppedReason: "blurry" })] });

test("Train Set: the selection drops its pictures with one reason, one PATCH each in order, and puts dropped ones back", async () => {
  const client = await mount(routes({ set: threeItems() }), { stop: "set" });
  try {
    let tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^Drop \d/.test(text(node).trim())).length, 0, "nothing selected: no Drop");
    byLabel(tree, "Select item 1").props.onChange();
    byLabel(client.draw(), "Select item 2").props.onChange();
    await clickRendered(renderedButton(await client.settle(), "Drop 2…"));
    tree = await client.settle();
    assert.match(text(tree), /Drop 2 from training: nothing is deleted, and each keeps your reason\./);
    assert.equal(renderedButton(tree, "Drop 2 from training").props.disabled, true, "a reason first: the route refuses a drop without one");
    byLabel(tree, "Why they are dropped").props.onChange({ target: { value: "test generations" } });
    await clickRendered(renderedButton(await client.settle(), "Drop 2 from training"));
    assert.deepEqual(writes(client), [
      ["PATCH", `/api/training/sets/${SET}/items/${ITEM}`, { role: "dropped", droppedReason: "test generations" }],
      ["PATCH", `/api/training/sets/${SET}/items/${ITEM2}`, { role: "dropped", droppedReason: "test generations" }],
    ]);
    tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && text(node).trim() === "Drop 2 from training").length, 0, "done: the selection is cleared");

    byLabel(tree, "Select item 3").props.onChange();
    tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^Drop \d/.test(text(node).trim())).length, 0, "a dropped picture offers no Drop");
    await clickRendered(renderedButton(tree, "Put 1 back into training"));
    assert.deepEqual(writes(client)[2], ["PATCH", `/api/training/sets/${SET}/items/${ITEM3}`, { role: "train" }]);
    assert.equal(writes(client).length, 3);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: a refused drop stops there and says which picture and why", async () => {
  const client = await mount(routes({ set: threeItems(), refusePatch: 1 }), { stop: "set" });
  try {
    const tree = await client.settle();
    byLabel(tree, "Select item 1").props.onChange();
    byLabel(client.draw(), "Select item 2").props.onChange();
    await clickRendered(renderedButton(await client.settle(), "Drop 2…"));
    byLabel(client.draw(), "Why they are dropped").props.onChange({ target: { value: "test generations" } });
    await clickRendered(renderedButton(await client.settle(), "Drop 2 from training"));
    assert.equal(writes(client).length, 1, "nothing after the refusal");
    assert.match(text(await client.settle()), /0 dropped; item 1 was refused: A dropped item needs a reason: say why it is out\./);
  } finally {
    client.runtime.dispose();
  }
});

/*
 * HER CANVAS PICTURES (2026-09-29, owner: "how do I grow her set"). Break-tested: the POST without
 * expectedSha256 (red: the body differs); another character's offers listed (red); an offer already in
 * the set left pickable (red).
 */
const OFFER = (view, sha, authority = "upload", characterId = SUBJECT) => ({ characterId, name: "x", view, authority, ref: { filename: `upload-${view}-1.png`, subfolder: `character-library/${characterId}`, type: "output" }, sha256: sha, byteLength: 10 });
const BACK_SHA = "b".repeat(64);
const BODY_SHA = "c".repeat(64);

test("Train Set: her Canvas pictures are listed when asked for, hers only, one already in the set not pickable, and each goes by the digest shown", async () => {
  const held = itemView(ITEM2, 2, "bndw in the fog", "train", { bytesSha256: BODY_SHA });
  const client = await mount(routes({
    set: setView({ brief: BRIEF, items: [itemView(ITEM, 1, "bndw on the rooftop in the rain"), held] }),
    canvasOffers: [OFFER("body", BODY_SHA, "identity-source"), OFFER("back", BACK_SHA), OFFER("side", "d".repeat(64), "upload", ZERO)],
  }), { stop: "set" });
  try {
    let tree = await client.settle();
    assert.equal(client.requests.filter((request) => request.url === "/api/characters/adopted-pictures").length, 0, "nothing is read until the sheet opens");
    await clickRendered(renderedButton(tree, "Add her Canvas pictures…"));
    tree = await client.settle();
    assert.match(text(tree), /Add her Canvas pictures to Bandwidth's set/);
    assert.equal(renderedNodes(tree, (node) => node.type === "img" && !node.props["data-pack-picture"] && /^Bandwidth · /.test(node.props.alt ?? "")).length, 2, "hers only: Zero's Side is not listed");
    assert.match(text(tree), /Full Body · identity source/);
    assert.match(text(tree), /Back · your upload/);
    assert.equal(byLabel(tree, "Add the Full Body").props.disabled, true, "already item 2");
    assert.match(text(tree), /already item 2/);
    byLabel(tree, "Add the Back").props.onChange();
    tree = await client.settle();
    assert.equal(byLabel(tree, "Caption for the Back").props.value, "bndw seen in the back, on a plain grey backdrop", "written from the picture once it is ticked");
    assert.deepEqual(captionAsks(client), [{ kind: "character-view", view: "back", expectedSha256: BACK_SHA }], "by the digest shown");
    await clickRendered(byLabel(tree, "Write the caption for the Back again"));
    tree = await client.settle();
    assert.equal(captionAsks(client).length, 2, "asked again");
    byLabel(tree, "Caption for the Back").props.onChange({ target: { value: "bndw on a plain white ground, seen from behind", selectionStart: 0 } });
    await clickRendered(renderedButton(await client.settle(), "Add 1 to Bandwidth's set"));
    assert.deepEqual(writes(client), [["POST", `/api/training/sets/${SET}/items`, { kind: "character-view", view: "back", expectedSha256: BACK_SHA, caption: "bndw on a plain white ground, seen from behind", role: "train" }]]);
    assert.match(text(await client.settle()), /added/);
  } finally {
    client.runtime.dispose();
  }
});

/*
 * THE GROW GUIDE (2026-09-29). Its buttons open a sheet or a tab with starting words, and send nothing.
 * Break-tested: the i2v step handing no words (red); a guide button posting (red: writes not empty).
 */
test("Train Set: the grow guide's steps open her Canvas sheet or a tab with starting words, and send nothing", async () => {
  const client = await mount(routes({ set: setView({ brief: BRIEF }), canvasOffers: [] }), { stop: "set" });
  try {
    let tree = await client.settle();
    assert.match(text(tree), /How to grow her set/);
    assert.match(text(tree), /1 · Bandwidth's own pictures/);
    assert.match(text(tree), /measured on Bandwidth/);
    await clickRendered(renderedButton(tree, "Open Image → Video with these words"));
    await clickRendered(renderedButton(client.draw(), "Open the Image tab"));
    await clickRendered(renderedButton(client.draw(), "Open Text → Video"));
    assert.deepEqual(client.opened, [
      ["i2v", { prompt: "The view arcs slowly to the left around her as she stands still on the plain floor, past her side, until it is behind her, looking at her back." }],
      "image",
      "t2v",
    ]);
    await clickRendered(renderedButton(client.draw(), "Choose from her Canvas pictures…"));
    tree = await client.settle();
    assert.match(text(tree), /Add her Canvas pictures to Bandwidth's set/, "the Canvas sheet opened");
    assert.deepEqual(writes(client), [], "nothing was sent");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: an item's Save sends its caption, role, why and tags in one PATCH, and Replace in captions one PATCH per changed item", async () => {
  const client = await mount(routes(), { stop: "set" });
  try {
    await clickRendered(renderedNodes(await client.settle(), (node) => node.type === "button" && node.props["aria-label"] === "Open item 2")[0]);
    let tree = await client.settle();
    byLabel(tree, "Caption").props.onChange({ target: { value: "bndw in the fog", selectionStart: 0 } });
    await clickRendered(renderedButton(await client.settle(), "held out"));
    byLabel(client.draw(), "Why it is in").props.onChange({ target: { value: "the fog world" } });
    byLabel(client.draw(), "Angle").props.onChange({ target: { value: "profile-left" } });
    await clickRendered(renderedButton(await client.settle(), "Save"));
    assert.deepEqual(writes(client), [["PATCH", `/api/training/sets/${SET}/items/${ITEM2}`, { caption: "bndw in the fog", role: "held-out", droppedReason: null, why: "the fog world", tags: { angle: { value: "profile-left", by: "owner" } } }]]);

    tree = await client.settle();
    byLabel(tree, "Select item 1").props.onChange();
    byLabel(client.draw(), "Select item 2").props.onChange();
    await clickRendered(renderedButton(await client.settle(), "Replace in captions…"));
    byLabel(client.draw(), "Find in captions").props.onChange({ target: { value: "rain" } });
    byLabel(client.draw(), "Replace with").props.onChange({ target: { value: "storm" } });
    tree = await client.settle();
    assert.match(text(tree), /bndw on the rooftop in the storm/, "each diff is shown before it is applied");
    await clickRendered(renderedButton(tree, "Apply to 1"));
    assert.deepEqual(writes(client)[1], ["PATCH", `/api/training/sets/${SET}/items/${ITEM}`, { caption: "bndw on the rooftop in the storm" }]);
    assert.equal(writes(client).length, 2, "only the caption that changed");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: the sheet's labelled button only opens a confirm, and Start sends the set, the recipe and the Brief's preview plan", async () => {
  const client = await mount(routes(), { stop: "run" });
  try {
    await clickRendered(renderedButton(await client.settle(), "New run…"));
    await client.settle();
    /* The dry compile is read 250 ms after the sheet's choices settle (a GET); Start waits for it. */
    await new Promise((resolve) => setTimeout(resolve, 320));
    let tree = await client.settle();
    assert.ok(client.requests.some((request) => request.method === "GET" && request.url.startsWith(`/api/training/compile?setId=${SET}&recipeId=ltx25-official-stills-2000-v1&plan=`)), "the sheet reads the dry compile of exactly this set, the recommended recipe and plan");
    await clickRendered(buttonStarting(tree, "Start training Bandwidth · Best likeness"));
    assert.deepEqual(writes(client), [], "the sheet's button opens the confirm and sends nothing");
    tree = await client.settle();
    assert.match(text(tree), /It queues on the one GPU ledger and holds the card for about/);
    await clickRendered(renderedButton(tree, "Start training"));
    const [start] = writes(client);
    assert.equal(start[0], "POST");
    assert.equal(start[1], "/api/training/runs");
    assert.equal(start[2].action, "start");
    assert.equal(start[2].setId, SET);
    assert.equal(start[2].recipeId, "ltx25-official-stills-2000-v1", "a set of stills opens on the recommended recipe: Lightricks' trainer at 2,000 steps (owner, 2026-12-02)");
    assert.deepEqual(start[2].previewPlan.cells.map((cell) => [cell.prompt, cell.seed, cell.purpose, cell.source]), [
      [BRIEF.judging[0].prompt, 424242, "held-out", BRIEF.judging[0].source],
      [BRIEF.judging[0].prompt, 77, "held-out", BRIEF.judging[0].source],
      [BRIEF.judging[1].prompt, 424242, "held-out", "typed"],
      [BRIEF.judging[1].prompt, 77, "held-out", "typed"],
    ], "the Brief's words and seeds, byte for byte");
    assert.equal(start[2].previewPlan.density, "every");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: every GPU button on the status line opens a confirm with its cost, and only the confirm's button stops or resumes", async () => {
  const client = await mount(routes({ runs: [runSummary("running")], live: liveView("training") }), { stop: "run", run: RUN });
  try {
    let tree = await client.settle();
    assert.match(text(tree), /TRAINING/);
    await clickRendered(buttonStarting(tree, "Stop now…"));
    assert.deepEqual(writes(client), [], "the status line's button only opens the confirm");
    tree = await client.settle();
    assert.match(text(tree), /Loses steps 401–412 \(12 steps, ≈8 m of GPU\)\. ai-toolkit saves nothing on interrupt/);
    await clickRendered(renderedButton(tree, "Stop now"));
    await clickRendered(buttonStarting(await client.settle(), "Stop after"));
    await clickRendered(renderedButton(await client.settle(), "Stop at the checkpoint"));
    assert.deepEqual(writes(client), [
      ["POST", `/api/training/runs/${RUN}/stop`, { mode: "now" }],
      ["POST", `/api/training/runs/${RUN}/stop`, { mode: "checkpoint" }],
    ]);
    /* Previews are the trainer's, tagged as such, and the stamp says so. */
    const previews = renderedNodes(tree, (node) => node.type === "img" && String(node.props.src).includes(`/api/training/runs/${RUN}/samples/`));
    assert.ok(previews.length >= 6, "the strip draws the recorded previews");
    assert.ok(previews.every((node) => node.props["data-provenance"] === "preview"), "every preview carries data-provenance=preview");
    const [stamp] = renderedNodes(tree, (node) => node.props?.["data-train-stamp"] !== undefined);
    assert.match(text(stamp), /PREVIEW \(trainer sampler, not a take\) · UNJUDGED/);
  } finally {
    client.runtime.dispose();
  }
  const stopped = await mount(routes({ runs: [runSummary("stopped")], live: liveView("stopped", { outcome: "stopped-at-checkpoint", sentence: "Stopped after a checkpoint landed, as asked. Resume trains on from it." }) }), { stop: "run", run: RUN });
  try {
    await clickRendered(buttonStarting(await stopped.settle(), "Resume from 400"));
    assert.deepEqual(writes(stopped), []);
    await clickRendered(renderedButton(await stopped.settle(), "Resume"));
    assert.deepEqual(writes(stopped), [["POST", `/api/training/runs/${RUN}/resume`, {}]]);
  } finally {
    stopped.runtime.dispose();
  }
});

test("Train Run: Resume is not offered while another training run holds the one slot, and says why", async () => {
  const OTHER = "99999999-2222-4333-8444-555555555555";
  const base = routes({ runs: [runSummary("stopped")], live: liveView("stopped", { outcome: "stopped-at-checkpoint", sentence: "Stopped after a checkpoint landed, as asked. Resume trains on from it." }) });
  const client = await mount((url, init, request) => (url === "/api/training/runs" && (init.method ?? "GET") === "GET"
    ? Response.json({ runs: [runSummary("stopped")], offers: OFFERS({ active: OTHER }) })
    : base(url, init, request)), { stop: "run", run: RUN });
  try {
    const tree = await client.settle();
    const resume = buttonStarting(tree, "Resume from 400");
    assert.equal(resume.props.disabled, true);
    assert.match(text(tree), /Another training run is queued or training; one runs at a time\./);
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: a refused run shows the guardian's refusal verbatim and offers no button that starts or resumes", async () => {
  const sentence = "Refused before anything was started. The pool has 61.3 GiB available after ComfyUI was emptied and the planner released, and a 121-frame run needs 86 GiB. Nothing was started.";
  const client = await mount(routes({ runs: [runSummary("failed")], live: liveView("refused", { outcome: "refused", sentence }) }), { stop: "run", run: RUN });
  try {
    const tree = await client.settle();
    const [status] = renderedNodes(tree, (node) => node.props?.["data-train-status"] !== undefined);
    assert.match(text(status), /REFUSED/);
    assert.ok(text(status).includes(sentence), "the refusal in the Cockpit's own words");
    assert.match(text(status), /Start again is the ordinary Start, pressed by you/);
    const pressable = renderedNodes(status, (node) => node.type === "button").map((node) => text(node).trim());
    assert.ok(!pressable.some((label) => /resume|start|retry/i.test(label)), `the status line offers no retry: ${pressable.join(" | ")}`);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Use: Mark available sends the state and the reason the artist typed", async () => {
  const adapters = [{ sha256: ADAPTER, subject: "Bandwidth", trigger: TRIGGER, state: "candidate", stateReason: null, byteLength: 327_000_000, importedAt: "2026-09-28T10:00:00Z", provenance: { trainingRunId: RUN, checkpointStep: 800, datasetSha256: "d".repeat(64) }, keyMap: { bases: [{ loadedKeys: 960, notLoaded: 0 }] } }];
  const client = await mount(routes({ runs: [runSummary("succeeded")], live: liveView("stopped"), adapters }), { stop: "use" });
  try {
    let tree = await client.settle();
    assert.match(text(tree), /v1 · ckpt 800/);
    assert.equal(renderedButton(tree, "Finalize as Bandwidth").props.disabled, true, "a reason is required");
    byLabel(tree, `Why ${ADAPTER.slice(0, 8)} is available`).props.onChange({ target: { value: "she holds in the rain takes" } });
    tree = await client.settle();
    await clickRendered(renderedButton(tree, "Finalize as Bandwidth"));
    assert.deepEqual(writes(client), [["PATCH", `/api/adapters/${ADAPTER}`, { state: "available", reason: "she holds in the rain takes" }]]);
    await clickRendered(renderedButton(await client.settle(), "Open Text → Video"));
    assert.deepEqual(client.opened, ["t2v"], "Use opens the tab where the artist picks it; nothing is bound for them");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Use: Judge verdicts choose the save point, start the reason in the artist's words, show the winning take, and Finalize sends that reason", async () => {
  const later = "ef".repeat(32), OFF = "a0a0a0a0-1111-4111-8111-111111111111", FULL = "b0b0b0b0-2222-4222-8222-222222222222", MED = "c0c0c0c0-3333-4333-8333-333333333333";
  const adapter = (sha256, step) => ({ sha256, subject: "Bandwidth", trigger: TRIGGER, state: "candidate", stateReason: null, byteLength: 327_000_000, importedAt: "2026-09-28T10:00:00Z", provenance: { trainingRunId: RUN, checkpointStep: step, datasetSha256: "d".repeat(64) }, keyMap: { bases: [{ loadedKeys: 960, notLoaded: 0 }] } });
  const take = (runId, strength) => ({ runId, createdAt: "2026-09-30T12:00:00Z", adapterSha256: ADAPTER, strength, seed: 424242, recipe: {} });
  const verdict = (runA, runB, kind, note, createdAt) => ({ verdictId: `${runA}${runB}`, runA, runB, verdict: kind, note, comparison: "controlled", knob: "slot:adapterStrength", createdAt });
  const evaluation = { version: 1, runId: RUN, checkpoint: { sha256: ADAPTER, step: 800, state: "candidate" }, cells: [{ index: 0, label: "rain window · waist up", prompt: "w", seed: 424242, takes: [take(OFF, 0), take(FULL, 1), take(MED, 0.75)], prepare: null, preparationRefusal: null }], pairs: [], limits: [],
    judgments: [verdict(OFF, FULL, "b-better", "looks very good", "2026-09-30T13:00:00Z"), verdict(MED, FULL, "b-better", "", "2026-09-30T13:01:00Z")], coverage: { completedTakes: 3, distinctSeeds: 1, controlledStrengthPairs: 2, judgedPairs: 2 } };
  const client = await mount(routes({ runs: [runSummary("succeeded")], live: liveView("stopped"), adapters: [adapter(later, 1000), adapter(ADAPTER, 800)], judgeRows: [{ runId: FULL, tags: ["judge", `judge-${RUN.replace(/-/g, "").slice(0, 12)}`, `judge-${ADAPTER.slice(0, 12)}-c0-s100`] }], evaluations: { [ADAPTER]: evaluation } }), { stop: "use" });
  try {
    const tree = await client.settle();
    assert.ok(client.requests.some((request) => request.url === `/api/training/runs/${RUN}/evaluation?checkpoint=${ADAPTER}`), "the judged save point's evaluation is read");
    assert.ok(!client.requests.some((request) => request.url === `/api/training/runs/${RUN}/evaluation?checkpoint=${later}`), "a save point Judge made no take of is not read");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-use-chosen"] === ADAPTER).length, 1, "the save point the verdicts favour is on show, not the newest");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-use-recommended"] !== undefined).length, 1);
    assert.match(text(tree), /You said: Full better than LoRA off · “looks very good”/);
    assert.match(text(tree), /You said: Full better than Medium/);
    assert.deepEqual(renderedNodes(tree, (node) => node.type === "video").map((node) => node.props.src), [`/api/lab/runs/${FULL}/playable`], "the winning take plays");
    const box = byLabel(tree, `Why ${ADAPTER.slice(0, 8)} is available`);
    assert.equal(box.props.value, "Judged step 800: Full better than Medium; Full better than LoRA off (“looks very good”).");
    assert.equal(renderedButton(tree, "Finalize as Bandwidth").props.disabled, false);
    await clickRendered(renderedButton(tree, "Finalize as Bandwidth"));
    assert.deepEqual(writes(client), [["PATCH", `/api/adapters/${ADAPTER}`, { state: "available", reason: "Judged step 800: Full better than Medium; Full better than LoRA off (“looks very good”)." }]]);
    await client.settle();
    await clickRendered(renderedNodes(client.draw(), (node) => node.type === "button" && node.props?.title === later)[0]);
    await client.settle();
    assert.equal(renderedNodes(client.draw(), (node) => node.props?.["data-use-chosen"] === later).length, 1);
    assert.match(text(client.draw()), /v1 · ckpt 1000 has not been judged yet/);
    await clickRendered(renderedButton(client.draw(), "Judge it in step 4"));await client.settle();
    assert.equal(client.link().stop, "judge");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Brief: a faceless subject is judged by eye, and its Brief says no instrument can score it", async () => {
  const client = await mount(routes({ sets: [] }), { subject: WISP });
  try {
    const tree = await client.settle();
    assert.match(text(tree), /No instrument here can score a faceless being at all: you judge it by eye\./);
    assert.doesNotMatch(text(tree), /you decide\./, "the human sentence is not shown for a being of light");
  } finally {
    client.runtime.dispose();
  }
});

test("the Lab's queue line names a training run for what it is, not as a production job", async () => {
  const { summarizeLabQueue } = await import("@/lib/lab/lab-queue");
  const summary = summarizeLabQueue({
    comfyReachable: true,
    items: [
      { jobId: "job-1", kind: "training", status: "running", jobClass: "gpu", resourceType: "training-run", resourceId: RUN, shotLabel: "Training Bandwidth · step 12 of 30" },
      { jobId: "job-2", kind: "render clip", status: "queued", jobClass: "gpu", resourceType: null },
    ],
  });
  assert.equal(summary.card, "busy");
  assert.match(summary.headline, /1 training run \(holds the GPU for hours; do not sync\)/);
  assert.match(summary.headline, /1 production job(?!s)/, "the render is still a production job, and only it");
  assert.equal(summary.production.length, 2, "both are listed with the production rows");
});

/* ------------------------------------------------------------ review of the Studio, 2026-09-28 */

const barNode = (tree) => {
  const [node] = renderedNodes(tree, (candidate) => candidate.props?.["data-train-bar"] !== undefined);
  assert.ok(node, "the Brief draws its bar card");
  return node;
};
const tagsIn = (tree) => opaque(tree, "ProvenanceTag").map((node) => node.props.kind);

test("Train Brief: the bar is the subject's own: §8ch only for Bandwidth, §8cg for a wisp, and no measured bar for Zero, whom LTX has never drawn", async () => {
  const bandwidth = await mount(routes());
  try {
    const bar = barNode(await bandwidth.settle());
    assert.equal(bar.props["data-train-bar"], "measured");
    assert.deepEqual(tagsIn(bar), ["measurement"]);
    assert.match(text(bar), /Keep her \(the edit does, 8 of 8\)/);
    assert.match(text(bar), /the edit kept the stranger's in 4 of 8/);
    assert.match(text(bar), /Why the before reel may not look like your matrix take/, "the matrix-take paragraph is her story");
    assert.match(String(opaque(bar, "ProvenanceTag")[0].props.detail), /§8ch/);
  } finally {
    bandwidth.runtime.dispose();
  }
  const zero = await mount(routes({ sets: [] }), { subject: ZERO });
  try {
    const bar = barNode(await zero.settle());
    assert.equal(bar.props["data-train-bar"], "none");
    assert.deepEqual(tagsIn(bar), [], "no measured tag on a subject nothing measured");
    assert.match(text(bar), /LTX has never drawn him: no before reel yet/);
    assert.doesNotMatch(text(bar), /4 of 8|Keep him|matrix take/, "none of Bandwidth's numbers or story");
  } finally {
    zero.runtime.dispose();
  }
  const wisp = await mount(routes({ sets: [] }), { subject: WISP });
  try {
    const bar = barNode(await wisp.settle());
    assert.equal(bar.props["data-train-bar"], "measured");
    assert.match(String(opaque(bar, "ProvenanceTag")[0].props.detail), /§8cg/);
    assert.match(text(bar), /put Zero Wisp into a close LTX frame 4 of 4/);
    assert.match(text(bar), /Judged by eye only: no instrument here can score a faceless being\./);
    assert.doesNotMatch(text(bar), /outfit|4 of 8|keep the face|matrix take/, "not Bandwidth's bar on a being of light");
  } finally {
    wisp.runtime.dispose();
  }
});

test("Train: the words are the subject's own: Zero's Brief never says her or names himself, and the home offers Write his brief", async () => {
  const zero = await mount(routes({ sets: [] }), { subject: ZERO });
  try {
    const words = text(await zero.settle());
    assert.doesNotMatch(words, /beside Zero/, "the height line never names the subject himself");
    assert.match(words, /His height beside anyone else in the shot: say it in the shot's words\./);
    assert.match(words, /No instrument can say it is him; you decide\./);
    assert.doesNotMatch(words, /\bher\b|\bshe\b/, `no "her" on his Brief: ${(words.match(/.{30}\bher\b.{30}/) ?? [""])[0]}`);
  } finally {
    zero.runtime.dispose();
  }
  const home = await mount(routes({ sets: [] }), { subject: null });
  try {
    const tree = await home.settle();
    const card = (id) => renderedNodes(tree, (node) => node.props?.["data-train-subject"] === id)[0];
    assert.match(text(card(ZERO)), /no set yet · LTX has never drawn him/);
    assert.ok(renderedButton(card(ZERO), "Write his brief"), "Zero's first card: his brief");
    assert.ok(renderedButton(card(SUBJECT), "Write her brief"));
    assert.ok(renderedButton(card(WISP), "Write its brief"));
    assert.match(text(card(SUBJECT)), /before reel: the edit put her in 8 of 8/);
    assert.doesNotMatch(text(card(ZERO)), /8 of 8|§8ch/);
  } finally {
    home.runtime.dispose();
  }
});

test("Train home: while a run trains, the status line and its subject's card say whose, the step and the estimated finish, and open that run", async () => {
  const client = await mount(routes({ runs: [runSummary("running")], live: liveView("training") }), { subject: null });
  try {
    const tree = await client.settle();
    const [status] = renderedNodes(tree, (node) => node.props?.["data-train-status"] !== undefined);
    assert.doesNotMatch(text(status), /Nothing trains unless/, "the home does not read as idle while a run trains");
    assert.match(text(status), /TRAINING/);
    assert.match(text(status), /Bandwidth/);
    assert.match(text(status), /step 412 of 1,000 · 41% · done ≈\d\d:\d\d/);
    const [card] = renderedNodes(tree, (node) => node.props?.["data-train-subject"] === SUBJECT);
    assert.match(text(card), /training · step 412 of 1,000 · done ≈\d\d:\d\d \(estimate\)/);
    assert.ok(client.requests.some((request) => request.method === "GET" && request.url.startsWith(`/api/training/runs/${RUN}/live`)), "the home reads the live run");
    await clickRendered(renderedNodes(status, (node) => node.type === "button" && text(node).trim() === "Bandwidth")[0]);
    assert.deepEqual([client.link().subject, client.link().stop, client.link().run], [SUBJECT, "run", RUN]);
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: the sheet names each licence for what it covers: the trainer MIT, the LTX 2.5 base its community licence", async () => {
  const client = await mount(routes(), { stop: "run" });
  try {
    await clickRendered(renderedButton(await client.settle(), "New run…"));
    /* The recommended recipe for a set of stills is Lightricks' trainer; its line names that trainer, never ai-toolkit. */
    assert.match(text(await client.settle()), /Lightricks ltx-trainer 1\.6\.2 \(Apache-2\.0, the trainer\) · base LTX 2\.5 dev BF16/);
    renderedNodes(client.draw(), (node) => node.type === "input" && node.props.name === "train-recipe" && node.props.value === "ltx25-subject-stills-v2")[0].props.onChange();
    const words = text(await client.settle());
    assert.match(words, /ai-toolkit \(ostris\) ecee894 \(MIT, the trainer\) · base LTX 2\.5 dev INT8 ConvRot \(LTX-2\.x Community License; G0-measured\) · an adapter trained on it is an LTX-2\.x Derivative/);
    assert.doesNotMatch(words, /ConvRot \(MIT\)/, "MIT never follows the base's name");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: the light box takes a comma as typed, and Save sends each light word", async () => {
  const client = await mount(routes(), { stop: "set" });
  try {
    await clickRendered(renderedNodes(await client.settle(), (node) => node.type === "button" && node.props["aria-label"] === "Open item 2")[0]);
    await client.settle();
    /* Typed key by key into the box as it stands after each key (a controlled input). */
    for (const key of "night, neon") {
      const box = byLabel(client.draw(), "Light tags");
      box.props.onChange({ target: { value: `${box.props.value}${key}` } });
      await client.settle();
    }
    assert.equal(byLabel(client.draw(), "Light tags").props.value, "night, neon");
    await clickRendered(renderedButton(await client.settle(), "Save"));
    const [patch] = writes(client);
    assert.deepEqual(patch[2].tags, { light: ["night", "neon"] });
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: with previews off, judging words without the trigger do not refuse the Start, and no plan is sent", async () => {
  const brief = { ...BRIEF, judging: [{ prompt: "a woman walks through neon rain", label: "rain", source: "typed" }] };
  const client = await mount(routes({ set: setView({ brief }) }), { stop: "run" });
  try {
    await clickRendered(renderedButton(await client.settle(), "New run…"));
    await client.settle();
    await new Promise((resolve) => setTimeout(resolve, 320));
    let tree = await client.settle();
    assert.equal(buttonStarting(tree, "Start training Bandwidth").props.disabled, true, "previews on: the trigger-less cell refuses the Start");
    byLabel(tree, "Preview density").props.onChange({ target: { value: "off" } });
    await client.settle();
    await new Promise((resolve) => setTimeout(resolve, 320));
    tree = await client.settle();
    const start = buttonStarting(tree, "Start training Bandwidth");
    assert.equal(start.props.disabled, false, "previews off: nothing will be drawn, so nothing is refused");
    await clickRendered(start);
    await clickRendered(renderedButton(await client.settle(), "Start training"));
    const [post] = writes(client);
    assert.equal(post[1], "/api/training/runs");
    assert.equal("previewPlan" in post[2], false, "no plan: nothing is sampled");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: a refused Resume keeps its refusal verbatim and offers Resume again as the artist's labelled press, behind its confirm", async () => {
  const sentence = "Refused before anything was started. The pool has 61.3 GiB available after ComfyUI was emptied and the planner released, and a 121-frame run needs 86 GiB. Nothing was started.";
  const client = await mount(routes({ runs: [runSummary("failed")], live: liveView("refused", { outcome: "refused", sentence, mode: "resume", kept: [100, 200, 300, 400] }) }), { stop: "run", run: RUN });
  try {
    const tree = await client.settle();
    const [status] = renderedNodes(tree, (node) => node.props?.["data-train-status"] !== undefined);
    assert.ok(text(status).includes(sentence), "the refusal in the Cockpit's own words");
    assert.match(text(status), /the ordinary action is Resume, pressed by you, from checkpoint 400/);
    assert.doesNotMatch(text(status), /Start again is the ordinary Start/, "a new Start would begin again from step 0");
    assert.doesNotMatch(text(tree), /No estimate: nothing ran\.|refused by the guardian before the trainer started"|the run was refused before it started/, "the run trained; only its resume never started");
    assert.match(text(tree), /then its Resume was refused before the trainer started/);
    assert.doesNotMatch(text(tree), /Start again is the ordinary Start/, "nowhere on the page: not the status line, not the NOW card");
    await clickRendered(buttonStarting(status, "Resume from 400"));
    assert.deepEqual(writes(client), [], "nothing is re-admitted on its own, or by the status line's button");
    await clickRendered(renderedButton(await client.settle(), "Resume"));
    assert.deepEqual(writes(client), [["POST", `/api/training/runs/${RUN}/resume`, {}]]);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: a Before cell not rendered yet hands its own words and seed to Text → Video, and renders nothing", async () => {
  const client = await mount(routes({ runs: [runSummary("running")], live: liveView("training") }), { stop: "run", run: RUN });
  try {
    await clickRendered(renderedNodes(await client.settle(), (node) => node.type === "button" && node.props["aria-label"] === "Before, rooftop")[0]);
    const tree = await client.settle();
    const [handoff] = renderedNodes(tree, (node) => node.type === "button" && node.props["data-train-before-handoff"] !== undefined);
    assert.ok(handoff, "the Before hero offers the hand-off");
    assert.equal(text(handoff), "Open Text → Video with these words and seed 424242");
    await clickRendered(handoff);
    assert.deepEqual(client.opened, [["t2v", { prompt: BRIEF.judging[0].prompt, seed: 424242 }]]);
    assert.deepEqual(writes(client), [], "a hand-off, never a render");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run: a run is read in plain words, the strip names its stages, and each card's ? opens the guide at its section without writing anything", async () => {
  const stopped = liveView("stopped", { outcome: "stopped-at-checkpoint", sentence: "Stopped after a checkpoint landed, as asked." });
  const client = await mount(routes({ runs: [runSummary("stopped")], live: stopped }), { stop: "run", run: RUN });
  try {
    let tree = await client.settle();
    const [card] = renderedNodes(tree, (node) => node.props?.["data-train-reading"] !== undefined);
    assert.ok(card, "the reading card is on a settled run");
    const rows = renderedNodes(card, (node) => node.props?.["data-train-reading-row"] !== undefined);
    assert.deepEqual(rows.map((node) => [node.props["data-train-reading-row"], node.props["data-tone"]]), [["previews", "watch"], ["loss", "good"], ["memory", "info"], ["checkpoints", "watch"], ["speed", "info"]]);
    const words = text(card);
    assert.match(words, /Checkpoints · 4 of 10 saved, each hashed and checked\./, "this run's own checkpoints");
    assert.match(words, /Memory · Not measured for this run\./);
    assert.match(words, /cannot tell you whether it looks like her/, "the loss is never sold as likeness, in her words");
    const [line] = renderedNodes(tree, (node) => node.props?.["data-train-strip-reading"] !== undefined);
    assert.match(text(line), /Read each row left to right: untrained → learning → arrived → overcooking\. Pick the save point between the last two/);

    const guideOf = (current) => {
      const [modal] = opaque(current, "Modal").filter((node) => node.props.labelledBy === "run-guide-title");
      assert.ok(modal, "the guide is on the page");
      return modal;
    };
    assert.equal(guideOf(tree).props.open, false, "closed until asked");
    await clickRendered(byLabel(tree, "What the loss means"));
    tree = await client.settle();
    const opened = guideOf(tree);
    assert.equal(opened.props.open, true);
    const chips = renderedNodes(opened, (node) => node.type === "button" && node.props["aria-pressed"] === true);
    assert.deepEqual(chips.map((node) => text(node).trim()), ["Loss"], "it opens at the loss");
    assert.match(text(opened), /Overcooking \(the late saves\)\. The same pose, angle or outfit whatever the words say; her looking pasted in/);

    await clickRendered(renderedNodes(guideOf(tree), (node) => node.type === "button" && text(node).trim() === "Memory")[0]);
    tree = await client.settle();
    assert.deepEqual(renderedNodes(guideOf(tree), (node) => node.type === "button" && node.props["aria-pressed"] === true).map((node) => text(node).trim()), ["Memory"]);
    await clickRendered(renderedNodes(guideOf(tree), (node) => node.type === "button" && text(node).trim() === "Close")[0]);
    tree = await client.settle();
    assert.equal(guideOf(tree).props.open, false);

    await clickRendered(byLabel(tree, "More about checkpoints"));
    assert.deepEqual(renderedNodes(guideOf(await client.settle()), (node) => node.type === "button" && node.props["aria-pressed"] === true).map((node) => text(node).trim()), ["Checkpoints"]);
    assert.deepEqual(writes(client), [], "reading and the guide write nothing");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Run guide: a section asked for before the guide's content is on the page is scrolled to once it appears, and a closed guide stops looking", async () => {
  const runtime = await componentRuntime({ clientModules: CLIENT });
  try {
    const { scrollToSection } = await runtime.load("@/components/rnd/lab/train/run-guide");
    const frames = [];
    const scrolled = [];
    let mounted = false;
    const page = {
      find: (id) => (mounted ? { scrollIntoView: (options) => scrolled.push([id, options]) } : null),
      next: (look) => frames.push(look),
      cancel: (frame) => { frames[frame - 1] = null; },
    };
    scrollToSection("memory", page);
    assert.deepEqual(scrolled, [], "nothing to scroll to while the guide is mounting");
    frames.shift()();
    mounted = true;
    frames.shift()();
    assert.deepEqual(scrolled, [["run-guide-memory", { block: "start" }]], "found on a later frame, and scrolled to its start");
    assert.equal(frames.length, 0, "and it stops looking");

    mounted = false;
    const stop = scrollToSection("loss", page);
    assert.equal(frames.length, 1);
    stop();
    assert.equal(frames[0], null, "a closed guide cancels its look");
    assert.doesNotThrow(() => scrollToSection("speed", { find: () => null }), "with no frames to wait on it gives up quietly");
  } finally {
    runtime.dispose();
  }
});

test("Train Run: while a run trains, its reading follows the live cards and speaks of so far", async () => {
  const client = await mount(routes({ runs: [runSummary("running")], live: liveView("training") }), { stop: "run", run: RUN });
  try {
    const tree = await client.settle();
    const [card] = renderedNodes(tree, (node) => node.props?.["data-train-reading"] !== undefined);
    assert.ok(card, "the reading card is on a live run too");
    assert.match(text(card), /Checkpoints · 4 of 10 saved so far, each hashed and checked\./);
    assert.match(text(card), /Previews · 6 of 22 drawn: 2 test scenes at 11 points\./);
  } finally {
    client.runtime.dispose();
  }
});


function setAuditFixture(set = setView({ brief: BRIEF })) {
  return structuredClone(parseTrainingSetAudit({
    version: 1, status: "complete", setId: set.setId, setDigest: set.digest, recipeId: "ltx25-subject-stills-v2", recipeDigest: STILLS_RECIPE_DIGEST,
    transform: { ...TRAINING_AUDIT_TRANSFORM, pillowVersion: "11.3.0" },
    instrument: { status: "available", name: "buffalo_l", models: { ...TRAINING_AUDIT_MODELS }, reason: null },
    createdAt: "2026-09-30T00:00:00Z", workerSha256: "e".repeat(64),
    items: set.items.map((item) => ({
      itemId: item.itemId, position: item.position, kind: item.kind, role: item.role, bytesSha256: item.bytesSha256,
      status: "measured", sourceSize: [1088, 1472], bucket: [608, 832], resize: [615, 832], crop: [3, 0],
      artifact: { file: `${String(item.position).padStart(4, "0")}-${item.bytesSha256.slice(0, 12)}.png`, sha256: "a".repeat(64), rgbSha256: "b".repeat(64), bytes: 200, width: 608, height: 832 },
      faces: [{ box: [200, 100, 306, 232], widthPx: 106, heightPx: 132, confidence: 0.95, poseDeg: { pitch: -2, yaw: -26, roll: 0 } }],
      reason: null,
    })),
  }));
}

test("Train Set inspection: mount only reads; explicit Inspect shows intrinsic portrait pixels and per-item measurements", async () => {
  const set = setView({ brief: BRIEF });
  const report = setAuditFixture(set);
  report.recipeId = "ltx25-subject-smoke-30";
  report.recipeDigest = stableJsonSha256(TRAINING_RECIPES.find((recipe) => recipe.id === report.recipeId));
  const client = await mount(routes({ set, inspectAudit: report }), { stop: "set" });
  try {
    assert.deepEqual(writes(client), [], "mount must never inspect or admit work");
    byLabel(await client.settle(), "Inspection recipe").props.onChange({ target: { value: report.recipeId } });
    assert.equal(byLabel(await client.settle(), "Inspection recipe").props.value, report.recipeId);
    assert.deepEqual(writes(client), [], "changing a draft recipe never inspects or starts training");
    await clickRendered(renderedButton(await client.settle(), "Inspect trainer view"));
    const tree = await client.settle();
    assert.deepEqual(writes(client), [["POST", `/api/training/sets/${SET}/audit`, { expectedSetDigest: set.digest, recipeId: report.recipeId }]]);
    const pictures = renderedNodes(tree, (node) => node.type === "img" && String(node.props.src).includes(`/audit/${"9".repeat(64)}/items/`));
    assert.equal(pictures.length, 2);
    assert.ok(pictures.every((node) => node.props.className.includes("object-contain")));
    assert.equal(renderedNodes(tree, (node) => node.props?.style?.aspectRatio === "608/832").length, 2, "portrait audit pixels retain their aspect ratio");
    assert.match(text(tree), /median 106\.0 px/);
    byLabel(tree, "Show trainer views").props.onChange({ target: { checked: false } });
    const sourceTree = await client.settle();
    assert.equal(byLabel(sourceTree, "Show trainer views").props.checked, false);
    assert.equal(renderedNodes(sourceTree, (node) => node.type === "img" && String(node.props.src).includes("/audit/")).length, 0);
    assert.equal(renderedNodes(sourceTree, (node) => node.type === "img" && !node.props["data-pack-picture"] && String(node.props.src).includes("/api/comfy/view")).length, 2, "original source images return when trainer views are off");
    byLabel(sourceTree, "Show trainer views").props.onChange({ target: { checked: true } });
    const restoredTree = await client.settle();
    assert.equal(byLabel(restoredTree, "Show trainer views").props.checked, true);
    assert.equal(renderedNodes(restoredTree, (node) => node.type === "img" && String(node.props.src).includes("/audit/")).length, 2);
    assert.equal(writes(client).length, 1, "switching display views never re-inspects or admits work");
    await clickRendered(byLabel(tree, "Open item 1"));
    const inspected = await client.settle();
    assert.match(text(inspected), /Pose estimate: yaw -26\.0°/);
    assert.ok(renderedNodes(inspected, (node) => node.type === "a" && text(node) === "Open trainer pixels at original size").length);
    assert.ok(!writes(client).some((entry) => entry[1] === "/api/training/runs"));
  } finally { client.runtime.dispose(); }
});

test("Train Set inspection: a stale report is labelled and never replaces current source tiles", async () => {
  const report = setAuditFixture();
  report.setDigest = "f".repeat(64);
  const client = await mount(routes({ audit: report, auditSha256: "9".repeat(64) }), { stop: "set" });
  try {
    const tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-set-audit"] === "stale").length, 1);
    assert.equal(renderedNodes(tree, (node) => node.type === "img" && String(node.props.src).includes("/audit/")).length, 0);
    assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Show trainer views").length, 0);
    assert.deepEqual(writes(client), []);
  } finally { client.runtime.dispose(); }
});

test("Train Start: no detected face remains advisory; Start carries only the visible audit SHA", async () => {
  const report = setAuditFixture();
  for (const item of report.items) { item.status = "no-face"; item.faces = []; }
  const client = await mount(routes({ audit: report, auditSha256: "9".repeat(64) }), { stop: "run" });
  try {
    await clickRendered(renderedButton(await client.settle(), "New run…"));
    await client.settle();
    await new Promise((resolve) => setTimeout(resolve, 320));
    const tree = await client.settle();
    const start = buttonStarting(tree, "Start training Bandwidth");
    assert.equal(start.props.disabled, false, "face advice must not become admission authority");
    assert.match(text(tree), /2 with no face detected/);
    await clickRendered(start);
    await clickRendered(renderedButton(await client.settle(), "Start training"));
    const sent = writes(client).find((entry) => entry[1] === "/api/training/runs")[2];
    assert.equal(sent.setAuditSha256, "9".repeat(64));
    assert.equal(Object.hasOwn(sent, "audit"), false, "the browser cannot submit its own measurements");
  } finally { client.runtime.dispose(); }
});


test("Train Set inspection: matching recipe ID with an older recipe digest remains stale", async () => {
  const report = setAuditFixture();
  report.recipeDigest = "0".repeat(64);
  parseTrainingSetAudit(report);
  const client = await mount(routes({ audit: report, auditSha256: "9".repeat(64) }), { stop: "set" });
  try {
    const tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-set-audit"] === "stale").length, 1);
    assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Show trainer views").length, 0);
  } finally { client.runtime.dispose(); }
});

for (const first of ["inspect-a", "read-b"]) test(`Train Set inspection: switching sets preserves B when ${first} settles first`, async () => {
  const B = "bbbbbbbb-2222-4333-8444-555555555555";
  const a = setView({ brief: BRIEF });
  const b = { ...setView({ brief: BRIEF }), setId: B, name: "Another set", digest: "b".repeat(64) };
  const auditA = setAuditFixture(a);
  const auditB = setAuditFixture(b);
  for (const item of auditB.items) { item.faces[0].widthPx = 77; item.faces[0].box[2] = item.faces[0].box[0] + 77; }
  parseTrainingSetAudit(auditB);
  let finishA, finishB;
  const delayedA = new Promise((resolve) => { finishA = resolve; });
  const delayedB = new Promise((resolve) => { finishB = resolve; });
  const base = routes({ sets: [a, b], set: a });
  const client = await mount((url, init, request) => {
    if (url === `/api/training/sets/${SET}/audit` && (init.method ?? "GET") === "POST") return delayedA;
    if (url === `/api/training/sets/${B}`) return Response.json({ set: b });
    if (url === `/api/training/sets/${B}/audit`) return delayedB;
    return base(url, init, request);
  }, { stop: "set" });
  try {
    await clickRendered(renderedButton(await client.settle(), "Inspect trainer view"));
    byLabel(await client.settle(), "Training set").props.onChange({ target: { value: B } });
    await client.settle();
    const settleA = () => finishA(Response.json({ audit: auditA, auditSha256: "9".repeat(64), currentRecipeDigest: STILLS_RECIPE_DIGEST }));
    const settleB = () => finishB(Response.json({ audit: auditB, auditSha256: "8".repeat(64), currentRecipeDigest: STILLS_RECIPE_DIGEST }));
    if (first === "inspect-a") { settleA(); await client.settle(); settleB(); }
    else { settleB(); await client.settle(); settleA(); }
    const tree = await client.settle();
    assert.match(text(tree), /median 77\.0 px/);
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-set-audit"] === "current").length, 1);
    assert.deepEqual(writes(client), [["POST", `/api/training/sets/${SET}/audit`, { expectedSetDigest: a.digest, recipeId: "ltx25-subject-stills-v2" }]], "switching never submits B or changes its report");
  } finally { client.runtime.dispose(); }
});


test("Train Set follows the selected Run's set, preserves explicit choice, and does not call another set stale", async () => {
  const otherSetId = "88888888-2222-4333-8444-555555555555", otherRunId = "99999999-2222-4333-8444-555555555555";
  const own = setView({brief: BRIEF}), other = {...setView({brief: BRIEF}),setId:otherSetId,name:"Other set",digest:"e".repeat(64)};
  const newest = runSummary("succeeded"), old = {...runSummary("succeeded"),run:{...runSummary("succeeded").run,runId:otherRunId,setId:otherSetId,setDigest:other.digest}};
  const fallback = routes({sets:[other,own],set:own,runs:[newest,old],live:null});
  const client = await mount((url,init) => {
    if(url === `/api/training/sets/${otherSetId}`) return Response.json({set:other});
    if(url === `/api/training/sets/${otherSetId}/audit`) return Response.json({audit:null,auditSha256:null,currentRecipeDigest:null});
    if(url.startsWith(`/api/training/runs/${otherRunId}/live`)) return Response.json(null);
    return fallback(url,init);
  }, {stop:"set",run:RUN});
  try {
    assert.equal(byLabel(client.draw(),"Training set").props.value,SET,"the first listed set is not the selected Run's set");
    byLabel(client.draw(),"Training set").props.onChange({target:{value:otherSetId}}); await client.settle();
    assert.equal(byLabel(client.draw(),"Training set").props.value,otherSetId);
    assert.doesNotMatch(text(client.draw()),/the set has changed since/);
    await clickRendered(buttonStarting(client.draw(),"3 Train")); await client.settle();
    byLabel(client.draw(),"Training run").props.onChange({target:{value:otherRunId}}); await client.settle();
    await clickRendered(buttonStarting(client.draw(),"2 Training set")); await client.settle();
    assert.equal(byLabel(client.draw(),"Training set").props.value,otherSetId);
    await clickRendered(buttonStarting(client.draw(),"3 Train")); await client.settle();
    byLabel(client.draw(),"Training run").props.onChange({target:{value:RUN}}); await client.settle();
    await clickRendered(buttonStarting(client.draw(),"2 Training set")); await client.settle();
    assert.equal(byLabel(client.draw(),"Training set").props.value,SET,"choosing another Run clears the previous Run's set override");
    own.digest = "f".repeat(64);
    byLabel(client.draw(),"Training set").props.onChange({target:{value:otherSetId}}); await client.settle();
    byLabel(client.draw(),"Training set").props.onChange({target:{value:SET}}); await client.settle();
    assert.match(text(client.draw()),/the set has changed since/,"same-ID byte drift still warns");
    assert.deepEqual(writes(client),[]);
  } finally { client.runtime.dispose(); }
});

test("Train Run distinguishes another selected set from later edits of its own set", async () => {
  const runtime = await componentRuntime({ clientModules: CLIENT });
  try {
    const { RunStop } = await runtime.load("@/components/rnd/lab/train/run-stop");
    const summary = runSummary("succeeded");
    const props = {subject:CHARACTERS[0],set:{...setView(),setId:"another",digest:"e".repeat(64)},runs:[summary],runId:RUN,live:null,liveError:null,offers:OFFERS(),nowMs:0,link:{subject:SUBJECT,stop:"run",run:RUN,step:null,cell:null},onLinkChange(){},onStarted(){},onOpenTool(){},sheetOpen:false,onSheet(){}};
    const different = text(runtime.render(RunStop,props));
    assert.match(different,/Viewing a different set/); assert.doesNotMatch(different,/the set has changed since|stale:/);
    const changed = text(runtime.render(RunStop,{...props,set:{...props.set,setId:SET}}));
    assert.match(changed,/the set has changed since/); assert.doesNotMatch(changed,/Viewing a different set/);
  } finally { runtime.dispose(); }
});

test("Train Use: explicitly opening one checkpoint hands off its exact SHA at strength1 without marking or rendering", async () => {
  const other='cd'.repeat(32);
  const adapters = [ADAPTER,other].map((sha256,index)=>({ sha256, subject:"Bandwidth",trigger:TRIGGER,state:"candidate",stateReason:null,byteLength:327_000_000,importedAt:"2026-09-30T10:00:00Z",provenance:{trainingRunId:RUN,checkpointStep:index?900:1000,datasetSha256:"d".repeat(64)},keyMap:{bases:[]} }));
  const client=await mount(routes({runs:[runSummary("succeeded")],live:liveView("done"),adapters}),{stop:"use"});
  try{
    const pills=renderedNodes(await client.settle(),node=>node.type==="button"&&[ADAPTER,other].includes(node.props?.title));
    assert.deepEqual(pills.map(node=>node.props.title),[ADAPTER,other],"one save point button each, the later step first");
    assert.equal(renderedNodes(client.draw(),node=>node.type==="button"&&text(node)==="Try it in Text → Video").length,1,"one Try button, for the save point on show");
    await clickRendered(pills[1]);await client.settle();
    assert.equal(renderedNodes(client.draw(),node=>node.props?.["data-use-chosen"]===other).length,1);
    await clickRendered(renderedButton(client.draw(),"Try it in Text → Video"));
    assert.deepEqual(client.opened,[["t2v",{adapterSha256:other,adapterStrength:1}]]);
    assert.deepEqual(writes(client),[],"opening is navigation, not availability or GPU work");
  }finally{client.runtime.dispose();}
});


test("Train Judge is the actual mounted workspace and keyed Run changes discard prior checkpoint state and late evidence",async()=>{
  const second="99999999-2222-4333-8444-555555555555", old="b".repeat(64), other="c".repeat(64);
  const a=runSummary("succeeded"),b=runSummary("succeeded");b.run={...b.run,runId:second,createdAt:"2026-09-29T05:00:00Z"};
  const registry=[{sha256:ADAPTER,state:"candidate",provenance:{trainingRunId:RUN,checkpointStep:1000}},{sha256:old,state:"candidate",provenance:{trainingRunId:RUN,checkpointStep:900}},{sha256:other,state:"candidate",provenance:{trainingRunId:second,checkpointStep:1000}}];
  const report=(id,sha,words)=>({version:1,runId:id,checkpoint:{sha256:sha,step:1000,state:"candidate"},cells:[{index:0,label:"Original",prompt:words,seed:77,takes:[],prepare:null,preparationRefusal:"Fixture has no prepared take."}],pairs:[],judgments:[],coverage:{completedTakes:0,distinctSeeds:0,controlledStrengthPairs:0,judgedPairs:0},limits:[]});
  let release;const late=new Promise(resolve=>{release=resolve;});
  const base=routes({runs:[b,a],adapters:registry});
  const client=await mount((url,init)=>{
    if(url===`/api/training/runs/${RUN}/evaluation`)return Response.json(report(RUN,ADAPTER,"A original words"));
    if(url===`/api/training/runs/${RUN}/evaluation?checkpoint=${old}`)return late;
    if(url===`/api/training/runs/${second}/evaluation`)return Response.json(report(second,other,"B exact current words"));
    if(url.startsWith(`/api/training/runs/${second}/evaluation?`))return Response.json({error:"Foreign A checkpoint on B"},{status:400});
    if(url.startsWith(`/api/training/runs/${second}/live`))return Response.json(null);
    return base(url,init);
  },{stop:"judge",run:RUN});
  try{
    assert.equal(opaque(client.draw(),"JudgeStop").length,0,"the real Judge child executes");
    assert.equal(renderedNodes(client.draw(),node=>node.props?.["data-training-judge"]!==undefined).length,1);
    assert.equal(byLabel(client.draw(),"Training run").props.value,RUN);
    byLabel(client.draw(),"Checkpoint to judge").props.onChange({target:{value:old}});await client.settle();
    assert.ok(client.requests.some(request=>request.url.endsWith(`/evaluation?checkpoint=${old}`)));
    byLabel(client.draw(),"Training run").props.onChange({target:{value:second}});await client.settle();
    assert.equal(client.link().run,second);assert.equal(byLabel(client.draw(),"Checkpoint to judge").props.value,other);assert.match(text(client.draw()),/B exact current words/);
    release(Response.json(report(RUN,old,"A delayed words must not return")));await client.settle();
    assert.equal(byLabel(client.draw(),"Checkpoint to judge").props.value,other);assert.doesNotMatch(text(client.draw()),/A delayed words/);
    assert.equal(client.requests.some(request=>request.url.startsWith(`/api/training/runs/${second}/evaluation?`)),false,"the new Run never receives the old checkpoint selector");
    await clickRendered(renderedButton(client.draw(),"Improve training set"));await client.settle();assert.equal(client.link().stop,"set");
    assert.deepEqual(writes(client),[]);assert.deepEqual(client.opened,[]);
  }finally{client.runtime.dispose();}
});

test("Train Judge without a run explains the missing evidence and makes no evaluation request",async()=>{
  const client=await mount(routes(),{stop:"judge"});
  try{assert.match(text(client.draw()),/Nothing to judge yet\. Judge compares a finished run's checkpoints/);assert.equal(client.requests.some(request=>request.url.includes("/evaluation")),false);assert.deepEqual(writes(client),[]);}finally{client.runtime.dispose();}
});


test("Train Use shows only the selected Run's checkpoints while retaining correct version labels",async()=>{
  const second="99999999-2222-4333-8444-555555555555",sha2="c".repeat(64);
  const a=runSummary("succeeded"),b=runSummary("succeeded");b.run={...b.run,runId:second,createdAt:"2026-09-29T05:00:00Z"};
  const adapter=(sha,id)=>({sha256:sha,subject:"Bandwidth",trigger:TRIGGER,state:"candidate",stateReason:null,byteLength:327_000_000,importedAt:"2026-09-30T10:00:00Z",provenance:{trainingRunId:id,checkpointStep:1000,datasetSha256:"d".repeat(64)},keyMap:{bases:[]}});
  const base=routes({runs:[b,a],adapters:[adapter(ADAPTER,RUN),adapter(sha2,second)]});
  const client=await mount((url,init)=>url.startsWith(`/api/training/runs/${second}/live`)?Response.json(null):base(url,init),{stop:"use",run:RUN});
  try{
    assert.match(text(client.draw()),/v1 · ckpt 1000/);assert.equal(renderedNodes(client.draw(),node=>node.props?.title===sha2).length,0);
    await clickRendered(renderedButton(client.draw(),"Try it in Text → Video"));assert.equal(client.opened[0][1].adapterSha256,ADAPTER);
    byLabel(client.draw(),"Training run").props.onChange({target:{value:second}});await client.settle();
    assert.match(text(client.draw()),/v2 · ckpt 1000/);assert.equal(renderedNodes(client.draw(),node=>node.props?.title===ADAPTER).length,0);
    await clickRendered(renderedButton(client.draw(),"Try it in Text → Video"));assert.equal(client.opened[1][1].adapterSha256,sha2);assert.deepEqual(writes(client),[]);
  }finally{client.runtime.dispose();}
});

test("Train Use keyed subject change cannot offer a prior subject's late adapter response",async()=>{
  const second="99999999-2222-4333-8444-555555555555",set2="88888888-2222-4333-8444-555555555555",sha2="c".repeat(64);
  const a=runSummary("succeeded"),b=runSummary("succeeded");b.run={...b.run,runId:second,setId:set2,subjectId:ZERO,subjectName:"Zero",trigger:"example_zero",createdAt:"2026-09-29T05:00:00Z",manifest:{...b.run.manifest,setId:set2,subjectId:ZERO,subjectName:"Zero",trigger:"example_zero"}};
  const setB={...setView(),setId:set2,subjectId:ZERO,subjectName:"Zero",trigger:"example_zero"};
  const adapter=(sha,id,subject,trigger)=>({sha256:sha,subject,trigger,state:"candidate",stateReason:null,byteLength:327_000_000,importedAt:"2026-09-30T10:00:00Z",provenance:{trainingRunId:id,checkpointStep:1000,datasetSha256:"d".repeat(64)},keyMap:{bases:[]}});
  const old=adapter(ADAPTER,RUN,"Bandwidth",TRIGGER),current=adapter(sha2,second,"Zero","example_zero");
  let release,reads=0;const late=new Promise(resolve=>{release=resolve;});const base=routes({runs:[b,a],sets:[setView(),setB]});
  const client=await mount((url,init)=>{
    if(url==="/api/adapters")return ++reads===1?late:Response.json({adapters:[old,current]});
    if(url===`/api/training/sets/${set2}`)return Response.json({set:setB});
    if(url.startsWith(`/api/training/runs/${second}/live`))return Response.json(null);
    return base(url,init);
  },{stop:"use",run:RUN});
  try{
    assert.equal(reads,1);byLabel(client.draw(),"Subject").props.onChange({target:{value:ZERO}});await client.settle();
    assert.equal(byLabel(client.draw(),"Training run").props.value,second);assert.equal(renderedNodes(client.draw(),node=>node.props?.title===sha2).length,1);
    release(Response.json({adapters:[old,current]}));await client.settle();
    assert.equal(renderedNodes(client.draw(),node=>node.props?.title===ADAPTER).length,0);assert.equal(renderedNodes(client.draw(),node=>node.props?.title===sha2).length,1);
    await clickRendered(renderedButton(client.draw(),"Try it in Text → Video"));assert.deepEqual(client.opened,[["t2v",{adapterSha256:sha2,adapterStrength:1}]]);assert.deepEqual(writes(client),[]);
  }finally{client.runtime.dispose();}
});


for (const stop of ["judge", "use"]) {
  test(`Train ${stop}: New run reaches the real training sheet and confirm without starting training`,async()=>{
    const base=routes({runs:[runSummary("succeeded")]});
    const client=await mount((url,init)=>url.endsWith(`/training/runs/${RUN}/evaluation`)?Response.json({version:1,runId:RUN,checkpoint:null,cells:[],pairs:[],judgments:[],coverage:{completedTakes:0,distinctSeeds:0,controlledStrengthPairs:0,judgedPairs:0},limits:[]}):base(url,init),{stop,run:RUN});
    try{
      await clickRendered(renderedButton(await client.settle(),"New run…"));await client.settle();
      assert.equal(client.link().stop,"run");
      await new Promise(resolve=>setTimeout(resolve,300));const tree=await client.settle();
      const start=buttonStarting(tree,"Start training Bandwidth · Best likeness");assert.equal(start.props.disabled,false);
      assert.deepEqual(writes(client),[]);
      await clickRendered(start);await client.settle();
      assert.equal(renderedButton(client.draw(),"Start training").props.disabled,false,"the existing final confirmation is reachable");assert.deepEqual(writes(client),[],"opening preparation and confirmation does not admit training");
    }finally{client.runtime.dispose();}
  });
}


function finishedExtensionRun(id = RUN, subjectId = SUBJECT) {
  const summary = runSummary("succeeded");
  summary.run.runId = id; summary.run.subjectId = subjectId;
  summary.run.subjectName = CHARACTERS.find(c => c.id === subjectId).name;
  summary.run.record = { checkpoints: [{ file: "lora_000000900.safetensors", sha256: "9".repeat(64) }, { file: "lora.safetensors", sha256: ADAPTER }], attempts: [{ timing: { sPerStepMedian: 3 } }] };
  return summary;
}
const additionalInput = tree => {
  const inputs = renderedNodes(tree, node => node.type === "input" && node.props.type === "number");
  assert.equal(inputs.length, 1); return inputs[0];
};
function extensionRoutes(runs, extra = {}) {
  const base = routes({ runs });
  return (url, init) => {
    if (url === "/api/training/runs" && (init.method ?? "GET") === "GET") return Response.json({ runs, offers: OFFERS(extra) });
    if (/\/live(?:\?|$)/.test(url)) {
      const value = liveView("stopped"); value.run.runId = url.split("/")[4]; value.run.status = "succeeded"; value.run.step = 1000;
      value.now = trainingNow({ runStatus: "succeeded", jobStatus: null, jobPhase: null, activity: null, step: 1000, maxSteps: 1000, stopMode: null, outcome: "succeeded", outcomeSentence: null, events: [] });
      return Response.json(value);
    }
    if (/\/evaluation(?:\?|$)|\/report(?:\?|$)/.test(url)) return Response.json({ error: "No fixture report" }, { status: 404 });
    return base(url, init);
  };
}

test("Train extension: sheet click alone writes nothing; explicit Start queues one child with the exact final checkpoint", async () => {
  const parent = finishedExtensionRun(), frozen = structuredClone(parent), childId = TAKE2;
  const base = extensionRoutes([parent]); let admitted = false;
  const client = await mount((url, init) => {
    if (url === `/api/training/runs/${RUN}/extend`) { admitted = true; return Response.json({ run: { runId: childId } }, { status: 202 }); }
    if (url === "/api/training/runs" && admitted) return Response.json({ runs: [finishedExtensionRun(childId), parent], offers: OFFERS() });
    return base(url, init);
  }, { stop: "judge", run: RUN });
  try {
    assert.deepEqual(writes(client), []);
    await clickRendered(renderedButton(client.draw(), "Extend training…"));
    let tree = await client.settle(); assert.deepEqual(writes(client), []);
    assert.equal(renderedButton(tree, "Start additional training").props.disabled, true);
    additionalInput(tree).props.onChange({ target: { value: "200" } });
    tree = await client.settle(); assert.match(text(tree), /1000 → 1200 total steps/);
    await clickRendered(renderedButton(tree, "Start additional training")); await client.settle();
    assert.deepEqual(writes(client), [["POST", `/api/training/runs/${RUN}/extend`, { additionalSteps: 200, expectedCheckpointSha256: ADAPTER }]]);
    assert.equal(client.link().run, childId); assert.equal(client.link().stop, "run");
    assert.deepEqual(parent, frozen, "the original Run is not edited");
  } finally { client.runtime.dispose(); }
});

for (const [name, offers, status] of [["active training", { active: TAKE2 }, "succeeded"], ["host refusal", { hostRefusal: "Training requires DGX Spark." }, "succeeded"], ["unfinished Run", {}, "running"]]) {
  test(`Train extension: ${name} cannot open the extension sheet`, async () => {
    const parent = finishedExtensionRun(); parent.status = status;
    const client = await mount(extensionRoutes([parent], offers), { stop: "judge", run: RUN });
    try {
      const buttons = renderedNodes(client.draw(), node => node.type === "button" && text(node) === "Extend training…");
      if (status === "succeeded") assert.equal(buttons[0].props.disabled, true); else assert.equal(buttons.length, 0);
      assert.deepEqual(writes(client), []);
    } finally { client.runtime.dispose(); }
  });
}

for (const change of ["subject", "run"]) {
  test(`Train extension: switching ${change} discards the old sheet and its additional-step draft`, async () => {
    const first = finishedExtensionRun(), second = finishedExtensionRun(TAKE2, change === "subject" ? ZERO : SUBJECT);
    const client = await mount(extensionRoutes([first, second]), { stop: "judge", run: RUN });
    try {
      await clickRendered(renderedButton(client.draw(), "Extend training…"));
      additionalInput(await client.settle()).props.onChange({ target: { value: "200" } });
      await client.settle(); byLabel(client.draw(), change === "subject" ? "Subject" : "Training run").props.onChange({ target: { value: change === "subject" ? ZERO : TAKE2 } });
      let tree = await client.settle();
      assert.equal(renderedNodes(tree, node => node.type === "input" && node.props.type === "number").length, 0);
      await clickRendered(renderedButton(tree, "Extend training…")); tree = await client.settle();
      assert.equal(additionalInput(tree).props.value, ""); assert.deepEqual(writes(client), []);
    } finally { client.runtime.dispose(); }
  });
}

test("Train extension: an old admitted reply cannot navigate a newly selected subject back to its parent", async () => {
  const first = finishedExtensionRun(), second = finishedExtensionRun(TAKE2, ZERO);
  const base = extensionRoutes([first, second]); let resolveAdmission;
  const client = await mount((url, init) => url === `/api/training/runs/${RUN}/extend` ? new Promise(resolve => { resolveAdmission = resolve; }) : base(url, init), { stop: "judge", run: RUN });
  try {
    await clickRendered(renderedButton(client.draw(), "Extend training…"));
    additionalInput(await client.settle()).props.onChange({ target: { value: "200" } });
    await clickRendered(renderedButton(await client.settle(), "Start additional training"));
    byLabel(client.draw(), "Subject").props.onChange({ target: { value: ZERO } }); await client.settle();
    assert.equal(client.link().subject, ZERO);
    await clickRendered(renderedButton(client.draw(), "Extend training…"));
    additionalInput(await client.settle()).props.onChange({ target: { value: "350" } }); await client.settle();
    resolveAdmission(Response.json({ run: { runId: TAKE } }, { status: 202 })); await client.settle();
    assert.equal(client.link().subject, ZERO, "late success must not restore the closed sheet's subject");
    assert.notEqual(client.link().run, TAKE, "late success must not select a child of the old subject");
    assert.equal(writes(client).length, 1);
    assert.equal(additionalInput(client.draw()).props.value, "350", "old onClose cannot close the newly opened context's sheet");
  } finally { client.runtime.dispose(); }
});


test("Train extension: unmounting during admission prevents an old navigation or refresh", async () => {
  const base = extensionRoutes([finishedExtensionRun()]); let resolveAdmission;
  const client = await mount((url, init) => url === `/api/training/runs/${RUN}/extend` ? new Promise(resolve => { resolveAdmission = resolve; }) : base(url, init), { stop: "judge", run: RUN });
  await clickRendered(renderedButton(client.draw(), "Extend training…"));
  additionalInput(await client.settle()).props.onChange({ target: { value: "200" } });
  await clickRendered(renderedButton(await client.settle(), "Start additional training"));
  const before = structuredClone(client.link()), reads = client.requests.filter(r => r.url === "/api/training/runs").length;
  client.runtime.dispose(); resolveAdmission(Response.json({ run: { runId: TAKE } }, { status: 202 }));
  for (let tick = 0; tick < 12; tick++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(client.link(), before); assert.equal(client.requests.filter(r => r.url === "/api/training/runs").length, reads); assert.equal(writes(client).length, 1);
});

test("Train extension: leaving and returning to the same parent does not revive its old pending navigation", async () => {
  const base = extensionRoutes([finishedExtensionRun(), finishedExtensionRun(TAKE2, ZERO)]); let resolveAdmission;
  const client = await mount((url, init) => url === `/api/training/runs/${RUN}/extend` ? new Promise(resolve => { resolveAdmission = resolve; }) : base(url, init), { stop: "judge", run: RUN });
  try {
    await clickRendered(renderedButton(client.draw(), "Extend training…"));
    additionalInput(await client.settle()).props.onChange({ target: { value: "200" } });
    await clickRendered(renderedButton(await client.settle(), "Start additional training"));
    byLabel(client.draw(), "Subject").props.onChange({ target: { value: ZERO } }); await client.settle();
    byLabel(client.draw(), "Subject").props.onChange({ target: { value: SUBJECT } }); await client.settle();
    const before = structuredClone(client.link());
    resolveAdmission(Response.json({ run: { runId: TAKE } }, { status: 202 })); await client.settle();
    assert.deepEqual(client.link(), before); assert.equal(writes(client).length, 1);
  } finally { client.runtime.dispose(); }
});


test("Train extension: switching context while the admitted child's index refresh waits cannot navigate back", async () => {
  const first = finishedExtensionRun(), second = finishedExtensionRun(TAKE2, ZERO);
  const base = extensionRoutes([first, second]); let admitted = false, resolveReload;
  const client = await mount((url, init) => {
    if (url === `/api/training/runs/${RUN}/extend`) { admitted = true; return Response.json({ run: { runId: TAKE } }, { status: 202 }); }
    if (url === "/api/training/runs" && admitted) return new Promise(resolve => { resolveReload = resolve; });
    return base(url, init);
  }, { stop: "judge", run: RUN });
  try {
    await clickRendered(renderedButton(client.draw(), "Extend training…"));
    additionalInput(await client.settle()).props.onChange({ target: { value: "200" } });
    await clickRendered(renderedButton(await client.settle(), "Start additional training")); await client.settle();
    assert.equal(typeof resolveReload, "function");
    byLabel(client.draw(), "Subject").props.onChange({ target: { value: ZERO } }); await client.settle();
    resolveReload(Response.json({ runs: [first, second, finishedExtensionRun(TAKE)], offers: OFFERS() })); await client.settle();
    assert.equal(client.link().subject, ZERO); assert.notEqual(client.link().run, TAKE);
    assert.equal(writes(client).length, 1);
  } finally { client.runtime.dispose(); }
});

test("Train Brief helpers: every example scene passes Start's own validator with the trigger as stored, and a seed box is a seed or nothing", async () => {
  const scenes = await import("@/lib/training/training-test-scenes");
  const { parsePreviewPlan } = await import("@/lib/training/training-preview-plan");
  for (const [faceless, pronoun] of [[false, null], [false, "her"], [false, "him"], [true, null], [true, "it"]]) {
    const examples = scenes.trainingTestSceneExamples("bndw", faceless, pronoun);
    assert.ok(examples.length >= 4);
    const plan = { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: examples.map((example, index) => ({ index, prompt: example.prompt, seed: 424242, label: example.label, purpose: "held-out", source: "typed" })) };
    assert.deepEqual(parsePreviewPlan(plan, { trigger: "bndw", trainCaptions: [] }).refusals, [], faceless ? "light-being examples" : "person examples");
    for (const example of examples) assert.equal(scenes.trainingTestSceneGuidance(example.prompt, "bndw").problems.length, 0);
  }
  /* A made-up trigger carries no gender (LTX_2_5_REFERENCE §6, 2026-11-13): a person's examples name the recorded pronoun once, and none when none is recorded. */
  for (const example of scenes.trainingTestSceneExamples("bndw", false, "her")) assert.equal(example.prompt.match(/\bher\b/g)?.length, 1, example.label);
  assert.equal(scenes.trainingTestSceneExamples("bndw", false, "her").find((example) => example.label === "market").prompt, "bndw walks through a busy open-air market at midday, waist up, fruit stalls on both sides of her", "the market words with her pronoun, framed waist up");
  for (const example of scenes.trainingTestSceneExamples("bndw", false, null)) assert.doesNotMatch(example.prompt, /\b(her|him|them|she|he|they)\b/, example.label);
  /*
   * Every person example is waist up or chest up (MEASURED_REFERENCE §8c: at 1920×1088 a full-body framing gave a face
   * that scored as a stranger; §8cn: the 2026-11-13 Judge takes of "seen head to toe" put her face at 94-125 px tall).
   * Break-tested 2026-11-13: the market example put back to "seen head to toe" (red here).
   */
  for (const pronoun of [null, "her", "him"]) {
    for (const example of scenes.trainingTestSceneExamples("bndw", false, pronoun)) {
      assert.doesNotMatch(example.prompt, /head[\s-]+to[\s-]+(toe|foot|feet)|full[\s-]+(body|length|figure)|whole[\s-]+body/i, example.label);
      assert.match(example.prompt, /\b(waist|chest) up\b/, example.label);
      assert.equal(scenes.trainingTestSceneFramingAdvice(example.prompt, false), null, `${example.label}: an example never earns the advice`);
    }
  }
  assert.deepEqual(scenes.trainingTestSceneGuidance("", "bndw"), { empty: true, problems: [] });
  assert.deepEqual(scenes.trainingTestSceneGuidance("bndw -- fast", "bndw").problems.length, 1, "the flag refusal Start would give");
  assert.equal(scenes.TRAINING_PREVIEWED_SCENES, 2);
  for (const [box, seed] of [["", null], ["  ", null], ["-1", null], ["1.5", null], ["abc", null], ["4294967296", null], ["0", 0], ["77", 77], [" 424242 ", 424242], ["4294967295", 4294967295]]) {
    assert.equal(scenes.trainingSeedFromText(box), seed, JSON.stringify(box));
  }
});

/*
 * FRAMING TOO WIDE FOR A FACE (2026-11-13): advice, never a refusal. Break-tested 2026-11-13, each seen red and
 * restored: the advice function returning null (red: the helper test and the Brief test); the faceless check removed
 * (red: the being-of-light assertions in both).
 */
const HEAD_TO_TOE = "bndw walks through a busy open-air market at midday, seen head to toe, fruit stalls on both sides of her";
const FRAMING_ADVICE = `"head to toe" frames her too wide for her face to read, and a face that small can come back as someone else's. Waist up or chest up keeps the face. Start still accepts these words.`;

test("Train Brief helpers: a person's scene framed too wide for the face gets advice with its source and Start still accepts it; a being of light gets none", async () => {
  const scenes = await import("@/lib/training/training-test-scenes");
  const { subjectWords } = await import("@/lib/training/training-subject");
  const advice = scenes.trainingTestSceneFramingAdvice(HEAD_TO_TOE, false, subjectWords("she"));
  assert.ok(advice, "the head-to-toe market scene gets advice");
  assert.equal(advice.phrase, "head to toe");
  assert.equal(advice.words, FRAMING_ADVICE);
  assert.match(advice.source, /^MEASURED_REFERENCE §8c \(DGX Spark, 2026-09-16\): at 1920×1088 a full-body framing gave a face 98 px tall/);
  for (const words of ["bndw on a pier, full body", "bndw full-length in a long hall", "a full figure of bndw in the snow", "bndw seen from a distance on the beach", "an extreme wide view of bndw on the dunes", "bndw from head-to-toe in a corridor", "a wide shot of bndw in a field"]) {
    assert.ok(scenes.trainingTestSceneFramingAdvice(words, false), words);
  }
  for (const words of ["bndw waits at a bus stop at dusk, waist up, mountains in the distance", "bndw chest up in the rain", ""]) {
    assert.equal(scenes.trainingTestSceneFramingAdvice(words, false), null, JSON.stringify(words));
  }
  assert.equal(scenes.trainingTestSceneFramingAdvice(HEAD_TO_TOE, true, subjectWords("it")), null, "a being of light has no face to lose");
  assert.equal(scenes.trainingTestSceneFramingAdvice("bndw drifts over the dunes, seen from a distance", true), null);
  /* Start accepts the words exactly as typed: the advice is not one of its refusals. */
  assert.deepEqual(scenes.trainingTestSceneGuidance(HEAD_TO_TOE, "bndw"), { empty: false, problems: [] });
  const plan = { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: [{ index: 0, prompt: HEAD_TO_TOE, seed: 424242, label: "market", purpose: "held-out", source: "typed" }] };
  assert.deepEqual(parsePreviewPlan(plan, { trigger: "bndw", trainCaptions: [] }).refusals, [], "Start's own validator");
});

const sceneAdvice = (tree) => renderedNodes(tree, (node) => node.props?.["data-train-scene-advice"] !== undefined);

test("Train Brief: a head-to-toe scene shows the framing advice under it and stays ready; the face line says what §8c measured, with its unit; a being of light gets no advice", async () => {
  const brief = { ...BRIEF, judging: [{ prompt: HEAD_TO_TOE, label: "market", source: "typed" }, BRIEF.judging[1]] };
  const client = await mount(routes({ set: setView({ brief }) }));
  try {
    let tree = await client.settle();
    const advice = sceneAdvice(tree);
    assert.equal(advice.length, 1, "scene 1 only: scene 2 is not framed wide");
    assert.equal(advice[0].props["data-train-scene-advice"], 0);
    assert.equal(text(advice[0]).trim(), `⚠ ${FRAMING_ADVICE}`);
    assert.match(advice[0].props.title, /^Source: MEASURED_REFERENCE §8c/);
    assert.equal(text(tree).match(/✓ ready: drawn at both seeds at every save point/g)?.length, 2, "both scenes stay ready: the advice refuses nothing");
    /* What it cannot do: the face line now says what §8c measured, with the unit, and not the training-size claim §8c never made. */
    const faceLine = renderedNodes(tree, (node) => node.type === "li" && /A small face can come back as someone else's/.test(text(node)));
    assert.equal(faceLine.length, 1);
    assert.equal(text(faceLine[0]).trim(), "A small face can come back as someone else's. At 1920×1088 a full-body framing gave a face 98 px tall that scored as a stranger; mid-thigh up (200 px tall) kept the same person. Frame mid-thigh up or tighter when the face must read.");
    assert.match(faceLine[0].props.title, /^Source: MEASURED_REFERENCE §8c \(.*\) and the kernel verdict \(lib\/studio\/kernel\/verdict\.ts: face heights 98 and 200 px; §8c's table gives widths, 61 and 148 px\)$/);
    assert.doesNotMatch(text(tree), /960×544 training size|is replaced by a generic one/);
    /* The wide framing typed away, the advice goes. */
    byLabel(tree, "Test scene 1").props.onChange({ target: { value: HEAD_TO_TOE.replace("seen head to toe", "waist up"), selectionStart: 0 } });
    tree = await client.settle();
    assert.equal(sceneAdvice(tree).length, 0);
    assert.deepEqual(writes(client), [], "advice sends nothing");
  } finally {
    client.runtime.dispose();
  }
  const wispSet = { ...setView({ brief }), subjectId: WISP, subjectName: "Zero Wisp" };
  const wisp = await mount(routes({ sets: [wispSet], set: wispSet }), { subject: WISP });
  try {
    const tree = await wisp.settle();
    assert.equal(byLabel(tree, "Test scene 1").props.value, HEAD_TO_TOE, "the same words in a being of light's scene");
    assert.equal(sceneAdvice(tree).length, 0, "a being of light has no face to lose");
    assert.doesNotMatch(text(tree), /A small face can come back/);
  } finally {
    wisp.runtime.dispose();
  }
});

/*
 * WHAT A PERSON'S SET NEEDS (2026-11-13). Break-tested 2026-11-13, each seen red and restored: the list not rendered
 * (red); the headshot found by view alone, ignoring the role (red: the held-out case); the list shown to a being of
 * light (red).
 */
test("Train Set: a person's Set step says what the set needs, each line with its source, and whether it trains on her own Canvas headshot; a being of light is not shown it", async () => {
  const needs = (tree) => renderedNodes(tree, (node) => node.props?.["data-train-set-needs"] !== undefined);
  const client = await mount(routes({ set: setView({ brief: BRIEF }) }), { stop: "set" });
  try {
    const [card] = needs(await client.settle());
    assert.ok(card, "the Set step draws the list");
    const lines = renderedNodes(card, (node) => node.type === "li");
    assert.deepEqual(lines.map((node) => text(node).trim()), [
      "Her approved headshot, as a picture to train on. Not among this set's training pictures yet: Add her Canvas pictures… offers it.",
      "Calm, open-eyed, front-facing close-ups. Closed or squinting eyes can be learned too.",
      "Mostly chest-up and waist-up pictures, not mostly full figures: a full figure's face is too small to teach the eyes.",
      "Frames cut from video takes are softer than the pictures they came from.",
      "A trigger whose pieces are not words: LTX reads \"hband\" as h · band, and the band showed up as headbands.",
    ]);
    for (const line of lines) assert.match(line.props.title, /^Source: \S/, "every line names its source");
    assert.match(lines[0].props.title, /LTX_2_5_CREATIVE_LAB_AUDIT_20261011/);
    assert.match(lines[2].props.title, /MEASURED_REFERENCE §8c/);
    assert.match(lines[3].props.title, /MEASURED_REFERENCE §8l/);
    assert.match(lines[4].props.title, /trigger_tokens\.py, 2026-11-15\) splits hband into h \+ band/);
    assert.deepEqual(writes(client), [], "words only: nothing is sent");
  } finally {
    client.runtime.dispose();
  }
  /* Her own Canvas headshot among the training pictures, by the item's records (her character, the headshot view). */
  const headshot = (role) => ({
    ...itemView(ITEM3, 3, "bndw on a plain grey backdrop", role),
    kind: "character-view",
    source: { characterId: SUBJECT, view: "headshot", authority: "identity-source", canvasRef: { filename: "h.png", subfolder: "", type: "input" }, recordedSha256: "4".repeat(64), inputSha256: "3".repeat(64), ref: { filename: "3.png", subfolder: "lab/inputs", type: "input" }, width: 1081, height: 1440 },
    lineage: null,
  });
  for (const [role, inSet] of [["train", true], ["held-out", false]]) {
    const set = setView({ brief: BRIEF, items: [itemView(ITEM, 1, "bndw on the rooftop in the rain"), headshot(role)] });
    const held = await mount(routes({ sets: [set], set }), { stop: "set" });
    try {
      const [card] = needs(await held.settle());
      if (inSet) {
        assert.match(text(card), /Her approved headshot, as a picture to train on\. ✓ in this set/);
        assert.doesNotMatch(text(card), /Not among this set's training pictures/);
      } else {
        assert.match(text(card), /Not among this set's training pictures yet/, "held out, it is not trained on");
      }
    } finally {
      held.runtime.dispose();
    }
  }
  const wispSet = { ...setView({ brief: BRIEF }), subjectId: WISP, subjectName: "Zero Wisp" };
  const wisp = await mount(routes({ sets: [wispSet], set: wispSet }), { subject: WISP, stop: "set" });
  try {
    const tree = await wisp.settle();
    assert.match(text(tree), /How to grow its set/, "the being of light's Set step is drawn");
    assert.equal(needs(tree).length, 0, "and has no person's list");
  } finally {
    wisp.runtime.dispose();
  }
});

test("Train next step: the status line names the one thing the subject still needs, in order, and Go to step opens that step", async () => {
  const { trainingNextStep } = await import("@/lib/training/training-next-step");
  const { subjectWords } = await import("@/lib/training/training-subject");
  const words = subjectWords("she");
  const set = (over) => ({ ...setView({ brief: BRIEF }), ...over });
  assert.equal(trainingNextStep({ name: "Bandwidth", words, hasSet: false, set: null }).stop, "brief", "no set: choose the trigger");
  assert.equal(trainingNextStep({ name: "Bandwidth", words, hasSet: true, set: null }), null, "a set still being read says nothing yet");
  assert.match(trainingNextStep({ name: "Bandwidth", words, hasSet: true, set: set({ items: [] }) }).text, /^Step 2 · Training set: add pictures of Bandwidth/);
  const untagged = set({ items: [{ ...itemView(ITEM, 1, "on the rooftop in the rain"), role: "train" }] });
  assert.match(trainingNextStep({ name: "Bandwidth", words, hasSet: true, set: untagged }).text, /1 training caption still lacks bndw/);
  const noScenes = trainingNextStep({ name: "Bandwidth", words, hasSet: true, set: set({ brief: null }) });
  assert.deepEqual([noScenes.stop, noScenes.ready], ["brief", false]);
  const ready = trainingNextStep({ name: "Bandwidth", words, hasSet: true, set: set({}) });
  assert.deepEqual([ready.stop, ready.ready], ["run", true]);
  assert.match(ready.text, /Nothing trains until you do\. The set has \d+ training pictures?; 30–40 is the usual target\./);

  const client = await mount(routes());
  try {
    let tree = await client.settle();
    assert.match(text(tree), /Ready for step 3 · Train: open New run…/);
    const tabs = renderedNodes(tree, (node) => node.props?.role === "tab").map((node) => text(node).replace(/\s+/g, " ").trim());
    assert.deepEqual(tabs.map((label) => label.replace(/\s[\d–].*$/, "").replace(/^(\d) /, "$1 ")), ["1 Plan", "2 Training set", "3 Train", "4 Judge", "5 Use"]);
    await clickRendered(renderedButton(tree, "Go to step 3 · Train"));
    assert.equal(client.link().stop, "run");
    tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && text(node).trim().startsWith("Go to step")).length, 0, "on the step it names, the line offers no button");
    assert.equal(writes(client).length, 0, "the guidance sends nothing");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Plan: a subject with no recorded form is offered the Director's own cast-form row; Record form goes through the character's PATCH and the studio reads the character again", async () => {
  let recorded = null;
  const base = routes();
  const client = await mount((url, init) => {
    if (url === "/api/characters" && (init.method ?? "GET") === "GET") return Response.json({ characters: [{ ...CHARACTERS[0], castForm: recorded }, ...CHARACTERS.slice(1)] });
    if (url === `/api/characters/${SUBJECT}` && init.method === "PATCH") { recorded = JSON.parse(init.body).castForm; return Response.json({ character: { ...CHARACTERS[0], castForm: recorded } }); }
    return base(url, init);
  });
  try {
    let tree = await client.settle();
    assert.match(text(tree), /form not recorded/);
    assert.match(text(tree), /Say what Bandwidth is \(a woman, a man, a being of light…\) and the pronoun to use/);
    assert.match(text(tree), /Not the trigger\. "[^"]+" is the made-up word Bandwidth's LoRA learns\. This says what Bandwidth is, for the rest of the Studio/, "the row says why it is asked for beside the trigger");
    byLabel(tree, "Bandwidth is").props.onChange({ target: { value: "human" } });
    byLabel(await client.settle(), "Bandwidth's form").props.onChange({ target: { value: "a woman" } });
    byLabel(await client.settle(), "Bandwidth's pronoun").props.onChange({ target: { value: "she" } });
    const reads = () => client.requests.filter((request) => request.url === "/api/characters").length;
    const before = reads();
    await clickRendered(renderedButton(await client.settle(), "Record form"));
    tree = await client.settle();
    assert.deepEqual(writes(client), [["PATCH", `/api/characters/${SUBJECT}`, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }]], "the character's own validated PATCH, nothing else");
    assert.ok(reads() > before, "the studio reads the characters again");
    assert.match(text(tree), /a woman · she/);
    assert.doesNotMatch(text(tree), /Say what Bandwidth is/, "once recorded, the row is gone");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Plan (owner, 2026-12-02): a RECORDED form can be changed; Change… opens the same row prefilled and Record form sends the corrected form through the character's PATCH", async () => {
  let recorded = { embodiment: "human", form: "a women", pronoun: "she" };
  const base = routes();
  const client = await mount((url, init) => {
    if (url === "/api/characters" && (init.method ?? "GET") === "GET") return Response.json({ characters: [{ ...CHARACTERS[0], castForm: recorded }, ...CHARACTERS.slice(1)] });
    if (url === `/api/characters/${SUBJECT}` && init.method === "PATCH") { recorded = JSON.parse(init.body).castForm; return Response.json({ character: { ...CHARACTERS[0], castForm: recorded } }); }
    return base(url, init);
  });
  try {
    let tree = await client.settle();
    assert.match(text(tree), /a women · she/);
    await clickRendered(renderedButton(tree, "Change what Bandwidth is…"));
    tree = await client.settle();
    assert.equal(byLabel(tree, "Bandwidth's form").props.value, "a women", "the row opens on what is recorded");
    assert.equal(byLabel(tree, "Bandwidth is").props.value, "human");
    assert.equal(byLabel(tree, "Bandwidth's pronoun").props.value, "she");
    byLabel(tree, "Bandwidth's form").props.onChange({ target: { value: "a woman" } });
    await clickRendered(renderedButton(await client.settle(), "Record form"));
    tree = await client.settle();
    assert.deepEqual(writes(client), [["PATCH", `/api/characters/${SUBJECT}`, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }]], "the corrected form through the character's own PATCH, nothing else");
    assert.match(text(tree), /a woman · she/);
    assert.doesNotMatch(text(tree), /a women/);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: the starter pack waits for all four Canvas pictures, says which are missing, and sends nothing", async () => {
  const views = { headshot: { filename: "h.png", subfolder: "", type: "input" }, body: { filename: "b.png", subfolder: "", type: "input" } };
  const base = routes();
  const client = await mount((url, init) => {
    if (url === "/api/characters" && (init.method ?? "GET") === "GET") return Response.json({ characters: [{ ...CHARACTERS[0], views }, ...CHARACTERS.slice(1)] });
    if (url.startsWith("/api/lab/runs?q=")) return Response.json({ runs: [] });
    return base(url, init);
  }, { stop: "set" }, { videoOffer: I2V_OFFER, masterEncode: "crf12" });
  try {
    const tree = await client.settle();
    assert.match(text(tree), /Not enough pictures of Bandwidth yet: 2 to train on, of the usual 30–40\. Generate some now\?/);
    assert.match(text(tree), /it needs a Headshot, a Full body, a Side and a Back in the Canvas\. Missing: Side, Back\./);
    assert.equal(renderedNodes(tree, (node) => node.type === "a" && node.props.href === "/canvas?tab=characters").length, 1, "one way to make them");
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^Render \d+ takes?$/.test(text(node).trim())).length, 0, "no Render until all four exist");
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: the starter pack shows every take's words before rendering, and one press queues the chosen ones as House requests, tagged, from her own pictures", async () => {
  const views = Object.fromEntries(["headshot", "body", "side", "back"].map((view) => [view, { filename: `${view}.png`, subfolder: "", type: "input" }]));
  const stored = Object.fromEntries(["headshot", "body", "side", "back"].map((view, index) => [view, { sha256: String(index + 1).repeat(64), ref: { filename: `${String(index + 1).repeat(64)}.png`, subfolder: "lab/inputs", type: "output" }, width: 1086, height: 1448 }]));
  const queued = [];
  let listed = [];
  const base = routes();
  const client = await mount((url, init) => {
    if (url === "/api/characters" && (init.method ?? "GET") === "GET") return Response.json({ characters: [{ ...CHARACTERS[0], views }, ...CHARACTERS.slice(1)] });
    if (url === `/api/characters/${SUBJECT}/lab-input` && init.method === "POST") return Response.json({ input: stored[JSON.parse(init.body).view], origin: { kind: "character-reference" } });
    if (url === "/api/lab/runs" && init.method === "POST") {
      const runId = `0000000${queued.length}-1111-4222-8333-444444444444`;
      queued.push(JSON.parse(init.body));
      listed = [...listed, { runId, status: "queued", mode: "i2v", tags: JSON.parse(init.body).tags }];
      return Response.json({ runs: [{ runId, status: "queued", seed: 1, packageId: "x" }] }, { status: 202 });
    }
    if (url.startsWith("/api/lab/runs?q=")) return Response.json({ runs: listed });
    return base(url, init);
  }, { stop: "set" }, { videoOffer: I2V_OFFER, masterEncode: "crf12" });
  try {
    let tree = await client.settle();
    const shown = (id) => text(renderedNodes(tree, (node) => node.props?.["data-pack-words"] === id)[0]).trim();
    assert.equal(renderedNodes(tree, (node) => typeof node.props?.["data-pack-words"] === "string").length, 9, "angles, expressions and movement: every take's words on the page before anything renders");
    assert.equal(shown("back-to-front"), "She stands with her back to the viewer, then slowly turns around to face the viewer, her face clearly seen.");
    assert.equal(shown("laughing"), "She laughs at something just off to the side, then looks back at the viewer, still smiling.");
    assert.match(text(tree), /Starter pack · Bandwidth\s*9 takes/);
    byLabel(tree, "Render Walking toward the viewer").props.onChange();
    const laughing = () => renderedNodes(client.draw(), (node) => node.props?.["data-pack-take"] === "laughing")[0];
    await clickRendered(renderedButton(laughing(), "Edit words"));
    byLabel(await client.settle(), "Words for Laughing").props.onChange({ target: { value: "She laughs out loud." } });
    tree = await client.settle();
    assert.deepEqual(writes(client), [], "nothing is copied or queued before the press");
    await clickRendered(renderedButton(tree, "Render 8 takes"));
    tree = await client.settle();

    const copies = writes(client).filter(([, url]) => url.endsWith("/lab-input")).map(([, , body]) => body.view);
    assert.deepEqual(copies, ["body", "back", "side", "headshot"], "each of her pictures is copied into the Lab once, by its own route");
    assert.equal(queued.length, 8, "the unticked take is not queued");
    const byTag = (id) => queued.find((body) => body.tags.includes(id));
    assert.equal(byTag("walking"), undefined);
    assert.equal(byTag("laughing").prompt, "She laughs out loud.", "the edited words, exactly");
    for (const body of queued) {
      const { tags, ...request } = body;
      assert.deepEqual(tags.slice(0, 2), ["starter-pack", `pack-${SUBJECT.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}`]);
      const take = tags[2];
      const start = { turnaround: "body", "back-to-front": "back", "side-to-front": "side", laughing: "headshot", talking: "headshot", surprised: "headshot", "over-shoulder": "body", arms: "body" }[take];
      const built = labHouseImageToVideoRequest({ offer: I2V_OFFER, masterEncode: "crf12", start: stored[start], end: take === "back-to-front" ? stored.body : null, prompt: request.prompt, seed: request.seeds[0] });
      assert.deepEqual(request, JSON.parse(JSON.stringify(built.request)), `${take}: exactly the House request Image → Video would send`);
    }
    assert.deepEqual(byTag("back-to-front").inputs, [stored.back.sha256, stored.body.sha256], "facing away ends on her full body, so the face she turns to is hers");
    assert.equal(byTag("back-to-front").packageId, "ltx25-i2v-bridge-crf12");

    assert.match(text(tree), /0 of 9 rendered · 8 rendering/, "what was just queued shows as on its way, not as a fresh plan");
    assert.equal(byLabel(tree, "Render Laughing").props.checked, false, "a queued take is not offered again");
    assert.equal(byLabel(tree, "Render Walking toward the viewer").props.checked, true, "the take left out stays offered");
  } finally {
    client.runtime.dispose();
  }
});

test("Train Set: a pack already rendered shows as done, ticks nothing, and Render again queues only the take ticked; Add from these takes opens on the pack", async () => {
  const views = Object.fromEntries(["headshot", "body", "side", "back"].map((view) => [view, { filename: `${view}.png`, subfolder: "", type: "input" }]));
  const tag = `pack-${SUBJECT.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}`;
  const takes = ["turnaround", "back-to-front", "side-to-front", "laughing", "talking", "surprised", "over-shoulder", "arms", "walking"];
  const done = takes.map((take, index) => ({ runId: `1000000${index}-1111-4222-8333-444444444444`, status: "succeeded", mode: "i2v", tags: ["starter-pack", tag, take] }));
  const queued = [];
  const base = routes();
  const client = await mount((url, init) => {
    if (url === "/api/characters" && (init.method ?? "GET") === "GET") return Response.json({ characters: [{ ...CHARACTERS[0], views }, ...CHARACTERS.slice(1)] });
    if (url.startsWith("/api/lab/runs?q=")) return Response.json({ runs: done });
    if (/^\/api\/lab\/runs\/[^/]+\/poster/.test(url)) return new Response("not drawn here", { status: 404 });
    if (url === `/api/characters/${SUBJECT}/lab-input` && init.method === "POST") return Response.json({ input: { sha256: "1".repeat(64), ref: { filename: "x.png", subfolder: "lab/inputs", type: "output" }, width: 1086, height: 1448 } });
    if (url === "/api/lab/runs" && init.method === "POST") { queued.push(JSON.parse(init.body)); return Response.json({ runs: [{ runId: "20000000-1111-4222-8333-444444444444", status: "queued", seed: 1, packageId: "x" }] }, { status: 202 }); }
    return base(url, init);
  }, { stop: "set" }, { videoOffer: I2V_OFFER, masterEncode: "crf12" });
  try {
    let tree = await client.settle();
    assert.match(text(tree), /Starter pack · Bandwidth\s*All 9 rendered/);
    for (const take of takes) assert.equal(renderedNodes(tree, (node) => node.props?.["data-pack-take"] === take)[0].props["data-status"], "succeeded");
    assert.equal(renderedNodes(tree, (node) => node.type === "input" && node.props.type === "checkbox" && node.props.checked).length, 0, "nothing is ticked: the pack is done");
    assert.match(text(tree), /Every take is rendered\. Tick one to render it again\./);
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^Render \d+ takes?$/.test(text(node).trim())).length, 0);

    await clickRendered(renderedButton(tree, "Add from these takes…"));
    tree = await client.settle();
    assert.equal(opaque(tree, "LabTakePicker")[0].props.initialQuery, `tag:${tag}`, "Add from takes opens on exactly the pack's takes");
    opaque(tree, "LabTakePicker")[0].props.onClose();

    byLabel(await client.settle(), "Render Walking toward the viewer").props.onChange();
    await clickRendered(renderedButton(await client.settle(), "Render 1 take"));
    await client.settle();
    assert.equal(queued.length, 1, "only the ticked take is queued again");
    assert.ok(queued[0].tags.includes("walking"));
  } finally {
    client.runtime.dispose();
  }
});

test("Train Plan: Suggest scenes with AI asks the Lab Prompt's CPU brain with the set's own tags, offers only lines Start accepts, and a chosen one is saved as suggested (typed once edited)", async () => {
  const TEXT_RUN = "7e3c1a52-1b2c-4d3e-8f40-0123456789ab";
  const tagged = setView({ brief: null, items: [{ ...itemView(ITEM, 1, "bndw on the rooftop in the rain"), tags: { worldLabel: "rooftop", light: ["rain", "night"], framing: { value: "waist", by: "owner" } } }] });
  const answers = [];
  const base = routes({ set: tagged });
  const client = await mount((url, init) => {
    if (url === "/api/lab/prompt" && init.method === "POST") {
      const run = answers.shift();
      return run.status === 503 ? Response.json({ error: "The chat brain is not running." }, { status: 503 }) : Response.json({ run });
    }
    return base(url, init);
  });
  try {
    answers.push({ textRunId: TEXT_RUN, status: "succeeded", error: null, output: "1. bndw walks along a pier at dawn, chest up, gulls overhead\n- a lighthouse keeper's room at night, waist up\nbndw sits in a train carriage at dusk, waist up, low sun through the windows\nbndw crosses a wide beach at noon, seen head to toe\n\"bndw stands in a greenhouse at noon, waist up -- fast\"" });
    await clickRendered(renderedButton(await client.settle(), "Suggest scenes with AI"));
    let tree = await client.settle();
    const [request] = client.requests.filter((entry) => entry.url === "/api/lab/prompt");
    assert.deepEqual([request.body.task, request.body.presetId, request.body.presetVersion, request.body.engine, request.body.input.kind], ["rewrite", "suggest-test-scenes", 2, "chat", "text"]);
    assert.match(request.body.input.text, /Trigger word: bndw/);
    assert.match(request.body.input.text, /Places already in the training set: rooftop/);
    assert.match(request.body.input.text, /Light already in the training set: rain; night/);
    assert.doesNotMatch(request.body.input.text, /on the rooftop in the rain/, "captions are not sent: tags only");
    const offered = renderedNodes(tree, (node) => node.type === "span" && /^bndw /.test(text(node).trim()) && text(node).includes(","));
    assert.deepEqual(offered.map((node) => text(node).trim()), ["bndw walks along a pier at dawn, chest up, gulls overhead", "bndw sits in a train carriage at dusk, waist up, low sun through the windows"], "only lines Start would accept, list markers removed, and none framed too wide for her face (the head-to-toe beach is dropped)");
    assert.deepEqual(writes(client).filter(([, url]) => url !== "/api/lab/prompt"), [], "suggesting saves nothing");
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && text(node).trim() === "Use in scene 1")[0]);
    tree = await client.settle();
    assert.equal(byLabel(tree, "Test scene 1").props.value, "bndw walks along a pier at dawn, chest up, gulls overhead");
    assert.match(text(tree), /AI-suggested 7e3c1a52/);
    await clickRendered(renderedButton(tree, "Save the brief"));
    const saved = writes(client).find(([method]) => method === "PATCH");
    assert.deepEqual(saved[2].brief.judging[0], { prompt: "bndw walks along a pier at dawn, chest up, gulls overhead", label: "", source: `suggested:${TEXT_RUN}` });
    byLabel(await client.settle(), "Test scene 1").props.onChange({ target: { value: "bndw walks along a pier at night, seen head to toe", selectionStart: 0 } });
    const typed = await client.settle();
    assert.doesNotMatch(text(typed), /AI-suggested 7e3c1a52/, "edited into other words, the scene is the artist's own");
    assert.equal(byLabel(typed, "Test scene 1").props.value, "bndw walks along a pier at night, seen head to toe", "typed by hand, a wide framing stays: it is advised, never filtered");
    answers.push({ status: 503 });
    await clickRendered(renderedButton(await client.settle(), "Suggest scenes with AI"));
    assert.match(text(await client.settle()), /The chat brain is not running/, "an offline brain is said plainly, nothing assumed");
  } finally {
    client.runtime.dispose();
  }
});

test("Train contracts: a scene chosen from AI suggestions is stored and previewed as suggested:<Lab text run id>, and nothing else new is accepted", async () => {
  const { parseTrainingBrief } = await import("@/lib/training/training-contract");
  const { parsePreviewPlan } = await import("@/lib/training/training-preview-plan");
  const id = "7e3c1a52-1b2c-4d3e-8f40-0123456789ab";
  const brief = (source) => parseTrainingBrief({ judging: [{ prompt: "bndw on a pier", label: "", source }], seeds: [1, 2], lookTargetRunIds: [], beforeReelRunIds: [] });
  assert.equal(brief(`suggested:${id}`).refusal ?? null, null);
  assert.match(brief("suggested:nope").refusal, /"suggested:<Lab text run id>"/);
  assert.match(brief("ai").refusal, /source is "typed", "from-take:<Lab Run id>" or "suggested:<Lab text run id>"/);
  const plan = (source) => parsePreviewPlan({ version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: [{ index: 0, prompt: "bndw on a pier", seed: 1, label: "", purpose: "held-out", source }] }, { trigger: "bndw", trainCaptions: [] }).refusals;
  assert.deepEqual(plan(`suggested:${id}`), []);
  assert.equal(plan("suggested:nope")[0].code, "preview-source");
});

/*
 * SUGGEST SCENES v2 (owner, 2026-11-13): "waist up or wider" contradicted the measured face guidance
 * (MEASURED_REFERENCE §8c, §8cn). A person's suggestions ask for waist up or tighter with the face visible and one
 * calm, open-eyed scene, and any suggested line framed wider is dropped; a faceless being keeps its own preset and
 * no framing filter. The rain-window example faces the viewer: "at a window" drew her from behind at both seeds.
 */
test("Suggest scenes v2: a person's preset asks for the face, wider lines are dropped, a faceless being is left alone", async () => {
  const scenes = await import("@/lib/training/training-test-scenes");
  const { labPromptPreset } = await import("@/lib/lab/prompt-presets");
  const person = scenes.trainingSceneSuggestionPreset(false);
  const being = scenes.trainingSceneSuggestionPreset(true);
  assert.deepEqual([person.id, person.version, being.id, being.version], ["suggest-test-scenes", 2, "suggest-test-scenes-being", 1]);
  const v2 = labPromptPreset(person.id, person.version);
  assert.ok(v2, "v2 is registered");
  assert.equal(labPromptPreset("suggest-test-scenes", 1), null, "v1's words are retired; its answers keep their own instruction text");
  assert.doesNotMatch(v2.instruction, /or wider/);
  assert.match(v2.instruction, /waist up, chest up, or head and shoulders, never wider/);
  assert.match(v2.instruction, /calm, the person looking at the viewer with open eyes/);
  assert.match(v2.instruction, /differ in place, light, expression and movement/);
  const beingPreset = labPromptPreset(being.id, being.version);
  assert.ok(beingPreset);
  assert.doesNotMatch(beingPreset.instruction, /waist|chest|face is|person/, "no human framing for a being with no face");
  const answer = "wsp walks along a pier at dawn, chest up, gulls overhead\nwsp crosses a wide beach at noon, seen head to toe\nwsp drifts over desert dunes at dawn, seen from a distance\nwsp sits in a train carriage at dusk, waist up";
  assert.deepEqual(scenes.trainingSceneSuggestions(answer, "wsp"), ["wsp walks along a pier at dawn, chest up, gulls overhead", "wsp sits in a train carriage at dusk, waist up"], "a person: wider lines dropped");
  assert.equal(scenes.trainingSceneSuggestions(answer, "wsp", true).length, 4, "a faceless being: nothing dropped for framing");
  const rain = scenes.trainingTestSceneExamples("bndw", false, "her").find((example) => example.label === "rain window");
  assert.match(rain.prompt, /facing the viewer/);
  assert.match(rain.prompt, /behind her$/);
  assert.doesNotMatch(rain.prompt, /at a rain-streaked window/, "not with her back to the room");
});

/*
 * A BRAND-NEW USER ON THE TRAIN TAB (owner, 2026-11-15: "brand new users are able to easily do everything and it's
 * helpful"; earlier the same day "coverage is missing data", "is there extended training", "we never finalized one of
 * the trainings? ... not sure what and why I am selecting"). Held here, each by what is drawn or sent:
 *   1. every stop says which of the five it is, in the subject's own words, and sends nothing;
 *   2. the coverage gaps line never claims "none" for a set nobody has tagged; with some tags it names what it did not
 *      count; the board is one disclosure away with every filter cell;
 *   3. a finished run's status line says Judge then Use, and opens Judge; on Judge it names Use without a second
 *      button to it; an ltx-trainer run says why it has no Extend instead of showing nothing, and the New run… it
 *      points to really offers ai-toolkit recipes of at most 1,000 steps and Lightricks' trainer at 2,000;
 *   4. Use says whether the subject is finalized, across every run of the subject, from the one registry read.
 */
test("Train stops: each says which of the five it is, in the subject's own words, and the guidance sends nothing", async () => {
  const names = { brief: "Plan", set: "Training set", run: "Train", judge: "Judge", use: "Use" };
  for (const [index, stop] of ["brief", "set", "run", "judge", "use"].entries()) {
    const client = await mount(routes(), { stop });
    try {
      const tree = await client.settle();
      const guides = renderedNodes(tree, (node) => node.props?.["data-train-stop-guide"] !== undefined);
      assert.equal(guides.length, 1, `${stop}: one guide line`);
      assert.equal(guides[0].props["data-train-stop-guide"], index + 1);
      assert.match(text(guides[0]).trim(), new RegExp(`^Step ${index + 1} of 5 · ${names[stop]}`));
      assert.match(text(guides[0]), /Bandwidth/, "in the subject's own name");
      assert.equal(renderedNodes(guides[0], (node) => node.type === "button").length, 0, "words only: the move is the status line's or the stop's");
      if (stop === "set") assert.match(text(guides[0]), /every training caption has bndw/, "the set's own trigger");
      assert.deepEqual(writes(client), []);
    } finally {
      client.runtime.dispose();
    }
  }
  const home = await mount(routes(), { subject: null });
  try {
    const tree = await home.settle();
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-train-stop-guide"] !== undefined).length, 0, "no stop is chosen on the home");
    const [road] = renderedNodes(tree, (node) => node.props?.["data-train-road"] !== undefined);
    assert.deepEqual(renderedNodes(road, (node) => node.type === "li").map((node) => text(node).trim().replace(/^(\d \S+(?: set)?).*/, "$1")), ["1 Plan", "2 Training set", "3 Train", "4 Judge", "5 Use"]);
    assert.doesNotMatch(text(tree), /judge blind/, "Judge is side by side, never a blind trial");
  } finally {
    home.runtime.dispose();
  }
});

test("Train Set coverage: an untagged set's gaps are 'not known', never 'none'; with some tags, the untagged pictures are named as not counted", async () => {
  const { coverageBoard, coverageGaps } = await import("@/lib/training/training-coverage");
  const runtime = await componentRuntime({ clientModules: CLIENT });
  try {
    const { coverageGapsLine } = await runtime.load("@/components/rnd/lab/train/set-stop");
    const line = (items) => { const board = coverageBoard(items); return coverageGapsLine(board, coverageGaps(board)); };
    const untagged = line([itemView(ITEM, 1, "bndw a"), itemView(ITEM2, 2, "bndw b")]);
    assert.equal(untagged.state, "unknown");
    assert.doesNotMatch(untagged.line, /none/i, "no false comfort");
    const angle = (value) => ({ angle: { value, by: "owner" } });
    const partly = line([itemView(ITEM, 1, "bndw a", "train", { tags: { ...angle("front"), framing: { value: "waist", by: "owner" } } }), itemView(ITEM2, 2, "bndw b")]);
    assert.equal(partly.state, "gaps");
    assert.match(partly.line, /no back view/);
    assert.match(partly.line, /not counted: 1 without an angle, 1 without a framing/);
    const views = ["front", "three-quarter-left", "three-quarter-right", "profile-left", "profile-right", "back"];
    const framings = ["close", "wide", "waist", "waist", "waist", "waist"];
    const covered = line(views.map((value, index) => itemView(`${index}2222222-2222-4333-8444-555555555555`, index + 1, `bndw ${index}`, "train", { tags: { ...angle(value), framing: { value: framings[index], by: "owner" } }, lineage: { ...itemView(ITEM, 1, "x").lineage, rootRunId: `root-${index}` } })));
    assert.deepEqual([covered.state, covered.line], ["none", "Gaps: none among the tagged pictures."]);
    assert.equal(line([]).state, "unknown");
  } finally {
    runtime.dispose();
  }
  const client = await mount(routes(), { stop: "set" });
  try {
    const tree = await client.settle();
    const [gaps] = renderedNodes(tree, (node) => node.props?.["data-train-gaps"] !== undefined);
    assert.equal(gaps.props["data-train-gaps"], "unknown", "the default set has no tags");
    assert.match(text(gaps).trim(), /^Gaps: not known\./);
    const [coverage] = renderedNodes(tree, (node) => node.props?.["data-train-coverage"] !== undefined);
    assert.match(text(coverage), /the trainer never reads them/);
    assert.equal(renderedNodes(coverage, (node) => node.type === "summary").length, 1, "the board is one disclosure away");
    assert.ok(renderedNodes(coverage, (node) => node.type === "button" && node.props["aria-pressed"] !== undefined).length >= 12, "every filter cell is still there, inside it");
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
});

test("Train finished run: the status line says Judge then Use and opens Judge; Judge names Use with no second button; ltx-trainer says why it has no Extend", async () => {
  const status = (tree) => renderedNodes(tree, (node) => node.props?.["data-train-status"] !== undefined)[0];
  /* The live read of a run that finished its schedule, as the route answers it (its outcome "completed"). */
  const finishedRoutes = (runs) => {
    const base = extensionRoutes(runs);
    return (url, init) => {
      if (!/\/live(?:\?|$)/.test(url)) return base(url, init);
      const value = liveView("stopped"); value.run.runId = url.split("/")[4]; value.run.status = "succeeded"; value.run.step = 1000;
      value.now = trainingNow({ runStatus: "succeeded", jobStatus: null, jobPhase: null, activity: null, step: 1000, maxSteps: 1000, stopMode: null, outcome: "completed", outcomeSentence: null, events: [] });
      return Response.json(value);
    };
  };
  const client = await mount(finishedRoutes([finishedExtensionRun()]), { stop: "run", run: RUN });
  try {
    let tree = await client.settle();
    assert.match(text(status(tree)), /FINISHED/);
    assert.match(text(status(tree)), /Next: judge its save points in real takes \(step 4\), then Mark the best one available in step 5 · Use\./);
    const [card] = renderedNodes(tree, (node) => node.props?.["data-train-run-next"] !== undefined);
    assert.equal(card.props["data-train-run-next"], "ai-toolkit");
    assert.match(text(card), /Extend training… \(beside the run, above\)/);
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && text(node) === "Extend training…").length, 1);
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-train-no-extend"] !== undefined).length, 0);
    await clickRendered(renderedButton(status(tree), "Go to step 4 · Judge"));
    assert.equal(client.link().stop, "judge");
    tree = await client.settle();
    assert.match(text(status(tree)), /Next: when a save point wins, Mark it available in step 5 · Use\./);
    assert.equal(renderedNodes(status(tree), (node) => node.type === "button" && /^Go to step/.test(text(node).trim())).length, 0, "Judge's own Go to step 5 · Use is the one button");
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
  const official = finishedExtensionRun();
  official.run.backendId = "ltx-trainer";
  const ltx = await mount(finishedRoutes([official]), { stop: "run", run: RUN });
  try {
    const tree = await ltx.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && text(node) === "Extend training…").length, 0, "no Extend for an ltx-trainer run");
    const [why] = renderedNodes(tree, (node) => node.props?.["data-train-no-extend"] !== undefined);
    assert.equal(why.props["data-train-no-extend"], "ltx-trainer");
    assert.match(why.props.title, /continues only a finished ai-toolkit run/);
    const [card] = renderedNodes(tree, (node) => node.props?.["data-train-run-next"] !== undefined);
    assert.equal(card.props["data-train-run-next"], "ltx-trainer");
    assert.match(text(card), /cannot be extended here/);
    assert.match(text(card), /New run… starts a fresh run: Official · 2,000 steps on Lightricks' trainer, or an ai-toolkit recipe of up to 1,000 steps/);
    assert.deepEqual(writes(ltx), []);
  } finally {
    ltx.runtime.dispose();
  }
});

test("Train New run…, which the no-Extend words point to, really offers ai-toolkit recipes of at most 1,000 steps and Lightricks' trainer at 2,000", async () => {
  const client = await mount(routes({ runs: [runSummary("succeeded")], live: liveView("stopped") }), { stop: "run", run: RUN });
  try {
    await clickRendered(renderedButton(await client.settle(), "New run…"));
    const tree = await client.settle();
    const choices = renderedNodes(tree, (node) => node.type === "label" && renderedNodes(node, (child) => child.type === "input" && child.props.name === "train-recipe").length === 1);
    const offered = choices.map((node) => { const value = renderedNodes(node, (child) => child.type === "input" && child.props.name === "train-recipe")[0].props.value; return TRAINING_RECIPES.find((recipe) => recipe.id === value); });
    assert.ok(offered.length >= 1 && offered.every(Boolean), "each offered recipe is a registered one");
    const aitk = offered.filter((recipe) => recipe.backend === "ai-toolkit");
    assert.ok(aitk.length >= 1);
    assert.equal(Math.max(...aitk.map((recipe) => recipe.steps)), 1000, "ai-toolkit recipes run up to 1,000 steps");
    assert.deepEqual(offered.filter((recipe) => recipe.backend === "ltx-trainer").map((recipe) => [recipe.id, recipe.steps]), [["ltx25-official-stills-2000-v1", 2000]], "and Lightricks' trainer at 2,000, as the no-Extend words say");
    assert.match(text(tree), /≈.* with previews at every save point/, "its time is arithmetic from the measured official run, not ai-toolkit's G0");
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
});

test("Train New run… (owner, 2026-12-02): one recommended way to train, preselected for a set of stills, and only the recipes that fit the set", async () => {
  const client = await mount(routes({ runs: [runSummary("succeeded")], live: liveView("stopped") }), { stop: "run", run: RUN });
  try {
    await clickRendered(renderedButton(await client.settle(), "New run…"));
    const tree = await client.settle();
    const radios = renderedNodes(tree, (node) => node.type === "input" && node.props.name === "train-recipe");
    assert.deepEqual(radios.map((radio) => radio.props.value), ["ltx25-official-stills-2000-v1", "ltx25-subject-stills-v2", "ltx25-subject-smoke-30"], "the recommended recipe first; the clips recipes are not offered for a set with no clips");
    assert.deepEqual(radios.filter((radio) => radio.props.checked).map((radio) => radio.props.value), ["ltx25-official-stills-2000-v1"], "Best likeness is preselected");
    assert.match(text(tree), /Best likeness/);
    assert.match(text(tree), /recommended/);
    assert.match(text(tree), /Other ways to train \(2\)/);
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
});

test("Train Use: whether the subject is finalized is read across every run of the subject, from the one registry read, while the list stays the chosen run's", async () => {
  const second = "99999999-2222-4333-8444-555555555555", sha2 = "c".repeat(64);
  const a = runSummary("succeeded"), b = runSummary("succeeded");
  b.run = { ...b.run, runId: second, createdAt: "2026-09-29T05:00:00Z" };
  const adapter = (sha, id, state) => ({ sha256: sha, subject: "Bandwidth", trigger: TRIGGER, state, stateReason: state === "available" ? "holds in the rain" : null, byteLength: 327_000_000, importedAt: "2026-09-30T10:00:00Z", provenance: { trainingRunId: id, checkpointStep: 800, datasetSha256: "d".repeat(64) }, keyMap: { bases: [] } });
  const handler = (adapters) => { const base = routes({ runs: [b, a], adapters }); return (url, init) => (url.startsWith(`/api/training/runs/${second}/live`) ? Response.json(null) : base(url, init)); };
  const candidateOnly = await mount(handler([adapter(sha2, second, "candidate")]), { stop: "use", run: second });
  try {
    const tree = await candidateOnly.settle();
    const [line] = renderedNodes(tree, (node) => node.props?.["data-train-finalized"] !== undefined);
    assert.equal(line.props["data-train-finalized"], "no");
    assert.match(text(line), /Bandwidth is not finalized yet/);
    const chips = renderedNodes(tree, (node) => node.type === "span" && node.props?.title === "registry state: candidate");
    assert.deepEqual(chips.map((node) => text(node).trim()), ["test checkpoint"]);
  } finally {
    candidateOnly.runtime.dispose();
  }
  const client = await mount(handler([adapter(ADAPTER, RUN, "available"), adapter(sha2, second, "candidate")]), { stop: "use", run: second });
  try {
    const tree = await client.settle();
    const [line] = renderedNodes(tree, (node) => node.props?.["data-train-finalized"] !== undefined);
    assert.equal(line.props["data-train-finalized"], "yes", "finalized on the other run counts");
    assert.match(text(line), /Bandwidth is finalized: v1 · ckpt 800 is her entry in Text → Video's Who's in it\./);
    assert.equal(renderedNodes(tree, (node) => node.props?.title === sha2).length, 1, "the chosen run's checkpoint is listed");
    assert.equal(renderedNodes(tree, (node) => node.props?.title === ADAPTER).length, 0, "the other run's is not");
    assert.equal(client.requests.filter((request) => request.url === "/api/adapters").length, 1, "one registry read serves both");
    assert.match(renderedButton(tree, "Finalize as Bandwidth").props.title, /becomes Bandwidth's entry in Text → Video's Who's in it/);
    assert.deepEqual(writes(client), []);
  } finally {
    client.runtime.dispose();
  }
});
