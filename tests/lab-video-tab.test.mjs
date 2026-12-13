/**
 * IMAGE → VIDEO AND TEXT → VIDEO, mounted with HTTP intercepted.
 *
 * The workbench is driven through its real callbacks, fed the REAL offer the
 * server builds for the DGX Spark (`labModeOffers`), so the House values it
 * sends are the packages' own template literals. What is held:
 *
 *  - Render sends the closed Lab intent: the textarea's exact bytes, the
 *    picture by digest, House = the production package unchanged with its own
 *    literals, and nothing a composer could add;
 *  - an end picture switches to the production bridge; BF16 with an end
 *    picture is refused on the page and nothing is sent;
 *  - Max carries no rung the owner has not promoted, so it sends exactly
 *    what House sends; Custom opens a lever, and the lever's value is what
 *    is sent;
 *  - text to video has no picture well and sends no input;
 *  - a picture can be picked from a shot's keyframe, by `fromShot`;
 *  - the result pane plays a finished clip, and Reproduce, Change one thing
 *    and the star each reach their own route;
 *  - Compare reads both receipts and says whether the comparison is controlled.
 *
 * No GPU, no worker: the server side of each route is proven in
 * tests/lab-video-admission.test.mjs, tests/lab-house-parity.test.mjs and
 * tests/lab-compare.test.mjs.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");
const { LTX25_LAB_STAGE2_LADDERS } = await import("@/lib/comfy/ltx25-lab-packages");

const OFFERS = labModeOffers("dgx-spark");
const I2V = OFFERS.find((offer) => offer.mode === "i2v");
const T2V = OFFERS.find((offer) => offer.mode === "t2v");
const revisionOf = (packageId) => OFFERS.flatMap((offer) => offer.engines.flatMap((engine) => engine.packages)).find((entry) => entry?.packageId === packageId).revisionId;
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const START = "b".repeat(64);
const END = "c".repeat(64);
const RUN_ID = "11111111-2222-4333-8444-555555555555";
const PARENT_ID = "99999999-2222-4333-8444-555555555555";

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body;
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof body === "string" ? JSON.parse(body) : body ?? null });
    return handler(String(url), init);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

const pictureResponse = (sha) => Response.json({ input: { sha256: sha, ref: { filename: `${sha}.png`, subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1080 } });

function standardRoutes(extra = () => null) {
  let uploads = 0;
  return (url, init) => {
    const answered = extra(url, init);
    if (answered) return answered;
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") return pictureResponse(uploads++ === 0 ? START : END);
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: RUN_ID, status: "queued", seed: 1, packageId: "x" }] }, { status: 202 });
    if (url === `/api/lab/runs/${RUN_ID}`) return Response.json({ run: { runId: RUN_ID, status: "queued", packageId: "x", seed: 1, starred: false, createdAt: "2026-09-26T12:00:00Z", startedAt: null, finishedAt: null, relation: null }, intent: null, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
}

const CLIENT_MODULES = [
  "@/components/rnd/lab/video-tab",
  "@/components/rnd/lab/picture-well",
  "@/components/rnd/lab/slot-control",
];

async function mount(mode, handler, { masterEncode, props = {} } = {}) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: CLIENT_MODULES });
  const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
  const draw = () => runtime.render(LabVideoTab, { mode, offer: mode === "i2v" ? I2V : T2V, offers: OFFERS, masterEncode, onOpenRun() {}, onCompare() {}, ...props });
  draw();
  await runtime.flushEffects();
  return { runtime, draw, requests, settle: async () => { draw(); await runtime.flushEffects(); return draw(); } };
}

function field(tree, predicate, label) {
  const [node] = renderedNodes(tree, predicate);
  assert.ok(node, `no ${label}`);
  return node;
}

async function addPicture(client, index = 0) {
  const inputs = renderedNodes(client.draw(), (node) => node.type === "input" && node.props.type === "file");
  assert.ok(inputs[index], `picture well ${index + 1}`);
  await inputs[index].props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "still.png", { type: "image/png" })] } });
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  return client.settle();
}

async function type(client, mode, value) {
  field(client.draw(), (node) => node.props?.id === `lab-${mode}-prompt`, "prompt box").props.onChange({ target: { value } });
  return client.settle();
}

const posted = (client) => client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");

test("Render sends the closed intent: exact bytes, the picture by digest, and House as the production package's own literals", async () => {
  const client = await mount("i2v", standardRoutes());
  try {
    await addPicture(client);
    const exact = "  She looks up; the neon flickers.\nThen stillness.  ";
    await type(client, "i2v", exact);
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.ok(request, "Render POSTs to the Lab admission");
    assert.deepEqual(Object.keys(request.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), [], "only closed-intent keys");
    assert.equal(request.body.prompt, exact, "the exact bytes, untrimmed");
    assert.equal(request.body.mode, "i2v");
    assert.equal(request.body.packageId, "ltx25-i2v-two-stage", "House is the production package itself");
    assert.equal(request.body.expectedRevision, revisionOf("ltx25-i2v-two-stage"));
    assert.deepEqual(request.body.inputs, [START]);
    assert.equal(request.body.negativePrompt, null, "the negative is empty unless typed");
    assert.deepEqual(request.body.slotValues, { width: 1920, height: 1088, durationSeconds: 5, fps: 24, keyframeStrength: 0.7, inputCompression: 18 }, "the size follows the picture; the knobs are the template's own");
  } finally {
    client.runtime.dispose();
  }
});

test("while the Spark's encode switch is on, House is the production lane's CRF-12 revision, and the page says so", async () => {
  const client = await mount("i2v", standardRoutes(), { masterEncode: "crf12" });
  try {
    await addPicture(client);
    await type(client, "i2v", "the tide comes in");
    assert.match(text(client.draw()), /encode switch is on \(COCKPIT_ENCODE_PROFILE=spark-master\)/);
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.equal(request.body.packageId, "ltx25-i2v-two-stage-crf12");
    assert.equal(request.body.expectedRevision, revisionOf("ltx25-i2v-two-stage-crf12"));
  } finally {
    client.runtime.dispose();
  }
});

test("an end picture runs the production bridge; BF16 with an end picture is refused on the page and nothing is sent", async () => {
  const client = await mount("i2v", standardRoutes());
  try {
    await addPicture(client, 0);
    /* The start well now shows its picture, so the only file input left is the end well's. */
    await addPicture(client, 0);
    await type(client, "i2v", "she turns to the door");
    await clickRendered(renderedButton(client.draw(), "BF16"));
    const refused = client.draw();
    assert.match(text(refused), /There is no BF16 first-and-last graph; remove the end picture or choose INT8\./);
    assert.equal(renderedButton(refused, "Render").props.disabled, true);
    assert.equal(posted(client).length, 0);

    await clickRendered(renderedButton(client.draw(), "INT8"));
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.equal(request.body.packageId, "ltx25-i2v-bridge");
    assert.deepEqual(request.body.inputs, [START, END], "start, then end, in order");
    assert.equal(request.body.slotValues.keyframeStrength, 0.8, "the bridge's own House literal, not the single-image 0.7");
    assert.equal(request.body.slotValues.endFrameStrength, 0.8);
  } finally {
    client.runtime.dispose();
  }
});

test("a handed-over end picture (Train's turn-to-face starter) puts the draft on the INT8 bridge; a null end clears a stale one", async () => {
  const picture = (sha) => ({ sha256: sha, ref: { filename: `${sha}.png`, subfolder: "lab/inputs", type: "output" }, width: 1086, height: 1448 });
  let handoff = [];
  const consumed = [];
  const client = await mount("i2v", standardRoutes(), { props: { get handoff() { return handoff; }, onHandoffConsumed: () => { consumed.push(handoff.length); handoff = []; } } });
  try {
    await clickRendered(renderedButton(client.draw(), "BF16"));
    handoff = [picture(START), picture(END)];
    await client.settle();
    assert.deepEqual(consumed, [2], "the handoff is read once");
    await type(client, "i2v", "she turns around to face the viewer");
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [bridge] = posted(client);
    assert.equal(bridge.body.packageId, "ltx25-i2v-bridge", "an end picture runs the first-and-last graph, back at INT8 (there is no BF16 bridge)");
    assert.deepEqual(bridge.body.inputs, [START, END], "start, then end");

    handoff = [picture(START), null];
    await client.settle();
    await clickRendered(renderedButton(client.draw(), "Render"));
    const second = posted(client)[1];
    assert.equal(second.body.packageId, "ltx25-i2v-two-stage", "a null end clears the earlier one");
    assert.deepEqual(second.body.inputs, [START]);
  } finally {
    client.runtime.dispose();
  }
});

test("Max sends exactly what House sends while no rung is promoted; Custom opens a lever and sends exactly what was chosen", async () => {
  const client = await mount("i2v", standardRoutes());
  try {
    await addPicture(client);
    await type(client, "i2v", "rain begins");
    await clickRendered(renderedButton(client.draw(), "Render"));
    const house = posted(client)[0].body;
    await clickRendered(renderedButton(client.draw(), "Max"));
    assert.match(text(client.draw()), /No rung has been promoted yet, so Max is House/);
    await clickRendered(renderedButton(client.draw(), "Render"));
    const max = posted(client)[1].body;
    assert.equal(max.packageId, "ltx25-i2v-two-stage", "the production package, not the Lab fork");
    assert.deepEqual({ ...max, seeds: null }, { ...house, seeds: null }, "the same package, revision, words, pictures and values: no unpromoted rung");
    assert.deepEqual(max.slotValues, { width: 1920, height: 1088, durationSeconds: 5, fps: 24, keyframeStrength: 0.7, inputCompression: 18 });

    await clickRendered(renderedButton(client.draw(), "Custom"));
    const ladder = field(client.draw(), (node) => node.type === "select" && node.props.id === "lab-i2v-knob-stage2Ladder", "stage-2 ladder lever");
    const vendorPython = LTX25_LAB_STAGE2_LADDERS.findIndex((entry) => entry.id === "vendor-python-4");
    ladder.props.onChange({ target: { value: String(vendorPython) } });
    await client.settle();
    await clickRendered(renderedButton(client.draw(), "Render"));
    const custom = posted(client)[2].body;
    assert.equal(custom.packageId, "ltx25-lab-i2v-two-stage");
    assert.equal(custom.slotValues.stage2Ladder, LTX25_LAB_STAGE2_LADDERS[vendorPython].sigmas, "the named ladder's own string");
    assert.equal(custom.slotValues.saveCrf, 23, "Custom starts at House, where Max left the levers");
  } finally {
    client.runtime.dispose();
  }
});

/*
 * THE DEV (GUIDED) LANE (2026-09-26): the negative box says what it does from
 * the values Render will send. Break-tested 2026-09-26: making the summary a
 * static "LIVE" string fails the flip to inert when both stage-1 scales are
 * 1; making it the old static inert string fails the first LIVE match.
 */
test("the dev lane: the negative reads LIVE at the vendor CFG and inert at CFG 1, Python-like sends 30 steps, and the distilled lane still reads inert", async () => {
  const client = await mount("i2v", standardRoutes());
  try {
    await addPicture(client);
    await type(client, "i2v", "the lamp swings once");
    assert.match(text(client.draw()), /Negative · bound, but inert at CFG 1 \(§8ar\)/, "the distilled lane's negative is inert");

    field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Lane", "lane select").props.onChange({ target: { value: "dev" } });
    await client.settle();
    const dev = text(client.draw());
    assert.match(dev, /Negative · LIVE in stage 1 at CFG 3\/3; stage 2 runs CFG 1/);
    assert.match(dev, /Dev \(guided\) needs ComfyUI under d0/);
    assert.match(dev, /Neither is inserted/, "the vendor negatives are a hint, never inserted");
    assert.equal(renderedNodes(client.draw(), (node) => node.type === "button" && node.props.role === "radio" && ["INT8", "BF16", "Max"].includes(renderedText(node).trim())).length, 0, "no precision and no Max on the dev lane");

    field(client.draw(), (node) => node.type === "textarea" && node.props["aria-label"] === "Negative prompt", "negative box").props.onChange({ target: { value: "cartoon, childish" } });
    await client.settle();
    await clickRendered(renderedButton(client.draw(), "Render"));
    const comfy = posted(client)[0].body;
    assert.equal(comfy.packageId, "ltx25-lab-dev-i2v-two-stage");
    assert.equal(comfy.expectedRevision, revisionOf("ltx25-lab-dev-i2v-two-stage"));
    assert.equal(comfy.negativePrompt, "cartoon, childish", "the negative is sent exactly as typed");
    assert.deepEqual(
      { stage1Steps: comfy.slotValues.stage1Steps, stage1VideoCfg: comfy.slotValues.stage1VideoCfg, stage1AudioCfg: comfy.slotValues.stage1AudioCfg, stage2LoraStrength: comfy.slotValues.stage2LoraStrength, stage1StgScale: comfy.slotValues.stage1StgScale },
      { stage1Steps: 20, stage1VideoCfg: 3, stage1AudioCfg: 3, stage2LoraStrength: 0.5, stage1StgScale: 0 },
      "Vendor Comfy is the package's own literals",
    );

    await clickRendered(renderedButton(client.draw(), "Python-like · unmeasured"));
    await clickRendered(renderedButton(client.draw(), "Render"));
    assert.equal(posted(client)[1].body.slotValues.stage1Steps, 30, "Python-like sends 30 steps");
    assert.equal(posted(client)[1].body.packageId, "ltx25-lab-dev-i2v-two-stage");

    /* House on the dev lane is the distilled production package: the control, and the page says so. */
    await clickRendered(renderedButton(client.draw(), "House"));
    assert.match(text(client.draw()), /House is the production distilled lane, unchanged: the control a dev take is judged against/);
    assert.match(text(client.draw()), /Negative · bound, but inert at CFG 1/);
    await clickRendered(renderedButton(client.draw(), "Render"));
    assert.equal(posted(client)[2].body.packageId, "ltx25-i2v-two-stage");

    await clickRendered(renderedButton(client.draw(), "Vendor Comfy · unmeasured"));
    await clickRendered(renderedButton(client.draw(), "Custom"));
    for (const id of ["stage1VideoCfg", "stage1AudioCfg"]) {
      field(client.draw(), (node) => node.type === "input" && node.props.id === `lab-i2v-knob-${id}`, id).props.onChange({ target: { value: "1" } });
      await client.settle();
    }
    const inert = text(client.draw());
    assert.match(inert, /Negative · inert: stage-1 CFG is 1/, "both stage-1 scales at 1: the negative cancels");
    assert.doesNotMatch(inert, /Negative · LIVE/);
    field(client.draw(), (node) => node.type === "input" && node.props.id === "lab-i2v-knob-stage1AudioCfg", "audio cfg").props.onChange({ target: { value: "7" } });
    await client.settle();
    assert.match(text(client.draw()), /Negative · LIVE in stage 1 at CFG 1\/7/, "one scale above 1 makes it live again");
    assert.ok(renderedButton(client.draw(), "Reset every lever to this package's own values (Vendor Comfy)"), "the reset names the dev package's own values");

    /* Back to the distilled lane: House again, and its negative is inert again. */
    field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Lane", "lane select").props.onChange({ target: { value: "two-stage" } });
    await client.settle();
    assert.match(text(client.draw()), /Negative · bound, but inert at CFG 1 \(§8ar\)/);
  } finally {
    client.runtime.dispose();
  }
});

test("text to video offers the dev lane, which sends the dev text package", async () => {
  const client = await mount("t2v", standardRoutes());
  try {
    const lanes = renderedNodes(field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Lane", "lane select"), (node) => node.type === "option").map((node) => node.props.value);
    assert.deepEqual(lanes, ["two-stage", "observed", "dev", "attention"], "only lanes with a text-to-video package");
    field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Lane", "lane select").props.onChange({ target: { value: "dev" } });
    await client.settle();
    await type(client, "t2v", "a lighthouse at dusk, waves");
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.equal(request.body.packageId, "ltx25-lab-dev-t2v-two-stage");
    assert.deepEqual(request.body.inputs, []);
    assert.equal(request.body.slotValues.stage1Steps, 20);
  } finally {
    client.runtime.dispose();
  }
});

test("the Prompt tab's answer lands in the Image → Video and Text → Video boxes, to be edited, and is only sent on Render", async () => {
  for (const mode of ["t2v", "i2v"]) {
    const consumed = [];
    const words = `A red field at dusk (${mode}).`;
    let handoff = words;
    const client = await mount(mode, standardRoutes(), { props: { get promptHandoff() { return handoff; }, onPromptHandoffConsumed: () => { consumed.push(mode); handoff = null; } } });
    try {
      await client.settle();
      const box = field(client.draw(), (node) => node.props?.id === `lab-${mode}-prompt`, "prompt box");
      assert.equal(box.props.value, words, `${mode}: the answer is in the box`);
      assert.deepEqual(consumed, [mode], "and consumed once");
      assert.equal(posted(client).length, 0, "nothing was rendered by the hand-off");
      if (mode === "i2v") await addPicture(client);
      await clickRendered(renderedButton(client.draw(), "Render"));
      assert.equal(posted(client)[0].body.prompt, words, "Render sends the words in the box");
    } finally {
      client.runtime.dispose();
    }
  }
});

test("Train's Before column hands Text → Video its words AND its seed: both land in the boxes, and only Render sends them, as one seed", async () => {
  /* The Before cell is found again by its words and its receipt's seed (lib/training/training-columns-server.ts), so the seed must arrive, not a roll. */
  const consumed = [];
  let words = "bndw stands on the rooftop in the rain";
  let seed = 424242;
  const client = await mount("t2v", standardRoutes(), { props: {
    get promptHandoff() { return words; }, onPromptHandoffConsumed: () => { consumed.push("words"); words = null; },
    get seedHandoff() { return seed; }, onSeedHandoffConsumed: () => { consumed.push("seed"); seed = null; },
  } });
  try {
    await client.settle();
    const tree = client.draw();
    assert.equal(field(tree, (node) => node.props?.id === "lab-t2v-prompt", "prompt box").props.value, "bndw stands on the rooftop in the rain");
    assert.equal(field(tree, (node) => node.props?.["aria-label"] === "Seed", "seed box").props.value, 424242, "the cell's seed, not a roll");
    assert.deepEqual(consumed.sort(), ["seed", "words"], "each consumed once");
    assert.equal(posted(client).length, 0, "nothing was rendered by the hand-off");
    await clickRendered(renderedButton(client.draw(), "Render"));
    assert.deepEqual(posted(client)[0].body.seeds, [424242]);
    assert.equal(posted(client)[0].body.prompt, "bndw stands on the rooftop in the rain");
  } finally {
    client.runtime.dispose();
  }
});

test("text to video has no picture well and sends no input", async () => {
  const client = await mount("t2v", standardRoutes());
  try {
    assert.equal(renderedNodes(client.draw(), (node) => node.type === "input" && node.props.type === "file").length, 0);
    await type(client, "t2v", "a lighthouse at dusk, waves");
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.equal(request.body.mode, "t2v");
    assert.equal(request.body.packageId, "ltx25-lab-t2v-two-stage");
    assert.deepEqual(request.body.inputs, []);
    assert.equal(request.body.slotValues.saveCrf, 23, "House on text to video is production's values on the fork");
    assert.match(text(client.draw()), /Production has no text-to-video lane/);
  } finally {
    client.runtime.dispose();
  }
});

test("a start picture can be dropped, or be a Lab still or a shot's keyframe, each copied in by digest and nothing else", async () => {
  const STILL_ID = "33333333-2222-4333-8444-555555555555";
  const client = await mount("i2v", standardRoutes((url, init) => {
    if (url === "/api/lab/sources/keyframes") {
      return Response.json({ projects: [{ projectId: "p1", name: "Between Us", shots: [{ shotId: "s1", label: "01-wide", keyframe: { filename: "k.png", subfolder: "keyframes", type: "output" } }] }] });
    }
    if (url.startsWith("/api/lab/runs?") && new URL(url, "http://x").searchParams.get("lock") === "mode:image is:succeeded is:image") {
      return Response.json({ runs: [{ runId: STILL_ID, mode: "image", prompt: "a lamp", status: "succeeded", output: { ref: { filename: "l.png", subfolder: `lab/${STILL_ID}`, type: "output" }, sha256: "f".repeat(64), byteLength: 5, mediaKind: "image" } }] });
    }
    if (url === "/api/lab/inputs" && init.method === "POST" && typeof init.body === "string") return pictureResponse(START);
    return null;
  }));
  try {
    /* Dropped on the well: uploaded exactly like a chosen file. */
    const well = field(client.draw(), (node) => typeof node.props?.onDrop === "function", "drop zone");
    await well.props.onDrop({ preventDefault() {}, dataTransfer: { files: [new File([new Uint8Array([7])], "dropped.webp", { type: "image/webp" })] } });
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const dropped = client.requests.find((request) => request.url === "/api/lab/inputs" && request.method === "POST");
    assert.ok(dropped.body instanceof FormData && dropped.body.get("file").name === "dropped.webp");
    await client.settle();
    await clickRendered(renderedButton(client.draw(), "Remove"));

    await clickRendered(renderedButton(client.draw(), "a Lab still"));
    const still = renderedNodes(client.draw(), (node) => node.type === "button" && node.props.title === "a lamp");
    assert.equal(still.length, 1);
    await clickRendered(still[0]);
    assert.deepEqual(client.requests.filter((request) => request.url === "/api/lab/inputs").at(-1).body, { fromRunId: STILL_ID });
    await client.settle();
    await clickRendered(renderedButton(client.draw(), "Remove"));

    await clickRendered(renderedButton(client.draw(), "a shot keyframe"));
    const shot = renderedNodes(client.draw(), (node) => node.type === "button" && node.props.title === "01-wide");
    assert.equal(shot.length, 1);
    await clickRendered(shot[0]);
    assert.deepEqual(client.requests.filter((request) => request.url === "/api/lab/inputs").at(-1).body, { fromShot: { projectId: "p1", shotId: "s1" } });
    assert.match(text(await client.settle()), new RegExp(`sha256 ${START.slice(0, 12)}`));
  } finally {
    client.runtime.dispose();
  }
});

/*
 * A CHARACTER'S OWN PICTURE AS THE START (2026-09-29, owner: "how do I grow her set"). The well lists the
 * library's own pictures (the library's GET; the Lab never reads it) and copies the chosen one in through
 * the library's POST, by the digest the tile showed. Break-tested: the POST without expectedSha256 (red).
 */
test("a start picture can be a character's own picture: listed from the library, copied in by the digest shown", async () => {
  const WISP = "0183dc5b-ec49-4a24-a8cf-4f24eee38f23";
  const BACK = "e".repeat(64);
  const client = await mount("i2v", standardRoutes((url, init) => {
    if (url === "/api/characters/adopted-pictures") {
      return Response.json({ characters: [
        { characterId: WISP, name: "Bandwidth Wisp", view: "body", authority: "identity-source", ref: { filename: "upload-body-1.png", subfolder: `character-library/${WISP}`, type: "output" }, sha256: "d".repeat(64), byteLength: 9 },
        { characterId: WISP, name: "Bandwidth Wisp", view: "back", authority: "upload", ref: { filename: "upload-back-1.png", subfolder: `character-library/${WISP}`, type: "output" }, sha256: BACK, byteLength: 9 },
      ] });
    }
    if (url === `/api/characters/${WISP}/lab-input` && init.method === "POST") return pictureResponse(START);
    return null;
  }));
  try {
    await clickRendered(renderedButton(client.draw(), "a character"));
    await client.settle();
    assert.match(text(client.draw()), /Bandwidth Wisp/);
    const back = renderedNodes(client.draw(), (node) => node.type === "button" && /^upload · sha256 /.test(node.props.title ?? ""));
    assert.equal(back.length, 1, "her Back, named as her upload");
    await clickRendered(back[0]);
    const posted = client.requests.filter((request) => request.url === `/api/characters/${WISP}/lab-input`);
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0].body, { view: "back", expectedSha256: BACK }, "the view and the digest the tile showed, nothing else");
    assert.match(text(await client.settle()), new RegExp(`sha256 ${START.slice(0, 12)}`), "the copy is the start picture");
    assert.equal(client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST").length, 0, "nothing is rendered");
  } finally {
    client.runtime.dispose();
  }
});

test("Animate on a finished still copies it in by digest and hands it to Image → Video", async () => {
  const STILL_ID = "44444444-2222-4333-8444-555555555555";
  const requests = intercept((url, init) => {
    if (url === "/api/lab/inputs" && init.method === "POST") return pictureResponse(START);
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  try {
    const { LabRunCard } = await runtime.load("@/components/rnd/lab/run-card");
    const sent = [];
    const run = {
      runId: STILL_ID, mode: "image", packageId: "z-image-turbo", prompt: "a lamp", seed: 1, status: "succeeded", starred: false, relation: null,
      output: { ref: { filename: "l.png", subfolder: `lab/${STILL_ID}`, type: "output" }, sha256: "f".repeat(64), byteLength: 5, mediaKind: "image" },
    };
    await clickRendered(renderedButton(runtime.render(LabRunCard, { run, onSendToVideo: (input) => sent.push(input) }), "Animate →"));
    assert.deepEqual(requests.at(-1), { url: "/api/lab/inputs", method: "POST", body: { fromRunId: STILL_ID } });
    assert.equal(sent[0].sha256, START);
  } finally {
    runtime.dispose();
  }
});

const SUCCEEDED = {
  runId: RUN_ID, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", sourceSha256: "d".repeat(64), prompt: "rain begins", seed: 7,
  parentRunId: PARENT_ID, relation: "variant-of", variedKnob: "seed", starred: false, tags: [], note: "", settledAt: "2026-09-26T12:05:00Z",
  createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:05:00Z", status: "succeeded", lastError: null,
  startedAt: "2026-09-26T12:00:10Z", finishedAt: "2026-09-26T12:05:10Z",
  output: { ref: { filename: "clip_00001_.mp4", subfolder: `video/lab/${RUN_ID}`, type: "output" }, sha256: "e".repeat(64), byteLength: 9_000_000, mediaKind: "video" },
  memoryPolicy: null,
};
const INTENT = {
  mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "rev", prompt: "rain begins", negativePrompt: null, inputs: [START],
  slotValues: { width: 1920, height: 1088, durationSeconds: 5, fps: 24, keyframeStrength: 0.7, stage2Strength: 1, inputCompression: 18, stage2Ladder: "0.85, 0.7250, 0.4219, 0.0", stage2Seed: 42, stage2Sampler: "euler_ancestral", saveCrf: 23, bitDepth: 8 },
  seed: 7,
};

async function mountResult(handler) {
  const requests = intercept(handler);
  /* The player lives in the frame scrubber under it (take-frames, 2026-09-27), which runs for real here. */
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result", "@/components/rnd/lab/change-one-thing", "@/components/rnd/lab/slot-control", "@/components/rnd/lab/take-frames"] });
  const { LabVideoResult } = await runtime.load("@/components/rnd/lab/video-result");
  const events = { admitted: [], compared: [] };
  const draw = () => runtime.render(LabVideoResult, {
    runId: RUN_ID, offers: OFFERS,
    onAdmitted: (ids) => events.admitted.push(...ids),
    onCompare: (a, b) => events.compared.push([a, b]),
  });
  draw();
  await runtime.flushEffects();
  return { runtime, draw, requests, events };
}

test("the result pane plays the finished take, and Reproduce, Change one thing, the star and Compare each reach their own route", async () => {
  const client = await mountResult((url, init) => {
    if (url === `/api/lab/runs/${RUN_ID}` && (init.method ?? "GET") === "GET") {
      return Response.json({ run: SUCCEEDED, intent: INTENT, parent: { ...SUCCEEDED, runId: PARENT_ID, relation: null, parentRunId: null }, children: [], reproduction: null });
    }
    if (url === `/api/lab/runs/${RUN_ID}/reproduce` && init.method === "POST") return Response.json({ runs: [{ runId: "r-child" }] }, { status: 202 });
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: "v-child" }] }, { status: 202 });
    if (url === `/api/lab/runs/${RUN_ID}` && init.method === "PATCH") return Response.json({ run: SUCCEEDED });
    if (url === `/api/lab/runs/${RUN_ID}/frames`) return Response.json({ facts: { runId: RUN_ID, frames: 121, fps: 24, width: 1920, height: 1088, pixelFormat: "yuv420p", streamFormat: "yuv420p", takeSha256: "e".repeat(64) } });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  try {
    client.draw();
    await client.runtime.flushEffects();
    const tree = client.draw();
    const [video] = renderedNodes(tree, (node) => node.type === "video");
    assert.ok(video, "the clip plays on the page");
    assert.match(renderedText(tree), /Use this frame/, "with its frame scrubber under it");
    assert.equal(video.props.src, `/api/lab/runs/${RUN_ID}/playable`, "through the playable view, so a 10-bit take plays by its 8-bit proxy");
    assert.equal(video.props.autoPlay, true);
    const [download] = renderedNodes(tree, (node) => node.type === "a" && node.props.download !== undefined);
    assert.match(download.props.href, /^\/api\/comfy\/view\?filename=clip_00001_\.mp4&subfolder=video%2Flab%2F/, "Download is the Run's own file, 10-bit included");

    await clickRendered(renderedButton(client.draw(), "Reproduce"));
    assert.deepEqual(client.requests.at(-1), { url: `/api/lab/runs/${RUN_ID}/reproduce`, method: "POST", body: null });
    assert.deepEqual(client.events.admitted, ["r-child"]);

    await clickRendered(renderedButton(client.draw(), "Compare with the parent"));
    assert.deepEqual(client.events.compared, [[PARENT_ID, RUN_ID]]);

    await clickRendered(renderedButton(client.draw(), "Change one thing"));
    field(client.draw(), (node) => node.type === "select" && node.props.id === `lab-change-${RUN_ID}`, "knob picker").props.onChange({ target: { value: "slot:stage2Sampler" } });
    client.draw();
    field(client.draw(), (node) => node.type === "select" && node.props.id === `lab-change-${RUN_ID}-stage2Sampler`, "sampler control").props.onChange({ target: { value: "1" } });
    await clickRendered(renderedButton(client.draw(), "Render with this one change"));
    const variant = client.requests.at(-1);
    assert.equal(variant.url, "/api/lab/runs");
    assert.equal(variant.body.parentRunId, RUN_ID);
    assert.equal(variant.body.variedKnob, "slot:stage2Sampler");
    assert.deepEqual(variant.body.slotValues, { ...INTENT.slotValues, stage2Sampler: "euler" }, "exactly one lever moved");
    assert.deepEqual(variant.body.seeds, [7]);
    assert.equal(variant.body.prompt, INTENT.prompt);
    assert.deepEqual(Object.keys(variant.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), []);

    await clickRendered(renderedButton(client.draw(), "☆ star"));
    assert.deepEqual(client.requests.find((request) => request.method === "PATCH"), { url: `/api/lab/runs/${RUN_ID}`, method: "PATCH", body: { starred: true } });
  } finally {
    client.runtime.dispose();
  }
});

test("Change one thing on a House take says where the stage-2 levers are, and on a fork take offers them", async () => {
  const house = { ...INTENT, packageId: "ltx25-i2v-two-stage", slotValues: { width: 1920, height: 1088, durationSeconds: 5, fps: 24, keyframeStrength: 0.7, inputCompression: 18 } };
  for (const [intent, expectNote] of [[house, true], [INTENT, false]]) {
    const client = await mountResult((url, init) => {
      if (url === `/api/lab/runs/${RUN_ID}` && (init.method ?? "GET") === "GET") {
        return Response.json({ run: { ...SUCCEEDED, packageId: intent.packageId }, intent, parent: null, children: [], reproduction: null });
      }
      throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
    });
    try {
      await clickRendered(renderedButton(client.draw(), "Change one thing"));
      const body = text(client.draw());
      const knobs = renderedNodes(client.draw(), (node) => node.type === "option").map((node) => node.props.value);
      if (expectNote) {
        assert.match(body, /production's package, which has no stage-2 lever .* those are the Lab fork's \( ?ltx25-lab-i2v-two-stage ?\)\. To try one, render the same picture and words with the Custom preset left unchanged/);
        assert.equal(knobs.includes("slot:stage2Ladder"), false, "the House package really has no such lever");
      } else {
        assert.doesNotMatch(body, /production's package, which has no stage-2 lever/);
        assert.ok(knobs.includes("slot:stage2Ladder"), "a fork take offers its stage-2 levers");
      }
    } finally {
      client.runtime.dispose();
    }
  }
});

test("a failed Run shows its reason verbatim, and nothing is retried", async () => {
  const refusal = "BF16 LTX OOM-killed ComfyUI under --gpu-only on 2026-09-14 and 2026-09-26; restart ComfyUI under d0 (measured) or d1 (unmeasured) to run it";
  const client = await mountResult((url, init) => {
    if (url === `/api/lab/runs/${RUN_ID}`) {
      return Response.json({ run: { ...SUCCEEDED, status: "failed", output: null, lastError: refusal, parentRunId: null, relation: null }, intent: INTENT, parent: null, children: [], reproduction: null });
    }
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  try {
    const tree = client.draw();
    assert.ok(text(tree).includes(refusal));
    assert.match(text(tree), /Nothing was retried or switched to another engine/);
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 0);
    assert.equal(client.requests.filter((request) => request.method !== "GET").length, 0);
  } finally {
    client.runtime.dispose();
  }
});

test("Compare reads both receipts and says whether the comparison is controlled", async () => {
  const recipe = (runId, seed) => ({
    runId, available: true, status: "succeeded", createdAt: null, startedAt: null, finishedAt: null, wallSeconds: null,
    packageId: "ltx25-lab-i2v-two-stage", revisionId: "ltx25-lab-i2v-two-stage@sha256:1",
    prompt: "rain", bindings: [{ slot: "seed", value: seed, path: ["1025", "inputs", "noise_seed"] }],
    graphSource: "executed",
    seeds: [{ nodeId: "1025", classType: "RandomNoise", field: "noise_seed", value: seed }],
    weights: [], sampling: [{ nodeId: "1025", classType: "RandomNoise", literals: { noise_seed: seed } }], conditioning: [], output: [], other: [],
    inputs: [], outputs: [], memoryPolicy: null, lastError: null,
  });
  const requests = intercept((url) => {
    /* Compare reads each chosen Run on its own (it keeps no list of takes: its slots open the take picker). */
    if (url === `/api/lab/runs/${PARENT_ID}`) return Response.json({ run: { ...SUCCEEDED, runId: PARENT_ID }, intent: null });
    if (url === `/api/lab/runs/${RUN_ID}`) return Response.json({ run: SUCCEEDED, intent: null });
    if (url === `/api/lab/recipe/${PARENT_ID}`) return Response.json({ recipe: recipe(PARENT_ID, 6) });
    if (url === `/api/lab/recipe/${RUN_ID}`) return Response.json({ recipe: recipe(RUN_ID, 7) });
    if (url.startsWith("/api/lab/verdicts?")) return Response.json({ verdicts: [] });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/compare-tab"] });
  try {
    const { LabCompareTab } = await runtime.load("@/components/rnd/lab/compare-tab");
    const draw = () => runtime.render(LabCompareTab, { initialRuns: [PARENT_ID, RUN_ID], onOpenRun() {} });
    draw();
    await runtime.flushEffects();
    draw();
    await runtime.flushEffects();
    const tree = draw();
    assert.match(text(tree), /Controlled: exactly one thing differs, slot:seed\./);
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 2, "both takes side by side");
    assert.ok(renderedButton(tree, "Play"), "one Play for both takes");
    assert.deepEqual(requests.map((request) => request.url).filter((url) => url.startsWith("/api/lab/recipe/")).sort(), [`/api/lab/recipe/${PARENT_ID}`, `/api/lab/recipe/${RUN_ID}`].sort());
  } finally {
    runtime.dispose();
  }
});



test("observed resolver names existing exact packages and refuses incompatible alternatives",async()=>{
 const {labVideoRoute}=await import("@/lib/lab/lab-video-presets");const base={mode:"t2v",lane:"observed",precision:"int8",preset:"house",inputCount:0};assert.equal(labVideoRoute(base).engineId,"ltx-lab-prism-t2v");assert.equal(labVideoRoute({...base,adapter:true}).engineId,"ltx-lab-prism-t2v-adapter");assert.equal(labVideoRoute({...base,mode:"i2v",inputCount:1}).engineId,"ltx-lab-prism");
 for(const change of [{precision:"bf16"},{inputCount:1},{mode:"i2v",inputCount:2},{mode:"i2v",inputCount:1,adapter:true}])assert.equal(typeof labVideoRoute({...base,...change}).refusal,"string");
});

/* Early face measurements and the six-zero Stop ran on InsightFace, removed 2026-12-06 (§8dz): the observed lane no longer offers them. */
test("the observed lane offers no early face measurements and Render never asks for them", async () => {
  const client = await mount("t2v", standardRoutes());
  try {
    field(client.draw(), (n) => n.type === "select" && n.props["aria-label"] === "Lane", "lane").props.onChange({ target: { value: "observed" } });
    await client.settle();
    await type(client, "t2v", "exact words");
    assert.doesNotMatch(text(client.draw()), /early face measurements|no faces are detected/i);
    assert.equal(renderedNodes(client.draw(), (n) => n.props?.["aria-label"] === "Request Stop after six zero-face frames").length, 0);
    await clickRendered(renderedButton(client.draw(), "Render"));
    assert.equal(posted(client).length, 1);
    assert.equal(Object.hasOwn(posted(client)[0].body, "earlyFaceObservation"), false);
  } finally { client.runtime.dispose(); }
});
