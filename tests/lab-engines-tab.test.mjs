/**
 * The Engines tab and the queue drawer, mounted: both are reads. Neither may
 * issue anything but a GET, and a failed read is said out loud rather than
 * shown as an empty (and therefore reassuring) page.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

afterEach(() => {
  delete globalThis.localStorage;
});

/** Rendered text with JSX whitespace collapsed, as a reader sees it. */
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

const REPORT = {
  observedAt: "2026-09-26T12:00:00.000Z",
  host: { profileId: "dgx-spark", label: "DGX Spark" },
  memoryPolicy: { id: "studio", label: "studio (--gpu-only)", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: "2026-09-26T12:00:00.000Z" },
  bf16Ltx: { admitted: false, reason: "BF16 LTX OOM-killed ComfyUI under --gpu-only on 2026-09-14 and 2026-09-26; restart ComfyUI under d0 (measured) or d1 (unmeasured) to run it." },
  switch: { probe: { ok: false, loadState: null, activeState: null, output: "Failed to connect to bus" }, available: false, setBy: "hand", hold: null, recent: [] },
  policies: [
    { id: "studio", label: "studio (--gpu-only)", bf16Ltx: "refused", note: "n", current: true },
    { id: "d0", label: "d0", bf16Ltx: "admitted", note: "n", current: false },
  ],
  modelListingReadable: true,
  packages: [
    { id: "z-image-turbo", displayName: "Z-Image Turbo", family: "Z-Image", precision: "default", operationalStatus: "sovereign", hosts: null, offeredHere: true, loadsBf16Ltx: false, weights: [], medianWallSeconds: 12, succeededRuns: 3 },
    { id: "qwen-image-edit", displayName: "Qwen", family: "Qwen-Image-Edit", precision: "FP8", operationalStatus: "sovereign", hosts: ["rtx5090"], offeredHere: false, hostPolicyReason: "fixture scope", offHostReason: "Disabled here by the owner although weights are installed", loadsBf16Ltx: false, weights: [{ role: "diffusion-model", locator: "diffusion_models/q.safetensors", byteLength: 1, installed: false }], medianWallSeconds: null, succeededRuns: 0 },
  ],
  modelsTsv: [],
};

async function mount(component, clientModule, handler) {
  const requests = [];
  const restore = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET" });
    return handler(String(url));
  };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [clientModule, "@/components/rnd/lab/package-memory-table"] });
  const module = await runtime.load(clientModule);
  const draw = () => runtime.render(module[component], {});
  return { runtime, draw, requests, restore: () => { globalThis.fetch = restore; runtime.dispose(); } };
}

test("Engines reads the report on arrival and again on request, and filters to this machine without a request", async () => {
  const client = await mount("LabEnginesTab", "@/components/rnd/lab/engines-tab", (url) => {
    assert.equal(url, "/api/lab/engines");
    return Response.json(REPORT);
  });
  try {
    client.draw();
    await client.runtime.flushEffects();
    let tree = client.draw();
    assert.match(text(tree), /OOM-killed ComfyUI under --gpu-only/);
    assert.match(text(tree), /1 permitted by host policy/);
    assert.ok(renderedButton(tree, "Read memory observations"), "each package exposes its explicit historical read");
    await clickRendered(renderedButton(tree, "whole catalog"));
    tree = client.draw();
    assert.match(text(tree), /2 in the catalog/);
    assert.match(text(tree), /not listed diffusion_models\/q\.safetensors/);
    assert.match(text(tree), /Disabled here by the owner although weights are installed/);
    assert.match(text(tree), /host policy excludes this machine/);
    assert.doesNotMatch(text(tree), /runs here|every machine/);
    assert.equal(client.requests.length, 1, "the filter is over the loaded report");
    await clickRendered(renderedButton(client.draw(), "Read again"));
    assert.equal(client.requests.length, 2);
    assert.ok(client.requests.every((request) => request.method === "GET"));
  } finally {
    client.restore();
  }
});

/*
 * PLAIN WORDS FIRST (2026-11-15). Each family says what it makes, each engine which Lab tool offers it (read from
 * LAB_MODES, so an engine no tool offers says so instead of borrowing a tool's name), its package id stays on the row
 * in the small muted line, and the memory mode and downloads are closed sections whose summary keeps their state.
 */
test("Engines says in plain words what each family makes and which Lab tool offers each engine; ids stay, smaller; the memory mode is a closed section that keeps its state in view", async () => {
  const report = {
    ...REPORT,
    packages: [
      ...REPORT.packages,
      { id: "ltx25-lab-dev-i2v-two-stage", displayName: "R&D Lab · dev", family: "LTX 2.5", precision: "INT8", operationalStatus: "sovereign", hosts: ["dgx-spark"], offeredHere: true, loadsBf16Ltx: false, memoryPolicyRequirement: "dev-ltx-with-distilled-lora", weights: [], medianWallSeconds: null, succeededRuns: 0 },
    ],
    modelsTsv: [{ repo: "r", pathInRepo: "p", sha256: "a".repeat(64), folder: "checkpoints", filename: "m.safetensors", byteLength: 1, group: "ltx", installed: false }],
  };
  const client = await mount("LabEnginesTab", "@/components/rnd/lab/engines-tab", () => Response.json(report));
  try {
    client.draw();
    await client.runtime.flushEffects();
    let tree = client.draw();
    const family = (name) => renderedNodes(tree, (node) => node.props?.["data-engine-family"] === name)[0] ?? null;
    const tools = (id) => text(renderedNodes(tree, (node) => node.props?.["data-engine-tools"] === id)[0]).trim();
    assert.deepEqual(renderedNodes(tree, (node) => node.props?.["data-engine-family"] !== undefined).map((node) => node.props["data-engine-family"]), ["LTX 2.5", "Z-Image"], "video first, then pictures; only what this machine is permitted");
    assert.match(text(family("LTX 2.5")), /Makes video clips: from a start picture, from words alone, or from a clip you already have/);
    assert.match(text(family("Z-Image")), /Makes a picture from words alone/);
    assert.equal(tools("z-image-turbo"), "In the Lab: Image");
    assert.equal(tools("ltx25-lab-dev-i2v-two-stage"), "In the Lab: Image → Video");
    /* The id is kept on the row, in the muted mono line under the plain words. */
    const [id] = renderedNodes(family("Z-Image"), (node) => node.type === "span" && renderedText(node) === "z-image-turbo");
    assert.ok(id && /\bfont-mono\b/.test(id.props.className), "the package id stays, in mono");
    await clickRendered(renderedButton(tree, "whole catalog"));
    tree = client.draw();
    assert.match(text(family("Qwen-Image-Edit")), /Edits a picture from reference pictures/);
    assert.equal(tools("qwen-image-edit"), "No Lab tool offers it.", "an engine no Lab tool offers says so");
    /* The memory mode and the downloads: closed sections whose one-line summaries keep the state in view. */
    const summaries = renderedNodes(tree, (node) => node.type === "summary").map((node) => text(node).trim());
    assert.ok(summaries.some((line) => line.startsWith("Memory mode studio (--gpu-only) · BF16 LTX refused")), summaries.join(" | "));
    assert.ok(summaries.some((line) => line.startsWith("Model downloads 1 hash-pinned file, 1 missing")), summaries.join(" | "));
    const [memory] = renderedNodes(tree, (node) => node.type === "details" && renderedNodes(node, (inner) => inner.type === "summary" && /^Memory mode/.test(text(inner).trim())).length > 0);
    assert.notEqual(memory.props.open, true, "closed until opened");
    assert.match(text(memory), /OOM-killed ComfyUI under --gpu-only/, "and opened, the refusal in its own words, as before");
    assert.ok(client.requests.every((request) => request.method === "GET"));
  } finally {
    client.restore();
  }
});

test("where the guardian would switch ComfyUI to d0, the tab says so instead of the policy's refusal, with the probe and the recent switches", async () => {
  const report = {
    ...REPORT,
    switch: {
      probe: { ok: true, loadState: "loaded", activeState: "active", output: "LoadState=loaded" },
      available: true,
      setBy: "cockpit",
      hold: null,
      recent: [{ id: "s-1", from: "d0", to: "studio", reason: "idle-return", jobId: null, phase: "verified", issuedAt: "2026-09-26T11:59:00.000Z", closedAt: "2026-09-26T11:59:40.000Z", seconds: 40, detail: null, rollback: null }],
    },
  };
  const client = await mount("LabEnginesTab", "@/components/rnd/lab/engines-tab", () => Response.json(report));
  try {
    client.draw();
    await client.runtime.flushEffects();
    const shown = text(client.draw());
    assert.match(shown, /the guardian restarts ComfyUI into d0 for a BF16 Run and back to studio afterwards/);
    assert.doesNotMatch(shown, /OOM-killed ComfyUI under --gpu-only on 2026-09-14/, "the refusal is not shown where the switch is available");
    assert.match(shown, /LoadState=loaded ActiveState=active/);
    assert.match(shown, /d0 → studio · idle-return · verified · 40 s/);
    assert.ok(client.requests.every((request) => request.method === "GET"), "reading the switch restarts nothing");
  } finally {
    client.restore();
  }
});

test("the dev (guided) packages carry a needs-d0 chip, and the dev requirement line reads the report: its own refusal, or the switch", async () => {
  const devRefusal = "LTX 2.5 dev (guided) with the distilled LoRA has not been measured under --gpu-only; it runs only under d0.";
  const report = {
    ...REPORT,
    requirements: [
      { id: "bf16-ltx-transformer", label: "BF16 LTX", admitted: false, reason: REPORT.bf16Ltx.reason },
      { id: "dev-ltx-with-distilled-lora", label: "LTX 2.5 dev (guided)", admitted: false, reason: devRefusal },
    ],
    policies: REPORT.policies.map((row) => ({ ...row, devLtx: row.id === "studio" ? "refused" : "admitted-unmeasured" })),
    packages: [
      ...REPORT.packages,
      { id: "ltx25-lab-dev-i2v-two-stage", displayName: "R&D Lab · dev", family: "LTX 2.5", precision: "INT8", operationalStatus: "sovereign", hosts: ["dgx-spark"], offeredHere: true, loadsBf16Ltx: false, memoryPolicyRequirement: "dev-ltx-with-distilled-lora", weights: [], medianWallSeconds: null, succeededRuns: 0 },
    ],
  };
  const client = await mount("LabEnginesTab", "@/components/rnd/lab/engines-tab", () => Response.json(report));
  try {
    client.draw();
    await client.runtime.flushEffects();
    let shown = text(client.draw());
    assert.match(shown, /needs d0 \(dev\)/, "the chip");
    assert.equal(shown.match(/needs d0 \(dev\)/g).length, 1, "on the dev package only");
    assert.ok(shown.includes(`LTX 2.5 dev (guided): ${devRefusal}`), "the row's own refusal, where no switch is available");
    assert.match(shown, /dev \(guided\): refused/);
    report.switch = { ...report.switch, probe: { ok: true, loadState: "loaded", activeState: "active", output: "LoadState=loaded" }, available: true };
    await clickRendered(renderedButton(client.draw(), "Read again"));
    shown = text(client.draw());
    assert.match(shown, /LTX 2\.5 dev \(guided\): the guardian restarts ComfyUI into d0 for a dev Run and back to studio afterwards; measurements belong to the recorded Run/);
  } finally {
    client.restore();
  }
});

test("a failed engines read is said, not shown as an empty machine", async () => {
  const client = await mount("LabEnginesTab", "@/components/rnd/lab/engines-tab", () => new Response("down", { status: 502 }));
  try {
    client.draw();
    await client.runtime.flushEffects();
    assert.match(text(client.draw()), /answered 502/);
  } finally {
    client.restore();
  }
});

test("the queue drawer reads GET /api/queue, opens on request and separates Lab, production and CPU rows", async () => {
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem() {} }, configurable: true, writable: true });
  const client = await mount("LabQueueDrawer", "@/components/rnd/lab/queue-drawer", (url) => {
    if (url === "/api/lab/chains?running=1") {
      return Response.json({ chains: [{ chainId: "c1", label: "Upscale 4K · master only", step: "master", stalled: false, windowsDone: 0, windows: [] }] });
    }
    assert.equal(url, "/api/queue");
    return Response.json({
      comfyReachable: true,
      items: [
        { jobId: "l1", kind: "workflow package", status: "running", jobClass: "gpu", resourceType: "lab-run", shotLabel: "lab-run · l1" },
        { jobId: "p1", kind: "planning pass", status: "queued", jobClass: "cpu", shotLabel: "Film · board" },
      ],
    });
  });
  try {
    client.draw();
    await client.runtime.flushEffects();
    let tree = client.draw();
    assert.match(text(tree), /GPU busy: 1 running, 0 waiting · 1 Lab run · 1 planning pass \(CPU, not the card\) · 1 Lab chain running \(do not sync\)/);
    assert.equal(renderedNodes(tree, (node) => node.type === "li").length, 0, "rows stay closed until asked for");
    const [toggle] = renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false);
    await clickRendered(toggle);
    tree = client.draw();
    assert.equal(renderedNodes(tree, (node) => node.type === "li").length, 3, "two queue rows and the running chain, which has no queue row while it masters");
    assert.ok(client.requests.every((request) => request.method === "GET" && ["/api/queue", "/api/lab/chains?running=1"].includes(request.url)));
  } finally {
    client.restore();
  }
});

test("on Compare the queue is a chip whose rows open over the page: it starts closed whatever was remembered, and Esc or a press outside closes it", async () => {
  const writes = [];
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => "1", setItem: (key, value) => writes.push([key, value]) }, configurable: true, writable: true });
  const listeners = new Map();
  const had = globalThis.window;
  globalThis.window = {
    addEventListener: (type, listener) => { listeners.set(type, listener); },
    removeEventListener: (type) => { listeners.delete(type); },
  };
  const restore = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url) === "/api/queue" ? Response.json({ comfyReachable: true, items: [] }) : Response.json({ chains: [] }));
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/queue-drawer"] });
  try {
    const { LabQueueDrawer } = await runtime.load("@/components/rnd/lab/queue-drawer");
    const draw = () => runtime.render(LabQueueDrawer, { compact: true });
    draw();
    await runtime.flushEffects();
    let tree = draw();
    const rows = (tree) => renderedNodes(tree, (node) => node.props?.["data-lab-queue-rows"] !== undefined);
    assert.equal(rows(tree).length, 0, "remembered open elsewhere, the chip still arrives closed: its rows would cover the takes");
    assert.match(text(tree), /GPU idle/, "the one line is always there");
    const [toggle] = renderedNodes(tree, (node) => node.type === "button" && node.props["aria-expanded"] === false);
    await clickRendered(toggle);
    tree = draw();
    const [open] = rows(tree);
    assert.ok(open, "pressed, the rows open");
    assert.match(open.props.className, /\babsolute\b/, "over the page, so the stage under them does not move");
    assert.match(open.props.className, /\bright-0\b/, "right-aligned under the chip, which keeps to the row's right end");
    assert.match(open.props.className, /w-\[min\(36rem,100%\)\]/, "and never wider than the row (right-aligned to the chip alone, they ran off the left edge at 960 px)");
    const [chip] = renderedNodes(tree, (node) => node.props?.["data-lab-queue"] === "chip");
    assert.match(chip.props.className, /\bml-auto\b/, "the chip keeps to the row's right end when it wraps");
    assert.doesNotMatch(chip.props.className, /\brelative\b/, "and is not itself the rows' anchor: the tab row is");
    assert.deepEqual(writes, [], "and the chip's state is not what the full drawer remembers");
    await runtime.flushEffects();
    assert.ok(listeners.has("keydown") && listeners.has("pointerdown"));
    listeners.get("keydown")({ key: "Escape" });
    assert.equal(rows(draw()).length, 0, "Esc closes them");
    await runtime.flushEffects();
    assert.equal(listeners.size, 0, "and nothing is listened for while they are closed");

    await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && node.props["aria-expanded"] === false)[0]);
    draw();
    await runtime.flushEffects();
    const [section] = renderedNodes(draw(), (node) => node.props?.["data-lab-queue"] === "chip");
    const inside = {};
    section.props.ref.current = { contains: (target) => target === inside };
    listeners.get("pointerdown")({ target: inside });
    assert.equal(rows(draw()).length, 1, "a press inside the chip leaves it open");
    listeners.get("pointerdown")({ target: {} });
    assert.equal(rows(draw()).length, 0, "a press anywhere else closes it");
  } finally {
    runtime.dispose();
    globalThis.fetch = restore;
    if (had === undefined) delete globalThis.window;
    else globalThis.window = had;
  }
});
