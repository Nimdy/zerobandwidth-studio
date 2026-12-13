/**
 * STYLE × SCENE IN THE LAB IMAGE TAB, mounted with HTTP intercepted.
 *
 * The Style Playground's wiring is reused in the BROWSER only: the panel reads
 * GET /api/styles, composes the Playground's four lines with its own composer
 * and writes them into the box. What is held here:
 *
 *   - "Start from a style" writes exactly the prompt the Playground's Render
 *     submits (the shipped proof's own bytes) and, on Z-Image Turbo, prefills
 *     the Playground's recipe, so Render sends that proof's recipe as a fresh
 *     Lab Run with nothing added.
 *   - "Keep the style, change the scene" and "Keep the scene, change the style"
 *     recompose the box client-side, keep the other half's bytes, and Render
 *     sends the base Run's intent through Change one thing's prompt knob, which
 *     the server's own knob diff reads as exactly one change: the prompt.
 *   - "Render redraws the proof" is said only of the start's own words.
 *   - Words ahead of the first label ride through a recomposition verbatim,
 *     and a label written twice refuses it rather than losing the earlier copy.
 *   - Typed or pasted words never choose a base; a base re-rolls through the
 *     seed knob; and a variant sends the BASE's package, pictures, size and
 *     seed even when the form holds others.
 *   - The brain helpers fill the box and admit nothing.
 *   - The bytes and SHA-256 shown under the box are the posted prompt's.
 *
 * No GPU, no worker, no style store: the style library is a fixture.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { LAB_RUN_REQUEST_KEYS, labRunKnobDifferences } = await import("@/lib/lab/lab-run-contract");
const { LAB_MODES } = await import("@/lib/lab/lab-modes");
const { STYLE_SHOWCASE_SUBJECTS, composeStylePrompt, parseStylePromptSections } = await import("@/lib/projects/style-input");
const { STYLE_PREVIEW_REFERENCE_SEED } = await import("@/lib/projects/style-preview-seed");
const contract = await import("@/lib/projects/style-preview-workflow-package-contract");

/* Rendered text, with the space the tree walker puts before punctuation taken back out. */
const text = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/ ([,.:;])/g, "$1");
const sha = (value) => createHash("sha256").update(value, "utf8").digest("hex");
const settle = async (ticks = 16) => { for (let tick = 0; tick < ticks; tick += 1) await new Promise((resolve) => setImmediate(resolve)); };

const BASE_RUN_ID = "11111111-2222-4333-8444-555555555555";
const VARIANT_RUN_ID = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const Z_REVISION = `z-image-turbo@sha256:${"1".repeat(64)}`;
const CLAIM = /Render redraws the proof as a receipted Lab Run/;
const NEW_PICTURE = /the Playground's own recipe\. The words are not the proof's, so this is a new picture in its look/;

/*
 * A Run stored before this page opened, deliberately unlike the form in every
 * knob a variant must take from its base: another engine and package, one
 * picture, a square raster and its own seed.
 */
const PRIOR_RUN_ID = "cccccccc-dddd-4eee-8fff-000000000000";
const PRIOR_INTENT = Object.freeze({
  mode: "image",
  packageId: "flux2-klein-base-4b-edit",
  expectedRevision: `flux2-klein-base-4b-edit@sha256:${"3".repeat(64)}`,
  prompt: "[Tags]: charcoal\n[Design]: a harbour at dusk\n[Style]: smudged",
  negativePrompt: null,
  inputs: ["d".repeat(64)],
  slotValues: { width: 1024, height: 1024 },
  seed: 424242,
});
const PRIOR_LISTING = {
  runId: PRIOR_RUN_ID, mode: "image", packageId: PRIOR_INTENT.packageId, sourceSha256: "e".repeat(64), prompt: PRIOR_INTENT.prompt, seed: PRIOR_INTENT.seed,
  parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: "2026-09-26T12:00:00Z",
  createdAt: "2026-09-26T11:59:00Z", updatedAt: "2026-09-26T12:00:00Z", status: "succeeded", lastError: null,
  startedAt: "2026-09-26T11:59:10Z", finishedAt: "2026-09-26T12:00:00Z", output: null, memoryPolicy: null,
};

/* The server's knob diff over a request body or a stored intent. */
const knobSource = (body) => ({
  ...body,
  inputs: body.inputs.map((sha256) => ({ sha256 })),
  seed: body.seeds ? body.seeds[0] : body.seed,
  negativePrompt: body.negativePrompt ?? null,
});

const OFFER = {
  mode: "image",
  label: "Image",
  outputMediaKind: "image",
  engines: [
    {
      id: "z-image-turbo", label: "Z-Image Turbo", note: "8 steps", encoderDisclosure: "Qwen3-4B chat template.", offeredHere: true, refusal: null,
      packages: [{ packageId: "z-image-turbo", revisionId: Z_REVISION }],
    },
    {
      id: "flux2-klein-base", label: "FLUX.2 klein base 4B", note: "20 steps", encoderDisclosure: "Qwen3-4B chat template; pictures as latents.", offeredHere: true, refusal: null,
      packages: [
        { packageId: "flux2-klein-base-4b", revisionId: `flux2-klein-base-4b@sha256:${"2".repeat(64)}` },
        { packageId: "flux2-klein-base-4b-edit", revisionId: `flux2-klein-base-4b-edit@sha256:${"3".repeat(64)}` },
      ],
    },
  ],
};

/* Two shipped examples as the library route returns them, and a camera entry that is not a look. */
const SHIPPED = JSON.parse(readFileSync("lib/projects/style-examples.json", "utf8"));
const libraryEntry = (example, index) => ({
  id: `style-${index}`,
  name: example.name,
  tags: example.tags,
  styleTags: example.styleTags,
  note: example.note ?? "",
  proof: example.proof ?? null,
  proofPrompt: example.proofPrompt ?? null,
  proofSeed: example.proofSeed ?? null,
  previews: [],
  previewRunId: null,
  previewError: null,
  demo: null,
  behaviour: example.behaviour ?? null,
  kind: example.kind ?? "style",
  motionBias: "",
  builtin: true,
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  proofStale: false,
});
const FIRST = libraryEntry(SHIPPED[0], 0);
const SECOND = libraryEntry(SHIPPED[1], 1);
const CAMERA = { ...libraryEntry(SHIPPED[2], 2), id: "style-camera", name: "Low Dolly", kind: "shot", tags: ["low angle"], styleTags: ["slow push"] };
const LIBRARY = [FIRST, SECOND, CAMERA];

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

/**
 * The Lab's routes as the admission would answer them: a fresh POST is stored
 * as a Run whose intent is what was sent (seed by seed), and GET of a Run
 * returns that stored intent, which is what Change one thing sends back.
 */
function labServer({ suggest = () => { throw new Error("no brain in this test"); }, prior = false } = {}) {
  const stored = new Map(prior ? [[PRIOR_RUN_ID, PRIOR_INTENT]] : []);
  let next = 0;
  const ids = [
    BASE_RUN_ID, VARIANT_RUN_ID, "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
    "22222222-3333-4444-8555-666666666666", "77777777-8888-4999-8aaa-bbbbbbbbbbbb", "99999999-aaaa-4bbb-8ccc-dddddddddddd",
  ];
  return (url, init) => {
    const method = init.method ?? "GET";
    if (url === "/api/styles" && method === "GET") return Response.json({ styles: LIBRARY });
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: prior ? [PRIOR_LISTING] : [] });
    if (url === "/api/lab/runs" && method === "POST") {
      const body = JSON.parse(init.body);
      const runId = ids[next++];
      stored.set(runId, {
        mode: body.mode, packageId: body.packageId, expectedRevision: body.expectedRevision, prompt: body.prompt,
        negativePrompt: body.negativePrompt ?? null, inputs: body.inputs, slotValues: body.slotValues, seed: body.seeds[0],
      });
      return Response.json({ runs: [{ runId, status: "queued", seed: body.seeds[0], packageId: body.packageId }] }, { status: 202 });
    }
    const detail = /^\/api\/lab\/runs\/([0-9a-f-]{36})$/.exec(url);
    if (detail && method === "GET") return Response.json({ run: null, intent: stored.get(detail[1]) ?? null });
    if (url === "/api/brain/suggest" && method === "POST") return suggest(JSON.parse(init.body));
    throw new Error(`unexpected ${method} ${url}`);
  };
}

async function mount(handler) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({
    mountEffects: true,
    clientModules: ["@/components/rnd/lab/image-tab", "@/components/rnd/lab/style-scene", "@/components/rnd/lab/change-one-thing"],
  });
  const { LabImageTab } = await runtime.load("@/components/rnd/lab/image-tab");
  const draw = () => runtime.render(LabImageTab, { offer: OFFER, handoff: [], onHandoffConsumed() {}, onOpenRun() {} });
  draw();
  await runtime.flushEffects();
  const node = (predicate, label) => {
    const [found] = renderedNodes(draw(), predicate);
    assert.ok(found, `no ${label}`);
    return found;
  };
  const box = () => node((entry) => entry.props?.id === "lab-image-prompt", "prompt box").props.value;
  const posts = () => requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");
  const openStyles = async () => {
    await clickRendered(renderedButton(draw(), "Start from a style"));
    await settle();
  };
  /* Commit the box's effects (its SHA-256 is computed asynchronously by WebCrypto) and let them land. */
  const commit = async () => {
    draw();
    await runtime.flushEffects();
    await new Promise((resolve) => setTimeout(resolve, 25));
    draw();
  };
  const pickLook = async (name) => {
    await clickRendered(renderedButton(draw(), name));
    await commit();
  };
  const render = async () => {
    const [button] = renderedNodes(draw(), (entry) => entry.type === "button" && /^(Render( \d+ seeds)?|Render as a variant( \((prompt|seed)\))?)$/.test(renderedText(entry).replace(/\s+/g, " ").trim()));
    assert.ok(button, "no Render button");
    await clickRendered(button);
    await settle();
    await commit();
  };
  const type = async (value) => {
    node((entry) => entry.props?.id === "lab-image-prompt", "prompt box").props.onChange({ target: { value } });
    await commit();
  };
  const chooseScene = async (id) => {
    node((entry) => entry.props?.id === "lab-style-scene", "scene select").props.onChange({ target: { value: id } });
    await commit();
  };
  const seed = () => node((entry) => entry.props?.["aria-label"] === "Seed", "seed").props.value;
  return { runtime, draw, requests, node, box, posts, openStyles, pickLook, render, commit, type, chooseScene, seed };
}

/* True when a node the predicate names sits inside a disabled <fieldset>: a browser would not let it be operated. */
function underDisabledFieldset(tree, predicate) {
  return renderedNodes(tree, (entry) => entry.type === "fieldset" && entry.props.disabled === true)
    .some((fieldset) => renderedNodes(fieldset, predicate).length > 0);
}

/* Click a button the way a browser allows: enabled itself, and not inside a disabled fieldset. */
async function clickLive(tree, label) {
  const button = renderedButton(tree, label);
  assert.equal(underDisabledFieldset(tree, (entry) => entry === button), false, `${label} sits in a disabled fieldset`);
  await clickRendered(button);
}

test("Start from a style writes the Playground's own prompt and, on Z-Image Turbo, its recipe, so Render sends the proof's recipe as a fresh Run", async () => {
  const client = await mount(labServer());
  try {
    client.node((entry) => entry.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    await client.openStyles();
    assert.ok(client.requests.some((request) => request.url === "/api/styles" && request.method === "GET"), "the library is read");
    const tree = client.draw();
    assert.equal(renderedNodes(tree, (entry) => entry.type === "img" && entry.props.src === `/${FIRST.proof.shipped}`).length, 1, "the proof thumbnail is the Playground's asset URL");
    assert.equal(renderedNodes(tree, (entry) => entry.type === "button" && renderedText(entry).includes("Low Dolly")).length, 0, "a camera entry is framing, not a look");

    await client.pickLook(FIRST.name);
    assert.equal(client.box(), FIRST.proofPrompt, "the box holds the shipped proof's prompt byte for byte");
    assert.equal(client.node((entry) => entry.props?.["aria-label"] === "Seed", "seed").props.value, STYLE_PREVIEW_REFERENCE_SEED);
    assert.equal(client.node((entry) => entry.props?.["aria-label"] === "Width", "width").props.value, 1344);
    assert.equal(client.node((entry) => entry.props?.["aria-label"] === "Height", "height").props.value, 768);
    assert.match(text(client.draw()), /Render redraws the proof as a receipted Lab Run/);
    assert.match(text(client.draw()), new RegExp(`sha256 ${sha(FIRST.proofPrompt).slice(0, 16)}`), "the SHA shown is the box's");

    await client.render();
    const [posted] = client.posts();
    assert.ok(posted, "Render POSTs to the Lab admission");
    assert.deepEqual(Object.keys(posted.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), [], "only closed-intent keys");
    assert.equal(posted.body.prompt, FIRST.proofPrompt, "the words sent are the box's, nothing added");
    assert.equal(posted.body.packageId, "z-image-turbo");
    assert.equal(posted.body.expectedRevision, Z_REVISION);
    assert.deepEqual(posted.body.seeds, [77001]);
    assert.deepEqual(posted.body.slotValues, { width: 1344, height: 768 });
    assert.deepEqual(posted.body.inputs, []);
    assert.equal(posted.body.parentRunId, undefined, "a start is a fresh Run");
    assert.equal(posted.body.variedKnob, undefined);

    /* The claim retires the moment the form leaves the recipe: a fresh Run at another seed is not the proof. */
    await client.node((entry) => entry.props?.id === "lab-image-render-as", "Render as").props.onChange({ target: { value: "" } });
    client.node((entry) => entry.props?.["aria-label"] === "Seed", "seed").props.onChange({ target: { value: "5" } });
    assert.doesNotMatch(text(client.draw()), /the Playground's own recipe/);
  } finally {
    client.runtime.dispose();
  }
});

test("Keep the style, change the scene recomposes client-side and Render submits it through Change one thing's prompt knob as variant-of the base", async () => {
  const client = await mount(labServer());
  try {
    client.node((entry) => entry.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    await client.openStyles();
    await client.pickLook(FIRST.name);
    await client.render();
    const [base] = client.posts();
    assert.match(text(client.draw()), new RegExp(`Varying Run ${BASE_RUN_ID.slice(0, 8)}`), "a four-line render becomes the base");
    assert.equal(client.node((entry) => entry.props?.id === "lab-image-render-as", "Render as").props.value, BASE_RUN_ID);

    const vista = STYLE_SHOWCASE_SUBJECTS.find((scene) => scene.id === "vista");
    client.node((entry) => entry.props?.id === "lab-style-scene", "scene select").props.onChange({ target: { value: "vista" } });
    await client.commit();
    const recomposed = client.box();
    assert.equal(recomposed, composeStylePrompt(FIRST, vista.target, vista.design), "the Playground's composer, on the new scene");
    const [was, now] = [parseStylePromptSections(FIRST.proofPrompt), parseStylePromptSections(recomposed)];
    assert.equal(now.tags, was.tags, "[Tags] kept byte for byte");
    assert.equal(now.styleTags, was.styleTags, "[Style] kept byte for byte");
    assert.match(text(client.draw()), /Changed from Run 11111111: \[Target\], \[Design\]/);
    assert.match(text(client.draw()), new RegExp(`${Buffer.byteLength(recomposed)} bytes · sha256 ${sha(recomposed).slice(0, 16)}`), "the bytes and SHA shown are the recomposed box's");

    await client.render();
    const variant = client.posts()[1];
    assert.ok(variant, "the variant was admitted");
    assert.deepEqual(Object.keys(variant.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), []);
    assert.equal(variant.body.parentRunId, BASE_RUN_ID);
    assert.equal(variant.body.variedKnob, "prompt");
    assert.equal(variant.body.prompt, recomposed);
    assert.deepEqual(variant.body.seeds, base.body.seeds, "the base's seed, not a new one");
    assert.deepEqual(variant.body.slotValues, base.body.slotValues);
    assert.equal(variant.body.packageId, base.body.packageId);
    /* The server's own rule admits it: exactly one knob differs, and it is the one named. */
    const source = (body) => ({ ...body, inputs: body.inputs.map((sha256) => ({ sha256 })), seed: body.seeds[0], negativePrompt: body.negativePrompt ?? null });
    assert.deepEqual(labRunKnobDifferences(source(base.body), source(variant.body)), ["prompt"]);

    /* A fresh Run is one choice away, and then the engine, size and seed are the form's again. */
    await client.node((entry) => entry.props?.id === "lab-image-render-as", "Render as").props.onChange({ target: { value: "" } });
    assert.doesNotMatch(text(client.draw()), CLAIM, "the proof's recipe on another scene does not redraw the proof");
    assert.match(text(client.draw()), NEW_PICTURE);
    await client.render();
    const fresh = client.posts()[2];
    assert.equal(fresh.body.parentRunId, undefined);
    assert.equal(fresh.body.prompt, recomposed);
  } finally {
    client.runtime.dispose();
  }
});

test("Keep the scene, change the style swaps only [Tags] and [Style], and an unchanged box refuses before any request", async () => {
  const client = await mount(labServer());
  try {
    client.node((entry) => entry.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    await client.openStyles();
    await client.pickLook(FIRST.name);
    await client.render();
    assert.equal(client.posts().length, 1);
    const refusedTree = client.draw();
    assert.match(text(refusedTree), /Nothing changed yet: the box holds Run 11111111's own words/);
    assert.equal(renderedButton(refusedTree, "Render as a variant").props.disabled, true);

    client.node((entry) => entry.props?.id === "lab-style-landing", "landing select").props.onChange({ target: { value: "keep" } });
    await client.pickLook(SECOND.name);
    const scene = parseStylePromptSections(FIRST.proofPrompt);
    const swapped = client.box();
    assert.equal(swapped, composeStylePrompt(SECOND, scene.target, scene.design), "the new look on the box's scene");
    assert.notEqual(swapped, SECOND.proofPrompt, "not the second style's own proof scene");
    assert.match(text(client.draw()), /Changed from Run 11111111: \[Tags\], \[Style\]/);

    await client.render();
    const variant = client.posts()[1];
    assert.equal(variant.body.variedKnob, "prompt");
    assert.equal(variant.body.parentRunId, BASE_RUN_ID);
    assert.equal(variant.body.prompt, swapped);
    assert.deepEqual(variant.body.seeds, [77001]);
  } finally {
    client.runtime.dispose();
  }
});

test("on another engine a start leaves the form alone and names the Playground's recipe, which one click adopts", async () => {
  const client = await mount(labServer());
  try {
    const seedBefore = client.node((entry) => entry.props?.["aria-label"] === "Seed", "seed").props.value;
    await client.openStyles();
    await client.pickLook(SECOND.name);
    assert.equal(client.box(), SECOND.proofPrompt);
    assert.equal(client.node((entry) => entry.props?.id === "lab-image-engine", "engine").props.value, "flux2-klein-base", "the artist's engine is not overridden");
    assert.equal(client.node((entry) => entry.props?.["aria-label"] === "Seed", "seed").props.value, seedBefore);
    assert.match(text(client.draw()), /The Playground draws with Z-Image Turbo at seed 77001, 1344 × 768/);

    await clickRendered(renderedButton(client.draw(), "Use the Playground's recipe"));
    assert.equal(client.node((entry) => entry.props?.id === "lab-image-engine", "engine").props.value, "z-image-turbo");
    assert.equal(client.node((entry) => entry.props?.["aria-label"] === "Seed", "seed").props.value, 77001);
    await client.render();
    const [posted] = client.posts();
    assert.equal(posted.body.packageId, "z-image-turbo");
    assert.deepEqual(posted.body.seeds, [77001]);
    assert.deepEqual(posted.body.slotValues, { width: 1344, height: 768 });
  } finally {
    client.runtime.dispose();
  }
});

test("the brain's look and world fill the box for the artist to read, and admit nothing", async () => {
  const asked = [];
  const client = await mount(labServer({
    suggest: (body) => {
      asked.push(body);
      return body.kind === "style-tags"
        ? Response.json({ result: { name: "Salt Print", tags: "salt print, 1850s", styleTags: "brown paper tone, a neon sign" } })
        : Response.json({ result: { target: "extreme wide shot, low horizon", design: "A salt flat at noon, one figure walking." } });
    },
  }));
  try {
    await client.openStyles();
    await client.pickLook(FIRST.name);
    const start = parseStylePromptSections(client.box());

    await clickRendered(renderedButton(client.draw(), "Suggest a world"));
    assert.equal(asked[0].kind, "style-subject");
    assert.equal(asked[0].context.tags, `${start.tags}, ${start.styleTags}`, "the box's look is the context");
    const world = parseStylePromptSections(client.box());
    assert.equal(world.design, "A salt flat at noon, one figure walking.");
    assert.equal(world.target, "extreme wide shot, low horizon");
    assert.equal(world.tags, start.tags);
    assert.equal(world.styleTags, start.styleTags);

    await clickRendered(renderedButton(client.draw(), "Suggest a look"));
    assert.equal(asked[1].kind, "style-tags");
    assert.match(asked[1].context.avoid, new RegExp(FIRST.name), "the library's names, so the proposal is new");
    const look = parseStylePromptSections(client.box());
    assert.equal(look.tags, "salt print, 1850s");
    assert.equal(look.styleTags, "brown paper tone, a neon sign");
    assert.match(text(client.draw()), /"a neon sign" names a sign/, "the Playground's object-noun forecast warns before the render");
    assert.equal(look.design, world.design, "the scene in the box is kept");

    assert.equal(client.posts().length, 0, "a suggestion never renders");
    /* The box is still the artist's: a hand edit is what is sent. */
    client.node((entry) => entry.props?.id === "lab-image-prompt", "prompt box").props.onChange({ target: { value: `${client.box()}, grain` } });
    assert.match(text(client.draw()), /You have edited it since; the box is what is sent/);
  } finally {
    client.runtime.dispose();
  }
});

test("the Playground's recipe is the style preview contract's package and raster, and a start redraws every shipped proof's prompt", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/style-scene"] });
  const { LAB_PLAYGROUND_RECIPE, labStyleStart } = await runtime.load("@/components/rnd/lab/style-scene");
  assert.equal(LAB_PLAYGROUND_RECIPE.engineId, contract.STYLE_PREVIEW_PACKAGE_ID);
  assert.equal(LAB_PLAYGROUND_RECIPE.width, contract.STYLE_PREVIEW_WIDTH);
  assert.equal(LAB_PLAYGROUND_RECIPE.height, contract.STYLE_PREVIEW_HEIGHT);
  assert.equal(contract.STYLE_PREVIEW_REFERENCE_SEED, 77001);
  const zImage = LAB_MODES.image.engines.find((engine) => engine.id === LAB_PLAYGROUND_RECIPE.engineId);
  assert.deepEqual([...zImage.packagesByInputCount], [contract.STYLE_PREVIEW_PACKAGE_ID], "the Lab engine runs the Playground's package");
  for (const [index, example] of SHIPPED.entries()) {
    const start = labStyleStart(libraryEntry(example, index));
    assert.equal(start.prompt, example.proofPrompt, `${example.name}: the proof's own prompt`);
    assert.equal(start.matchesProof, true);
    assert.equal(start.seed, example.proofSeed);
  }
  /* A style whose tags moved since its proof composes the new words and says so, at the reference seed. */
  const moved = labStyleStart({ ...libraryEntry(SHIPPED[0], 0), styleTags: ["gouache"], proofSeed: 5 });
  assert.equal(moved.matchesProof, false);
  assert.equal(moved.seed, 77001);
  assert.match(moved.prompt, /\[Style\]: gouache$/);
  runtime.dispose();
});

test("'Render redraws the proof' is said only of the start's own words: a new scene, a swapped look or the brain's look is a new picture", async () => {
  const client = await mount(labServer({
    suggest: () => Response.json({ result: { name: "Salt Print", tags: "salt print, 1850s", styleTags: "brown paper tone" } }),
  }));
  try {
    client.node((entry) => entry.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    await client.openStyles();
    await client.pickLook(FIRST.name);
    assert.match(text(client.draw()), CLAIM, "the start is the proof's prompt at the proof's recipe");

    await client.chooseScene("vista");
    assert.notEqual(client.box(), FIRST.proofPrompt);
    assert.doesNotMatch(text(client.draw()), CLAIM, "another scene is not the proof");
    assert.match(text(client.draw()), NEW_PICTURE, "the recipe still holds, and the note says what it now draws");

    /* The start's own words, put back by hand, are the proof again: the claim follows the words, not the last button. */
    await client.type(FIRST.proofPrompt);
    assert.match(text(client.draw()), CLAIM);

    client.node((entry) => entry.props?.id === "lab-style-landing", "landing select").props.onChange({ target: { value: "keep" } });
    await client.pickLook(SECOND.name);
    assert.notEqual(client.box(), FIRST.proofPrompt);
    assert.doesNotMatch(text(client.draw()), CLAIM, "a swapped look is not the proof");
    assert.match(text(client.draw()), NEW_PICTURE);

    await client.type(FIRST.proofPrompt);
    await clickRendered(renderedButton(client.draw(), "Suggest a look"));
    await client.commit();
    assert.notEqual(client.box(), FIRST.proofPrompt);
    assert.doesNotMatch(text(client.draw()), CLAIM, "the brain's look is not the proof");
    assert.equal(client.posts().length, 0);
  } finally {
    client.runtime.dispose();
  }
});

test("recomposing keeps the words ahead of the first label verbatim and says so, and a label written twice is refused rather than half-dropped", async () => {
  const asked = [];
  const client = await mount(labServer({
    suggest: (body) => {
      asked.push(body);
      return Response.json({ result: { target: "wide", design: "A salt flat." } });
    },
  }));
  try {
    const vista = STYLE_SHOWCASE_SUBJECTS.find((scene) => scene.id === "vista");
    const PREFIX = "Film still, 35mm.\n";
    await client.type(`${PREFIX}[Tags]: gouache\n[Target]: wide\n[Design]: a lighthouse\n[Style]: flat colour`);
    await client.openStyles();

    await client.chooseScene("vista");
    const moved = `${PREFIX}${composeStylePrompt({ tags: ["gouache"], styleTags: ["flat colour"] }, vista.target, vista.design)}`;
    assert.equal(client.box(), moved, "the words before [Tags] ride through byte for byte, ahead of the recomposed lines");
    assert.match(text(client.draw()), /moved to a wide landscape\. Your words before the first label are kept verbatim, ahead of the four lines/);

    client.node((entry) => entry.props?.id === "lab-style-landing", "landing select").props.onChange({ target: { value: "keep" } });
    await client.pickLook(SECOND.name);
    assert.equal(client.box(), `${PREFIX}${composeStylePrompt(SECOND, vista.target, vista.design)}`, "a restyle keeps them too");
    assert.match(text(client.draw()), /on the scene that was in the box\. Your words before the first label are kept verbatim/);

    /* The Playground's parser keeps only the last copy of a label, so recomposing this box would silently lose "gouache". */
    const doubled = "[Tags]: gouache\n[Tags]: ink wash\n[Design]: a lighthouse\n[Style]: flat colour";
    await client.type(doubled);
    assert.match(text(client.draw()), /The box carries \[Tags\] more than once, and the Playground reads only the last copy/);
    await client.chooseScene("vista");
    await client.pickLook(SECOND.name);
    await clickRendered(renderedButton(client.draw(), "Suggest a world"));
    await clickRendered(renderedButton(client.draw(), "Suggest a look"));
    await client.commit();
    assert.equal(client.box(), doubled, "nothing recomposed: both copies are still in the box");
    assert.equal(asked.length, 0, "the brain is not asked for a recomposition that would be refused");

    /* A hand edit of the words before the labels is named as such, not reported as spacing. */
    const { labChangedStyleLines } = await client.runtime.load("@/components/rnd/lab/style-scene");
    assert.deepEqual(labChangedStyleLines(moved, moved.replace("Film still, 35mm.", "Film still, 16mm.")), ["the words before the first label"]);
    assert.deepEqual(labChangedStyleLines(moved, moved.replace("[Tags]: gouache", "[Tags]:   gouache")), []);
    assert.deepEqual(labChangedStyleLines(doubled, doubled.replace("gouache", "pastel")), ["text outside the four lines"]);
  } finally {
    client.runtime.dispose();
  }
});

test("the local label reading agrees with the Playground's parser on case, spacing, near-misses and repeats", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/style-scene"] });
  try {
    const { labBoxOutside } = await runtime.load("@/components/rnd/lab/style-scene");
    for (const mark of ["[Tags]:", "[tags] :", "[STYLE]:", "[Target]\t:", "[design]  :"]) {
      assert.ok(parseStylePromptSections(`${mark} x`), `${JSON.stringify(mark)} is a label to the parser`);
      assert.deepEqual(labBoxOutside(`lead words ${mark} x`), { prefix: "lead words ", repeated: [] }, `${JSON.stringify(mark)} is a label here too`);
    }
    for (const miss of ["[Tag]:", "[Styles]:", "(Tags):", "[Tags]", "Tags:"]) {
      assert.equal(parseStylePromptSections(`${miss} x`), null, `${JSON.stringify(miss)} is not a label to the parser`);
      assert.deepEqual(labBoxOutside(`lead words ${miss} x`), { prefix: "", repeated: [] }, `${JSON.stringify(miss)} is not a label here either`);
    }
    const twice = "[tags]: a\n[Design]: b\n[Tags] : c\n[STYLE]: d\n[style]: e";
    assert.equal(parseStylePromptSections(twice).tags, "c", "the parser reads the two spellings as one label, last copy winning");
    assert.deepEqual(labBoxOutside(twice).repeated, ["[Tags]", "[Style]"]);
  } finally {
    runtime.dispose();
  }
});

test("the scene select is an action: it returns to its placeholder, so the scene just used can be chosen again", async () => {
  const client = await mount(labServer());
  try {
    const vista = STYLE_SHOWCASE_SUBJECTS.find((scene) => scene.id === "vista");
    await client.openStyles();
    await client.pickLook(FIRST.name);
    await client.chooseScene("vista");
    const once = client.box();
    assert.equal(once, composeStylePrompt(FIRST, vista.target, vista.design));
    /* A browser fires change only when the selected value changes: a select still showing "vista" could never recompose vista. */
    assert.equal(client.node((entry) => entry.props?.id === "lab-style-scene", "scene select").props.value, "", "the select shows its placeholder after composing");

    await client.type(once.replace(vista.design, "a lighthouse"));
    assert.equal(client.node((entry) => entry.props?.id === "lab-style-scene", "scene select").props.value, "");
    await client.chooseScene("vista");
    assert.equal(client.box(), once, "choosing the same scene again recomposes it");
  } finally {
    client.runtime.dispose();
  }
});

test("typed four-line words never choose a base: Roll then Render draws them again as a fresh Run, at several seeds if asked", async () => {
  const client = await mount(labServer());
  try {
    client.node((entry) => entry.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    const typed = "[Tags]: gouache\n[Design]: a lighthouse";
    await client.type(typed);
    await client.render();
    const [first] = client.posts();
    assert.equal(first.body.parentRunId, undefined);
    const tree = client.draw();
    assert.doesNotMatch(text(tree), /Varying Run/, "words typed by hand are not a base");
    assert.equal(client.node((entry) => entry.props?.id === "lab-image-render-as", "Render as").props.value, "");
    assert.doesNotMatch(text(tree), /Nothing changed yet/);

    await clickLive(client.draw(), "Roll");
    await client.commit();
    const rolled = client.seed();
    assert.notEqual(rolled, first.body.seeds[0]);
    await client.render();
    const second = client.posts()[1];
    assert.equal(second.body.parentRunId, undefined, "the same words at another seed, as a fresh Run");
    assert.equal(second.body.prompt, typed);
    assert.deepEqual(second.body.seeds, [rolled]);

    const count = (entry) => entry.props?.["aria-label"] === "Seeds to render";
    assert.equal(underDisabledFieldset(client.draw(), count), false);
    assert.notEqual(client.node(count, "seed count").props.disabled, true);
    client.node(count, "seed count").props.onChange({ target: { value: "4" } });
    await client.render();
    assert.equal(client.posts()[2].body.seeds.length, 4, "several seeds at once, still fresh");
    assert.equal(client.posts()[2].body.parentRunId, undefined);
  } finally {
    client.runtime.dispose();
  }
});

test("a composition's base re-rolls through Change one thing's seed knob, and a rolled seed with new words is refused as two things", async () => {
  const client = await mount(labServer());
  try {
    client.node((entry) => entry.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    await client.openStyles();
    await client.pickLook(FIRST.name);
    await client.render();
    const [base] = client.posts();
    assert.match(text(client.draw()), new RegExp(`Varying Run ${BASE_RUN_ID.slice(0, 8)}`), "a Style × scene composition, rendered as written, becomes the base");
    assert.equal(client.seed(), base.body.seeds[0], "the seed field shows the base's seed");

    await clickLive(client.draw(), "Roll");
    await client.commit();
    const rolled = client.seed();
    assert.notEqual(rolled, base.body.seeds[0]);
    assert.match(text(client.draw()), new RegExp(`Changed from Run 11111111: the seed, ${base.body.seeds[0]} → ${rolled}`));
    await client.render();
    const reroll = client.posts()[1];
    assert.equal(reroll.body.parentRunId, BASE_RUN_ID);
    assert.equal(reroll.body.variedKnob, "seed");
    assert.equal(reroll.body.prompt, base.body.prompt, "the base's words");
    assert.deepEqual(reroll.body.seeds, [rolled]);
    assert.deepEqual(labRunKnobDifferences(knobSource(base.body), knobSource(reroll.body)), ["seed"]);

    /* New words on top of a rolled seed are two changes: refused before any request. */
    await client.chooseScene("vista");
    const refused = client.draw();
    assert.match(text(refused), /Two things changed from Run 11111111: the words and the seed/);
    assert.equal(renderedButton(refused, "Render as a variant").props.disabled, true);
    assert.equal(client.posts().length, 2);

    /* Put the base's seed back and the words are the one knob. */
    client.node((entry) => entry.props?.["aria-label"] === "Seed", "seed").props.onChange({ target: { value: String(base.body.seeds[0]) } });
    await client.render();
    const reworded = client.posts()[2];
    assert.equal(reworded.body.variedKnob, "prompt");
    assert.deepEqual(reworded.body.seeds, base.body.seeds);
  } finally {
    client.runtime.dispose();
  }
});

test("a variant sends the BASE Run's package, pictures, size and seed, not the form's, and the server's knob diff reads one change", async () => {
  const client = await mount(labServer({ prior: true }));
  try {
    /* The form holds the Playground's recipe: Z-Image Turbo, no picture, 1344 × 768, seed 77001. */
    client.node((entry) => entry.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    await client.openStyles();
    await client.pickLook(FIRST.name);
    const renderAs = () => client.node((entry) => entry.props?.id === "lab-image-render-as", "Render as");
    assert.equal(renderedNodes(renderAs(), (entry) => entry.type === "option" && entry.props.value === PRIOR_RUN_ID).length, 1, "the stored Run is offered as a base");

    await renderAs().props.onChange({ target: { value: PRIOR_RUN_ID } });
    await client.commit();
    assert.match(text(client.draw()), /Varying Run cccccccc: flux2-klein-base-4b-edit, 1024 × 1024, seed 424242, 1 picture/);
    await client.render();
    const [variant] = client.posts();
    assert.ok(variant, "the variant was admitted");
    assert.equal(variant.body.parentRunId, PRIOR_RUN_ID);
    assert.equal(variant.body.variedKnob, "prompt");
    assert.equal(variant.body.prompt, FIRST.proofPrompt, "the box's words");
    assert.equal(variant.body.packageId, PRIOR_INTENT.packageId, "the base's package, not Z-Image Turbo");
    assert.equal(variant.body.expectedRevision, PRIOR_INTENT.expectedRevision);
    assert.deepEqual(variant.body.inputs, PRIOR_INTENT.inputs, "the base's picture, not the form's none");
    assert.deepEqual(variant.body.slotValues, PRIOR_INTENT.slotValues, "the base's raster, not 1344 × 768");
    assert.deepEqual(variant.body.seeds, [PRIOR_INTENT.seed], "the base's seed, not 77001");
    assert.equal(variant.body.negativePrompt, PRIOR_INTENT.negativePrompt);
    assert.deepEqual(Object.keys(variant.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), []);
    assert.deepEqual(labRunKnobDifferences(knobSource(PRIOR_INTENT), knobSource(variant.body)), ["prompt"]);
  } finally {
    client.runtime.dispose();
  }
});
