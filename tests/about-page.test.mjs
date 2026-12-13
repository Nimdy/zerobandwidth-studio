/**
 * THE ABOUT PAGE (app/about/page.tsx, components/about/*, lib/about/*; owner, 2026-11-16: thank people for downloading
 * and playing with the studio, say why it exists, link zerobandwidth.com and the owner's GitHub, and give LTX-2.5 and
 * ComfyUI, and everyone else the studio stands on, as much credit as we can; then its final polish, "make it just
 * cutting edge ... a flex page").
 *
 * What is held, from the rendered page:
 *   1. it thanks the reader and links the owner's site and GitHub, each opening safely in a new tab;
 *   2. LTX-2.5 and ComfyUI are credited first, at the addresses the owner gave;
 *   3. every credit is a distinct project with an https link that opens safely in a new tab;
 *   4. every link into the app lands on a page this app actually has (a missing route or Lab tab fails here);
 *   5. the hero is made of the studio's own work (its stills on the wall, its latest take on the monitor), and a fresh
 *      install with no projects still has a hero: blank film, a monitor waiting for the first take, and the door;
 *   6. the numbers are counts of what the projects hold, and a store that cannot be read is said, never shown as zero;
 *   7. the machine is read once, by GET, from the routes the header already reads;
 *   8. the eight steps follow the workspace's own path, each naming what goes in, what does the work and what comes out;
 *   9. the receipt lines are read off a real receipt through the Glass Box route, and an unreadable one is said;
 *  10. the licence block claims only the licence this copy declares (package.json) and NOTICE's own copyright line,
 *      links its source only from ZB_SOURCE_URL, and offers contact channels with no email address.
 * The Tools menu offering the page is held with the rest of the menu in tests/producer-navigation.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { labTabFromQuery } from "@/lib/lab/lab-tabs";
import { viewUrl } from "@/lib/api-client";
import { FILM_PATH } from "@/lib/director/film-next-step";
import { ABOUT_STEPS } from "@/lib/about/about-pipeline";
import { aboutReceiptExcerpt } from "@/lib/about/about-receipt";
import { aboutModelFiles, aboutStudioSnapshot, EMPTY_ABOUT_STUDIO, UNAVAILABLE_ABOUT_STUDIO } from "@/lib/about/about-studio-data";
import { AGPL_3_0_TEXT_URL, studioLicenceNotice, studioSource, UNDECLARED_STUDIO_LICENCE } from "@/lib/about/studio-licence";
import { readStudioLicenceNotice } from "@/lib/about/studio-licence-server";

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const ABOUT_MODULES = [
  "@/components/about/about-studio",
  "@/components/about/about-wall",
  "@/components/about/about-numbers",
  "@/components/about/about-pipeline",
  "@/components/about/about-receipt",
  "@/components/about/about-licence",
  "@/components/about/use-about-motion",
];

async function page(studio, options = {}) {
  const runtime = await componentRuntime({ clientModules: ABOUT_MODULES, ...options });
  const { AboutStudio } = await runtime.load("@/components/about/about-studio");
  const props = studio === undefined ? {} : { studio };
  return { runtime, AboutStudio, props, tree: runtime.render(AboutStudio, props) };
}
const anchors = (tree) => renderedNodes(tree, (node) => node.type === "a");
const external = (link) => link.props.target === "_blank" && link.props.rel === "noopener noreferrer";

/** The app page a pathname lands on, dynamic segments ([projectId], [runId]) included. */
function pageFor(pathname) {
  let dir = "app";
  for (const segment of pathname.split("/").filter(Boolean)) {
    if (existsSync(path.join(dir, segment))) { dir = path.join(dir, segment); continue; }
    const dynamic = readdirSync(dir, { withFileTypes: true }).find((entry) => entry.isDirectory() && /^\[[^.\]]+\]$/.test(entry.name));
    if (!dynamic) return null;
    dir = path.join(dir, dynamic.name);
  }
  return existsSync(path.join(dir, "page.tsx")) ? path.join(dir, "page.tsx") : null;
}

/* A studio with work in it: a film whose four shots have stills and clips (the second the most recent), its final cut,
   and a music video with one still and no clip. */
const LATER = "2026-11-14T05:54:34.128Z";
const EARLIER = "2026-11-11T14:58:28.569Z";
function studioProjects() {
  const film = mkProject([1, 2, 3, 4].map((n) => ({
    ...mkShot({ id: `film-${n}`, index: n - 1, label: `${n} Take`, keyframe: ref(`still-${n}.png`, "stills"), clip: ref(`clip-${n}.mp4`, "video"), clipRunId: `run-${n}`, durationSeconds: 5, status: "completed" }),
    updatedAt: n === 2 ? LATER : EARLIER,
  })), { id: "film", name: "Deep Core", kind: "visual", updatedAt: LATER, finalCut: { ref: ref("cut.mp4", "video"), createdAt: LATER, enhanced: false, clipCount: 4, timeline: [] } });
  const song = mkProject([{ ...mkShot({ id: "song-1", label: "Verse", keyframe: ref("song-still.png", "stills"), durationSeconds: 8 }), updatedAt: EARLIER }],
    { id: "song", name: "A/B", kind: "music-video", updatedAt: EARLIER });
  return [film, song];
}

test("About thanks the reader and links the owner's site and GitHub, opening safely in a new tab", async () => {
  const { runtime, tree } = await page();
  try {
    assert.match(text(tree), /Thank you for downloading ZeroBandwidth Studio/);
    assert.match(text(tree), /One platform\. Multiple creative worlds\. Fully local\./);
    assert.match(text(tree), /no black boxes/i);
    for (const href of ["https://zerobandwidth.com", "https://github.com/Nimdy"]) {
      const links = anchors(tree).filter((link) => link.props.href === href);
      assert.ok(links.length >= 1, `no link to ${href}`);
      for (const link of links) assert.ok(external(link), `${href} must open in a new tab with noopener`);
    }
  } finally { runtime.dispose(); }
});

test("About credits LTX-2.5 and ComfyUI first, at the addresses the owner gave", async () => {
  const { runtime, tree } = await page(aboutStudioSnapshot(studioProjects()));
  try {
    const credited = renderedNodes(tree, (node) => node.props?.["data-about-credit"] !== undefined);
    assert.deepEqual(credited.slice(0, 2).map((node) => [node.props["data-about-credit"], node.props.href]), [
      ["LTX-2.5", "https://ltx.io/model/ltx-2-5"],
      ["ComfyUI", "https://github.com/Comfy-Org/ComfyUI"],
    ]);
    assert.match(text(credited[0]), /Lightricks/);
    assert.match(text(credited[1]), /Comfy Org/);
  } finally { runtime.dispose(); }
});

test("every credit is a distinct project with an https link that opens safely in a new tab", async () => {
  const { runtime, tree } = await page();
  try {
    const credited = renderedNodes(tree, (node) => node.props?.["data-about-credit"] !== undefined);
    assert.ok(credited.length >= 20, `only ${credited.length} credits rendered`);
    const names = credited.map((node) => node.props["data-about-credit"]);
    assert.equal(new Set(names).size, names.length, "a project is credited twice");
    for (const node of credited) {
      assert.equal(node.type, "a");
      assert.match(node.props.href, /^https:\/\/[^\s]+$/, node.props["data-about-credit"]);
      assert.ok(external(node), `${node.props["data-about-credit"]} must open in a new tab with noopener`);
    }
  } finally { runtime.dispose(); }
});

test("every link into the app lands on a page this app has, with work in the studio and without", async () => {
  for (const studio of [undefined, aboutStudioSnapshot(studioProjects())]) {
    const { runtime, tree } = await page(studio);
    try {
      const inside = anchors(tree).filter((link) => link.props.href?.startsWith("/"));
      assert.ok(inside.length >= 5, "the look-inside links are missing");
      for (const link of inside) {
        const url = new URL(link.props.href, "http://studio.local");
        assert.ok(pageFor(url.pathname), `${link.props.href} has no page in app/`);
        const tab = url.searchParams.get("tab");
        if (tab !== null) assert.ok(labTabFromQuery(tab), `${link.props.href} names no Lab tab`);
        assert.notEqual(link.props.target, "_blank", `${link.props.href} is a page of this app; it opens in place`);
      }
      /* The in-page jump to the steps lands on the steps. */
      const jump = anchors(tree).find((link) => link.props.href === "#about-how");
      assert.ok(jump, "the hero offers the way to how it works");
      assert.equal(renderedNodes(tree, (node) => node.props?.id === "about-how").length, 1);
    } finally { runtime.dispose(); }
  }
});

test("the hero is made of the studio's own work: its stills on the wall and its latest take on the monitor", async () => {
  const studio = aboutStudioSnapshot(studioProjects());
  assert.equal(studio.latestTake?.projectId, "film");
  assert.equal(studio.latestTake?.shotLabel, "2 Take", "the monitor plays the most recently touched shot's take");
  assert.deepEqual(studio.frames.slice(0, 2).map((frame) => frame.ref.filename), ["still-2.png", "still-1.png"]);
  assert.equal(studio.frames.length, 5, "every still once, the most recent first");
  const { runtime, tree } = await page(studio);
  try {
    const wall = renderedNodes(tree, (node) => node.props?.["data-about-wall"] !== undefined)[0];
    assert.equal(wall.props["data-about-wall"], "stills");
    assert.equal(wall.props["aria-hidden"], "true", "the wall is decoration");
    const shown = new Set(renderedNodes(wall, (node) => node.type === "img").map((img) => img.props.src));
    for (const frame of studio.frames) assert.ok(shown.has(viewUrl(frame.ref, { width: 640 })), `${frame.ref.filename} is not on the wall`);
    const monitor = renderedNodes(tree, (node) => node.props?.["data-about-monitor"] !== undefined)[0];
    assert.equal(monitor.props["data-about-monitor"], "take");
    assert.match(text(monitor), /Latest take/);
    assert.match(text(monitor), /Deep Core/);
    /* Before the browser has said it allows motion, the take's still stands in: nothing autoplays from the server. */
    assert.equal(renderedNodes(monitor, (node) => node.type === "video").length, 0);
    assert.ok(renderedNodes(monitor, (node) => node.type === "img" && node.props.src === viewUrl(ref("still-2.png", "stills"), { width: 1280 })).length === 1);
    assert.ok(anchors(monitor).some((link) => link.props.href === "/projects/film"), "the monitor opens the piece");
    assert.match(text(tree), /Behind this page: 5 stills from your own projects/);
  } finally { runtime.dispose(); }
});

test("a fresh studio still has a hero: blank film, a monitor waiting for the first take, and the door", async () => {
  assert.equal(aboutStudioSnapshot([]), EMPTY_ABOUT_STUDIO);
  const { runtime, tree } = await page();
  try {
    const wall = renderedNodes(tree, (node) => node.props?.["data-about-wall"] !== undefined)[0];
    assert.equal(wall.props["data-about-wall"], "blank");
    assert.equal(renderedNodes(wall, (node) => node.type === "img").length, 0, "no picture is invented for an empty studio");
    assert.match(text(wall), /Frame 01/);
    const monitor = renderedNodes(tree, (node) => node.props?.["data-about-monitor"] !== undefined)[0];
    assert.equal(monitor.props["data-about-monitor"], "signal");
    assert.ok(anchors(monitor).some((link) => link.props.href === "/projects/new"));
    assert.match(text(tree), /A fresh studio\. Every number here counts your own work/);
    const receipt = renderedNodes(tree, (node) => node.props?.["data-about-receipt"] !== undefined)[0];
    assert.equal(receipt.props["data-about-receipt"], "none");
    assert.ok(anchors(receipt).some((link) => link.props.href === "/runs"));
  } finally { runtime.dispose(); }
});

test("the numbers are counts of what the projects hold, and an unreadable store is said, never shown as zero", async () => {
  const studio = aboutStudioSnapshot(studioProjects());
  assert.deepEqual(studio.totals, { projects: 2, films: 1, musicVideos: 1, shots: 5, stills: 5, clips: 4, finalCuts: 1, footageSeconds: 20, drawnPanels: 0 });
  {
    const { runtime, tree } = await page(studio);
    try {
      const stat = (label) => text(renderedNodes(tree, (node) => node.props?.["data-about-stat"] === label)[0]);
      assert.match(stat("Projects"), /\b2\b.*1 film · 1 music video/);
      assert.match(stat("Stills"), /\b5\b.*across 5 shots/);
      assert.match(stat("Clips"), /\b4\b/);
      assert.match(stat("Final cuts"), /\b1\b/);
      assert.match(stat("Footage"), /0:20/);
    } finally { runtime.dispose(); }
  }
  {
    const { runtime, tree } = await page(UNAVAILABLE_ABOUT_STUDIO);
    try {
      assert.match(text(tree), /The projects could not be read just now/);
      assert.doesNotMatch(text(tree), /A fresh studio/);
      const projects = text(renderedNodes(tree, (node) => node.props?.["data-about-stat"] === "Projects")[0]);
      assert.match(projects, /—/);
      assert.doesNotMatch(projects, /\b0\b/);
      assert.match(text(tree), /could not be read just now/);
    } finally { runtime.dispose(); }
  }
});

test("the machine is read once, by GET, from the routes the header reads", async (t) => {
  const asked = [];
  const answers = {
    "/api/health": { online: true, url: "http://127.0.0.1:8188", hostLabel: "DGX Spark", profileId: "dgx-spark" },
    "/api/gpu": { available: true, name: "NVIDIA GB10", memTotalMB: 124608.17, memoryKind: "unified" },
    "/api/models": { online: true, models: { diffusion_models: ["a.safetensors", "b.safetensors"], loras: ["l1.safetensors", "l2.safetensors", "l3.safetensors"], custom_nodes: ["node.py", "pack/weights.safetensors"], configs: ["c.yaml"], vae: ["v.safetensors", "notes.txt"] } },
  };
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    asked.push([String(url), init.method ?? "GET"]);
    const body = answers[String(url)];
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response("{}", { status: 404 });
  });
  const { runtime, AboutStudio, props } = await page(undefined, { mountEffects: true });
  try {
    await runtime.flushEffects();
    const tree = runtime.render(AboutStudio, props);
    await runtime.flushEffects();
    assert.deepEqual(asked.map(([url]) => url).sort(), ["/api/gpu", "/api/health", "/api/models"]);
    assert.ok(asked.every(([, method]) => method === "GET"));
    assert.match(text(tree), /Fully local on DGX Spark · NVIDIA GB10/);
    const machine = text(renderedNodes(tree, (node) => node.props?.["data-about-stat"] === "Machine")[0]);
    assert.match(machine, /DGX Spark/);
    assert.match(machine, /NVIDIA GB10 · 122 GB unified memory/);
    assert.match(machine, /ComfyUI online/);
    /* Weights outside node code and configs: two diffusion models, three LoRAs and one VAE. */
    const models = text(renderedNodes(tree, (node) => node.props?.["data-about-stat"] === "Models")[0]);
    assert.match(models, /\b6\b/);
    assert.match(models, /3 LoRAs among them/);
  } finally { runtime.dispose(); }
});

test("model files are weights ComfyUI can see, never the node code it lists beside them", () => {
  assert.deepEqual(aboutModelFiles({ custom_nodes: ["a.py", "b/model.safetensors"], configs: ["x.yaml"], kjnodes_fonts: ["f.ttf"], loras: ["one.safetensors", "readme.md"], text_encoders: ["gemma.gguf"] }), { total: 2, loras: 1 });
  assert.deepEqual(aboutModelFiles(null), { total: 0, loras: 0 });
});

test("the eight steps follow the workspace's own path, each naming what goes in, what does the work and what comes out", async () => {
  assert.deepEqual(ABOUT_STEPS.slice(1).map((step) => step.step), FILM_PATH.map((row) => row.name), "the steps after the idea are the workspace's seven, in its words");
  const { runtime, AboutStudio, props, tree } = await page(aboutStudioSnapshot(studioProjects()));
  try {
    const rows = renderedNodes(tree, (node) => node.props?.["data-about-step"] !== undefined);
    assert.deepEqual(rows.map((row) => row.props["data-about-step"]), ABOUT_STEPS.map((step) => step.id));
    for (const [at, step] of ABOUT_STEPS.entries()) {
      const words = text(rows[at]);
      for (const part of [step.step, step.what, step.takes, step.model, step.makes]) assert.ok(words.includes(part), `${step.id} does not say ${part}`);
    }
    assert.match(text(rows[ABOUT_STEPS.findIndex((step) => step.id === "stills")]), /5 stills in this studio/);
    assert.match(text(rows[ABOUT_STEPS.findIndex((step) => step.id === "motion")]), /4 clips · 0:20 of footage in this studio/);
    /* Pressing a step shows it in the panel beside the list. */
    const panel = () => renderedNodes(runtime.render(AboutStudio, props), (node) => node.props?.["data-about-panel"] !== undefined)[0].props["data-about-panel"];
    assert.equal(panel(), "idea");
    await clickRendered(renderedButton(tree, "07 Motion The frame comes alive."));
    assert.equal(panel(), "motion");
  } finally { runtime.dispose(); }
});

/* A receipt shaped as GET /api/receipts/<runId> returns one: the two-stage LTX graph, cut down. */
function receipt(overrides = {}) {
  const graph = {
    "1002": { class_type: "UNETLoader", inputs: { unet_name: "ltx-2.5-transformer.safetensors", weight_dtype: "default" } },
    "1005": { class_type: "CLIPLoader", inputs: { clip_name: "gemma-encoder.safetensors", type: "ltxv" } },
    "1006": { class_type: "LTXVConditioning", inputs: { positive: ["1007", 0], negative: ["1008", 0], frame_rate: ["1014", 0] } },
    "1007": { class_type: "CLIPTextEncode", inputs: { text: "She walks  toward the light.", clip: ["1005", 0] } },
    "1008": { class_type: "CLIPTextEncode", inputs: { text: "text, watermark", clip: ["1005", 0] } },
    "1014": { class_type: "PrimitiveFloat", inputs: { value: 24 } },
    "1022": { class_type: "CFGGuider", inputs: { cfg: 1, model: ["1002", 0], positive: ["1006", 0], negative: ["1006", 1] } },
    "1024": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler_ancestral" } },
    "1025": { class_type: "RandomNoise", inputs: { noise_seed: 1426690223 } },
    "1104": { class_type: "LatentUpscaleModelLoader", inputs: { model_name: "upscaler-x2.safetensors" } },
    "1109": { class_type: "RandomNoise", inputs: { noise_seed: 42 } },
  };
  const event = (payload) => ({ latestEvent: { payload } });
  return {
    status: "available",
    runId: "run-2",
    run: { id: "run-2", kind: "render-stage", stage: "clip", status: "succeeded", startedAt: "2026-11-14T05:51:10.861Z", finishedAt: "2026-11-14T05:54:34.239Z" },
    links: {
      "workflow-package": event({ packageId: "ltx25-i2v" }),
      "executed-graph": event({ graph, graphSha256: "f".repeat(64) }),
      "input-artifact": event({ mediaKind: "image", sha256: "a".repeat(64), byteLength: 1000 }),
      "output-artifact": event({ mediaKind: "video", sha256: "b".repeat(64), byteLength: 14_890_000 }),
    },
    ...overrides,
  };
}

test("the receipt lines are read off the receipt: the graph, its seeds, its model files, the words and the time", () => {
  const excerpt = aboutReceiptExcerpt(receipt());
  assert.equal(excerpt.nodes, 11);
  assert.equal(excerpt.kinds, 9);
  assert.deepEqual(excerpt.seeds, [1426690223, 42]);
  assert.deepEqual(excerpt.models, ["ltx-2.5-transformer.safetensors", "gemma-encoder.safetensors", "upscaler-x2.safetensors"], "a sampler's name is not a model file");
  assert.equal(excerpt.words, "She walks toward the light.", "the positive words, through the conditioning node, never the negative");
  assert.equal(excerpt.seconds, 203);
  assert.equal(excerpt.packageId, "ltx25-i2v");
  assert.deepEqual(excerpt.output, { mediaKind: "video", bytes: 14_890_000, sha256: "b".repeat(64) });
  assert.equal(aboutReceiptExcerpt(receipt({ status: "unavailable" })), null, "an unavailable receipt has no lines");
  assert.equal(aboutReceiptExcerpt(receipt({ links: {} })), null, "a receipt with no graph has no lines");
  assert.equal(aboutReceiptExcerpt(null), null);
});

test("the receipt is the finished take's, read through the Glass Box route, and an unreadable one is said", async (t) => {
  const studio = aboutStudioSnapshot(studioProjects());
  assert.equal(studio.receiptTake?.runId, "run-2", "the most recent take whose Run is known");
  for (const readable of [true, false]) {
    const asked = [];
    t.mock.method(globalThis, "fetch", async (url) => {
      asked.push(String(url));
      if (String(url) === "/api/receipts/run-2") return readable ? new Response(JSON.stringify(receipt()), { status: 200 }) : new Response("{}", { status: 404 });
      return new Response("{}", { status: 404 });
    });
    const { runtime, AboutStudio, props } = await page(studio, { mountEffects: true });
    try {
      await runtime.flushEffects();
      const tree = runtime.render(AboutStudio, props);
      assert.ok(asked.includes("/api/receipts/run-2"));
      const panel = renderedNodes(tree, (node) => node.props?.["data-about-receipt"] !== undefined)[0];
      if (readable) {
        assert.equal(panel.props["data-about-receipt"], "read");
        assert.match(text(panel), /11 nodes · 9 node types/);
        assert.match(text(panel), /1426690223 · 42/);
        assert.match(text(panel), /She walks toward the light\./);
        assert.match(text(panel), /3 min 23 s/);
        assert.ok(anchors(panel).some((link) => link.props.href === "/runs/run-2"), "the full receipt is one link away");
      } else {
        assert.equal(panel.props["data-about-receipt"], "unreadable");
        assert.match(text(panel), /could not be read just now/);
        assert.doesNotMatch(text(panel), /nodes ·/, "no line is shown that was not read");
        assert.ok(anchors(panel).some((link) => link.props.href === "/runs"));
      }
    } finally { runtime.dispose(); t.mock.restoreAll(); }
  }
});

/*
 * 10. THE LICENCE BLOCK (2026-11-23). The page said "open source under the GNU AGPL-3.0" while the repository carried no
 * licence; the AGPL-3.0-only LICENSE waits in PR #118 on an owner decision. The block now claims what the copy declares:
 * package.json's licence, NOTICE's copyright line verbatim, a source link only from ZB_SOURCE_URL, and contact channels
 * with no email address. These fixtures are invented; no test reads this repository's own licence files.
 */
const licenceBlock = (tree) => renderedNodes(tree, (node) => node.props?.["data-about-licence"] !== undefined)[0];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EXAMPLE_REPOSITORY = "https://github.com/example-owner/example-studio";

test("the licence block claims no licence this copy does not declare, and says so", async () => {
  const { runtime, AboutStudio } = await page();
  try {
    const undeclared = studioLicenceNotice({ packageJson: { name: "ai-video", private: true }, noticeText: "Copyright (C) 2026 Example Holder\n", sourceUrl: undefined });
    for (const props of [{}, { licence: UNDECLARED_STUDIO_LICENCE }, { licence: undeclared }]) {
      const tree = runtime.render(AboutStudio, props);
      const block = licenceBlock(tree);
      assert.equal(block.props["data-about-licence"], "undeclared");
      assert.match(text(block), /does not declare a licence yet, so this page claims none/);
      assert.doesNotMatch(text(tree), /AGPL|Affero|open source under/i, "no licence is claimed anywhere on the page");
      assert.doesNotMatch(text(block), /Copyright|commercial licence/i, "a copyright line and a commercial offer belong to a declared licence");
      assert.ok(!anchors(block).some((link) => link.props.href === AGPL_3_0_TEXT_URL));
      assert.match(text(block), /Security problems are reported privately/, "the security channel does not wait for a licence");
    }
  } finally { runtime.dispose(); }
});

test("a declared AGPL-3.0-only licence is shown with its copyright line, no warranty, the licence text and a source link", async () => {
  const notice = studioLicenceNotice({
    packageJson: { name: "ai-video", license: "AGPL-3.0-only" },
    noticeText: "ZeroBandwidth Studio\n\nCopyright (C) 2026 Example Holder\nCopyright (C) 2025 Someone Else\n",
    sourceUrl: EXAMPLE_REPOSITORY,
  });
  const { runtime, AboutStudio } = await page();
  try {
    const block = licenceBlock(runtime.render(AboutStudio, { licence: notice }));
    assert.equal(block.props["data-about-licence"], "AGPL-3.0-only");
    assert.match(text(block), /GNU Affero General Public License, version 3 only \(AGPL-3\.0-only\)/);
    assert.match(text(block), /no warranty/);
    /* The AGPL covers the original code only (NOTICE, LICENSING.md): the LTX-licensed graphs in the same source are
       source-available, so the page must neither call the whole studio free software nor leave the rest unnamed. */
    assert.match(text(block), /ZeroBandwidth Studio's original code is free software/, "the claim is scoped to the original code");
    assert.doesNotMatch(text(block), /ZeroBandwidth Studio is free software/, "the whole studio is not claimed as AGPL");
    assert.match(text(block), /Parts of its source keep their own licences, some of them source-available rather than open source/);
    const copyright = renderedNodes(block, (node) => node.props?.["data-about-copyright"] !== undefined);
    assert.deepEqual(copyright.map(text), ["Copyright (C) 2026 Example Holder"], "NOTICE's first copyright line, verbatim");
    const hrefs = anchors(block).map((link) => link.props.href);
    assert.deepEqual(hrefs, [
      EXAMPLE_REPOSITORY,
      AGPL_3_0_TEXT_URL,
      `${EXAMPLE_REPOSITORY}/issues/new?template=commercial-licence.yml`,
      `${EXAMPLE_REPOSITORY}/issues/new?template=trademark-use.yml`,
      `${EXAMPLE_REPOSITORY}/security/advisories/new`,
    ]);
    for (const link of anchors(block)) assert.ok(external(link), `${link.props.href} must open in a new tab with noopener`);
    assert.doesNotMatch(text(block), EMAIL, "no email address is offered");
    assert.ok(!hrefs.some((href) => href.startsWith("mailto:")));
  } finally { runtime.dispose(); }
});

test("the source link comes only from ZB_SOURCE_URL: unset says how to set it, a bad value links nothing, no address is invented", async () => {
  assert.deepEqual(studioSource(undefined), { kind: "unset" });
  assert.deepEqual(studioSource("   "), { kind: "unset" });
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://example.org/src", "not a url", "https://user:secret@example.org/src"]) {
    assert.deepEqual(studioSource(bad), { kind: "invalid" }, bad);
  }
  const plain = studioSource("https://example.org/releases/studio-src.tar.gz");
  assert.equal(plain.kind, "url");
  assert.equal(plain.github, null, "only a GitHub repository yields issue and advisory links");
  assert.equal(studioSource("https://github.com/example-owner").github, null, "an owner page is not a repository");
  assert.equal(studioSource(`${EXAMPLE_REPOSITORY}.git`).github.repository, EXAMPLE_REPOSITORY);
  assert.equal(studioSource(`${EXAMPLE_REPOSITORY}/tree/release`).github.securityReport, `${EXAMPLE_REPOSITORY}/security/advisories/new`);

  const { runtime, AboutStudio } = await page();
  try {
    const declared = { packageJson: { license: "AGPL-3.0-only" }, noticeText: null };
    for (const [sourceUrl, kind] of [[undefined, "unset"], ["javascript:alert(1)", "invalid"], ["https://example.org/releases/studio-src.tar.gz", "url"]]) {
      const block = licenceBlock(runtime.render(AboutStudio, { licence: studioLicenceNotice({ ...declared, sourceUrl }) }));
      const source = renderedNodes(block, (node) => node.props?.["data-about-source"] !== undefined)[0];
      assert.equal(source.props["data-about-source"], kind, String(sourceUrl));
      const hrefs = anchors(block).map((link) => link.props.href);
      assert.deepEqual(hrefs, kind === "url" ? [sourceUrl, AGPL_3_0_TEXT_URL] : [AGPL_3_0_TEXT_URL], `${sourceUrl}: the only links are the configured source and the licence text`);
      if (kind === "unset") assert.match(text(source), /by setting ZB_SOURCE_URL/);
      if (kind === "invalid") assert.match(text(source), /not to an http\(s\) address, so no source link is shown/);
      const channels = renderedNodes(block, (node) => node.props?.["data-about-contact"] !== undefined)[0];
      assert.equal(channels.props["data-about-contact"], "words", "no GitHub repository named, so the channels are said, not linked");
      assert.match(text(channels), /asked for in a GitHub issue/);
      assert.match(text(channels), /private vulnerability reporting, never in a public issue/);
      assert.doesNotMatch(text(block), EMAIL);
    }
  } finally { runtime.dispose(); }
});

test("the server reads the licence from package.json and the copyright from NOTICE, and a missing or broken file claims less", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "about-licence-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual(await readStudioLicenceNotice(root, {}), UNDECLARED_STUDIO_LICENCE, "no package.json and no NOTICE: nothing claimed");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "ai-video", private: true }));
  await writeFile(path.join(root, "NOTICE"), "ZeroBandwidth Studio\nCopyright (C) 2026 Example Holder\n");
  assert.equal((await readStudioLicenceNotice(root, {})).licence, null, "package.json declares no licence");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "ai-video", license: "AGPL-3.0-only" }));
  assert.deepEqual(await readStudioLicenceNotice(root, { ZB_SOURCE_URL: EXAMPLE_REPOSITORY }), {
    licence: "AGPL-3.0-only",
    copyright: "Copyright (C) 2026 Example Holder",
    source: studioSource(EXAMPLE_REPOSITORY),
  });
  await rm(path.join(root, "NOTICE"));
  assert.equal((await readStudioLicenceNotice(root, {})).copyright, null, "no NOTICE, no copyright line");
  await writeFile(path.join(root, "package.json"), "{ not json");
  assert.equal((await readStudioLicenceNotice(root, {})).licence, null, "an unreadable package.json claims no licence");
});
