/**
 * THE IMAGE TAB AND THE RUN CARD, mounted with HTTP intercepted.
 *
 * What is held: Render sends the closed Lab intent and the textarea's exact
 * bytes (no trim, no added key), a picture goes in by upload and comes back
 * as a digest, and every action on a result reaches its own route (star,
 * reproduce, one knob changed, use as input). No GPU, no worker.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const INPUT_SHA = "a".repeat(64);
const RUN_ID = "11111111-2222-4333-8444-555555555555";

const OFFER = {
  mode: "image",
  label: "Image",
  outputMediaKind: "image",
  engines: [
    {
      id: "z-image-turbo", label: "Z-Image Turbo", note: "8 steps", encoderDisclosure: "Qwen3-4B chat template.", offeredHere: true, refusal: null,
      packages: [{ packageId: "z-image-turbo", revisionId: `z-image-turbo@sha256:${"1".repeat(64)}` }],
    },
    {
      id: "flux2-klein-base", label: "FLUX.2 klein base 4B", note: "20 steps", encoderDisclosure: "Qwen3-4B chat template; pictures as latents.", offeredHere: true, refusal: null,
      packages: [
        { packageId: "flux2-klein-base-4b", revisionId: `flux2-klein-base-4b@sha256:${"2".repeat(64)}` },
        { packageId: "flux2-klein-base-4b-edit", revisionId: `flux2-klein-base-4b-edit@sha256:${"3".repeat(64)}` },
        null,
        null,
      ],
    },
    { id: "flux2-klein", label: "FLUX.2 klein 4B", note: "", encoderDisclosure: "", offeredHere: false, refusal: "only on the DGX Spark", packages: [] },
  ],
};

const RUN = {
  runId: RUN_ID, mode: "image", packageId: "z-image-turbo", sourceSha256: "b".repeat(64), prompt: "a lamp", seed: 42,
  parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: "2026-09-26T12:00:00Z",
  createdAt: "2026-09-26T11:59:00Z", updatedAt: "2026-09-26T12:00:00Z", status: "succeeded", lastError: null,
  startedAt: "2026-09-26T11:59:10Z", finishedAt: "2026-09-26T12:00:00Z",
  output: { ref: { filename: "lab_00001_.png", subfolder: `lab/${RUN_ID}`, type: "output" }, sha256: "c".repeat(64), byteLength: 10, mediaKind: "image" },
  memoryPolicy: null,
};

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
    requests.push({
      url: String(url),
      method: init.method ?? "GET",
      body: typeof body === "string" ? JSON.parse(body) : body ?? null,
    });
    return handler(String(url), init);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function mountImageTab(handler) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/image-tab", "@/components/rnd/lab/style-scene", "@/components/rnd/lab/change-one-thing"] });
  const { LabImageTab } = await runtime.load("@/components/rnd/lab/image-tab");
  const opened = [];
  const draw = () => runtime.render(LabImageTab, { offer: OFFER, handoff: [], onHandoffConsumed() {}, onOpenRun: (id) => opened.push(id) });
  draw();
  await runtime.flushEffects();
  return { runtime, draw, requests, opened };
}

function field(tree, predicate, label) {
  const [node] = renderedNodes(tree, predicate);
  assert.ok(node, `no ${label}`);
  return node;
}

test("Render sends the closed Lab intent with the textarea's exact bytes and nothing added", async () => {
  const client = await mountImageTab((url, init) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: RUN_ID, status: "queued", seed: 7, packageId: "flux2-klein-base-4b" }] }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  try {
    const exact = "  a lamp flickers\nin an empty room  ";
    field(client.draw(), (node) => node.props?.id === "lab-image-prompt", "prompt box").props.onChange({ target: { value: exact } });
    field(client.draw(), (node) => node.props?.["aria-label"] === "Seed", "seed field").props.onChange({ target: { value: "7" } });
    await clickRendered(renderedButton(client.draw(), "Render"));
    const posted = client.requests.find((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.ok(posted, "Render POSTs to the Lab admission");
    assert.equal(posted.body.prompt, exact, "the exact bytes, untrimmed");
    assert.deepEqual(Object.keys(posted.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), [], "only closed-intent keys");
    assert.equal(posted.body.packageId, "flux2-klein-base-4b", "words only chose the engine's text-to-image graph");
    assert.equal(posted.body.expectedRevision, `flux2-klein-base-4b@sha256:${"2".repeat(64)}`);
    assert.deepEqual(posted.body.inputs, []);
    assert.deepEqual(posted.body.seeds, [7]);
    assert.deepEqual(posted.body.slotValues, { width: 1344, height: 768 });
  } finally {
    client.runtime.dispose();
  }
});

test("a picture is uploaded once and sent by digest, switching klein to its one-picture edit graph", async () => {
  const client = await mountImageTab((url, init) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") {
      assert.ok(init.body instanceof FormData);
      assert.ok(init.body.get("file") instanceof File);
      return Response.json({ input: { sha256: INPUT_SHA, ref: { filename: `${INPUT_SHA}.png`, subfolder: "lab/inputs", type: "output" }, width: 64, height: 48 } });
    }
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [] }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  try {
    const upload = field(client.draw(), (node) => node.type === "input" && node.props.type === "file", "file input");
    await upload.props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "ref.png", { type: "image/png" })] } });
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    field(client.draw(), (node) => node.props?.id === "lab-image-prompt", "prompt box").props.onChange({ target: { value: "make it night" } });
    await clickRendered(renderedButton(client.draw(), "Render"));
    const posted = client.requests.find((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.deepEqual(posted.body.inputs, [INPUT_SHA]);
    assert.equal(posted.body.packageId, "flux2-klein-base-4b-edit");
  } finally {
    client.runtime.dispose();
  }
});

test("an engine with no graph for the pictures given refuses before any request", async () => {
  const client = await mountImageTab((url) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (url === "/api/lab/inputs") return Response.json({ input: { sha256: INPUT_SHA, ref: { filename: `${INPUT_SHA}.png`, subfolder: "lab/inputs", type: "output" }, width: 1, height: 1 } });
    throw new Error(`unexpected ${url}`);
  });
  try {
    await field(client.draw(), (node) => node.type === "input" && node.props.type === "file", "file input")
      .props.onChange({ target: { files: [new File([new Uint8Array([9])], "ref.png", { type: "image/png" })] } });
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    field(client.draw(), (node) => node.props?.id === "lab-image-engine", "engine select").props.onChange({ target: { value: "z-image-turbo" } });
    field(client.draw(), (node) => node.props?.id === "lab-image-prompt", "prompt box").props.onChange({ target: { value: "x" } });
    const tree = client.draw();
    assert.match(text(tree), /Z-Image Turbo has no graph for 1 picture; it draws from words only/);
    assert.equal(renderedButton(tree, "Render").props.disabled, true);
    assert.equal(client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST").length, 0);
  } finally {
    client.runtime.dispose();
  }
});

/** The nodes from the root down to the first node the predicate finds, so a test can ask what holds it. */
function pathTo(tree, predicate) {
  const walk = (node, trail) => {
    if (Array.isArray(node)) {
      for (const child of node) { const found = walk(child, trail); if (found) return found; }
      return null;
    }
    if (!node || typeof node !== "object") return null;
    const here = [...trail, node];
    if (predicate(node)) return here;
    return walk(node.props.children, here);
  };
  return walk(tree, []);
}

test("a brand-new Image tab says what to do first, names what each picture is for, keeps the internals under Advanced, and lights Render only when ready", async () => {
  const done = { ...RUN, packageId: "flux2-klein-base-4b", startedAt: "2026-11-15T10:00:00Z", finishedAt: "2026-11-15T10:00:50Z" };
  const client = await mountImageTab((url, init) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [done] });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: INPUT_SHA, ref: { filename: `${INPUT_SHA}.png`, subfolder: "lab/inputs", type: "output" }, width: 64, height: 48 } });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  try {
    let tree = client.draw();
    const words = text(tree);
    assert.match(words, /Make a picture from your words, or add a picture and say how to change it\. Start by writing what you want in step 2, or press ✦ Suggest for an idea, then press Render\./);
    for (const step of ["Pictures to change · optional", "Describe the picture", "Size and how many"]) assert.match(words, new RegExp(step));
    /* Not ready: Render is not lit, and the reason stands beside it. */
    let render = renderedButton(tree, "Render");
    assert.equal(render.props.disabled, true);
    assert.doesNotMatch(render.props.className, /bg-accent/, "an unready Render is not the lit primary button");
    assert.match(words, /Not ready: Write what you want in step 2, or press ✦ Suggest: the Lab sends exactly the words in the box\./);
    /* The encoder's chat template and the exact submission are kept, under Advanced. */
    const encoder = pathTo(tree, (node) => node.type === "p" && /^The encoder:/.test(renderedText(node)));
    assert.ok(encoder, "the encoder is still disclosed");
    const holder = encoder.find((node) => node.type === "details");
    assert.ok(holder, "it sits in a closed disclosure");
    const summary = renderedNodes(holder, (node) => node.type === "summary")[0];
    assert.match(renderedText(summary), /^Advanced/);
    assert.match(renderedText(holder), /Qwen3-4B chat template; pictures as latents\./, "the engine's own disclosure, in full");

    field(tree, (node) => node.props?.id === "lab-image-prompt", "prompt box").props.onChange({ target: { value: "a lamp in an empty room" } });
    tree = client.draw();
    render = renderedButton(tree, "Render");
    assert.notEqual(render.props.disabled, true);
    assert.match(render.props.className, /bg-accent/, "ready: Render is lit");
    assert.doesNotMatch(text(tree), /Not ready/);
    assert.match(text(tree), /Render makes 1 picture, one per seed, in the one GPU queue behind any production work: about 50 s each, judging by your last take on this engine\. It lands on the right as it finishes\./);

    /* One picture: it is image 1, the scene to change, and the next is who or what to bring in. */
    await field(tree, (node) => node.type === "input" && node.props.type === "file", "file input")
      .props.onChange({ target: { files: [new File([new Uint8Array([1])], "p.png", { type: "image/png" })] } });
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    tree = client.draw();
    assert.match(text(tree), /Say what changes in image 1/);
    assert.match(text(tree), /Image 1 × the scene to change aaaaaaaa/);
    assert.match(text(tree), /Add image 2 who or what to bring in/);
    assert.match(text(tree), /Image 1 is the picture that gets changed: the scene everything happens in\. Image 2 \(and image 3 \) is who or what you bring into it/);
    assert.ok(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Remove image 1").length === 1);
  } finally {
    client.runtime.dispose();
  }
});

async function mountCard(handler, props = {}) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  const { LabRunCard } = await runtime.load("@/components/rnd/lab/run-card");
  const events = { admitted: [], changed: 0, inputs: [] };
  const draw = () => runtime.render(LabRunCard, {
    run: RUN,
    onChanged: () => { events.changed += 1; },
    onAdmitted: (ids) => events.admitted.push(...ids),
    onUseAsInput: (input) => events.inputs.push(input),
    ...props,
  });
  return { runtime, draw, requests, events };
}

test("a result's star, Reproduce, New seed and Use as input each reach their own route", async () => {
  const client = await mountCard((url, init) => {
    if (url === `/api/lab/runs/${RUN_ID}` && init.method === "PATCH") return Response.json({ run: RUN });
    if (url === `/api/lab/runs/${RUN_ID}/reproduce` && init.method === "POST") return Response.json({ runs: [{ runId: "r-child" }] }, { status: 202 });
    if (url === `/api/lab/runs/${RUN_ID}` && (init.method ?? "GET") === "GET") {
      return Response.json({ run: RUN, intent: { mode: "image", packageId: "z-image-turbo", expectedRevision: "rev", prompt: "a lamp", negativePrompt: null, inputs: [], slotValues: { width: 1024, height: 576 }, seed: 42 } });
    }
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: "v-child" }] }, { status: 202 });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: INPUT_SHA, ref: { filename: "x.png", subfolder: "lab/inputs", type: "output" }, width: 1, height: 1 } });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  try {
    await clickRendered(renderedButton(client.draw(), "☆ star"));
    assert.deepEqual(client.requests.at(-1), { url: `/api/lab/runs/${RUN_ID}`, method: "PATCH", body: { starred: true } });
    assert.equal(client.events.changed, 1);

    await clickRendered(renderedButton(client.draw(), "Reproduce"));
    assert.deepEqual(client.requests.at(-1), { url: `/api/lab/runs/${RUN_ID}/reproduce`, method: "POST", body: null });
    assert.deepEqual(client.events.admitted, ["r-child"]);

    await clickRendered(renderedButton(client.draw(), "New seed"));
    const variant = client.requests.at(-1);
    assert.equal(variant.url, "/api/lab/runs");
    assert.equal(variant.body.parentRunId, RUN_ID);
    assert.equal(variant.body.variedKnob, "seed");
    assert.equal(variant.body.prompt, "a lamp");
    assert.notDeepEqual(variant.body.seeds, [42], "one knob changed: the seed");
    assert.deepEqual(Object.keys(variant.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), []);

    await clickRendered(renderedButton(client.draw(), "Use as input"));
    assert.deepEqual(client.requests.at(-1), { url: "/api/lab/inputs", method: "POST", body: { fromRunId: RUN_ID } });
    assert.equal(client.events.inputs[0].sha256, INPUT_SHA);
  } finally {
    client.runtime.dispose();
  }
});

test("a refusal is shown in the server's own words and nothing is retried", async () => {
  const client = await mountCard((url, init) => {
    if (url === `/api/lab/runs/${RUN_ID}/reproduce`) {
      return Response.json({ error: "Reproduce refuses: the revision z@sha256:1 is retired; the catalog now pins z@sha256:2." }, { status: 409 });
    }
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  try {
    await clickRendered(renderedButton(client.draw(), "Reproduce"));
    assert.match(text(client.draw()), /Reproduce refuses: the revision z@sha256:1 is retired/);
    assert.equal(client.requests.length, 1);
  } finally {
    client.runtime.dispose();
  }
});

/*
 * The Runs tab's own tests (the note and tags PATCH bodies, takes only by default, and reaching takes past the
 * first page) moved with the Runs tab to tests/lab-take-browser.test.mjs (2026-09-28): Runs is the take browser now.
 */
